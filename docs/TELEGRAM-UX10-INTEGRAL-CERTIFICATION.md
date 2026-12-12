# UX10 — Certificación integral TALA EATS Food (candidato)
Fecha: 11-dic-2026 México / 12-dic-2026 UTC. Rama design/telegram-chat-first-ux-v2, PR #28.
Base documental: 00057ddfc36749ee521a0ebbb8ec0d72fc881428. Último código certificado previo: 31f6e98188e04bd30b11504d2bb9237666d24d5c (8/8 trabajos, 105/105 Telegram, 117/117 M11). Nuevas pruebas UX10 pendientes de ejecución; registrar su SHA y runs después de observar resultado.

## Estados válidos
PASS_CI_LAB: evidencia automatizada, incluyendo fixtures; PASS_DEVICE: evidencia de dispositivo con SHA; PASS_KALI: evidencia del servidor con SHA; NOT_RUN: no ejecutado; BLOCKED: requisito incompleto; FAIL: ejecución fallida. No sustituir uno por otro.
COMMERCIAL_READY=false. Cobros reales, registro público, payouts, cambio de producción y despliegue no autorizados por este documento.

## Matriz de aceptación
| ID | Escenario | Resultado previo / puerta |
|---|---|---|
| C01 | Bienvenida, términos, aceptación y retirada, reingreso | PASS_CI_LAB / dispositivo NOT_RUN |
| C02 | Cuenta vinculada M4/M1, sesión firmada, aislamiento | PASS_CI_LAB / dispositivo NOT_RUN |
| C03 | 5–6 patrocinios vigentes, etiqueta, fotos propias, orgánicos separados | PASS_CI_LAB / dispositivo NOT_RUN |
| C04 | Dos columnas de patrocinados, menú desde selección, fallback nativo | Mini App PASS_CI_LAB / cuadrícula y acción sobre imagen nativa NOT_CERTIFIED |
| C05 | Búsqueda por conversación, catálogo vigente, precio y stock | PASS_CI_LAB / dispositivo NOT_RUN |
| C06 | Modificadores verificados, cantidad y edición | PASS_CI_LAB alcance explícito / lenguaje flexible y múltiples variantes BLOCKED |
| C07 | Carrito, cotización y confirmación invalidada por modificación/reinicio | PASS_CI_LAB previo; nuevo recorrido UX10 pendiente CI |
| C08 | Domicilio, cobertura, destino y tarifa canónica; recogida sin envío | PASS_CI_LAB acceso seguro / cotización íntegra por chat BLOCKED |
| C09 | 17% restaurante, 7% cliente tope 25 MXN, propina sin comisión, conservación centavos | prueba UX10 pendiente CI |
| C10 | Stripe TEST remoto, evento verificado, duplicado rechazado, ningún cargo real | NOT_CERTIFIED remoto |
| C11 | Pedido recibido, aceptado, preparando, listo; avance por propietario | PASS_CI_LAB / dispositivo NOT_RUN |
| C12 | Seguimiento cliente y avisos sin inventar estado | navegación PASS_CI_LAB / avisos durables y lectura por chat BLOCKED |
| C13 | Restaurante autorizado, pedido propio, catálogo, fotos y saldo | PASS_CI_LAB parcial / operación completa chat BLOCKED |
| C14 | Repartidor autorizado, presencia, ofertas, destino, GPS consentido y PIN | PASS_CI_LAB parcial / aceptación dispositivo NOT_RUN |
| C15 | Incidencias, cancelación, devolución, seguimiento de resolución | orientación PASS_CI_LAB / ejecución persistente BLOCKED |
| C16 | Historial, recogida/entrega, cierre y conciliación | LAB previo / SHA actual en Kali NOT_RUN |
| C17 | UI cliente, restaurante, repartidor en 320/390/1024 px | Chromium/WebKit PASS_CI_LAB previo / nueva regresión pendiente |
| C18 | Contraste, foco, controles táctiles, lectura, tema claro/oscuro | pruebas parciales / auditoría visual dispositivo NOT_RUN |
| C19 | Recuperación, reintento, persistencia y revocación | PASS_CI_LAB parcial / reinicio Kali NOT_RUN |
| C20 | Aislamiento del entorno, configuración privada, ausencia de cobro real | LAB / servidor actual NOT_RUN |
| C21 | Despliegue candidato, rollback y salud PM2, PostgreSQL, Redis, Tunnel | NOT_RUN para SHA UX |
| C22 | Reconciliación M1/M3/M8, comisión, saldo y cierre | LAB previo / conciliación remota NOT_CERTIFIED |

## Protocolo
- Ejecutar primero CI de PR sobre el SHA candidato. Guardar enlaces, número de pruebas, fecha y errores reales. No sumar ejecuciones duplicadas.
- Resolver los BLOCKED antes de declarar aceptación integral; probar en entorno privado con cuentas sintéticas autorizadas independientes de cliente, restaurante y repartidor. Nunca usar credenciales reales en registros.
- En Kali, verificar versión instalada y aprobación aplicable antes de cualquier despliegue. Conservar evidencia de salud y rollback; no cambiar producción.
- Ejecutar dos recorridos: recogida y domicilio. Comparar importes de cotización, recibo y libro contable en centavos, confirmar que no hay cargo real, probar rechazo y recuperación. Registrar solo referencias redactadas.
- Revisar iOS y Android con evidencia de visualización y accesibilidad. No afirmar que un collage tiene hotspots si la aplicación no lo demuestra.
- Cada criterio requiere evidencia específica: ID, SHA, ambiente, resultado esperado/observado, fecha, referencia de log o captura redactada. Una falta de evidencia no es PASS.
- La evidencia histórica del acta de Kali no certifica este SHA.

## Registro de certificación
UX10_AUTOMATED_REGRESSION=PASS_CI_LAB (base previa)
UX10_NEW_REGRESSION=PENDING_CI
UX10_FULL_ACCEPTANCE=NOT_CERTIFIED
DEVICE_ACCEPTANCE=NOT_RUN
REMOTE_STRIPE_TEST=NOT_CERTIFIED
COMMERCIAL_READY=false

## Evidencia UX10 — CI completado
Commit funcional 1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da: 8/8 trabajos exitosos; Telegram 107/107 y M11 final 117/117, sin fallos. Nuevas pruebas UX10 integradas y financieras PASS. Runs: [Telegram](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48932450719), [Core](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48932450726), [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48932450801). UX10_NEW_REGRESSION=PASS_CI_LAB; UX10_FULL_ACCEPTANCE=NOT_CERTIFIED. Preparación de despliegue privado en [runbook](./KALI-TELEGRAM-UX-V2-RELEASE-CANDIDATE.md); preflight real pendiente.
