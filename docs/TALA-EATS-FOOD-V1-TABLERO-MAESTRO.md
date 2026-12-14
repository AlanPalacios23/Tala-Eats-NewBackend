# TALA EATS Food V1.0 — tablero maestro y evidencia de integración

**Actualización:** consultar la sección 7 y su última actualización para el estado más reciente de los PR #44 y #46–56. Las secciones anteriores conservan el corte histórico y no deben interpretarse como el estado actual.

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


## 7. Actualización acumulativa — 14 de diciembre, después de PR #45

Candidato acumulativo de desarrollo: `a251cc9c150f9205d5b7a626d1f64ce1b8ca31a6`, rama `codex/food-native-pickup-recovery`, PR #49. Menú Inteligente conserva su base congelada. No hay merge, despliegue, operación comercial ni cobros reales.

| PR | SHA | Resultado al corte |
|---|---|---|
| [#44](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/44) | 810936742d6898f16c58fab2910b5bad15f61e50 | 8/8 + Pedidos PASS; [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49227167820) confirma M7 original, geodesia, cobertura y ensayo PostgreSQL. |
| [#46](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/46) | 4e96d3944ab8d8588c09c3a75ab0b63287caab9e | 8/8 + Pedidos PASS; [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49228171564). |
| [#47](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/47) | eca3a8cd5539a4039579aacc8a65a8e8c45d8020 | 7/8 + Pedidos PASS; [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49307023127) en ejecución. SHA anterior falló TS7034/TS7005; corregido tipado de líneas configuradas. |
| [#48](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/48) | 57471e9f97c9911f73da574e3c0087a577406467 | 7/8 + Pedidos PASS; [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49307554875) en ejecución. |
| [#49](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/49) | a251cc9c150f9205d5b7a626d1f64ce1b8ca31a6 | Implementación registrada, CI pendiente. |

### Funciones incorporadas desde el último corte

- Carrito directo a domicilio: búsqueda, cantidades, edición, eliminación, recuperación del borrador y separación de revisión pickup; no se requiere cambiar de modalidad. CI #46 PASS.
- Personalizaciones delivery: M12, revisión de opciones y suplementos, tarifa de servicio única, envío y firma del importe completo. Bloqueo ante divergencias y cambios. CI #47 todavía no completa M11; requiere ensayo real con líneas configuradas.
- Preparación pickup normal: adaptador interno con identidad M4/M1, verificación de revisión vigente, comprobación de catálogo M6/M1, reserva mediante coordinador existente, pedido pendiente M1, método hosted M8 y ventana persistida. Clave de idempotencia por revisión y comprador. No realiza llamada a Stripe ni entrega enlace. No se conecta todavía al chat. Prueba PostgreSQL de repetición, importe inválido y stock.
- Recuperación pickup: lectura de pedidos nativos pendientes por identidad M4/M1, referencia opcional de pedido, validación de estado, reserva, huella de petición hosted y vencimiento original. No emite otra sesión ni modifica inventario. Si existen varios pendientes sin referencia explícita, rechaza ambigüedad. Un pedido incompleto o vencido requiere reconciliación, no recreación. Prueba de reinicio y acceso cruzado añadida; CI pendiente.

### Estado vigente de los gates

| Gate | Estado |
|---|---|
| F0.1 | Cliente integrado; operadores merchant/courier pendientes de autorización nativa y alcance. |
| F0.2 | Carrito pickup y delivery normal certificados en CI; personalización delivery en recertificación. |
| F0.3 | Tarifa geodésica LAB certificada; falta alta controlada de domicilios y prueba real de personalizaciones delivery. Ruta vial y tarifas comerciales requieren aprobación independiente. |
| F0.4 | Preparación y recuperación pickup normal implementadas, certificación pendiente. Falta emisión hosted, recuperación de respuesta remota incierta, conciliación de webhook/PI y expiración/compensación, así como ejecución de configurados y delivery. |
| F0.5 | Integrar cola de restaurante pagada, aceptar/preparar/listo y PIN pickup. |
| F0.6 | Integrar despacho de pedidos pagados y oferta/asignación. |
| F0.7 | Integrar identidad repartidor, recogida, seguimiento y PIN entrega. |
| F0.8 | Integrar cierre HELD, recibos, notificaciones y conciliación. |
| F0.9 | Recorrido E2E real de LAB y aceptación en Kali; sin autorización comercial. |

### Restricción de alcance

No incorporar módulos ajenos al recorrido de compra. Resolver CI antes de promover candidatos. El nuevo adaptador de recuperación no impide por sí solo iniciar una segunda revisión independiente: antes de exponer preparación en chat, aplicar barrera contra pedidos pendientes ambiguos, recuperación y reconciliación de reservas incompletas. Mantener autorización explícita y modo TEST; el pago pendiente nunca permite preparar el pedido. El documento es un inventario de capacidades y evidencias, no una certificación integral de Food.


### Actualización posterior — PR #50 (14 de diciembre de 2026)

- PR #47, SHA `eca3a8cd5539a4039579aacc8a65a8e8c45d8020`: **8/8 + Pedidos PASS**, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49307023127). Esto certifica la suite del incremento, no un recorrido personalizado real completo.
- PR #48, SHA `57471e9f97c9911f73da574e3c0087a577406467`: **8/8 + Pedidos PASS**, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49307554875).
- PR #49: 7/8 + Pedidos PASS; [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49308506116) aún en ejecución al corte.
- [PR #50](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/50), SHA `fe20a8fd7b5b6b5f9a57329b6c4204e89539c074`, rama `codex/food-native-pickup-hosted`: nuevo candidato acumulativo, CI pendiente. `issueNativeFoodPickupHostedLinkLab` reutiliza el ejecutor hosted; recupera el pedido propio y la ventana original, locks comprador/clave e intento, claim durable, misma clave del proveedor, lectura de enlace abierto y revalidación de identidad. Cerca del vencimiento únicamente admite recuperación de una sesión reclamada, no nueva emisión. Pruebas PostgreSQL con transporte simulado: rechazo de tercero, pérdida de respuesta, reintento sin segundo pedido, no confundir estado remoto con pago confirmado.
- F0.4 permanece abierto: barrera de compra duplicada entre revisiones, conciliación durable y compensación de vencidos, integración al chat y aceptación real Stripe TEST; después checkout personalizado y delivery. Ningún flujo comercial ni despliegue autorizado. No emitir enlaces desde el bot hasta completar estas guardas.

### Actualización posterior — PR #51 (14 de diciembre de 2026)

- PR #49, SHA `a251cc9c150f9205d5b7a626d1f64ce1b8ca31a6`: 8/8 + Pedidos PASS, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49308506116).
- PR #50, SHA `fe20a8fd7b5b6b5f9a57329b6c4204e89539c074`: 8/8 + Pedidos PASS; [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49310569655), ensayo PostgreSQL 18 inicialmente cancelado y repetido con éxito.
- [PR #51](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/51), SHA `c92f4dbfcdfde53ff9811435d459bdbf05ccdd21`, rama `codex/food-native-pickup-reconcile`: candidato acumulativo, CI pendiente. Nuevo límite host-only `reconcileNativeFoodPickupPaidLab` / `reconcileNativeFoodPickupExpiredLab` verifica pedido nativo, ventana, claim, sesión vinculada, método y snapshot v4; delega conciliación M8/M11. Ensayo añadido con PostgreSQL y transporte simulado: firmas inválidas, rechazo de prueba remota contradictoria, pago verificado y replay de FundsConfirmed, expiración sin PI, stock restaurado e idempotencia.
- F0.4 todavía abierto: evidencias durables fuera de ventana de firma, sesión remota nunca vinculada y reserva nunca emitida; barrera de compra duplicada, integración al chat, checkout configurado y delivery, aceptación real Stripe TEST. No liberar stock solo por reloj ni afirmar pago sin evidencia. No merge/deploy/LIVE.

### Actualización posterior — PR #52 (14 de diciembre de 2026)

- PR #51, SHA `c92f4dbfcdfde53ff9811435d459bdbf05ccdd21`: 7/8 + Pedidos PASS, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49337388339) en ejecución al corte.
- [PR #52](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/52), SHA `42a3000973482bb0968ef0cac8d138477cd983f4`, rama `codex/food-native-pickup-terminal-recovery`: candidato acumulativo, CI pendiente. Extiende el conciliador existente con modo opt-in pickup nativo y claim durable previo; permite vincular una sesión cuya respuesta de emisión se perdió mediante evento terminal firmado y lectura independiente de Stripe, sin emitir otra sesión. Mantiene guardas de titularidad, método hosted, importe y snapshot. Se agregaron pruebas con PostgreSQL y transporte simulado de recuperación paid/expired, rechazo sin claim, contradicción remota, replay, FundsConfirmed único y stock restaurado.
- F0.4 sigue abierto: recuperación de eventos fuera de ventana de firma (evidencia durable de ingreso), compensación de reservas nunca emitidas, barrera contra compras duplicadas entre revisiones, conexión al chat, checkout personalizado y delivery. No liberar stock con resultado remoto incierto. Pruebas de aceptación Stripe TEST real pendientes. No merge, despliegue ni LIVE.

### Actualización posterior — PR #53–54 (14 de diciembre de 2026)

- PR #51, SHA `c92f4dbfcdfde53ff9811435d459bdbf05ccdd21`: **8/8 + Pedidos PASS**, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49337388339).
- PR #52, SHA `42a3000973482bb0968ef0cac8d138477cd983f4`: **8/8 + Pedidos PASS**, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49338504932).
- [PR #53](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/53), SHA `aaba8554ef28150e35d2bec03f302e14c3133ce9`: 7/8 + Pedidos PASS, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49340951104) en ejecución. Inbox nativo pickup reutiliza tabla cifrada existente con dominio AES-GCM/HKDF separado, verificación al ingreso, hora autenticada y hash, alcance de pedido/pago/claim; conciliador de recibos no acepta fecha aportada por el llamador. Pruebas añadidas de eventos desordenados, duplicados, firma inválida, conflicto y procesamiento posterior a la ventana original de firma. Aprobaciones privadas `TALA_TELEGRAM_NATIVE_FOOD_DURABLE_EVIDENCE_APPROVAL=I_APPROVE_ISOLATED_NATIVE_FOOD_DURABLE_EVIDENCE_ONLY` y `TALA_DINE_IN_DURABLE_INBOX_APPROVAL=I_APPROVE_ISOLATED_DINE_IN_DURABLE_INBOX_ONLY` requeridas, además del executor y reconciliador TEST; ninguna se activa aquí. Aún no hay listener ni worker nativo conectado.
- [PR #54](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/54), SHA `7bfb9662090f9dc7cbd325721e4a5a5efc0fe3d1`, rama `codex/food-native-unissued-compensation`: candidato acumulativo, CI pendiente. Migración M11 **050_native_food_pickup_nonissuance.sql** agrega decisión inmutable de no emisión, con exclusión mutua de claim bajo lock del intento. Se reutiliza prueba M8 de no emisión y compensación M1/M6. Solo pedido pickup normal con pago y ventana locales; host autorizado cancela antes de emisión explícitamente o por ventana vencida, nunca si existe claim (incluso sin sesión). Aprobación `TALA_TELEGRAM_NATIVE_FOOD_NONISSUANCE_APPROVAL=I_APPROVE_ISOLATED_NATIVE_FOOD_NONISSUANCE_ONLY`, no activada. Pruebas añadidas de vencimiento histórico simulado, guardas SQL, recuperación, compensación idempotente y stock. No aplicadas migraciones en Kali.
- F0.4 aún abierto: validar PR #53–54; compensar intentos parciales sin ventana, barrera de una compra pendiente por comprador, conectar recepción/worker y checkout al chat con identidad nativa, ejecutar checkout configurado y delivery y certificar Stripe TEST real. No avanzar pedidos impagos. F0.1 operadores y F0.5–F0.9 integración operativa permanecen pendientes. Menú Inteligente congelado; no merge, despliegue ni LIVE.

### Actualización posterior — PR #55 (14 de diciembre de 2026)

- PR #53, SHA `aaba8554ef28150e35d2bec03f302e14c3133ce9`: **8/8 + Pedidos PASS**, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49340951104).
- PR #54: SHA `7bfb9662090f9dc7cbd325721e4a5a5efc0fe3d1` falló por inventario de migraciones desactualizado (49 M11/120 total). Se actualizó a 50 M11/121 total sin quitar controles. SHA `5f6d0f06fe7977cb8d347025bfc540e0aef6afd2` pasó 7/8 + Pedidos; M11 detectó error de sintaxis TypeScript en cancelación M1. Se reconstruyó el cuerpo original con la extensión nativa y regex parametrizado, nuevo SHA `862e600207092dbf02618990010531148c007b16`, CI pendiente. [PR #54](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/54).
- [PR #55](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/55), SHA `cf0e9e02047d254e8d1b4d548d0a0c98eec624a8`, rama `codex/food-native-single-pending`: candidato acumulativo con corrección M1 equivalente a #54. Migración **051_native_food_single_pending.sql**: índice parcial único por comprador M1 en estados started/reserved/order_created/payment_created/review, restringido a pickup nativo. Si existen pendientes duplicados históricos, la migración bloquea el despliegue; requiere conciliación previa, no elimina pedidos. Mismo review ID sigue idempotente; diferentes revisiones se rechazan incluso con concurrencia de procesos. Recuperación incluye review como estado de conciliación. Inventario exacto: 51 migraciones M11, 122 total del manifiesto. 
- `expireUncommittedNativeFoodPickupLab` compensa intentos started/reserved anteriores a cualquier pedido M1 o pago M8, después de cinco minutos de inactividad, con lock comprador/clave, verificación por clave en M1, ausencia de ventana/claim/sesión y alcance del hold. Reejecución segura. Intentos con M1/M8 parcialmente comprometidos sin ventana permanecen bloqueados para conciliación, no se compensan automáticamente. Pruebas PostgreSQL añadidas para concurrencia, reserva única, siguiente compra tras resolución y recuperación preorden. CI pendiente. 
- F0.4 permanece abierto: confirmar CI #54–55, tratar pedido/pago comprometido sin ventana, conectar worker de recuperación e ingreso firmado y checkout al bot; extender checkout a personalizados y domicilio; aceptación con Stripe TEST real. No liberar stock de resultados inciertos. No migraciones aplicadas a Kali, no merge ni despliegue ni LIVE.

### Actualización posterior — PR #56 (14 de diciembre de 2026)

**Candidato acumulativo:** `d429e5d68fe246d023972862529663cf29d6503d`, rama `codex/food-native-committed-recovery`, [PR #56](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/56). 101 commits respecto a la base de Food; sin merge, despliegue ni autorización comercial. 19 incrementos técnicos (#37–44 y #46–56), 16 certificados hasta #53; no representa porcentaje de producto.
- #54, SHA `862e600207092dbf02618990010531148c007b16`: 6/8 + Pedidos PASS; [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49351555685) y [Chromium](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49351555962) en ejecución al corte.
- #55, SHA `cf0e9e02047d254e8d1b4d548d0a0c98eec624a8`: 7/8 + Pedidos PASS; [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49351572436) en ejecución. Ensayos migraciones PG16/18 PASS para ambos incrementos.
- #56: CI pendiente. Nuevo `repairCommittedNativeFoodPickupLab` y método explícito `repairCommitted` del adaptador nativo. Requiere identidad M4/M1, pedido M1 comprometido por clave original, snapshot V4, líneas congeladas y hash del carrito reconstruido del hold M6, vinculación sucursal, ausencia de claim/sesión/fence y vigencia suficiente. Reutiliza operación idempotente M8 y método hosted, recupera referencias M11 y persiste ventana con vencimiento original; no crea pedido M1, no vuelve a reservar inventario, no contacta Stripe. Gate adicional `TALA_TELEGRAM_NATIVE_FOOD_COMMITTED_RECOVERY_APPROVAL=I_APPROVE_ISOLATED_NATIVE_FOOD_COMMITTED_RECOVERY_ONLY` (no activado). Prueba de interrupción simulada tras commit local, punteros ausentes, titularidad, replay, stock y pago únicos y vencimiento intacto. No cubre recuperación automática de un hold ya vencido sin ventana ni resultado remoto incierto; esos casos requieren compensación/reconciliación específica.
- No hay nueva migración en #56; manifiesto conserva 51 M11 y 122 SQL totales. Las 050–051 aún no se aplican en Kali.
- Siguiente cierre indispensable: certificar #54–56; resolver intentos locales vencidos sin ventana sin fabricar evidencia; conectar receptor/worker de Stripe y checkout Telegram con guardas nativas; después checkout configurado y delivery, operaciones restaurante/repartidor y cierre financiero. Menú Inteligente conserva su línea base. No se activa LIVE ni comercio.
