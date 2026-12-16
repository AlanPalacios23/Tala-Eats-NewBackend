# RC1 security regression — 16 diciembre 2026
Base PR149 (3/4 workflows PASS, M11 pendiente al abrir). Candidato RC1 intacto.

## Defecto corregido (candidato, no despliegue)
Login operador verificaba M4 credentials before comparing roster identity; authorized tester could submit another email and affect failed-attempt counters or create/revoke a foreign session. Bind normalized email to reviewed M4 account before credential verification, generic denial, preserve rate limit, no role changes. M1 session is issued atomically with 5-minute expiry rather than issuing 24h then shortening. No changes to M4 or M1 pinned source. M4 session lifetime remains as existing auth contract; revocation on logout/expiry must be tested on actual host.

## Regressions
- PostgreSQL: valid/wrong foreign credentials cannot alter foreign counters, timestamps or session count. Verify exact proof binding, role isolation, short M1 session issuance and deletion.
- Loopback HTTP: malformed, tampered, stale, future, foreign signed Telegram proof; role escalation; forged authority/payment fields; disallowed actions; cross-origin/host, method, content type, oversized body; revoke after ingress before dispatch. No mock mutation port called for rejected input.
- Public table boundary: 20 target variants x 7 methods plus 15 disallowed method combinations (155 denials), exact allowlisted positives. This is a pure route classifier test, not a live tunnel scan.

CI pending. No live payment, deployment, third-party probing or claims of comprehensive pentest. Pending real TLS/tunnel, MFA, webhook signature, rate limits under load, session expiration/revocation, shared stock end-to-end and physical acceptance.
