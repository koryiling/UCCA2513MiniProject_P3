// Administrator page for the Student Life module (admin.html): add, edit and delete facilities, hostel rooms,
// virtual tours, photos, clubs, events and FAQs without redeploying the chatbot.
//
// Administrators are separate from student accounts: their own table (admins), their own login and their own
// cookie. The first account is created by npm run db:setup from ADMIN_USERNAME and ADMIN_PASSWORD in server/.env.
// Passwords are salted scrypt hashes (same as students); the session token is random and only its SHA-256 hash is stored.
// Every change runs inside a MySQL transaction (ACID) so a record is never saved half-way.
const crypto = require("crypto");
const express = require("express");
const pool = require("./db");
const { checkPassword, readCookie, sha256 } = require("./auth");
const { splitTags } = require("./studentlife");

const COOKIE = "uaa_admin";
const SESSION_HOURS = 8;
const MAX_FAILS = 5;                 // failed logins allowed per IP ...
const FAIL_WINDOW_MS = 15 * 60 * 1000; // ... within 15 minutes

// ---------- What can be edited ----------
// type: text | textarea | number | date | bool | select | tags | url
// idPrefix: records get the next free id, e.g. FAC-006; rooms use an automatic number instead.
const TEXT = (name, label, extra = {}) => ({ name, label, type: "text", max: 200, ...extra });
const AREA = (name, label, extra = {}) => ({ name, label, type: "textarea", max: 3000, ...extra });
const CAMPUS = { name: "campus", label: "Campus", type: "select", required: true, options: ["Kampar", "Sungai Long"] };
const DESCS = [AREA("desc_en", "Description (English)"), AREA("desc_zh", "Description (中文)"), AREA("desc_ms", "Description (Bahasa Melayu)")];

const ENTITIES = {
  facilities: {
    label: "Facilities & hostels", table: "sl_facilities", pk: "facility_id", idPrefix: "FAC-", idPad: 3, order: "facility_id",
    fields: [
      CAMPUS,
      TEXT("name", "Name", { required: true, max: 150 }),
      { name: "category", label: "Category", type: "select", required: true, options: ["Library", "Laboratory", "SportsComplex", "Hostel"] },
      ...DESCS,
      TEXT("operating_hours", "Operating hours", { max: 150 }),
      { name: "total_seats", label: "Total seats (leave empty if not published)", type: "number", min: 0, max: 100000 },
      { name: "digital_resources", label: "Digital resources", type: "bool" },
      TEXT("lab_type", "Laboratory type", { max: 100 }),
      AREA("equipment_list", "Equipment (separate items with |)", { max: 2000 }),
      TEXT("sports_type", "Sports offered"),
      { name: "booking_required", label: "Booking required", type: "bool" },
      TEXT("transport", "Transport (hostels)"),
      TEXT("rent_note", "Rent as published, when it has no room type or period (hostels), e.g. RM185 - RM380/pax"),
      { name: "rent_pax_min", label: "Lowest per-person rent in RM from that note (used by the rent filter)", type: "number", min: 0, max: 100000 },
      { name: "distance_km", label: "Distance to campus in km (empty if not published)", type: "number", min: 0, max: 99, decimals: true },
      TEXT("contact", "Contact"),
      { name: "source_url", label: "Official source URL", type: "url", required: true, max: 300 },
      { name: "last_checked", label: "Last checked", type: "date", required: true },
      { name: "is_sample", label: "Sample (demo) data", type: "bool" },
    ],
  },
  hostel_rooms: {
    label: "Hostel rooms & rent", table: "sl_hostel_rooms", pk: "room_id", auto: true, order: "facility_id, room_type",
    fields: [
      TEXT("facility_id", "Facility id (e.g. FAC-004)", { required: true, max: 12 }),
      { name: "room_type", label: "Room type", type: "select", required: true, options: ["Single", "Double"] },
      { name: "rent_min", label: "Monthly rent from (RM)", type: "number", required: true, min: 0, max: 100000 },
      { name: "rent_max", label: "Monthly rent to (RM)", type: "number", required: true, min: 0, max: 100000 },
    ],
  },
  tours: {
    label: "Virtual tours", table: "sl_tours", pk: "tour_id", idPrefix: "TOUR-", idPad: 2, order: "tour_id",
    fields: [
      CAMPUS,
      TEXT("facility_id", "Facility id (empty = general campus tour)", { max: 12 }),
      TEXT("title", "Title", { required: true, max: 150 }),
      { name: "tour_url", label: "Tour URL", type: "url", required: true, max: 300 },
      { name: "is_general", label: "General campus tour (fallback)", type: "bool" },
      { name: "embeddable", label: "Offer to show this tour inside the page", type: "bool" },
    ],
  },
  photos: {
    label: "Photos", table: "sl_photos", pk: "photo_id", idPrefix: "IMG-", idPad: 2, order: "facility_id, campus, sort_order",
    fields: [
      TEXT("facility_id", "Facility id (empty = a campus photo for the Virtual Campus Tour section)", { max: 12 }),
      { name: "campus", label: "Campus (for a campus photo)", type: "select", options: ["Kampar", "Sungai Long"] },
      { name: "image_url", label: "Image URL or site path, e.g. images/life/library.jpg (empty = not added yet)", type: "url", max: 300, allowRelative: true },
      { name: "is_360", label: "360° panorama (a 2:1 equirectangular image)", type: "bool" },
      TEXT("caption_en", "Caption (English)", { required: true }), TEXT("caption_zh", "Caption (中文)"), TEXT("caption_ms", "Caption (Bahasa Melayu)"),
      TEXT("credit", "Credit: author and licence, if not the team's own photo (e.g. Jane Tan, CC BY 4.0)"),
      { name: "credit_url", label: "Credit link (the photo's licence page)", type: "url", max: 300 },
      { name: "sort_order", label: "Order", type: "number", min: 0, max: 999 },
    ],
  },
  clubs: {
    label: "Clubs", table: "sl_clubs", pk: "club_id", idPrefix: "CLB-", idPad: 3, order: "club_id",
    fields: [
      CAMPUS,
      TEXT("name", "Name", { required: true, max: 150 }), TEXT("club_group", "Club group", { required: true, max: 80 }),
      ...DESCS,
      { name: "interest_tags", label: "Interest tags (comma separated, lowercase)", type: "tags", required: true },
      { name: "popularity", label: "Popularity (higher = more popular)", type: "number", min: 0, max: 100000 },
      { name: "source_url", label: "Official source URL", type: "url", required: true, max: 300 },
      { name: "is_sample", label: "Sample (demo) data", type: "bool" },
    ],
  },
  events: {
    label: "Events", table: "sl_events", pk: "event_id", idPrefix: "EVT-", idPad: 3, order: "event_date DESC",
    fields: [
      CAMPUS,
      TEXT("title", "Title", { required: true }), TEXT("venue", "Venue", { required: true }),
      { name: "event_date", label: "Date", type: "date", required: true },
      TEXT("club_id", "Organising club id (empty = none)", { max: 12 }),
      ...DESCS,
      { name: "interest_tags", label: "Interest tags (comma separated, lowercase)", type: "tags", required: true },
      { name: "source_url", label: "Official source URL", type: "url", required: true, max: 300 },
      { name: "is_sample", label: "Sample (demo) data", type: "bool" },
    ],
  },
  faqs: {
    label: "FAQs", table: "sl_faqs", pk: "faq_id", idPrefix: "FAQ-", idPad: 3, order: "faq_id",
    fields: [
      { name: "campus", label: "Campus", type: "select", required: true, options: ["Kampar", "Sungai Long", "Both"] },
      { name: "category", label: "Category", type: "select", required: true, options: ["Accommodation", "Campus Safety", "International Support", "Student Services"] },
      TEXT("question", "Question (English)", { required: true, max: 300 }), AREA("answer", "Answer (English)", { required: true }),
      TEXT("question_zh", "Question (中文)", { max: 300 }), AREA("answer_zh", "Answer (中文)"),
      TEXT("question_ms", "Question (Bahasa Melayu)", { max: 300 }), AREA("answer_ms", "Answer (Bahasa Melayu)"),
      TEXT("keywords", "Search keywords (space separated, any language)", { max: 300 }),
      { name: "source_url", label: "Official source URL", type: "url", required: true, max: 300 },
    ],
  },
};

class InputError extends Error {}

// Check one value against its field definition; returns the value to store (null = empty)
function cleanValue(field, raw) {
  const empty = raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
  if (field.type === "bool") return raw === true || raw === 1 || raw === "1" || raw === "true" ? 1 : 0;
  if (empty) {
    if (field.required) throw new InputError(`${field.label} is required.`);
    return null;
  }
  const bad = msg => { throw new InputError(`${field.label}: ${msg}`); };
  switch (field.type) {
    case "number": {
      const n = Number(raw);
      if (!Number.isFinite(n) || (!field.decimals && !Number.isInteger(n))) bad("enter a number.");
      if (n < (field.min ?? -Infinity) || n > (field.max ?? Infinity)) bad(`must be between ${field.min} and ${field.max}.`);
      return n;
    }
    case "date": {
      const s = String(raw).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) bad("use the format YYYY-MM-DD.");
      return s;
    }
    case "select":
      if (!field.options.includes(raw)) bad(`choose one of ${field.options.join(", ")}.`);
      return raw;
    case "tags": {
      const tags = splitTags(raw);
      if (!tags.length || tags.some(t => !/^[a-z][a-z-]{1,29}$/.test(t))) bad("use lowercase words separated by commas (e.g. sports, badminton).");
      return tags.join(",");
    }
    case "url": {
      const s = String(raw).trim();
      if (s.length > (field.max || 300)) bad("too long.");
      if (!/^https?:\/\/\S+$/i.test(s) && !(field.allowRelative && /^[\w./-]+$/.test(s) && !s.includes(".."))) bad("enter a full web address starting with https://.");
      return s;
    }
    default: {
      const s = String(raw).trim();
      if (s.length > (field.max || 200)) bad(`at most ${field.max || 200} characters.`);
      return s;
    }
  }
}

function validate(entity, data) {
  const out = {};
  for (const f of entity.fields) out[f.name] = cleanValue(f, data?.[f.name]);
  return out;
}

// Turn database errors into a message the administrator can act on
function friendlyError(err) {
  if (err instanceof InputError) return { status: 400, message: err.message };
  if (err.code === "ER_DUP_ENTRY") return { status: 400, message: "That record already exists (a duplicate id, room type or tour)." };
  if (err.code === "ER_NO_REFERENCED_ROW_2") return { status: 400, message: "The facility or club id does not exist." };
  if (err.code === "ER_DATA_TOO_LONG") return { status: 400, message: "A value is too long." };
  return null;
}

// Create (id = null) or update one record inside a transaction. Returns the record id.
async function saveRecord(entityName, id, data) {
  const E = ENTITIES[entityName];
  const values = validate(E, data);
  if (entityName === "hostel_rooms" && values.rent_min > values.rent_max) throw new InputError("Rent from must not be more than rent to.");
  if (entityName === "photos" && !values.facility_id && !values.campus) throw new InputError("Enter a facility id, or choose a campus for a campus photo.");
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const cols = E.fields.map(f => f.name);
    if (id == null) {
      let newId = null;
      if (!E.auto) {
        const [[row]] = await conn.query(
          `SELECT MAX(CAST(SUBSTRING(${E.pk}, ?) AS UNSIGNED)) AS n FROM ${E.table} FOR UPDATE`, [E.idPrefix.length + 1]);
        newId = E.idPrefix + String((row.n || 0) + 1).padStart(E.idPad, "0");
      }
      const [res] = await conn.query(
        `INSERT INTO ${E.table} (${E.auto ? "" : E.pk + ", "}${cols.join(", ")}) VALUES (${E.auto ? "" : "?, "}${cols.map(() => "?").join(", ")})`,
        [...(E.auto ? [] : [newId]), ...cols.map(c => values[c])]);
      id = E.auto ? res.insertId : newId;
    } else {
      const [res] = await conn.query(`UPDATE ${E.table} SET ${cols.map(c => `${c} = ?`).join(", ")} WHERE ${E.pk} = ?`, [...cols.map(c => values[c]), id]);
      if (!res.affectedRows) throw Object.assign(new InputError("Record not found."), { notFound: true });
    }
    await conn.commit();
    return id;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// The three updates named in the design report
const updateFacility = (id, data) => saveRecord("facilities", id, data);
const updateEvent = (id, data) => saveRecord("events", id, data);
const updateFAQ = (id, data) => saveRecord("faqs", id, data);

// ---------- Login ----------
const fails = new Map(); // ip -> { count, since }
function tooManyFails(ip) {
  const f = fails.get(ip);
  if (!f) return false;
  if (Date.now() - f.since > FAIL_WINDOW_MS) { fails.delete(ip); return false; }
  return f.count >= MAX_FAILS;
}

async function loadAdmin(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const [rows] = await pool.query(
    `SELECT a.admin_id, a.username FROM admin_sessions s JOIN admins a ON a.admin_id = s.admin_id
      WHERE s.token_hash = ? AND s.expires_at > NOW()`, [sha256(token)]);
  return rows[0] || null;
}

async function requireAdmin(req, res, next) {
  try {
    req.admin = await loadAdmin(req);
    if (!req.admin) return res.status(401).json({ error: "Please log in as an administrator." });
    next();
  } catch (err) {
    next(err);
  }
}

const router = express.Router();

// { username, password } -> logs in (cookie uaa_admin)
router.post("/login", async (req, res, next) => {
  const ip = req.ip;
  if (tooManyFails(ip)) return res.status(429).json({ error: "Too many failed attempts. Try again in 15 minutes." });
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  try {
    const [rows] = await pool.query("SELECT admin_id, username, password_hash FROM admins WHERE username = ?", [username]);
    if (!rows.length || !checkPassword(password, rows[0].password_hash)) {
      const f = fails.get(ip);
      fails.set(ip, f && Date.now() - f.since <= FAIL_WINDOW_MS ? { ...f, count: f.count + 1 } : { count: 1, since: Date.now() });
      return res.status(401).json({ error: "Wrong username or password." }); // same answer for both, so usernames cannot be guessed
    }
    fails.delete(ip);
    await pool.query("DELETE FROM admin_sessions WHERE expires_at <= NOW()");
    const token = crypto.randomBytes(32).toString("hex");
    await pool.query("INSERT INTO admin_sessions (token_hash, admin_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR))",
      [sha256(token), rows[0].admin_id, SESSION_HOURS]);
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: "strict", path: "/", maxAge: SESSION_HOURS * 3600 * 1000 });
    res.json({ admin: { username: rows[0].username } });
  } catch (err) {
    next(err);
  }
});

router.post("/logout", async (req, res, next) => {
  try {
    const token = readCookie(req, COOKIE);
    if (token) await pool.query("DELETE FROM admin_sessions WHERE token_hash = ?", [sha256(token)]);
    res.clearCookie(COOKIE, { path: "/" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get("/me", requireAdmin, (req, res) => res.json({ admin: { username: req.admin.username } }));

// What the admin page can edit: entity names, labels and fields
router.get("/schema", requireAdmin, (req, res) => {
  res.json(Object.entries(ENTITIES).map(([name, e]) => ({
    name, label: e.label, pk: e.pk, fields: e.fields,
  })));
});

// ---------- Chatbot feedback: how students rated the answers, and the 👎 questions to fix ----------
// The 👎 questions are the ones to add (with the right intent) to database/sl-intent-utterances.json, or to answer in the data.
router.get("/chat-feedback", requireAdmin, async (req, res, next) => {
  try {
    const [byIntent] = await pool.query(
      `SELECT intent_code, source, COUNT(*) AS answers, SUM(feedback = 1) AS up, SUM(feedback = -1) AS down
         FROM chat_logs GROUP BY intent_code, source ORDER BY SUM(feedback = -1) DESC, COUNT(*) DESC`);
    const [down] = await pool.query(
      `SELECT log_id, created_at, lang, user_message, intent_code, source, feedback_reason
         FROM chat_logs WHERE feedback = -1 ORDER BY log_id DESC LIMIT 100`);
    res.json({ byIntent: byIntent.map(r => ({ ...r, up: Number(r.up), down: Number(r.down) })), down });
  } catch (err) {
    next(err);
  }
});

// ---------- Records: GET/POST /api/admin/<entity>, PUT/DELETE /api/admin/<entity>/<id> ----------
function entityOf(req, res, next) {
  req.entity = Object.hasOwn(ENTITIES, req.params.entity) ? ENTITIES[req.params.entity] : null;
  if (!req.entity) return res.status(404).json({ error: "Unknown data type." });
  next();
}
const handle = fn => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.notFound) return res.status(404).json({ error: err.message });
    const friendly = friendlyError(err);
    if (friendly) return res.status(friendly.status).json({ error: friendly.message });
    next(err);
  }
};

router.get("/:entity", requireAdmin, entityOf, handle(async (req, res) => {
  const E = req.entity;
  const [rows] = await pool.query(`SELECT * FROM ${E.table} ORDER BY ${E.order}`);
  res.json({ pk: E.pk, rows });
}));

router.post("/:entity", requireAdmin, entityOf, handle(async (req, res) => {
  const id = await saveRecord(req.params.entity, null, req.body);
  res.status(201).json({ id });
}));

router.put("/:entity/:id", requireAdmin, entityOf, handle(async (req, res) => {
  const id = req.entity.auto ? Number(req.params.id) : req.params.id;
  await saveRecord(req.params.entity, id, req.body);
  res.json({ id });
}));

router.delete("/:entity/:id", requireAdmin, entityOf, handle(async (req, res) => {
  const E = req.entity;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(`DELETE FROM ${E.table} WHERE ${E.pk} = ?`, [E.auto ? Number(req.params.id) : req.params.id]);
    await conn.commit();
    if (!r.affectedRows) return res.status(404).json({ error: "Record not found." });
    res.json({ ok: true });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

module.exports = { router, requireAdmin, updateFacility, updateEvent, updateFAQ, saveRecord, cleanValue, ENTITIES };
