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

## Actualización: reconciliación de vencimiento Stripe Checkout
- c71fe22: extensión del puerto M1 existente de compensación hosted con referencia explícita a sesión de mesa y gate propio, preservando contratos Pickup.
- aea1cf0: reconcileHostedExpiredLab admite dine_in explícito; reusa verificación de firma, consulta independiente a proveedor, lock 7651, evidencia terminal M8, cancelación M1 y liberación M6. Comprueba ámbito/importe/snapshot/líneas, método reservado y ausencia de hechos de pago o reembolsos. Solo expired + unpaid + sin PaymentIntent; situaciones ambiguas retienen inventario. Estado expired y evento se escriben en una transacción M11. Aprobación TALA_DINE_IN_HOSTED_RECONCILIATION_APPROVAL=I_APPROVE_ISOLATED_DINE_IN_HOSTED_RECONCILIATION_ONLY adicional a guardias existentes. No se habilita emisión de sesiones.
- ef08d29: extiende fixture CI de sesión/stock con claim y sesión sintéticos, transporte simulado sin red Stripe; firma inválida, remoto abierto, PaymentIntent ambiguo, bloqueo de cancelación local tras claim y replay de expiración con restitución única. Pruebas añadidas, no equivalen a prueba remota.
- Estado consultado de ventana bf37048: Core v2 RC3 - Preproduction Gate (NO-GO by design) 49036974912: success; TALA EATS CORE v2 - Pedidos 49036974970: success; Telegram Food pilot 49036974994: success; M11 Integracion — assembled ten-module staging LAB 49036975033: failure.
- Estado consultado de reconciliación ef08d29: M11 Integracion — assembled ten-module staging LAB 49037390997: queued; Telegram Food pilot 49037390963: queued; TALA EATS CORE v2 - Pedidos 49037390906: queued; Core v2 RC3 - Preproduction Gate (NO-GO by design) 49037390938: success.
- Siguiente: cerrar certificación CI y rama de pago exitoso (evidencia Stripe auténtica y lectura independiente, FundsConfirmed M8, confirmación M6 y commit M1), después habilitar únicamente ejecutor TEST bajo lock compartido y probar recuperación de respuesta. No emisión real ni despliegue. COMMERCIAL_READY=false.

### Corrección de certificación (posterior al corte)
M11 49036975033 falló por M8_HOSTED_RECONCILIATION_DISABLED (trigger freeze_hosted_payment, SQLSTATE 23514); no fue un fallo de persistencia de ventana. La reserva de método hosted exige evidencia terminal incluso sin emisión. 151e29d preserva esa protección y devuelve DINE_IN_HOSTED_TERMINAL_EVIDENCE_REQUIRED antes de intentar cancelar. 289a96e reutiliza la misma orden del fixture para la reconciliación firmada de expiración; no crea otra compra. No se relaja el trigger ni se fabrica evidencia remota en operación. **Pendiente explícito:** diseñar evidencia local duradera de no emisión bajo lock común, con migración M8 revisada y pruebas de exclusión de claim; hasta entonces, una reserva hosted sin claim se retiene para reconciliación y no se cancela automáticamente. Nueva CI: Telegram Food pilot 49037569690: queued; Core v2 RC3 - Preproduction Gate (NO-GO by design) 49037569588: queued; M11 Integracion — assembled ten-module staging LAB 49037569541: queued; TALA EATS CORE v2 - Pedidos 49037569608: queued. No despliegue. El estado de reconciliación y ventana sigue PENDING hasta CI aprobada.

## Actualización 12-dic-2026, 17:02 CST — cierre de no emisión hosted
- 289a96e: CI **4/4 PASS**, Orders 49037569608, RC3 49037569588, Telegram 49037569690 y M11 49037569541. Certifica ventana fija, protección M8 y reconciliación de sesión vencida con evento firmado y transporte simulado, no Stripe remoto.
- ca7aee0: migración M11 038_dine_in_hosted_nonissuance.sql agrega decisión inmutable vinculada a intención/orden/pago y revisión vencida. Trigger de claim y trigger de no emisión serializan por fila de intención y se excluyen mutuamente, además del lock 7651 del coordinador. No borrar ventanas ni crear sesiones falsas.
- 919f9c4 / a4d8da4: M8 006_hosted_nonissuance.sql agrega evidencia local separada, inmutable, verifica método hosted, pago pendiente sin referencia, sin hechos/PI/refund/evidencia remota; mantiene freeze_hosted_payment y añade únicamente transición pending→canceled con evidencia local y mismos datos financieros. Evidencia remota incompatible con evidencia local. No modifica 005 histórica.
- 1d13cea: actualiza comprobación de migraciones; siguen diez DB TEST. 0c30441: reusa saga de cancelación M11/M8/M1/M6, bajo aprobación TALA_DINE_IN_NONISSUANCE_APPROVAL=I_APPROVE_ISOLATED_DINE_IN_NONISSUANCE_ONLY, persiste fence M11 antes de M8, conserva evidencia y reintento idempotente tras fallo. 6995c2b bloquea preflight después de decisión local. Ningún ejecutor dine_in remoto habilitado.
- 989640c / e0bbef8: fixture CI de exclusión de ambos caminos, revisión vigente rechazada, fallo inyectado entre fence M11 y escritura M8, bloqueo de claim aun antes de compensar, reintento concurrente, restitución única M1/M6, evidencia local sin evento Stripe falso. Son casos añadidos en DB desechables, no compras de Kali. Última CI: M11 Integracion — assembled ten-module staging LAB 49038089141: queued; Core v2 RC3 - Preproduction Gate (NO-GO by design) 49038089082: queued; Telegram Food pilot 49038089084: queued; TALA EATS CORE v2 - Pedidos 49038089105: queued.
- Pendientes: certificación de nuevas migraciones y recuperación no emisión, reconciliación de pago exitoso y emisión remota TEST, M1/M6 confirmación con FundsConfirmed M8, cocina y servido, cierre de mesa, M3/Connect, M5, identidad comercial y Telegram. No autorizar emisión hasta completar rama de pago, no desplegar migraciones ni activar flags. DINE_IN_HOSTED_EXPIRY_MOCK_CI=PASS; DINE_IN_NONISSUANCE_IMPLEMENTED=true; DINE_IN_NONISSUANCE_CI=PENDING; DINE_IN_PROVIDER_ISSUANCE=DISABLED; COMMERCIAL_READY=false.

## Actualización 12-dic-2026, 17:10 CST — conciliación de pago exitoso
- e0bbef8: 3/4 PASS; M11 49038089141 falló porque el workflow aplicaba M8 004/005 explícitamente y omitía 006_hosted_nonissuance.sql. 0c61fea añade la migración nueva a la secuencia existente sin cambiar histórico ni saltar controles. Pendiente nueva certificación de no emisión.
- f84d6b2: commitVerifiedLabStripePayment reutiliza transición y outbox M1, exige gate de reconciliación hosted y contexto inmutable completo de mesa en dine_in, rechaza contexto en modos anteriores.
- cc099c3: reconcileStripeTestLabDineIn reutiliza el coordinador M11, DB TEST locales, lock 7651, prueba M8 FundsConfirmed, evidencia hosted terminal paid y PI vinculado; comprueba intención, contexto, importe, líneas/hold y ausencia de decisión de no emisión/reembolso. Confirma M6 antes de M1 received, sin crear otro pedido; reintento a partir de M8 durable. No implica cola de cocina ni finanzas M3 implementadas.
- 1d21dbb: reconcileHostedPaidLab reutiliza firma de dos eventos (Checkout y PI), lectura independiente de Stripe, evidencia terminal y webhook M8 con nuevo modo explícito; revalida contexto, stock, método y snapshot. No se activa ejecutor ni usa API remota. 
- 2106eb4 / 73cafec: prueba de transporte simulado y sesión fixture, firma inválida, proveedor aún no pagado, interrupción M6 tras commit de FundsConfirmed, M1 permanece awaiting_payment hasta recuperar, un hecho de pago, un outbox y hold confirmado. Se corrige nombre de helper para no colisionar con firma Telegram. Última CI M11 Integracion — assembled ten-module staging LAB 49038906533: queued; Telegram Food pilot 49038906525: queued; Core v2 RC3 - Preproduction Gate (NO-GO by design) 49038906612: queued; TALA EATS CORE v2 - Pedidos 49038906523: in_progress. No afirmar PASS sin resultado.
- Próxima puerta: verificar CI de no emisión y pago exitoso, implementar ejecutor hosted TEST bajo lock común y claim durable (recuperar respuesta perdida), certificar proveedor remoto real, luego cocina, servido, cierre de mesa, M3/Connect/reembolsos, M5, identidad comercial y chat-first. Sin despliegue, compras en Kali ni cobros reales. DINE_IN_PAID_RECONCILIATION_IMPLEMENTED=true; DINE_IN_PAID_RECONCILIATION_CI=PENDING; DINE_IN_PROVIDER_ISSUANCE=DISABLED; COMMERCIAL_READY=false.
