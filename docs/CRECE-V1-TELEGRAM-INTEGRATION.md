# TALA EATS Crece v1.0 — integration plan
Baseline: certified Food + Menú Inteligente PR199 SHA 29ea5d8cbe8538701a1314e4a8008ae77b81c6ee. Separate stacked draft branch; no change to certified source or active Kali. Existing commercial register release/crece-commercial-certification.json is authoritative: 12 existing, 7 assisted, 8 advanced, 27 blocked commercially. No new backend, databases, public gateway or duplicate domain engine. Reuse existing M4/M6/M9/M11 enrollment/assistance/future draft contracts, M1/M3/M8 pricing and financial controls. Preserve 17% merchant, 7% customer capped MXN 25, tip 0% commission; optional Ads 30% affiliate discount is a separate future commercial policy, not an automatic subscription.

## Integration milestones (proposed sequence)
| Phase | Scope | State |
|---|---|---|
| C1 | Canonical catalog, merchant Telegram entry, authenticated owner enrollment/status, admin review and consent | C1.1 implemented; remainder pending |
| C2 | Assisted benefits (1,2,5,6,7,22,23): request, staff review, evidence, owner response and remediation | Existing private LAB contracts, connect to merchant/admin surfaces |
| C3 | Existing digital benefits (3,4,8,9,12,13,14,15,19,20,21,24): reuse catalog, QR, links, operations, metrics and finance; adapt old sharing links to Telegram | Verify native access, no fabricated metrics or wallet availability |
| C4 | Advanced benefits (10,11,16,17,18,25,26,27): reuse coupon/campaign, scheduling, combo, branch, loyalty, corporate and quality contracts | Complete actual domain lifecycle where missing; no claim from previews |
| C5 | Contextual sponsored restaurant advertising integration and optional affiliate pricing | Separate approved campaign policy, no charge, consent and attribution |
| C6 | 27-case acceptance, security, financial reconciliation and Kali private deployment readiness | Pending; commercial NO_GO |

## C1.1 — canonical merchant chat catalog
Existing Telegram respondToPilot entrypoint exposes exact natural queries “Crece”, “Mis beneficios”, “Ver beneficios” and “Beneficio N” (1–27). Uses existing manifest, preserves all IDs and 5 pillars, marks existing/assisted/advanced, identifies sharing-link adaptation pending. Role is informational navigation only, not owner authorization; verified chat and matching merchant onboarding role required, no store IDs, state mutation, application, approval, payment, external request or backend query. No user-facing claims of activation. 9 isolated checks PASS with real manifest/normalizer; one CI regression case exercises all 27 entries via existing suite. CI pending. Next C1.2: native merchant owner identity bridge with existing private Crece gateway, not client-supplied actor IDs; C1.3 enrollment and administrator review. Maintain all 27 commercial locks. No deployment.
