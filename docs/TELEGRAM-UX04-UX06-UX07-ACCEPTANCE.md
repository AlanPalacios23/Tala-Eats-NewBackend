# UX04, UX06 y UX07 — aceptación del incremento de laboratorio
Fecha de evidencia: 2026-12-11 México / 2026-12-12 UTC.
Commit funcional: 482416de8ec1c0c64d5baea2facb063d422d3c87
Rama design/telegram-chat-first-ux-v2; PR [#28](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/28).

UX04_IMPLEMENTED_SCOPE=PASS_CI_LAB
UX06_SECURE_NAVIGATION=PASS_CI_LAB
UX07_SECURE_NAVIGATION=PASS_CI_LAB
CI_JOBS=8/8
TELEGRAM_PILOT_TESTS=104/104
M11_FINAL_SUITE=117/117
FULL_CHAT_FIRST_ACCEPTANCE=NOT_CERTIFIED
DEVICE_ACCEPTANCE=NOT_RUN
REMOTE_STRIPE_TEST=NOT_CERTIFIED
COMMERCIAL_READY=false

## Evidencia
| Flujo | Run | Resultado |
|---|---|---|
| Telegram | [48924077699](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48924077699) | pilot 104/104, 0 fail (cada ejecución observada, no sumar duplicados); demo-catalog SUCCESS; chromium y webkit TALA_UX_BROWSER_PASS |
| Core v2 | [48924077740](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48924077740) | orders-foundation SUCCESS |
| M11 | [48924077829](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48924077829) | isolated-composed-core final 117/117, 0 fail; upgrade rehearsal PostgreSQL 16 y 18 SUCCESS |

## Criterios y límites
| Fase | Criterio | Evidencia |
|---|---|---|
| UX04 | Detalle de producto por selección visual sin añadir automáticamente | prueba UX04 product image opens details PASS |
| UX04 | Selección explícita de modificadores verificados, cantidad y conservación frente a opción inválida | prueba UX04 chat saves only explicit verified modifier choices PASS |
| UX04 | Consulta y eliminación de selección personalizada | misma prueba PASS |
| UX06 | Acceso seguro de seguimiento sin inventar estado | prueba UX06 and UX07 secure navigation PASS |
| UX06 | Solicitud de ayuda/reembolso no afirma ticket, cancelación ni devolución | misma prueba PASS; orientación, no ejecución de posventa |
| UX06 | Seguimiento de pedido propio, aislamiento y revocación | M11 Telegram LAB dual proof, owned order tracking PASS |
| UX07 | Navegación al espacio de restaurante sin conceder autoridad por rol | prueba UX06 and UX07 secure navigation PASS |
| UX07 | Transición de pedido verificado solo con restaurante vinculado | M11 Telegram LAB linked independent merchant may advance only verified Stripe TEST orders PASS (laboratorio; no certificación remota) |
| UX07 | Recogida y PIN de pedido propio | M11 Telegram LAB prepaid pickup PIN PASS |

## Pendientes de funcionalidad y aceptación
- UX04: lenguaje natural flexible, distintas personalizaciones del mismo platillo en líneas independientes, combinación segura de productos normales y personalizados, y checkout completo por conversación. No certificar esos requisitos por una prueba de selección explícita.
- UX06: lectura de estado real en chat, notificaciones durables con enrutamiento por propietario, soporte con persistencia y seguimiento de incidencia, evaluación/recompra, cancelación y reembolso con autorización y evidencias. No hay ticket ni reembolso creado en este incremento.
- UX07: operaciones autorizadas directamente desde chat (cola, aceptar, preparar, listo), gestión de menú e inventario, horarios, resumen financiero, publicidad y pruebas UX específicas. El panel existente se reutiliza; navegación segura no equivale a rediseño completo.
- Pruebas de dispositivo y Kali: recorrer catálogo, personalizar, consultar/editar, confirmar; seguir pedido hasta entrega; probar incidencia; probar dos cuentas independientes, rechazo de operador ajeno y transiciones repetidas. No usar credenciales ni datos personales reales. Registrar SHA, estado esperado/observado y evidencia redactada.
- No se hizo despliegue, merge, activación comercial ni cobros reales. Los PASS corresponden a pruebas observadas y no a certificación completa del producto.
