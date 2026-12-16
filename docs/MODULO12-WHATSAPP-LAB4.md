# M12 LAB4 — Food catalog and draft cart

Existing M6 discovery and offer snapshots are reused. Internal adapter is restricted to loopback PostgreSQL test databases, restaurant category, Tala and pickup-enabled branches. Search is a bounded literal substring query for product, category or store, followed by the existing authoritative M6 availability check. No claim of exhaustive results; no image, personal information, commercial publishing or Meta catalog sync yet.

The bot accepts restaurantes, buscar <product>, agregar <8-char code> <quantity>, quitar <code>, carrito and vaciar carrito. Search codes are scoped by sender hash and expire after 5 minutes. Cart expires after 30 minutes; one store/branch, at most 20 lines and 10 units per variant. Every add and preview revalidates version, price and stock. Drafts are not reservations, orders or payments. Pickup estimate uses existing M1 pricing V4; no delivery fee guessed. No explicit modifier schema yet.

Test only: --test-m12 prepares M4, M6 and WhatsApp disposable PG18 databases. Full RC5 QA includes same suite. M6 fix and V4 recertification remain pending. No Meta credentials, no network calls, no deployment or commercial authorization. Current PM2 process remains unchanged.

Next: actual Meta catalog publication with approved product imagery and official API, structured customization and Flows; no live commerce until gates pass.
