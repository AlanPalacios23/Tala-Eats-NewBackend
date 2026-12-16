# M12 LAB6 — native cart import and catalog reconciliation

Meta order webhooks carry catalog_id and product_items. Quantity and price can arrive as strings or numbers. The webhook price in currency units is normalized to centavos and compared to both the simulated catalog and current M6 price; no inbound value determines the bill. Native cart import is atomic, limited to 20 lines/10 units each, only configured catalog and same store/branch, with current stock and authoritative V4 quote. Active carts are never replaced implicitly. All data remains encrypted in inbox and scoped by pseudonymous sender. No reservation, order, payment or authorization granted.

Reconciliation takes a bounded page of host-approved candidate references and independently revisits existing SKU mappings, so withdrawals are seen even when no longer returned by discovery. Existing uncertainty remains quarantined. No scheduler, remote read-back, actual catalog publication or association, or API credentials yet. Existing simulated state must not be confused with publication.

Reference: https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api ; https://developers.facebook.com/docs/whatsapp/guides/commerce-guides/share-products-with-customers . Run --test-m12 on Kali when available. M6/V4 certification and commercial release remain pending.
