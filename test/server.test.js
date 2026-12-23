// Unit tests for the CampusFind server.
// Run with:  npm test
// They use Node's built-in test runner (node:test) and a fake "items"
// collection, so no real MongoDB is needed. If any test fails, npm test
// exits with an error and the pipeline stops before building the image.

const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const app = require("../server.js");

// ---------- A tiny fake MongoDB collection ----------
function fakeCollection(seed = []) {
  const docs = [...seed];
  let nextId = 1;
  return {
    docs,
    find(filter = {}) {
      const rows = docs.filter((d) => Object.entries(filter).every(([k, v]) => d[k] === v));
      return { sort: () => ({ limit: (n) => ({ toArray: async () => rows.slice(0, n) }) }) };
    },
    async insertOne(doc) {
      const _id = String(nextId++).padStart(24, "0");
      docs.push({ ...doc, _id });
      return { insertedId: _id };
    },
    async findOne() { return null; },
    async updateOne() { return { matchedCount: 0 }; },
    async findOneAndUpdate() { return null; }
  };
}

// ---------- Input validation ----------
describe("text() validation", () => {
  test("trims spaces", () => {
    assert.equal(app.text("  Black wallet  ", "Item name", 100, true), "Black wallet");
  });
  test("rejects a missing required field with status 400", () => {
    assert.throws(() => app.text(undefined, "Item name", 100, true), { status: 400 });
    assert.throws(() => app.text("   ", "Item name", 100, true), { status: 400 });
  });
  test("returns empty string for a missing optional field", () => {
    assert.equal(app.text(undefined, "Color", 60), "");
  });
  test("rejects text that is too long", () => {
    assert.throws(() => app.text("x".repeat(101), "Item name", 100, true), /100 characters or fewer/);
  });
});

describe("getPhoto() validation", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  test("accepts a valid PNG data URL", () => {
    assert.deepEqual(app.getPhoto({ contentType: "image/png", data: png }), { contentType: "image/png", data: png });
  });
  test("no photo is allowed", () => {
    assert.equal(app.getPhoto(undefined), null);
  });
  test("rejects unsupported file types", () => {
    assert.throws(() => app.getPhoto({ contentType: "application/pdf", data: png }), { status: 400 });
  });
  test("rejects a type that does not match the data", () => {
    assert.throws(() => app.getPhoto({ contentType: "image/jpeg", data: png }), /invalid/);
  });
});

// ---------- Privacy ----------
describe("publicItem()", () => {
  test("hides the reporter's email and the claims", () => {
    const shown = app.publicItem({ _id: "a1", title: "Keys", contactEmail: "x@y.com", claims: [{ name: "Ali" }] });
    assert.equal(shown.contactEmail, undefined);
    assert.equal(shown.claims, undefined);
    assert.equal(shown.title, "Keys");
  });
  test("replaces the photo data with a photo URL", () => {
    const shown = app.publicItem({ _id: "a1", photo: { contentType: "image/png", data: "..." } });
    assert.equal(shown.photo, undefined);
    assert.equal(shown.photoUrl, "/api/items/a1/photo");
  });
});

// ---------- HTTP API with a fake database ----------
describe("HTTP API", () => {
  let server;
  let base;
  const items = fakeCollection([
    { _id: "1".padStart(24, "0"), type: "found", title: "Calculator", contactEmail: "hidden@test.com", claims: [] }
  ]);

  before(async () => {
    process.env.ADMIN_TOKEN = "test-token";
    app.setItemsCollection(items);
    server = app.createServer();
    await new Promise((resolve) => server.listen(0, resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  const valid = {
    type: "lost", title: "Blue bottle", category: "Other", description: "Left in Lab 3",
    location: "CS Block", contactEmail: "student@test.com", eventDate: "2026-12-01"
  };
  const post = (body) => fetch(`${base}/api/items`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });

  test("GET /healthz returns ok", async () => {
    const res = await fetch(`${base}/healthz`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: "okk" });
  });

  test("GET / serves the CampusFind page with a security policy", async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
    assert.match(await res.text(), /CampusFind/);
  });

  test("GET /api/items lists items without emails", async () => {
    const res = await fetch(`${base}/api/items`);
    const list = await res.json();
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(list));
    assert.ok(!JSON.stringify(list).includes("hidden@test.com"));
  });

  test("POST /api/items saves a valid report (201)", async () => {
    const res = await post(valid);
    const saved = await res.json();
    assert.equal(res.status, 201);
    assert.equal(saved.status, "open");
    assert.equal(saved.contactEmail, undefined);
  });

  test("POST /api/items rejects a wrong type (400)", async () => {
    assert.equal((await post({ ...valid, type: "stolen" })).status, 400);
  });

  test("POST /api/items rejects a bad email (400)", async () => {
    assert.equal((await post({ ...valid, contactEmail: "not-an-email" })).status, 400);
  });

  test("POST /api/items rejects a bad date format (400)", async () => {
    assert.equal((await post({ ...valid, eventDate: "01/12/2026" })).status, 400);
  });
  test("POST /api/items rejects an impossible calendar date (400)", async () => {
    assert.equal((await post({ ...valid, eventDate: "2026-15-40" })).status, 400);
  });
  test("admin API refuses requests without the token (401)", async () => {
    assert.equal((await fetch(`${base}/api/admin/items`)).status, 401);
  });

  test("admin API accepts the correct token (200)", async () => {
    const res = await fetch(`${base}/api/admin/items`, { headers: { Authorization: "Bearer test-token" } });
    assert.equal(res.status, 200);
  });

  test("unknown routes return 404", async () => {
    assert.equal((await fetch(`${base}/no-such-page`)).status, 404);
  });

  test("GET /metrics exposes request counters for Prometheus", async () => {
    const body = await (await fetch(`${base}/metrics`)).text();
    assert.match(body, /campusfind_http_requests_total\{method="GET",code="200"\} \d+/);
    assert.match(body, /campusfind_process_resident_memory_bytes \d+/);
  });
});
