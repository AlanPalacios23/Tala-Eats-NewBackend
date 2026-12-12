# UX03 y UX05 — evidencia de regresión y aceptación del alcance implementado

Fecha de revisión: 2026-12-11 (México) / 2026-12-12 UTC.
Commit funcional: 69809b37fb7d30079d4429aa15dd1dc5f588d1b4.
PR [#28](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/28), rama design/telegram-chat-first-ux-v2.

UX03_BASELINE=PASS_CI_LAB (73423fb; cierre anterior d75ff4d).
UX03_REGRESSION_FUNCTIONAL=PASS
UX05_FUNCTIONAL_LAB=PASS
UX05_FULL_CI=PASS_CI_LAB
CHROMIUM_RETRY=SUCCESS
TELEGRAM_DEVICE_ACCEPTANCE=NOT_RUN
REMOTE_STRIPE_TEST=NOT_CERTIFIED
COMMERCIAL_READY=false

## Evidencia
- [Telegram Food pilot](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48920981220): pilot 102/102, 0 fail (cada ejecución observada, no sumar repeticiones); demo-catalog SUCCESS; WebKit SUCCESS.
- Chromium, primer intento: no se ejecutó la suite por fallo de instalación APT, packages.microsoft.com devolvió HTTP 403, código de instalación 100. Se solicitó el reintento de trabajos fallidos del mismo run y SHA. Último estado observado de Chromium: SUCCESS, job 150467958356. No se omitió la prueba.
- [Core v2 Pedidos](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48920981234): SUCCESS.
- [M11 Integración](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48920981238): SUCCESS, incluyendo los dos ensayos de actualización de piloto privado.

## Criterios automatizados del incremento
1. Elegir entrega/recogida antes de revisión explícita: PASS.
2. Recogida con revisión M6/M1, importe y selección: PASS.
3. Confirmación ligada al identificador de revisión, sin cargos: PASS.
4. Cambio a domicilio invalida confirmación de recogida y conserva carrito: PASS.
5. Domicilio no disponible no inventa tarifa: PASS.
6. Carrito vacío no crea pedido: PASS.
7. Confirmación caducada o precio/version cambiados bloquean pago: PASS.
8. Acceso de pago de prueba separado de pago remoto, sin declarar pagado: PASS.
9. Regresión de catálogo nativo, patrocinio y selección: PASS en suite pilot.

## Alcance y exclusiones
No se certifica que el checkout entero sea conversacional: domicilio (destinos y cotización canónica) y operaciones de pago conservan acceso seguro existente. La propina del prototipo visual no constituye implementación nueva. Stripe TEST remoto, aceptación en Telegram real, geometría exacta de patrocinados y despliegue Kali no fueron probados aquí. No se habilitaron cobros ni se modificó producción. La aprobación completa del producto no se deriva de la aprobación de laboratorio.

Para cierre de dispositivo: probar seis patrocinios autorizados, abrir menú y agregar al carrito; revisar recogida; cambiar a domicilio, seleccionar destino y revisar envío canónico, confirmar y efectuar solo pago autorizado de prueba; verificar recuperación, expiración, rechazo y ausencia de cobros reales. Registrar SHA, evidencia redactada y resultado por caso.
