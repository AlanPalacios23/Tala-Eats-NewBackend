# Unified Core v2 — LAB tranche 1

Base Telegram RC9.16 `4ed902a39a63af399c93989e6fc00eab6096abff`; Crece source `54a6aa8c736f81ed6ea89b7b6545461a802e60be`. Branch `feat/core-v2-unified` preserves the original branches and does not merge main or deploy. M3 tree copied exactly; internal Crece contracts and their existing tests reused. Crece SQL 008–019 is renumbered 013–024 without editing SQL; Telegram SQL 008–012 stays unchanged. This sequence is for disposable LAB only, not a migration plan for existing databases. M1 pricing v4 remains canonical (17%, 7% capped at MXN25, zero tip commission); coupon preview calls the v4 validator. No public gateway or business activation. See release/core-v2-unified-integration.json for mapping and pending work. All commercial gates remain NO-GO. Do not claim integration acceptance until CI passes; full gateway, delivery, M8, M9 and staged migration verification remain pending.

## Tranche 2

Integrated canonical M1 digital handoff/refund fences (keeping Telegram's exact v4 pricing), M2 scoped TEST dispatch, M8 provider evidence reads, and M9 dedicated scopes while retaining the RC5 retry regression. Existing merchant/driver identity bridges reuse M4 and M1/M6; SQL migrations 020–021 from Crece are now 025–026 in the isolated unified series. Added direct PostgreSQL acceptance for independent identities, role revocation, driver presence and denied unverified dispatch. No automatic dispatch, channel gateway, live charges or commercial approval. Shared checkout and Crece gateway reconciliation still pending; validate this exact HEAD before deployment.

## Tranche 3

Shared M6/M1 pickup/delivery quote and reservation, covered addresses, canonical v4, one shared CASH/Stripe idempotency lock, hosted TEST reservation (no remote hosted execution) and refund compensation. Preserve Telegram amount review, method isolation and hold checks. Reused RC25I/K acceptance scenarios alongside all existing Telegram tests; new suite must pass before claiming validation. Remaining: gateway, financial consumers and channel dispatch wiring, remote provider and PG18.

## Tranche 4

Restore Crece's authenticated private loopback gateway and client, original gateway acceptance tests, and verified delivery consumers (M5/M10/M3). Current v4 snapshot validation replaces legacy v3 at the finance boundary. M8 charge-balance capability remains explicit; clients without it cannot inspect charge balance. Default HTTP shell remains read-only without explicit injection. Commercial routes, payouts and real charges stay disabled; CI required. Telegram wiring and PG18/provider certification remain pending.

## Tranche 5A

Opt-in synthetic Telegram delivery: reuse verified M2 offers, M1 handoff, M4-owned buyer PIN and GPS validation. Driver actions require signed Telegram data, active approved M1 actor and exact test flag `TALA_TELEGRAM_DIGITAL_DELIVERY_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_DIGITAL_DELIVERY_ONLY` plus existing Stripe TEST dispatch flag and isolated LAB controls. No auto assignment or cash. GPS record API is guarded, no background/device GPS capture enabled. Customer checkout is still pickup-only through hosted reservation; this tranche consumes verified deliveries created by the existing private gateway. E2E extended to Telegram offer/advance/GPS/PIN/completion alongside existing financial proof; CI required. No public routes or Kali changes.

## Tranche 5B

Private loopback customer access supports a separate canonical delivery purchase quote and synthetic offline payment, signed against customer, place version, cart and total. Fixed LAB fee and zero tip are intentionally distinct from nonexecutable distance estimates. No remote provider, no public customer UI yet. M3 balances are read-only, scoped by linked M1 operator and approved membership, with zero withdrawable funds. Explicit synthetic flags and local finance DB required. Acceptance tests exercise mismatched review, cross-account denial, verified delivery and held balances. Remaining: CI, customer device UI, consent GPS, durable recovery/event workers and remote hosted Stripe TEST, PG18.

## Tranche 5C

Connect the gated demo customer Mini App to existing saved synthetic destinations and signed canonical delivery purchase; cart remains server-derived, only explicit confirmation may simulate payment. Separate signed review instances permit repeat purchases, same signed instance reuses key. Fix M3 native ESM boundary typing. Worker tick accepts explicit TEST order cohort of max ten; source proof and journal idempotency remain canonical, M11 inbox leases persist delivery states; expired exhausted leases become dead. No scheduler, real GPS, provider payment or Kali deployment. Runtime delivery requires local test M7 DB, matching 32-byte LAB location cipher key, existing synthetic destination and explicit flags. CI required before release.

## Tranche 5D

Shared order tracking inside Telegram: current M1 status and role-specific controls; approximate (0.01 degree) latest fix visible only to the owning buyer for the active on-the-way verified delivery, explicit driver sharing, 90-second expiry, no location history or background tracking. Stop sharing removes the order-scoped association; source fix remains in canonical M2 subject to its own lifecycle. Requires `TALA_TELEGRAM_TRACKING_APPROVAL=I_APPROVE_PRIVATE_LAB_ORDER_LOCATION_SHARE_ONLY` and existing synthetic gates. Driver uses one-shot device geolocation only after tapping share; browser/device permission is not yet certified. No map tiles, route, ETA, public tracking URL or commercial operation. SQL 027 adds a test-only share association, no copied coordinates. Verify CI before deployment.

## Tranche 5E

Optional server-injected synthetic route pricing now flows through signed Telegram review, M6 offer and hold, checkout idempotency hash, M1 frozen snapshot, M8 amount and independent M11 snapshot validation. No browser-supplied tariff. The existing fixed LAB tariff remains compatible when no provider is injected. Explicit distance approval plus synthetic coverage/route gate is required. The existing LAB distance estimator credits the full delivery fee to the driver and the checkout tip remains zero; this is not a commercial pricing decision. Runtime provider and physical maps/ETA are not yet configured. Regression tests check fixed and distance quotes, route drift and inventory. No live payment, no Kali deployment. Buyer tracking now also scopes shared location to the same bot.

## Tranche 5F (dispatch worker)

Bounded host-only FIFO dispatch tick uses explicit cohorts (10 orders, 20 drivers), verified M6/M8 and existing M2 offer locking. Unpaid/nonready orders skipped, unrelated IDs never scanned, no automatic acceptance. Separate awaitable nonoverlapping worker loop, minimum 5s interval, AbortSignal drain, no sensitive exception text; it is a host building block, not a deployed PM2 process. Regression exercises concurrent ticks and a single offer, disabled/invalid scopes, unpaid order, and graceful stop. Real map/route provider remains unconfigured; no commercial activation or Kali changes.

### Local route provider boundary

Added optional OSRM loopback protocol client, explicit LAB gate, no redirect, bounded response and timeout, validates distance, duration and GeoJSON endpoints; returns route-only travel estimate, not live traffic. Tests use a local HTTP fixture, not a deployed OSRM graph. No buyer/driver coordinates sent to external public servers, no order-facing route disclosure or tariff changes. Before wiring to tracking, provision and certify local route data and authorize order-scoped origin/destination projection. API reference: https://project-osrm.org/docs/v26.6.1/http

### Order-scoped ETA integration

M11 migration 028 records an immutable covered checkout destination ID/version, not coordinates. Optional local route projection uses the buyer's own unchanged saved destination and the driver's explicitly shared coarse fix; checks current delivery, scope, consent and payment. No route if place missing, sharing expired, provider unavailable, or order completed. UI labels the travel estimate without live traffic. Config is optional (`TELEGRAM_DEMO_OSRM_PORT` plus the existing local LAB route approval and delivery prerequisites). No street tiles, provider deployment or real GPS evidence. Existing uncovered orders have no destination reference. No production activation.

## Tranche 5H (hosted checkout preflight)

Stripe's documented Checkout Session expiration is 30 minutes to 24 hours from creation (https://docs.stripe.com/api/checkout/sessions/create). The default five-minute M6 hold is incompatible. Explicit LAB approval `TALA_HOSTED_WINDOW_APPROVAL=I_APPROVE_SYNTHETIC_HOSTED_WINDOW_ONLY` opts new hosted pickup orders into a 40-minute reservation and immutable checkout deadline five minutes earlier. Existing short holds are never extended. M11 migration 029 persists the request digest and deadline; retries must match. No remote Session is created and no URL is exposed. Existing M8 SQL freezes hosted payments and excludes independent PI operations; keep this freeze until trusted session/PI binding, webhook reconciliation and terminal stock compensation are certified. No live operation or deployment.

## 5F/5G closure candidate

Private tracking now shows a relative, quantized route diagram with zoom/reset, no raw route geometry or external tile calls. It is not a street map; real OSRM graph and physical GPS still need acceptance. Recheck location age, assignment and buyer binding after route response, remove stale view on failure. `npm --prefix modules/integration run lab:logistics` is an opt-in process entrypoint for the existing dispatch and completed-delivery worker ticks. It requires all LAB approvals, a loopback PostgreSQL base URI (`TALA_LAB_PG_BASE`), explicit comma-delimited TEST order/driver UUIDs (`TALA_LAB_ORDER_IDS`, `TALA_LAB_DRIVER_IDS`), stable 32-byte hex keys (`TALA_LAB_ORDERS_KEY`, `TALA_LAB_LOGISTICS_KEY`, `TALA_LAB_PAYMENTS_KEY`, `TALA_LAB_USERS_PEPPER`), interval 5–300s. No global scanning, no actual payment calls, no payouts. Single-process advisory lease, signal drain, pools closed, only aggregate logs. Existing canonical locks/outbox and idempotent accounting preserve replay after restart. No PM2 deployment or real device/map test performed. CI is mandatory.

### Private street basemap

Optional `TELEGRAM_DEMO_TILE_PORT` and `TALA_LOCAL_TILE_APPROVAL=I_APPROVE_PRIVATE_OSM_TILE_PREVIEW_ONLY` use an existing local OSM XYZ PNG tile service. At most four 256px PNGs, bounded response, no redirects or external requests, attribution in UI; render the OSRM line on the same tile projection. If unavailable, show the relative route diagram instead. Test fixture checks the HTTP/PNG-header contract only; a real local graph and tile server, physical device and map data licensing/attribution must be certified before commercial use.

### Hosted executor boundary

Migration 030 adds immutable creation claims and attached TEST session IDs. The host-only executor reconstructs the owned plan and verifies the fixed deadline and digest, serializes creation, and retries with the same Stripe idempotency key. TEST-only key, explicit executor approval and separate remote approval, no redirects, bounded response. It deliberately does not expose the hosted URL to the customer or settle M8 until verified session/PI reconciliation and terminal compensation exist. No remote call was made during development.

### Hosted terminal reconciliation

Paid hosted pickup requires both signed TEST Checkout and PaymentIntent events, matching immutable order/amount/session/metadata/expiry, and independent provider session retrieval. M8 extension 005 permits only the matching hosted-created PI to be attached; it preserves the method lock and routes the original signed PI event through the existing M8 handler. Expired unpaid with no PI requires signed event and independent remote retrieval; restore M1 stock atomically, then M6 idempotently, then mark M11 expired (031). Ambiguous or expired sessions with a PI remain fenced, no automatic compensation. No live payments, customer URL, public webhook ingress or real Stripe acceptance in this round; tests use synthetic provider transport. Hosted delivery remains separate.

### 5F local provider acceptance command

`npm --prefix modules/integration run lab:map-probe` exercises the same loopback OSRM and local XYZ tile adapters using operator-approved synthetic coordinates only (`TALA_MAP_FIXTURE_ORIGIN` and `TALA_MAP_FIXTURE_DESTINATION` in latitude,longitude order; existing route/tile approvals, ports and `TALA_MAP_PROBE_APPROVAL=I_APPROVE_SYNTHETIC_LOCAL_MAP_PROBE_ONLY`). It fails closed if actual route or tiles are unavailable, and emits only aggregate availability. This command was added, not executed against real local providers. Actual device permission and map data acceptance remain operational release gates.

## 5I initial conversation/UX increment

Read-only multi-unit price follow-up for a current catalog option, rechecks version/price/stock, computes canonical pickup service fee, does not change cart and only offers explicit add if compatible. Ingredient questions disclose unavailable verified ingredients rather than guessing. Empty catalog has category shortcuts; placeholders explicitly identify missing photography. No external image URLs or fictitious product photos. Actual merchant-authorized media remains pending.

## 5I.3 — workspace UX increment

Shared same-origin responsive theme, 44–48px controls, visible focus, safe-area spacing and clear primary/secondary action hierarchy. Customer section navigation scrolls to existing state without remounting or executing actions; merchant and driver panels have updated role-specific copy, per-panel in-flight guard and stale GPS callback check. No new permissions or admin role exposed. Administrative interface and real Telegram WebView visual acceptance remain pending. Existing checkout, finance, routes and role checks unchanged. No deployment.

### 5I.3 — operator dashboard refinement

Merchant queue now groups the existing authorized response into new, working and ready counts and local-only status filters. Filtering never makes a backend request or changes order state, and selected filters survive a queue refresh. Driver presence, assigned deliveries and offers show derived counts and labeled status indicators. Balance remains a separate, optional action below operational tasks. No new access, mutation or dispatch logic. The VM regression covers filter persistence and duplicate-click safety; physical visual review and administrative dashboard are pending.

### 5I.3 customer and administration increment

The customer selects one fulfillment mode at a time; switching only changes UI state and discards an unsigned/stale local delivery quote, never changes server cart or initiates payment. The internal M11 shell now optionally mounts `/admin-lab/`, an independent loopback-only read-only administration UI. Explicit LAB approval, local DB verification, read-only bounded SQL transactions, independently authenticated host, no Telegram admin role, no identifiers or credentials in the response, no commercial mutations. Run with `npm --prefix modules/integration run lab:admin` using existing isolated PG base and restrictive flags plus `TALA_ADMIN_VIEW_APPROVAL=I_APPROVE_LOCAL_READ_ONLY_ADMIN_LAB`, `TALA_ADMIN_LAB_SECRET` (64 hex characters, private), optional `TALA_ADMIN_LAB_PORT` (default 18451); browser Basic auth username admin, password configured secret. Never expose via tunnel, reverse proxy or public interface. This is a LAB aggregate monitoring view, not production admin/MFA or full management. Real browser/device acceptance and broader administrative functions remain pending.

### 5I.3 — customer history and admin overview

Customer orders default to active requests; completed/cancelled entries appear in a local history filter with counts. Filtering never sends a request or changes the cart. Navigation selection survives refresh and controls lock while requests run. The local read-only administrator page now groups real aggregate counts into operational summary, order distribution and checkout reconciliation, with section navigation and clear unavailable state. No revenue or balance is inferred from counts. No new privileges, payments or deployment.

### 5I.3 browser acceptance

The Telegram CI workflow now has a pinned Playwright Chromium/WebKit matrix. It exercises the actual served browser assets and private admin UI with synthetic intercepted API responses at 320, 390 and 1024 pixels, captures five views, checks horizontal overflow, runtime errors and unexpected network. Test-only credentials and no real provider calls. Existing DB and auth suites remain authoritative for backend behavior. Screenshots are CI artifacts; actual iOS/Android Telegram WebView and production administration/MFA still require separate acceptance.

### Visual inspection of Chromium artifacts (5I.3)

Reviewed the actual 390px captures from run 48463660821. Reduced single-result catalog whitespace, demoted global close action, added compact expandable customer receipt details and admin state breakdowns, removed raw coarse coordinates from the customer view, and added light-mode fallbacks. Telegram theme properties supplied by the host still override defaults. Browser acceptance now expands/collapses details explicitly. Existing authorization and monetary rules unchanged.

### Local administrator session security (5I.3)

The executable admin runtime now requires `TALA_ADMIN_M4_APPROVAL=I_APPROVE_M4_PRIVILEGED_SESSION_ONLY` and the existing M4 `TALA_LAB_USERS_PEPPER` (32-byte hex). Obtain a staff/owner session through the existing trusted M4 MFA login; in the local browser Basic challenge use username `admin` and the opaque M4 session token as password. The M4 role and revocation are rechecked on each resource request. No password or TOTP is submitted to the admin view, and no independent account/role enrollment or new authentication store is introduced. The previous shared-secret authenticator is retained for synthetic HTTP/browser fixtures only. Never publish this local HTTP interface or credentials. This is not a production login UI, public admin service, or full management certification.

### 5I.3 — final local administrator access UX

Runtime now presents a local login form backed by M4 password + TOTP and staff/owner role enforcement. It requires the existing `TALA_LAB_USERS_TOTP_KEY` (32-byte hex, same key used by M4 enrollment) in addition to the existing pepper. Uses a scoped HttpOnly SameSite=Strict lab cookie with 15-minute browser lifetime, explicit same-origin form POST and M4 session revocation on logout. No Basic-token fallback in runtime; the old injected fixture mode remains test-only. The cookie is intentionally loopback HTTP only, not a production Secure-cookie/TLS session policy. No customer or commerce writes, no registration or role grants. Production administrative management and physical device acceptance remain separate open gates.

## 5I.3 LAB closure — 2026-12-10

Certified functional commit `1931507db5e83992137c16729a22928181284581`: 4/4 workflows passed, M11 103/103 without skips, both browser engines passed and uploaded 36 screenshots. See [5I.3 acceptance record](5I3-LAB-ACCEPTANCE.md). Technical LAB UX baseline closed; physical WebView and production administrative/security scope remain release gates. No deployment or commercial activation. Documentation-only change.

## 5I.2 — commercial catalog increment

5I.3 remains CLOSED_LAB with its unchanged acceptance record. Active work is now 5I.2 only. The Telegram catalog read adapter enriches current authorized M6 offers with existing product category and description, without persisting presentation fields in choices or carts. Optional `TELEGRAM_MEDIA_ROOT` (absolute canonical host-owned directory) and `TALA_TELEGRAM_MEDIA_APPROVAL=I_APPROVE_VERIFIED_LOCAL_M6_PHOTOS_ONLY` read an existing ready primary M6 photo at its object key, bounded to 128 KiB, checked against stored SHA-256 and MIME signature, rechecking metadata and offer after read. No external image URL, upload, unverified publication or invented photograph. This trusts M6's prior storage decoding/readiness approval; byte signature checking is not a replacement for image decoding. Host storage must be dedicated and inaccessible to untrusted writers. Client uses local category filters, optional description and image fallback. No pricing, stock, checkout or permission changes. Merchant authorized assets, upload and promotion/sponsor/modifier connection remain pending. No deployment.

### 5I.2 — directory and restaurant menu

The existing M6 discovery port now feeds a Telegram-only directory of available Tala restaurant branches (bounded first 30 candidates). Opaque deterministic branch selectors are resolved again on the host; each menu checks canonical M6 stock, availability, hours, store and branch, and projects up to eight available offers from a bounded 40 candidates. Directory viewing is read-only and menu selection replaces only the catalog choices via the existing revision check, never clears or modifies the cart. No new restaurant records, price calculations, permissions, commerce or deployment. Pagination and fully scoped menu search remain open. Customer chat restaurant discovery opens the existing catalog, where the directory is available.

### 5I.2 — pagination and scoped menu search

Directory uses existing M6 offsets in pages of 30 candidates up to 300 (closed branches can make pages shorter). Restaurant selector is re-resolved within the bounded directory. Menus scan up to 40 candidates per page, emitting at most eight available offers, with continuation at the number of candidates scanned. Scoped text search matches normalized product/category/variant label and cannot change the branch. Every page replaces only catalog choices under the existing revision; cart remains intact. Offset pagination is not a stable snapshot under concurrent menu edits; availability and selected prices are revalidated by M6. No changes to money, permissions or production.

### 5I.2 — return to global discovery
Leaving a restaurant directory or scoped menu now explicitly loads the cart-only projection before a new global search, clearing transient menu filters and quantities without changing stored cart lines. Browser acceptance exercises menu-to-global navigation, a new search and the existing single-restaurant cart restriction with synthetic API fixtures. CI evidence for this increment is required before acceptance; no commercial activation or deployment.

### 5I.2 — canonical search and media isolation hardening
The shared M6 read adapter now normalizes accents and matches variant labels as well as product, category and store names. M6 still checks live availability and stock for each candidate. Telegram presentation rejects a photo object key outside the exact store/product namespace even if it has a syntactically valid key. New isolated DB assertions cover accent/variant search, sold-out variants and closed branches, plus traversal, symlink, MIME mismatch and oversized photo rejection. These are not a binary upload or image-decoding implementation. Crece draft promotions and M12 modifier definitions remain noncommercial until their authorization, stock, checkout and settlement paths are integrated. No production activation.

### 5I.2 — modifier preview foundation
An explicitly approved, host-only Telegram LAB adapter reuses existing M12 modifier validation, schema digest, selection and pricing functions and canonical M6 offer reads. It rechecks schema and offer identity/version/price and stock, rejects unknown or missing required options, and returns a pickup illustration calculated by pricing v4. Optional runtime wiring uses the existing read-only orders pool; it does not expose a chat or Mini App endpoint. No cart, stock, order, payment or settlement is changed. The existing cart contract cannot carry modifiers yet; customer-facing customization and authoritative checkout propagation remain open. Isolated PostgreSQL regression coverage added; CI required before acceptance.

### 5I.2 — customer modifier quotation UI
The existing authenticated catalog endpoint exposes optional modifier descriptions and explicit read-only quotes using current catalog revision and offer index. Mini App renders required/optional choices and a server-calculated illustrative total. In this opt-in LAB mode configured modifier-bearing products cannot be inserted or reviewed through the legacy unmodified cart; no personalized order or payment is enabled. Unit/browser-script regressions cover explicit quotation, required selection, tampering and no cart mutation. Physical WebView and authoritative checkout propagation remain open. No deployment.

### 5I.2 — Crece coupon illustration in Telegram
Opt-in LAB read-only adapter checks a pinned, current Crece coupon rule scoped to the existing cart store, database business date and active synthetic holds. Reuses canonical linked M6/M1 quote and existing Crece financial calculation (original commission and service fee, platform-funded discount). Customer may explicitly consult a test code in the authenticated catalog; original checkout total and cart remain unchanged. No publication, usage reservation, redemption, charge or settlement. Tests cover invalid code, exhausted rule, released hold, stale draft, session scope and unchanged total. Commercial redemption and sponsored ranking still open; CI pending.

### 5I.2 — CI correction and checkout guard
Commit 96fcb75 returned 107/108 M11 tests with `M11_PRICING_POLICY_MISMATCH`: M1's public quote deliberately omits internal financial allocations. Coupon adapter now reconstructs the full v4 illustration with the shared canonical pricing function from reconciled line items, compares all published M1 amounts and preserves the independent M11 validation. No M1 public contract or snapshot lock is modified. Added fail-closed modifier checks at both authenticated checkout entry points (pickup and delivery) to prevent previously reviewed plain carts bypassing new modifier requirements. Regression added; new CI required. No commercial activation.

### 5I.2 — combined customized checkout review
New internal pickup LAB review composes canonical M6/M1 base mapping, existing modifier schema validation and current pinned Crece coupon rules. Recalculates one full v4 order snapshot with extra ingredients included in original fee base, validates independent M11 allocations, applies platform-funded illustrative discount without reducing restaurant payable, and signs exact actor/cart/options/rule/amounts for explicit five-minute confirmation. Rechecks stock/mapping, option schema and coupon availability on confirmation. The actor UUID is supplied by a trusted host only, not a public request. This is a non-executing review contract, not an order, reservation, redemption or payment. M1 persisted customized lines, atomic inventory/coupon consumption, Stripe TEST and settlement integration remain open; do not bypass legacy checkout guard. DB regressions added, CI required.

### 5I.2 — immutable customized checkout evidence
Migration 032 adds TEST-only append-only confirmation evidence in M11, not a parallel M1 order system. Explicit host approval, actor-scoped operation id and unique signed-review digest protect duplicate attempts; retries require identical request serialization, and a restarted adapter can read historical evidence with an explicit expiry indicator. The original signed review is revalidated before insertion, only the evidence snapshot and signature digest are persisted, and neither an executable order nor a payment authorization is produced. Concurrent replay, ownership, conflict and immutability regressions added to the real M6/M1/Crece DB scenario. CI required. Inventory/coupon consumption and actual customized M1 order/payment remain open.

### 5I.2 — migration guard correction and customized pending pickup order
CI at a337a69 rejected the new migration because the unified guard still expected 31 migrations and six Telegram files; migration 032 itself applied. Update the explicit ordered count and Telegram count, preserve original migration map. Add an opt-in internal customized pending order path using existing authenticated M4 identity, persisted M11 review evidence, M6 reservation, existing M1 writer and M8 TEST payment record (no provider call). Base catalog prices are checked separately from customized unit prices; the M1 transaction locks modifier definitions and independently prices the exact frozen schema/choices. M1 line and financial snapshot use the customized unit price; preserve labels and evidence reference in snapshot. Same evidence ID gives the same checkout intent and no duplicate stock debit. Only pickup without coupon is supported: coupon-bearing reviews remain denied until the versioned discount accounting and redemption contract are implemented. No checkout UI or actual payment execution; modifier schema changes after M6 hold may require manual reconciliation under existing coordinator. CI pending.

### 5I.2 — customized pickup offline payment certification
Certified previous d32e1a5: workflows 4/4 PASS, M11 110/110, zero skips, including immutable review evidence and real pending M1 personalized pickup. New host-only adapter composes existing custom pending-order preparation, scoped M4 identity and evidence, the original synthetic M8 transport and signed webhook, and the existing M11 reconciliation. Checks exact M8 amount, buyer and order before issuing the synthetic PI; asserts received/paid, M6 confirmed and unchanged stock on replay. No external Stripe calls or remote TEST evidence. Coupon application, commercial funding/settlement, UI and operational acceptance remain open. New CI required.

### 5I.2 — offline payment provider transition correction and coupon capacity binding
CI 97bee31: 3/4 workflows passed, M11 109/110. M8 initially creates provider-neutral simulated_lab pending records before the approved TEST operation attaches stripe_test. Accept only pending neutral or pending/succeeded Stripe TEST records with exact actor/order/amount/currency; validate the resulting TEST PI identity. New host-only authenticated coupon reservation uses existing Crece hold port, persisted review, independent v4 financial allocation and locked current rule revision; one review reserves one capacity slot idempotently. Reject foreign owner, expired review, exhausted rule and changed draft; no order, redemption, funds or inventory writes. CI required. Final discount snapshot, consumption with payment and finance funding remain open.
