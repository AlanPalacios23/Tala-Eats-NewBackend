# TALA EATS Menú Inteligente 1.0 — estado maestro
Corte: 12-dic-2026, 16:55 CST. Rama feat/core-v2-unified, PR #27. Candidato en desarrollo, NO-GO comercial. Fuente de decisiones e historial: [plan de cohorte](TALA-EATS-V1-FOUNDING-COHORT-RELEASE-PLAN.md). Este documento consolida el estado vigente, no sustituye las evidencias ni declara producción certificada.

## Alcance y reglas
Consumo en restaurante exclusivamente para V1.0; objetivo 10 restaurantes fundadores, cero repartidores iniciales (objetivos, no captación demostrada). Telegram primero, WhatsApp Cloud API oficial después con paridad funcional; conversación como interfaz principal, Mini Apps auxiliares. Reutilizar Core Node.js/PostgreSQL 18/Redis 8/PM2/Kali y Cloudflare; no duplicar dominio, carrito, pagos ni ledger. Pickup/Delivery preservados, fuera de ruta crítica. Política dine-in-2026-12-v1-17pct-7pct-cap2500: 17% restaurante, 7% cliente máximo $25 MXN por compra, envío cero, tarjeta; propinas sin comisión acordada, todavía deshabilitadas hasta certificar beneficiario. Comisión PSP, impuestos, ajustes y reembolsos no son beneficio neto.

## Inventario de implementación
| Área | Código/evidencia | Estado y límite |
|---|---|---|
| Identidad | M4 y enlaces M1/M11; dine-in-existing-identity.ts | CI aislado con cuentas vinculadas y revocación; registro comercial independiente y permisos operativos completos pendientes |
| Restaurante y catálogo | M6, catalog-checkout-lab.ts | Reutilización de sucursal, horarios, mapeo de productos, precios/stock/versiones; afiliación real, edición comercial y personal pendientes |
| Mesas | M11 migración 036, dine-in-tables.ts | Registro, QR opaco rotativo, sesión activa, admisión transaccional, recuperación y proyección autorizada; prueba de 20 concurrentes, límite técnico configurable 1–200 no es capacidad certificada; cierre y unión de mesas pendientes |
| Carrito y cotización | M1 pricing.ts, M11 previewLinkedDineInQuote | Cotización autorizada con centavos, revisión exacta y versión; modificadores, carrito compartido, propinas y UX conversacional pendientes |
| Inventario | M6 reservations.ts | Reserva por sucursal, fingerprint dine_in, concurrencia y liberación; no sobreventa en escenarios CI |
| Pedidos | M1 migración 011, stripe-test-orders.ts, order-machine.ts | Contexto inmutable restaurante/sucursal/mesa/visita, orden Stripe pendiente, idempotencia y reglas de servido; no ejecución de cocina aún |
| Intención | M11 migración 037, stripe-test-checkout-lab.ts | Vínculo inmutable con participante, importe/checksum/revisión expirable; confirmación explícita por host obligatoria |
| Compra local | prepareDineInPendingCheckoutLab | M6/M1/M8/M11, misma clave de compra, recuperación entre commits; ningún PaymentIntent remoto ni pago confirmado |
| Cancelaciones locales | expireUncommittedDineInCheckoutLab, cancelExpiredUnissuedDineInCheckoutLab | Ausencia de pedido verificada, recuperación de referencias perdidas, compensación M1/M6 y M8 local, replay; casos ambiguos retenidos |
| Stripe Checkout | hosted-window-lab.ts, owned-checkout-plan-lab.ts, stripe-checkout-contract.ts | Reserva larga 2400 s, método hosted, ventana inmutable menos 300 s, preflight; CI de última revisión pendiente, emisión bloqueada |
| Finanzas | policy-v3.ts | Verificador independiente de snapshot dine_in; ledger M3, Connect remoto, reembolsos/liquidaciones aún pendientes |
| Avisos | M5 existente | Corrección de sesión previa validada; avisos dine_in chat y entrega durable aún pendientes |
| UX y operación | Telegram existente y rama UX | Preview objetivo, no flujo dine_in integral desplegado; cocina, servicio, atención, historial, cierre y chat-first pendientes |
| WhatsApp | Adaptadores existentes | Segunda etapa; resolver recursos Meta y bloqueo previo 2388339 oficialmente, paridad no certificada |

## Evidencia de CI por revisión (no equivale a pruebas en Kali)
- 58673b1: cuatro suites PASS (base identidad/mesas).
- 67ae194: cuatro suites PASS (cotización, políticas y 20 admisiones).
- cf1c974: cuatro suites PASS (persistencia M1 y reserva M6).
- aa9b96e: cuatro suites PASS (compra local y recuperación M8).
- 26ae957: cuatro suites PASS (expiración sin orden).
- fd75a79: cuatro suites PASS (cancelación local con orden).
- c0b60d0: cuatro suites PASS (referencias M1/M8 perdidas, protección de stock).
- 3b7a460: 3/4, M11 TS2339 de firma corregida en 614a817.
- bf37048: Orders y RC3 PASS; Telegram y M11 en curso al corte. Ventana hosted aún no certificada.
Consultar runs y commits exactos en plan de cohorte; no inferir resultados posteriores.

## Persistencia y operación
Migraciones nuevas 011_dine_in_order_context.sql (M1), 036_dine_in_table_sessions.sql y 037_dine_in_checkout_binding.sql (M11) en código, no aplicadas en Kali. Guardias TEST y aprobaciones aisladas default-deny. M11 lock comprador/clave 7651 coordina preparación/cancelación/ventana; futuras llamadas al PSP deben respetarlo. Una sesión QR no acredita presencia, no concede acceso ajeno. M1 es único dueño de pedidos, M8 de pagos, M6 de stock, M3 de ledger. No crear otro pedido por timeout; los estados parciales se recuperan con misma clave. No inferir pago de una redirección del navegador.

## Puertas restantes, en orden
1. Certificar ventana de pago; reconciliar expiración y pago Stripe TEST mediante webhook firmado y lectura independiente, claim durable, recuperación de respuesta perdida, protección de reservas y reembolso. No emitir antes de completar ambas ramas terminales.
2. Integrar pago verificado con M6/M1, cola cocina, acciones por pedido/versión y sucursal, servido sin PIN, recuperación y cierre seguro de mesa con fence.
3. M3 conciliación por orden, Stripe Connect TEST remoto, devoluciones, ajustes, propinas, estadísticas y M5 avisos durables.
4. Identidades independientes comerciales, onboarding restaurante/personal, menú visual y chat-first completo, pedidos adicionales, grupos y carrito compartido opcional, soporte y privacidad.
5. Candidato integrado con rama UX instalada, revisión de migraciones, respaldo/restauración, carga de varias mesas/sucursales, seguridad, dispositivo real y rollback en Kali. No eliminar guardias LAB ni datos existentes.
6. WhatsApp oficial, pruebas de paridad, autorización explícita de lanzamiento.

## Límites de release
COMMERCIAL_READY=false; LIVE_PAYMENTS=DISABLED; PAYOUTS=DISABLED; DINE_IN_PROVIDER_ISSUANCE=DISABLED; REMOTE_STRIPE_TEST=NOT_CERTIFIED; TELEGRAM_DINE_IN_CERTIFIED=false; CROSS_CHANNEL_PARITY=PENDING. No despliegue autorizado por documentación. No nuevos pedidos en Kali, no publicación comercial. Las compras de fixtures son exclusivamente CI. La implementación candidata reutiliza código permanente; el entorno aislado no es un producto descartable.
