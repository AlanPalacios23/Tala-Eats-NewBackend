# TALA EATS Conversational Intelligence v1.0 — master plan
Baseline: PR169 SHA 953a3a4a439f2789bbcbc50f9732cc398e33b36d, 6/6 SUCCESS verified. Keep certified release unchanged; no production deployment, payment activation or schema changes.

| Priority | Objective | Status |
| --- | --- | --- |
| P1 | Advanced bounded intent understanding, ambiguity handling, Groq integration | P1.1 5/6 CI observed; P1.2 implemented, CI pending |
| P2 | Session context, preferences and privacy controls | Planned |
| P3 | Personalized recommendations, combinations and budget | Planned (P1 includes explicit read-only budget/quantity discovery, not complete recommendation engine) |
| P4 | Premium visual directory and sponsored restaurants | Planned |
| P5 | Natural tone, reduced repetition, typing and guidance | Planned |
| P6 | Conversation and adversarial acceptance suite, real Telegram tests | Planned |

P1 increment: common bounded grammar for Mexican expressions, supported spelling variant, word/digit quantities, budget, alternatives and known modifiers (clarify rather than silently apply). Both native services consume the same discovery grammar. In Food, reuse the existing M6 catalog, visual cards and canonical pickup quote for quantity/budget filtering; explicitly disclose that delivery, tip and other cart items are excluded. In dine-in, reuse existing scoped visit menu and group estimation. No inferred quantity modifies a cart. Use only optional existing synthetic Groq approval; P1 generic food suggestion sends fixed synthetic text and constant navigation role, never raw user text, identifiers, prices or cart. Reject extra fields and nonallowlisted hints, fallback offline; no provider authority to mutate. Existing legacy Groq path unchanged. No public/real-text Groq approval. This is not unrestricted semantic reasoning, arbitrary multi-action or long-term memory. P1 next: stronger controlled read-only intent interpretation, context-aware disambiguation, expanded regression fixtures; do not implement P2–P6 until P1 reviewed. CI and real Telegram acceptance required.

## P1.2 — Compositional understanding and read-only follow-up
Full-match clause grammar accepts alternate order of people/budget/food, more colloquial questions and bounded spelling aliases, with strict rejection of extra commands. Existing visual selection state is used only for read-only price/cheapest queries. Every referenced offer is re-read and checked for identity, version, price and quantity; partial comparisons are not advertised as cheapest. Food estimates use existing canonical pickup pricing, explicitly exclude delivery/tip/other cart items. Table uses existing visit scope and quotation. No cart mutation, payment or new durable context. Generic optional Groq hints use only predefined synthetic generic/light/hearty phrases; no raw client text, IDs or budget sent by P1.2; no nutritional guarantee. Six regression cases added. Remaining P1: complete CI, validate actual provider in authorized synthetic environment and review broader intent/ambiguity coverage; do not claim general-purpose conversational intelligence. P2–P6 untouched.
