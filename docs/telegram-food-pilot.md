# Telegram Food pilot

Telegram is the intended primary customer, merchant and driver channel. This branch does not remove the WhatsApp code or alter existing deployments.

The private pilot uses long polling, no public ingress, one new PM2 worker in its own namespace, and reuses the existing deterministic intent and service guidance functions. Role selection is navigation only, not authentication. QR start parameters are opaque attribution in memory. No live data, payment, enrollment, delivery, catalog, or Groq requests are enabled. Sessions and offsets are in memory; this is not a durable inbox/outbox and message delivery is best effort. Use a dedicated BotFather bot with no webhook or other poller. Test with synthetic messages only.

On Kali, Node 24:
- bash deploy/kali-telegram-bot.sh --check
- bash deploy/kali-telegram-bot.sh --configure
- bash deploy/kali-telegram-bot.sh --start I_APPROVE_TELEGRAM_PRIVATE_PILOT_NO_COMMERCE
- bash deploy/kali-telegram-bot.sh --status

The configuration is outside the repository and never echoed. No auto-restart or PM2 persistence is enabled until operational certification. Stop with --stop.

## Conversation-first UX

No typed slash commands are required or promoted. Telegram's native Start button and deep links still emit an internal /start event; keep this compatibility for QR attribution. Natural greetings and role requests work immediately. Show optional role buttons at first welcome or when users ask for options, not after every answer. A role is only navigation, never authorization. The private bot should have no configured slash-command menu in BotFather. The current routing is deterministic, not a generative AI conversation yet.

Next: channel-neutral durable inbox/outbox and domain identity mapping; real catalog read adapter; explicit consent and bounded Groq context; authenticated Telegram Mini Apps and QR campaign persistence; checkout test and operational delivery integration. Preserve Core v2 financial guards, do not spoof WhatsApp identifiers or flags.
