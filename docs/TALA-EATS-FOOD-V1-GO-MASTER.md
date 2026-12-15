# TALA EATS Food V1.0 — Tablero maestro y evidencia GO
Corte: 15 diciembre 2026, sesión posterior a las 00:43 CST. Estado: **NO-GO comercial**. Candidato acumulativo de laboratorio; PR apilados en borrador, no fusionados. Este documento distingue código, pruebas CI, certificación integral y despliegue. No sustituye el manifiesto de migraciones ni autoriza operación.

## Alcance y arquitectura
Telegram chat-first, roles cliente/restaurante/repartidor, Mini Apps auxiliares; reutilizar Node.js, PostgreSQL, Redis, PM2/Kali. No N8N, aplicaciones nuevas, efectivo, LIVE ni payouts. Stripe Checkout/Connect, tarjeta únicamente. Política V4: comisión restaurante 17%, cliente 7% con tope 2500 centavos MXN, propina sin comisión. Tarifa de distancia LAB asignada al conductor; falta validar tarifa comercial, ruta vial y ETA. Los cupones LAB se financian con margen de plataforma sin alterar importe del restaurante. El candidato Menú Inteligente es independiente; no confundir sus pruebas con Food.

## Evidencia CI reciente
Cada PASS significa cuatro workflows satisfactorios para el SHA indicado: pedidos, Telegram, preproducción (NO-GO por diseño), integración M11 de diez módulos. No implica Stripe remoto certificado.
| PR | Función | SHA | Estado al corte |
|---|---|---|---|
| 70 | Un pendiente por comprador (pickup) | 9919bae | 4/4 PASS histórico |
| 71 | Recuperación de ventana custom | 4407c2d | 4/4 PASS histórico |
| 72 | Recuperación M1/M8 custom | 5af3861 | 4/4 PASS histórico |
| 73 | Expiración pre-M1 custom | 3f1c0ed | 4/4 PASS histórico |
| 74 | Compensación custom con referencias perdidas | 2abec33 | 4/4 PASS histórico |
| 75 | Mantenimiento pickup básico/custom | 7ce54cc | 4/4 PASS histórico |
| 76 | Cupón en Telegram | 5861f4f | 4/4 PASS histórico |
| 77 | Plan firmado delivery | 7b2bb74 | 4/4 PASS histórico |
| 78 | Reserva delivery M1/M6/M8 | 4ee60fa | 4/4 PASS histórico |
| 79 | Ventana de Checkout delivery | 83f40c3 | 4/4 PASS histórico |
| 80 | Recuperación delivery | 4e443f6 | 4/4 PASS histórico |
| [81](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/81) | Compensación delivery no emitido | a717f90 | 4/4 PASS verificado; M11 [49455027294](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49455027294) |
| [82](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/82) | Mantenimiento local delivery | 52088d7 | 4/4 PASS verificado; M11 [49455356466](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49455356466) |
| [83](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/83) | Runtime mantenimiento delivery | e93df1e | 4/4 PASS verificado; M11 [49456257915](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49456257915) |
| [84](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/84) | Inbox firmado delivery, rechazo de ACK sin consumidor | 4c6353d | 4/4 PASS verificado; M11 [49457121141](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49457121141) |
| [85](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/85) | Conciliación delivery pagado/vencido | b0d5f1f | 4/4 PASS verificado; M11 [49459664141](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49459664141) |
| [86](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/86) | Worker y receptor delivery | 0904450 | 4/4 PASS verificado; M11 [49469081466](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49469081466) |
| [87](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/87) | Emisor host-only de enlace delivery, claim y retry | b1647458 | 3/4 PASS; M11 [49472990600](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49472990600) FAIL, TS1005/TS1135 en telegram-hosted-session-lab.ts |
| 87 corrección | Restaurar literal SQL y gate de autorización delivery en ejecutor compartido | d6c2870 | Sustituido por de5e0183; ejecuciones canceladas por nuevo commit |
| 87 certificado | Emisor corregido y tablero | de5e0183 | 4/4 PASS verificado: [Pedidos](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49475349416), [Telegram](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49475349415), [Preproducción](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49475349561), [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49475349394) |

Conteo del tablero al PR86: 49/49 incrementos (100% de los registrados), no avance comercial. Al PR87: 50/50 (100%) de incrementos contabilizados, incluido SHA de5e0183 con 4/4 PASS; no implica GO comercial. Los PR previos 38–69 se contabilizan según tablero histórico, no se reconsultaron individualmente en este corte. 127 migraciones previstas, incluida M11 056; aplicar únicamente manifiesto revisado sobre DB TEST y respaldo verificado.

## Inventario de componentes y recorridos
| Componente | Evidencia/archivo | Estado y límite |
|---|---|---|
| Identidad y consentimiento | telegram-native-identity-runtime.mjs, telegram-contact-registration-lab.mjs, telegram-pg-state.mjs | LAB privado; tester y roles autenticados, sin alta comercial |
| Catálogo y carrito | src/modules/telegram/native-food-entry.mjs, native-food-modifiers.mjs; catalog-checkout-lab.ts | Búsqueda y carrito, revisión, variantes, personalizaciones pickup y cupones; falta aceptación comercial |
| Precio/distancia | src/modules/orders/pricing.ts; delivery-tariff-lab.ts, telegram-native-food-delivery-preview-lab.ts | V4, cobertura/propiedad M7, firma y revalidación; destino ficticio, geodésica no ruta vial; checkout delivery básico sin propina/cupón/personalizaciones |
| Reserva durable | stripe-test-checkout-lab.ts, m1-extension/stripe-test-orders.ts, m6-extension/reservations.ts, m8-extension/hosted-method-lab.ts | M1 pendiente, M6 hold, M8 método; sin sesión remota |
| Ventana | owned-checkout-plan-lab.ts, hosted-window-lab.ts | Inmutable, hold 2400s y margen 300s, hash y vencimiento, recuperación canónica |
| Recogida | telegram-native-food-pickup-preparation-lab.ts, telegram-hosted-session-lab.ts, hosted-paid-reconcile-lab.ts, telegram-native-food-signed-inbox-lab.ts | Preparación, enlace TEST por host, recuperación, evidencia firmada y reconciliación en LAB, cupones; falta recorrido integrado remoto y operativo |
| Compensación | stripe-test-checkout-lab.ts, hosted-recovery-worker-lab.ts, migrations/050–056 | M11/M8 fence, cancelación M1, M6 restock, replay; PR82/83 PASS LAB |
| Inbox delivery | telegram-native-food-signed-inbox-lab.ts | Dominio HKDF/AAD independiente, firma, claim, hash y replay; PR84/86 PASS LAB; receptor y consumidor con aprobaciones explícitas |
| Conciliación delivery | hosted-paid-reconcile-lab.ts, stripe-test-orders.ts | Terminal pagado/vencido con firma y consulta independiente, sin POST; PR85/86 PASS LAB; emisor host-only PR87 4/4 PASS LAB reutiliza claim, ventana y clave Stripe; candidato de conexión chat implementado en rama codex/food-delivery-chat-checkout; CI y remoto pendientes. |
| Restaurante | adapters de lifecycle y Telegram; pruebas existentes M1/M11 | Funciones LAB previas; certificar rol y comanda, confirmar, preparar, listo, entregar |
| Repartidor | M2 dispatch, presencia, M7 ubicación, entrega PIN | Funciones LAB previas; certificar oferta, aceptación exclusiva, GPS/privacidad, PIN y excepciones |
| Finanzas/posventa | M3, M8, finance, M5/M10 outbox, completed-digital-pickup-finance-lab.ts | Contabilidad LAB y asignación held; certificar delivery/recogida, reembolso, comprobante, conciliación y liquidación TEST; payouts deshabilitados |
| Infraestructura | deploy/kali-telegram-bot.sh, docs/KALI-TELEGRAM-UNIFIED-DEPLOYMENT-READINESS.md | Backup/restore de laboratorio previo; no desplegar candidato sin aprobación y verificación |

## Prioridades GO
P0.1 correcciones históricas PASS. P0.2 recuperación/compensación pickup PASS LAB. P0.3 recogida: certificar recorrido completo. P0.4 domicilio: worker/receptor PR86 PASS; emisor host-only PR87 PASS LAB con claim durable, conexión al chat candidata en revisión; falta CI y certificación remota. No emitir enlace sin consumidor seguro. P0.5 restaurante: identidad y operación pagada. P0.6 repartidor: asignación, entrega/PIN, recuperación. P0.7 finanzas/posventa: balance, comprobante, reembolsos e idempotencia. P0.8 Stripe TEST remoto y tarifas de producción aprobadas. P0.9 auditoría final, migraciones, rollback y despliegue autorizado.
 
## Gate de cierre
Exigir CI del SHA candidato, PG16/18, pruebas de aislamiento por comprador/roles, duplicados y fallos entre commits, pago tardío o incierto nunca cancelado por ausencia de respuesta, verificación remota Stripe TEST independiente, inventario y contabilidad exactamente una vez; recorrido Telegram de inicio a fin (recogida y domicilio), evidencias con fecha/entorno/orden anonimizada, no secretos. No aprobar GO mientras haya cualquiera de los recorridos pendientes. No merge, despliegue, LIVE, transferencias ni payouts por esta documentación.

## Matriz de aceptación G1–G7 (cierre operativo)
Base funcional: 1661f4e, 4/4 PASS [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49478173147). 50/50 históricos; los siete gates son independientes de ese porcentaje.
| Gate | Evidencia disponible | Criterio de salida aún pendiente |
|---|---|---|
| G1 Cliente/Telegram | Identidad privada, catálogo, carrito, cotizaciones firmadas pickup y delivery; candidato chat delivery | Registro y consentimiento comercial, recorrido integrado con variantes, descuentos y propinas; recuperación y aislamiento |
| G2 Pagos | PR87 4/4 LAB; candidato nuevo conecta reserva M1/M6/M8, ventana, enlace y recuperación mediante puerto autenticado | CI candidato, Stripe TEST remoto y webhook firmado con pago exitoso/vencido/rechazado, duplicados, conciliación y Connect TEST |
| G3 Restaurante/recogida | M1/M11 lifecycle y stock LAB | Compra Telegram completa, comanda pagada, autorización de restaurante, preparación, listo, recogida, notificación y cierre |
| G4 Domicilio/repartidor | Cotización sintética, reserva, recuperación, inbox/worker; candidato chat para pedido básico | Dirección/route/ETA/tarifa comercial, personalizaciones y propinas, asignación exclusiva, GPS, PIN, incidencias y cierre |
| G5 Finanzas/posventa | V4, M3 journal held, M8 y pruebas pickup LAB | Conciliar ambos recorridos, comprobantes, reembolso total/parcial, Connect TEST; no payouts LIVE |
| G6 Seguridad/infraestructura | CI M11 con rehearsals PG16/18, gates de laboratorio | Candidato completo, aislamiento, fallos de red/reinicio, manifiesto, respaldo/restore/rollback y PM2/Redis |
| G7 GO | Tablero histórico 50/50 | Congelar SHA, aprobar G1–G6 y demostrar ambos recorridos con evidencias remotas y ensayo Kali autorizado |
 
### Candidato chat delivery básico
Cambios en src/modules/telegram/native-food-entry.mjs, modules/integration/adapters/telegram-native-identity-runtime.mjs y tests/telegram-native-food-entry.test.mjs. Aprobación específica TALA_TELEGRAM_NATIVE_FOOD_DELIVERY_CHAT_CHECKOUT_APPROVAL=I_APPROVE_ISOLATED_NATIVE_DELIVERY_CHAT_CHECKOUT_ONLY, exige LAB aislado, worker/inbox firmado, mantenimiento, plan, ventana y recuperación habilitados. Recupera antes de reservar; solo cotización firmada vigente con tarifa distance-lab y sin personalizaciones; validación de vínculo Stripe TEST y monto; preserva carrito en fallo incierto, sin afirmar pago. Pruebas de puerto simulado cubren ausencia de confirmación, gates LIVE/payouts, URL ajena, respuesta perdida/replay y grupo no autorizado. No equivale a prueba remota ni certificación de toda la operación. Candidato pendiente CI; no merge/deploy ni cambios en lógica Menú Inteligente.

### Candidato G3/G4 — continuidad del mismo pedido Hosted
PR88 (384c2629): Pedidos, Telegram y Preproducción PASS; M11 [49481940494](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49481940494) en ejecución al corte. No contabilizar como cuarto PASS hasta verificar.
Nuevo candidato 327f3cc en codex/food-hosted-delivery-handoff: amplía la prueba PostgreSQL existente del pedido native delivery reconciliado por webhook firmado y consulta Stripe simulada. Verifica rechazo de operación antes de pago, visibilidad de comanda por restaurante autorizado y aislamiento de otro restaurante, transición confirmado/preparando/listo, oferta M2 concurrente exclusiva, aceptación idempotente, recogida y tránsito, PIN propiedad del comprador, rechazo de PIN erróneo, entrega idempotente, un evento terminal y stock sin doble débito. Reutiliza los adaptadores Telegram existentes. Prueba pendiente CI, no certificación remota. G3/G4 siguen abiertos hasta completar sus criterios; G5 cierre contable y comprobante del mismo pedido siguen pendientes. Sin migración, merge, despliegue, LIVE ni payouts.

### Actualización CI y candidato G5 — 15 diciembre 2026
- PR88, SHA 384c2629: 4/4 PASS verificado. M11 [49481940494](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49481940494). Total histórico hasta PR88: 51/51 incrementos contabilizados.
- PR89, SHA 20ea3357: 3/4 PASS; M11 [49483495309](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49483495309) FAIL en typecheck TS2339 (respuesta aceptación/rechazo de oferta). PG16/18 rehearse PASS. Corrección 60b3c8e verifica explícitamente rama de aceptación y versión antes de avanzar. CI nuevo pendiente.
- Candidato G5, SHA 6149bc8: prueba de recibo propio y denegación a otro comprador, cierre M3 del mismo pedido Hosted, claim del conductor, replay de journal/claim, entrega M5/M10, auditoría cruzada con total 7245, restaurante 2905, repartidor 3500, plataforma 840 (centavos MXN), ningún efectivo ni saldo disponible para retiro. Transporte Stripe sintético; sin conciliación bancaria, cargo de procesador ni reembolso remoto certificado. CI pendiente.
- Contabilización: 51/53 incrementos incluyendo candidatos PR89 y G5; no equivale al porcentaje de aceptación comercial. Siete gates permanecen abiertos hasta evidencia integral, sin migraciones nuevas, merge, LIVE, payouts ni despliegue. Próximos: certificación del candidato, reembolsos y Stripe TEST remoto, recorridos chat reales y ensayo Kali.

### Verificación CI 01:31 CST
PR89 corregido 60b3c8e: 4/4 PASS, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49486703991). PR90 0790b59: 3/4 PASS, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49486823948) FAIL TS2353 en typecheck (satisfies IssuerKeys aplicado al objeto completo). Corrección 135038d separa el tipo de keys de la configuración downstream; pendiente CI. Conteo histórico 52/53, no certificación comercial. No se ejecutó el nuevo cierre financiero debido al error de compilación; no marcar G5 PASS.

### G1/G5 — candidato consulta nativa de pedido y comprobante
Nuevo puerto read-only `telegram-native-food-order-read-lab.ts` conectado a `telegram-native-identity-runtime.mjs` y `native-food-entry.mjs`. Aprobación explícita `TALA_TELEGRAM_NATIVE_FOOD_ORDER_READ_APPROVAL=I_APPROVE_ISOLATED_NATIVE_FOOD_ORDER_READ_ONLY`, sin LIVE/payouts, DB TEST loopback, sesión nativa, rol cliente, vinculación M4/M1, prefijos de checkout Food y modalidad pickup/delivery. Comandos conversacionales «Mi pedido», «Dónde está mi pedido», «Mi comprobante» y referencia de ocho hex; no consulta ni modifica mesa. No se afirma pago pendiente, se verifica M11/M6/M8 antes de mostrar pagado, comprobante final protegido tras entrega o cancelación con reembolso confirmado; no expone reparto interno, credenciales o PIN. Pruebas chat y PostgreSQL del mismo pedido, aislamiento extranjero y modalidad incorrecta; CI pendiente. Sin nuevas migraciones. El reembolso remoto, parcial y posventa posterior a entrega siguen sin certificación. Candidatos acumulados 52/54; no equivale a GO.

### G5 — 15 diciembre 2026, cierre incremental de finanzas y candidato reembolso
PR90 SHA 1dab69b: 4/4 PASS, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49488856838), incluye comprobante, M3 allocation/driver claim, M5/M10 y conciliación del mismo pedido Hosted entregado. PR91 SHA cb5509d: 3/4 PASS, [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49489117612) en ejecución al corte. Nuevo candidato `codex/food-native-full-refund`: receptor firmado de reembolso total nativo en el listener TEST existente, independiente de mesa, mapeo M8/intent Hosted, fence M1 obligatorio, flag TALA_HOSTED_NATIVE_FOOD_REFUND_APPROVAL=I_APPROVE_ISOLATED_NATIVE_FOOD_FULL_REFUND_ONLY, sin LIVE ni payouts. Reutiliza conciliador y restitución existentes; prueba candidata de pedido pagado antes de preparación, rechazo de entrega completada, firma inválida, metadata ajena, replay y restauración de stock una vez. No crea ruta pública ni emite refund desde el chat. Prueba CI pendiente, transporte sintético; reembolsos parciales y posteriores a entrega siguen sujetos a diseño/operación manual y certificación, Stripe remoto no certificado. Conteo incremental 53/55 incluyendo PR91 y candidato refund. No GO comercial, no merge/deploy/migraciones adicionales.

### G5 — 15 diciembre 2026, certificación PR91 y prueba de recibo de reembolso
PR91 SHA cb5509d: 4/4 PASS [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49489117612). PR92 SHA dc43026: 3/4 PASS; [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49490751838) en ejecución al corte. Candidato `codex/food-refunded-receipt-proof`: exige pago Stripe TEST original, importe total, MXN, coincidencia de la operación de reembolso y hecho M8 terminal único, y reserva M6 liberada antes de presentar recibo reembolsado. Receptor full-refund rechaza importes parciales o divergentes antes de ingestión M8. Pruebas del mismo pedido con importe erróneo, estado previo sin restitución, recibo final propio y aislamiento de tercero/modalidad. CI pendiente; no se autoriza reembolso parcial o posentrega ni se afirma pago remoto. 54/56 incrementos contabilizados, sin migraciones nuevas. GO sigue bloqueado por certificación CI, recorridos remotos, personalizaciones/propinas/descuentos delivery, posventa y ensayo Kali. Sin merge, LIVE, payouts ni despliegue.
