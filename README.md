# Restaurant software foundation

## Client version: branch `client/multi-branch` (the demo stays on `main`)

This branch is the real product for a company with several restaurants. It differs from the demo on `main`:

- **Branches, one link** (backend/src/branches.ts): every restaurant has its own menu, tables, settings, logo,
  orders, payments, stock and HR, each in its own database files (`data/` for the first branch, `data/branches/<id>/`
  for the others). A staff login belongs to one branch; the owner switches with the select in the top bar.
  Admin → Branches: add / rename / close branches and see every branch's sales, refunds, cancelled orders,
  open orders and cash drawer together (today / 7 days / 30 days), owner only.
- **Restaurants sharing one place** (backend/src/brands.ts, frontend/src/admin/brands.ts): two or more restaurants on
  the same floor with the same tables, waiters, kitchen and ONE cash drawer, but each with its own menu, logo, bill
  heading and accounts. Set up in Admin → Settings & Backup → Restaurants in this place; each menu item gets a
  restaurant in Menu & Pricing. Waiter and POS show one menu tab per restaurant, and one order may hold dishes of
  both. The server stamps the restaurant on every ordered dish. The cashier takes one payment for the order and
  chooses what to print: both together, or one restaurant's bill with its own logo. The payment records each
  restaurant's part (its dishes plus its share of discount and tax, adding up exactly); refunds on a shared bill
  name the restaurant; Payments & Cash and the shift report show sales per restaurant. With fewer than two
  restaurants none of this shows. (A *branch* is different: a separate place with its own everything.)
- **Local preview of this version**: build both parts, then `node scripts/preview-client.mjs` → http://127.0.0.1:3002
  (real mode, data in backend/data-preview, ignored by git).
- **Orders in real tables** (backend/src/order-store.ts): one row per order, payment, cancelled order, refund,
  cash movement and shift. Screens get open orders plus the last 2 days; the cashier asks for 35 days and the admin
  for 92 (`setHistoryDays`), so reports cover 3 months. A refresh that finds nothing new costs one tiny answer.
  The old single-JSON storage is imported once on first start and left in place as a safety copy.
- **Money**: refunds (owner/manager, part refunds, reason required), shift close with a cash count and the
  difference recorded, and a cash book that records every movement in and out (owner and manager).
- **Bills carry the branch's own branding**: logo, name, address, phone and a footer line from that branch's
  Settings & Backup. Receipts are real (`RCPT-…` reference, optional card slip / transfer number), never "DEMO".
- **No sample data** on a real install: a new branch starts with an empty menu. Sample members and DEMO orders
  appear only when the server runs in demo mode.
- **Menu and prices are the admin's**: a waiter or cashier can add guests and bookings but can not change the menu,
  prices, tables, taxes or settings (server-enforced in `POST /workspace`).
- **Device notifications**: bell menu → "Turn on notifications on this device" (needs HTTPS). Every alert of the
  station also arrives as a Chrome notification.
- **Daily backups** (backend/src/backup.ts) into `data/backups/<date>/`, 14 days kept. Copy that folder off the
  server as well. **Forgotten owner password**: `node dist/reset-password.js` (see DEPLOY.md, section 6).
- **Employee documents** (Admin → Employees → open a profile → Documents): ID card copy, contract, photo,
  certificates. Photos and PDFs up to 8 MB, 30 per employee, owner and managers only, kept per branch in
  `hr-documents/` and included in the daily backup. The server accepts a file only if its content really is a
  JPG, PNG, WebP or PDF. Code: backend/src/hr-documents.ts, frontend/src/hr/EmployeeDocuments.tsx.
- **Waiter performance** (Admin → Team & system → Waiter Performance, owner and managers): per waiter for
  today / 7 days / 30 days / 3 months: orders, guests, dishes, net sales and share, average bill, serving time
  (kitchen ready → served), slow serves over 5 minutes, cancelled orders and unpaid value; rank by any of them.
  Orders punched at the counter are grouped as "Counter / POS". Logic: frontend/src/admin/waiter-performance.ts.
- **Who sent each order** (Admin → Executive Overview, owner and managers): time, table, order, the user and
  their role, and the device it was sent from. Each tablet or PC has a name kept in its browser (bell menu →
  "This device"; a new device names itself "Device-XXXX"). The server stores `device` and `waiterRole` on the order.
- **Safe for a real install** (December 2026): the built-in demo names (`admin`, `waiter`…) sign in only on a local
  demo, never on a real install; live updates go only to signed-in screens of the same branch; the server takes
  every dish's name and price from the saved menu, refuses a payment whose total changed since the cashier's
  screen showed it, and lets a cashier give at most 50% discount alone (more needs the owner or a manager).
- **Saving the menu, settings, guests and bookings** (backend/src/workspace.ts, `workspaceChanges` in
  frontend/src/admin/service.ts): a device sends only the records and settings it changed and the server merges
  them, so two tablets never wipe each other's work. A save that fails is shown as an error and the screen goes
  back to what the server holds. Orders and payments are kept in memory, not in the browser's small storage.
- **Attendance machines**: at most 10 unapproved machines wait at a time and they are forgotten after a day.
- **Sign-in page name**: `APP_NAME` on the server (default "Bonwei").
- **Install on a VPS with HTTPS**: `deploy/` (Docker Compose + Caddy), steps in DEPLOY.md section 6.
- Attendance machines: a new machine shows as "new" in every open branch; the branch that approves it owns it.

Known limits: reports look back 92 days at most on screen (older records stay in the database); the Windows
desktop app in `desktop/` has not been rebuilt or tested with branches; WhatsApp uses one connection for the company.

## Look and feel (November 2026 redesign)

Every screen uses one design system, defined as CSS variables at the top of `frontend/src/index.css`: light grey
page, white rounded cards, soft shadows, and the brand red only as an accent (active item, main button, alerts).
Change the brand colour in one place: `--brand`, `--brand-strong`, `--brand-soft`, `--brand-soft-2`.
Rules the screens follow: no text under 12px, tap targets at least 44px, sticky parts sit under the 56px top bar
(`--shell-h`), and every screen works at phone (390px), tablet (768px) and desktop widths.
The POS (`/pos`) shows the order as a bottom sheet on phones ("View order" bar).

## Top selling dishes (Admin → Executive Overview)

Period (Today / 7 days / 30 days / All time) and ranking (Most ordered / Highest sales). Each dish shows plates,
its share of all plates and its sales at menu price; "Not ordered in this period" lists menu dishes with no sale.
Sales here are menu price × plates, before bill discounts and taxes. Cancelled orders are not counted.
Logic: `frontend/src/admin/top-dishes.ts`, tests: `frontend/tests/top-dishes.test.ts`.

## Cancelling an order (waiter, with a reason)

- **Waiter tablet → ticket → Cancel order**: a reason is required (quick reasons or typed). The waiter can cancel
  their own order until it is served; after serving only the owner or a manager can. A paid order can not be cancelled.
- The order leaves the live orders at once: the kitchen ticket disappears, it can not be billed, and it is not in
  sales or top dishes. Every station gets a red "CANCELLED … Stop cooking it" alert with a double chime.
- **Record**: Admin → Executive Overview → Cancelled orders shows table, dishes, value, reason, who cancelled, when,
  and how far the kitchen had got (before / while / after cooking, after serving).
- Limited portions counted down by the cancelled order are not given back automatically; set the dish again on the
  availability strip if needed.
- Server: `POST /api/auth/orders/:id/cancel { reason }`; records live in `cancelled` of the order state
  (returned by `GET /api/auth/orders`), broadcast as `order:cancelled`. A tablet retrying the send of a cancelled
  order is refused. Tests: two "cancel" tests in backend/src/order-service.test.ts.

## Kitchen screen: finished tickets fold away

A ticket that is Ready (or Served, in history) shows as one line: place, order number, item count and what it is
waiting for, with a bell mark when the waiter was called. Tapping it opens the full card; "Hide details" folds it.
The served history lays these lines out in a grid.

## WhatsApp numbers are set in the app (Admin → Settings & Backup, owner only)

- **Restaurant WhatsApp number**: the restaurant's own number, from which customers get offers. Saved on the
  server, used at once on every device, no restart. Shown on the Offers screen as the sending number.
- **WhatsApp alerts to admin**: up to 5 admin numbers (stock approvals, low stock, dish finished).
- **Send automatically with WhatsApp Business**: phone number ID, access token and template names from Meta can be
  typed into the same card instead of the `WHATSAPP_*` environment variables. Saved values win over the environment
  and switch offers and admin alerts to automatic the moment they are saved.
- WhatsApp has no way for software to send by itself without a WhatsApp Business (Meta Cloud API) account. Until
  one is connected, offers open in WhatsApp per customer and store staff get a "Tell the admin on WhatsApp" button.
- The access token is stored in `store.sqlite` (`store_settings`, key `whatsapp`) and is never sent to a browser:
  the screen only learns whether one is saved. Protect and back up the data folder accordingly.
- Server: `POST /api/auth/store/settings { whatsapp: {...} }` (owner); `GET /api/auth/store/bootstrap` returns the
  connection without the token. Test: "owner saves the restaurant WhatsApp number…" in store-service.test.ts.

## Alerts: bell menu and "call the waiter" for one dish

- **Bell in the top bar** (every signed-in screen): the last 30 live alerts for that station with a count of new
  ones. Kept in the browser tab only; it starts empty after a reload.
- **Kitchen → Call waiter**: in a ticket that is being prepared, a ticked dish shows a bell button. Cook-first dishes
  and every dish of a Rush or VIP order show a red pulsing bell before they are ticked. Tapping it ticks the dish and
  tells the waiter to take that dish now, without waiting for the rest of the order. Tapping again rings again.
- The waiter, owner and manager get a red "PICK UP NOW" toast with a double chime; the waiter tablet also buzzes and
  shows a system notification (needs HTTPS or localhost and "Enable Ready Sound"), and marks the dish "Pick up now".
- Un-ticking the dish withdraws the call. Server: `POST /api/auth/orders/:id/call-waiter { lineId }` (kitchen, owner,
  manager; a station login only for its own dishes), stored on the order as `calls` (line id → time), broadcast as
  `order:waiter-called`. Test: "kitchen rings the bell for one finished dish" in backend/src/order-service.test.ts.

## Windows desktop app (desktop/)

`desktop/` wraps the server and website in one Windows app (Electron) for the counter PC. It needs no internet:
tablets and phones on the same Wi-Fi or cable network open the address shown under Restaurant → Connect tablets and phones.

- Build the installer: `cd desktop`, `npm install`, `npm run dist` → `desktop/release/Restaurant Manager Setup <version>.exe`.
- Run without installing (development): build backend and frontend, then `cd desktop` and `npm start`.
- First run asks for the owner account (replaces `npm run staff:create`; see backend/src/first-owner.ts).
- Data (orders, staff, HR, store, invoice photos) and `config.json` (session secret, port) live in
  `%APPDATA%\Restaurant Manager`. Uninstalling or updating the app does not remove them; back up the `data` folder.
- Closing the window keeps the server running in the system tray; Quit is in the tray menu and the Restaurant menu.
- The server listens on port 3001 (next free port if taken) on all network interfaces, over plain http.
  Windows Firewall asks once; allow it on Private networks or tablets can not connect.
- The installer is not code-signed, so Windows SmartScreen warns on first run (More info → Run anyway).

Existing React + TypeScript + Vite frontend with a separate Express + TypeScript backend.

## Run locally

The current development environment uses Node.js 26.5.0.

Terminal 1:

    cd backend
    npm ci
    Copy-Item .env.example .env
    npm run dev

Terminal 2:

    cd frontend
    npm ci
    npm run dev

Frontend: http://localhost:5173
API health: http://127.0.0.1:3001/api/health
Frontend /api requests proxy to the local backend during development.

## Checks

Frontend: npm run build, npm run lint
Backend: npm run build, npm test

## Package organization

Frontend: React, routing, TanStack Query, forms + Zod validation, Tailwind, icons, charts, printing, notifications and Socket.IO client.
Backend: Express, PostgreSQL driver + migrations, password hashing, sessions + PostgreSQL session store, request limits, security headers, CORS, logging and Socket.IO server.
Only the API starter and its middleware are wired up so far. Authentication, logging, realtime events and database persistence still require implementation.

## Next implementation work

Menu and categories; tables; dine-in/takeaway orders; kitchen queue; billing and receipt printing; staff roles; inventory; sales reports and backups.
The frontend now includes a white/maroon POS demo with sample menu, category/search filtering, quantity controls, dine-in/takeaway, kitchen notes and an order board. Demo orders persist only in browser localStorage; payments, printing and PostgreSQL order persistence are not implemented.
A PostgreSQL server and credentials are required before database features can run. The health endpoint checks the API process only, not database readiness.

## PostgreSQL connection pool

Set DATABASE_URL in backend/.env, then run npm run db:check from backend to verify a real connection. Import pool from src/db.ts and use parameterized queries, e.g. pool.query('SELECT $1::text AS name', [name]). For transactions, acquire a client with pool.connect() and always release it in a finally block.

The shared pool has configurable connection, idle and statement timeouts (see .env.example). The server drains HTTP requests before closing the pool on SIGINT/SIGTERM, with a 30-second shutdown deadline. Database credentials are required; connections open lazily. /api/health remains a process health check only.

Pool API reference: https://node-postgres.com/apis/pool

## Staff login

Open http://127.0.0.1:5173/login. The server now runs without database credentials, but authentication returns 503 until DATABASE_URL and a random SESSION_SECRET (at least 32 characters) are configured. Set FRONTEND_ORIGIN to the exact browser origin. Production session cookies require HTTPS.

Set STAFF_USERNAME, STAFF_NAME, STAFF_PASSWORD (minimum 12 characters, maximum 72 UTF-8 bytes) and STAFF_ROLE (owner, manager, cashier, waiter or kitchen) in the terminal environment, then run npm run staff:create from backend. This creates the staff table and a bcrypt-hashed account; it never overwrites an existing user. Remove the temporary STAFF_PASSWORD environment value afterwards. No default passwords or login bypass are provided. An explicitly enabled localhost test account can be used before PostgreSQL is installed.

Staff roles are assigned from the database. Cashiers land at /pos; owners/managers at /admin; waiters at /waiter; kitchen at /kitchen. The admin dashboard is implemented; waiter and kitchen workspaces are placeholders. POS remains browser-local demo data. Login uses PostgreSQL sessions, HTTP-only cookies, origin checks, session rotation and login rate limits. API business-resource permissions must be implemented with the future orders/menu endpoints.

## Local admin preview

The ignored backend/.env enables LOCAL_DEMO_AUTH for local testing with HOST=127.0.0.1. It contains a generated session secret and a bcrypt hash, never the plaintext password. The test account uses an in-memory server session and signs out on restart. Production mode disables this fallback. PostgreSQL authentication takes precedence when fully configured. Never use the local test mode for production.

Start backend with npm start (loads .env), frontend with npm run dev -- --host 127.0.0.1. Open http://127.0.0.1:5173/login. Owner login routes to /admin. Dashboard summary is protected server-side for owner/manager roles; figures are explicitly demo placeholders.

## Restaurant admin modules

The admin now uses a top navigation and restaurant service-floor layout, replacing the previous sidebar dashboard. Open /admin, then choose a module from the module selector or the home module directory. Menu, tables, reservations, inventory, suppliers, purchases, customers, expenses and staff directory support add, edit, search, archive and restore in browser localStorage. Staff directory entries do not create login accounts or permissions. Reservations do not automatically reserve POS tables; stock counts are manual and purchases are a register, not automatic receiving.

Admin menu availability/prices and configured tables feed POS. Existing orders preserve their original line prices. Order preparation can be advanced from Admin; completed is not paid. Reports include order value, expenses, date filtering in Asia/Karachi and order CSV export. Settings updates the admin restaurant identity and exports a JSON backup; restore is not implemented. No payments, revenue or profit are fabricated. Data is scoped to browser/origin; localhost and 127.0.0.1 have separate local records. PostgreSQL synchronization is still pending.

Run module validation tests from frontend with: node ../backend/node_modules/tsx/dist/cli.mjs --test tests/admin-model.test.ts

## Kitchen, cashier and Overview

Admin now opens on Overview; Service floor remains a separate sidebar module. Overview shows today's order value, unpaid demo status, expenses, kitchen stages, recent orders, low stock and bookings, all calculated from local records.

/kitchen is available to owner, manager and kitchen roles. It shows New / Preparing / Ready columns, oldest-first tickets, quantities, notes, order-age timers, a 20-minute delay flag, search/type filters and completed history. It refreshes from local storage events and every five seconds. Transition actions reread the latest stored orders and reject stale status changes. Ready → Completed means served/collected, never paid.

/cashier is available to owner, manager and cashier roles, and is the landing route for cashiers. It shows counter orders and links to /pos. No payment collection, receipts or cash-shift accounting is implemented yet. Admin sidebar links to both workspaces.

On opening Admin, POS, Kitchen or Cashier, sample module records and four labelled DEMO tickets are seeded once. Existing records, edited menu prices and archived records are preserved; seed retries deduplicate IDs. Staff samples are directory entries, not login accounts. Samples and user records remain local to the browser origin; use one address consistently.

Verification: frontend build/lint and 15 frontend logic tests passed. Kitchen, cashier, admin and POS URLs returned HTTP 200. Interactive browser QA was unavailable in this environment.

## US demo billing and manager dashboard

US preview uses USD, an American sample menu, and configurable US timezones (Settings → Restaurant timezone; default America/New_York). Legacy browser keys remain untouched. New keys are restaurant-admin-us-v1 and restaurant-orders-us-v1; legacy PKR values are never reinterpreted as dollars.

Manager landing: /manager (owner/manager roles). Cashier: /cashier. Select Pay / print bill on an order to record a Cash, Card or Online simulation. Cash requires sufficient tender and computes change using integer cents. Card/Online provide approval and decline simulations without collecting card data or charging money. All receipts are labelled DEMO, and kitchen status is independent from payment. Duplicate payments are rejected under a browser Web Lock. Local payments remain demo-only and are not a tamper-proof financial ledger.

Printing opens the browser print dialog with an 80 mm receipt layout. Unpaid bills and paid receipts are labelled separately. Actual printer output and browser interaction could not be verified because a connected browser/printer was unavailable. Tax, tips, refunds, split tenders and cash-shift closing remain future work. No live gateway credentials or integration are present.

Verification: frontend build and lint passed; 20 frontend logic tests passed, including tender validation, change, duplicate payment rejection and receipt snapshots. Manager and cashier routes and API health returned HTTP 200.

## Shared service flow (October 2026)
Tablet/POS sends orders to the server. Kitchen starts preparation and marks Ready.
The waiter station shows ready table/order tickets with opt-in sound while open;
Mark served records pickup separately from payment. Cashier billing is enabled
only for Ready/Completed orders. All workspaces poll every 2.5 seconds and report
connection failures. Server-side role checks, stale-state conflicts, idempotent
order IDs, and atomic duplicate-payment prevention protect updates.

Local Express uses authenticated staff sessions and a durable SQLite order/payment
store at backend/data/orders.sqlite (override ORDER_DATABASE_PATH for a durable
volume). PostgreSQL continues to provide production staff accounts/sessions.
Do not run multiple backend instances with separate SQLite volumes.

The live-site project uses private ChatGPT sign-in and Cloudflare D1 persistence.
The private owner can open /pos, /kitchen, /waiter and /cashier on different
devices signed into the same owner account. Separate staff access has not been
provisioned on the hosted preview. Keep the Site private; records are scoped to
the signed-in account. Menu, settings and other admin records remain browser-local.
Cash/card/online payment records remain explicitly DEMO; no live payment processor.
Local legacy demo orders are not automatically uploaded.

Validation: frontend build, 20 frontend tests, 7 backend tests, and local production
Worker HTTP checks covering five UI routes, auth, two-device synchronization,
concurrent status/payment races, served state and account isolation. Interactive
browser/sound/physical printer verification was unavailable.

## Store management (November 2026)

New `store` role (store keeper) lands on /store. Owner and managers open the same screen from
Admin → Stock & Finance → **Store & Approvals** (sidebar badge shows pending approvals / low stock) or /store.

- **Stock list** – items with unit, category, minimum level, last purchase cost and stock value. On-hand
  quantity can not be typed in; it changes only through the ledger. Items with stock can not be archived.
- **Receive stock** – supplier, invoice number/date, item lines (qty, unit price, optional expiry) and
  **1–6 invoice photos** (phone camera or gallery; photos are shrunk in the browser before upload).
  Stock does **not** increase until the owner/manager approves. Duplicate supplier + invoice numbers are refused.
- **Approvals** – owner/manager sees the photos (tap to enlarge), lines, total and a warning when a unit
  price changed 10%+ since the last delivery; approve, or reject with a reason the store keeper sees.
  Managers can not approve their own requests. Admins get a live toast + chime when something is sent.
- **Issue to kitchen** – immediate deduction to a department, never below zero.
- **Waste / Count** – wastage (reason required) and physical stock counts go through the same approval.
- **Dashboard** – stock value, reorder list (CSV), pending approvals, items expiring within 7 days, activity.
- **Stock ledger** – every movement with who/when/reference; CSV export.
- **Settings** (owner) – purchase currency (PKR, USD, AED, SAR, GBP, EUR …). Dates and numbers follow each device's locale.

Data: backend/data/store.sqlite (override STORE_DATABASE_PATH) and invoice photos in backend/data/store-uploads
(override STORE_UPLOAD_PATH). Back these up together. Quantities are stored as integer thousandths and money
as integer cents. Photos are only served to signed-in owner/manager/store users, after a file-signature check.
For PostgreSQL staff accounts, `npm run staff:create` applies sql/002-store-role.sql so STAFF_ROLE=store works.
Backend tests: src/store-service.test.ts (approval flow, duplicates, roles, negative stock, counts).
The older browser-local Admin "Inventory & Stock" module is still separate; the server-side Store is the one to use.

### WhatsApp alerts to admin (store)

Owner → Store → Settings → **WhatsApp alerts to admin**: branch name, up to 5 admin numbers (with country code),
and on/off for "waiting for approval" and "low stock" alerts. Numbers are stored per installation, never in code,
so the same build can be installed at any restaurant. "Send test alert" and a recent-alerts log are on the same screen.

- Not connected (default): nothing is sent automatically; each pending request shows store staff a green
  "Tell the admin on WhatsApp" button (wa.me link with the details and a review link).
- Connected: set WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID and an approved UTILITY template
  WHATSAPP_TEMPLATE_STORE_ALERT (body {{1}} = branch, {{2}} = alert), optionally WHATSAPP_TEMPLATE_STORE_ALERT_IMAGE
  (IMAGE header, invoice photo attached) and PUBLIC_APP_URL for the review link. See backend/.env.example.
- Alerts are sent after the request is saved; a WhatsApp failure never blocks stock work and is shown in the log.
- Low-stock alerts fire once, when an item first drops to/below its minimum (issue, wastage or count).

### Moves since the first store release
- WhatsApp admin alert numbers moved to **Admin → Settings & Backup** (owner only). Store → Settings keeps only the purchase currency.
- **Inventory** (store keeper, owner, manager): category value cards, Out / Low / OK filters, "Used (30 days)" and
  "Lasts about N days" per item, a **stock card** per item (full in/out history with balances) and a **Usage report**
  (date range: purchases, issued and wasted value, waste %, per-department use, CSV).
  Admin → Inventory & Stock now opens this server inventory; the old browser-only inventory list is no longer shown there.

## Dish availability ("finished / running low") — every station
Kitchen, store keeper, manager or owner taps **Mark dish finished / low** in the strip under the station bar
(on every screen) and picks a dish: *Finished* (with a reason) or *Low* (optionally "only N portions left").
- Every station shows a live strip: red = finished, orange = running low / N left. Everyone gets a toast + chime.
- Waiter tablet and POS grey out finished dishes and tag low ones ("3 left"); they can not be added to a cart.
- The server refuses any order or added items containing a finished dish, and counts limited portions down;
  at 0 the dish turns finished automatically and all stations are told. Retries of the same order do not count twice.
- Finished dishes also send the admin a WhatsApp alert (same switch as low stock).
- *Available* puts it back immediately. Stored in the shared order database (GET/POST /api/auth/menu/availability).

### Simpler store screen (latest)
- Store opens on **Home**: four big actions (Stock in, Give to kitchen, Waste / Count, Check stock), alerts for
  items waiting for approval / running low / finished, a "Start here" checklist for a new branch and a short
  "How does it work?" guide. Ledger, Usage report and Settings moved under **More**.
- **Add common restaurant items** creates a ready list (chicken, rice, oil, onion…) in one click.
- Stock list shows only Item, In store now, Status (Enough / Running low — buy soon / Finished — buy now) and
  "Will last about"; tick **More details** for category, warning level, usage, price and value.
- Item form: unit is a dropdown (a number can not be saved as a unit), plus **How much is in the store now**.
  The owner's number applies at once; anyone else's goes to the admin as a stock count for approval.

### Items are added where stock is recorded (latest)
- The Stock list is view/edit only (no "New item"). New items are created in **Stock in** (and in a stock
  **count**) by choosing **+ Add new item…** in the item list: name, unit, category, warning level; the new item is
  selected in that line straight away. Issue and wastage can only use existing items.
- Categories: every category picker has **+ New category…** to type your own; used categories are remembered.
- The store opens on the original **Dashboard** again (stock value, reorder list, pending approvals, expiry,
  latest activity) for everyone; the big-button home and starter list were removed.
- The item edit form no longer changes quantity; it shows the current amount and points to Stock in / Waste / Count.

## Payments & Cash (Admin → Stock & Finance → Payments & Cash)
- Period: Today, Yesterday, Last 7 days, This month, All time or picked dates (restaurant time zone).
- Totals for **Cash**, **Card** and **Online** (amount, number of payments, share) and the overall total;
  click a method to filter. **All payments** lists every bill with method, amount and cashier; CSV export.
- **Cash drawer**: cash in drawer now = all cash sales + cash added − cash removed. Owner/manager can
  **Remove cash** (owner took cash, paid an expense or supplier, bank deposit, staff advance, other + note) or
  **Add cash** (opening float). Never more than the drawer holds; every entry keeps who/when/why and can not be
  edited. Card and online money is never removed. Owners/managers get a live toast when cash is removed.
- Server: GET/POST /api/auth/cash (owner/manager only); the cash book is stripped from /orders for other roles.
- Update: the cash drawer (remove/add cash and its history) is **owner-only** — hidden from managers and every
  other role, with no live notification. The remove form has quick amounts (500 / 1,000 / 5,000 / 10,000 that
  fit in the drawer, and "All cash"), a custom amount and a custom reason. Recorded sales are never changed by a
  cash removal; only the cash-in-drawer balance goes down.
- Update: cash **removals are not recorded** — no list, date, reason or "removed in this period" figure. The server
  keeps only one running total of removed cash (needed for the drawer balance) and a few request ids to ignore
  retries; earlier removal entries were folded into that total and deleted. Cash added is still listed.
  Recorded sales and payments are unchanged by removals.

## Taxes on bills (GST, service charge, custom)
- **Admin → Settings & Backup → Taxes on bills**: add taxes (name, % of bill or fixed Rs amount), choose the payment
  methods each applies to (Cash / Card / Online) and whether it is added automatically. Quick starts: GST 16%,
  Service charge 5%, Card GST 5% (card only). Stored in the shared workspace, so every cashier device gets them.
- **Cashier bill**: applicable taxes are listed with their amount; untick any, or **+ Custom tax** for a one-off
  tax on this bill (name, % or Rs). Taxes not valid for the chosen method show "Card only" etc.
- Percent taxes are worked out on the amount after discount; the **server recalculates every tax** and saves each
  line on the payment (taxLines). Receipts print one line per tax.
- **Payments & Cash** shows **Tax collected** per tax name for the chosen period; the CSV has a "Tax details" column.
- Update: the cashier bill now has its own **GST** step (No GST / Add GST, quick 5 · 13 · 16 · 17 · 18% or
  **Custom %**, starting from the admin's "GST" tax if one exists) and a separate **Other taxes** step (saved
  taxes such as service charge or card fee, plus **+ Other tax** with any name and % or Rs).

## HR & Payroll (Admin → Team & System → HR & Payroll)
Owner and managers (salaries, payroll, advances and rules are owner-only).
- **Shifts**: start/end (overnight shifts like 18:00–02:00 work), late grace minutes, "half day if late more than",
  weekly off days.
- **Employees**: name, job, **Device ID / PIN** (same as the user ID on the attendance machine), shift, joining date,
  monthly / daily / hourly pay, overtime on/off. Marking someone "left" keeps their history.
- **Today**: on time, late (minutes), absent, on leave/off, inside now; add a missed punch (reason required); the
  owner can delete a wrong punch.
- **Attendance sheet**: month grid (P, L, H, A, leave, off; red outline = no check-out), totals, CSV.
- **Leaves** (paid / sick / unpaid, date ranges) and **advance / bonus / deduction** per salary month.
- **Payroll**: live draft from attendance → **Finalise** (locks that month's attendance, leaves and advances) →
  **Mark paid**; reopen allowed until paid. Payslips print. Rules (owner): day pay = salary ÷ 30 / 26 / days in month;
  every N lates cut a day; overtime after N minutes at 1× / 1.5× / 2×; time zone.
- **Attendance sources**:
  - **ZKTeco machine with ADMS/Push** (recommended: K40 Pro/K50 fingerprint, MB160/MB20-VL face+finger+card,
    SpeedFace-V5L face/palm). On the machine: Comm → Cloud Server Setting → this server's address and port. It calls
    `/iclock/cdata` on the backend; new machines appear in Devices and must be **approved** before punches count.
    The backend must be reachable from the machine (HOST=0.0.0.0 or the LAN IP, or a public address/HTTPS).
  - **PIN kiosk** at `/attendance-kiosk` on a tablet signed in as owner/manager.
  - **USB file import** (attlog.dat / txt / CSV "ID, date time") for machines without ADMS.
- Punches are stored once per ID + second (resending is safe); punches for an ID with no employee are linked when that
  ID is given to an employee. Data: backend/data/hr.sqlite (override HR_DATABASE_PATH).
- Tests: src/hr-service.test.ts (late, half day, night shift, payroll maths, locking, kiosk, file import) and
  src/hr-device.test.ts (ADMS protocol end to end).
- Update: **Admin → Employees** is the staff register (no login needed). "Add employee" always works (shift is
  optional). Full profile: name, father's/husband's name, CNIC/ID, date of birth, gender, mobile, address,
  designation, department, employment type (permanent / contract / daily wage / part time / probation), joining date,
  shift, attendance ID/PIN, employee code, emergency contact, notes; owner-only: salary, overtime, and how salary is
  paid (cash / bank / mobile wallet with bank, title and account/IBAN). Partial edits only change the fields sent;
  managers never see or change pay or bank details. Click a name for a printable profile with this month's
  attendance. "Attendance & Payroll" opens the rest of HR. The old browser-only "Staff directory" is retired.

## Kitchen stations — one KDS screen per part of the kitchen
- **Admin → Menu & Pricing → Kitchen stations (KDS screens)**: add stations (Pizza, Grill, Bar…), tick the menu
  **categories** each one cooks and the **kitchen logins** that work there. A dish reaches the right screen through
  its category, so a new menu item only needs its category. The menu item form has an optional
  "Kitchen station" override ("Always Bar") and the menu list shows each dish's station.
- Categories with no station are listed in a warning; their dishes show on **every** kitchen screen as
  "Other items", so nothing is missed. With no stations at all, everything works as one kitchen, as before.
- **KDS**: a kitchen login placed on a station sees only that station's dishes (plus "Other items") and a line
  showing the other stations' progress on the same order. A kitchen login on no station (head chef / pass),
  owners and managers see every station and can filter by station.
- **Mixed orders** stay one order and one bill. Each station starts and finishes its own ticket; the order is
  Ready (waiter called, cashier billing unlocked) only when **every** station is ready. A station marked
  "Serve as soon as ready" (drinks) calls the waiter at once; the waiter taps "mark picked up".
- Adding dishes to a running order reopens only the stations that got something new.
- The server stamps the station on each ordered dish (`line.station`) and keeps progress in `order.stations`;
  later menu changes do not move running orders. It refuses a station login acting on another station's ticket.
  Station set-up lives in the shared workspace (`settings.stations`); GET /api/auth/kitchen-logins lists kitchen
  logins for the admin (demo mode: the one demo kitchen account).
- **Tablet alerts**: "Enable Bell & Alerts" (KDS) / "Enable Ready Sound" (waiter) also asks for notification
  permission. The KDS buzzes and notifies on a new ticket or added dishes for its station; the waiter tablet on
  every dish the kitchen ticks off, a serve-now station, and the whole order ready. Vibration works on Android
  devices; system notifications need HTTPS or localhost (not a plain http://192.168… address).
- Tests: backend src/order-service.test.ts (station routing, permissions, mixed orders, added dishes, old orders),
  frontend tests/stations.test.ts. The live-site copy has not been given this feature.

## Staff logins (Admin → Team & System → Staff Logins, owner only)
- **Its own screen, not inside HR.** "Add login" starts with the **role** and the rest of the form follows:
  Waiter / Cashier / Store keeper / Manager need only a person, username and password. **Kitchen** also asks which
  kitchen station the login cooks for, and a station can be made right there ("New station": name + menu categories).
- **Who is it for**: pick a person from the employee list (people without a login are listed; the name comes from
  there), or "a shared screen" for a KDS tablet on the wall (give it a name such as "Pizza screen").
- **Passwords** are set by the owner and handed over ("Suggest" makes a readable random one). They are stored only
  as bcrypt hashes and can not be shown again: use the key button to set a new one. Minimum 8 characters for
  waiter / cashier / kitchen / store, 12 for managers and owners.
- The list shows role, kitchen station, status and last sign-in. **Block** signs the person out on their next
  request; a role change also applies at once. An employee marked as left is blocked automatically (unblocking is
  the owner's decision); a corrected employee name follows to the login.
- Several logins with the same role are fine: each waiter sees their own orders, and every bill records the
  cashier who took the payment.
- Owner accounts are not made or changed on this screen. The first owner is created once on the server:
  set STAFF_USERNAME, STAFF_NAME, STAFF_PASSWORD (12+ characters) and STAFF_ROLE=owner, then `npm run staff:create`.
- **Storage**: backend/data/staff.sqlite (override STAFF_DATABASE_PATH), next to orders, HR and store data.
  PostgreSQL is no longer required: with only SESSION_SECRET (32+ characters) set, logins and sessions both live in
  that file and staff stay signed in across restarts. If DATABASE_URL is set, sessions stay in PostgreSQL and older
  `staff_users` accounts still sign in; new logins are always created in staff.sqlite.
- API: GET/POST /api/auth/staff-logins, POST /api/auth/staff-logins/:id (role, name, active) and /:id/password.
- Tests: backend src/staff-service.test.ts (rules, passwords, blocking, employee left, session store).
- Testing a second copy: `API_TARGET=http://127.0.0.1:3002` points the frontend dev server at another backend.

### Update: Kitchen Screens (KDS) is its own page; Staff Logins is for people only
- **Admin → Dining & Menu → Kitchen Screens (KDS)** now holds everything about kitchen stations (it moved off the
  Menu page, which keeps a one-line summary and a button to it):
  - each station with its **categories**, serving rule, the logins placed on it and **See dishes (N)**, which lists
    every dish that goes to that station (and marks dishes set to it individually);
  - **Screen logins** (owner only): one card per station plus "All stations screen" for the head chef / pass.
    "Add screen login" makes the login of a kitchen tablet (default name "Pizza screen", username "pizza-kds"),
    places it on that station, and offers new password / block. Managers can arrange stations but not logins.
- **Staff Logins** lists people only. The "shared screen" choice is gone: pick an employee, or type the name of
  someone not in the employee list. A cook who signs in under their own name still gets the Kitchen role there.
- Server: a login has `screen: true` when it is a kitchen display (column `kind` in staff_logins, added
  automatically to an existing file). A screen login always has the kitchen role and no employee.
