import assert from "node:assert/strict";
import test from "node:test";
import { publishedLineTotal, publishedSubtotal } from "../../src/domain/pricing/publishedRates.ts";
import { nextRentalStates } from "../../src/domain/services/rentalTransitions.ts";
import { bookingInputTime, mountainBookingDateTimeToIso } from "../../src/utils/bookingDateTime.ts";

const startDate = "2027-01-01T16:00:00Z";
const schedule = hours => ({
  startDate, endDate: new Date(Date.parse(startDate) + hours * 3600000).toISOString(),
  quantity: 1, rates: [{label:"1 Day",price:280}, {label:"1 Week",price:1200},
    {label:"2 Weeks",price:2000}, {label:"4 Weeks",price:2800}],
});

test("lowest covering prices use days, bundles and capped totals", () => {
  assert.equal(publishedLineTotal(schedule(24)),280);
  assert.equal(publishedLineTotal(schedule(168)),1200);
  assert.equal(publishedLineTotal(schedule(336)),2000);
  assert.equal(publishedLineTotal(schedule(672)),2800);
  assert.equal(publishedLineTotal({...schedule(4),rates:[{label:"4hr",price:75.25},{label:"1 Day",price:100}],quantity:3}),225.75);
  assert.equal(publishedSubtotal([schedule(24), schedule(168)]),1480);
  assert.equal(publishedSubtotal([schedule(168), schedule(167)]),2400);
  for (const hours of [-1,0,8785]) assert.equal(publishedLineTotal(schedule(hours)),null);
  for (const [hours,price] of [[4,280],[24.1,560],[48,560],[96,1120],[120,1200],[169,1480],[504,2800],[696,3080]]) {
    assert.equal(publishedLineTotal(schedule(hours)),price);
  }
  for (const price of [0,-1,1.234,NaN]) assert.equal(publishedLineTotal({...schedule(24),rates:[{label:"1 Day",price}]}),null);
});

test("seven Utah calendar days crossing a clock change stay one week", () => {
  for (const [start,end] of [["2027-03-12T11:00","2027-03-19T11:00"],["2027-11-05T11:00","2027-11-12T11:00"]]) {
    const absolute = mountainBookingDateTimeToIso(start);
    assert.equal(bookingInputTime(absolute),start);
    assert.equal(publishedLineTotal({...schedule(168), startDate:absolute, endDate:mountainBookingDateTimeToIso(end)}),1200);
  }
});

test("only authorized next steps are offered", () => {
  assert.deepEqual(nextRentalStates("new","pending",false),["new","cancelled"]);
  assert.ok(nextRentalStates("new","pending",true).includes("quote_sent"));
  assert.ok(!nextRentalStates("confirmed","reversed",true).includes("active_rental"));
  assert.ok(nextRentalStates("confirmed","approved",true).includes("active_rental"));
  assert.ok(!nextRentalStates("active_rental","approved",true).includes("completed"));
  assert.ok(nextRentalStates("returned","approved",true).includes("completed"));
  assert.deepEqual(nextRentalStates("completed","approved",true),["completed"]);
});

import { suggestedDeposit, needsLeaseReview } from "../../src/domain/pricing/leaseReview.ts";
import { needsContact } from "../../src/utils/requestContact.ts";

test("October suggestions and review use the actual snapshot and the whole order", () => {
  const terms = [{category:"ucr_document_v1",body:JSON.stringify({sourceSha256:"06344564c4b9e69807e970eb4b7fae8dd2e8c77f059220687602718719f3e2ac"})}];
  const week = {equipmentId:"bobcat-t550-skid-steer",quantity:1,dailyRate:280,billableDays:7,lineTotal:1200};
  assert.equal(needsLeaseReview([week],terms),true);
  assert.equal(needsLeaseReview([{...week,billableDays:2,lineTotal:560}],terms),false);
  assert.equal(needsLeaseReview([week],[]),false);
  assert.equal(suggestedDeposit([week,{quantity:2,equipmentId:"kobalt-hand-tamper"}],terms),1100);
  assert.equal(suggestedDeposit([week,{quantity:1,equipmentId:"scissor-lift"}],terms),null);
  assert.equal(suggestedDeposit([week],[]),null);
});

test("a quote status alone cannot confirm customer contact", () => {
  const request = {source:"website",status:"quote_sent"};
  assert.equal(needsContact(request),true);
  assert.equal(needsContact({...request,contact:{method:"spoke"}}),false);
  assert.equal(needsContact({...request,status:"cancelled"}),false);
  assert.equal(needsContact({...request,source:"phone"}),false);
});
