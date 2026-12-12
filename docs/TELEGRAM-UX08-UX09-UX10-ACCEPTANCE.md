# UX08 / UX09 — aceptación del incremento y puerta UX10
Fecha de evidencia: 2026-12-11 México / 2026-12-12 UTC.
Commit funcional: 31f6e98188e04bd30b11504d2bb9237666d24d5c
Rama: design/telegram-chat-first-ux-v2; [PR #28](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/28).

UX08_READ_NAVIGATION=PASS_CI_LAB
UX09_SHARED_VISUAL_POLISH=PASS_CI_LAB
UX10_AUTOMATED_REGRESSION=PASS_CI_LAB
UX10_FULL_ACCEPTANCE=NOT_CERTIFIED
CI_JOBS=8/8
TELEGRAM_PILOT_TESTS=105/105
M11_FINAL_SUITE=117/117
DEVICE_ACCEPTANCE=NOT_RUN
KALI_DEPLOYMENT=NOT_RUN
REMOTE_STRIPE_TEST=NOT_CERTIFIED
COMMERCIAL_READY=false

## Evidencia observada
| Flujo | Run | Resultado |
|---|---|---|
| Telegram | [48927251111](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48927251111) | pilot 105/105, 0 fallos; demo-catalog SUCCESS; Chromium y WebKit TALA_UX_BROWSER_PASS |
| Core v2 Pedidos | [48927251119](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48927251119) | orders-foundation SUCCESS |
| M11 | [48927251039](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48927251039) | isolated-composed-core, suite final 117/117, 0 fallos; ensayos actualización PostgreSQL 16 y 18 SUCCESS |

Los conteos son los observados en cada suite, no suma de ejecuciones repetidas.
- UX08 driver read navigation preserves role and requires configured operator: PASS.
- Telegram LAB independent approved driver presence, replay, role denial and no dispatch heartbeat: PASS.
- Unified M4/M1/M6/M11 identity bridge uses authorized merchant and driver accounts, revocation and guarded dispatch: PASS.
- Recorridos de navegador con fixtures de cliente, catálogo, restaurante y repartidor: PASS en Chromium y WebKit. No equivalen a una inspección visual real en dispositivos.
- UX09 capa visual compartida: regresión aprobada; no se acredita que cada pantalla objetivo del prototipo se haya implementado.

## Matriz de alcance pendiente de aceptación completa
| Fase | Alcance con evidencia CI | Condición abierta |
|---|---|---|
| UX01–UX03 | bienvenida, consentimiento, identidad y catálogo de prueba | identidad comercial, presentación nativa exacta y aceptación Telegram |
| UX04 | selección explícita de modificadores, carrito | lenguaje natural flexible, varias personalizaciones de una línea y mezcla segura |
| UX05 | selección de modalidad, revisión y acceso seguro | domicilio por chat, Stripe TEST remoto certificado |
| UX06 | navegación segura de seguimiento y ayuda | estado real por chat, avisos durables, gestión persistente de incidencias y reembolsos |
| UX07 | navegación autorizada y operaciones existentes | operaciones completas por chat, rediseño y aceptación integral de restaurante |
| UX08 | navegación de consulta, controles existentes de identidad y presencia | completar flujo operativo conversacional, comprobar ofertas, GPS consentido, entrega PIN y saldo con cuentas independientes |
| UX09 | estilo común monocromático y recorridos de navegador | rediseño completo por pantalla, auditoría visual y accesibilidad física |
| UX10 | regresión automatizada de la rama | aceptación integral y evidencias de Kali y Telegram, sin activación comercial |

## Puerta de certificación
1. Verificar SHA instalado y configuración de entorno privado autorizado. No desplegar ni habilitar cobros por este documento.
2. Probar clientes Telegram iOS/Android: entrada, catálogo patrocinado, personalización, carrito y modalidad.
3. Validar cuenta, revisión, importe, expiración, pago TEST y rechazo/reintento sin cobro real.
4. Probar seguimiento, incidencias y operaciones de restaurante/repartidor con identidades autorizadas independientes, aislamiento y revocación.
5. Revisar todas las pantallas Mini App, contraste, foco, tamaño táctil, responsive y contenido sin datos inventados.
6. Registrar evidencia redactada por criterio y decisión PASS/FAIL; mantener abiertos los casos sin evidencia. No afirmar cierre comercial ni aceptación de funciones aún no implementadas.

No se hizo merge, despliegue, cambio de entorno ni cobro real.
