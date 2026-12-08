# Telegram Food pilot

Telegram is the intended primary customer, merchant and driver channel. This branch does not remove the WhatsApp code or alter existing deployments.

The private pilot uses long polling, no public ingress, one new PM2 worker in its own namespace, and reuses the existing deterministic intent and service guidance functions. Role selection is navigation only, not authentication. QR start parameters are opaque attribution in memory. No live data, payment, enrollment, delivery, or real catalog are enabled. Groq is off by default and available only for explicitly approved synthetic text. Private pilot sessions are saved atomically to a mode-0600 file under ~/.config/tala-telegram. The file holds only bounded semantic state keyed by an HMAC of the tester ID, not raw conversation history, raw Telegram identifiers, or QR payloads. A seven-day inactivity limit is enforced at startup and on subsequent commits; replay markers are bounded to 512 per tester and 24 hours. The process commits state before attempting Telegram sendMessage: a crash or ambiguous send may lose the reply, but recent replay does not repeat the mutation. This is a single-worker test store, not a production inbox/outbox. Use a dedicated BotFather bot with no webhook or other poller. Test with synthetic messages only.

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

Say «quiero probar un pedido» to opt into the synthetic restaurant catalog. Add a product with natural text, edit a single-item exclusion, review the quote, explicitly confirm within five minutes, check status, and simulate accepted/preparing/ready/collected stages in sequence. Pickup only; no actual orders, stock reservations, dispatch, payments or refunds. Uses the existing Core v2 quoteOrder policy. State is per tester and saved privately; checkout review must be repeated after restart. This is a UX acceptance fixture, not the commercial order engine. No operator privileges granted by simulated transitions.

The local state file is a temporary pilot adapter, not a second database or a production architecture. PostgreSQL/Redis integration remains pending; rotating the bot token invalidates the HMAC keys and discards prior state at startup. Do not copy or upload the private state file. QR attribution currently stays in memory.

Next: channel-neutral durable inbox/outbox and domain identity mapping; real catalog read adapter; explicit consent and bounded Groq context; authenticated Telegram Mini Apps and QR campaign persistence; checkout test and operational delivery integration. Preserve Core v2 financial guards, do not spoof WhatsApp identifiers or flags.
