const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { MongoClient, ObjectId } = require("mongodb");

try {
  process.loadEnvFile(".env");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const port = Number(process.env.PORT || 3000);
const mongoUri = process.env.MONGODB_URI || "mongodb://localhost:27017";
const databaseName = process.env.MONGODB_DATABASE || "lost_and_found";
const publicDirectory = path.join(__dirname, "public");
const maxRequestBytes = 7 * 1024 * 1024;
const maxImageBytes = 5 * 1024 * 1024;
const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const client = new MongoClient(mongoUri);
let items;

// Simple counters for Prometheus (read at GET /metrics).
const startedAt = Date.now();
const requestCounts = new Map(); // "GET 200" -> number of requests

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(payload));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    let tooLarge = false;
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      if (tooLarge) return;
      body += chunk;
      if (Buffer.byteLength(body) > maxRequestBytes) {
        tooLarge = true;
        reject(Object.assign(new Error("Request body is too large"), { status: 413 }));
      }
    });
    request.on("end", () => {
      if (tooLarge) return;
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(Object.assign(new Error("Request must contain valid JSON"), { status: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function text(value, field, maxLength, required = false) {
  if (typeof value !== "string") {
    if (required) throw Object.assign(new Error(`${field} is required`), { status: 400 });
    return "";
  }
  const result = value.trim();
  if (required && !result) {
    throw Object.assign(new Error(`${field} is required`), { status: 400 });
  }
  if (result.length > maxLength) {
    throw Object.assign(new Error(`${field} must be ${maxLength} characters or fewer`), { status: 400 });
  }
  return result;
}

function getPhoto(value) {
  if (!value) return null;
  if (typeof value !== "object" || !allowedImageTypes.has(value.contentType) || typeof value.data !== "string") {
    throw Object.assign(new Error("Photo must be a supported image"), { status: 400 });
  }
  const match = value.data.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || match[1] !== value.contentType) {
    throw Object.assign(new Error("Photo data is invalid"), { status: 400 });
  }
  const size = Buffer.from(match[2], "base64").length;
  if (size > maxImageBytes) {
    throw Object.assign(new Error("Photo must be 5 MB or smaller"), { status: 400 });
  }
  return { contentType: value.contentType, data: value.data };
}

function requireAdmin(request, response) {
  const configuredToken = process.env.ADMIN_TOKEN;
  if (!configuredToken) {
    sendJson(response, 503, { error: "Admin access is not configured" });
    return false;
  }
  if (request.headers.authorization !== `Bearer ${configuredToken}`) {
    sendJson(response, 401, { error: "Admin token is invalid" });
    return false;
  }
  return true;
}

function servePage(response, fileName) {
  const filePath = path.join(publicDirectory, fileName);
  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendJson(response, 404, { error: "Page not found" });
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    });
    response.end(content);
  });
}

function publicItem(item) {
  const { contactEmail, claims, photo, ...visibleItem } = item;
  return photo ? { ...visibleItem, photoUrl: `/api/items/${item._id}/photo` } : visibleItem;
}

function adminItem(item) {
  const { photo, ...visibleItem } = item;
  return photo ? { ...visibleItem, photoUrl: `/api/items/${item._id}/photo` } : visibleItem;
}

function sendPhoto(response, photo) {
  const base64 = photo.data.slice(photo.data.indexOf(",") + 1);
  const content = Buffer.from(base64, "base64");
  response.writeHead(200, {
    "Content-Type": photo.contentType,
    "Content-Length": content.length,
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(content);
}

async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const route = url.pathname;

  // Health checks used by Docker and Kubernetes probes.
  // /healthz = the process is alive.  /readyz = the database also answers.
  if (request.method === "GET" && route === "/healthz") {
    sendJson(response, 200, { status: "ok" });
    return;
  }
  if (request.method === "GET" && route === "/readyz") {
    await client.db(databaseName).command({ ping: 1 });
    sendJson(response, 200, { status: "ready" });
    return;
  }
  if (request.method === "GET" && route === "/metrics") {
    response.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
    response.end(metricsText());
    return;
  }

  if (request.method === "GET" && route === "/") return servePage(response, "index.html");
  if (request.method === "GET" && route === "/admin") return servePage(response, "admin.html");

  if (request.method === "GET" && route === "/app.js") {
    response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "X-Content-Type-Options": "nosniff" });
    response.end(fs.readFileSync(path.join(publicDirectory, "app.js")));
    return;
  }
  if (request.method === "GET" && route === "/admin.js") {
    response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "X-Content-Type-Options": "nosniff" });
    response.end(fs.readFileSync(path.join(publicDirectory, "admin.js")));
    return;
  }
  if (request.method === "GET" && route === "/styles.css") {
    response.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "X-Content-Type-Options": "nosniff" });
    response.end(fs.readFileSync(path.join(publicDirectory, "styles.css")));
    return;
  }

  if (request.method === "GET" && route === "/api/items") {
    const filter = {};
    const type = url.searchParams.get("type");
    if (type === "lost" || type === "found") filter.type = type;
    const results = await items.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    sendJson(response, 200, results.map(publicItem));
    return;
  }

  const photoMatch = route.match(/^\/api\/items\/([a-f\d]{24})\/photo$/i);
  if (request.method === "GET" && photoMatch) {
    const item = await items.findOne({ _id: new ObjectId(photoMatch[1]) }, { projection: { photo: 1 } });
    if (!item || !item.photo) {
      sendJson(response, 404, { error: "Photo not found" });
      return;
    }
    sendPhoto(response, item.photo);
    return;
  }

  if (request.method === "POST" && route === "/api/items") {
    const body = await readJson(request);
    if (body.type !== "lost" && body.type !== "found") {
      throw Object.assign(new Error("Type must be lost or found"), { status: 400 });
    }
    const email = text(body.contactEmail, "Email", 254, true);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw Object.assign(new Error("Enter a valid email address"), { status: 400 });
    }
    const eventDate = text(body.eventDate, "Date", 10);

if (eventDate) {
  const parsedDate = new Date(`${eventDate}T00:00:00.000Z`);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) ||
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== eventDate
  ) {
    throw Object.assign(
      new Error("Date must be a valid date in YYYY-MM-DD format"),
      { status: 400 }
    );
  }
}
    const item = {
      type: body.type,
      title: text(body.title, "Item name", 100, true),
      category: text(body.category, "Category", 60, true),
      description: text(body.description, "Description", 1000, true),
      color: text(body.color, "Color", 60),
      location: text(body.location, "Location", 120, true),
      eventDate,
      photo: getPhoto(body.photo),
      contactEmail: email,
      status: "open",
      claims: [],
      createdAt: new Date(),
      updatedAt: new Date()
    };
    const result = await items.insertOne(item);
    sendJson(response, 201, publicItem({ ...item, _id: result.insertedId }));
    return;
  }

  const claimMatch = route.match(/^\/api\/items\/([a-f\d]{24})\/claims$/i);
  if (request.method === "POST" && claimMatch) {
    const body = await readJson(request);
    const claim = {
      name: text(body.name, "Your name", 100, true),
      email: text(body.email, "Email", 254, true),
      message: text(body.message, "Claim details", 1000, true),
      status: "pending",
      createdAt: new Date()
    };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claim.email)) {
      throw Object.assign(new Error("Enter a valid email address"), { status: 400 });
    }
    const result = await items.updateOne(
      { _id: new ObjectId(claimMatch[1]), type: "found", status: "open" },
      { $push: { claims: claim }, $set: { updatedAt: new Date() } }
    );
    if (!result.matchedCount) {
      sendJson(response, 404, { error: "This found item is no longer available to claim" });
      return;
    }
    sendJson(response, 201, { message: "Claim submitted for admin review" });
    return;
  }

  if (route.startsWith("/api/admin/") && !requireAdmin(request, response)) return;
  if (request.method === "GET" && route === "/api/admin/items") {
    const results = await items.find({}).sort({ createdAt: -1 }).limit(200).toArray();
    sendJson(response, 200, results.map(adminItem));
    return;
  }

  const adminItemMatch = route.match(/^\/api\/admin\/items\/([a-f\d]{24})$/i);
  if (request.method === "PATCH" && adminItemMatch) {
    const body = await readJson(request);
    const allowedStatuses = new Set(["open", "matched", "returned", "closed"]);
    if (!allowedStatuses.has(body.status)) {
      throw Object.assign(new Error("Status must be open, matched, returned, or closed"), { status: 400 });
    }
    const result = await items.findOneAndUpdate(
      { _id: new ObjectId(adminItemMatch[1]) },
      { $set: { status: body.status, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!result) {
      sendJson(response, 404, { error: "Item not found" });
      return;
    }
    sendJson(response, 200, adminItem(result));
    return;
  }

  sendJson(response, 404, { error: "Not found" });
}

function metricsText() {
  const lines = [
    "# HELP campusfind_http_requests_total HTTP requests handled, by method and status code.",
    "# TYPE campusfind_http_requests_total counter"
  ];
  for (const [key, count] of requestCounts) {
    const [method, code] = key.split(" ");
    lines.push(`campusfind_http_requests_total{method="${method}",code="${code}"} ${count}`);
  }
  const memory = process.memoryUsage();
  lines.push(
    "# HELP campusfind_process_resident_memory_bytes Memory used by the Node.js process.",
    "# TYPE campusfind_process_resident_memory_bytes gauge",
    `campusfind_process_resident_memory_bytes ${memory.rss}`,
    "# HELP campusfind_process_uptime_seconds Seconds since the app started.",
    "# TYPE campusfind_process_uptime_seconds gauge",
    `campusfind_process_uptime_seconds ${Math.round((Date.now() - startedAt) / 1000)}`
  );
  return lines.join("\n") + "\n";
}

function createServer() {
  return http.createServer((request, response) => {
    response.on("finish", () => {
      const key = `${request.method} ${response.statusCode}`;
      requestCounts.set(key, (requestCounts.get(key) || 0) + 1);
    });
    handleRequest(request, response).catch((error) => {
      if (!response.headersSent) {
        sendJson(response, error.status || 500, { error: error.status ? error.message : "Internal server error" });
      } else {
        response.destroy(error);
      }
      if (!error.status) console.error("Request failed:", error);
    });
  });
}

async function start() {
  await client.connect();
  items = client.db(databaseName).collection("items");
  await items.createIndex({ type: 1, status: 1, createdAt: -1 });
  const server = createServer();
  server.listen(port, "0.0.0.0", () => {
    console.log(`Lost and Found listening on port ${port}`);
  });
  // Kubernetes sends SIGTERM before stopping a pod: finish open requests, then exit.
  process.on("SIGTERM", () => {
    server.close(() => client.close().finally(() => process.exit(0)));
  });
}

// Run the server only when started with "node server.js".
// The unit tests import this file and use a fake database instead.
if (require.main === module) {
  start().catch((error) => {
    console.error("Could not start the application:", error);
    process.exitCode = 1;
  });
}

module.exports = {
  text,
  getPhoto,
  publicItem,
  adminItem,
  metricsText,
  createServer,
  setItemsCollection: (collection) => { items = collection; }
};
