# Team integration notes: what the Campus Facilities & Student Life module changed in shared files

Send this to the team before merging. The chat window and server are shared, so every member should pull these changes,
update their database and check that their own module's questions still work.

## 1. Update steps (every member)

1. Copy the changed files below into your copy of the project (or merge them).
2. Run `npm run db:setup`. It adds two columns to `chat_logs` (`feedback`, `feedback_reason`) used by the 👍/👎 buttons.
   Your own tables are not changed. (`npm run db:life` reloads only the Student Life tables.)
3. Restart the server (`npm start`) and press Ctrl+F5 in the browser (old scripts are cached).
4. In the chat window press ↺ ("New chat") once: the chat is now kept per browser tab, and an old conversation may still show old buttons.

## 2. Shared files that changed

| File | What changed | Could it affect another module? |
|---|---|---|
| `site/js/script.js` | Chat window: cards and photo galleries under answers, answer buttons (guided questions), 👍/👎, the conversation kept in `sessionStorage` (`uaa_chat`) so it continues on the next page, ↺ new chat | Answers without `cards` / `choice` look exactly as before. `askServer(message, lang, history, guided)` has one optional new argument |
| `site/js/i18n.js` | New `chat.*` texts (EN / ZH / MS) | Only adds keys |
| `site/css/style.css` | New classes: `.chat-card*`, `.chat-choice*`, `.chat-option`, `.chat-feedback`, `.sl-*` | Only adds classes |
| `server/chatbot.js` | `reply(message, lang, history, page, guided)`; Student Life cards, suggestions and guided questions are added to the reply; `saveFeedback` | Fees and scholarship (`finance.forChat`) run exactly as before for typed questions. They are skipped only when the student taps a Student Life answer button |
| `server/server.js` | New `POST /api/chat/feedback`; `/api/chat` accepts optional `guided` and `campus` fields (`campus` is sent when a page sets `window.chatCampus`, as the Student Life campus tabs do) | Existing fields unchanged; other pages send no campus |
| `server/ai.js`, `server/ai-instructions.md` | Typographic hyphens and spaces in AI answers are replaced by plain ones; instruction to copy facts exactly | Applies to every module's AI answers |
| `database/schema.sql`, `server/setup-db.js` | `chat_logs.feedback`, `chat_logs.feedback_reason` (+ upgrade for existing databases) | Existing rows are kept |
| `server/admin.js`, `site/js/admin-tools.js` | Photos can belong to a campus; "Chat feedback" tab on the admin page | Student Life data only |
| `package.json` | New script `db:life` | None |

New files of this module: `server/guided.js`, `server/reload-studentlife.js`, `site/js/studentlife-tools.js`, `site/js/i18n-studentlife.js`,
`database/studentlife.sql`, `site/images/life/*` (photos from Wikimedia Commons, credited on the page), `eval/`, `test/`, `docs/`.

## 3. How a module can use the new chat features (optional)

`chatbot.js` returns, besides `reply` and `text`:
- `cards`: `[{ type: "card", title, subtitle, badge, lines: [text], image: { url, alt }, link: { href, label } }]` or `{ type: "gallery", title, photos: [...], link }`
- `choice`: a question with answer buttons `{ question, stepLabel, options: [{ label, send, guided }] }`
- `suggestions`: `[{ label, send }]` follow-up questions

Another module can fill these the same way as `studentlife.chatExtras` / `guided.choiceFor`. All values are escaped by the chat window, and links may only
go to `https://` addresses or pages of this website.

## 4. Checks each member should run (5 minutes)

1. `npm test` passes (it needs no database).
2. Open your page, open the chat and click each of your suggested questions: an answer must appear. Then ask 3 of your own test questions typed by hand.
3. Ask a question of another module (e.g. "How much is Computer Science?" on the Student Life page): it must still be answered by that module.
4. Switch EN / 中文 / BM and ask one question: the answer must be in that language.
5. Move to another page with the chat open: the conversation must still be there.
6. With the AI keys in `server/.env`: `http://localhost:3000/api/health` lists the models; without keys it says "rule-based only" and the chat still answers.

## 5. Things to agree on

- **API keys:** each member uses their own free Groq and Gemini keys in their own `server/.env` (never commit `.env`; it is in `.gitignore`).
- **Chat log:** `chat_logs` now also stores 👍/👎 for every module, so the team can see which questions failed (admin page > Chat feedback).
- **Photos:** the campus photos come from Wikimedia Commons (CC BY / CC BY-SA / CC0). Keep the credit line under each photo.
