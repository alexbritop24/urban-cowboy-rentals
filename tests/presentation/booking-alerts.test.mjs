import test from "node:test";
import assert from "node:assert/strict";
import { runBatch, dispatchOne } from "../../scripts/booking-alerts.mjs";
import { bookingAlertLabel } from "../../src/utils/bookingAlerts.ts";
import { savedQuoteLines } from "../../src/utils/quoteLines.ts";

const env={UCR_DISPATCH_ENABLED:"true",UCR_MAIL_TRANSPORT:"gmail-v1",
  UCR_GMAIL_CLIENT_ID:"synthetic",UCR_GMAIL_CLIENT_SECRET:"test",UCR_GMAIL_REFRESH_TOKEN:"fixture",
  UCR_GMAIL_FROM:"sender@example.test",UCR_STAFF_EMAIL:"staff@example.test"};
const fixture={event:"11111111-1111-4111-8111-111111111111",email:"customer@example.test",
  items:[{quantity:1,equipment:"T550",start:"2027-05-03T03:00Z",end:"2027-05-10T03:00Z"}]};

test("each recipient gets a separate authenticated attempt even after a provider failure",async()=>{
  for(const status of [403,503,200,null]){
    const jobs=["staff","customer"].map(audience=>({...fixture,attempt:audience,audience}));
    const results=[], messages=[];
    const client={rpc:async(name,args)=>{
      if(name==="claim_booking_mail")return {data:jobs.shift()};
      assert.equal(name,"finish_booking_mail");
      results.push(args);
      return {data:args.message_id?"accepted":"unknown"};
    }};
    const send=async(url,options)=>{
      assert.equal(options.redirect,"error");
      if(url==="https://oauth2.googleapis.com/token")return Response.json({access_token:"synthetic"});
      assert.equal(url,"https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
      assert.equal(options.headers.Authorization,"Bearer synthetic");
      const msg=Buffer.from(JSON.parse(options.body).raw,"base64url").toString();
      messages.push(msg);
      if(messages.length===1){
        if(!status)throw Error("timeout");
        return Response.json({},{status});
      }
      return Response.json({id:"gmail123"});
    };
    assert.equal(await runBatch(env,send,()=>client),1);
    assert.equal(messages.length,2);
    for(const [index,who] of ["staff","customer"].entries()){
      assert.ok(messages[index].includes("To: "+who+"@example.test\r\n"));
      assert.ok(messages[index].includes(fixture.event+"."+who+"@example.test"));
      const body=Buffer.from(messages[index].split("\r\n\r\n")[1],"base64").toString();
      assert.match(body,/T550/);
      assert.match(body,/May 2, 2027/);
      assert.ok(!body.includes("@example.test"));
    }
    assert.deepEqual(results,[{attempt:"staff",response_code:status,message_id:null},
      {attempt:"customer",response_code:200,message_id:"gmail123"}]);
  }
});

test("disabled, suppressed and malformed requests do not send",async()=>{
  let calls=0;
  const send=async()=>{calls++};
  for(const key of ["UCR_DISPATCH_ENABLED","UCR_MAIL_TRANSPORT","UCR_GMAIL_REFRESH_TOKEN"])
    await assert.rejects(runBatch({...env,[key]:""},send));
  const config={sender:env.UCR_GMAIL_FROM,staff:env.UCR_STAFF_EMAIL,token:"test"};
  assert.equal(await dispatchOne({rpc:async()=>({data:{suppressed:true}})},config,send),"suppressed");
  for(const email of ["x@example.test\r\nBcc: staff@example.test","a@example.test,b@example.test"]){
    const client={rpc:async name=>({data:name==="claim_booking_mail"?{...fixture,email,audience:"customer"}:"unknown"})};
    assert.equal(await dispatchOne(client,config,send),"unknown");
  }
  assert.equal(calls,0);
});

test("partial outcomes never claim inbox delivery and old events stay readable",()=>{
  assert.match(bookingAlertLabel({recipients:{staff:"accepted",customer:"unknown"}},0),/Customer email — check Sent mail · Staff email — accepted by Gmail · Inbox delivery unverified/);
  assert.match(bookingAlertLabel({state:"accepted"},0),/Webhook accepted · delivery unverified/);
  assert.match(bookingAlertLabel({state:"unknown",http_status:503},0),/503/);
  assert.match(bookingAlertLabel({state:"sending",updated_at:"2026-12-01T00:00Z"},Date.parse("2026-12-01T00:05Z")),/overdue/);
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
