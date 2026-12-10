# TALA EATS — 5I.2 | Acta de certificación LAB
Fecha: 2026-12-10. PR #27, rama feat/core-v2-unified.
Estado: funcionalidad certificada en LAB; cierre integral ampliado pendiente. NO-GO LIVE.

## Evidencia aprobada
Commit funcional f7cb338f17602927a972c3b95b95e91d9f8b9dd3: cuatro workflows aprobados.
- [M11 integración](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48603080496): 115/115, 0 fallos, 0 omitidas.
- M3 Finanzas: 29/29, 0 fallos, 0 omitidas, dentro de M11.
- [Telegram Food Pilot](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48603080875): 83/83, 0 fallos, 0 omitidas; seed y navegadores Chromium/WebKit aprobados.
- [Pedidos](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48603080695): PASS.
- [RC3 preproducción](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48603080590): PASS; NO-GO por diseño.
- Artefactos visuales de la ejecución aprobada: Chromium 16433140904; WebKit 16430754652. Retención CI limitada a siete días.

## Matriz de alcance
| Nº | Contrato | Estado LAB |
|---|---|---|
| 1 | Directorio M6 disponible | PASS |
| 2 | Catálogo visual | PASS |
| 3 | Búsqueda y paginación | PASS |
| 4 | Carrito | PASS |
| 5 | Seguridad de fotografías | PASS |
| 6 | Motor de personalización | PASS |
| 7 | Interfaz de personalización | PASS |
| 8 | Motor de cupones Crece | PASS |
| 9 | Cotización combinada | PASS |
| 10 | Confirmación firmada y expirable | PASS |
| 11 | Persistencia de confirmaciones | PASS |
| 12 | Pedido personalizado M1 | PASS |
| 13 | Reservas M6/M1 | PASS |
| 14 | Pago offline M8 y conciliación | PASS |
| 15 | Reserva de cupón | PASS |
| 16 | Aplicación de descuento | PASS |
| 17 | Consumo de cupón | PASS |
| 18 | Contabilización M3 | PASS |
| 19 | Checkout autenticado Telegram, varias líneas y reinicio | PASS |
| 20 | Carga de fotografías por restaurante | PASS |
| 21 | Patrocinados, vigencia, revocación y etiqueta | PASS |
| 22 | Certificación ampliada en navegadores | PENDIENTE |

## Pruebas críticas verificadas
- Checkout con taco personalizado y bebida: productos 9500 centavos, servicio 665, descuento 950, total 9215, restaurante 7885 y plataforma 1330. Persistencia entre búsquedas y reinicio, dos líneas reales M1, inventarios coherentes, una sola orden y consumo.
- Reembolso completo firmado sintético: prueba rechaza conciliación anticipada, restituye ambos inventarios, revierte un asiento M3 y recupera capacidad del cupón, mantiene consumo inmutable; reintento idempotente.
- Cancelación de segundo pedido sin operación de proveedor: M8 neutral terminal, M1/M6 compensados, cupón liberado, sin asiento financiero, no se permite reabrir. La prueba integral anterior engloba ambos escenarios.
- Fotografía: actor M1 vinculado y permiso M6, rechazo de tienda ajena, validación de PNG y deduplicación, publicación de portada verificada; conversión local de JPEG/PNG/WebP y reducción acotada; prueba de navegador simulada para JPEG.
- Patrocinio: aprobación de host, fechas, revocación, deduplicación, máximo diez y uno por restaurante; no modifica orden orgánico ni genera facturación.
- Política: comisión restaurante 17%, servicio 7% con tope 25 MXN. Cupón financiado por plataforma en alcance LAB sin liquidaciones ni fondos disponibles.

## Certificación ampliada posterior
Commit bd8e59fa7de605e141db7d58438bd8213bf37adc agrega únicamente pruebas UX reales de checkout personalizado, carga de fotos y patrocinio.
- M11 [PASS](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48603463924), pedidos y RC3 PASS.
- Telegram [FAIL](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48603463916): WebKit agota espera al seleccionar radio Verde; el elemento está dentro del detalle cerrado Personalizar platillo. Debe abrirse antes de seleccionar. No contar esa ejecución como certificada. Repetir ambos motores y comprobar evidencias.
- Los resultados aprobados de f7cb338 siguen siendo una base funcional verificable; no sustituirlos por una afirmación de cierre total del HEAD.

## Límites y puertas de salida
- LAB aislado, recogida personalizada en una sucursal, hasta ocho variantes distintas, diez unidades por línea; sin domicilio personalizado certificado.
- Pago y devolución sintéticos, sin prueba de Stripe remoto, tarjeta real ni cargos; no autoriza retiros.
- Cancelación pendiente solo si no existe método de proveedor reclamado; estados inciertos, operaciones parcialmente construidas y pagos externos requieren prueba terminal independiente. No liberar a ciegas.
- Carga acotada de fotos; HEIC no certificado. Patrocinio de laboratorio, sin ventas de anuncios ni publicación comercial.
- Pendientes: nueva evidencia UX Chromium/WebKit de los recorridos ampliados, pruebas en Telegram WebView físico y autorización separada de despliegue, pagos y operación comercial.
- No se desplegó en Kali, no se fusionó el PR ni se habilitó cobro real.
