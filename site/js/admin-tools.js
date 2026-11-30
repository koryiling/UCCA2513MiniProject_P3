// Admin page for the Student Life data (admin.html). Talks to /api/admin/... (server/admin.js).
// The login is separate from student accounts; the session is an HttpOnly cookie, so no password is kept in the browser.
// The page is English only (it is for staff). Load after i18n.js and script.js.

let ADMIN = { schema: [], entity: null, rows: [], pk: "" };

async function adminApi(path, options = {}) {
  const res = await fetch("/api/admin" + path, {
    ...options,
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* no body */ }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

const adminRoot = () => document.getElementById("adminRoot");
const adminMsg = (text, bad = false) => {
  const el = document.getElementById("adminMsg");
  if (el) { el.textContent = text; el.className = "admin-msg" + (bad ? " bad" : ""); el.hidden = !text; }
};

// ---------- Login ----------
function adminShowLogin(message = "") {
  adminRoot().innerHTML = `
    <form class="tool-form admin-login" id="adminLogin" autocomplete="on">
      <h2>Administrator login</h2>
      <p class="error" id="adminLoginError" ${message ? "" : "hidden"}>${escapeHtml(message)}</p>
      <label class="field"><span>Username</span><input name="username" autocomplete="username" required maxlength="50"></label>
      <label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required maxlength="200"></label>
      <button class="btn btn-dark" type="submit">Log in</button>
    </form>`;
  document.getElementById("adminLogin").addEventListener("submit", async e => {
    e.preventDefault();
    const form = new FormData(e.target);
    try {
      await adminApi("/login", { method: "POST", body: { username: form.get("username"), password: form.get("password") } });
      await adminShowApp();
    } catch (err) {
      const box = document.getElementById("adminLoginError");
      box.textContent = err.message;
      box.hidden = false;
    }
  });
}

// ---------- Editor ----------
async function adminShowApp() {
  ADMIN.schema = await adminApi("/schema");
  adminRoot().innerHTML = `
    <div class="admin-bar"><span class="muted">Logged in as administrator</span>
      <button class="btn btn-outline btn-sm" type="button" id="adminLogout">Log out</button></div>
    <div class="admin-tabs" id="adminTabs">${ADMIN.schema.map(s => `<button type="button" data-entity="${s.name}">${escapeHtml(s.label)}</button>`).join("")}
      <button type="button" data-feedback="1">Chat feedback</button></div>
    <div class="admin-msg" id="adminMsg" hidden></div>
    <div id="adminForm"></div>
    <div id="adminList"></div>`;
  document.getElementById("adminLogout").addEventListener("click", async () => {
    await adminApi("/logout", { method: "POST" }).catch(() => {});
    adminShowLogin();
  });
  document.getElementById("adminTabs").addEventListener("click", e => {
    if (e.target.dataset.entity) adminOpen(e.target.dataset.entity);
    if (e.target.dataset.feedback) adminShowFeedback();
  });
  await adminOpen(ADMIN.schema[0].name);
}

// How students rated the chatbot's answers (👍/👎), and the 👎 questions: add them with the right intent to
// database/sl-intent-utterances.json, or fix the data the answer came from.
async function adminShowFeedback() {
  document.querySelectorAll("#adminTabs button").forEach(b => b.classList.toggle("active", Boolean(b.dataset.feedback)));
  adminMsg("");
  document.getElementById("adminForm").innerHTML = "";
  let data;
  try {
    data = await adminApi("/chat-feedback");
  } catch (err) {
    if (err.status === 401) return adminShowLogin("Your session has ended. Please log in again.");
    return adminMsg(err.message, true);
  }
  const REASONS = { wrong: "Wrong answer", not_asked: "Not what I asked", missing: "Missing information" };
  const rated = data.byIntent.reduce((s, r) => s + r.up + r.down, 0);
  const up = data.byIntent.reduce((s, r) => s + r.up, 0);
  document.getElementById("adminList").innerHTML = `
    <h2>Chat feedback</h2>
    <p class="muted">${rated ? `${up} of ${rated} rated answers were helpful (${Math.round(100 * up / rated)}%).` : "No answers have been rated yet."}</p>
    <h3>By question type</h3>
    <div class="table-scroll"><table class="admin-table">
      <thead><tr><th>Intent</th><th>Answered by</th><th>Answers</th><th>👍</th><th>👎</th></tr></thead>
      <tbody>${data.byIntent.map(r => `<tr><td>${escapeHtml(r.intent_code)}</td><td>${escapeHtml(r.source)}</td><td>${r.answers}</td><td>${r.up}</td><td>${r.down}</td></tr>`).join("")}</tbody>
    </table></div>
    <h3>Answers rated 👎 (latest 100)</h3>
    ${data.down.length ? `<div class="table-scroll"><table class="admin-table">
      <thead><tr><th>When</th><th>Question</th><th>Intent found</th><th>Reason</th></tr></thead>
      <tbody>${data.down.map(r => `<tr><td>${escapeHtml(new Date(r.created_at).toLocaleString("en-GB"))}</td><td>${escapeHtml(r.user_message)}</td>
        <td>${escapeHtml(r.intent_code)} (${escapeHtml(r.source)})</td><td>${escapeHtml(REASONS[r.feedback_reason] || "")}</td></tr>`).join("")}</tbody>
    </table></div>` : `<p class="muted">None yet.</p>`}`;
}

async function adminOpen(name) {
  ADMIN.entity = ADMIN.schema.find(s => s.name === name);
  document.querySelectorAll("#adminTabs button").forEach(b => b.classList.toggle("active", b.dataset.entity === name));
  adminMsg("");
  try {
    const data = await adminApi("/" + name);
    ADMIN.rows = data.rows;
    ADMIN.pk = data.pk;
  } catch (err) {
    if (err.status === 401) return adminShowLogin("Your session has ended. Please log in again.");
    adminMsg(err.message, true);
    return;
  }
  adminRenderForm(null);
  adminRenderList();
}

function adminRenderList() {
  const E = ADMIN.entity;
  const cols = [{ name: ADMIN.pk, label: "ID" }, ...E.fields.filter(f => f.type !== "textarea").slice(0, 5)];
  const cell = (row, c) => {
    const v = row[c.name];
    if (c.type === "bool") return v ? "Yes" : "";
    return escapeHtml(v == null ? "" : String(v).slice(0, 80));
  };
  document.getElementById("adminList").innerHTML = `
    <div class="admin-bar"><h2>${escapeHtml(E.label)} (${ADMIN.rows.length})</h2>
      <button class="btn btn-dark btn-sm" type="button" id="adminNew">Add new</button></div>
    <div class="table-scroll"><table class="admin-table">
      <thead><tr>${cols.map(c => `<th>${escapeHtml(c.label)}</th>`).join("")}<th></th></tr></thead>
      <tbody>${ADMIN.rows.map(r => `<tr>${cols.map(c => `<td>${cell(r, c)}</td>`).join("")}
        <td><button class="link-btn" type="button" data-edit="${escapeHtml(String(r[ADMIN.pk]))}">Edit</button>
            <button class="link-btn" type="button" data-del="${escapeHtml(String(r[ADMIN.pk]))}">Delete</button></td></tr>`).join("")}</tbody>
    </table></div>`;
  document.getElementById("adminNew").addEventListener("click", () => { adminRenderForm(null); window.scrollTo({ top: 0, behavior: "smooth" }); });
  document.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => {
    adminRenderForm(ADMIN.rows.find(r => String(r[ADMIN.pk]) === b.dataset.edit));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));
  document.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => adminDelete(b.dataset.del)));
}

function adminField(f, value) {
  const v = value == null ? "" : value;
  const label = `<span>${escapeHtml(f.label)}${f.required ? " *" : ""}</span>`;
  if (f.type === "bool") return `<label class="field-check"><input type="checkbox" name="${f.name}"${value ? " checked" : ""}> ${escapeHtml(f.label)}</label>`;
  if (f.type === "textarea") return `<label class="field">${label}<textarea name="${f.name}" maxlength="${f.max || 3000}">${escapeHtml(v)}</textarea></label>`;
  if (f.type === "select") return `<label class="field">${label}<select name="${f.name}">${f.required ? "" : '<option value=""></option>'}${f.options.map(o => `<option${o === v ? " selected" : ""}>${escapeHtml(o)}</option>`).join("")}</select></label>`;
  const type = f.type === "number" ? "number" : f.type === "date" ? "date" : "text";
  const step = f.type === "number" ? (f.decimals ? ' step="0.1"' : ' step="1"') : "";
  return `<label class="field">${label}<input name="${f.name}" type="${type}"${step} value="${escapeHtml(v)}" maxlength="${f.max || 300}"></label>`;
}

// row = null: a new record; otherwise edit that record
function adminRenderForm(row) {
  const E = ADMIN.entity;
  const form = document.getElementById("adminForm");
  form.innerHTML = `<form class="admin-form" id="adminRecord" autocomplete="off">
    <h3 style="grid-column:1/-1;margin:0 0 10px">${row ? `Edit ${escapeHtml(String(row[ADMIN.pk]))}` : "Add new"} · ${escapeHtml(E.label)}</h3>
    ${E.fields.map(f => adminField(f, row ? row[f.name] : f.type === "date" ? "" : null)).join("")}
    <div class="admin-actions">
      <button class="btn btn-dark" type="submit">${row ? "Save changes" : "Add"}</button>
      ${row ? '<button class="btn btn-outline" type="button" id="adminCancel">Cancel</button>' : ""}
    </div></form>`;
  const cancel = document.getElementById("adminCancel");
  if (cancel) cancel.addEventListener("click", () => adminRenderForm(null));
  document.getElementById("adminRecord").addEventListener("submit", async e => {
    e.preventDefault();
    const body = {};
    for (const f of E.fields) {
      const el = e.target.elements[f.name];
      body[f.name] = f.type === "bool" ? el.checked : el.value;
    }
    try {
      if (row) await adminApi(`/${E.name}/${encodeURIComponent(row[ADMIN.pk])}`, { method: "PUT", body });
      else await adminApi(`/${E.name}`, { method: "POST", body });
      await adminOpen(E.name);
      adminMsg(row ? "Saved." : "Added.");
    } catch (err) {
      if (err.status === 401) return adminShowLogin("Your session has ended. Please log in again.");
      adminMsg(err.message, true);
    }
  });
}

async function adminDelete(id) {
  if (!confirm(`Delete ${id}? This cannot be undone.`)) return;
  try {
    await adminApi(`/${ADMIN.entity.name}/${encodeURIComponent(id)}`, { method: "DELETE" });
    await adminOpen(ADMIN.entity.name);
    adminMsg("Deleted.");
  } catch (err) {
    if (err.status === 401) return adminShowLogin("Your session has ended. Please log in again.");
    adminMsg(err.message, true);
  }
}

async function initAdmin() {
  try {
    await adminApi("/me");
    await adminShowApp();
  } catch (err) {
    adminShowLogin(err.status === 401 || !err.status ? "" : err.message);
  }
}
