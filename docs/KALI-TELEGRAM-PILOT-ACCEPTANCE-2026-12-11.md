# TALA EATS Food — Acta de aceptación operativa del piloto privado
**Fecha:** 2026-12-11 (America/Mexico_City).  
**Estado:** PICKUP_E2E_OBSERVED / DELIVERY_SETUP_PASS / COMMERCIAL_READY=false.  
**Rama:** feat/core-v2-unified · [PR #27 (draft)](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/27).  
**Código instalado y candidato certificado:** `769eab9bf0154126fc42a1d657d48b8aab1235bf`. Este documento no cambia el código ni el SHA instalado.

## 1. Alcance y calidad de la evidencia
El piloto Food usa Telegram (chat y Mini Apps) sobre el monolito modular Node.js, PostgreSQL 18, PM2 y los dominios existentes, incluido Dispatch Engine. No crear otro backend ni aplicaciones públicas separadas. Redis y Cloudflare forman parte de la infraestructura histórica; esta acta no acredita sus pruebas operativas específicas. WhatsApp, Ride, Market y Express quedan fuera de esta certificación.
- **PASS-CI:** verificación automatizada en GitHub, no equivale a ejecución física.
- **PASS-KALI:** salida de terminal compartida por el operador; no inspección remota independiente.
- **PASS-UI:** evidencia de pantalla del operador en Telegram; no prueba por sí sola el estado de todos los libros contables.
- **CONFIGURADO:** capacidad o permiso instalado; requiere prueba de uso.
- **PENDIENTE:** no hay evidencia suficiente para cerrar.
- **NO-GO:** comercio real, payouts y exposición pública no autorizados.

## 2. Hito histórico: primera compra simulada documentada
Fecha local 11-dic-2026, capturas aproximadamente 00:16–00:17. Identificador visible **#E07C18F1** (abreviado por la interfaz, no UUID completo). Modalidad **recoger en restaurante**, no entrega a domicilio. Historial 1, activos 0. Estado visible Entregado; mensaje «¡Recogida confirmada! 😊 El pedido de prueba está terminado. Gracias por probar TALA EATS.» y aviso de entorno privado sin cobros reales. Se observa «Pago de prueba conciliado».

| Concepto | MXN |
|---|---:|
| 5 órdenes de tacos al pastor (51.00 cada una) | 255.00 |
| Servicio 7% | 17.85 |
| Total mostrado | 272.85 |

Secuencia observada: pedido recibido → restaurante aceptó → preparación → listo para recoger → recogida confirmada → historial y notificación. PASS-UI para el ciclo de recogida en el piloto de un usuario. No atribuir el pedido a DEMO 01 sin prueba de la sucursal (el precio observado no lo acredita). No afirmar que el PIN, el stock, el asiento M3, M8 remoto o los reintentos fueron verificados por las capturas.

Regla económica prevista: restaurante 17%; servicio cliente 7% con máximo 25 MXN; propinas sin comisión; solo tarjeta en futura operación autorizada, sin efectivo ni cargo fijo adicional inicial. Para este ejemplo, comisión teórica 43.35, neto teórico restaurante 211.65, ingreso bruto plataforma 61.20 antes de costos e impuestos. No son ingresos reales ni saldos comprobados. El tope de servicio y otros casos financieros requieren validación de frontera y conciliación. Las capturas se conservan en la conversación del operador; aquí se transcribe evidencia sanitizada, sin adjuntar datos privados.

## 3. Certificación de código
Workflows push del SHA instalado, consultados en GitHub:
| Suite | Ejecución | Resultado |
|---|---|---|
| Telegram Food pilot | [48718323789](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48718323789) | PASS-CI |
| M11 integración de diez módulos | [48718323692](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48718323692) | PASS-CI |
| Core v2 Pedidos | [48718323695](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48718323695) | PASS-CI |
| RC3 preproducción | [48718324286](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48718324286) | PASS-CI; NO-GO comercial por diseño |

Referencias históricas: [5I.2 LAB](5I2-LAB-CERTIFICATION.md), [5I.3 LAB](5I3-LAB-ACCEPTANCE.md), [plan de despliegue](KALI-TELEGRAM-UNIFIED-DEPLOYMENT-READINESS.md). Los resultados anteriores conservan su alcance y SHA; no trasladar automáticamente pruebas de LAB a producción. Las pruebas de navegador con respuestas simuladas no sustituyen WebView físico ni operación independiente.

## 4. Inventario operativo reportado por el operador
| Área | Estado | Evidencia / límite |
|---|---|---|
| Checkout piloto y dependencias | PASS-KALI | SHA fijo anterior; Node 24.21.0, PM2 7.1.3; preflight y 85/85 pruebas Telegram reportadas |
| PostgreSQL LAB | PASS-KALI | PG18 local puerto 15465; 44 migraciones previas + 58 aplicadas = 102, diez DB TEST; no reseed; puertos stage/live fuera del alcance |
| Ensayo de recuperación | PASS-KALI | Cinco archivos previos restaurados en cluster desechable 15467; ensayo de upgrade 15468 con nueve huellas fixture conservadas. Backup inmediatamente anterior al upgrade: cinco dumps con SHA y schema comprobados, sin restore independiente aún |
| Historial DDL | PENDIENTE | Inventario presente, historial UNVERIFIED por diseño. Conservar journal del upgrade y reconciliar ledger/checksums; no reejecutar migraciones |
| Bot privado | PASS-KALI / PASS-UI | PM2 tala-eats-telegram online; Mini App loopback 18288; chat, cambio de perfil de prueba y recogida observados. Groq y puertos internos configurados; evaluación de IA pendiente |
| Catálogo | CONFIGURADO / PASS-UI parcial | 10 restaurantes DEMO, 100 productos preservados; cotización de compra observada; búsqueda, imágenes y variantes por probar en dispositivo |
| Identidad | PASS-UI parcial | Cuenta DEMO y vínculo de cliente; un tester autorizado. Otra cuenta no recibe respuesta según operador: compatible con allowlist; verificar denegación en logs seguros |
| Restaurante | PASS-UI / CONFIGURADO | Aceptar, preparar y cerrar recogida observado; actor DEMO autorizado como editor de diez tiendas para fotos; verificar upload físico y rechazo de tienda ajena |
| Finanzas, custom checkout, cupones, patrocinados, fotos, tracking | CONFIGURADO / PASS-CI según alcance | Flags LAB y adaptadores disponibles; no afirmar aceptación física de cada función |
| Panel administrativo | PASS-KALI parcial | MFA enrolado (ADMIN_ACCOUNT=READY, ADMIN_MFA=PASS reportados); PM2 tala-eats-admin-lab online; ADMIN_HTTP=PASS en 127.0.0.1:18451. Read-only; falta login real, snapshot autenticado, logout, rechazo sin sesión y revocación |
| Recursos | Observación | Bot 65.0 MB, admin 64.9 MB, host RAM 48.2% y CPU 23.9% en una muestra. No prueba capacidad bajo carga |
| Cobertura M7 | PASS-KALI | COVERAGE_INSIDE=PASS, COVERAGE_OUTSIDE=PASS, DELIVERY_SETUP=PASS; geocerca poligonal sintética, no límites comerciales ni ruta real |
| Sucursal para reparto | PASS-KALI | DEMO_BRANCH_DELIVERY=READY para DEMO 01; no habilitar todas automáticamente |
| Domicilio cifrado | PASS-KALI | CUSTOMER_PLACE=READY, LOCATION_ENCRYPTION=READY; destino ficticio del tester; no dirección personal |
| Repartidor | CONFIGURADO | Un perfil DEMO aprobado en inventario previo; presencia, heartbeat, ofertas y entrega pendientes |
| Worker logístico | PENDIENTE | No arrancado ni certificado en Kali; scope acotado de pedidos y repartidores, no escaneo global |
| Stripe remoto TEST | PENDIENTE | Checkout remoto deshabilitado; cero checkouts verificados en inventario previo. Pago offline sintético no equivale a Stripe TEST remoto |
| Comercio | NO-GO | COMMERCIAL_READY=false; sin cargos reales, liquidaciones, retiros, ni apertura pública |

No exponer panel admin: material de enrolamiento MFA fue compartido accidentalmente en la conversación; tratarlo como comprometido, no reproducirlo. Rotación del TOTP y revocación de sesiones pendientes antes de cualquier acceso fuera de loopback. El operador decidió posponer la rotación en LAB privado. No almacenar credenciales, tokens, env, dumps ni PII en Git.

## 5. Pendientes y orden de certificación

### P0 — Cerrar recogida y preparar compra a domicilio
- [ ] Consultar de forma read-only el pedido abreviado #E07C18F1, comprobar coincidencia única, estados finales, líneas, total en centavos, reservas/consumos M1/M6, pago sintético M8 y journal M3 balanceado si corresponde. Registrar únicamente resultados agregados.
- [ ] Probar cotización de reparto en DEMO 01, elegir DEMO Domicilio 01, validar cobertura y tarifa canónica, revisar confirmación expirable, cancelar/revisar si cambian precio, stock o domicilio. Probar cotización fuera de cobertura y sin permiso.
- [ ] No crear múltiples pedidos sin necesidad; una compra offline de reparto es útil como prueba de checkout aislada, **no** alimenta automáticamente el worker verificado.
- [ ] Revisar configuración de tarifa sintética: si se activa distancia, exigir origen de sucursal válido y ruta sintética autorizada; la geocerca sola no verifica ruta ni GPS.

### P0 — Stripe TEST verificado y despacho
- [ ] Autorizar por separado ejecución remota **TEST**, no LIVE. Revisar checkout existente y sus gates, canal de retorno/ingress, firma y conciliación de evidencia remota; usar credenciales TEST privadas, nunca reales ni en Git. Registrar un único pedido delivery de prueba con pago verificado.
- [ ] M11 `verified-dispatch-worker-lab.ts` y `stripe-test-dispatch-lab.ts` exigen fulfillment=delivery, payment_method=stripe, status=ready, payment_status=paid, intent state=verified, M8 provider=stripe_test y FundsConfirmed.v1 conciliado; rechazan devoluciones/estados inciertos. No falsificar estados, hechos o firmas para saltar los gates.
- [ ] Preparación por restaurante; lista de pedidos y repartidores acotada a UUID reales de fixtures; claves de eventos compatibles con productores existentes, pepper de M4 preservado; nunca generar claves distintas que invaliden eventos ni arrancar worker global.
- [ ] Worker PM2 separado, una instancia, ciclo y advisory lock, reinicio seguro, observabilidad y rechazo de scope ajeno. Confirmar oferta única; no asignación automática sin aceptación.
- [ ] Repartidor online con presencia reciente, acepta oferta, recoge, tracking con consentimiento, PIN de entrega y límite de intentos, entrega terminal, notificación e historial. Reintentos, expiración/rechazo de oferta, caída del worker y recuperación sin duplicados. Verificar M1/M2/M6/M8/M11 y cierre M3.
- [ ] GPS/OSRM físico, ETA, tarifa y cobertura comercial son pruebas separadas; no declarar validados por datos sintéticos.

### P0 — Finanzas, seguridad y recuperación
- [ ] Stripe TEST: webhook firmado, lectura remota, amount/currency/order/customer exactos, deduplicación, eventos fuera de orden, rechazo de firma incorrecta, pago fallido/cancelado, expiración y estados inciertos. Reembolso total/parcial y reversión contable, stock y cupón cuando corresponda.
- [ ] Política 17%, 7% con tope 25 MXN, propinas 0% comisión; casos de frontera, redondeo, promociones, costo de reparto y conciliación de partidas por pedido. Stripe Connect TEST, onboarding, separación de fondos y conciliación sin payouts reales.
- [ ] Panel privado: MFA login/logout, snapshot autorizado, 401/403 sin sesión, sesiones revocadas, CSRF/origin/cookie; rotación de secreto comprometido, auditoría. Separar panel LAB de panel comercial.
- [ ] Nuevo backup consistente de diez DB, configuración y medios en mantenimiento autorizado; restore independiente y rollback probado. Documentar ledger DDL, permisos mínimos, restart/recovery PM2, monitoreo, TLS/túnel, salud y alertas. No subir backup a GitHub.
- [ ] Pruebas de carga y concurrencia (stock, pedidos, pagos, cupones), fallos de red y proveedor, límites de recursos, privacidad, seguridad de archivos y rate limits.

### P1 — Operación multiusuario y calidad de producto
- [ ] Beta cerrada con al menos dos cuentas cliente y cuentas independientes restaurante/repartidor/admin; aislamiento de sesión, identidad, carrito, pedidos, direcciones, fotos, permisos y eventos. No eliminar allowlist ni ampliar roles compartidos sin revisar gates de tester único. Afiliación y aprobación segura; revocar acceso. Beta abierta posterior requiere autorización.
- [ ] Conversación humana, contexto persistente, cambios de rol según permiso, búsqueda natural, productos y modificadores, presupuesto, carrito, errores y recuperación; respuestas sin invenciones de stock/precios/pagos. Evaluar prompts y fallos de Groq.
- [ ] WebView Android e iOS físico: catálogo visual, categorías, checkout recogida/delivery, personalizaciones, cupones, estados, carga JPEG/PNG/WebP, accesibilidad, contraste, navegación, mensajes, rendimiento. Evitar declarar HEIC certificado.
- [ ] Beneficios Crece: inventariar los 27 por contrato existente; matriz de implementación, pruebas positivas/negativas, criterios de aceptación de cada beneficio; no contar todos por tener M3 desplegado.
- [ ] Membresías Ads Plus/Premium, descuento afiliado, patrocinio 6–10 según disponibilidad, elegibilidad, vigencia, cancelación, facturación TEST, etiqueta y separación del orden orgánico; no vender anuncios en LAB. Tarifas comerciales finales sujetas a aprobación.
- [ ] Gestión empresarial: afiliaciones, horarios, stock, fotos, soporte, incidencias, reclamaciones, cancelaciones, estadísticas y auditoría. Reusar módulos existentes; no duplicar dominios.

### P2 — Beta y lanzamiento
- [ ] Aceptación física de los tres roles con usuarios distintos, cohortes controladas y comercio simulado, seguimiento de errores y satisfacción.
- [ ] Validar demanda, restaurantes participantes, economía unitaria después de costos e impuestos, remuneración de repartidores, soporte, obligaciones legales y privacidad.
- [ ] Checklist GO/NO-GO con evidencias fechadas, autorización explícita de operación comercial, pagos LIVE y liquidaciones por separado. No pasar a Ride/Market/Express o WhatsApp antes de consolidar Food.

## 6. Próximo paso operativo
Primero realizar consulta read-only y validar cotización a domicilio; después confirmar el flujo remoto TEST autorizado para obtener el único pedido elegible del worker. No hacer checkout, migración, restart, flags de comercio ni modificar datos para crear pruebas ficticias de pago. Mantener el runtime instalado fijado al SHA funcional. Cada caso cerrado debe añadir fecha, SHA, entorno, resultado y evidencia sanitizada a esta acta, sin borrar los fallos previos.

**Decisión vigente:** `PRIVATE_PICKUP_UI_PASS / DELIVERY_SETUP_PASS / DISPATCH_PENDING / REMOTE_STRIPE_TEST_PENDING / NO_GO_LIVE`.


## 7. Auditoría de recogida — preparación
Se añadió [`scripts/telegram-kali-pickup-audit-readonly.mjs`](../scripts/telegram-kali-pickup-audit-readonly.mjs) en b38c8e8104cb7ea3149f6e2bdb1aee56caacaeeb. Solo lee cinco DB PG18 TEST de 15465, verifica pedido abreviado único, líneas congeladas y política v4, evento terminal, enlace M11, pago y hecho M8, reserva M6 y journal M3 si existe. No prueba delta histórico M1 ni certificado de proveedor remoto. Pendiente ejecutar en Kali y registrar salida; no contabiliza ni altera estados.

**Precisión del gate de despacho:** el simulador offline usa el adaptador Stripe TEST con transporte local y referencias `pi_TalaOffline...` / `evt_TalaOffline...`. El gate `verifyStripeDelivery` comprueba hechos M8 locales, no consulta al proveedor ni discrimina por sí solo ese prefijo. Por tanto puede admitir evidencia sintética dentro de LAB si el resto de condiciones coincide. No considerar una oferta o entrega así producida como prueba remota Stripe TEST. Certificar el flujo offline y el remoto por separado, sin fabricar evidencia ni activar comercio. La recomendación de obtener evidencia remota antes de certificar despacho remoto sigue vigente.


## 8. Resultado de auditoría real reportado — 2026-12-11 10:42 CST
SHA instalado 769eab9, auditor b38c8e8. El operador ejecutó el auditor con prefijo E07C18F1. Cinco DB en solo lectura, coincidencia única, M1 delivered/paid, líneas congeladas, pricing v4, evento terminal único, M11 intent verified, M8 pago coincidente y hecho FundsConfirmed único, sin reembolsos activos, M6 hold confirmado y descuento de stock: PASS. Importes en centavos: items 25500, servicio 1785, comisión 4335, restaurante 21165, plataforma 6120, total 27285. Origen M8 SYNTHETIC_OFFLINE, no certifica Stripe remoto. Delta histórico M1 no verificado independientemente. Eventos por estado awaiting_payment:1, confirmed:1, delivered:1, preparing:1, ready:3, received:1; el conteo agrupa también eventos sin transición de estado (p. ej. emisión PIN), por lo que no implica tres transiciones a ready; verificar evento específico y PIN consumido. M3_JOURNAL_COUNT=0; M3_JOURNAL=PENDING_NOT_POSTED; PICKUP_AUDIT=CORE_PASS_M3_PENDING. NO-GO comercial.

### Hallazgo y preparación de remediación
En el SHA funcional `finishTelegramDigitalPickupLab` valida la evidencia M8/M6 y llama a `finishLabDigitalPickup`; el último confirma PIN y outbox `order.digital_pickup.delivered.test`, no contabiliza; retorna `settlementPerformed:false`. El consumidor de entrega existente exige fulfillment=delivery y evidencia de conductor, por lo que no debe usarse para simular la recogida. El flujo ordinario de conciliación Stripe TEST no llama al registro held M3 de cupones si no hay cupón. Brecha de integración contable digital pickup, no motivo para repetir compra ni alterar M1/M8.
Se añadió [ensayo read-only de recuperación held](../modules/integration/scripts/pickup-held-recovery-preview.ts), commit 3aa05f311d731e2e73329049ca20fbe353b23692. Reutiliza validación v4 y `proposeHeldAllocation` de M3, exige PIN consumido/outbox coincidente, pago exclusivamente sintético, vínculo y reserva confirmados, ausencia de reembolso/fence y no reversión. Pendiente ejecutar preview; sin escritura. Próxima fase: probar integración de posting idempotente con `recordLabHeldAllocation`, clave determinista, revisión de concurrencia y reintentos, autorizar recuperación acotada LAB; integrar al flujo futuro con recuperación durable tras fallo parcial y pruebas negativas. No modificar balances disponibles, no publicar evidencia remota ni ejecutar payout.

### Preview aprobado por operador — 2026-12-11 10:45 CST
FIVE_DATABASES_READONLY=PASS, M1_FROZEN_PRICING=PASS, M1_PIN_AND_OUTBOX_PROOF=PASS, M11_LINK=PASS, M8_OFFLINE_PROOF=PASS, M6_HOLD=PASS, M3_EXISTING_JOURNALS=0, M3_CANONICAL_PROPOSAL=PASS. Líneas canónicas en centavos: asset.external_clearing_pending debit 27285; liability.merchant_pending credit 21165; liability.platform_pending credit 6120. M3_PREVIEW=READY_FOR_REVIEW, M3_WRITES=0, COMMERCIAL_READY=false. El commit 2403bc66a8027be7ff67107cf367d0609275eb29 añade modo explícito --apply solo para E07C18F1, con aprobación sintética, PG18 local, comprobación de conexiones LAB drenadas y nueva verificación de evidencia, escritura exclusivamente mediante recordLabHeldAllocation en M3, misma clave al reintentar y comprobación de journal único. Ejecutar en ventana de mantenimiento con bot/admin detenidos y sin otros procesos escritores; restaurar procesos después. El modo por defecto sigue en lectura. Aplicación e integración automática para futuras compras aún pendientes de evidencia; no hay payout ni Stripe remoto.

### Recuperación aplicada y auditada — 2026-12-11 10:47 CST
Operador ejecutó 2403bc66 en mantenimiento privado; bot y admin detenidos, LAB_CONNECTIONS_DRAINED=PASS. Pruebas de origen M1/M6/M8/M11 y PIN/outbox PASS, M3_HELD_ALLOCATION=POSTED, M3_IDEMPOTENT_REPLAY=PASS, M3_JOURNAL_UNIQUE_AND_MATCHED=PASS, M3_RECOVERY=PASS. Auditor posterior b38c8e8: M3_JOURNAL_COUNT=1, M3_JOURNAL_BALANCED=PASS, PICKUP_AUDIT=CORE_AND_JOURNAL_PASS; resto de checks de core PASS. Total 27285 centavos, restaurante 21165, plataforma 6120. Origen SYNTHETIC_OFFLINE, REMOTE_STRIPE_TEST=NOT_CERTIFIED, PAYOUTS=DISABLED, COMMERCIAL_READY=false. Ambos procesos PM2 reiniciados y online en la salida; salud HTTP posterior aún por comprobar. Delta histórico M1 no verificado independientemente. Cierre del pedido histórico aprobado según terminal compartida, no inspección independiente. La integración automática de futuras recogidas y recuperación durable ante fallos parciales siguen pendientes; no generalizar el PASS del pedido a todo M3 ni a producción.

### Candidato de integración automática — no desplegado
Commits ff4f961 (adaptador de prueba digital pickup→held M3), 11fcda9 (hook posterior a handoff confirmado, gate explícito `TALA_TELEGRAM_PICKUP_HELD_APPROVAL=I_APPROVE_SYNTHETIC_DIGITAL_PICKUP_HELD_ONLY`), b3adda7 (regresiones de permisos, flags y DB local). Solo política v4 ordinaria, evidencia de PIN/outbox, enlace de sucursal, reserva y referencias offline, sin reembolsos ni reversión. Clave de journal coincide con recuperación del pedido histórico. Cupón u otras políticas se mantienen en revisión separada, no se duplican. Error de contabilización posterior a M1 devuelve pending_retry, no reabre pedido ni repite PIN; evidencia de outbox persistida. Aún no existe un worker automático de reintentos de recogida; implementar y probar recuperación durable, caso exitoso, replay concurrente y fallo parcial con DB reales. Pruebas nuevas de guard no equivalen a certificación E2E. No activar flag en Kali hasta CI y aceptación. SHA desplegado sigue 769eab9. No GO LIVE.

### Candidato de reintento automático y ampliación DB — 2026-12-11
CI del candidato f70e407: cuatro workflows push PASS ([Telegram](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48829279968), [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48829280002), [Pedidos](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48829279939), [RC3](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48829279928)). Este PASS antecede al nuevo worker y no certifica las pruebas ampliadas.
Commits 39cdbfb (retry privado con outbox M1 y marcador journal M3), 259f635 (ciclo de vida del bot, abort y espera antes de cerrar pools), 067683c/c1e7e2d (prueba DB existente RC9 ampliada: M3 indisponible, handoff no reabierto, retry desde outbox con scheduler y abort, replay concurrente, siguiente compra con posting inmediato, stock y partida doble), a8b6d25 (métricas distinguen posting y replay). No se añade DDL ni otro proceso PM2. Escaneo keyset cíclico de máximo 10 pedidos por tick, restringido al actor merchant DEMO activo, membresía activa y evento original; journal presente se omite sin declararlo auditado. Un advisory lock para scheduler y otro por pedido; el reinicio vuelve a explorar el outbox. Reintentos solo para v4 ordinaria y evidencia offline, no coupons o remoto; sin global scan ni payouts. Los errores se registran sin IDs ni secretos. Nuevo gate TALA_TELEGRAM_PICKUP_RETRY_APPROVAL=I_APPROVE_PRIVATE_DEMO_PICKUP_RETRY_ONLY y TALA_WORKER_LOOP_APPROVAL=I_APPROVE_SYNTHETIC_WORKER_LOOP_ONLY, además de los guards previos y un tester. Candidato funcional a8b6d253a5ae51a2cd781f9dcd4fecc31ed37145; CI nuevo pendiente al registrar. Aún no desplegar/activar flags ni declarar cierre; comprobar CI, WebView físico, journal automático, recuperación y salud tras restart. SHA instalado sigue 769eab9. NO-GO LIVE.

### Certificación CI de automatización financiera — 2026-12-11
Candidato funcional `a8b6d253a5ae51a2cd781f9dcd4fecc31ed37145`: workflows push [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48830686674), [Telegram](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48830686672), [Pedidos](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48830686651), [RC3](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48830686660) 4/4 PASS. Job M11 150143967447 inspeccionado: suite integración 117/117, cero fallos y cero omitidas; caso RC9 ampliado PASS (10842 ms), guard tests PASS, log esperado TELEGRAM_PICKUP_HELD_RETRY_REQUIRED durante fallo inyectado. Telegram job 150143967704 85/85, cero omitidas/fallos; Chromium y WebKit TALA_UX_BROWSER_PASS. Ensayos upgrade PG16/18 PASS, no son pruebas de automatización financiera en PG18: el job compuesto usa PG16. El commit documental faa451b también 4/4 PASS. Estado PICKUP_HELD_AUTOMATION_CI_PASS / KALI_ACCEPTANCE_PENDING / NO_GO_LIVE. Falta instalar SHA fijo, preservar configuración y datos, probar segunda recogida física sin cupón y auditar journal automático, verificar salud y retry en Kali. No cambiar DDL, no reseed, no activar Stripe remoto, no fusionar PR. Tres pruebas omitidas de la suite M1/M2 de 230 no pertenecen a las 117 pruebas M11; no afirmar cero omitidas global.

### Despliegue de automatización financiera en Kali — 2026-12-11 11:14 CST
Terminal del operador: checkout anterior 769eab9 actualizado a `a8b6d253a5ae51a2cd781f9dcd4fecc31ed37145`; mantenimiento bot/admin, 85/85 tests Telegram PASS, cero fallos/omitidas, catálogo read-only READY (10 restaurantes, quote configured), reinicio ambos procesos. Dos conexiones HTTP iniciales fallaron durante arranque; reintentos MINIAPP_HTTP=PASS y ADMIN_HTTP=PASS. FINANCE_RETRY_WORKER=PASS verifica exactamente un advisory lock del scheduler en PG LAB; no certifica todavía un ciclo de posting de una nueva compra. PM2 ambos online (bot 65.0 MB, admin 64.9 MB; host RAM 49.1%, CPU 26.6% en muestra de arranque). DEPLOYED_SHA=a8b6d25, FINANCE_AUTOMATION_DEPLOYMENT=PASS, COMMERCIAL_READY=false. No rollback reportado, sin migraciones/reseed ni nuevos paquetes. Evidencia de terminal compartida, no inspección remota independiente. Estado PICKUP_HELD_AUTOMATION_CI_PASS / KALI_DEPLOYMENT_PASS / PHYSICAL_AUTOMATIC_PICKUP_PENDING. Próximo paso: nueva compra ordinaria sin cupón, pago sintético, recogida PIN, auditoría read-only del nuevo prefijo y comprobación de un asiento M3 sin recuperación manual. No certificar Stripe remoto, delivery ni disponibilidad bajo carga.

### Segunda recogida física en Telegram — 2026-12-11 11:23–11:25 CST
PASS-UI reportado por operador con dos capturas: pedido #28E7EFDB entregado, pago de prueba conciliado, modalidad recogida, 6 órdenes de tacos de birria, productos 39600 centavos, servicio 2500 (7% calculado 2772, tope aplicado), total 42100. Historial 2, activos 0; timeline recibido, aceptado, preparación, listo, recogida confirmada. Pantalla financiera restaurante: DEMO 02 retenido 32868, DEMO 07 retenido 21165, ocho restantes 0; total retenido 54033, disponible 0. Compatible con posting automático sin recuperación manual reportada. Comisión teórica del segundo pedido 6732, plataforma 9232; acumulado de ambos pedidos 69385, restaurante 54033, plataforma teórica 15352. No son fondos reales ni ingresos disponibles. Falta auditoría read-only del nuevo prefijo #28E7EFDB y replay preview para comprobar journal único, partida doble, identidad de pago offline, PIN/outbox, reserva y clave determinista. La UI no distingue hook inmediato de retry worker. No ejecutar --apply para esta prueba. Estado PHYSICAL_AUTOMATIC_PICKUP_UI_PASS / DB_AUDIT_PENDING / NO_GO_LIVE.
