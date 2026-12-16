# M12 — WhatsApp Cloud API / LAB1
New module inside existing Core v2, no new backend or dependencies. This commit implements a **lab-only** webhook handler and encrypted PostgreSQL inbox for allowlisted synthetic text messages. GET challenge, raw-body HMAC verification, exact WABA/phone ID, allowlisted senders, bounded input, atomic persistence and idempotency. Delivery statuses, media and interactive messages are not processed yet. No replies are sent, no account is created and no payments/order writes occur.

Route for future integration: `/api/v1/webhooks/whatsapp`. The handler is intentionally NOT mounted in PM2 or exposed to Cloudflare; use synthetic credentials in tests only. Future stage admission, retention/erasure, key rotation, worker leases, outbound Graph API, consent, identity links, catalog/tools and conversation state remain separate gates. Do not submit secrets to GitHub. No actual Meta verification attempted.

QA: run existing full RC5 suite after M6 fix, or `--test-m12` on disposable PG18 for M12 only. Production and commerce remain NO_GO. The previous PM2 process is unchanged.
