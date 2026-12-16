# TALA EATS Food — Acta F01: finanzas y conciliación LAB
Fecha: 12 de diciembre de 2026, 11:32 CST. Alcance de aceptación: tres pedidos sintéticos existentes del piloto privado Telegram, no operación comercial.
Estado: FASE_01_CLOSED_PASS (LAB_SCOPED). Esta acta prevalece sobre estados provisionales F01 anteriores. No constituye autorización de producción.

## Entorno y referencias
- Kali, PostgreSQL 18 loopback 15465, rol tala_telegram_lab, bases separadas; bot y administrador PM2. SHA instalado 1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da; rama UX separada, no merge ni checkout.
- Contabilización controlada de entrega: 7d43d03be000fc0c013a2279634d9b250b8fb976, cuatro workflows PASS: 49002150594, 49002150468, 49002150482, 49002150471.
- Recuperación parcial CI: 3dcdb993722a4c5e7976934427635dfebe8a787d, cuatro workflows PASS: 49003402512, 49003402552, 49003402798, 49003402523.
- Certificador worker: e47d301d8ae7359c44af58de89e2ecc19d9be142, cuatro workflows PASS: 49003702815, 49003702773, 49003702858, 49003702940.
- Auditor acumulado: b5330fabb3b0a750d0b59251a147876aa61c19da, cuatro workflows PASS: 49004202197, 49004202256, 49004202191, 49004202241.
- Evidencia física: terminal del operador 12-dic-2026 11:32 CST; referencia al acta histórica KALI-TELEGRAM-PILOT-ACCEPTANCE-2026-12-11.md. No se retienen credenciales ni datos personales.

## Resultados
| Criterio | Evidencia | Estado |
|---|---|---|
| Recogidas M1/M3/M6/M8/M11 | E07C18F1 y 28E7EFDB; audit final | PASS_KALI |
| Entrega con PIN y pago offline | 8506BFE9; acta histórica y audit | PASS_KALI |
| Asiento y claim únicos | Apply controlado, posterior read-only, replay | PASS_KALI |
| Comisiones y tarifas V4 | 17%, 7% tope 2500 centavos, propinas sin comisión según política | PASS_KALI alcance tres pedidos; política adicional CI |
| Recuperación parcial | RC25L fallo entre journal y claim, recuperación del mismo journal | PASS_CI_LAB |
| Worker reinicio independiente | Dos procesos consecutivos, dos ciclos completed cada uno, dispatch not_ready, inicial delivered/1 journal | PASS_KALI |
| Consumidores M5/M10 | analytics/notifications delivered internamente | PASS_KALI |
| Auditoría de los tres pedidos | Cinco conexiones read-only; tres PASS, auditoría M3 sin anomalías | PASS_KALI |
| Salud final | MINIAPP_HTTP=PASS, ADMIN_HTTP=PASS | PASS_KALI muestra puntual |

## Conciliación (centavos MXN)
| Pedido | Total | Merchant | Driver | Platform |
|---|---:|---:|---:|---:|
| e07c18f1 | 27285 | 21165 | 0 | 6120 |
| 28e7efdb | 42100 | 32868 | 0 | 9232 |
| 8506bfe9 | 23160 | 14940 | 3200 | 5020 |
| Total | 92545 | 68973 | 3200 | 20372 |

DIFFERENCE_MINOR=0; SCOPED_AVAILABLE_MINOR=0. Los importes son fondos sintéticos retenidos, no ingresos netos, saldo global ni conciliación bancaria. M3 conserva un asiento por pedido y un claim para la única entrega. No reabrir ni repetir compras, PIN o posting.

## Evidencia terminal final (redactada)
```text
VERSION_CHECK=PASS
EIGHT_LAB_DATABASES=PASS
SYNTHETIC_COHORT=PASS
INITIAL_STATUS=delivered
INITIAL_JOURNALS=1
DISPATCH=not_ready DELIVERY=completed
DISPATCH=not_ready DELIVERY=completed
JOURNALS=1
DRIVER_CLAIMS=1
M5_M10_CONSUMERS=PASS
WORKER_REPLAY=PASS
FINANCE_RECONCILIATION=PASS
WORKER_RESTART_REPLAY=PASS
# Segunda ejecución independiente: mismos resultados.
FIVE_READONLY_DATABASES=PASS
ORDER_E07C18F1=PASS
ORDER_28E7EFDB=PASS
ORDER_8506BFE9=PASS
TOTAL_MINOR=92545
MERCHANT_MINOR=68973
DRIVER_MINOR=3200
PLATFORM_MINOR=20372
DIFFERENCE_MINOR=0
SCOPED_AVAILABLE_MINOR=0
THREE_ORDER_RECONCILIATION=PASS
DATABASE_WRITES=0
MINIAPP_HTTP=PASS
ADMIN_HTTP=PASS
```
DATABASE_WRITES=0 corresponde al auditor final, no a una promesa de cero escrituras de todos los ticks del coordinador.

## Exclusiones y traslado
Por decisión del operador de no repetir compras, el primer posting automático de una nueva entrega no fue ejecutado en Kali; la recuperación desde journal parcial se probó en CI, y el replay/reinicio de una entrega ya contabilizada en Kali. Worker permanente no desplegado. Llevar el arranque persistente del runtime, nueva entrega automática si se requiere, despacho, presencia, GPS y recuperación operativa a F02; Stripe TEST remoto/Connect, comisiones PSP y conciliación externa a F03; reversos y reembolsos a F04; estabilidad Telegram y supervisión de red a F09. No se acredita nueva entrega física, envío externo de notificaciones, disponibilidad para retiros ni comercialización. La interrupción ECONNRESET se recuperó manualmente; origen y estabilidad prolongada no certificados. No se desplegó código de producción ni se cambió la rama instalada.

```text
FASE_01_CLOSED_PASS
CERTIFICATION_SCOPE=PRIVATE_LAB_THREE_EXISTING_ORDERS
FINANCE_CERTIFICATION=PASS
THREE_ORDER_RECONCILIATION=PASS
PARTIAL_FAILURE_RECOVERY=PASS_CI_LAB
WORKER_RESTART_REPLAY=PASS_KALI
NEW_DELIVERY_AUTOMATIC_POSTING_KALI=NOT_RUN
PERMANENT_WORKER=NOT_DEPLOYED
REMOTE_STRIPE_TEST=NOT_CERTIFIED
PAYOUTS=DISABLED
COMMERCIAL_READY=false
DOCUMENTATION=COMPLETE_FOR_F01_LAB_SCOPE
FASE_02=READY_TO_BEGIN
```
