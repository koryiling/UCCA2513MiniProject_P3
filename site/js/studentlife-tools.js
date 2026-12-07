// Student Life page (Module 4): campus choice, virtual tour and photos, facility and hostel filter, clubs and events,
// international support, FAQ search (accommodation, safety, student services), and the interest quiz with club recommendations.
// Data comes from MySQL through the backend: GET /api/studentlife-data once, then /api/studentlife/facilities,
// /api/studentlife/faq and POST /api/studentlife/recommend (see server/studentlife.js).
// Load after i18n.js, i18n-studentlife.js and script.js.

let SL = null;
let slCampus = ""; // "" = both campuses, otherwise "Kampar" or "Sungai Long"
const slRefresh = {}; // section name -> function that redraws it for the chosen campus

const slPick = obj => (obj && (obj[getLang()] || obj.en)) || "";
const slDate = iso => {
  const [y, m, d] = String(iso).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString({ en: "en-GB", zh: "zh-CN", ms: "ms-MY" }[getLang()],
    { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};
const slRm = n => `RM${Number(n).toLocaleString("en-MY")}`;
const slTags = tags => `<p class="sl-tags" aria-label="${escapeHtml(t("sl.tags"))}">${tags.map(x => `<span class="tag">${escapeHtml(x)}</span>`).join(" ")}</p>`;
const slSampleTag = isSample => (isSample ? ` <span class="tag sl-sample">${t("sl.sample")}</span>` : "");
const slCampusTag = campus => `<span class="tag sl-campus-tag">${escapeHtml(t("sl.campus." + campus))}</span>`;
const slInScope = campus => !slCampus || campus === slCampus || campus === "Both"; // is a record of this campus shown now?
const slSafeUrl = url => (/^https?:\/\//i.test(url) ? url : "#"); // only web links from the database become <a href>
const slSource = (url, date) => `<p class="source">${t("sl.source")}: <a href="${escapeHtml(slSafeUrl(url))}" target="_blank" rel="noopener">UTAR ↗</a>` +
  (date ? `, ${slFmt(t("sl.checked"), { date: slDate(date) })}` : "") + "</p>";

async function slLoad() {
  const res = await fetch("/api/studentlife-data");
  if (!res.ok) throw new Error("HTTP " + res.status);
  SL = await res.json();
}

function slUnavailable(root) {
  root.innerHTML = `<p class="tip">${t("sl.unavailable")}</p>`;
}

// ---------- Campus choice: one choice for the whole page (remembered in this browser until the page is reloaded) ----------
// Tabs in the sticky bar (Kampar | Sungai Long | Both campuses). The chosen campus also goes to the chat window
// (window.chatCampus), so a question asked on this page is answered for that campus unless it names another one.
function slRenderCampusPick(box) {
  // Reloading the page (F5 or Ctrl+F5) starts again with no campus chosen, like the chat (script.js)
  try { if (performance.getEntriesByType("navigation")[0]?.type === "reload") localStorage.removeItem("uaa_sl_campus"); } catch { /* no storage */ }
  try { slCampus = ["Kampar", "Sungai Long"].includes(localStorage.getItem("uaa_sl_campus")) ? localStorage.getItem("uaa_sl_campus") : ""; } catch { /* no storage */ }
  const campuses = SL.campuses || ["Kampar", "Sungai Long"];
  const options = [...campuses.map(c => [c, t("sl.campus." + c)]), ["", t("sl.campus.all")]];
  box.innerHTML = `<div class="sl-campus-tabs" role="group" aria-label="${escapeHtml(t("sl.campus.pick"))}">
    ${options.map(([value, label]) => `<button type="button" class="sl-tab${value === slCampus ? " active" : ""}" data-campus="${escapeHtml(value)}" aria-pressed="${value === slCampus}">${escapeHtml(label)}</button>`).join("")}</div>`;
  window.chatCampus = slCampus;
  slSetCampus = value => {
    slCampus = value;
    window.chatCampus = value;
    try { localStorage.setItem("uaa_sl_campus", slCampus); } catch { /* no storage */ }
    box.querySelectorAll("[data-campus]").forEach(x => {
      x.classList.toggle("active", x.dataset.campus === value);
      x.setAttribute("aria-pressed", String(x.dataset.campus === value));
    });
    return Promise.all(Object.values(slRefresh).map(fn => fn()));
  };
  box.querySelectorAll("[data-campus]").forEach(b => b.addEventListener("click", () => slSetCampus(b.dataset.campus)));
}

// ---------- Campus cards: one per campus with a photo and what it has (counted from the database); click to choose ----------
function slRenderCampusCards(box) {
  const draw = () => {
    const campuses = SL.campuses || ["Kampar", "Sungai Long"];
    box.innerHTML = `<p class="sl-cc-title">${t("sl.cc.pick")}</p><div class="sl-cc-grid">${campuses.map(c => {
      const fac = SL.facilities.filter(f => f.campus === c);
      const photo = (SL.campusPhotos || []).find(p => p.campus === c && p.url);
      const stats = [
        slFmt(t("sl.cc.facilities"), { n: fac.filter(f => f.category !== "Hostel").length }),
        slFmt(t("sl.cc.hostels"), { n: fac.filter(f => f.category === "Hostel").length }),
        slFmt(t("sl.cc.clubs"), { n: SL.clubs.filter(x => x.campus === c).length }),
      ];
      const active = slCampus === c;
      return `<button type="button" class="sl-cc${active ? " active" : ""}" data-cc="${escapeHtml(c)}" aria-pressed="${active}">
        <span class="sl-cc-photo">${photo ? `<img src="${escapeHtml(photo.url)}" alt="" loading="lazy">` : ""}</span>
        <span class="sl-cc-body">
          <span class="sl-cc-name">${escapeHtml(t("sl.cc." + c))}</span>
          <span class="sl-cc-place">${escapeHtml(t("sl.cc.place." + c))}</span>
          <span class="sl-cc-stats">${stats.map(s => `<span>${escapeHtml(s)}</span>`).join("")}</span>
          <span class="sl-cc-go">${active ? `✓ ${t("sl.cc.showing")}` : `${t("sl.cc.show")} →`}</span>
        </span></button>`;
    }).join("")}</div>`;
    box.querySelectorAll("[data-cc]").forEach(b => b.addEventListener("click", async () => {
      await slSetCampus(b.dataset.cc);
      document.getElementById("campus")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }));
  };
  slRefresh.cards = draw;
  draw();
}

// ---------- Sticky bar: placed under the site header, and the link of the section being read is highlighted ----------
function slStickyBar() {
  const bar = document.getElementById("slBar");
  const header = document.querySelector(".site-header");
  if (!bar) return;
  const place = () => {
    const h = header ? header.offsetHeight : 0;
    document.documentElement.style.setProperty("--sl-bar-top", `${h}px`);
    document.documentElement.style.setProperty("--sl-offset", `${h + bar.offsetHeight + 12}px`); // where a section starts when jumped to
  };
  place();
  window.addEventListener("resize", place);
  const links = [...bar.querySelectorAll(".sl-bar-links a")];
  const sections = links.map(a => document.querySelector(a.getAttribute("href"))).filter(Boolean);
  if (!("IntersectionObserver" in window) || !sections.length) return;
  const visible = new Map();
  const io = new IntersectionObserver(entries => {
    for (const e of entries) visible.set(e.target.id, e.isIntersecting);
    const current = sections.find(s => visible.get(s.id));
    links.forEach(a => a.classList.toggle("active", Boolean(current) && a.getAttribute("href") === "#" + current.id));
  }, { rootMargin: "-35% 0px -55% 0px" });
  sections.forEach(s => io.observe(s));
}
let slSetCampus = async () => {}; // set by slRenderCampusPick

// ---------- Jump to one record: student-life.html#fac-FAC-004, #club-CLB-101, #evt-EVT-201, #faq-FAQ-302 ----------
// Used by the links in the chatbot's answers. Shows the record even when the campus choice, a filter or a search hides it,
// opens the collapsed group it is in, scrolls to it and highlights it for a moment.
const slJump = { facilities: null, faq: null }; // set by the sections: functions that clear their filters / search
async function slJumpTo(hash) {
  const m = /^#(fac|club|evt|faq)-([\w-]+)$/.exec(hash || "");
  if (!m || !SL) return false;
  const [, kind, id] = m;
  const find = () => document.querySelector(`[data-jump="${kind}-${id}"]`);
  let el = find();
  if (!el) {
    const rec = { fac: SL.facilities, club: SL.clubs, evt: [...SL.upcomingEvents, ...SL.pastEvents], faq: SL.faqs }[kind].find(x => x.id === id);
    if (!rec) return false;
    if (slCampus && rec.campus !== slCampus && rec.campus !== "Both") await slSetCampus(""); // the other campus: show both
    if (kind === "fac") await slJump.facilities?.();
    if (kind === "faq") await slJump.faq?.();
    el = find();
  }
  if (!el) return false;
  for (let p = el; p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
  // on a small screen the chat window covers the page: close it so the record can be seen
  if (window.innerWidth < 900) document.querySelector("#chat.open .chat-close")?.click();
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("sl-highlight");
  void el.offsetWidth; // restart the highlight animation when the same record is opened again
  el.classList.add("sl-highlight");
  return true;
}

// ---------- Photos: a carousel that shows one captioned photo at a time (images load lazily) ----------
function slPhotoHtml(photo) {
  const caption = slPick(photo.caption);
  let visual;
  if (photo.url && photo.is360) {
    // a 360-degree panorama: the viewer is mounted by slMountPanoramas() after the carousel is drawn
    visual = `<div class="sl-pano" data-pano="${escapeHtml(photo.url)}" role="img" aria-label="${escapeHtml(caption)}"><p class="sl-pano-hint">${t("sl.pano.loading")}</p></div>`;
  } else if (photo.url) {
    visual = `<img src="${escapeHtml(photo.url)}" alt="${escapeHtml(caption)}" loading="lazy">`;
  } else {
    visual = `<div class="sl-photo-empty"><span aria-hidden="true">📷</span>${t("sl.photo.none")}</div>`;
  }
  return `<figure class="sl-photo">${visual}<figcaption>${escapeHtml(caption)}${photo.is360 && photo.url ? ` <span class="tag">360°</span> <span class="muted">${t("sl.pano.hint")}</span>` : ""}${slCredit(photo)}</figcaption></figure>`;
}

// Author and licence of a photo that is not the team's own (the CC BY licences require it to be shown)
function slCredit(photo) {
  if (!photo.credit) return "";
  const text = escapeHtml(photo.credit);
  return `<span class="sl-credit">${t("sl.photo.credit")}: ${photo.creditUrl ? `<a href="${escapeHtml(slSafeUrl(photo.creditUrl))}" target="_blank" rel="noopener">${text}</a>` : text}</span>`;
}

// Campus photo gallery: one large photo with previous / next buttons and a row of thumbnails to jump to any photo
function slGallery(box, photos) {
  if (!photos.length) { box.innerHTML = ""; return; }
  let i = 0;
  const draw = () => {
    const p = photos[i];
    const caption = slPick(p.caption);
    const many = photos.length > 1;
    box.innerHTML = `<figure class="sl-gallery-main"><div class="sl-gal-frame">
        <img src="${escapeHtml(p.url)}" alt="${escapeHtml(caption)}" loading="lazy">
        ${many ? `<button type="button" class="sl-gal-nav sl-gal-prev" data-step="-1" aria-label="${escapeHtml(t("sl.photo.prev"))}">‹</button>
        <button type="button" class="sl-gal-nav sl-gal-next" data-step="1" aria-label="${escapeHtml(t("sl.photo.next"))}">›</button>
        <span class="sl-gal-count">${slFmt(t("sl.photo.of"), { n: i + 1, total: photos.length })}</span>` : ""}</div>
        <figcaption>${escapeHtml(caption)}${slCredit(p)}</figcaption>
      </figure>
      ${many ? `<div class="sl-thumbs">${photos.map((x, k) => `<button type="button" class="sl-thumb${k === i ? " active" : ""}" data-go="${k}"
        aria-label="${escapeHtml(slFmt(t("sl.photo.show"), { n: k + 1 }))}"${k === i ? ' aria-current="true"' : ""}><img src="${escapeHtml(x.url)}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}`;
    box.querySelectorAll("[data-step]").forEach(b => b.addEventListener("click", () => {
      i = (i + Number(b.dataset.step) + photos.length) % photos.length;
      draw();
      box.querySelector(`[data-step="${b.dataset.step}"]`)?.focus(); // keep keyboard focus on the same button
    }));
    box.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => {
      i = Number(b.dataset.go);
      draw();
      box.querySelector(`[data-go="${i}"]`)?.focus();
    }));
  };
  draw();
}

// ---------- Collapsible groups (facilities by type, clubs by DSA group) so long lists do not stretch the page ----------
// groups: [{ key, title, items: [html] }]; open: a Set of group keys the student has opened (kept across redraws);
// forceOpen: open every group (e.g. while a filter is used); a single group is always open.
function slGroupsHtml(groups, open, forceOpen = false) {
  const tools = groups.length > 1 ? `<div class="sl-group-tools">
      <button type="button" class="btn btn-outline btn-sm" data-expand="1">${t("sl.expandAll")}</button>
      <button type="button" class="btn btn-outline btn-sm" data-expand="0">${t("sl.collapseAll")}</button></div>` : "";
  return tools + groups.map(g => `<details class="sl-group" data-group="${escapeHtml(g.key)}"${forceOpen || groups.length === 1 || open.has(g.key) ? " open" : ""}>
      <summary><span class="sl-group-title">${escapeHtml(g.title)}</span><span class="sl-group-count">${g.items.length}</span></summary>
      <div class="grid-3 sl-grid sl-group-body">${g.items.join("")}</div>
    </details>`).join("");
}

// Only the student's own clicks are remembered (a group drawn open because of a filter fires "toggle" too).
function slWireGroups(root, open) {
  const groups = root.querySelectorAll("details.sl-group");
  groups.forEach(d => d.querySelector("summary").addEventListener("click", () => {
    if (d.open) open.delete(d.dataset.group); else open.add(d.dataset.group); // the click is about to flip d.open
  }));
  root.querySelectorAll("[data-expand]").forEach(b => b.addEventListener("click", () => {
    const show = b.dataset.expand === "1";
    groups.forEach(d => {
      d.open = show;
      if (show) open.add(d.dataset.group); else open.delete(d.dataset.group);
    });
  }));
}

// Split a list into groups in a fixed order (or the order in which the groups first appear)
function slGroupBy(list, keyOf, order = []) {
  const map = new Map(order.map(k => [k, []]));
  for (const x of list) {
    const k = keyOf(x);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(x);
  }
  return [...map].filter(([, xs]) => xs.length);
}

// 360-degree viewer: Pannellum (open-source, from cdnjs) is loaded only when a page actually shows a panorama.
let slPannellumLoading = null;
function slLoadPannellum() {
  if (window.pannellum) return Promise.resolve();
  if (!slPannellumLoading) {
    slPannellumLoading = new Promise((resolve, reject) => {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = "https://cdnjs.cloudflare.com/ajax/libs/pannellum/2.5.6/pannellum.css";
      document.head.appendChild(css);
      const js = document.createElement("script");
      js.src = "https://cdnjs.cloudflare.com/ajax/libs/pannellum/2.5.6/pannellum.js";
      js.onload = resolve;
      js.onerror = () => { slPannellumLoading = null; reject(new Error("viewer not available")); };
      document.head.appendChild(js);
    });
  }
  return slPannellumLoading;
}

async function slMountPanoramas(root) {
  const nodes = root.querySelectorAll("[data-pano]");
  if (!nodes.length) return;
  try {
    await slLoadPannellum();
  } catch {
    // no viewer (offline or blocked): show the flat image instead, it is still a photo of the place
    nodes.forEach(n => { n.innerHTML = `<img src="${escapeHtml(n.dataset.pano)}" alt="${escapeHtml(n.getAttribute("aria-label") || "")}" loading="lazy">`; });
    return;
  }
  nodes.forEach(n => {
    n.innerHTML = "";
    window.pannellum.viewer(n, { type: "equirectangular", panorama: n.dataset.pano, autoLoad: true, showFullscreenCtrl: true, hfov: 100, compass: false });
  });
}

function slCarousel(box, photos) {
  if (!photos.length) { box.innerHTML = ""; return; }
  let i = 0;
  const draw = () => {
    box.innerHTML = `<div class="sl-carousel">${slPhotoHtml(photos[i])}
      <div class="sl-carousel-bar">
        <button type="button" class="btn btn-outline btn-sm" data-step="-1" aria-label="${escapeHtml(t("sl.photo.prev"))}"${photos.length < 2 ? " disabled" : ""}>‹</button>
        <span>${slFmt(t("sl.photo.of"), { n: i + 1, total: photos.length })}</span>
        <button type="button" class="btn btn-outline btn-sm" data-step="1" aria-label="${escapeHtml(t("sl.photo.next"))}"${photos.length < 2 ? " disabled" : ""}>›</button>
      </div></div>`;
    box.querySelectorAll("[data-step]").forEach(b => b.addEventListener("click", () => {
      i = (i + Number(b.dataset.step) + photos.length) % photos.length;
      draw();
    }));
    slMountPanoramas(box);
  };
  draw();
}

// ---------- Example questions that open the chatbot ----------
function slRenderAsk(box) {
  box.innerHTML = `<p class="muted">${t("sl.ask.sub")}</p><div class="quick-replies">${[1, 2, 3, 4].map(n =>
    `<button type="button" class="chip" data-q="${escapeHtml(t("sl.ask." + n))}">${escapeHtml(t("sl.ask." + n))}</button>`).join("")}</div>`;
  box.querySelectorAll("[data-q]").forEach(b => b.addEventListener("click", () => window.askAssistant?.(b.dataset.q)));
}

// ---------- Innovation 1: virtual tour and photos ----------
function slRenderCampus(box) {
  const draw = () => {
    const tours = SL.generalTours.filter(x => !slCampus || x.campus === slCampus);
    const photosOf = campus => (SL.campusPhotos || []).filter(p => p.campus === campus && p.url);
    box.innerHTML = `
      <div class="sl-tours${tours.length === 1 ? " sl-tours-one" : ""}">${tours.map(x => `<article class="sl-tour-card">
        ${photosOf(x.campus).length ? `<div class="sl-gallery" data-gallery="${escapeHtml(x.campus)}" aria-label="${escapeHtml(t("sl.tour.photos"))}"></div>` : ""}
        <div class="sl-tour-body">
          ${slCampusTag(x.campus)}
          <h3>${escapeHtml(x.title)}</h3>
          <p><a class="btn btn-dark btn-sm" href="${escapeHtml(slSafeUrl(x.url))}" target="_blank" rel="noopener">${t("sl.tour.open")} ↗</a>
            ${x.embeddable ? `<button type="button" class="btn btn-outline btn-sm" data-embed="${escapeHtml(x.id)}">${t("sl.tour.embed")}</button>` : ""}</p>
        </div>
      </article>`).join("")}</div>
      <p><a class="text-link" href="https://about.utar.edu.my/virtual-tour/" target="_blank" rel="noopener">${t("sl.tour.all")} ↗</a></p>
      ${tours.filter(x => x.embeddable).map(x => `<div class="sl-embed" data-embed-box="${escapeHtml(x.id)}" hidden>
        <p class="muted">${t("sl.tour.embed.note")} <a class="text-link" href="${escapeHtml(slSafeUrl(x.url))}" target="_blank" rel="noopener">${t("sl.tour.open")} ↗</a></p></div>`).join("")}`;
    box.querySelectorAll("[data-gallery]").forEach(g => slGallery(g, photosOf(g.dataset.gallery)));
    // "Show the tour on this page": the official tour is loaded into a frame only when the student asks for it
    box.querySelectorAll("[data-embed]").forEach(b => b.addEventListener("click", () => {
      const holder = box.querySelector(`[data-embed-box="${b.dataset.embed}"]`);
      const tour = SL.generalTours.find(x => x.id === b.dataset.embed);
      if (!holder || !tour) return;
      const show = holder.hidden;
      holder.hidden = !show;
      b.textContent = show ? t("sl.tour.embed.hide") : t("sl.tour.embed");
      if (show && !holder.querySelector("iframe")) {
        holder.insertAdjacentHTML("afterbegin", `<iframe class="sl-embed-frame" src="${escapeHtml(slSafeUrl(tour.url))}" title="${escapeHtml(tour.title)}" loading="lazy" allowfullscreen referrerpolicy="no-referrer"></iframe>`);
      }
    }));
  };
  slRefresh.campus = draw;
  draw();
}

// ---------- Innovation 2: facilities and hostels (filters are sent to the server as bound SQL parameters) ----------
function slFacilityCard(f) {
  const rows = [];
  if (f.rooms.length) rows.push(f.rooms.map(r => `<b>${t("sl.room." + r.type)}</b> ${slRm(r.min)}–${r.max} ${t("sl.f.perMonth")}`).join("<br>"));
  if (f.rentNote) rows.push(`<b>${t("sl.f.rentListed")}</b> ${escapeHtml(f.rentNote)}`);
  else if (f.category === "Hostel" && !f.rooms.length) rows.push(t("sl.f.noPrice"));
  if (f.hours) rows.push(`${t("sl.f.hours")}: ${escapeHtml(f.hours)}`);
  if (f.category === "Library") rows.push(f.seats == null ? t("sl.f.seatsNo") : `${t("sl.f.seats")}: ${f.seats}`);
  if (f.digital) rows.push(t("sl.f.digital"));
  if (f.labType) rows.push(escapeHtml(f.labType) + (f.equipment.length ? `<br>${t("sl.f.equipment")}: ${escapeHtml(f.equipment.join(", "))}` : ""));
  if (f.sportsType) rows.push(`${t("sl.f.sports")}: ${escapeHtml(f.sportsType)}${f.booking ? ` · ${t("sl.f.booking")}` : ""}`);
  if (f.transport) rows.push(`${t("sl.f.transport")}: ${escapeHtml(f.transport)}`);
  if (f.category === "Hostel" && (f.rooms.length || f.distanceKm != null)) rows.push(f.distanceKm == null ? t("sl.f.distUnknown") : slFmt(t("sl.f.distance"), { n: f.distanceKm }));
  if (f.contact) rows.push(`${t("sl.f.contact")}: ${escapeHtml(f.contact)}`);
  return `<div class="info-box sl-card" data-jump="fac-${escapeHtml(f.id)}">
    ${slCampusTag(f.campus)} <span class="tag">${t("sl.cat." + f.category)}</span>${slSampleTag(f.isSample)}
    <h3>${escapeHtml(f.name)}</h3>
    <p>${escapeHtml(slPick(f.desc))}</p>
    ${rows.map(r => `<p class="sl-row">${r}</p>`).join("")}
    ${f.tour ? `<p><a class="text-link" href="${escapeHtml(slSafeUrl(f.tour.url))}" target="_blank" rel="noopener">${t("sl.f.tour")} ↗</a></p>` : ""}
    ${slSource(f.sourceUrl, f.lastChecked)}
  </div>`;
}

function slRenderFacilities(box) {
  box.innerHTML = `
    <form class="sl-filter" id="slFilter" autocomplete="off">
      <label class="field"><span>${t("sl.f.category")}</span>
        <select name="category"><option value="">${t("sl.f.all")}</option>
          ${["Library", "Laboratory", "SportsComplex", "Hostel"].map(c => `<option value="${c}">${t("sl.cat." + c)}</option>`).join("")}</select></label>
      <label class="field"><span>${t("sl.f.room")}</span>
        <select name="room"><option value="">${t("sl.f.roomAny")}</option>
          ${["Single", "Double"].map(r => `<option value="${r}">${t("sl.room." + r)}</option>`).join("")}</select></label>
      <label class="field"><span>${t("sl.f.rent")}</span>
        <input name="maxRent" type="number" min="0" step="10" inputmode="numeric" placeholder="${escapeHtml(t("sl.f.rent.ph"))}"></label>
      <label class="field"><span>${t("sl.f.dist")}</span>
        <input name="maxDistance" type="number" min="0" step="0.5" inputmode="decimal" placeholder="${escapeHtml(t("sl.f.dist.ph"))}"></label>
      <label class="field"><span>${t("sl.f.search")}</span>
        <input name="q" type="search" maxlength="60" placeholder="${escapeHtml(t("sl.f.search.ph"))}"></label>
      <div class="sl-filter-actions"><button type="reset" class="btn btn-outline btn-sm">${t("sl.f.reset")}</button></div>
    </form>
    <p class="tool-note">${t("sl.f.hostelOnly")}</p>
    <p class="tool-note" id="slFacCount" aria-live="polite"></p>
    <p class="tool-note">${t("sl.f.groupsHint")}</p>
    <div id="slFacList"></div>
    <p class="tool-note" id="slHostelNote" hidden>${t("sl.f.hostelNote")}</p>`;
  const form = box.querySelector("#slFilter");
  const list = box.querySelector("#slFacList");
  let timer = null;
  let latest = 0; // ignore answers that arrive after a newer request
  const open = new Set(); // facility types the student has opened
  const run = async () => {
    const params = new URLSearchParams();
    for (const [k, v] of new FormData(form)) if (String(v).trim() !== "") params.set(k, String(v).trim());
    const filtering = [...params.keys()].length > 0; // a filter is used: show every matching group open
    if (slCampus) params.set("campus", slCampus);
    const mine = ++latest;
    try {
      const res = await fetch("/api/studentlife/facilities?" + params);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (mine !== latest) return;
      box.querySelector("#slFacCount").textContent = slFmt(t("sl.f.count"), { n: data.facilities.length });
      const groups = slGroupBy(data.facilities, f => f.category, ["Library", "Laboratory", "SportsComplex", "Hostel"])
        .map(([cat, fs]) => ({ key: cat, title: t("sl.cat." + cat), items: fs.map(slFacilityCard) }));
      list.innerHTML = groups.length ? slGroupsHtml(groups, open, filtering) : `<p class="tip">${t("sl.f.none")}</p>`;
      slWireGroups(list, open);
      box.querySelector("#slHostelNote").hidden = !data.facilities.some(f => f.rooms.length);
    } catch {
      if (mine === latest) slUnavailable(list);
    }
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(run, 250); };
  form.addEventListener("input", schedule);
  form.addEventListener("change", schedule);
  form.addEventListener("reset", () => setTimeout(run, 0));
  form.addEventListener("submit", e => e.preventDefault());
  slRefresh.facilities = run;
  // for slJumpTo: clear every filter (without the reset event, which would redraw again later) and redraw
  slJump.facilities = () => {
    clearTimeout(timer);
    form.querySelectorAll("input, select").forEach(x => { x.value = ""; });
    return run();
  };
  slJump.ready = run(); // the first list: a jump waits for it, or the list would push the record down after the scroll
}

// ---------- Innovation 3: clubs, events ----------
function slClubCard(c) {
  return `<div class="info-box sl-card" data-jump="club-${escapeHtml(c.id)}">
    ${slCampusTag(c.campus)} <span class="tag">${escapeHtml(c.group)}</span>${slSampleTag(c.isSample)}
    <h3>${escapeHtml(c.name)}</h3>
    <p>${escapeHtml(slPick(c.desc))}</p>
    ${slTags(c.tags)}
    ${slSource(c.sourceUrl)}
  </div>`;
}

function slEventItem(e) {
  const club = SL.clubs.find(c => c.id === e.clubId);
  return `<li class="sl-event" data-jump="evt-${escapeHtml(e.id)}">
    <time datetime="${escapeHtml(e.date)}">${slDate(e.date)}</time>
    <div>${slCampusTag(e.campus)} <b>${escapeHtml(e.title)}</b>${slSampleTag(e.isSample)}
      <p>${escapeHtml(e.venue)}${club ? ` · ${escapeHtml(club.name)}` : ""}</p>
      <p>${escapeHtml(slPick(e.desc))}</p>
      ${slTags(e.tags)}
      ${slSource(e.sourceUrl)}</div>
  </li>`;
}

function slRenderClubs(box) {
  const open = new Set(); // club groups the student has opened
  const draw = () => {
    const upcoming = SL.upcomingEvents.filter(e => slInScope(e.campus));
    const past = SL.pastEvents.filter(e => slInScope(e.campus));
    const clubs = SL.clubs.filter(c => slInScope(c.campus));
    const groups = slGroupBy(clubs, c => c.group).map(([g, cs]) => ({ key: g, title: g, items: cs.map(slClubCard) }));
    box.innerHTML = `
      <h3 class="tool-h">${t("sl.events.upcoming")}</h3>
      ${upcoming.length ? `<ul class="sl-events">${upcoming.map(slEventItem).join("")}</ul>` : `<p class="tip">${t("sl.events.none")}</p>`}
      ${past.length ? `<details class="sl-past"><summary>${t("sl.events.past")} (${past.length})</summary>
        <ul class="sl-events">${past.map(slEventItem).join("")}</ul></details>` : ""}
      <h3 class="tool-h">${t("sl.clubs.list")} (${clubs.length})</h3>
      <p class="muted">${t("sl.clubs.note")} ${groups.length > 1 ? t("sl.clubs.groupsHint") : ""}</p>
      <div id="slClubGroups">${slGroupsHtml(groups, open)}</div>`;
    slWireGroups(box.querySelector("#slClubGroups"), open);
  };
  slRefresh.clubs = draw;
  draw();
}

// ---------- FAQ items (international support, accommodation, safety, student services) ----------
function slFaqItem(f, open = false) {
  return `<details class="sl-faq" data-jump="faq-${escapeHtml(f.id)}"${open ? " open" : ""}>
    <summary>${escapeHtml(slPick(f.question))} <span class="tag">${t("sl.faqcat." + f.category)}</span>${f.campus === "Both" ? "" : ` ${slCampusTag(f.campus)}`}</summary>
    <p>${escapeHtml(slPick(f.answer))}</p>
    <p class="source">${t("sl.source")}: <a href="${escapeHtml(slSafeUrl(f.sourceUrl))}" target="_blank" rel="noopener">UTAR ↗</a></p>
  </details>`;
}

// ---------- Innovation 3: international student support ----------
function slRenderIntl(box) {
  const draw = () => {
    const faqs = SL.faqs.filter(f => f.category === "International Support" && slInScope(f.campus));
    const events = [...SL.upcomingEvents, ...SL.pastEvents].filter(e => e.tags.includes("international") && slInScope(e.campus));
    box.innerHTML = `${faqs.map(f => slFaqItem(f)).join("")}
      ${events.length ? `<ul class="sl-events">${events.map(slEventItem).join("")}</ul>` : ""}
      <p><a class="text-link" href="https://diss.utar.edu.my/FAQ.php" target="_blank" rel="noopener">${t("sl.intl.diss")} ↗</a></p>`;
  };
  slRefresh.intl = draw;
  draw();
}

// ---------- Innovation 4: accommodation, safety and student services FAQ (keyword search on the server) ----------
function slRenderFaq(box) {
  const own = ["Accommodation", "Campus Safety", "Student Services"];
  box.innerHTML = `
    <div class="sl-filter">
      <label class="field"><span>${t("sl.faq.search")}</span>
        <input id="slFaqQ" type="search" maxlength="200" placeholder="${escapeHtml(t("sl.faq.search.ph"))}"></label>
      <label class="field"><span>${t("sl.f.category")}</span>
        <select id="slFaqCat"><option value="">${t("sl.faq.all")}</option>
          ${own.map(c => `<option value="${c}">${t("sl.faqcat." + c)}</option>`).join("")}</select></label>
    </div>
    <div id="slFaqList" aria-live="polite"></div>`;
  const q = box.querySelector("#slFaqQ");
  const cat = box.querySelector("#slFaqCat");
  const list = box.querySelector("#slFaqList");
  let timer = null;
  let latest = 0;
  const run = async () => {
    const text = q.value.trim();
    const mine = ++latest;
    if (!text) {
      const faqs = SL.faqs.filter(f => (cat.value ? f.category === cat.value : own.includes(f.category)) && slInScope(f.campus));
      list.innerHTML = faqs.map(f => slFaqItem(f)).join("");
      return;
    }
    try {
      const params = new URLSearchParams({ q: text });
      if (cat.value) params.set("category", cat.value);
      if (slCampus) params.set("campus", slCampus);
      const res = await fetch("/api/studentlife/faq?" + params);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (mine !== latest) return;
      list.innerHTML = (data.confident ? "" : `<p class="tip">${t("sl.faq.none")}</p>`) +
        data.matches.map((m, i) => slFaqItem(m.faq, i === 0 && data.confident)).join("");
    } catch {
      if (mine === latest) slUnavailable(list);
    }
  };
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  cat.addEventListener("change", run);
  slRefresh.faq = run;
  slJump.faq = () => { clearTimeout(timer); q.value = ""; cat.value = ""; return run(); };
  run();
}

// ---------- Innovation 5: interest quiz and Jaccard recommendations (the campus is read when the form is sent) ----------
function slRenderRecommend(box) {
  box.innerHTML = `
    <form class="tool-form sl-quiz" id="slQuiz">
      <fieldset class="questions"><legend>${t("sl.rec.quiz")}</legend>
        ${SL.quiz.map(q => `<div class="question"><p>${q.id}. ${escapeHtml(slPick(q.text))}</p>
          ${q.options.map(o => `<label class="option"><input type="radio" name="q${q.id}" value="${escapeHtml(o.code)}"><span>${escapeHtml(slPick(o.label))}</span></label>`).join("")}</div>`).join("")}
      </fieldset>
      <label class="field"><span>${t("sl.rec.text")}</span>
        <input id="slRecText" type="text" maxlength="300" placeholder="${escapeHtml(t("sl.rec.text.ph"))}"></label>
      <p class="error" id="slRecError" hidden>${t("sl.rec.need")}</p>
      <button class="btn btn-dark" type="submit">${t("sl.rec.go")}</button>
    </form>
    <div id="slRecResult" aria-live="polite"></div>`;
  const form = box.querySelector("#slQuiz");
  const result = box.querySelector("#slRecResult");
  const error = box.querySelector("#slRecError");

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const answers = {};
    for (const q of SL.quiz) {
      const checked = form.querySelector(`input[name="q${q.id}"]:checked`);
      if (checked) answers[q.id] = checked.value;
    }
    const text = box.querySelector("#slRecText").value.trim();
    error.hidden = Object.keys(answers).length > 0 || Boolean(text);
    if (!error.hidden) return;
    try {
      const res = await fetch("/api/studentlife/recommend", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(Object.keys(answers).length ? { answers } : { text }), campus: slCampus }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      slShowRecommendations(result, await res.json());
    } catch {
      slUnavailable(result);
    }
    result.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

function slRecItem(r) {
  const why = r.popular ? t("sl.rec.popular") : slFmt(t("sl.rec.because"), { tags: r.shared.join(", ") });
  const extra = r.kind === "event" ? ` · ${slDate(r.date)} · ${escapeHtml(r.venue)}` : "";
  return `<li><b>${escapeHtml(r.name)}</b>${extra}<br><span class="muted">${escapeHtml(why)}${r.popular ? "" : ` · ${slFmt(t("sl.rec.score"), { score: r.score.toFixed(2) })}`}</span></li>`;
}

function slShowRecommendations(box, data) {
  box.innerHTML = `<div class="result-card">
    <p class="eyebrow">${t("sl.rec.profile")}</p>
    ${data.tags.length ? slTags(data.tags) : `<p class="tip">${t("sl.rec.none")}</p>`}
    ${data.coldStart ? `<p class="tip">${t("sl.rec.cold")}</p>` : ""}
    <h3 class="tool-h">${t("sl.rec.clubs")}</h3>
    <ol class="sl-recs">${data.clubs.map(slRecItem).join("")}</ol>
    ${data.events.length ? `<h3 class="tool-h">${t("sl.rec.events")}</h3><ol class="sl-recs">${data.events.map(slRecItem).join("")}</ol>` : ""}
  </div>`;
}

// ---------- Start ----------
async function initStudentLife() {
  slRenderAsk(document.getElementById("slAsk"));
  slStickyBar();
  const targets = ["slCampusPick", "slCampusCards", "slCampus", "slFacilities", "slClubs", "slIntl", "slFaq", "slRecommend"].map(id => document.getElementById(id));
  try {
    await slLoad();
  } catch {
    targets.forEach(slUnavailable);
    return;
  }
  // The campus choice is drawn first: it reads the remembered campus before the sections are drawn.
  // Each section is drawn on its own, so a problem in one of them shows a message there instead of leaving every section on "Loading…".
  const renderers = [slRenderCampusPick, slRenderCampusCards, slRenderCampus, slRenderFacilities, slRenderClubs, slRenderIntl, slRenderFaq, slRenderRecommend];
  renderers.forEach((render, i) => {
    try {
      render(targets[i]);
    } catch (err) {
      console.error(`Student Life section ${render.name} failed:`, err);
      slUnavailable(targets[i]);
    }
  });
  // the page was opened at a section (e.g. student-life.html#clubs) or at one record (#fac-FAC-004, from a chatbot link)
  // before the content existed: go there now
  await slJump.ready;
  if (!(await slJumpTo(location.hash)) && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  window.addEventListener("hashchange", () => slJumpTo(location.hash));
  // a link to a record on this page (e.g. in the chat) is handled here, so clicking the same link twice still jumps
  document.addEventListener("click", e => {
    const a = e.target.closest?.("a[href]");
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    const url = new URL(a.href, location.href);
    if (url.pathname !== location.pathname || !/^#(fac|club|evt|faq)-/.test(url.hash)) return;
    e.preventDefault();
    history.replaceState(null, "", url.hash);
    slJumpTo(url.hash);
  });
}
