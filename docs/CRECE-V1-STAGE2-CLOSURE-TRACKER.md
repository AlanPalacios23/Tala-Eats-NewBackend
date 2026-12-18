# Crece v1.0 — Stage 2 closure tracker

As-of review: PR200–235 216/216 SUCCESS on respective reviewed heads; PR236 5/6 SUCCESS, M11 50198186849 in progress. 221/222 historical workflow controls, not commercial acceptance. Baseline PR232 198/198. New reporting runtime increment pending CI. Original commercial manifest remains authoritative, 0/27 commercial PASS. No production or LIVE.

| Priority | Implementation state | Remaining closure gate |
|---|---|---|
| E2.01 Profile | Private owner edit and customer-style preview LAB certified | Durable publication/revocation, authorized customer resolution |
| E2.02 QR | Not verified for commercial profiles | Generate scoped revocable catalog QR; scan actual devices; no table QR reuse |
| E2.03 Sharing | Pending verified destination | User-initiated sharing/copy, expiry/revocation; no WhatsApp order channel |
| E2.04 Reports | PR233–235 backend and panel PASS; runtime, M10 pool opt-in and reportAvailable implemented | CI and actual host acceptance; upstream completeness |
| E2.05 CSV | Verified backend/panel PASS; local export PR236 5/6; runtime implemented | CI, host acceptance, actual mobile save/open and fallback |
| E2.06 Wallet | M3 read-only atomic snapshot, owner/branch gateway and panel PASS LAB; isolated Telegram owner dispatch and host pool attachment implemented, new CI pending | Exact-head CI, actual Kali/device acceptance, full M3/M8 Stripe TEST reconciliation; no withdrawable funds |
| E2.07 Scheduled | Existing preview | Durable capacity/stock hold, payment, expiry, cancellation and execution |
| E2.08 Combos | Existing preview | Atomic variant reservation, subsidy, checkout and refund |
| E2.09 Coupons | Partial LAB | Provider TEST checkout, subsidized net, reversal and reconciliation |
| E2.10 Campaigns | Partial LAB | Approval/budget, checkout and reversal |
| E2.11 Loyalty | Synthetic ledger | Paid/delivered event, funded redemption, refund reversal |
| E2.12 Corporate | Quote workflow LAB | Reservation, checkout, fulfillment, invoice as applicable, reconciliation |
| E2.13 Quality | Preview from M10 | Timing/completeness, approved badge and revocation |
| E2.14 Advice | Pending | Reproducible recommendations from verified metrics without claims of guaranteed results |

## Rules
Close technical implementation only with verified code, exact head, real integration test and completed CI. Do not mark operational or commercial PASS based on LAB. No merge, deployment, real charge, payout or publication. A0 requires actual Kali, backups, device/role tests and approved agreement. Existing Food/Menu must remain unchanged and be accepted jointly on private TEST infrastructure.

### Wallet increment
Gateway reads only existing M3 accounting primitives after M4 merchant session, M6 owner and M9 grant, verifies immutable branch link and repeats authorization before returning. No account identifiers or order IDs returned. The most recent 25 movements are not a complete statement. Balance is sampled twice; a matching balance does not establish one atomic snapshot. Actual Stripe settlement, payout availability and completeness are explicitly unverified. Regression extends the existing delivered CASH LAB fixture with pending 6640 minor, then remittance zero, foreign role/branch and LIVE denial; no new real cash route. New CI pending. PR237 corrected head 673e044 had 5/6 success and M11 still running at last verified review; no claim of 228/228 until exact head completes.

### Certification follow-up
PR237 corrected head 673e0443776d1a1fbb5373f91f6fcf760533dd76: 6/6 SUCCESS including M11 50201785851 and SEC-04 50201785888. PR200–237 historical total 228/228. PR238 original head e1ea7c9b28bc5033d57d58d6464edfc995ad95f4: 5/6 SUCCESS; M11 50203216353 failed at TypeScript compilation (native ESM declaration, implicit entry types, missing exhaustive client action). Corrected typed native M3 response boundary, strict statement metadata, private HTTP route/client and DB-backed HTTP regression. New head requires fresh CI. Wallet still has no Telegram UI, atomic snapshot, Stripe reconciliation or actual device acceptance. No commercial PASS or deployment.

### Wallet panel and commercial-profile preflight
PR238 corrected head 39e135473a096995fe26a3a6a970ead87351e211: 5/6 SUCCESS at review, M11 50204670465 running. Cumulative PR200–238 233/234 historical checks. This increment adds the owner-only bridge method and a browser wallet panel guarded by walletAvailable, with exact centavo display, internal-only status, 25-movement limit and stale-result clearing. Runtime dispatch modification was blocked; no wallet action is exposed and the capability must remain absent until the complete reviewed transport is connected. No withdrawals, real funds, atomic balance snapshot or Stripe settlement claim. Profile preview now revalidates owner/session/profile version after catalog read and reports basic-content blockers: store readiness, description, active catalog and truncation. This is a preflight only, not durable publication or revocation. Synthetic browser tests cover both changes. New CI pending; no publication, deployment or LIVE.

### PR239 remediation
PR238 corrected head 39e135473a096995fe26a3a6a970ead87351e211: 6/6 SUCCESS (M11 50204670465); historical PR200–238 234/234 PASS. PR239 original head c3bb46204f17b32ef047db061fc3542af47dd80a: three failures in orders, M11 and Telegram due to the same browser syntax defect at line 424 caused by replacement-string interpolation that duplicated existing source. Reconstructed the browser file from certified PR238, reapplied only wallet and profile-preflight additions with literal callback replacements, verified exactly one reportEditor and branches definition. Fixed browser commit bd530d6debeef1a9d01b10148cfb636c4d1fac19; final head requires fresh CI. No scanner relaxation. Wallet runtime remains unconnected; profile preflight is not publication. No deployment or real money.

### Wallet runtime preflight and UI recovery
PR239 corrected head 0787dd1e542ea1ef883eb0764f1a722354389bd5: five workflows SUCCESS, M11 50206969855 pending at review; historical 239/240. New isolated host configuration preflight validates explicit wallet and existing owner approvals plus TEST, isolated runtime, no public HTTP, no LIVE and no payouts. It never enables the wallet or opens a connection. Tests cover missing/unsafe flags. Wallet browser error recovery removes stale financial values and allows return to branches. Existing operator dispatch remains blocked/unmodified; actual transport, host M3 pool injection, capability advertisement and reconciliation remain pending. This increment is not runtime activation or end-to-end acceptance. No deployment or LIVE. New CI pending.

### Wallet atomic accounting snapshot
Historical review: PR239 corrected head 0787dd1e542ea1ef883eb0764f1a722354389bd5 5/6, M11 50206969855 running; PR240 head 5422193cffdb79d4e60ec74e79d0b9a54662219d 4/6, M11 50208039449 and Telegram 50208039376 running; cumulative 243/246. New M3 readMerchantWalletSnapshot reuses the existing balance and statement projections in one PostgreSQL REPEATABLE READ READ ONLY transaction. Existing independent M3 methods retain behavior; updated exact M3 source lock. Gateway and UI require the single snapshot flag; existing DB and browser fixtures updated. No external Stripe reconciliation, payout or complete statement claim. Runtime dispatch and capability still blocked/unconnected; no host activation. CI pending, no deployment or LIVE.

### Wallet isolated Telegram transport
PR239 0787dd1e542ea1ef883eb0764f1a722354389bd5, PR240 5422193cffdb79d4e60ec74e79d0b9a54662219d and PR241 40ee0cd440b322597216de9386a1302c88a63197: all 6/6 SUCCESS on GitHub; M11 respectively 50206969855, 50208039449 and 50208471440. Historical PR200–241: 252/252 workflow checks (not operational acceptance). New increment wires the existing TEST M3 pool through the reviewed native host only after explicit wallet preflight; existing credential-mode owner bridge and loopback Mini App route accept exactly branchId, recheck runtime capability before and after dispatch, and never advertise a wallet on config alone. Tests extend the actual loopback HTTP contract with synthetic host capability denial/revocation, forged authority and role denial; M11 extends the real DB-backed owner bridge fixture. No new payments endpoint or financial writes. The 25 entries are recent only; actual host/device acceptance and Stripe TEST reconciliation remain pending. No host activation, payout, commercial PASS, merge or deployment. New CI pending.
