import test from "node:test";
import assert from "node:assert/strict";
import { dispatchOne } from "../../scripts/booking-alerts.mjs";
import { bookingAlertLabel } from "../../src/utils/bookingAlerts.ts";
import { savedQuoteLines } from "../../src/utils/quoteLines.ts";

test("one webhook attempt per claim and no transport error implies delivery", async () => {
  const payload = {eventId:"fixture",rentalRequestId:"synthetic",eventType:"new_request"};
  for (const status of [202, 503, 403, null]) {
    const calls = [];
    const client = {rpc:async (name,args)=>{
      calls.push([name,args]);
      return {data:name==="claim_booking_alert"?{attempt:"attempt",payload}:null};
    }};
    let sent = 0;
    const outcome = await dispatchOne(client,"https://example.test/booking","test",async (url,options)=>{
      sent++;
      assert.equal(options.headers["Idempotency-Key"],payload.eventId);
      assert.equal(options.redirect,"error");
      assert.deepEqual(JSON.parse(options.body),payload);
      if (!status) throw new Error("timeout");
      return {status};
    });
    assert.equal(sent,1);
    assert.equal(outcome,status===202?"accepted":"review");
    assert.deepEqual(calls,[["claim_booking_alert",undefined],["finish_booking_alert",
      {event_key:payload.eventId,attempt_key:"attempt",response_code:status}]]);
  }
  assert.match(bookingAlertLabel({state:"accepted"},0),/unverified/);
  assert.match(bookingAlertLabel({state:"unknown",http_status:503},0),/503/);
  assert.match(bookingAlertLabel({state:"sending",updated_at:"2026-12-01T00:00Z"},Date.parse("2026-12-01T00:05Z")),/overdue/);
});

test("unconfigured and suppressed events do not send",async()=>{
  let sent=0;
  const send=async()=>{sent++};
  const client={rpc:async()=>({data:{suppressed:true}})};
  await assert.rejects(dispatchOne(client,"http://example.test","test",send),/HTTPS/);
  await assert.rejects(dispatchOne(client,"https://example.test","",send),/HTTPS/);
  assert.equal(await dispatchOne(client,"https://example.test","test",send),"suppressed");
  assert.equal(sent,0);
});

test("quotes sort saved items and reject incomplete or mismatched totals",()=>{
  const first={equipment_name:"T550",quantity:1,start_date:"2027-05-02T16:00Z",end_date:"2027-05-03T16:00Z",display_order:0,published_total:280};
  const second={...first,equipment_name:"E35",display_order:1,end_date:"2027-05-04T16:00Z",published_total:560};
  assert.deepEqual(savedQuoteLines([second,first],"published",840).map(l=>l.amount),[280,560]);
  for (const items of [[],undefined,[first],[first,{...second,published_total:null}],[first,{...second,end_date:first.start_date}]])
    assert.equal(savedQuoteLines(items,"published",840),null);
  assert.equal(savedQuoteLines([first,second],"manual",840),null);
  assert.equal(savedQuoteLines([first],"manual",305)[0].amount,305);
});
