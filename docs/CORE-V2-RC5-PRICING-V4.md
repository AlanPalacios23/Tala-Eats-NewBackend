# RC5 pricing v4 — isolated LAB candidate

New quotes use pilot-2026-12-v4-17pct-7pct-cap2500: restaurant commission 1700 bps, customer service 700 bps capped at 2500 MXN centavos after integer rounding, no extra fixed service fee, zero tip commission. Delivery and driver-base allocation formulas are unchanged in this change.

M11 independently recomputes v4 before held-finance and Stripe TEST reconciliation. Historical v3 snapshots are immutable, can be checked with the retained explicit v3 validator, and cannot authorize new v4 money operations. No automatic migration or historical repricing; outstanding legacy orders require a separately approved compatibility review. No production DB is touched.

QA: full RC5 --test on exact new SHA. Boundary, forged version, uncapped overcharge and balanced M3 ledger regressions included. All G1–G9 remain non-passing; commercial activation and real payments prohibited. Current PM2 LAB process remains on its previously validated revision until the new revision passes QA.
