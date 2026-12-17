# P6.5 — Final release audit and controlled private acceptance

## Decision: NO-GO commercial
This candidate completes the planned conversational development and acceptance tooling, not the real-service certification. P1–P5 historical LAB 150/150; P6.1–P6.2 12/12; PR197 5/6 and PR198 5/6 at review. P6.5 requires its own six successful workflows at the exact head SHA. Do not count parent-branch workflows as candidate-specific CI. RC3 success verifies the intended NO-GO policy, not launch authorization.

The private matrix in P6-PRIVATE-ACCEPTANCE.md remains 0/15 verified in this review. No Kali shell, device, real provider or Stripe TEST evidence was collected here. No deployment, merge, migration, real charge or payout is authorized.

## Final gates
1. Freeze the reviewed exact full candidate SHA. Confirm all six distinct named workflows succeeded at that SHA using GitHub records and check named tests and DB acceptance in logs; no skipped mandatory tests. Do not substitute the commit from a previous PR.
2. Complete the 15 private cases in P6-PRIVATE-ACCEPTANCE.md using separately approved private runtime and synthetic fixtures; follow existing RC1 preflight, backup/restore, maintenance and rollback procedure. Preserve the actual private artifacts off-repository. Stop on any mismatch, duplicate, leak or unapproved write.
3. Prepare a local CI evidence JSON with source (the full candidate SHA) and runs (six objects, each with name, positive numeric id, headSha, status and conclusion, matching GitHub). Prepare the separate private evidence JSON using P6.4's exact structure. Do not include secrets or raw logs.
4. From the reviewed checkout, offline structural classification (no network or writes):

    node --input-type=module -e 'import fs from "node:fs"; import {auditReleaseEvidence} from "./src/modules/telegram/release-evidence-audit.mjs"; const [sha,ci,remote]=process.argv.slice(1); console.log(JSON.stringify(auditReleaseEvidence(sha,JSON.parse(fs.readFileSync(ci,"utf8")),remote?JSON.parse(fs.readFileSync(remote,"utf8")):null),null,2));' EXACT_REVIEWED_SHA /private/ci.json /private/remote.json

Replace placeholders with the reviewed SHA and local private evidence paths. The classifier is not an authenticator. Even with reviewReady=true, ciVerified=false, remoteVerified=false and commercialReady=false; it always returns NO_GO and cannot grant permissions. Missing or invalid metadata, mixed commit IDs, failed/pending workflows and incomplete private evidence remain blockers.
5. Independent review of GitHub results and original private artifacts, explicit QR residual-risk decision, and operator release authorization are required. Use only the reviewed existing deployment procedure after separate approval. Never enable LIVE or payouts on the basis of this document.

## Remaining operational limitations
Private tester allowlist and test-only runtime; no proof of physical presence from QR alone; Mini App is read-only navigation, chat retains selection/payment authority; Groq uses bounded synthetic hints, not unrestricted raw customer text; actual device and host latency unverified. These are launch constraints, not CI failures. No n8n or new application introduced.
