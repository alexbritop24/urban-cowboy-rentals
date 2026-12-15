import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";

// Run the real handler and installed SDK against an in-memory HTTP stub.
test("customer upload requires a verified owner, a clean scan and committed registration", async (t) => {
  const originalFetch = globalThis.fetch;
  const env = {
    SUPABASE_URL: "https://database.example.test",
    SUPABASE_ANON_KEY: "test",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic",
    CUSTOMER_DOCUMENT_SCAN_URL: "https://scan.example.test/",
    CUSTOMER_DOCUMENT_SCAN_TOKEN: "synthetic",
  };
  env.CUSTOMER_DOCUMENT_UPLOADS_ENABLED = "true";
  const user = randomUUID(),
    id = randomUUID();
  let handler,
    verified = true,
    canUpload = true,
    scanStatus = 200,
    clean = true,
    conflict = false;
  const events = [];
  globalThis.Deno = {
    env: { get: (key) => env[key] },
    serve: (fn) => {
      handler = fn;
    },
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return next(
        specifier === "npm:@supabase/supabase-js@2"
          ? "@supabase/supabase-js"
          : specifier,
        context,
      );
    },
  });
  t.after(() => {
    hooks.deregister();
    globalThis.fetch = originalFetch;
    delete globalThis.Deno;
  });
  globalThis.fetch = async (url, init) => {
    const { pathname, hostname } = new URL(url);
    const json = (data, status = 200) => Response.json(data, { status });
    if (hostname === "scan.example.test") {
      events.push("scan");
      assert.equal(init.redirect, "error");
      return json({ clean }, scanStatus);
    }
    assert.equal(hostname, "database.example.test");
    if (pathname === "/auth/v1/user")
      return json({
        id: user,
        email_confirmed_at: verified ? "2026-01-01" : null,
      });
    if (pathname.endsWith("get_my_document_slots"))
      return json({ insurance: { canUpload } });
    if (pathname.startsWith("/storage/v1/object/")) {
      if (init.method === "DELETE") {
        events.push("cleanup");
        return json([]);
      }
      events.push("store");
      assert.ok(
        pathname.startsWith(
          "/storage/v1/object/rental-documents/" + id + "/insurance/",
        ),
      );
      assert.ok(!pathname.includes("personal"));
      return json({ Key: "test" });
    }
    if (pathname.endsWith("register_customer_rental_document")) {
      const data = JSON.parse(init.body);
      assert.equal(data.actor_id, user);
      assert.equal(data.target_rental_request_id, id);
      assert.equal(data.size_bytes_value, 5);
      events.push("register");
      return conflict
        ? json({ code: "42501", message: "Slot closed" }, 403)
        : json(randomUUID());
    }
    throw new Error("Unexpected local route");
  };
  await import("../../supabase/functions/customer-rental-documents/index.ts");
  async function submit(bytes = "%PDF-") {
    const form = new FormData();
    form.set("rentalRequestId", id);
    form.set("documentType", "insurance");
    form.set("actor_id", randomUUID());
    form.set(
      "file",
      new File([bytes], "personal.pdf", { type: "application/pdf" }),
    );
    const request = new Request("https://local.example.test/", {
      method: "POST",
      body: form,
      headers: { Authorization: "Bearer test" },
    });
    request.headers.set(
      "content-length",
      String((await request.clone().arrayBuffer()).byteLength),
    );
    return handler(request);
  }
  verified = false;
  delete env.CUSTOMER_DOCUMENT_UPLOADS_ENABLED;
  assert.equal((await submit()).status, 503);
  env.CUSTOMER_DOCUMENT_UPLOADS_ENABLED = "true";
  assert.equal((await submit()).status, 403);
  verified = true;
  canUpload = false;
  assert.equal((await submit()).status, 403);
  canUpload = true;
  assert.equal((await submit("wrong")).status, 400);
  assert.deepEqual(events, []);
  const safeURL = env.CUSTOMER_DOCUMENT_SCAN_URL;
  env.CUSTOMER_DOCUMENT_SCAN_URL = "http://scan.example.test/";
  assert.equal((await submit()).status,503);
  env.CUSTOMER_DOCUMENT_SCAN_URL = safeURL;
  delete env.CUSTOMER_DOCUMENT_SCAN_TOKEN;
  assert.equal((await submit()).status,503);
  assert.deepEqual(events, []);
  env.CUSTOMER_DOCUMENT_SCAN_TOKEN = "synthetic";
  scanStatus = 202;
  assert.equal((await submit()).status,422);
  assert.deepEqual(events.splice(0), ["scan"]);
  scanStatus = 200;
  clean = false;
  assert.equal((await submit()).status, 422);
  assert.deepEqual(events.splice(0), ["scan"]);
  clean = true;
  assert.deepEqual(await (await submit()).json(), { received: true });
  assert.deepEqual(events.splice(0), ["scan", "store", "register"]);
  conflict = true;
  assert.equal((await submit()).status, 409);
  assert.deepEqual(events, ["scan", "store", "register", "cleanup"]);
});
