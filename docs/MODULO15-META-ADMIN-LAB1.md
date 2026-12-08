# M15 — WhatsApp resource administrator

WhatsApp is the ONLY initial channel. Telegram contracts stay unactivated. One standalone Node 24 operator CLI, no server, PM2 or database change. Local manifest lists 21 forms, only the existing two backend-linked draft candidates may be created. Remaining 19 are blocked until implemented.

Commands:
- node scripts/meta-admin.mjs local (offline)
- node scripts/meta-admin.mjs plan (read-only, validates phone membership, lists flows and counts templates/catalogs/subscriptions where authorized)
- node scripts/meta-admin.mjs apply-drafts APPROVAL_HASH (explicit exact current plan approval; creates only missing drafts, uploads multipart FLOW_JSON and reads validation status). No publish, template submission, catalog write, webhook registration, messaging or phone registration.

Set META_GRAPH_VERSION, META_WABA_ID, META_PHONE_NUMBER_ID and META_ACCESS_TOKEN in a private environment on Kali. No secrets in GitHub, chat or shell command arguments. Use a least-privilege management token with access to the selected WABA. Existing resources are never adopted or overwritten. Per-WABA local lock and durable journal mark ambiguous creates/uploads before writes; no auto-retry. If interrupted, inspect Meta and local state manually before any recovery; do not delete lock/journal blindly. Only run one operator host; local locks cannot coordinate multiple machines or concurrent Meta UI writes. Meta approval and validation are still external. Tests written, not run against Meta. References: https://www.postman.com/meta/whatsapp-business-platform/documentation/y5swede/moved-whatsapp-flows-api and https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/product_catalogs/.
