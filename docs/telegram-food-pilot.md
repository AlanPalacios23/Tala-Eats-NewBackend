# Telegram Food pilot

Telegram is the intended primary customer, merchant and driver channel. This branch does not remove the WhatsApp code or alter existing deployments.

The private pilot uses long polling, no public ingress, one new PM2 worker in its own namespace, and reuses the existing deterministic intent and service guidance functions. Role selection is navigation only, not authentication. QR start parameters are opaque attribution in memory. No live data, payment, enrollment, delivery, or real catalog are enabled. Groq is off by default and available only for explicitly approved synthetic text. Private pilot sessions are saved atomically to a mode-0600 file under ~/.config/tala-telegram. The file holds only bounded semantic state and test catalog offer references/snapshots keyed by an HMAC of the tester ID, not raw conversation history, raw Telegram identifiers, or QR payloads. A seven-day inactivity limit is enforced at startup and on subsequent commits; replay markers are bounded to 512 per tester and 24 hours. The process commits state before attempting Telegram sendMessage: a crash or ambiguous send may lose the reply, but recent replay does not repeat the mutation. This is a single-worker test store, not a production inbox/outbox. Use a dedicated BotFather bot with no webhook or other poller. Test with synthetic messages only.

On Kali, Node 24:
- bash deploy/kali-telegram-bot.sh --check
- bash deploy/kali-telegram-bot.sh --configure
- bash deploy/kali-telegram-bot.sh --start I_APPROVE_TELEGRAM_PRIVATE_PILOT_NO_COMMERCE
- bash deploy/kali-telegram-bot.sh --status

The configuration is outside the repository and never echoed. No auto-restart or PM2 persistence is enabled until operational certification. Stop with --stop.

## Conversation-first UX

No typed slash commands are required or promoted. Telegram's native Start button and deep links still emit an internal /start event; keep this compatibility for QR attribution. Natural greetings and role requests work immediately. Show optional role buttons at first welcome or when users ask for options, not after every answer. A role is only navigation, never authorization. The private bot should have no configured slash-command menu in BotFather. Deterministic routing preserves facts; optional GPT-OSS 20B classifies otherwise unrecognized messages into validated response styles. It does not write arbitrary replies or perform actions. Food, budget, portion and exclusions survive restarts of the same bot using the same token. Typing indication is best effort. No raw history is stored.

## Optional Groq pilot

After configuring the bot, the operator may run `bash deploy/kali-telegram-bot.sh --configure-groq I_APPROVE_SYNTHETIC_TELEGRAM_TEXT_ONLY` to enter a dedicated key privately. Only use fictional messages; the provider receives eligible message text and a navigation role, not Telegram identifiers or raw history. Pattern filtering is not a guarantee against disclosure. Do not enable for public users. Restart the stopped pilot to load the key. No model call is necessary for standard service or preference replies.

## Synthetic acceptance journey

Say «quiero probar un pedido» to opt into the synthetic restaurant catalog. Add a product with natural text, edit a single-item exclusion, review the quote, explicitly confirm within five minutes, check status, and simulate accepted/preparing/ready/collected stages in sequence. Pickup or synthetic delivery. Delivery is opt-in and uses a fictitious $35 MXN fee, with no real address. Changing the fulfillment mode invalidates review. Explicit simulator transitions cover acceptance, preparation, ready, assignment, en route and PIN verification; a maximum of three wrong attempts is persisted. The same tester plays all roles, so this does not certify operational permissions or real logistics. No actual orders, stock reservations, dispatch, payments or refunds. Uses the existing Core v2 quoteOrder policy. State is per tester and saved privately; checkout review must be repeated after restart. This is a UX acceptance fixture, not the commercial order engine. No operator privileges granted by simulated transitions.

The local state file is a temporary pilot adapter, not a second database or a production architecture. PostgreSQL/Redis integration remains pending; rotating the bot token invalidates the HMAC keys and discards prior state at startup. Do not copy or upload the private state file. QR attribution currently stays in memory.

## Mini Apps (optional, read-only)

The existing Telegram worker can serve a private Mini App on loopback port 18288. Configure later using `--configure-miniapp` with an HTTPS route ending in `/telegram/` and separately configure the existing Cloudflare Tunnel. Do not expose other routes. The bot opens the view when the tester asks to see their space. The backend validates Telegram initData HMAC, freshness (5 minutes), and tester allowlist for every view. Customers can inspect their simulated cart, order, and preferences. Merchant/driver screens contain demo information only and confer no authorization. No real merchant/driver account, payment or mutation endpoint exists. The app must be opened from Telegram with fresh initData. No public tunnel has been activated.

## Existing M6 read-only catalog (optional)

`--configure-catalog I_APPROVE_SYNTHETIC_LOCAL_M6_READ_ONLY` accepts a dedicated local test DB connection URL privately; never use production credentials or real customer data. Requires the existing integration dependencies, and an already provisioned synthetic `tala_restaurants_v2_test` database on 127.0.0.1. The worker reuses the existing M6 catalog adapter under its isolated-lab guards, with read-only connections; no new catalog database or payment writes. Search results are explicitly test-only. A separate M6 cart now supports numbered natural-language selections (e.g. «quiero dos del primero»), one branch per cart, quantity limits, and revalidation against M6 on addition and quote. The canonical Core v2 quoteOrder function produces a pickup estimate; this is not yet an M1 mapped checkout or payment. No inventory is reserved. The cart survives restart, but search options expire after five minutes and are discarded on restart. The synthetic journey remains separate; leave it before using M6. The customer Mini App shows saved M6 lines and directs the user to the chat for current prices. If the configured database fails validation the worker refuses startup; if a query fails, the assistant reports unavailability. Without this configuration the prior synthetic journey still works. No real DB connection was tested by this change.

Next: channel-neutral durable inbox/outbox and domain identity mapping; real catalog read adapter; explicit consent and bounded Groq context; authenticated Telegram Mini Apps and QR campaign persistence; checkout test and operational delivery integration. Preserve Core v2 financial guards, do not spoof WhatsApp identifiers or flags.

## Pilot release gates

- Private conversational demonstration: Telegram CI green for the exact revision, PM2 startup, allowlisted tester, no payment provider or public enrollment.
- Integrated Food pilot: canonical M6 catalog, authenticated M4 account mapping, M1 order and inventory reservation, M8 Stripe TEST verified webhook, authorized restaurant and driver transitions, delivery PIN and reconciliation; no real money. Complete integration CI and smoke evidence required. Do not claim certification from synthetic fixture tests.
- No commercial launch or production changes under this PR. The legacy CI database guard rejects non-loopback PostgreSQL server addresses in service containers. The two general workflows now provision disposable native PostgreSQL 16 clusters on loopback, ports 15450 and 15451, on GitHub-hosted runners only. The original admission guards remain unchanged. This CI change needs successful full runs before certification. A Node strip-only compatible webhook constructor is corrected independently of that environment blocker.

## Optional mapped M6/M1 quotation

After the catalog is configured, `--configure-quote I_APPROVE_SYNTHETIC_M6_M1_QUOTE_READ_ONLY` accepts local test M1 and M11 connection URLs privately. It calls the existing `previewLinkedM6M1Pickup` contract and rejects any price, stock, version, branch, line or policy divergence. Connections remain read-only; no reservation, order, payment or payout. Do not enable with live data.

## Internal identity association (not yet exposed)

Migration 008 and the internal Telegram identity adapter associate signed, allowlisted Telegram Mini App identity with an active M4 customer session and an existing active M1 customer association. A dedicated 32-byte subject key HMAC-pseudonymizes Telegram IDs. One-to-one per bot; links and revocations are append-only. This is not login, session exchange, checkout authorization or public enrollment. No HTTP endpoint or bot runtime integration is enabled. The migration and adapter still require database acceptance tests; no migration has been applied to Kali.

## Checkout review and hosted plan boundary

When mapped M6/M1 quoting is configured, a review is bound to the exact cart fingerprint and canonical total for five minutes. Explicit confirmation revalidates M6/M1, and is idempotent within the review. Edits, price drift, failures and process restart invalidate consent. The review does not authorize a charge or create an order. The internal Telegram checkout plan adapter verifies an existing M4/M1 link before reading an existing pending Stripe TEST order/payment. The shared owned checkout plan refuses a second PaymentIntent and produces a non-executable hosted Checkout request only. It is not connected to the bot or Mini App. A durable shared method lock, reservation expiry/recovery and verified hosted Checkout reconciliation are prerequisites to actual Stripe TEST hosted session creation. Do not fall back to cash or send card data or provider secrets to chat.

## PostgreSQL private session store (optional)

Migration 009 adds a bounded session snapshot to the existing M11 test database only. Configure privately with `--configure-state I_APPROVE_SYNTHETIC_TELEGRAM_PG_STATE_ONLY`; this requires migration 009 and the existing integration dependencies. The Telegram worker uses exactly one state adapter (file or PostgreSQL), with no automatic fallback or migration of old file state. PostgreSQL persists pseudonymous tester keys, sanitized preferences/cart, simulated order state and bounded replay markers. It acquires a bot-specific advisory lock and uses a revision compare-and-set; a competing worker or DB failure stops the pilot. Checkout reviews and search selections are discarded on restart. A DB integration test is wired into the M11 CI workflow. No migration was applied to the server. This is a private pilot persistence layer, not durable commercial orders, an outbox or a production rollout.

## Internal owned tracking and database acceptance

`readTelegramOrderTrackingLab` requires fresh signed Telegram identity, an active M4 customer session and an existing non-revoked M4/M1 binding. It calls the existing M1 order timeline and returns only order ID, state and version. No address, GPS, PIN or other customer's details are returned. It is not exposed through the public Mini App or bot runtime. New database tests exercise account linkage/revocation, cross-customer rejection, and the mapped quote adapter with price drift. They must pass in M11 before these capabilities can be certified. The private conversational pilot remains non-commercial. The integrated release also requires the hosted Stripe TEST execution and reconciliation, authenticated independent merchant/driver operations and actual Telegram/Kali smoke evidence.

## Independent operator lab

Migration 010 stores immutable, pseudonymous Telegram operator associations and revocation markers in the existing M11 test DB. The internal adapter verifies fresh Telegram initData, an independently authenticated active M1 session, and existing restaurant membership or approved driver profile. It does not grant roles. Order reads require M1 resource scope plus verified M8 Stripe TEST funds, a confirmed M6 hold, and matching M11 intent, customer, branch and amounts; cash, unpaid or refunded orders are rejected. Restaurant transitions reuse M1's idempotent/versioned merchant command. A laboratory test uses the existing offline Stripe test transport and signed webhook to exercise independent merchant accounts, foreign order denial, replay, preparation, ready and revocation. No actual provider call is made. Driver binding/read support exists but assigned delivery and PIN through distinct operators remain untested. No public endpoint, role enrollment, Mini App mutation or commercial activation is introduced. A production identity and payment/hold concurrency design remains required.

## Operator queue and independent driver presence

Internal operator functions now list at most ten active assigned/restaurant orders, scoped to the authenticated M1 actor and verified M6/M8/M11 evidence. Unpaid and cash orders are excluded; inconsistent evidence fails closed. Driver presence uses the existing M1 logistics versioned/idempotent command, with an approved driver profile and fresh Telegram/M1 proofs. This does not refresh dispatch heartbeat, offer a job, record GPS or enable dispatch. Existing legacy dispatch only offers cash orders, so do not reuse that path for the card-only pilot. The new database tests cover independent driver profiles, rejected unapproved profiles and mismatched roles, replay and version conflicts, no heartbeat, revocation, and merchant queue isolation. The operator functions remain internal, not available through the current Mini App. Digital delivery assignment, PIN and hosted Stripe Checkout execution remain release blockers.
