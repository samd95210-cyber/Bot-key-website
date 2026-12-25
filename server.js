// Run: ADMIN_PASSWORD=yourpass BOT_SECRET=yoursecret node server.js   (Node 18+, no packages)
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { ADMIN_PASSWORD, BOT_SECRET, PORT = 3000, TRUST_PROXY } = process.env;
if (!ADMIN_PASSWORD || !BOT_SECRET) { console.error("Set ADMIN_PASSWORD and BOT_SECRET"); process.exit(1); }
const WAIT = 15000, DAY = 86400000, IP_LIMIT = 3, FILE = path.join(__dirname, "data.json");
let db = { keys: [], claims: [], ads: { top: "", bottom: "", full: "" } };
if (fs.existsSync(FILE)) db = JSON.parse(fs.readFileSync(FILE));
const save = () => { fs.writeFileSync(FILE + ".tmp", JSON.stringify(db)); fs.renameSync(FILE + ".tmp", FILE); };
const sessions = new Map(), fails = new Map();
const same = (a, b) => crypto.timingSafeEqual(...[a, b].map(x => crypto.createHash("sha256").update(String(x || "")).digest()));

const routes = {
  status(b, c) {
    const claim = c.mine.find(x => x.device === c.device);
    const locked = claim || c.byIp.length >= IP_LIMIT;
    const s = sessions.get(c.device) || { done: 0 };
    return { done: s.done, activeKey: claim?.key || null,
      cooldownUntil: locked ? (claim || c.byIp[0]).at + DAY : 0,
      stock: db.keys.filter(k => !k.claimedAt).length, ads: db.ads, wait: WAIT / 1000 };
  },
  "step-start"(b, c) {
    if (c.locked) throw "You already used your limit. Try again later.";
    const s = sessions.get(c.device) || { done: 0 };
    if (b.step !== s.done + 1) throw "Finish the previous ad first.";
    s.started = Date.now(); sessions.set(c.device, s); return {};
  },
  "step-complete"(b, c) {
    const s = sessions.get(c.device);
    if (!s?.started || b.step !== s.done + 1 || Date.now() - s.started < WAIT - 500) throw "Watch the full ad first.";
    s.done++; s.started = 0; return { done: s.done };
  },
  "claim-key"(b, c) {
    if (c.locked) throw "You already used your limit. Try again later.";
    if (sessions.get(c.device)?.done !== 3) throw "Watch all 3 ads first.";
    const k = db.keys.find(k => !k.claimedAt);
    if (!k) throw "Out of keys. Please check back soon.";
    const at = Date.now(); k.claimedAt = at;
    db.claims.push({ device: c.device, ip: c.ip, key: k.key, at }); sessions.delete(c.device); save();
    return { key: k.key, cooldownUntil: at + DAY };
  },
  "admin/info": () => ({ unused: db.keys.filter(k => !k.claimedAt).length, total: db.keys.length, ads: db.ads }),
  "admin/keys"(b) {
    const have = new Set(db.keys.map(k => k.key));
    let added = 0;
    for (const key of String(b.keys || "").split(/\s+/)) if (key && !have.has(key)) { have.add(key); db.keys.push({ key }); added++; }
    save(); return { added };
  },
  "admin/ads"(b) { for (const n of ["top", "bottom", "full"]) db.ads[n] = String(b[n] || ""); save(); return {}; },
  // Your bot calls this when a user sends /redeem KEY
  "bot/redeem"(b) {
    const k = db.keys.find(k => k.key === b.key && k.claimedAt);
    if (!k || k.usedBy) throw "Invalid or already used key.";
    if (!b.userId) throw "userId is required.";
    k.usedBy = String(b.userId); save(); return { ok: true };
  }
};

http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const send = (code, body, type = "application/json") => { res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(body); };
  if (req.method === "GET") {
    const file = { "/": "index.html", "/admin": "admin.html" }[url];
    return file ? send(200, fs.readFileSync(path.join(__dirname, "public", file)), "text/html; charset=utf-8") : send(404, "Not found", "text/plain");
  }
  let raw = "";
  req.on("data", d => { raw += d; if (raw.length > 2e6) req.destroy(); });
  req.on("end", () => {
    try {
      const name = url.replace("/api/", ""), fn = Object.hasOwn(routes, name) && routes[name];
      if (!fn) return send(404, "{}");
      const b = JSON.parse(raw || "{}");
      const ip = (TRUST_PROXY && req.headers["x-forwarded-for"]?.split(",").pop().trim()) || req.socket.remoteAddress;
      if (name.startsWith("admin/") || name.startsWith("bot/")) {
        const f = fails.get(ip);
        if (f && f.n >= 10 && Date.now() - f.at < 900000) throw "Too many attempts. Wait 15 minutes.";
        const ok = name.startsWith("admin/") ? same(req.headers["x-secret"], ADMIN_PASSWORD) : same(req.headers["x-secret"], BOT_SECRET);
        if (!ok) { fails.set(ip, { n: (f?.n || 0) + 1, at: Date.now() }); return send(401, '{"error":"Wrong password."}'); }
      }
      const device = String(b.deviceId || "").slice(0, 64);
      if (!device && !name.includes("/")) throw "Missing device.";
      const mine = db.claims.filter(x => Date.now() - x.at < DAY);
      const byIp = mine.filter(x => x.ip === ip);
      const locked = mine.some(x => x.device === device) || byIp.length >= IP_LIMIT;
      send(200, JSON.stringify(fn(b, { ip, device, mine, byIp, locked })));
    } catch (e) { send(400, JSON.stringify({ error: typeof e === "string" ? e : "Request failed." })); }
  });
}).listen(PORT, () => console.log("Running on port " + PORT));
