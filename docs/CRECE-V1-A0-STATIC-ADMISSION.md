# Crece v1.0 — A0 static admission preflight

Baseline PR231 exact head 37b4ca77d517d304ef8a18dcf0a5a9300e67a894: all six CI workflows SUCCESS (M11 50187648826). The cumulative PR200–231 workflow count is 192/192. Commercial acceptance remains 0/27.

The new `scripts/crece-commercial-a0-preflight.mjs` is an opt-in, read-only local check. It never starts or stops services, connects to a database/provider, sources shell code, deploys, migrates or emits credentials. Run only from the reviewed candidate checkout on Kali, with the exact independently reviewed candidate SHA and the private generated config file:

```bash
node scripts/crece-commercial-a0-preflight.mjs --candidate <REVIEWED_40_HEX_SHA> --config "$HOME/.config/tala-telegram/pilot.env"
```

It checks candidate ancestry from the PR230 baseline, clean source, absence of root .env, Kali/Node 24, owner-only config permissions (0700 directory/0600 file), unique single-line assignments, explicit TEST/no-LIVE/no-payout/no-public flags, isolated Crece/merchant approvals, HTTPS Mini App URL shape, tester ID shape, distinct M9 key shapes, Stripe TEST key prefix, and ten exact loopback TEST database URL shapes. It evaluates the current shell environment overriding file values, consistent with Node --env-file precedence; run in the same reviewed environment intended for the pilot. A missing field is BLOCKED; do not create an invented credential or modify production to satisfy it. JSON reports only fixed check names and candidate SHA, no config values. Exit 0 means static checks passed only; exit 2 means at least one static check blocked or invocation invalid. No result can authorize A0 or commercial activation.

Still required on the actual server: independently verify the running process environment and actual PostgreSQL identity/isolation; restore backup on disposable target; review roster/consent/MFA; verify Telegram origin and private device sessions; verify actual Stripe TEST provider and signed webhook; review the approved agreement and operator/release approval. Do not infer those from URL or key shape. Capture redacted evidence in the existing commercial acceptance matrix. This preflight has not been run on Kali; no SSH/terminal access was available from the current interaction. Synthetic tests cover denied inputs, permissions, output redaction, and non-admission; CI pending. No release authorization is granted.
