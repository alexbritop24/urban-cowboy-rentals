"""Isolated browser checks. Requires Python Playwright and local Chromium."""
import os
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import urlparse, unquote, parse_qs

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ITEM = "2024 Bobcat T550 Track Loader"
API = "http://127.0.0.1:7999"
WEB = "http://localhost:4180"
BOOKING = WEB + "/book?equipment=bobcat-t550-skid-steer"
ROW = {
    "id": "10000000-0000-4000-a000-000000000002",
    "full_name": "Morgan Reed", "email": "qa@example.test", "phone": "8015550100",
    "equipment_requested": ITEM, "status": "new", "priority": "normal",
    "quote_amount": 1200, "pricing_basis": "published", "payment_status": "unpaid",
    "approval_status": "pending", "created_at": "2026-12-11T12:00:00Z",
    "rental_start_date": "2027-05-02", "rental_end_date": "2027-05-09",
    "customer_type": "individual", "availability_status": "pending_review",
    "fulfillment_type": "Pickup", "source": "website", "contact": None,
}


def check(browser, dist, multi):
    env = dict(os.environ, VITE_SUPABASE_URL=API, VITE_SUPABASE_ANON_KEY="synthetic-only",
               VITE_N8N_AUTOMATION_WEBHOOK_URL="", VITE_N8N_RENTAL_REQUEST_WEBHOOK="",
               VITE_ENABLE_MULTI_ITEM_RENTAL_REQUESTS=str(multi).lower())
    subprocess.run([ROOT / "node_modules/.bin/vite", "build", "--outDir", dist],
                   cwd=ROOT, env=env, check=True, stdout=subprocess.DEVNULL)
    context = browser.new_context(viewport={"width": 375, "height": 840},
                                  timezone_id="America/New_York", service_workers="block")
    calls, errors = [], []

    documents = [
        ("Canyon Ridge", "2025 Bobcat E35 Compact Excavator", 1120, 400, "partially_paid"),
        ("Summit Works", "2025 Lamar Telescopic Dump 9 Ton Trailer", 525, 0, "issued"),
        ("Cedar Creek", "Central Machinery Plate Compactor", 240, 100, "partially_paid"),
        ("Alta Gardens", "Electric Scissor Lift", 280, 280, "paid"),
        ("Westfield Paving", "Wacker Neuson RD12 Roller", 540, 0, "draft"),
        ("Meadow Lane", "Utility Trailer", 125, 0, "void"),
    ]
    leases, invoices = [], []
    for i,(name,equipment,total,paid,status) in enumerate(documents):
        base = dict(customer_name=name, equipment_requested=equipment, created_at="2027-05-01T16:00Z",
                    total_amount=total, rental_request_id="qa-"+str(i), rental_requests={"is_test_data":False})
        leases.append(dict(base,id="a"+str(i),agreement_number="UCR-2027-00020"+str(i),status="ready",
                           locked_at="2027-05-01T17:00Z",acceptance_acknowledged=True,
                           current_snapshot_hash="sample",terms_version="test",clause_snapshot_created_at="2027-05-01T16:00Z",
                           snapshot_schema_version=1,credit_card_authorization_terms="Test only",
                           clause_snapshot=[dict(id="demo",category="general",title="Sample",body="Synthetic test only")]))
        invoices.append(dict(base, id="i"+str(i),invoice_number="INV-2027-00010"+str(i),
                             rental_agreement_id="a"+str(i),invoice_type="original_rental",currency="USD",
                             status=status,subtotal=total,balance_due=total-paid,amount_paid=paid,
                             issued_at=None if status=="draft" else "2027-05-01T17:00Z"))
    leases += [dict(leases[0],id="a6",agreement_number="UCR-2027-000206",customer_name="Valley Stone"),
               dict(leases[0],id="a7",agreement_number="UCR-2027-000207",customer_name="Lakeside",status="draft",locked_at=None,acceptance_acknowledged=False,current_snapshot_hash=None),
               dict(leases[0],id="a8",customer_name="Hidden QA",rental_requests={"is_test_data":True})]
    fail_history=False
    approval_mode="waiting"
    history_pages=[]
    pending_proof=False
    def intercept(route):
        req = route.request
        path = urlparse(req.url).path
        if req.url.startswith(WEB + "/"):
            file = (dist / path.lstrip("/")).resolve()
            if file.is_relative_to(dist) and file.is_file():
                route.fulfill(path=file)
            else:
                route.fulfill(path=dist / "index.html")
            return
        if not req.url.startswith(API + "/"):
            route.abort()
            return
        cors = {"access-control-allow-origin": "*", "access-control-allow-headers": "*",
                "access-control-allow-methods": "*"}
        if req.method == "OPTIONS":
            route.fulfill(status=204, headers=cors)
            return
        calls.append((req.method, path))
        data, code, total_rows, offset = [], 200, None, 0
        if path.endswith("/create_rental_agreement_for_request"):
            assert req.post_data_json=={"target_rental_request_id":"other"}
            leases.append(dict(leases[0],id="fresh",rental_request_id="other",customer_name="Park Valley",status="draft",locked_at=None,acceptance_acknowledged=False,agreement_number="UCR-2027-000210"))
            data="fresh"
        elif path.endswith("/create_invoice_for_agreement"):
            assert req.post_data_json=={"target_rental_agreement_id":"a6"}
            invoices.append(dict(invoices[4],id="newdraft",rental_agreement_id="a6",rental_request_id=leases[6]["rental_request_id"],customer_name="Valley Stone",invoice_number="INV-2027-000110"))
            data="newdraft"
        elif path.endswith("/get_rental_performance"):
            data=dict(today="2027-05-02",lifetime=186,ytd=42,previous=34,estimated=0,undated=0,
                      years={"2027":42,"2026":98,"2025":46},customers={"account:mock":4},reviews=[ROW["id"]])
        elif path.endswith("/get_rental_rates"):
            data = [dict(equipment_id="bobcat-t550-skid-steer", equipment_name=ITEM,
                         daily_rate=280, rates=[dict(label="1 Day", price=280), dict(label="1 Week", price=1200)]),
                    dict(equipment_id="scissor-lift",equipment_name="Electric Scissor Lift",daily_rate=140,
                         rates=[dict(label="1 Day",price=140)])]
        elif path.endswith("/rental_documents") and pending_proof:
            data=[dict(id="10000000-0000-4000-a000-000000000007",rental_request_id=ROW["id"],
                       document_type="insurance",original_filename="insurance.pdf",mime_type="application/pdf",
                       size_bytes=512,uploaded_by="synthetic",uploaded_at="2027-05-02T16:00Z",
                       created_at="2027-05-02T16:00Z",is_current=True)]
        elif path.endswith("/rental-documents"):
            data=dict(signedUrl=WEB+"/synthetic")
        elif path.endswith("/review_current_insurance"):
            assert req.post_data_json["expected_insurance_document_id"]=="10000000-0000-4000-a000-000000000007"
            data="10000000-0000-4000-a000-000000000007"
        elif path.endswith("/get_rental_document_workflow_capabilities"):
            data=dict(agreementFinalized=False, approvalStatus="pending",canUploadOrReplaceDocuments=True,
                      canReviewInsurance=True,canVerifyDriverLicense=True,canRejectDriverLicense=True)
        elif path.endswith("/rental_requests") and "driver_license_reviewed_document_id" in req.url:
            data=dict(id=ROW["id"],driver_license_verification_status="pending",insurance_verification_status="pending")
        elif path.endswith("/get_rental_approval_checklist"):
            keys = ("item_data_complete initial_availability driver_license driver_license_verification "
                    "insurance insurance_verification card_authorization acceptance agreement_final "
                    "payment_requirement final_availability").split()
            data = dict(rentalRequestId=ROW["id"], approvalState="pending", paymentPolicy="invoice_paid",
                        checks={k: dict(state="pass" if i<2 else "pending", reason="Synthetic check") for i,k in enumerate(keys)},
                        actions=dict(canConfirmInitial=True,canApprove=False,canReverse=False),
                        approvedBy=None,approvedAt=None,reversedBy=None,reversedAt=None,reversalNote=None,scheduleHash=None)
            data["checks"]["payment_requirement"]["reason"]="The invoice must be paid in full."
            if approval_mode == "offline":
                data, code = {"message":"Synthetic offline"}, 503
            elif approval_mode == "ready":
                for k in keys[:-1]:
                    data["checks"][k]["state"]="pass"
                data["actions"]["canApprove"]=True
            elif approval_mode == "setup":
                data["paymentPolicy"]="unconfigured"
                data["checks"]["payment_requirement"]["state"]="configuration_required"
        elif path.endswith("/get_rental_desk_readiness"):
            data = dict(items=False, payment="unconfigured", paymentsReady=False, contactReady=False)
        elif path.endswith("/confirm_request_contact"):
            data = {"method": "spoke", "created_at": "2026-12-11T18:00:00Z"}
        elif multi and path.endswith("/has_rental_request_conflict"):
            data = req.post_data_json["requested_equipment_name"] == "Electric Scissor Lift"
        elif req.method == "PATCH" or path.endswith("/has_rental_request_conflict"):
            data, code = {"message": "Synthetic failure"}, 500
        elif path.endswith("/rental_requests") and req.method == "GET":
            data = [ROW, {**ROW, "id": "10000000-0000-4000-a000-000000000003",
                          "full_name": "Riley Brooks", "source": "phone", "quote_amount": None, "pricing_basis": "review"}]
            data += [
                dict(ROW, id="qa-"+str(index), full_name=name, status=status,
                     approval_status="approved", equipment_requested=equipment,
                     source="phone", payment_status="paid", fulfillment_type=method,
                     pickup_date=start+"T16:00:00Z", return_date=end+"T22:00:00Z", quote_amount=quote)
                for index, (name,status,equipment,method,start,end,quote) in enumerate([
                    ("Canyon Ridge", "active_rental", "2025 Bobcat E35 Compact Excavator", "Delivery", "2027-04-28","2027-05-01",1120),
                    ("Westfield Paving", "confirmed", "Wacker Neuson RD12 Roller", "Pickup", "2027-05-02","2027-05-05",540),
                    ("Alta Gardens", "active_rental", "Electric Scissor Lift", "Pickup", "2027-04-30","2027-05-02",280),
                    ("Summit Works", "scheduled_delivery", "2025 Lamar Telescopic Dump 9 Ton Trailer", "Delivery", "2027-05-03","2027-05-06",525),
                    ("Cedar Creek", "pickup_scheduled", "Central Machinery Plate Compactor", "Pickup", "2027-05-04","2027-05-08",240),
                ])
            ]
            if "booking_alerts(" in unquote(req.url):
                data.append(dict(ROW, id="past-check", full_name="Past booking", rental_start_date="2027-04-09", rental_end_date="2027-04-10", return_date="2027-04-10T16:00Z",
                                 rental_request_items=[], status="quote_sent"))
                data[0] = dict(ROW, customer_user_id="mock",quote_amount=840, deposit_status="not_required",
                    pickup_date="2027-05-02T16:00Z",return_date="2027-05-04T16:00Z",rental_end_date="2027-05-04",
                    availability_status="available",
                    booking_alerts=dict(event_id="test",state="unknown",http_status=None,attempts=2,recipients=dict(staff="accepted",customer="unknown")),
                    rental_request_items=[
                        dict(display_order=1,equipment_name="Bobcat E35",quantity=1,
                             start_date="2027-05-02T16:00Z",end_date="2027-05-04T16:00Z",published_total=560),
                        dict(display_order=0,equipment_name=ITEM,quantity=1,
                             start_date="2027-05-02T16:00Z",end_date="2027-05-03T16:00Z",published_total=280),
                    ])
            if "agreement_items" in unquote(req.url):
                keys = ["bobcat-t550-skid-steer","bobcat-t550-skid-steer","bobcat-e35r2-compact-excavator","wacker-rd12-roller","scissor-lift","lamar-telescopic-dump-9-ton","plate-compactor"]
                for row,key in zip(data,keys):
                    row["rental_agreements"]=[]
                    row["rental_request_items"]=[dict(equipment_id=key,equipment_name=row["equipment_requested"],
                        start_date=row.get("pickup_date","2027-05-02T14:00Z"),end_date=row.get("return_date","2027-05-09T14:00Z"),
                        quantity=1,serial_number=("QA-123456" if "t550" in key else "QA-654321") if "bobcat" in key else None)]
            if "rental_agreements(id)" in unquote(req.url):
                data = [dict(ROW,rental_agreements=[]),dict(ROW,id="other",full_name="Park Valley",rental_agreements=[],availability_status="available",insurance_verification_status="verified")]
        elif path.endswith("/rental_agreements") or (path.endswith("/invoices") and "due_at" not in unquote(req.url)):
            rows=leases if path.endswith("/rental_agreements") else invoices
            params=parse_qs(urlparse(req.url).query)
            if "id" in params:
                data=next((r for r in rows if r["id"]==params["id"][0][3:]),None)
            elif "rental_request_id" in params:
                data=[]
            elif fail_history:
                data,code={"message":"Synthetic read failure"},500
            else:
                # Simulate a server returning fewer rows than the requested page.
                offset=int(params.get("offset",["0"])[0])
                history_pages.append((path,offset))
                total_rows=len(rows)
                data=rows[offset:offset+4]
        elif path.endswith("/invoices"):
            data = [dict(id="qa"+str(i),invoice_number="INV-2027-00010"+str(i),customer_name=name,
                         balance_due=amount,amount_paid=paid,rental_requests={"is_test_data":False},status="partially_paid" if paid else "issued",
                         currency="USD",due_at=date+"T16:00Z") for i,(name,date,amount,paid) in enumerate([
                         ("Canyon Ridge","2027-04-28",720,400),("Summit Works","2027-05-03",525,0),("Cedar Creek","2027-05-05",140,100)])]
        if isinstance(data,list):
            size=total_rows if total_rows is not None else len(data)
            cors["content-range"]=f"{offset}-{offset+len(data)-1}/{size}" if data else f"*/{size}"
            cors["access-control-expose-headers"]="content-range"
        route.fulfill(json=data, status=code, headers=cors)

    context.route("**/*", intercept)
    context.route_web_socket("**/*", lambda ws: None)
    page = context.new_page()
    page.set_default_timeout(7000)
    page.on("pageerror", lambda error: errors.append(error.name))
    page.goto(BOOKING)
    print("Checking", page.url, flush=True)
    dates = page.locator("input[type=datetime-local]")
    dates.nth(0).fill("2027-05-02T11:00")
    dates.nth(1).fill("2027-05-09T11:00")
    body = page.locator("body")
    if multi:
        expect(page.get_by_text("$1200.00", exact=True)).to_have_count(2)
        dates.nth(1).fill("2027-05-08T11:00")
        expect(body).not_to_contain_text("$1680.00")
        expect(page.get_by_text("$1200.00", exact=True)).to_have_count(2)
        dates.nth(1).fill("2027-05-04T11:00")
        expect(page.get_by_text("$560.00", exact=True)).to_have_count(2)
        page.get_by_text("+ Add equipment").first.click()
        expect(dates).to_have_count(4)
        for label, value in [("Full name","Demo Renter"),("Phone","8015550100"),("Email","qa@example.test")]:
            page.get_by_label(label,exact=True).fill(value)
        page.locator("form select").filter(has=page.locator("option[value=scissor-lift]")).nth(1).select_option("scissor-lift")
        dates.nth(2).fill("2027-05-03T11:00")
        dates.nth(3).fill("2027-05-04T11:00")
        page.locator("form input[type=checkbox]").last.check()
        page.locator("form button[type=submit]").last.click()
        expect(body).to_contain_text("Electric Scissor Lift is unavailable")
        assert calls.count(("POST", "/rest/v1/rpc/has_rental_request_conflict")) == 2
        assert ("POST", "/rest/v1/rpc/create_rental_request_with_items") not in calls
    else:
        expect(body).to_contain_text("$1,200.00")
        for field, value in [("fullName", "Synthetic QA"), ("email", "qa@example.test"), ("phone", "8015550100")]:
            page.locator("[name=" + field + "]").fill(value)
        page.locator("#rental-fulfillmentType").select_option(index=1)
        page.locator("form input[type=checkbox]").last.check()
        page.locator("button[type=submit]").last.click()
        expect(body).to_contain_text("could not check availability")
        assert ("POST", "/rest/v1/rental_requests") not in calls
        # Match the synthetic session expiry to the fixed browser clock.
        session = dict(expires_at=1810000000, access_token="local-only", refresh_token="synthetic",
                       user={"id": "10000000-0000-4000-a000-000000000001",
                             "app_metadata": {"role": "staff"}, "email": "qa@example.test"})
        page.evaluate("s=>localStorage.setItem('urban-cowboy-admin-auth', JSON.stringify(s))", session)
        page.clock.set_fixed_time("2027-05-02T17:00:00Z")
        page.goto(WEB + "/admin")
        print("Checking", page.url, flush=True)
        expect(body).to_contain_text("Quote $840.00")
        report=page.get_by_role("region",name="Completed rentals")
        expect(report).to_contain_text("186 lifetime rentals")
        expect(report).to_contain_text("8 more vs. 34 in 2026")
        page.get_by_label("Rental year").select_option("2026")
        expect(report).to_contain_text("98 completed")
        page.get_by_label("Rental year").select_option("2027")
        for width in [1440, 1111, 1024, 951, 768, 741, 320, 375]:
            page.set_viewport_size({"width": width, "height": 980})
            assert page.evaluate("document.body.scrollWidth <= innerWidth")
            assert page.locator(".uc-work").evaluate("(e)=>e.scrollWidth<=e.clientWidth")
            if width <= 1110:
                expect(page.locator("#desk-toggle")).to_be_visible()
                expect(page.locator(".uc-rail nav")).not_to_be_visible()
            else:
                expect(page.locator(".uc-rail nav")).to_be_visible()
            if os.getenv("DESK_PREVIEW") and width in [1440,375,768,320,951]:
                page.mouse.move(1,1)
                page.evaluate("document.fonts.ready")
                page.locator(".uc-equipment img").first.evaluate("(img)=>img.decode()")
                page.screenshot(full_page=False,path=os.environ["DESK_PREVIEW"] + "/desk-"+str(width)+".png",animations="disabled")
        if os.getenv("DESK_PREVIEW"):
            page.screenshot(full_page=True,path=os.environ["DESK_PREVIEW"]+"/desk-375-full.png",animations="disabled")
        expect(page.get_by_label("Daily schedule")).to_contain_text("10:00 AM")
        expect(page.get_by_label("Daily schedule")).to_contain_text("4:00 PM")
        page.get_by_role("button",name="Menu",exact=True).click()
        expect(page.get_by_role("navigation",name="Staff workspace")).to_be_visible()
        page.keyboard.press("Escape")
        expect(page.get_by_role("navigation",name="Staff workspace")).not_to_be_visible()
        expect(page.get_by_role("button",name="Menu",exact=True)).to_be_focused()
        page.get_by_role("button",name="2027-05-03, 1 starts, 0 returns").press("Enter")
        expect(page.get_by_label("Daily schedule")).to_contain_text("Delivery")
        page.get_by_role("button",name="Today",exact=True).click()
        page.get_by_role("button",name="Overdue 1").click()
        expect(body).to_contain_text("Canyon Ridge")
        expect(page.get_by_role("list",name="Rental requests")).not_to_contain_text("Alta Gardens")
        page.get_by_role("button",name="2027-05-02, 1 starts, 1 returns").click()
        expect(page.get_by_role("list",name="Rental requests")).to_contain_text("Alta Gardens")
        expect(page.get_by_label("Daily schedule")).to_contain_text("Westfield Paving")
        expect(body).not_to_contain_text("Canyon Ridge")
        page.get_by_role("button",name="Next seven days").click()
        expect(page.get_by_role("button",name="2027-05-09, 0 starts, 0 returns")).to_be_visible()
        page.get_by_role("button",name="Today",exact=True).click()
        page.get_by_label("Sort rentals").select_option("end")
        sorted_rows = page.get_by_role("list",name="Rental requests").get_by_role("listitem")
        expect(sorted_rows.first).to_contain_text("Past booking")
        expect(sorted_rows.nth(1)).to_contain_text("Canyon Ridge")
        page.get_by_label("Search requests").fill("Westfield")
        expect(page.get_by_role("list",name="Rental requests").get_by_role("listitem")).to_have_count(1)
        page.get_by_role("button",name="Clear filters").click()
        page.get_by_role("button",name="Filters",exact=True).click()
        def capture(name):
            for width in [320,375,768,1440]:
                page.set_viewport_size({"width":width,"height":970})
                page.evaluate("document.fonts.ready")
                page.evaluate("scrollTo(0,0)")
                assert page.evaluate("document.body.scrollWidth <= innerWidth"), (name,width)
                assert page.locator(".uc-work").evaluate("e=>e.scrollWidth<=e.clientWidth"),(name,width)
                if os.getenv("DESK_PREVIEW") and width in [375,1440]:
                    page.mouse.move(1,1)
                    page.screenshot(path=os.environ["DESK_PREVIEW"]+f"/{name}-{width}.png",animations="disabled")
            page.set_viewport_size({"width":375,"height":970})
        stage = page.get_by_label("Rental stage",exact=True)
        expect(stage.locator("option")).to_have_count(7)
        stage.select_option("booked")
        expect(sorted_rows).to_have_count(3)
        expect(sorted_rows.nth(2)).to_contain_text("Cedar Creek")
        stage.select_option("out")
        expect(sorted_rows).to_have_count(2)
        stage.select_option("new")
        expect(sorted_rows).to_have_count(2)
        stage.select_option("all")
        page.get_by_label("Follow-up", exact=True).select_option("contact")
        expect(body).to_contain_text("Morgan Reed")
        expect(body).not_to_contain_text("Riley Brooks")
        expect(body).not_to_contain_text("Past booking")
        page.get_by_label("Follow-up", exact=True).select_option("history_review")
        expect(body).to_contain_text("Review past request")
        expect(body).to_contain_text("Past booking")
        page.get_by_label("Follow-up", exact=True).select_option("price_review")
        expect(body).to_contain_text("Riley Brooks")
        expect(body).not_to_contain_text("Morgan Reed")
        pending_proof=True
        report.get_by_role("button",name="Review documents (1)").click()
        expect(sorted_rows).to_have_count(1)
        sorted_rows.first.get_by_role("link").click()
        expect(page.locator("#workspace-documents")).to_be_visible()
        expect(body).to_contain_text("4 lifetime rentals")
        proof=page.locator("#workspace-documents")
        accept=proof.get_by_role("button",name="Verify",exact=True)
        expect(accept).to_be_disabled()
        with context.expect_page() as opened:
            proof.get_by_role("button",name="Open current").click()
        expect(accept).to_be_enabled()
        opened.value.close()
        capture("proof")
        accept.click()
        expect(proof).to_contain_text("Insurance marked verified.")
        pending_proof=False
        page.goto(WEB + "/admin?view=customers")
        expect(body).to_contain_text("4 lifetime rentals")
        page.goto(WEB + "/admin?request=" + ROW["id"])
        print("Checking", page.url, flush=True)
        def section(label):
            page.get_by_label("Rental section",exact=True).select_option(label=label)
        expect(page.get_by_role("button", name="Review quote",exact=True)).to_be_visible()
        expect(page.locator("#workspace-approval")).to_be_hidden()
        expect(page.locator("#workspace-documents")).to_be_hidden()
        expect(page.get_by_role("combobox")).to_have_count(1)
        expect(page.get_by_label("Rental section",exact=True).locator("option")).to_have_count(5)
        page.set_viewport_size({"width":1440,"height":970})
        page.get_by_role("navigation",name="Rental sections").get_by_role("button",name="Billing").click()
        expect(page.get_by_role("button",name="Open or create agreement")).to_be_visible()
        page.get_by_role("button",name="Overview",exact=True).click()
        expect(page.get_by_role("combobox")).to_have_count(0)
        expect(page.get_by_text("Hold equipment release.",exact=False)).to_be_visible()
        capture("overview")
        page.locator("aside[role=alert] summary").click()
        expect(page.get_by_text("Single-machine tracking needs verification",exact=False)).to_be_visible()
        page.locator("aside[role=alert] summary").click()
        section("Approval")
        expect(page.get_by_text("Before approval")).to_be_visible()
        expect(page.get_by_role("button",name="Approve rental")).to_have_count(0)
        expect(page.locator(".rd-check")).to_have_count(3)
        expect(page.get_by_text("All checks (11)")).to_be_visible()
        page.get_by_text("Add a note",exact=True).click()
        page.get_by_label("Approval note").fill("Local test")
        section("Documents")
        section("Approval")
        expect(page.get_by_label("Approval note")).to_have_value("Local test")
        page.get_by_label("Approval note").fill("")
        page.get_by_text("Add a note",exact=True).click()
        capture("approval")
        page.get_by_text("All checks (11)").click()
        expect(page.locator(".rd-checks li")).to_have_count(11)
        expect(page.locator(".rd-checks li").last).to_be_visible()
        page.get_by_role("button",name="Open documents",exact=False).click()
        expect(page.locator("#workspace-documents")).to_be_focused()
        expect(page.get_by_label("Upload Driver License")).to_be_enabled()
        expect(page.get_by_label("Upload Insurance")).to_be_enabled()
        expect(page.get_by_role("button",name="Verify Utah License")).to_have_count(0)
        capture("documents")
        section("Billing")
        expect(page.get_by_role("button",name="Open or create agreement")).to_be_visible()
        capture("billing")
        section("Overview")
        page.get_by_role("button",name="Review quote",exact=True).click()
        expect(page.locator("#workspace-quote")).to_be_focused()
        capture("quote")
        draft = page.get_by_role("link", name="Open email draft").get_attribute("href")
        message = parse_qs(urlparse(draft).query)["body"][0]
        assert message.index("T550") < message.index("Return by May 3") < message.index("E35") < message.index("Return by May 4")
        assert all(amount in message for amount in ["$280.00","$560.00","$840.00","10:00 AM MDT"])
        section("Overview")
        page.get_by_text("Update rental",exact=True).click()
        expect(page.get_by_role("button",name="Close rental")).to_have_count(0)
        expect(page.get_by_role("button",name="Record handoff")).to_have_count(0)
        updates=calls.count(("PATCH", "/rest/v1/rental_requests"))
        page.once("dialog", lambda dialog: dialog.dismiss())
        page.get_by_role("button",name="Cancel rental").click()
        assert calls.count(("PATCH", "/rest/v1/rental_requests"))==updates
        section("Quote")
        expect(page.get_by_role("button", name="Save amount")).to_have_count(0)
        expect(body).not_to_contain_text("Mark Paid")
        section("Overview")
        page.get_by_text("Customer contact · Check Sent mail first",exact=True).click()
        page.get_by_text("Alert details",exact=True).click()
        expect(page.get_by_text("Customer email — check Sent mail · Staff email — accepted by Gmail · Inbox delivery unverified",exact=False)).to_be_visible()

        page.once("dialog", lambda dialog: dialog.accept())
        page.get_by_role("button", name="I spoke with the customer").click()
        expect(body).to_contain_text("Staff recorded a conversation")
        section("Quote")
        page.once("dialog", lambda dialog: dialog.accept())
        page.get_by_role("button",name="Mark quote sent",exact=True).click()
        expect(body).to_contain_text("Change not confirmed")
        expect(page.locator(".rd-summary .uc-pill")).to_have_text("New")
        for approval_mode in ["setup", "offline", "ready"]:
            page.reload()
            section("Approval")
            if approval_mode=="ready":
                expect(page.get_by_role("button",name="Approve rental")).to_be_enabled()
                expect(page.locator(".rd-check")).to_have_count(0)
            else:
                expect(page.get_by_text("Approval unavailable" if approval_mode=="offline" else "Contact support to set",exact=False)).to_be_visible()
                expect(page.get_by_role("button",name="Approve rental")).to_have_count(0)
        approval_mode="waiting"
        page.goto(WEB+"/admin?request=qa-0")
        expect(page.get_by_role("button",name="Record return",exact=True)).to_be_visible()
        expect(page.get_by_text("Return overdue",exact=False)).to_be_visible()
        expect(page.get_by_role("button",name="Confirm booking",exact=True)).to_have_count(0)
        page.goto(WEB+"/admin?request=past-check")
        section("Quote")
        expect(page.get_by_role("button",name="Mark quote sent")).to_have_count(0)
        expect(page.get_by_role("link",name="Open email draft")).to_have_count(0)
        assert ("POST", "/rest/v1/automation_logs") not in calls
        page.goto(WEB+"/admin?view=rentals")
        expect(page.get_by_role("heading",name="Rentals",exact=True)).to_be_visible()
        expect(page.get_by_role("list",name="Rental requests")).to_be_visible()
        page.get_by_role("button",name="Filters",exact=True).click()
        stage.select_option("all")
        capture("queue")
        page.get_by_role("button",name="Menu",exact=True).click()
        expect(page.get_by_role("link",name="Settings",exact=True)).to_be_visible()
        if os.getenv("DESK_PREVIEW"):
            page.screenshot(path=os.environ["DESK_PREVIEW"]+"/menu-375.png",animations="disabled")
        page.get_by_role("link",name="Equipment",exact=True).click()
        expect(body).to_contain_text("$280.00")
        expect(page.get_by_text("Publish prices")).to_have_count(0)
        page.get_by_role("link",name="Edit prices").click()
        expect(page.get_by_role("heading",name="Settings")).to_be_visible()
        expect(page.get_by_role("heading",name="Price editor")).to_be_visible()
        page.goto(WEB + "/admin?view=pricing")
        page.locator("form:visible").get_by_text("Preview prices before publishing").click()
        expect(body).to_contain_text("$560.00")
        def check_layout(view):
            for width in [1440,1111,951,768,660,390,320,375]:
                page.set_viewport_size({"width":width,"height":960})
                page.mouse.move(1,1)
                page.evaluate("document.fonts.ready")
                assert page.evaluate("document.body.scrollWidth <= innerWidth"),(view,width)
                assert page.locator(".uc-work").evaluate("(e)=>e.scrollWidth<=e.clientWidth"),(view,width)
                if os.getenv("DESK_PREVIEW") and width in [1440,375,320,951]:
                    page.screenshot(path=os.environ["DESK_PREVIEW"]+"/"+view+"-"+str(width)+".png",animations="disabled")
        check_layout("settings")
        page.locator("form:visible").get_by_label("1 Day (USD)").fill("300")
        expect(body).to_contain_text("$600.00")
        page.get_by_role("combobox",name="Equipment").select_option("scissor-lift")
        expect(page.locator("form:visible").get_by_label("1 Day (USD)")).to_have_value("140")
        page.get_by_role("combobox",name="Equipment").select_option("bobcat-t550-skid-steer")
        expect(page.locator("form:visible").get_by_label("1 Day (USD)")).to_have_value("300")
        assert ("POST", "/rest/v1/rpc/save_rental_rates") not in calls
        assert page.evaluate("document.body.scrollWidth <= innerWidth")
        start=len(calls)
        for view,number in [("agreements","UCR-2027-000200"),("invoices","INV-2027-000100")]:
            print("Checking",view,flush=True)
            page.get_by_role("button",name="Menu",exact=True).click()
            page.get_by_role("link",name="Rental agreements" if view=="agreements" else "Invoices",exact=True).click()
            expect(body).to_contain_text(number)
            expect(body).not_to_contain_text("Hidden QA")
            expect(page.get_by_role("list",name="Document history").get_by_role("listitem")).to_have_count(8 if view=="agreements" else 6)
            assert ("/rest/v1/"+("rental_agreements" if view=="agreements" else "invoices"),4) in history_pages
            check_layout(view)
            page.get_by_label("Search documents").fill("canyon")
            expect(page.get_by_role("list",name="Document history").get_by_role("listitem")).to_have_count(1)
            page.get_by_label("Document status").select_option("draft")
            expect(body).to_contain_text("No matches")
            page.get_by_label("Document status").select_option("")
            with page.expect_download(timeout=20000) as download:
                page.get_by_role("button",name="Download PDF "+number).click()
            assert download.value.suggested_filename==number+".pdf"
            assert download.value.path().read_bytes().startswith(b"%PDF-")
            if os.getenv("CHECK_PDF_TEXT"):
                text=subprocess.check_output(["pdftotext",str(download.value.path()),"-"],text=True)
                assert number in text and "Canyon Ridge" in text
            page.evaluate("""window.open=()=>({closed:false,document:{body:{}},addEventListener(){},removeEventListener(){},location:{replace(url){window.preparedUrl=url}}})""")
            page.get_by_role("button",name="Print "+number).click()
            page.wait_for_function("window.preparedUrl?.startsWith('blob:')")
            assert page.evaluate("async()=> (await (await fetch(window.preparedUrl)).blob()).type")=="application/pdf"
            page.evaluate("window.preparedUrl=null;window.open=()=>null")
            page.get_by_role("button",name="Print "+number).click()
            expect(body).to_contain_text("Allow pop-ups")
            page.get_by_label("Search documents").fill("")
            if view=="agreements":
                page.get_by_role("button", name="Download PDF UCR-2027-000207").click()
                expect(body).to_contain_text("PDF unavailable")
                page.get_by_role("button", name="New agreement").click()
                expect(page.get_by_role("link",name="Review rental")).to_be_visible()
                expect(page.get_by_role("button",name="Create agreement")).to_be_visible()
            else:
                page.get_by_role("button", name="New invoice").click()
                expect(page.locator(".dc-create")).to_contain_text("Valley Stone")
                expect(page.locator(".dc-create")).not_to_contain_text("Canyon Ridge")
                expect(page.get_by_role("button",name="Create draft invoice")).to_have_count(1)
        page.goto(WEB+"/admin?view=reports")
        expect(body).to_contain_text("$2,165.00")
        expect(body).to_contain_text("$1,385.00")
        check_layout("reports")
        fail_history=True
        page.get_by_role("button",name="Refresh",exact=True).click()
        expect(body).to_contain_text("Could not load the complete list")
        expect(body).not_to_contain_text("$2,165.00")
        fail_history=False
        page.get_by_role("button",name="Refresh",exact=True).click()
        expect(body).to_contain_text("$2,165.00")
        assert not [p for m,p in calls[start:] if m!="GET" and "/rpc/get_" not in p],calls[start:]
        for view,label,create,route,expected in [
            ("agreements","New agreement","Create agreement","/admin/agreement/fresh","All agreements"),
            ("invoices","New invoice","Create draft invoice","/invoice/newdraft","All invoices")]:
            page.goto(WEB+"/admin?view="+view)
            page.get_by_role("button",name=label).click()
            page.get_by_role("button",name=create).click()
            page.wait_for_url(WEB+route)
            print("Checking",route,flush=True)
            expect(body).to_contain_text("UCR-2027-000210" if view=="agreements" else "INV-2027-000110")
            page.get_by_role("link", name=expected).click()
            page.wait_for_url(WEB+"/admin?view="+view)
            for _ in range(2):
                page.get_by_role("link",name="Open "+("UCR-2027-000200" if view=="agreements" else "INV-2027-000100")).click()
                page.get_by_role("link",name=expected).click()
                page.wait_for_url(WEB+"/admin?view="+view)
        for rpc in ["create_rental_agreement_for_request","create_invoice_for_agreement"]:
            assert calls.count(("POST","/rest/v1/rpc/"+rpc))==1
        for rpc in ["save_rental_rates","issue_invoice","post_invoice_payment","finalize_rental_agreement"]:
            assert ("POST","/rest/v1/rpc/"+rpc) not in calls
        for view in ["fleet","balances"]:
            page.goto(WEB + "/admin?view="+view)
            expect(page.locator(".uc-brand img")).to_be_visible()
            if view=="fleet":
                expect(body).to_contain_text("Inquiry")
                expect(body).to_contain_text("Late")
            else:
                expect(body).to_contain_text("$1,385.00")
            for width in [1440,375]:
                page.set_viewport_size({"width":width,"height":970})
                assert page.locator(".uc-work").evaluate("(e)=>e.scrollWidth<=e.clientWidth")
                if os.getenv("DESK_PREVIEW"):
                    page.screenshot(path=os.environ["DESK_PREVIEW"]+"/"+view+"-"+str(width)+".png",animations="disabled")
            if view=="fleet":
                page.get_by_label("Find equipment").fill("T550")
                page.get_by_role("button",name="2024 Bobcat T550 Track Loader 2027-05-02 Inquiry").click()
                expect(body).to_contain_text("Morgan Reed")
                expect(body).not_to_contain_text("Scissor Lift")
            else:
                page.get_by_role("button",name="Past due · 1").click()
                expect(body).not_to_contain_text("Cedar Creek")
                expect(page.locator(".op-invoice")).to_have_attribute("href","/invoice/qa0")
        page.goto(WEB + "/unknown-page")
        print("Checking", page.url, flush=True)
        expect(page.get_by_role("link", name="Browse equipment")).to_be_visible()
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    assert not errors, errors
    context.close()
    print("PASS", "multi-item" if multi else "single-item and staff")


if __name__ == "__main__":
    with sync_playwright() as playwright, tempfile.TemporaryDirectory() as temp:
        chromium = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        for enabled in (False, True):
            check(chromium, Path(temp) / str(enabled), enabled)
        chromium.close()
