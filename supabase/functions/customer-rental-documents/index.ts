import { createClient } from "npm:@supabase/supabase-js@2";

import { validateRentalDocumentFile } from "../../../src/domain/validators/rentalDocumentValidators.ts";

interface DenoRuntime {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
}

const runtime = (globalThis as typeof globalThis & { Deno: DenoRuntime }).Deno;
const bucket = "rental-documents";
const allowedDocumentTypes = ["driver_license", "insurance"] as const;
type DocumentType = (typeof allowedDocumentTypes)[number];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const requiredEnvironmentValue = (name: string): string => {
  const value = runtime.env.get(name);
  if (!value)
    throw new Error(`Missing required function configuration: ${name}.`);
  return value;
};

const positiveInteger = (
  value: string | undefined,
  fallback: number,
): number => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const maxBytes = positiveInteger(
  runtime.env.get("RENTAL_DOCUMENT_MAX_BYTES"),
  10 * 1024 * 1024,
);
const isUuid = (value: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );

const isDocumentType = (value: string): value is DocumentType =>
  allowedDocumentTypes.includes(value as DocumentType);

const extensionFor = (filename: string): string =>
  filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";

runtime.serve(async (request) => {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST")
    return json({ error: "Method not allowed." }, 405);

  try {
    const authorization = request.headers.get("Authorization");
    if (!authorization) return json({ error: "Sign-in is required." }, 401);

    // The browser flag controls presentation only. Keep the service closed
    // until the owner-approved scanner and database are ready.
    if (runtime.env.get("CUSTOMER_DOCUMENT_UPLOADS_ENABLED") !== "true")
      return json({ error: "Please contact us to arrange document review." }, 503);

    const supabaseUrl = requiredEnvironmentValue("SUPABASE_URL");
    const anonKey = requiredEnvironmentValue("SUPABASE_ANON_KEY");
    const serviceRoleKey = requiredEnvironmentValue(
      "SUPABASE_SERVICE_ROLE_KEY",
    );
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } =
      await callerClient.auth.getUser();
    const user = userData.user;
    if (userError || !user?.email_confirmed_at)
      return json({ error: "Verify your email first." }, 403);
    const length = Number(request.headers.get("content-length"));
    const limit = Math.min(maxBytes, 10485760);
    if (!Number.isSafeInteger(length) || length < 1 || length > limit + 65536)
      return json({ error: "Invalid file size." }, 413);
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data"))
      return json({ error: "Expected a file." }, 400);
    const body = await request.formData();
    const id = body.get("rentalRequestId");
    const kind = body.get("documentType");
    const file = body.get("file");
    if (
      typeof id !== "string" ||
      !isUuid(id) ||
      typeof kind !== "string" ||
      !isDocumentType(kind) ||
      !(file instanceof File)
    )
      return json({ error: "Invalid upload." }, 400);
    const slots = await callerClient.rpc("get_my_document_slots", {
      request_key: id,
    });
    if (slots.error || slots.data?.[kind]?.canUpload !== true)
      return json({ error: "Refresh your rental." }, 403);

    const name = await validateRentalDocumentFile(
      {
        name: file.name,
        type: file.type,
        size: file.size,
        source: file,
        readSignature: async () =>
          new Uint8Array(await file.slice(0, 8).arrayBuffer()),
      },
      limit,
    ).catch(() => null);
    if (!name) return json({ error: "Invalid document." }, 400);

    // Only an operator-approved, private scanner may receive bytes. Never follow redirects.
    const scanner = new URL(
      requiredEnvironmentValue("CUSTOMER_DOCUMENT_SCAN_URL"),
    );
    if (scanner.protocol !== "https:" || scanner.username || scanner.password ||
        scanner.search || scanner.hash) throw new Error();
    const scan = await fetch(scanner, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization:
          "Bearer " + requiredEnvironmentValue("CUSTOMER_DOCUMENT_SCAN_TOKEN"),
        "Content-Type": "application/octet-stream",
      },
      body: file,
    });
    if (scan.status !== 200 || (await scan.json()).clean !== true)
      return json({ error: "File not accepted." }, 422);

    const path =
      id + "/" + kind + "/" + crypto.randomUUID() + "." + extensionFor(name);
    const storage = serviceClient.storage.from(bucket);
    // A Blob, not the original filename or EXIF-derived metadata, identifies the storage object.
    const stored = await storage.upload(
      path,
      file.slice(0, file.size, file.type),
      { contentType: file.type, upsert: false, cacheControl: "0" },
    );
    if (stored.error) throw new Error();
    const result = await serviceClient.rpc(
      "register_customer_rental_document",
      {
        actor_id: user.id,
        target_rental_request_id: id,
        document_type_value: kind,
        storage_path_value: path,
        mime_type_value: file.type,
        size_bytes_value: file.size,
      },
    );
    if (result.error || !result.data) {
      // A network timeout could mask a committed registration. Never delete on ambiguous results.
      if (result.error?.code && /^[0-9A-Z]{5}$/.test(result.error.code)) {
        const removed = await storage.remove([path]);
        if (removed.error) console.error("Customer upload cleanup needed");
      } else console.error("Customer upload reconciliation needed");
      return json({ error: "Refresh your rental to check the upload." }, 409);
    }
    return json({ received: true });
  } catch {
    return json(
      { error: "Upload unavailable. Contact Urban Cowboy Rentals." },
      503,
    );
  }
});
