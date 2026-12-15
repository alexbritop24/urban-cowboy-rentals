import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import {
  createDatabase, createRequest, callStaffRpc, setRole, resetRole, isoDaysFromNow,
  createAgreement, acceptAgreement, registerDocument, reviewLicense,
  finalizeAgreement, expectDatabaseError, getChecklist,
} from "./rental-fixtures.mjs";

const currentDatabase = async (t, octoberTerms = false) => {
  const db = await createDatabase();
  t.after(() => db.close());
  await db.exec("create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz)");
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(dir)).sort()) {
    if (file.endsWith(".sql") && file > "20260810000100_utah_driver_license_verification.sql") {
      await db.exec(await readFile(new URL(file, dir), "utf8"));
    }
  }
  // Synthetic terms isolate the money path. Exercise the real exhibit hold separately.
  if (octoberTerms) await db.exec(await readFile(new URL("../../supabase/operations/activate-approved-equipment-lease.sql", import.meta.url), "utf8"));
  return db;
};

const reviewInsurance = (db,id) => callStaffRpc(db,
  "select public.review_current_insurance($1,(select id from rental_documents where rental_request_id=$1 and is_current and document_type='insurance'),'verified',null)",[id]);

const issue = async (db, id, deposit = 0) => {
  const staff = (sql, args) => callStaffRpc(db, sql, args);
  await staff("select public.confirm_rental_request_initial_availability($1,'Synthetic check')", [id]);
  const license = await registerDocument(db, id, "driver_license");
  await registerDocument(db, id, "insurance");
  await reviewInsurance(db, id);
  await reviewLicense(db, id, license, "verified", "UT", "Synthetic verification");
  const agreement = await createAgreement(db, id);
  if (deposit) await staff("select public.update_rental_agreement_financials($1,$2,0,0)",[agreement,deposit]);
  await acceptAgreement(db, agreement);
  await finalizeAgreement(db, agreement);
  const invoice = (await staff("select public.create_invoice_for_agreement($1) as id", [agreement])).rows[0].id;
  await staff("select public.issue_invoice($1)", [invoice]);
  return invoice;
};

test("latest migrations preserve a weekly price through acceptance, receipt retries and authorized return", async t => {
  const db = await currentDatabase(t);
  const id = await createRequest(db, "Tier", 60, 7);
  const staff = (sql, args = [id]) => callStaffRpc(db, sql, args);
  const move = state => staff("update rental_requests set status=$2 where id=$1 returning status", [id,state]);
  const header = async () => (await db.query("select * from rental_requests where id=$1",[id])).rows[0];
  assert.equal(Number((await header()).quote_amount), 1200);
  await expectDatabaseError(() => move("completed"), "invalid rental transition");
  await expectDatabaseError(() => move("confirmed"), "approval");
  await expectDatabaseError(() => staff("update rental_requests set delivery_status='delivered' where id=$1"), "approval");
  await expectDatabaseError(() => staff("update rental_requests set payment_status='paid' where id=$1"), "invoice");
  await expectDatabaseError(() => staff("update rental_requests set quote_amount=1960 where id=$1"), "locked");
  await db.exec("update private.rental_equipment_catalog set rate_options=jsonb_set(rate_options,'{1,price}','1500') where equipment_id='bobcat-t550-skid-steer'");
  const invoice = await issue(db, id);
  const amounts = (await db.query(`select a.quote_amount, ai.line_total as agreement_line,
    i.subtotal, ii.line_total as invoice_line from invoices i
    join rental_agreements a on a.id=i.rental_agreement_id
    join agreement_items ai on ai.rental_agreement_id=a.id
    join invoice_items ii on ii.invoice_id=i.id where i.id=$1`, [invoice])).rows[0];
  assert.deepEqual(Object.values(amounts).map(Number), [1200,1200,1200,1200]);
  const post = (op, amount, ref, method="square") => staff(
    "select public.post_invoice_payment($1,$2,$3,$4,$5,null) as id",
    [op,invoice,amount,method,ref]).then(result=>result.rows[0].id);
  await expectDatabaseError(() => staff("select public.record_invoice_payment($1,400,'square','test',null)",[invoice]), "permission denied");
  await expectDatabaseError(() => post(randomUUID(),400,null), "receipt");
  const key=randomUUID();
  const receipt=await post(key,400,"UCR-TEST");
  assert.equal(await post(key,400,"UCR-TEST"),receipt);
  assert.equal(await post(randomUUID(),400," ucr-test "),receipt);
  await expectDatabaseError(() => post(key,401,"UCR-TEST"),"different details");
  await expectDatabaseError(() => post(randomUUID(),401,"ucr-test"),"different details");
  assert.equal((await header()).payment_status,"partial");
  const balance=async () => Number((await db.query("select balance_due from invoices where id=$1",[invoice])).rows[0].balance_due);
  assert.equal(await balance(),800);
  await db.exec("update private.rental_approval_configuration set configuration_value='invoice_paid' where configuration_key='payment_policy'");
  assert.equal((await getChecklist(db,id)).actions.canApprove,false);
  const cash=randomUUID();
  const first=await post(cash,400,null,"cash");
  assert.equal(await post(cash,400,null,"cash"),first);
  const last=randomUUID();
  const final=await post(last,400,null,"cash");
  assert.notEqual(final,first);
  assert.equal(await post(last,400,null,"cash"),final);
  assert.equal(await balance(),0);
  assert.equal((await header()).payment_status,"paid");
  assert.equal((await header()).deposit_status,"not_required");
  await staff("select public.approve_rental_request($1,'Synthetic approval')");
  await move("confirmed");
  await staff("select public.reverse_rental_approval($1,'Synthetic hold')");
  await expectDatabaseError(() => move("active_rental"), "approval");
  await staff("select public.approve_rental_request($1,'Synthetic reapproval')");
  await move("pickup_scheduled");
  await move("active_rental");
  await expectDatabaseError(() => move("completed"),"invalid rental transition");
  await expectDatabaseError(()=>staff("select public.reverse_rental_approval($1,'too late')"),"left the yard");
  await move("returned");
  await expectDatabaseError(()=>move("completed"),"inspection");
  await move("inspection");
  await move("completed");
  const perf=async()=> (await staff("select get_rental_performance() as data",[])).rows[0].data;
  const counts=await perf();
  assert.equal(counts.lifetime,1);
  assert.equal(counts.ytd,1);
  assert.equal(counts.years[counts.today.slice(0,4)],1);
  assert.equal(counts.customers["contact:"+(await header()).customer_id],1);
  await db.query("update rental_activity set created_at=date_trunc('year',now() at time zone 'America/Denver') at time zone 'America/Denver' - interval '1 second' where rental_request_id=$1 and event_type='rental_completed'",[id]);
  assert.equal((await perf()).ytd,0);
  assert.equal((await perf()).years[Number(counts.today.slice(0,4))-1],1);
  await staff("update rental_requests set is_test_data=true where id=$1");
  assert.equal((await perf()).lifetime,0);
  await staff("update rental_requests set is_test_data=false where id=$1");
  await expectDatabaseError(() => move("new"),"invalid rental transition");
  const events=(await staff("select event_type,status from rental_activity where rental_request_id=$1")).rows;
  assert.equal(events.filter(r=>r.event_type==="rental_completed").length,1);
  assert.ok(events.every(r=>r.status==="recorded"));
  const account=randomUUID();
  await db.query("insert into auth.users values($1,'linked@example.test',now())",[account]);
  await staff("select link_rental_customer_account($1,'linked@example.test')",[(await header()).customer_id]);
  assert.equal((await perf()).customers["account:"+account],1);
  await setRole(db,"authenticated",{sub:account});
  const rentals=(await db.query("select get_my_rentals() as data")).rows[0].data;
  assert.equal(rentals.filter(r=>r.status==="completed").length,1);
  assert.equal(rentals[0].items[0].id,"bobcat-t550-skid-steer");
  await resetRole(db);
  await db.query("update rental_activity set created_at=(date_trunc('year',now() at time zone 'America/Denver')-interval '1 year') at time zone 'America/Denver' where rental_request_id=$1 and event_type='rental_completed'",[id]);
  assert.equal((await perf()).previous,1);
  await db.query("delete from rental_activity where rental_request_id=$1 and event_type='rental_completed'",[id]);
  assert.equal((await perf()).undated,1);
  assert.equal((await perf()).lifetime,1);
});

test("activity is staff read-only, phone quotes survive issuance and deposit reconciliation", async t => {
  const db = await currentDatabase(t);
  const id=randomUUID();
  const staff=(sql,args=[id])=>callStaffRpc(db,sql,args);
  const details={full_name:"Synthetic Renter",email:"demo@example.test",phone:"8015550100",
    equipment_requested:"2024 Bobcat T550 Track Loader",source:"phone",customer_type:"individual",
    pickup_date:isoDaysFromNow(30),return_date:isoDaysFromNow(32),fulfillment_type:"Pickup"};
  await staff("select public.create_staff_rental_request($1,$2::jsonb)",[id,JSON.stringify(details)]);
  assert.equal(Number((await db.query("select quote_amount from rental_requests where id=$1",[id])).rows[0].quote_amount),560);
  await expectDatabaseError(()=>staff("update rental_requests set quote_amount=510 where id=$1"),"locked");
  const invoice=await issue(db,id,395);
  const op=randomUUID();
  for (const key of [op,op,randomUUID()]) {
    await staff("select post_invoice_payment($1,$2,400,'square','synthetic-receipt')",[key,invoice]);
  }
  await staff("update rental_requests set payment_link='https://example.test/synthetic' where id=$1");
  const summary=(await db.query("select i.balance_due,r.payment_status,r.deposit_status from invoices i join rental_requests r on i.rental_request_id=r.id where i.id=$1",[invoice])).rows[0];
  assert.deepEqual(summary,{balance_due:"555.00",payment_status:"partial",deposit_status:"paid"});

  assert.equal((await db.query("select deposit_status from rental_requests where id=$1",[id])).rows[0].deposit_status,"paid");
  assert.equal(Number((await db.query("select subtotal from invoices where id=$1",[invoice])).rows[0].subtotal),560);
  await expectDatabaseError(()=>staff("update rental_requests set quote_amount=100 where id=$1"),"locked");
  await db.exec("insert into automation_logs(event_type,channel,status) values('synthetic','system','test')");
  for(const role of ["anon","authenticated"]) {
    await setRole(db,role,{sub:randomUUID()});
    for(const table of ["automation_logs","rental_activity"]) {
      if (role==="anon") await expectDatabaseError(()=>db.query("select id from "+table),"permission denied");
      else assert.equal((await db.query("select id from "+table)).rows.length,0);
      await expectDatabaseError(()=>db.exec("insert into "+table+" default values"),"permission denied");
    }
    if (role==="authenticated") await expectDatabaseError(()=>db.query("select post_invoice_payment($1,$2,1,'cash')",[randomUUID(),invoice]),"staff");
    await resetRole(db);
  }
  await expectDatabaseError(()=>staff("select message from automation_logs",[]),"permission denied");
  assert.equal((await staff("select id from automation_logs",[])).rows.length,1);
});

test("exact tiers, quantity and a mixed schedule stay itemized through invoice and replacement", async t => {
  const db = await currentDatabase(t);
  const id = await createRequest(db, "Mixed", 100, 1);
  const replace = items => callStaffRpc(db,
    "select replace_rental_request_items($1,$2::jsonb,'{}'::jsonb)",[id,JSON.stringify(items)]);
  const item = (equipment_id, hours, quantity=1) => ({
    equipment_id, quantity, start_date:isoDaysFromNow(100),
    end_date:new Date(Date.parse(isoDaysFromNow(100+Math.floor(hours/24)))+3600000*(hours%24)).toISOString(),
  });
  const header = async () => (await db.query("select quote_amount,pricing_basis from rental_requests where id=$1",[id])).rows[0];
  const bobcat = hours => item("bobcat-t550-skid-steer",hours);
  assert.equal(Number((await header()).quote_amount),280);
  await expectDatabaseError(()=>replace([bobcat(0)]),"Return time");
  await replace([bobcat(167),item("lamar-telescopic-dump-9-ton",4,2)]);
  assert.equal((await header()).pricing_basis,"published");
  assert.equal(Number((await header()).quote_amount),1460);
  await expectDatabaseError(()=>callStaffRpc(db,"update rental_requests set quote_amount=1 where id=$1",[id]),"locked");
  await replace([bobcat(336),item("lamar-telescopic-dump-9-ton",4,2)]);
  assert.equal(Number((await header()).quote_amount),2260);
  const invoice=await issue(db,id);
  const lines=(await db.query("select line_total from invoice_items where invoice_id=$1 order by display_order",[invoice])).rows;
  assert.deepEqual(lines.map(r=>Number(r.line_total)),[2000,260]);
});

test("guest and verified account intake receive server prices without widening their access", async t => {
  const db=await currentDatabase(t);
  const account=randomUUID();
  await db.query("insert into auth.users values($1,'qa@example.test',now())",[account]);
  for(const role of ["anon","authenticated"]) {
    await setRole(db,role,role==="authenticated"?{sub:account}:{});
    const args=[isoDaysFromNow(90),isoDaysFromNow(97)];
    if(role==="authenticated") args.push(account);
    await db.query(`insert into rental_requests(customer_type,full_name,phone,email,equipment_requested,
      rental_start_date,rental_end_date,pickup_date,return_date,fulfillment_type,agreement_accepted,
      source,status,priority,payment_status,deposit_status,delivery_status,availability_status
      ${role==="authenticated"?",customer_user_id":""})
      values('individual','QA Synthetic','8015550100','qa@example.test','2024 Bobcat T550 Track Loader',
      $1::timestamptz::date,$2::timestamptz::date,$1,$2,'Pickup',true,'website','new','normal',
      'unpaid','not_required','not_scheduled','pending_review'${role==="authenticated"?",$3":""})`,args);
    await resetRole(db);
  }
  const result=await db.query("select r.customer_user_id, r.quote_amount, i.published_total from rental_requests r join rental_request_items i on i.rental_request_id=r.id");
  assert.equal(result.rows.length,2);
  assert.equal((await db.query("select event_id from booking_alerts where state='queued'")).rows.length,2);
  assert.equal(result.rows.filter(row=>row.customer_user_id===account).length,1);
  assert.ok(result.rows.every(row=>Number(row.quote_amount)===1200 && Number(row.published_total)===1200));
});

test("single-machine intake stays operational with multi-item orders disabled", async t => {
  const db=await currentDatabase(t);
  await db.exec("update private.release_feature_flags set enabled=false where feature_key='multi_item_rental_requests'");
  await expectDatabaseError(()=>createRequest(db,"Off",60,7),"not enabled");
  const id=randomUUID();
  await callStaffRpc(db,"select public.create_staff_rental_request($1,$2::jsonb)",[id,JSON.stringify({
    full_name:"Synthetic Staff",email:"off@example.test",phone:"8015550100",
    equipment_requested:"2024 Bobcat T550 Track Loader",source:"walk_in",customer_type:"individual",
    pickup_date:isoDaysFromNow(30),return_date:isoDaysFromNow(37),fulfillment_type:"Pickup"
  })]);
  assert.equal((await db.query("select * from rental_request_items")).rows.length,1);
  await issue(db,id);
  await expectDatabaseError(()=>createRequest(db,"StillOff",60,7),"not enabled");
});

test("October lease with conflicting weekly prices cannot be accepted", async t => {
  const db=await currentDatabase(t,true);
  const id=await createRequest(db,"Hold",50,7);
  await callStaffRpc(db,"select public.confirm_rental_request_initial_availability($1,'Synthetic check')",[id]);
  const license = await registerDocument(db, id, "driver_license");
  await registerDocument(db, id, "insurance");
  await reviewInsurance(db, id);
  await reviewLicense(db, id, license, "verified", "UT", "Synthetic verification");
  const agreement=await createAgreement(db,id);
  await expectDatabaseError(()=>acceptAgreement(db,agreement),"October lease");
  const row=(await db.query("select quote_amount,acceptance_acknowledged from rental_agreements where id=$1",[agreement])).rows[0];
  assert.equal(Number(row.quote_amount),1200);
  assert.equal(row.acceptance_acknowledged,false);
});

test("staff record one contact check, with no delivery or quote side effect", async t => {
  const db=await currentDatabase(t);
  const id=await createRequest(db,"Contact",25,2);
  const rpc="select confirm_request_contact($1,$2) as result";
  for (const role of ["anon","authenticated"]) {
    await setRole(db,role,{sub:randomUUID()});
    await expectDatabaseError(()=>db.query(rpc,[id,"spoke"]),role==="anon"?"permission denied":"Staff");
    await resetRole(db);
  }
  await expectDatabaseError(()=>callStaffRpc(db,rpc,[id,"delivered"]),"method");
  const first=await callStaffRpc(db,rpc,[id,"spoke"]);
  const retry=await callStaffRpc(db,rpc,[id,"sent_mail"]);
  assert.deepEqual(first.rows,retry.rows);
  assert.equal(first.rows[0].result.method,"spoke");
  await expectDatabaseError(()=>callStaffRpc(db,"delete from rental_contact_confirmations where rental_request_id=$1",[id]),"permission denied");
  assert.equal((await db.query("select status from rental_requests where id=$1",[id])).rows[0].status,"new");
  assert.equal((await db.query("select * from automation_logs")).rows.length,0);
  await setRole(db,"authenticated",{sub:randomUUID()});
  assert.equal((await db.query("select method from rental_contact_confirmations")).rows.length,0);
  await resetRole(db);
});

test("empty rehearsal enables item tracking and paid approval, and the separate exhibit matches a weekly invoice", async t => {
  const db=await currentDatabase(t,true);
  const op=await readFile(new URL("../../supabase/operations/rehearse-rental-desk.sql",import.meta.url),"utf8");
  const ready=async()=> (await callStaffRpc(db,"select get_rental_desk_readiness() as flags")).rows[0].flags;
  await db.exec("update private.release_feature_flags set enabled=false where feature_key='multi_item_rental_requests'");
  assert.deepEqual(await ready(), {items:false,singleItemTracking:true,payment:"unconfigured",contactReady:true,paymentsReady:true});
  const original=(await db.query("select body from agreement_clauses where enabled")).rows[0].body;
  await expectDatabaseError(()=>db.exec(op),"disposable");
  await db.exec("rollback; set ucr.disposable_rehearsal='synthetic'");
  await db.exec(op);
  assert.deepEqual(await ready(), {items:true,singleItemTracking:true,payment:"invoice_paid",contactReady:true,paymentsReady:true});
  assert.equal((await db.query("select body from agreement_clauses where version=1 and category='ucr_document_v1'")).rows[0].body,original);
  const id=await createRequest(db,"Revised",60,7);
  const invoice=await issue(db,id);
  const row=(await db.query("select subtotal,clause_snapshot from invoices i join rental_agreements a on a.id=i.rental_agreement_id where i.id=$1",[invoice])).rows[0];
  assert.equal(Number(row.subtotal),1200);
  const doc=JSON.parse(row.clause_snapshot[0].body);
  assert.equal(doc.approvalDate,undefined);
  const serial=(await db.query("select serial_number from invoice_items where invoice_id=$1",[invoice])).rows[0].serial_number;
  assert.equal(doc.blocks[222].rows[2][1],serial);
  assert.equal(doc.equipmentExhibit,"t550-20261214");
  assert.match(doc.blocks[226].text,/1,200.00 per 7 days/);
  assert.equal(doc.blocks[227].rows.some(r=>r[0].includes("Bobcat")),false);
  await expectDatabaseError(()=>db.exec(op),"disposable");
  await db.exec("rollback");
  await db.exec("update private.rental_equipment_catalog set rate_options=jsonb_set(rate_options,'{1,price}','1350') where equipment_id='bobcat-t550-skid-steer'");
  const changedId=await createRequest(db,"Changed",90,7);
  await expectDatabaseError(()=>issue(db,changedId),"revised lease");
});

test("only the server can claim new mail, reconcile a failed recipient and preserve the successful copy", async t=>{
  const db=await currentDatabase(t);
  const id=await createRequest(db,"Alert");
  const alert=async()=> (await callStaffRpc(db,"select state,attempts,recipients from booking_alerts where rental_request_id=$1",[id])).rows[0];
  const claim=async()=> (await db.query("select claim_booking_mail() as job")).rows[0].job;
  const finish=(job,code,msg=null)=>db.query("select finish_booking_mail($1,$2,$3)",[job.attempt,code,msg]);
  const retry=(job,confirmed)=>db.query("select requeue_booking_mail($1,$2)",[job.attempt,confirmed]);
  assert.deepEqual((await alert()).recipients,{staff:"queued",customer:"queued"});
  for(const role of ["anon","authenticated"]){
    await setRole(db,role,{sub:randomUUID()});
    await expectDatabaseError(claim,"permission denied");
    await expectDatabaseError(()=>db.query("select get_rental_desk_readiness()"),role==="anon"?"permission denied":"Staff");
    if(role==="authenticated")assert.equal((await db.query("select state from booking_alerts")).rows.length,0);
    await expectDatabaseError(()=>db.query("update booking_alerts set state='accepted'"),"permission denied");
    await expectDatabaseError(()=>db.query("select * from private.booking_mail_attempts"),"permission denied");
    await resetRole(db);
  }
  await expectDatabaseError(()=>callStaffRpc(db,"select claim_booking_mail()"),"permission denied");
  await setRole(db,"service_role");
  await expectDatabaseError(()=>db.query("select claim_booking_alert()"),"permission denied");
  const customer=await claim(),staff=await claim();
  assert.equal(customer.audience,"customer");
  assert.equal(staff.audience,"staff");
  assert.equal(customer.event,staff.event);
  assert.equal(staff.email,null);
  assert.equal(customer.items.length,1);
  assert.equal(await claim(),null);
  await finish(customer,200,"gmail-id");
  await finish(staff,503);
  await expectDatabaseError(()=>retry(customer,true),"eligible");
  await expectDatabaseError(()=>retry(staff,false),"Verify");
  await resetRole(db);
  assert.deepEqual(await alert(),{state:"unknown",attempts:2,recipients:{customer:"accepted",staff:"unknown"}});
  await setRole(db,"service_role");
  await retry(staff,true);
  const next=await claim();
  assert.equal(next.event,customer.event);
  assert.equal(next.audience,"staff");
  assert.notEqual(next.attempt,staff.attempt);
  await expectDatabaseError(()=>finish(staff,200,"stale"),"matching open attempt");
  await finish(next,202);
  await retry(next,true);
  const last=await claim();
  await finish(last,403);
  await expectDatabaseError(()=>retry(last,true),"eligible");
  assert.equal(await claim(),null);
  await resetRole(db);
  assert.equal((await alert()).recipients.staff,"rejected");
  assert.equal((await db.query("select count(*)::int n from private.booking_mail_attempts where verified_unsent_at is not null")).rows[0].n,2);
  const other=await createRequest(db,"Contacted",70);
  await callStaffRpc(db,"select confirm_request_contact($1,'spoke')",[other]);
  for(let i=0;i<2;i++)assert.equal((await claim()).suppressed,true);
  await createRequest(db,"Old",80);
  await db.exec("update private.booking_mail set queued_at=now()-interval '2 hours' where state='queued'");
  for(let i=0;i<2;i++)assert.equal((await claim()).suppressed,true);
  await createRequest(db,"Classified",90);
  await db.exec("update rental_requests set is_test_data=true");
  for(let i=0;i<2;i++)assert.equal((await claim()).suppressed,true);
  assert.equal(await claim(),null);
});

test("evening bookings retain Utah dates on a UTC database through item edits, lease and invoice", async t=>{
  const db=await currentDatabase(t);
  await db.exec("set time zone 'UTC'");
  const id=await createRequest(db,"Evening",60,1);
  const evening=days=>new Date(Date.parse(isoDaysFromNow(days))+10*3600000).toISOString();
  const line={equipment_id:"bobcat-t550-skid-steer",quantity:1,start_date:evening(60),end_date:evening(61)};
  await callStaffRpc(db,"select replace_rental_request_items($1,$2::jsonb,'{}'::jsonb)",[id,JSON.stringify([line])]);
  const invoice=await issue(db,id);
  const dates=(await db.query(`select r.rental_start_date::text as pickup, a.rental_start_date::text as commencement,
    a.rental_end_date::text as expiration,(i.rental_start_date at time zone 'America/Denver')::date::text as billed
    from invoices i join rental_agreements a on a.id=i.rental_agreement_id
    join rental_requests r on r.id=a.rental_request_id where i.id=$1`,[invoice])).rows[0];
  const day=isoDaysFromNow(60).slice(0,10);
  assert.deepEqual(dates,{pickup:day,commencement:day,expiration:isoDaysFromNow(61).slice(0,10),billed:day});
  assert.equal((await db.query("show timezone")).rows[0].TimeZone,"UTC");
});

test("portal isolates profiles and documents and rechecks each replacement before staff review", async t => {
  const db=await currentDatabase(t);
  const id=await createRequest(db,"Portal");
  const owner=randomUUID(), other=randomUUID();
  await db.query("insert into auth.users values ($1,'mine@example.test',now()),($2,'other@example.test',now())",[owner,other]);
  await db.query("update rental_requests set customer_user_id=$1 where id=$2",[owner,id]);
  const asUser=async actor=>setRole(db,"authenticated",{sub:actor});
  const history=async()=> (await db.query("select get_my_rentals() as data")).rows[0].data;
  const profile=async()=> (await db.query("select get_my_renter_profile() as data")).rows[0].data;
  const stats=async()=> (await callStaffRpc(db,"select get_rental_performance() as data",[])).rows[0].data;
  const register=async (actor,kind="driver_license")=>{
    const path=id+"/"+kind+"/"+randomUUID()+".pdf";
    await db.query(`insert into storage.objects(bucket_id,name,metadata)
       values ('rental-documents',$1,'{"size":5,"mimetype":"application/pdf"}')`,[path]);
    await setRole(db,"service_role");
    try {
      return (await db.query("select register_customer_rental_document($1,$2,$3,$4,'application/pdf',5) as id",[actor,id,kind,path])).rows[0].id;
    } finally { await resetRole(db); }
  };
  await asUser(owner);
  await db.query("select save_my_renter_profile('Test Renter','(801) 555-0100','')");
  assert.equal((await profile()).phone,"8015550100");
  assert.equal((await history())[0].documents,null);
  await expectDatabaseError(()=>db.query("select get_rental_performance()"),"staff");
  await expectDatabaseError(()=>db.query("select register_customer_rental_document($1,$2,'insurance','file','application/pdf',5)",[owner,id]),"permission denied");
  await resetRole(db);
  await expectDatabaseError(()=>register(owner),"unavailable");
  await callStaffRpc(db,"update rental_requests set status='quote_sent' where id=$1",[id]);
  await asUser(other);
  assert.deepEqual(await history(),[]);
  assert.equal(await profile(),null);
  assert.equal((await db.query("select get_my_document_slots($1) as data",[id])).rows[0].data,null);
  await resetRole(db);
  await expectDatabaseError(()=>register(other),"unavailable");
  await db.query("update auth.users set email_confirmed_at=null where id=$1",[owner]);
  await expectDatabaseError(()=>register(owner),"unavailable");
  await asUser(owner);
  assert.deepEqual(await history(),[]);
  await expectDatabaseError(()=>db.query("select save_my_renter_profile('Test','8015550100',null)"),"Verify");
  await resetRole(db);
  await db.query("update auth.users set email_confirmed_at=now() where id=$1",[owner]);
  const first=await register(owner);
  await expectDatabaseError(()=>register(owner),"unavailable");
  assert.deepEqual((await stats()).reviews,[id]);
  await reviewLicense(db,id,first,"rejected","UT","Private note");
  await asUser(owner);
  const [r]=await history();
  assert.deepEqual(r.documents.driver_license,{canUpload:true,state:"rejected"});
  assert.ok(!JSON.stringify(r).includes("Private note"));
  await resetRole(db);
  const replacement=await register(owner);
  await reviewLicense(db,id,replacement,"verified","UT","Verified");
  await expectDatabaseError(()=>register(owner),"unavailable");
  await register(owner,"insurance");
  await expectDatabaseError(()=>callStaffRpc(db,"select review_current_insurance($1,$2,'verified',null)",[id,first]),"Insurance changed");
  await reviewInsurance(db,id);
  assert.deepEqual((await stats()).reviews,[]);
  assert.equal((await stats()).lifetime,0);
  await callStaffRpc(db,"update rental_requests set status='cancelled' where id=$1",[id]);
  await expectDatabaseError(()=>register(owner),"unavailable");
  assert.equal((await stats()).lifetime,0);
  await callStaffRpc(db,"update rental_requests set is_test_data=true where id=$1",[id]);
  await asUser(owner);
  assert.deepEqual(await history(),[]);
});

test("one Utah calendar for agreements, inquiries, mixed orders and inspection holds", async t => {
  const db = await currentDatabase(t);
  const id = await createRequest(db,"Calendar",60,7);
  const staff = (sql,args=[id]) => callStaffRpc(db,sql,args);
  const start=isoDaysFromNow(60), end=isoDaysFromNow(67);
  const hour = (at,h) => new Date(Date.parse(at)+h*3600000).toISOString();
  const line = (equipment_id,stop) => ({equipment_id,quantity:1,start_date:start,end_date:stop});
  const t550="2024 Bobcat T550 Track Loader";
  const busy = async (at, name=t550) => {
    await setRole(db,"anon");
    try {
      return (await db.query("select has_rental_request_conflict($1,$2,$3) as busy",
        [name,at,hour(at,24)])).rows[0].busy;
    } finally { await resetRole(db); }
  };
  const other=await createRequest(db,"Second",60,1);
  const verify = async () => {
    await staff("select confirm_rental_request_initial_availability($1,'Synthetic check')",[other]);
    return (await db.query("select availability_status from rental_requests where id=$1",[other])).rows[0].availability_status;
  };
  assert.equal(await busy(start),false);
  assert.equal(await verify(),"available");
  const replace=items=>staff("select replace_rental_request_items($1,$2::jsonb,'{}')",[id,JSON.stringify(items)]);
  await expectDatabaseError(()=>replace([line("bobcat-t550-skid-steer",end),
    {...line("bobcat-t550-skid-steer",hour(end,24)),start_date:hour(end,11)}]),"overlapping");
  await replace([line("bobcat-t550-skid-steer",end),line("bobcat-e35r2-compact-excavator",isoDaysFromNow(61))]);
  const invoice=await issue(db,id);
  assert.equal(await busy(start),true);
  assert.equal(await verify(),"conflict");
  await expectDatabaseError(()=>createAgreement(db,other),"conflict");
  assert.equal(await busy(hour(end,7)),true);
  assert.equal(await busy(hour(end,11)),true);
  assert.equal(await busy(hour(end,24)),false);
  assert.equal(await busy(hour(end,7),"2025 Bobcat E35 Compact Excavator"),false);
  await db.exec("update private.rental_approval_configuration set configuration_value='invoice_paid' where configuration_key='payment_policy'");
  await staff("select post_invoice_payment($1,$2,1480,'cash',null,null)",[randomUUID(),invoice]);
  await staff("select approve_rental_request($1,'QA only')");
  assert.equal(await busy(start),true);
  const move=state=>staff("update rental_requests set status=$2 where id=$1",[id,state]);
  for (const state of ["confirmed","active_rental","returned","inspection"]) {
    await move(state);
    assert.equal(await busy(start),true);
    if (["returned","inspection"].includes(state)) assert.equal(await busy(hour(end,48)),true);
  }
  await move("completed");
  assert.equal(await busy(start),false);
  assert.equal(await verify(),"available");
  await createAgreement(db,other);
  assert.equal(await busy(start),true);
  await staff("update rental_requests set status='cancelled' where id=$1",[other]);
  assert.equal(await busy(start),false);
});

test("rate-only proposal cannot clear the T550 serial hold even on a daily order",async t=>{
  const db=await currentDatabase(t,true);
  await db.exec("update agreement_clauses set enabled=clause_key='ucr-bobcat-rates-20261213'");
  const id=await createRequest(db,"Serial",50,1);
  await expectDatabaseError(()=>issue(db,id),"Exhibit A");
  assert.equal((await db.query("select acceptance_acknowledged from rental_agreements where rental_request_id=$1",[id])).rows[0].acceptance_acknowledged,false);
  assert.equal((await db.query("select enabled from agreement_clauses where clause_key='ucr-equipment-20261214'")).rows[0].enabled,false);
});
