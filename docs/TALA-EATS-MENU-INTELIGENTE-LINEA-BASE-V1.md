# TALA EATS Menú Inteligente V1.0 — línea base funcional y de certificación

Fecha: 13-dic-2026 (México). Alcance: servicio en mesa mediante Telegram, en piloto privado TEST. Esta acta no autoriza merge, despliegue, pagos LIVE, uso de datos reales ni operación comercial.

## 1. Referencia congelada
- Base estable: 9673e002a899d6a7b6ca32efb1ed33b7a42fb031.
- Candidato acumulado P1–P11: bcc9247ec15459e22abc57d4f411d021bd386b01, [PR #34](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/34), borrador no fusionado.
- Diferencia: 28 commits, 25 archivos, 0 commits de atraso al comparar.
- CI integral: 8/8 jobs principales y Pedidos adicional 1/1. No equivale a certificación comercial ni de host.
- [M11 3/3 (composición y ensayos PG16/18)](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49200491828), [Telegram 4/4 (pilot, catálogo, Chromium, WebKit)](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49200491886), [RC3 1/1 (bloqueo LIVE)](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49200491809), [Pedidos 1/1](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49200491805).
- Mantener este SHA sin cambios para aceptación en servidor. La documentación se incorpora en rama independiente.

## 2. Arquitectura y capacidades existentes
| Dominio | Capacidad reutilizable | Límite |
|---|---|---|
| Telegram | conversación natural, intención, catálogos visuales, respuestas contextuales, callbacks, estado durable y control de acceso | testers permitidos, chat privado, sin comercio |
| Identidad | registro de contacto nativo, perfil, consentimiento y vínculo M4/M1 | números sintéticos, autorización LAB |
| Restaurantes y mesas | sucursal, QR, sesión de visita, alcance por mesa, participación grupal | fixture autorizada; aceptación real pendiente |
| Catálogo M6 | fotografías, variantes, precios, disponibilidad, modificadores | lectura autorizada y cotización revisada |
| Carrito | selección individual, aportes grupales, revisión explícita, versión y expiración | no confirmar total inexistente ni cobrar por inferencia de IA |
| Pedidos M1 / integración M11 | checkout dine_in, reserva/compensación de stock, vinculación pedido/cliente/sucursal/mesa | LAB; comprobar recuperación en servidor |
| Pagos M8 | Stripe Checkout TEST, firma de webhook, reconciliación, recuperación de enlace, expiración y reembolso controlado | conexión remota TEST y reembolso real pendientes de aceptación; LIVE prohibido |
| Cocina y servicio | transiciones autorizadas, pedido pagado, preparación, listo, servido, cierre seguro de mesa | pruebas operativas multirrol pendientes |
| Finanzas M3 | snapshots, comprobantes, asignación/conciliación LAB, compensación | fondos retenidos/no retirables; no liquidación comercial |
| Infraestructura | Node 24, PostgreSQL 18 LAB 15465 loopback, PM2 aislado, túnel HTTPS restringido, revisión de configuración/migraciones/backup | inventario real y restore Kali pendientes |
| Notificaciones y recuperación | avisos de mesa, estado durable, bloqueo de instancia, backoff HTTP 429 | sin garantía exactamente-una-vez de envío; ensayar reinicio y reconciliación |

Flujo funcional objetivo del candidato: QR → cuenta/consentimiento → visita → catálogo → selección y personalización → carrito individual/grupal → revisión → Checkout TEST → evidencia de pago → cocina → servicio → comprobante y cierre de mesa → registro financiero. Verificar casos de cancelación/reembolso y recuperación. No afirmar que todo el flujo fue recorrido en dispositivos reales.

## 3. Endurecimiento acumulado
| Prioridad | Mejora concreta | Evidencia |
|---|---|---|
| P1 | Validación de configuración y colisiones de puertos | PR #29, CI |
| P2 | Inventario de DB y migraciones revisadas | PR #29, CI |
| P3 | Integridad y alcance exacto de backup | PR #29, CI; restore real pendiente |
| P4 | Lectura de pedidos dine_in con alcance exacto | PR #29, CI |
| P5 | Escritura versionada de borradores grupales | PR #29, CI |
| P6 | Rechazo de evidencia Stripe contradictoria | PR #29, CI |
| P7 | Correspondencia entre órdenes verificadas y cierre de mesa | PR #30, CI |
| P8 | Consultas contextuales de precios sin mutar carrito | PR #31, CI |
| P9 | Carrito sin duplicación y totales no disponibles explícitos | PR #32, CI |
| P10 | Backoff de polling Telegram y parada controlada | PR #33, CI |
| P11 | Comparación acumulada y certificación integral del PR | PR #34, 8/8 + Pedidos |

P1–P11 cierran el plan de endurecimiento de código y CI, no todos los gates operativos.

## 4. Contrato financiero compartido
Código de referencia: [pricing.ts](../src/modules/orders/pricing.ts), política diciembre v4 para pickup/delivery y v1 para dine_in. 17% comercio, 7% cliente con tope de 2500 centavos MXN, 0% comisión sobre propina, sin tarifa fija adicional. Moneda MXN, centavos enteros, redondeo determinista y snapshot versionado. No reinterpretar pedidos históricos. El contrato dine_in actual no admite propina ni cargo logístico; no añadir propina en mesa como parte de la integración Food. No efectivo en lanzamiento. No transferencias ni retiros reales hasta autorización y certificación independiente.

## 5. Aceptación pendiente
Seguir [runbook operativo](TALA-EATS-MENU-INTELIGENTE-GO-OPERATIVO.md): inventario real, respaldo y restauración verificada, historial migratorio, aislamiento, configuración exacta, instancia única, pruebas remotas Telegram y Stripe TEST, grupos de 6–10+ testers, cocina, reembolso, cierre, incidentes, recuperación y conciliación. Mantener commercialReady=false. No eliminar guardas LAB. La estrategia de migración limpia se documentó aparte en [PR #35](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/35).

## 6. Relación con Food
Food reutiliza las capacidades de Core V2 sin duplicar reglas o esquemas. Su aceptación requiere un flujo independiente pickup/delivery y los gates definidos en [TALA-EATS-FOOD-INTEGRACION-E2E.md](TALA-EATS-FOOD-INTEGRACION-E2E.md). No modificar la versión congelada para adelantar Food.
