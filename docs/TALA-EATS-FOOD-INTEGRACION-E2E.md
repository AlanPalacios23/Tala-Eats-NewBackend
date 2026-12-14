# TALA EATS Food V1.0 — auditoría funcional y ruta de integración E2E

Fecha: 13-dic-2026 (México). Base auditada: bcc9247ec15459e22abc57d4f411d021bd386b01, PR #34. Alcance inicial: pedidos para recoger y entrega a domicilio, Telegram chat-first, Mini App auxiliar, Stripe tarjeta únicamente. NO-GO comercial; no LIVE ni movimientos externos de fondos. Esta revisión es estática, no ejecuta pruebas nuevas ni inspecciona Kali. No asignar porcentaje de producto completo a partir de archivos o módulos existentes.

## 1. Inventario comprobado (reutilizar, no duplicar)
| Capacidad | Evidencia en árbol | Brecha |
|---|---|---|
| Identidad nativa Telegram | scripts/telegram-bot-runtime.mjs; modules/integration/adapters/telegram-native-identity-runtime.mjs | runtime excluye identidad nativa y cuenta demo simultáneas; Food depende de esta última |
| Conversación y carrito | src/modules/telegram/respond.mjs; catalog-cart.mjs; food-journey.mjs | conversación de domicilio ofrece recogida; demo journey no escribe M1/M6/M8; cotización de chat usa pickup |
| Catálogo y visualización | src/modules/telegram/customer-browser.mjs; miniapp-server.mjs; integración M6 | unificar carrito/catálogo con identidad y revisión autorizada; no usar fixtures como datos comerciales |
| Ubicación M7 | modules/integration/adapters/telegram-delivery-estimate-lab.ts | destinos DEMO, versiones de domicilio y tarifa, revisión firmada; habilitación restringida a simulación |
| Motor de dinero | src/modules/orders/pricing.ts | política diciembre 17/7 cap2500, entrega con costo/pago driver positivos; documentos RC1 históricos 7% sin tope |
| Checkout M1/M6/M8 | modules/integration/adapters/stripe-test-checkout-lab.ts | existen startStripeTestLabPickup, startStripeTestLabDelivery, startCoveredStripeTestLabDelivery, reserveHostedStripeTestLabPickup y reconciliadores; falta completar hosted checkout de Food vía Telegram y evidencia remota |
| Pago Telegram | modules/integration/adapters/telegram-demo-account-runtime.ts; telegram-offline-payment-lab.ts | deliveryReady exige offline; resultados offlineSimulation=true, remotePaymentVerified=false; no confundir con PSP verificado |
| Cocina/pedido | src/modules/orders y README.md | estados y permisos LAB; integrar con órdenes Food verificadas, no simular transición |
| Asignación y GPS | src/modules/logistics; docs/MODULO2-TALA-DISPATCH-ENGINE-LAB2.md | motor de ofertas, presencia, capacidad, GPS privado; cobertura y recuperación de host pendientes |
| Despacho verificado | modules/integration/adapters/verified-dispatch-worker-lab.ts; logistics-runtime-lab.ts | workers por cohorte explícita de IDs; conectarlos con pedidos Food confirmados y host autorizado |
| Repartidor | src/modules/telegram/miniapp-server.mjs; telegram-demo-account-runtime.ts | acciones de presencia, oferta, entrega y ubicación existen bajo operador demo; permisos/identidad y dispositivos reales pendientes |
| PIN, historial y tracking | modules/integration/adapters/telegram-tracking-lab.ts; src/modules/telegram/customer-browser.mjs | PIN y tracking LAB; ruta opcional OSRM, GPS caducable, verificar entrega con pago remoto confirmado |
| Cierre financiero | modules/integration/adapters/completed-delivery-consumers-lab.ts; verified-delivery-worker-lab.ts | M3 HELD, driver claim, M5/M10, auditoría de correspondencia; withdrawable=false, externalTransfersEnabled=false |
| Infraestructura | módulos M1–M11, PM2 y PostgreSQL; runbook Menu | separar perfil Food del candidato de mesa; nueva evidencia CI y host |

La documentación histórica (README, LAB8 y RC LIVE gates) contiene brechas antiguas; el inventario anterior contrasta adaptadores actuales y no interpreta toda brecha histórica como ausencia de código. Código existente no implica cableado o certificación end-to-end.

## 2. Flujo mínimo obligatorio
Cliente autorizado → búsqueda de restaurante elegible → catálogo → carrito personalizado → elegir recoger o domicilio válido/cubierto → cotización canónica con precio, envío, propina si aplica y vigencia → aprobación explícita → Stripe Checkout TEST → webhook firmado + verificación remota → orden pagada → restaurante acepta/prepara/listo → pickup con PIN o despacho → repartidor acepta/recoge/en camino → entrega con PIN → comprobante, notificaciones y registro financiero conciliado. Si falla cualquier paso, mantener estado durable verificable y permitir recuperación sin duplicar cobros, pedidos, reservas o asientos.
No es obligatorio desarrollar funciones comerciales LIVE para cerrar candidato TEST equivalente a Menú Inteligente; sí es obligatorio conservar su bloqueo.

## 3. Prioridades funcionales (F0) en orden de dependencia
Cerrar cada gate con pruebas positivas/negativas, evidencia del SHA y sin romper dine_in. Una función existente se integra o endurece solo si hay una brecha comprobada.

| Gate | Entregable indispensable | Criterio de aceptación |
|---|---|---|
| F0.1 Identidad y sesión Food | compartir identidad nativa y contexto de servicio sin activar modos incompatibles | cliente/merchant/driver autorizados, actor y recurso comprobados; cambio de contexto no mezcla mesa y Food; pruebas acceso cruzado |
| F0.2 Descubrimiento y carrito | restaurante/sucursal elegible, catálogo visual, variantes, personalización y carrito de una sucursal | catálogo vigente, stock/precio autorizado, modificación invalida revisión, no duplicar M6 ni motor conversacional |
| F0.3 Modalidad, ubicación y cotización | pickup o domicilio, M7 con consentimiento, cobertura, distancia, tarifa versionada | destino de prueba autorizado, fuera de zona rechazado, cambio domicilio/costo invalida revisión, privacidad, precio final canónico |
| F0.4 Reserva y checkout | usar M1/M6/M8 y cliente Hosted TEST de Menú; adaptar pickup/delivery sin usar tabla/QR de mesa | stock reservado y snapshot congelado, Checkout TEST por confirmación única, firma y verificación remota; no preparación de orden impaga; replay/caducidad/timeout/fallo compensados |
| F0.5 Restaurante y pickup | cola de pedidos pagados, aceptar/preparar/listo, recoger con PIN | transiciones autorizadas, rechazo impago y fuera de sucursal, PIN incorrecto/agotado/repetido no cierra; comprobante y estado terminal |
| F0.6 Despacho | conectar M2/M7 y worker existente al pedido delivery pagado y elegible | capacidad, presencia fresca, cobertura, una oferta/aceptación válida, expiración/reasignación segura antes de recogida; no doble asignación |
| F0.7 Repartidor y entrega | operador autorizado, GPS consentido, recogida, tránsito, PIN, confirmación | actor asignado y orden correcta, datos privados, GPS caducado no se muestra, entrega idempotente, custodia inequívoca |
| F0.8 Cierre y compensaciones | M3/M5/M10 con hechos M1/M8, recibo, notificaciones esenciales, reembolso y conciliación | suma exacta, 17/7 cap2500, propinas sin comisión, snapshot, asientos HELD comercio/repartidor/plataforma, reversión sin duplicados, discrepancias bloquean cierre; no retiro |
| F0.9 Integración y recuperación | recorrido Telegram cliente/restaurante/repartidor, persistencia, reanudación y visibilidad mínima | CI E2E DB real de LAB con transportes controlados, casos negativos, reinicios, concurrencia, reintentos, regresión menú; release identificada |

Estado inicial: F0.1–F0.8 parcialmente implementados o reutilizables, sin aceptación funcional integral específica; F0.9 pendiente. No contar una fila como PASS hasta demostrar su criterio. F0.1–F0.5 permiten cerrar primero pickup, después F0.6–F0.7 delivery; F0.8 y F0.9 obligatorios para ambos. Ninguna aceptación de pickup autoriza declarar delivery integrado.

## 4. Invariantes y decisiones
- Mantener Node.js/PG/Redis/PM2/Cloudflare actuales; no nueva app, Docker, n8n, WhatsApp ni nueva base por conveniencia. No implementar Ride, Market, Express o Ads como parte de Food.
- Telegram chat-first: consultar, elegir, revisar, pagar y consultar estado desde conversación. Mini App solo cuando aporte selección visual, ubicación o navegación; Checkout hospedado por Stripe. No solicitar tarjeta, PIN de entrega o credenciales a IA fuera de su finalidad autorizada.
- IA recomienda y explica, no asigna, confirma pagos, muta dinero, acepta ofertas ni decide PIN. El dominio propietario valida todas las mutaciones.
- Pricing actual 17% comercio, 7% servicio máximo $25 MXN, 0% sobre propinas, sin cargo fijo adicional. El envío y base del repartidor deben ser explícitos, positivos para delivery y versionados; no asumir que tarifa = ganancia del repartidor fuera del LAB. Aprobar política antes de operación. Preservar snapshots históricos.
- No efectivo, ni flujo de custodia cash, ni retiros comerciales en este alcance. Conservar código previo sin activarlo. En TEST, liquidación interna significa obligaciones HELD conciliadas, no dinero disponible. Stripe Connect LIVE y KYC productivo requieren etapa comercial independiente.
- Mantener identidad, consentimiento, propiedad de datos, alcance por rol/sucursal/pedido, direcciones cifradas, GPS limitado a entrega activa y datos sanitizados. No recolectar datos reales en piloto sintético.
- Webhook firmado + consulta de proveedor TEST verificada y correlación exacta de monto/moneda/pedido/cliente; la simulación no prueba pago remoto. Expiración/reembolso y discrepancia deben resolverse antes de liberar stock/registrar finanzas cuando el pago sea incierto.

## 5. Escenarios de certificación
Positivos: pickup completo, delivery completo, producto personalizado, múltiples líneas, cotización con tope, pedido y propina delivery, comprobante y HELD conciliados. Negativos: ubicación inválida o fuera de zona, precio/cantidad/stock cambian, pedido ajeno, pago inválido/duplicado/tardío, firma incorrecta, cancelación antes/después de pago según política, reembolso, restaurante rechaza, no hay conductor, dos aceptaciones concurrentes, GPS caducado, PIN incorrecto/replay, fallo entre confirmación y reserva/asiento, reinicio de bot/worker, discrepancia contable. No inventar éxito sin prueba observable.

## 6. Criterios para igualar el nivel de Menú Inteligente
- F0.1–F0.9 con evidencia de aceptación de código/CI en un único SHA Food y PR integral en borrador.
- CI de composición M11, ensayos de migración PG16/18, Telegram pilot/catálogo/Chromium/WebKit, RC3 y Pedidos en verde sin regresión de menú, más suite explícita Food pickup/delivery y escenarios negativos. No exigir solo 8/8 si los jobs no prueban el recorrido nuevo.
- Congelar candidato Food e identificar exactamente el artefacto. Preparar inventario, configuración aislada, restauración y plan de reversión.
- Siguiente fase separada: Telegram y Stripe TEST remoto, dispositivos reales de los tres roles, flujo completo, GPS/ubicación de prueba consentidos, recuperación y conciliación en Kali. CI no acredita estas pruebas.
- GO comercial separado: identidad real, cumplimiento, operación y soporte, tarifas/Connect, conciliación y liquidaciones certificadas, revisión de seguridad y autorización explícita.

## 7. Exclusiones de la ruta crítica
Posponer publicidad, promociones avanzadas, fidelidad, suscripciones, despacho predictivo, IA avanzada, múltiples pedidos por repartidor, optimización masiva de rutas, mapas ornamentales, paneles analíticos avanzados, expansión geográfica, cash, otras verticales y rediseños no necesarios. Se mantienen interfaces claras, estados entendibles y controles mínimos indispensables para ejecutar el flujo. No añadir features antes de la aceptación E2E.

## 8. Próxima acción técnica
Abrir rama Food independiente desde la línea base congelada del menú. F0.1 primero: inventariar el conflicto nativeIdentity/demoAccount y construir un puente acotado para Food reutilizando M4/M11 sin relajar restricciones. Probar cambio de contexto y permisos, después cerrar F0.2–F0.5 antes de conectar logística. No fusionar, desplegar ni activar LIVE por esta documentación. Registrar en cada gate paths, test cases, run URLs y resultados; actualizar estado con evidencia, no con estimaciones.

Referencia: [línea base Menú Inteligente](TALA-EATS-MENU-INTELIGENTE-LINEA-BASE-V1.md). [Runbook operativo](TALA-EATS-MENU-INTELIGENTE-GO-OPERATIVO.md). [Migración limpia PR #35](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/35).
