# P6.4 — Private acceptance evidence protocol

This procedure supplements RC1-FOOD-MENU-PREPRODUCTION-ACCEPTANCE.md and KALI-TELEGRAM-UNIFIED-DEPLOYMENT-READINESS.md. No host execution, merge, maintenance, migration, payment, or release is authorized by this document. Start only with a reviewed exact 40-character candidate SHA and six successful CI workflows. RC3 success remains NO-GO by design.

## 1. Inventory and prerequisites
Run from a separate detached, reviewed checkout as the non-root pilot owner. Follow the existing RC1 runbook's dependency, private configuration, and backup prerequisites. The existing read-only command is:

    bash deploy/kali-food-menu-rc1-preflight.sh EXACT_REVIEWED_SHA

The command deliberately exits 1 for completed inventory-only review and 2 for guard denial; neither is a launch approval. Verify actual private-test profile, 10 isolated databases on loopback 15465, schema history and checksum evidence separately. Do not modify live/stage 15445/15435, active PM2, tunnel or data. Verify single bot, local staff listeners, TLS, MFA, rollback and backup restoration before separate maintenance authorization. Use existing approved deployment procedure only after authorization; never run a second bot on the same token.

## 2. Private acceptance cases
All use synthetic identities, private testers and approved test data. Stripe TEST only, signed TEST webhooks, no real cards or payouts. Use the existing P1 Groq remote probe documented in PR174 and run only with its explicit synthetic probe approval and minimal private environment; do not pass raw chats to the provider. Keep the exact candidate SHA unchanged throughout the evidence collection.

| Case ID | Required observed result |
|---|---|
| HOST_INVENTORY | Reviewed source, Node 24, PG18, 10 isolated DBs, migration history, permissions, TLS/firewall, no unintended exposure |
| BACKUP_RESTORE | Approved isolated restore and checksum comparison; previous runtime rollback plan |
| PRIVATE_RUNTIME | Authorized single PM2 bot, allowlist, staff MFA, health and private endpoints |
| GROQ_SYNTHETIC | Existing P1 probe six of six synthetic profiles; no raw customer data |
| TELEGRAM_CHAT | Actual private device: natural language, budget, context, privacy, typing, no false payment confirmation |
| TELEGRAM_GRID | Actual private device: two-column sponsored grid, photo navigation, text fallback, chat purchase authority |
| FOOD_PICKUP_TEST | F01 in RC1 runbook, including verified Stripe TEST and balanced journal |
| FOOD_DELIVERY_TEST | F02 including coverage, tariff, driver, PIN, terminal state and receipt |
| MENU_INDIVIDUAL_TEST | M01 including QR, autonomous admission, customization, serve, receipt and table release |
| MENU_GROUP_TEST | M02 including six to ten diners and safe individual/group selection and service |
| PAYMENT_WEBHOOK_TEST | Signed Stripe TEST success, invalid/duplicate/delayed webhook rejection/reconciliation |
| RECOVERY_TEST | F03 and M03 including expiration, interruption, stock, cancellation/refund and exactly-once compensation |
| SECURITY_ISOLATION | X01/X02 including account/visit/role isolation, revoked access, no cross-tenant reads or writes |
| FINANCE_RECONCILIATION | X04 commission 17%, client fee 7% capped at MXN 25, tips 0% commission, exact TEST reconciliation and balanced journals |
| QR_RISK_DECISION | X05 documented decision on residual copied QR risk; no claim of physical presence |

A disabled service, missing evidence or unavailable external access is BLOCKED or NOT_RUN, never PASS. Stop on monetary mismatch, unintended write, leak, stock drift, duplicate order/journal or failed isolation. A successful synthetic workflow cannot replace any private case above. Keep test provider references in private evidence, not public comments.

## 3. Evidence ledger
Create a local JSON object with source (exact tested commit), environment = private-test, livePayments = false, payouts = false, and cases (all 15 IDs listed above, exactly once). Each case contains only id, status, evidenceDigest. Begin with NOT_RUN and null digest. For PASS/FAIL, evidenceDigest must be the SHA-256 of a redacted evidence artifact, 64 lowercase hex characters. BLOCKED/NOT_RUN use null. The digest identifies a separately reviewed artifact; does not prove its contents. Never record keys, tokens, chat IDs, payment links, private addresses, or raw environment dumps.

The reusable reviewPrivateEvidence function in src/modules/telegram/private-acceptance-evidence.mjs validates the ledger structure and exact source. Even a complete ledger returns EVIDENCE_REVIEW_REQUIRED, verifiedCases=0, commercialReady=false. Human review of the actual private artifacts and a separate release decision remain mandatory. Do not commit actual evidence to this repository. P6.5 consolidates CI and independently reviewed remote evidence; no GO based solely on the ledger.
