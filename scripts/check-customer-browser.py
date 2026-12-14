"""Offline portal workflow with synthetic fixtures. No accounts or real files."""
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import subprocess,os,tempfile
from urllib.parse import urlparse
from time import time
os.chdir(Path(__file__).resolve().parents[1])
web='http://localhost:4180'
with sync_playwright() as pl, tempfile.TemporaryDirectory() as tmp:
    browser=pl.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),args=['--no-sandbox'])
    for multi in [False,True]:
        dist=Path(tmp)/str(multi)
        env=dict(os.environ,VITE_SUPABASE_URL="http://127.0.0.1:7999",VITE_SUPABASE_ANON_KEY="synthetic-only",
                 VITE_N8N_AUTOMATION_WEBHOOK_URL="",VITE_N8N_RENTAL_REQUEST_WEBHOOK="",VITE_ENABLE_CUSTOMER_DOCUMENT_UPLOADS="true",VITE_ENABLE_MULTI_ITEM_RENTAL_REQUESTS=str(multi).lower())
        subprocess.run(['node_modules/.bin/vite','build','--outDir',str(dist)],env=env,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        for w in [375,1440]:
            ctx=browser.new_context(viewport={'width':w,'height':900},service_workers="block")
            calls=[]
            profile=dict(fullName="Morgan Reed",phone="8015550100",businessName="")
            items=[dict(id="bobcat-t550-skid-steer",quantity=1)]
            if multi: items.append(dict(id="scissor-lift",quantity=1))
            prior=dict(id="prior",equipment="2024 Bobcat T550 Track Loader",items=items,status="completed",
                       quote_amount=1200,start_date="2026-09-03",end_date="2026-09-10",
                       agreements=[dict(id="a",number="UCR-0012")],invoices=[dict(id="i",number="INV-0023")])
            slots=dict(driver_license=dict(state="missing",canUpload=True),insurance=dict(state="rejected",canUpload=True))
            current=dict(prior,id="active",equipment="Electric Scissor Lift",documents=slots,items=[],status="quote_sent",
                         start_date="2026-12-20",end_date="2026-12-22",quote_amount=280,agreements=[],invoices=[])
            def route(r):
                q=r.request
                u=urlparse(q.url)
                if q.url.startswith(web+'/'):
                    f=(dist/u.path.lstrip('/')).resolve()
                    r.fulfill(path=f if f.is_relative_to(dist) and f.is_file() else dist/'index.html')
                elif u.hostname=='127.0.0.1':
                    calls.append((q.method,u.path))
                    response=[]
                    if q.method!="OPTIONS":
                        if u.path.endswith("get_my_rentals"): response=[current,prior]
                        elif u.path.endswith("get_rental_rates"):
                            response=[dict(equipment_id="bobcat-t550-skid-steer",equipment_name=prior["equipment"],
                                daily_rate=280,rates=[dict(label="1 Day",price=280),dict(label="1 Week",price=1200)]),
                                dict(equipment_id="scissor-lift",equipment_name=current["equipment"],daily_rate=140,
                                rates=[dict(label="1 Day",price=140)])]
                        elif u.path.endswith("get_my_renter_profile"): response=profile
                        elif u.path.endswith("save_my_renter_profile"):
                            profile.update(phone=q.post_data_json['renter_phone'],businessName=q.post_data_json["business"])
                        elif u.path.endswith("customer-rental-documents"):
                            assert b"driver_license" in q.post_data_buffer
                            slots['driver_license']=dict(state="pending",canUpload=False)
                            response=dict(received=True)
                    r.fulfill(json=response,headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'})
                else: r.abort()
            ctx.route('**/*',route)
            ctx.route_web_socket("**/*", lambda ws:None)
            page=ctx.new_page()
            page.set_default_timeout(4000)
            page.goto(web+'/account')
            page.get_by_role('button',name="Create account",exact=True).click()
            expect(page.get_by_label("Full name")).to_be_visible()
            page.get_by_role("button",name="Forgot password",exact=True).click()
            expect(page.get_by_role("button",name="Send recovery email")).to_be_visible()
            session=dict(expires_at=int(time())+36000,access_token="synthetic-only",refresh_token="synthetic",user={"id":"10000000-0000-4000-a000-000000000005","email":"sample@example.test","app_metadata":{"role":"customer"},"user_metadata":{"full_name":"Sample Person","phone":"8015550100"}})
            page.evaluate("s=>localStorage.setItem('urban-cowboy-admin-auth',JSON.stringify(s))",session)
            page.reload()
            def capture(label):
                page.wait_for_load_state("networkidle")
                page.evaluate("document.fonts.ready")
                page.evaluate("window.scrollTo({top:0,behavior:'instant'})")
                page.mouse.move(1,1)
                assert page.evaluate("document.body.scrollWidth<=innerWidth"),label
                if os.getenv("DESK_PREVIEW") and not multi:
                    page.screenshot(path=Path(os.environ["DESK_PREVIEW"])/f"{label}-{w}.png",animations="disabled",full_page=True)
            def button(label):
                return page.get_by_role("button",name=label,exact=True)
            expect(page.get_by_text("1 completed",exact=True)).to_be_visible()
            capture("account")
            button("Upload documents").click()
            expect(page.get_by_text("Replacement needed",exact=True)).to_be_visible()
            capture("upload")
            field=page.get_by_label("Upload Utah driver’s license")
            field.set_input_files(dict(name="bad.pdf",mimeType="application/pdf",buffer=b"oops"))
            expect(page.get_by_text("Choose a PDF",exact=False)).to_be_visible()
            assert not any(p.endswith("customer-rental-documents") for m,p in calls)
            field.set_input_files(dict(name="sample.pdf",mimeType="application/pdf",buffer=b"%PDF-test"))
            expect(page.get_by_text("Waiting for review",exact=True)).to_be_visible()
            expect(field).to_have_count(0)
            button("Agreements & invoices").click()
            expect(button("Invoice INV-0023")).to_be_visible()
            expect(button("Agreement UCR-0012")).to_be_visible()
            capture("paperwork")
            button("My profile").click()
            page.get_by_label("Phone number").fill("8015550142")
            page.get_by_label("Legal business name").fill("Canyon Field Services")
            button("Save profile").click()
            expect(page.get_by_text("Saved for your next rental.")).to_be_visible()
            capture("profile")
            button("My rentals").click()
            page.get_by_role("link",name="Rent again").click()
            expect(page.locator("input[type=tel]")).to_have_value("8015550142")
            expect(page.locator("input[type=email]")).to_have_value("sample@example.test")
            expect(page.get_by_label("Full name")).to_have_value("Morgan Reed")
            expect(page.get_by_label("Legal business name")).to_have_value("Canyon Field Services")
            assert page.locator("input[type=datetime-local]").count()==(4 if multi else 2)
            assert page.locator("input[type=datetime-local]").evaluate_all("xs=>xs.every(x=>!x.value)")
            assert not page.locator("form input[type=checkbox]").last.is_checked()
            if multi:
                assert page.locator("form select").evaluate_all("xs=>xs.map(x=>x.value).filter(x=>x==='bobcat-t550-skid-steer'||x==='scissor-lift')")==[i["id"] for i in items]
            else:
                expect(page.locator("#rental-equipmentRequested")).to_have_value(prior["equipment"])
            capture("repeat")
            page.evaluate("localStorage.clear()")
            page.reload()
            expect(page.locator("input[type=tel]")).to_have_value("")
            expect(page.locator("input[type=email]")).to_have_value("")
            print("PASS portal, upload, repeat",multi,w)
            ctx.close()
    browser.close()
