# SEC-04 — supply-chain evidence, 16 diciembre 2026
Base: PR155, 4/4 PASS. This increment adds an independent read-only CI gate, not a commercial approval.

- Discover tracked npm manifests, including root and all modules. Fail on unsupported dependency formats rather than silently skipping.
- Resolve in disposable CI directories, no lifecycle scripts, explicit public registry, no local .npmrc. Existing committed locks must remain byte-identical; missing locks fail the gate and generate candidate locks for review.
- Retain production and full npm audit JSON, CycloneDX SBOM and inventory by package; fail on high/critical production advisories, incomplete audits, lock drift, absent lock or SBOM failure.
- The first run may intentionally fail because locks are absent. This is not evidence of a specific CVE. Review artifacts, commit validated locks, update existing CI and Kali install procedures to npm ci, refresh module source pins as required, rerun integration.
- Full dev audit findings and moderate/low production findings need explicit risk review; secret scanning, action/OS dependency inventory and actual host validation remain separate open gates.
- No changes to package ranges, runtime, databases, deployments, LIVE or payouts. No package installation in the live host. No automatic fix or lockfile commit without review.
