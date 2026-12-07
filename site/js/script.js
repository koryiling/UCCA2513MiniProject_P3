// Shared layout and chatbot for every page.
// Each page sets <body data-page="home|admission|application|fees|scholarship|student-life|faq"> to highlight its menu item.
// Text comes from js/i18n.js (t() function), which must be loaded before this file.

// ---------- Login state ----------
// The backend keeps the login session in a cookie (server/auth.js). The browser also keeps the student's
// name in localStorage, only to show it in the header and to send logged-out visitors to the login page quickly;
// the application pages still check the session with the server.
function getUser() {
  try { return JSON.parse(localStorage.getItem("uaa_user")); } catch { return null; }
}

// ---------- Header & footer ----------
function renderLayout() {
  const page = document.body.dataset.page;
  const user = getUser();

  // The Application section is for students who are ready to apply, so it requires login.
  // Information pages stay open to everyone, and there is no Login button in the header.
  if (page === "application" && !user) {
    location.replace(`login.html?next=${encodeURIComponent("application.html" + location.hash)}`);
    return false;
  }
  const nav = [
    ["home", "index.html", t("nav.home")],
    ["admission", "admission.html", t("nav.admission")],
    ["application", "application.html", t("nav.application")],
    ["fees", "fees.html", t("nav.fees")],
    ["scholarship", "scholarship.html", t("nav.scholarship")],
    ["student-life", "student-life.html", t("nav.life"), [
      ["student-life.html#campus", t("nav.sl.tour")],
      ["student-life.html#facilities", t("nav.sl.facilities")],
      ["student-life.html#clubs", t("nav.sl.clubs")],
      ["student-life.html#international", t("nav.sl.intl")],
      ["student-life.html#faqs", t("nav.sl.faq")],
      ["student-life.html#recommend", t("nav.sl.recommend")],
    ]],
  ];

  const navItem = ([id, href, label, sub]) => {
    const cls = id === page ? ' class="active"' : "";
    if (!sub) return `<a href="${href}"${cls}>${label}</a>`;
    return `<div class="has-sub">
      <a href="${href}"${cls}>${label} <span class="caret">▾</span></a>
      <div class="submenu">${sub.map(([h, l]) => `<a href="${h}">${l}</a>`).join("")}</div>
    </div>`;
  };

  document.getElementById("site-header").outerHTML = `
    <header class="site-header">
      <div class="top-bar"><div class="container">
        ${user
          ? `<span class="user-menu"><span class="user-name">${t("user.hi")} ${escapeHtml(user.name)}</span><button type="button" id="logoutBtn">${t("user.logout")}</button></span>`
          : ""}
        ${langSwitchHtml()}
      </div></div>
      <div class="container header-inner">
        <a href="index.html" class="brand">
          <img class="logo" src="images/logo.jpg" alt="UTAR logo">
          <span class="brand-name">Universiti Tunku Abdul Rahman</span>
        </a>
        <button class="menu-toggle" aria-label="Open menu">☰</button>
        <nav class="main-nav">
          ${nav.map(navItem).join("")}
        </nav>
      </div>
    </header>`;

  // Official contact details of UTAR's Division of Admissions and Credit Evaluation (DACE),
  // from https://admission.utar.edu.my/Contact-Us.php
  const campus = (name, tel, ext, hotline) => `<div>
      <strong>${name}</strong>
      <span>${t("contact.tel")}: <a href="tel:${tel.replace(/[^+\d]/g, "")}">${tel}</a> Ext. ${ext}</span>
      <span>${t("contact.hotline")}: <a href="tel:${hotline.replace(/[^+\d]/g, "")}">${hotline}</a></span>
    </div>`;
  document.getElementById("site-footer").outerHTML = `
    <footer class="site-footer">
      <div class="container footer-contact" id="contact">
        <div class="contact-intro">
          <h2>${t("contact.h")}</h2>
          <p>${t("contact.hours")}</p>
          <p>${t("contact.email")}: <a href="mailto:admission@utar.edu.my">admission@utar.edu.my</a></p>
        </div>
        ${campus(t("contact.kampar"), "+605-468 8888", "2240 / 2241", "+6016-223 3562")}
        ${campus(t("contact.sl"), "+603-9086 0288", "837 / 838 / 839 / 840", "+6018-295 3100")}
      </div>
      <div class="container footer-center">
        <p class="footer-copy">© ${new Date().getFullYear()} UNIVERSITI TUNKU ABDUL RAHMAN <em>DU012(A).</em></p>
        <p class="footer-owner">${t("footer.owner")} <em>(200201010564(578227-M))</em>
          <span class="footer-legal">
            <span>${t("footer.legal")}</span>
            <span>${t("footer.terms")}</span>
            <span>${t("footer.privacy")}</span>
          </span>
        </p>
        <nav class="footer-quick">
          ${[...nav.map(([, href, label]) => [href, label]), ["faq.html", t("nav.faq")]]
            .map(([href, label]) => `<a href="${href}">${label}</a>`).join("<span>|</span>")}
        </nav>
      </div>
    </footer>`;

  const logout = document.getElementById("logoutBtn");
  if (logout) logout.addEventListener("click", async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem("uaa_user");
    location.href = "index.html";
  });

  document.querySelector(".menu-toggle").addEventListener("click", () =>
    document.querySelector(".main-nav").classList.toggle("open")
  );
}

// ---------- Toast ----------
function toast(text) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 2200);
}

// ---------- Chatbot (pop-up window) ----------
// Answers come from the Node.js backend (POST /api/chat): an AI model reads our knowledge files,
// with the rule-based answers in MySQL as a backup.
// Start the backend with "npm start" and open http://localhost:3000.
// history: earlier turns [{ role: "user" | "assistant", content: "plain text" }]
// The current page name is sent too, so the assistant knows what "this page" means.
// guided: the state of a guided-question button the student tapped (sent back as it came from the server), or null
async function askServer(message, lang, history, guided = null) {
  const page = location.pathname.split("/").pop() || "index.html";
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // campus: the campus chosen on the page (the Student Life tabs set window.chatCampus), used when a question names none
    body: JSON.stringify({ message, lang, history, page, ...(guided ? { guided } : {}), ...(window.chatCampus ? { campus: window.chatCampus } : {}) }),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

// ---------- Rich answers: cards, photo galleries, follow-up buttons (sent by modules that have them) ----------
// Every value from the server is escaped here; links may only go to web addresses or pages of this website.
const chatSafeHref = url => (/^https?:\/\/\S+$/i.test(url) || /^[\w-]+\.html(#[\w-]+)?$/.test(url) ? url : null);
const chatSafeImg = url => (/^https:\/\/\S+$/i.test(url) || /^images\/[\w./-]+$/.test(url) && !url.includes("..") ? url : null);

function chatLink(link, cls) {
  const href = link && chatSafeHref(link.href);
  if (!href) return "";
  const ext = /^https?:/i.test(href) ? ' target="_blank" rel="noopener"' : "";
  return `<a class="${cls}" href="${escapeHtml(href)}"${ext}>${escapeHtml(link.label || href)}${ext ? " ↗" : ""}</a>`;
}

function chatCardHtml(c) {
  const img = c.image && chatSafeImg(c.image.url);
  // a card about one record on this website: its title opens that record too
  const own = c.link && /^[\w-]+\.html#[\w-]+$/.test(c.link.href || "") ? c.link.href : null;
  const title = escapeHtml(c.title || "");
  return `<div class="chat-card">
    ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(c.image.alt || "")}" loading="lazy">` : ""}
    <div class="chat-card-body">
      ${c.badge ? `<span class="chat-badge">${escapeHtml(c.badge)}</span>` : ""}
      <b>${own ? `<a class="chat-card-title" href="${escapeHtml(own)}">${title}</a>` : title}</b>
      ${c.subtitle ? `<span class="chat-card-sub">${escapeHtml(c.subtitle)}</span>` : ""}
      ${(c.lines || []).map(l => `<span class="chat-card-line">${escapeHtml(l)}</span>`).join("")}
      ${chatLink(c.link, "chat-card-link")}
    </div></div>`;
}

// A photo gallery card: one photo at a time with ‹ › buttons, its caption and credit, and the tour button
function chatGallery(c) {
  const el = document.createElement("div");
  el.className = "chat-card chat-gallery";
  const photos = (c.photos || []).filter(p => chatSafeImg(p.url));
  let i = 0;
  const draw = () => {
    const p = photos[i];
    const credit = p?.credit ? `<span class="chat-credit">${t("chat.photo")}: ${chatSafeHref(p.creditUrl || "")
      ? `<a href="${escapeHtml(p.creditUrl)}" target="_blank" rel="noopener">${escapeHtml(p.credit)}</a>` : escapeHtml(p.credit)}</span>` : "";
    el.innerHTML = `${p ? `<div class="chat-gal-frame"><img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.caption || "")}">
        ${photos.length > 1 ? `<button type="button" class="chat-gal-nav prev" data-step="-1" aria-label="${escapeHtml(t("chat.prev"))}">‹</button>
        <button type="button" class="chat-gal-nav next" data-step="1" aria-label="${escapeHtml(t("chat.next"))}">›</button>
        <span class="chat-gal-count">${i + 1} / ${photos.length}</span>` : ""}</div>` : ""}
      <div class="chat-card-body">
        ${c.subtitle ? `<span class="chat-badge">${escapeHtml(c.subtitle)}</span>` : ""}
        <b>${escapeHtml(c.title || "")}</b>
        ${p ? `<span class="chat-card-line">${escapeHtml(p.caption || "")}</span>${credit}` : ""}
        ${chatLink(c.link, "chat-card-link chat-card-btn")}
      </div>`;
    el.querySelectorAll("[data-step]").forEach(b => b.addEventListener("click", () => {
      i = (i + Number(b.dataset.step) + photos.length) % photos.length;
      draw();
      el.querySelector(`[data-step="${b.dataset.step}"]`)?.focus();
    }));
  };
  draw();
  return el;
}

function renderChat() {
  const lang = getLang();
  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <div class="chat-popup" id="chat" role="dialog" aria-label="${t("chat.title")}" aria-hidden="true">
      <div class="chat-head">
        <span class="bot-avatar">🤖</span>
        <div class="chat-title">
          <strong>${t("chat.title")}</strong>
          <span class="status"><i></i>${t("chat.online")}</span>
        </div>
        <button class="chat-new" type="button" title="${escapeHtml(t("chat.new"))}" aria-label="${escapeHtml(t("chat.new"))}">↺</button>
        <button class="chat-close" aria-label="Close chat">✕</button>
      </div>
      <div class="chat-body" id="chatBody" aria-live="polite"></div>
      <form class="chat-input" id="chatForm" autocomplete="off">
        <input id="chatInput" type="text" maxlength="500" placeholder="${t("chat.placeholder")}" aria-label="Your question">
        <button type="submit" class="send" aria-label="Send">➤</button>
      </form>
    </div>
    <button class="chat-fab" data-open-chat aria-label="Open chat">💬</button>`;
  document.body.append(...wrap.children);

  const chat = document.getElementById("chat");
  const fab = document.querySelector(".chat-fab");
  const body = document.getElementById("chatBody");
  const input = document.getElementById("chatInput");

  // The conversation is kept in this browser tab (sessionStorage), so it continues on the next page and is
  // gone when the tab is closed. items: what is shown; history: what is sent to the server for follow-up questions.
  // Reloading the page (F5 or Ctrl+F5) starts a new conversation.
  const STORE = "uaa_chat";
  let state = { items: [], history: [], open: false };
  try {
    if (performance.getEntriesByType("navigation")[0]?.type === "reload") sessionStorage.removeItem(STORE);
    state = { ...state, ...JSON.parse(sessionStorage.getItem(STORE) || "{}") };
  } catch { /* no storage */ }
  const save = () => {
    state.items = state.items.slice(-30);
    try { sessionStorage.setItem(STORE, JSON.stringify(state)); } catch { /* no storage or full */ }
  };

  const show = el => { body.appendChild(el); body.scrollTop = body.scrollHeight; return el; };
  const add = (html, who) => {
    const div = document.createElement("div");
    div.className = `msg ${who}`;
    if (who === "user") div.textContent = html; else div.innerHTML = html;
    return show(div);
  };
  // Buttons under the latest answer. Only the latest set is shown. next: { title, list: [{ label, send, guided, skip }],
  // choice } where choice (a guided question from the server, e.g. "Single or double room?") is drawn as a question box
  // with its step ("Step 1 of 3") and progress bar; otherwise the buttons are plain suggestions.
  let chips = null;
  const clearChips = () => { if (chips) { chips.remove(); chips = null; } };
  const showChips = next => {
    clearChips();
    if (!next?.list?.length) return;
    const c = next.choice;
    const asQuestion = Boolean(c?.primary);
    chips = document.createElement("div");
    chips.className = asQuestion ? `chat-choice${c.layout === "list" ? " is-list" : ""}` : "quick-replies";
    if (asQuestion) {
      chips.setAttribute("role", "group");
      chips.setAttribute("aria-label", c.question || "");
      chips.innerHTML = (c.stepLabel ? `<div class="chat-choice-step"><span>${escapeHtml(c.stepLabel)}</span>
          <span class="chat-progress" aria-hidden="true"><i style="width:${Math.round(100 * (c.step - 1) / c.total)}%"></i></span></div>` : "") +
        `<p class="chat-choice-q">${escapeHtml(c.question || "")}</p>`;
    } else {
      chips.innerHTML = next.title ? `<p>${escapeHtml(next.title)}</p>` : "";
    }
    const holder = asQuestion ? document.createElement("div") : chips;
    if (asQuestion) { holder.className = "chat-choice-options"; chips.appendChild(holder); }
    next.list.forEach(s => {
      const b = document.createElement("button");
      b.className = asQuestion ? `chat-option${s.skip ? " skip" : ""}` : "chip";
      b.type = "button";
      b.textContent = s.label;
      // how many hostels or facilities this choice leaves, e.g. "Below RM500 (3)"
      if (Number.isInteger(s.count)) {
        const n = document.createElement("span");
        n.className = "chat-count";
        n.textContent = s.count;
        n.setAttribute("aria-label", `(${s.count})`);
        b.appendChild(n);
      }
      b.addEventListener("click", () => ask(s.send, s.guided || null));
      holder.appendChild(b);
    });
    show(chips);
  };
  const pageQuestions = () => {
    // Each page has its own suggested questions (see "chat.q.<page>" in i18n.js); FAQ uses the home ones.
    const qs = t(`chat.q.${document.body.dataset.page}`);
    return (Array.isArray(qs) ? qs : t("chat.q.home")).map(q => ({ label: q, send: q }));
  };

  // 👍/👎 under an answer; after 👎, three reasons to choose from (saved in chat_logs for the administrator)
  const feedbackRow = item => {
    const row = document.createElement("div");
    row.className = "chat-feedback";
    const send = async (value, reason) => {
      item.rated = value;
      save();
      try {
        await fetch("/api/chat/feedback", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ logId: item.logId, value, reason }) });
      } catch { /* offline: the rating is only lost */ }
    };
    const draw = () => {
      if (item.rated === 1 || item.reasonSent) { row.innerHTML = `<span>${t("chat.thanks")}</span>`; return; }
      if (item.rated === -1) {
        row.innerHTML = `<span>${t("chat.why")}</span>` + ["wrong", "not_asked", "missing"]
          .map(r => `<button type="button" class="chip" data-reason="${r}">${t("chat.reason." + r)}</button>`).join("");
        row.querySelectorAll("[data-reason]").forEach(b => b.addEventListener("click", () => {
          item.reasonSent = true;
          send(-1, b.dataset.reason);
          draw();
        }));
        return;
      }
      row.innerHTML = `<span>${t("chat.helpful")}</span>
        <button type="button" class="chat-rate" data-v="1" aria-label="${escapeHtml(t("chat.yes"))}">👍</button>
        <button type="button" class="chat-rate" data-v="-1" aria-label="${escapeHtml(t("chat.no"))}">👎</button>`;
      row.querySelectorAll("[data-v]").forEach(b => b.addEventListener("click", () => { send(Number(b.dataset.v)); draw(); }));
    };
    draw();
    return row;
  };

  // Draw one bot answer with its cards and feedback buttons
  const showAnswer = item => {
    const msg = add(item.html, "bot");
    const cards = item.cards || [];
    if (cards.length) {
      const row = document.createElement("div");
      row.className = "chat-cards";
      for (const c of cards) {
        if (c.type === "gallery") row.appendChild(chatGallery(c));
        else row.insertAdjacentHTML("beforeend", chatCardHtml(c));
      }
      show(row);
    }
    if (item.logId) show(feedbackRow(item));
    return msg;
  };

  // q: the question (typed, or the label of a tapped button); guided: the state of a tapped guided-question button
  const ask = async (q, guided = null) => {
    q = q.trim();
    if (!q) return;
    clearChips();
    const asked = add(q, "user");
    state.items.push({ who: "user", text: q });
    save();
    const typing = add('<span class="typing"><i></i><i></i><i></i></span>', "bot");
    typing.classList.add("is-typing");
    let data = null;
    try {
      data = await askServer(q, lang, state.history, guided);
      state.history.push({ role: "user", content: q }, { role: "assistant", content: data.text });
      state.history.splice(0, Math.max(0, state.history.length - 10)); // keep the last 5 questions and answers
    } catch {
      data = null;
    }
    typing.remove();
    const item = data
      ? { who: "bot", html: data.reply, cards: data.cards || [], logId: data.logId || null }
      : { who: "bot", html: t("chat.offline") };
    state.items.push(item);
    showAnswer(item);
    // what to ask next: a guided question (with answer buttons) first, then the module's follow-up suggestions;
    // when the assistant did not understand, the page's suggested questions again
    const next = data?.choice?.options?.length ? { title: data.choice.question, list: data.choice.options, choice: data.choice }
      : data?.suggestions?.length ? { title: t("chat.next.q"), list: data.suggestions }
      : data?.intent === "fallback" ? { title: t("chat.suggested"), list: pageQuestions() } : null;
    showChips(next);
    state.chipsData = next; // shown again when the chat is opened on another page
    save();
    // start the view at the question just asked, so a long answer with cards is read from its top
    // (scrolling to the very bottom would show only the new buttons, which can look like nothing happened)
    body.scrollTop += asked.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
  };

  // Start: the welcome message, then the saved conversation of this tab (if any), or the page's suggested questions
  const start = () => {
    body.innerHTML = "";
    chips = null;
    add(t("chat.welcome"), "bot");
    for (const item of state.items) {
      if (item.who === "user") add(item.text, "user");
      else showAnswer(item);
    }
    if (!state.items.length) showChips({ title: t("chat.suggested"), list: pageQuestions() });
    else if (state.chipsData) showChips(state.chipsData);
  };
  start();

  chat.querySelector(".chat-new").addEventListener("click", () => {
    state = { items: [], history: [], open: true };
    save();
    start();
    input.focus();
  });

  document.getElementById("chatForm").addEventListener("submit", e => {
    e.preventDefault();
    ask(input.value);
    input.value = "";
  });

  const setOpen = isOpen => {
    chat.classList.toggle("open", isOpen);
    chat.setAttribute("aria-hidden", String(!isOpen));
    fab.classList.toggle("open", isOpen);
    fab.textContent = isOpen ? "✕" : "💬";
    fab.setAttribute("aria-label", isOpen ? "Close chat" : "Open chat");
    state.open = isOpen;
    save();
    if (isOpen) { input.focus(); body.scrollTop = body.scrollHeight; }
  };
  // the chat stays open when the student moves to another page with it open
  if (state.open) setOpen(true);
  document.querySelectorAll("[data-open-chat]").forEach(btn =>
    btn.addEventListener("click", () => setOpen(!chat.classList.contains("open")))
  );
  chat.querySelector(".chat-close").addEventListener("click", () => setOpen(false));
  // Other scripts can open the chat with a question, e.g. "Ask the assistant" on the admission tools
  window.askAssistant = question => { setOpen(true); ask(question); };
  document.addEventListener("keydown", e => { if (e.key === "Escape") setOpen(false); });
}

// ---------- Module cards whose pages are not built yet ----------
// (Cards for finished tools are plain links, e.g. the admission tools.)
function bindModuleCards() {
  const user = getUser();
  document.querySelectorAll("[data-module]").forEach(card =>
    card.addEventListener("click", () => {
      // Application tools save personal progress, so they require login.
      if ("requiresLogin" in card.dataset && !user) {
        const back = location.pathname.split("/").pop() + "#tools";
        location.href = `login.html?next=${encodeURIComponent(back)}`;
        return;
      }
      const name = card.querySelector("h3").textContent;
      toast(`${name} ${t("module.dev")}`);
    })
  );
  // Hide the "please log in" notice once the user is logged in.
  document.querySelectorAll(".login-notice").forEach(n => (n.hidden = Boolean(user)));
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
}

// ---------- FAQ accordion ----------
function bindAccordion() {
  document.querySelectorAll(".faq-q").forEach(q =>
    q.addEventListener("click", () => q.parentElement.classList.toggle("open"))
  );
}

if (renderLayout() !== false) {
  renderChat();
  bindModuleCards();
  bindAccordion();
  initI18n();
}
