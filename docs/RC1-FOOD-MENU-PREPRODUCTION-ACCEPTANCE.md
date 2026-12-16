# TALA EATS Food + Menú Inteligente — RC1 preproduction acceptance

## Entry conditions (no release authorization)
Use the exact head SHA of a reviewed candidate with all six workflows successful, including secret exposure, dependency evidence, Pedidos, Telegram, M11 and RC3. A successful RC3 workflow confirms the intended NO-GO gate, not a commercial GO. The latest PR166 secret review is still awaiting CI. Record the exact SHA and workflow run IDs before touching Kali. No merge, migration, PM2 restart, real payment or payout is authorized by this document.

## A. Read-only host inventory
Use the non-root pilot owner; no sudo. Keep the active checkout, PM2 home, tunnel, databases and configuration untouched. If necessary, fetch the reviewed branch and create a separate detached worktree outside active app directories. Verify the reviewed SHA explicitly. In the separate checkout only, install the required dependencies with npm ci --ignore-scripts (review network/registry first; never run npm install against active app). The preflight wrapper does not install anything:
```bash
bash deploy/kali-food-menu-rc1-preflight.sh EXACT_REVIEWED_SHA
```
Replace EXACT_REVIEWED_SHA with the full approved Git SHA. Requires Node 24, existing private pilot.env owned by the current user (0600), directory 0700, 10 tracked locks and integration pg already installed. Uses actual config without overriding safety flags and the existing planner's PG18 loopback 15465 checks. Exit 1 is deliberate inventory-only after a validated report for the combined Food/Menu profile and the ten expected databases, not an approval. Exit 2 indicates a guard failure, including denied target, wrong profile or malformed/incomplete planner report. Review the JSON status, all 10 DBs, actual profile, flags, roster and schema inventory; BLOCKED or TARGET_DENIED is not a pass. Do not send pilot.env, tokens, URLs containing credentials, raw PM2 JSON or user data. The wrapper does not prove installed migration history, host firewall/TLS or process health.

## B. Maintenance authorization and baseline
Before any change: separately approve maintenance; inventory active process/ports, package versions, OS patch status, firewall and tunnel exposure without modifying them. Verify bot singleton and private staff/DB listeners, non-root ownership and private config/media. Freeze LAB writes, drain approved pilot processes only, record previous SHA and configuration hash, create and verify private backup, restore into disposable isolated PG18; compare all migration IDs and checksums to exact candidate manifest. Do not apply DDL solely because a relation is absent. Explicitly approve pending migration list and rollback plan. Never touch live 15435/15445, other projects, unrelated PM2 or production data.

## C. Controlled private deployment
After A/B pass and explicit authorization, use the existing reviewed start/maintenance procedure; verify source SHA and lockfile integrity; install only reviewed dependencies using npm ci in candidate maintenance checkout; do not install on a running process. Verify reviewed roster, actual login, TOTP, dedicated PM2 home and a single bot instance. Keep private tester allowlist, public commercial writes and LIVE/payouts disabled. Use remote Stripe TEST only after separate approval, TEST keys, signed TEST webhook and test cards. No real charge. Observe health and recovery; rollback requires approved procedure and compatible DB state, not blindly checking out older code.

## D. Acceptance matrix — evidence per case
Record case ID, SHA, tester role (pseudonym), synthetic reference, expected/actual, redacted evidence and PASS/FAIL/BLOCKED. No PASS by inference from CI. Stop on cross-account leakage, unexpected write, monetary mismatch, stock drift or duplicate delivery/journal.
| Case | Route | Required result |
|---|---|---|
| F01 | Food pickup | Discover restaurant, modifiers, coupon, canonical quote, verified TEST payment, preparation, pickup confirmation, receipt, exactly one balanced journal |
| F02 | Food delivery | Address/coverage/distance fee, tip, verified TEST payment, assigned authorized driver, location consent, PIN and terminal state; no duplicate delivery/ledger |
| F03 | Food recovery | Expired checkout, delayed/duplicate webhook, restart, stock exhaustion, cancellation/refund; recover or compensate exactly once |
| M01 | Menu individual | Printed QR, authenticated autonomous confirmation (no waiter code), open visit, customized item, verified TEST payment, serve, receipt, close/release |
| M02 | Menu group | 6–10 authorized test diners (larger capacity separately), shared visit, individual/group review, simultaneous orders, capacity/stock consistency and correct serving |
| M03 | Menu recovery | Expired session, rotated QR, invalid confirmation, stale review, duplicate webhook, refund/stock restoration, blocked close until resolved |
| X01 | Shared identity/stock | Same account alternates Food and table; simultaneous reservations respect stock and account/store boundaries |
| X02 | Security | Revoked/expired sessions, cross-role attempts, MFA, malformed input, unauthorized chat/tenant, exact signed TEST webhook, loopback restrictions |
| X03 | Runtime | Telegram devices, browser, HTTPS tunnel, notification/receipt privacy, approved restart/recovery, observability and rollback rehearsal |
| X04 | Finance | Canonical pricing, commissions, service cap, tip treatment, refund, balanced journals and reconciliation with remote TEST evidence; no payout |
| X05 | QR risk | Document that permanent QR can be shared; owner accepts risk for intended deployment or independent local proof is implemented. No claim of physical presence. |

## E. Exit conditions
All mandatory cases PASS with exact SHA, host/security evidence, reviewed migration baseline and restore, remote TEST reconciliation, approved risk decision and no unreviewed secrets. Document remaining known limitations. Only then request separate GO decision; this runbook cannot enable LIVE or payouts. Any failure blocks production.
