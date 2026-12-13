import { mountainBookingDateTimeToIso } from "../../src/utils/bookingDateTime.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";


import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const migrationUrls = [
  "20260805000000_rental_requests_compatibility_baseline.sql",
  "20260805000100_rental_request_items_persistence.sql",
  "20260805000200_rental_agreement_snapshot_persistence.sql",
  "20260806000100_agreement_legal_integrity_remediation.sql",
  "20260806000200_immutable_multi_item_invoice_persistence.sql",
  "20260806000300_invoice_snapshot_integrity_remediation.sql",
  "20260807000100_private_rental_document_workflow.sql",
  "20260808000100_rental_approval_workflow.sql",
  "20260809000100_release1_production_shape_reconciliation.sql",
  "20260810000100_utah_driver_license_verification.sql",
].map((name) => new URL(`../../supabase/migrations/${name}`, import.meta.url));

const staffId = "10000000-0000-4000-8000-000000000001";
const adminId = "10000000-0000-4000-8000-000000000002";

const createDatabase = async () => {
  const database = new PGlite({ extensions: { pgcrypto } });
  await database.exec(`
    create schema extensions;
    create extension pgcrypto with schema extensions;
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema storage;
    create table storage.buckets (
      id text primary key,
      name text not null,
      public boolean not null default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text not null,
      name text not null,
      metadata jsonb,
      created_at timestamptz not null default now(),
      unique (bucket_id, name)
    );
    alter table storage.objects enable row level security;
  `);
  for (const migrationUrl of migrationUrls) {
    await database.exec(await readFile(migrationUrl, "utf8"));
  }
  await database.exec(`
    update private.release_feature_flags
    set enabled = true
    where feature_key = 'multi_item_rental_requests';

    insert into public.agreement_clauses (
      clause_key, title, body, display_order, enabled, category, version
    ) values (
      'utah-license-test', 'Utah License Test',
      'Synthetic legal terms for Utah driver-license verification tests.',
      0, true, 'general', 1
    );
  `);
  return database;
};

const setRole = async (database, role, claims = {}) => {
  await database.exec(`set role ${role}`);
  await database.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ role, ...claims }),
  ]);
};

const resetRole = async (database) => {
  await database.exec("reset role");
  await database.query("select set_config('request.jwt.claims', '', false)");
};

const asStaff = (database, actorId = staffId, role = "staff") =>
  setRole(database, "authenticated", {
    sub: actorId,
    app_metadata: role === "admin" ? { app_role: "admin" } : { role: "staff" },
  });

const expectDatabaseError = async (operation, expectedText) => {
  await assert.rejects(operation, (error) => {
    assert.match(error.message, new RegExp(expectedText, "i"));
    return true;
  });
};

const callStaffRpc = async (
  database,
  sql,
  parameters,
  actorId = staffId,
  role = "staff"
) => {
  await asStaff(database, actorId, role);
  try {
    return await database.query(sql, parameters);
  } finally {
    await resetRole(database);
  }
};

const isoDaysFromNow = (days) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(16, 0, 0, 0);
  return mountainBookingDateTimeToIso(date.toISOString().slice(0,10)+"T10:00");
};

const createRequest = async (database, label, startDay = 30, duration = 2) => {
  await setRole(database, "anon");
  try {
    const result = await database.query(
      "select public.create_rental_request_with_items($1::jsonb, $2::jsonb) as id",
      [
        JSON.stringify({
          customer_type: "business",
          business_name: `${label} Test Company`,
          full_name: `${label} Representative`,
          phone: "8015550100",
          email: `${label.toLowerCase().replaceAll(" ", "-")}@example.test`,
          fulfillment_type: "Pickup",
          project_type: "Utah license workflow validation",
          notes: "Synthetic test record",
          agreement_accepted: true,
        }),
        JSON.stringify([
          {
            equipment_id: "bobcat-t550-skid-steer",
            start_date: isoDaysFromNow(startDay),
            end_date: isoDaysFromNow(startDay + duration),
            quantity: 1,
            notes: null,
          },
        ]),
      ]
    );
    return result.rows[0].id;
  } finally {
    await resetRole(database);
  }
};

const registerDocument = async (database, requestId, documentType) => {
  const objectId = randomUUID();
  const path = `${requestId}/${documentType}/${objectId}.pdf`;
  await database.query(
    `insert into storage.objects (bucket_id, name, metadata)
     values ('rental-documents', $1, '{"size":5,"mimetype":"application/pdf"}'::jsonb)`,
    [path]
  );
  const result = await callStaffRpc(
    database,
    `select public.register_rental_document(
      $1::uuid, $2::text, 'rental-documents', $3::text,
      $4::text, 'application/pdf', 5::bigint
    ) as id`,
    [requestId, documentType, path, `${documentType}.pdf`]
  );
  return result.rows[0].id;
};

const reviewLicense = (
  database,
  requestId,
  expectedDocumentId,
  status,
  issuingState,
  note,
  actorId = staffId,
  role = "staff"
) => callStaffRpc(
  database,
  "select public.review_rental_driver_license($1::uuid, $2::uuid, $3::text, $4::text, $5::text) as id",
  [requestId, expectedDocumentId, status, issuingState, note],
  actorId,
  role
).then((result) => result.rows[0].id);

const reviewInsurance = (database, requestId) => callStaffRpc(
  database,
  "select public.review_rental_insurance($1::uuid, 'verified', 'Coverage reviewed')",
  [requestId]
);

const createAgreement = (database, requestId) => callStaffRpc(
  database,
  "select public.create_rental_agreement_for_request($1::uuid) as id",
  [requestId]
).then((result) => result.rows[0].id);

const acceptAgreement = (database, agreementId) => callStaffRpc(
  database,
  "select public.record_rental_agreement_acceptance($1::uuid, 'Utah Test Signer', 'Owner', true, true)",
  [agreementId]
);

const finalizeAgreement = (database, agreementId) => callStaffRpc(
  database,
  "select public.finalize_rental_agreement($1::uuid)",
  [agreementId]
);

const getChecklist = (database, requestId) => callStaffRpc(
  database,
  "select public.get_rental_approval_checklist($1::uuid) as checklist",
  [requestId]
).then((result) => result.rows[0].checklist);

export { staffId, adminId, createDatabase, setRole, resetRole, asStaff, expectDatabaseError, callStaffRpc, isoDaysFromNow, createRequest, registerDocument, reviewLicense, reviewInsurance, createAgreement, acceptAgreement, finalizeAgreement, getChecklist };
