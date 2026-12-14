# TALA EATS Food V1.0 — tablero maestro y evidencia de integración

Corte: 2026-12-14. Documento acumulativo que complementa TALA-EATS-FOOD-INTEGRACION-E2E.md (PR #36). No sustituye las evidencias de aceptación de un release. Todos los estados de este documento corresponden al SHA indicado, no a una promesa de funcionamiento comercial.

## 1. Alcance y decisiones vigentes

- Food es el segundo producto; Menú Inteligente es el primero. Se conserva la línea base de Menú Inteligente en `bcc9247ec15459e22abc57d4f411d021bd386b01` (PR #34), P1–P11 certificados en CI y aceptación operativa Kali pendiente.
- Node.js 24, PostgreSQL 18, Redis 8, PM2 y Kali como infraestructura de ingeniería/staging. Telegram privado como canal operativo en esta etapa; chat-first, Mini App auxiliar, sin nuevas aplicaciones públicas.
- Reutilizar Core V2 M1 Pedidos, M2 Despacho, M3 Finanzas, M4 Identidad, M5 Notificaciones, M6 Restaurantes/catálogo/inventario, M7 Ubicaciones, M8 Pagos, M9 Seguridad, M10 Analítica y M11 Integración; M12 modificadores. No duplicar motores, no alterar snapshots M1–M10 ni desactivar sus verificadores.
- Política monetaria v4: 17% comisión restaurante, 7% tarifa cliente tope 2500 centavos MXN, solo tarjeta Stripe/Connect, sin efectivo ni cargo fijo adicional. Propina sin comisión; las variantes pickup y dine-in actuales no admiten propina, la variante delivery nativa actual usa cero propina. Tarifa de entrega y base del repartidor pendientes de decisión comercial.
- Las capacidades heredadas de Core V2 no equivalen a integración nativa Food certificada. No habilitar comercio real, LIVE, retiros, transferencias, ni despliegues sin revisión y autorización independiente.

## 2. Evidencia acumulada por incremento

Base exacta de Food: `bcc9247ec15459e22abc57d4f411d021bd386b01`. Rama acumulativa actual `codex/food-native-distance-tariff`, SHA `810936742d6898f16c58fab2910b5bad15f61e50`. Los PR son borradores encadenados; no fusionados. Los 8 trabajos principales son 4 Telegram, 3 M11 y 1 control de seguridad; Pedidos es una comprobación adicional. Un PASS no certifica todos los escenarios comerciales.

| PR | Alcance | Evidencia |
|---|---|---|
| [#37](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/37) | Entrada Food nativa, contexto pickup/delivery, catálogo, carrito simple | 8/8 + Pedidos PASS, SHA 32c5b616131fe229f941853df49697991dc41671 |
| [#38](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/38) | Cotización M6/M1 y confirmación sin cobro | 8/8 + Pedidos PASS, SHA 13e4ce4c3aeb5b61ec971948310350b501f3568a |
| [#39](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/39) | M12: consulta y cotización individual de modificadores | 8/8 + Pedidos PASS, SHA f96a19f23ca7455138173ff4c7c8ec54913ffc53 |
| [#40](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/40) | Carrito mixto persistente y cálculo agregado | 8/8 + Pedidos PASS, SHA c1843697844f84c53b9ac14b6f322e303ebf8df7 |
| [#41](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/41) | Revisión firmada del carrito pickup mixto y autorización M4 | 8/8 + Pedidos PASS, SHA c52cd617ad38516b06f7a090772de0188b574250 |
| [#42](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/42) | Destinos ficticios propios M7 y cobertura | 8/8 + Pedidos PASS, SHA e2bf2a42c0f1b3e74d0be6d6ec67e148db6afec4 |
| [#43](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/43) | Firma de cotización delivery y caducidad | 8/8 + Pedidos PASS, SHA d730f060c91b6a124c8fa565ab537e1d155077db |
| [#44](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/44) | Tarifa por distancia, configuración de host y ensayo real M4/M6/M7/M1 | En recertificación, SHA 810936742d6898f16c58fab2910b5bad15f61e50 |

Incidencias #44: SHA 83336a470500beef24912b1c8e3abab3770b9d4a falló en Telegram/Pedidos/M11 por constructor TypeScript no compatible con strip-only. SHA a7d0bec3b9ac91893e295b2743adcac1eb64dd7d aprobó Telegram/Pedidos pero falló protección de procedencia M7. Restaurado el blob original M7 `eef18d65e329edc297d38d371e396f5b087c2e80` sin cambiar verificadores. El adaptador usa import diferido bajo tsx y medición inyectada en pruebas unitarias; la prueba de integración utiliza también el cálculo M7 real. Nuevos runs: [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49227167820), [Telegram](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49227168027), [Pedidos](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49227167874), [NO-GO](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49227167805). Resultados pendientes al corte.

## 3. Inventario funcional ya implementado

### Identidad y aislamiento
Chat privado, allowlist, consentimiento de piloto, registro de contacto sintético, identidad M4 y proyección M1 verificadas. El modo Food no concede roles. Contexto pickup/delivery persistente y separado de mesa, retorno explícito a mesa, barreras contra callbacks antiguos, retiro de consentimiento y cambio de vínculo. El carrito Food no es el carrito de mesa. Roles merchant/courier nativos aún no integrados; no confiar en el rol autoseleccionado.

### Catálogo y carrito pickup
M6/M1 consulta de directorio y productos, selección conversacional, cantidades, precios y stock actuales, una sucursal por carrito. Estado sanitizado de sesión y restauración. M12 muestra grupos obligatorios/opcionales y suplementos; guarda y elimina líneas configuradas; combina líneas normales y personalizadas y recalcula una sola tarifa de servicio. Restricción actual: una línea por variante; no asumir soporte de configuraciones distintas de la misma variante. Revisión canónica normal y revisión firmada mixta vinculada a cliente/carrito/importe; caducidad y revalidación, sin reserva ni pedido. No confundir revisión firmada con intención de pago.

### Domicilio y tarifa
M7 conserva los destinos cifrados propios. Food solo lista etiquetas de destinos ficticios autorizados, no dirección ni coordenadas. Selección vinculada a versión; verificación de ciudad, cobertura y catálogo M6/M1. Revisión firmada HMAC con actor, carrito, destino, cobertura, tarifa, importe y cinco minutos de vigencia. Restablecimiento de modalidad/reinicio descarta evidencia temporal. Tarifa fija histórica LAB 3900 centavos envío y 3200 base repartidor; modo distancia opcional sin defaults comerciales, usa M7 geodésico y tarifa de host versionada, con máximo y fallo cerrado. En modo distancia sintético, base del repartidor igual a envío por contrato LAB, no política comercial. Ninguna ETA/ruta vial real. El ensayo real de PostgreSQL #44 está en CI; no declarar PASS todavía. Ver TALA-EATS-FOOD-DISTANCE-LAB.md.

### Capacidades heredadas disponibles pero pendientes de conectar al chat nativo
- M1/M6/M8: cotización, reserva/compensación de inventario, Checkout TEST y reconciliación remota; flujo mesa separado.
- M1/M4/M6: cola de restaurante, transición de estados, PIN de recogida, recibos y autorización de recursos.
- M2/M7: presencia, heartbeat, ofertas y asignación, GPS, caducidad, recuperación y PIN de entrega. Adaptadores privados LAB y límites de cohorte, no operación comercial.
- M3/M5/M10: asientos HELD, auditoría, notificaciones y analítica, conciliación. Sin custodia/liquidación bancaria ni retiros.
- Mini App cliente/operador existente contiene rutas sintéticas. La combinación native/demo es incompatible; no activar ambos perfiles para aparentar un recorrido completo.

## 4. Tablero maestro y criterios de cierre

| Gate | Estado al corte | Condición pendiente para cerrar |
|---|---|---|
| F0.1 Identidad y sesión | Cliente implementado/CI en incrementos anteriores; operadores abiertos | Vincular merchant/courier independientemente con rol M4 y alcance de sucursal/entrega; revocación y pruebas de acceso cruzado, sin autoasignación de rol. |
| F0.2 Catálogo y carrito | Pickup y revisión mixta con CI anterior PASS; Food delivery parcial | Catálogo y edición directamente en delivery, configuraciones múltiples si necesarias, revisión completa de modificaciones y regresión de pickup/mesa. |
| F0.3 Ubicación y cotización | Domicilios y firma CI PASS; distancia en recertificación | #44 PASS con prueba real; alta/eliminación de destinos sintéticos con consentimiento, personalizaciones delivery y firma de todos los importes; ruta vial y tarifas comerciales quedan como gate operativo/comercial separado. |
| F0.4 Reserva y checkout | Primitivas LAB heredadas; chat nativo no conectado | Reutilizar reserva M6/M1 y Stripe Checkout TEST, revisión vigente, idempotencia, firma webhook y verificación remota, expiración, compensación y no preparar impagos. |
| F0.5 Restaurante y pickup | Primitivas heredadas; integración pendiente | Cola pagada autorizada por sucursal, aceptar/preparar/listo, PIN propio de recogida, rechazar repetición/errores y cierre terminal. |
| F0.6 Despacho | Primitivas M2 heredadas; integración pendiente | Trabajador solo pedidos pagados, presencia reciente, capacidad, cobertura, oferta única, aceptación/expiración/reasignación y recuperación. |
| F0.7 Repartidor y entrega | Primitivas M2/M7 heredadas; integración pendiente | Operador asignado, recogida/tránsito/entrega PIN, consentimiento GPS, ubicación obsoleta, privacidad y notificaciones. |
| F0.8 Cierre financiero | Consumidores HELD heredados; integración pendiente | Validar cierre terminal, instantánea 17/7 tope, propinas cuando soportadas, conciliación y reembolsos, HELD sin transferencias, recibos, auditoría y discrepancias bloqueadas. |
| F0.9 Certificación E2E | Pendiente | Recorridos completos pickup y delivery con tres roles, transporte TEST, DB, reinicios y concurrencia; regresión Menu, evidencia exacta por SHA y aprobación operativa Kali. |

Ningún gate integral se declara PASS únicamente por contar PR aprobados. Implementación incremental y certificación no son porcentaje del producto.

## 5. Orden de cierre inmediato

1. Resolver cualquier fallo de #44 hasta confirmar procedencia M1–M10, Telegram, Pedidos, migraciones y composición real M11. No cambiar snapshots, ocultar pruebas ni aceptar fallos.
2. Terminar alta de destinos sintéticos bajo identidad nativa y consentimiento, y catálogo/edición delivery. Extender revisión a productos configurados sin omitir suplementos ni validar totales parciales.
3. En paralelo al diseño, cerrar F0.1 operadores mediante puentes existentes M4/M6/M2. No exponer información de pedidos ni ubicación a roles no autorizados.
4. F0.4: pickup primero; después delivery. Stripe TEST real del proveedor solo en host aislado y revisión aprobada, jamás afirmar pago a partir de texto, redirección o simulación.
5. F0.5–F0.8: ciclo operativo y cierre HELD; F0.9: certificar recorrido integral y recuperación antes de solicitar GO.

## 6. Aceptación y despliegue

Conservar Kali como staging y Menú Inteligente congelado. Inventario de configuración y revisión de claves/roles, backup verificado y restauración, migraciones revisadas, aislamiento de red, PM2 único, release inmutable; luego Telegram/Stripe TEST y pruebas en dispositivos reales con consentimiento. No clonar datos sintéticos a producción. Documentar pruebas y rollback antes de promoción. Para producción limpia usar TALA-EATS-MIGRACION-LIMPIA-PRODUCCION.md (PR #35); el destino comercial requiere adaptadores, tarifas y autorizaciones independientes. No realizar cobros reales ni transferencias por cambiar flags o claves.
