# RC2 pilot registration incident — 2026-12-18

P0: the polling bot was online but rejected a tester's own genuine Telegram contact because the adapter required a fictional NANP 555-01xx number. An unscoped generic conversation also advertised the table menu instead of offering Food entry. No tester phone or screenshot belongs in GitHub.

## Scope
- Existing RC2 test databases and PM2 topology are reused; no schema migration.
- Synthetic contact remains default. To enable genuine own-contact HMAC evidence, the owner must explicitly approve and include `TALA_TELEGRAM_PRIVATE_REAL_CONTACT_APPROVAL=I_APPROVE_PRIVATE_TESTER_OWN_CONTACT_HMAC_ONLY` in the reviewed private pilot configuration. This is not public enrollment or commercial identity verification.
- The registration prompt states the limited privacy exception. A new pending registration request binds the exact notice to the current consent digest. No raw number is written by the registration adapter; only HMAC and existing receipt metadata. Third-party contact, stale or forwarded updates, typed numbers, conflicts and revocation remain denied. No SMS or email validation is claimed.
- Typed phone-like text is handled before Food/table/AI routing; generic customer fallback offers Food entry and table menu when there is no known table context.
- Live payments, payouts and public HTTP remain off. Do not add the approval to a general production environment.

## Acceptance and deployment
- Local pure contact test + syntax checks; workflow and PostgreSQL integration acceptance required before deployment.
- Review the exact new Git SHA and private config with the existing start-evidence procedure. Do not reuse the old SHA/config-bound evidence or bypass the runtime gate.
- On Kali use `~/tala-telegram-pilot`, PostgreSQL loopback port 15465, PM2 home `~/.pm2-tala-telegram`. Restart the existing bot after reviewed activation; do not rebuild the databases. Admin process need not be recreated.
- Tester: open private chat, register, read prompt, share own contact, verify account active and repeat registration without duplicate identity; select pickup/delivery and see actual test catalog; verify unrelated contact and typed number are rejected. Confirm public/real payment paths remain disabled.
- Do not mark server acceptance PASS until these are observed.
