# Programa comercial — Fundadores Tala Eats + Tala Eats Crece

**Inicio propuesto:** piloto de hasta 10 comercios en Tala, Jalisco.  
**Estado al 8/nov/2026:** propuesta comercial y LAB interno **no publicado**, sin aprobación de plazas, campañas, descuentos ni acciones LIVE. Core v2 mantiene NO-GO comercial (issue #20).  
**Arquitectura:** sigue siendo el **mismo monolito modular Node/PM2**; no se crea otro backend, servicio o clon en Kali.

## Propuesta de valor

> Tú te encargas de tu negocio. Tala Eats te ayuda a conseguir clientes, recibir pedidos, administrar tus ventas y entregar tus productos.

**Tala Eats Crece** es el quinto pilar del programa de beneficios: acompañamiento comercial, asesoría, mejores prácticas y recomendaciones sustentadas en datos verificables; no implica promesa de resultados. Complementa 1) identidad profesional, 2) difusión local, 3) operación digital, 4) finanzas transparentes.

La plataforma **no exige exclusividad**, no cobra alta ni mensualidad fija en el plan inicial propuesto, y los comercios pueden usar otros canales de venta. Se necesita aceptación de condiciones, términos de servicios, privacidad, reparto y conciliación antes del alta.

## Política económica sin sorpresas

| Concepto | Propuesta piloto |
| --- | --- |
| Alta de negocio | $0 MXN |
| Cuota mensual fija | $0 MXN |
| Comisión estándar a comercio | **17 %** sobre productos según versión de política en el pedido |
| Tarifa de servicio a cliente | **7 %** de productos, máximo **$25 MXN** por pedido nuevo v4, mostrada en checkout |
| Comisión sobre propinas | **0 %** |
| Envío | Según tarifa real aprobada y cotización del backend |
| Exclusividad | No obligatoria |
| Ventas garantizadas | **Ninguna** |

**No editar M1, M3 ni M8 para conceder descuentos** desde el panel Crece. Una promoción futura exige política por versión, aceptación del negocio, cálculo reproducible de centavos, auditoría, reintegro y reconciliación. Las políticas de pedidos anteriores no deben cambiar.

## Programa Fundadores — hasta 10 negocios

Propuesta sujeta a recursos del piloto:
1. Alta y configuración asistida del catálogo y horarios.
2. Hasta 10 fotografías originales de productos por negocio, con autorización para su publicación.
3. Hasta 30 días de presencia destacada de lanzamiento: reglas y cupos publicados, sin fabricar posición ni alcance.
4. Material QR y enlace público a tienda, solo cuando la URL oficial de clientes y publicación estén verificadas.
5. Capacitación práctica con pedidos, cancelaciones, inventario y wallet de lectura.
6. Orientación sobre promociones y mejora del menú durante el piloto.
7. Atención local por canal oficial y trazabilidad de incidencias.

Una **solicitud de interés NO reserva plaza**. La promoción destacada depende de capacidad, aceptación y aprobación. No activar créditos publicitarios ni regalos sin presupuesto/cuentas autorizadas.

## 27 beneficios — clasificación honesta

Los beneficios con estado **Disponible** son prestaciones de la PWA existentes, sujetas a rol y backend. **Asistido** requiere trabajo humano y confirmación de cobertura. **Planeado** no se debe presentar como habilitado.

| Pilar | Disponible en app (sujeto a verificación) | Asistido | Planeado |
| --- | --- | --- | --- |
| Identidad profesional | Perfil público, QR y enlace condicionado | Alta/catálogo, fotos, kit | — |
| Visibilidad local | Compartir por WhatsApp/Instagram usando enlace | Destacado Fundadores, redes | Cupones, campañas de temporada |
| Operación | Pedidos, menú/inventario, abrir/cerrar, preparación | — | Pedidos programados, combos, múltiples sucursales |
| Finanzas | Rendimiento histórico, exportación de pedidos, wallet de solo lectura | Política transparente | — |
| Tala Eats Crece | Recomendaciones con métricas válidas | Acompañamiento local | Fidelidad, pedidos de empresas/eventos, reconocimientos |

Total: 27 entradas de catálogo, versionadas en la PWA. Los reportes no son dinero retirable; solo M3/M8 y el proveedor pueden acreditar saldos.

## Camino real del restaurante

**1. Descubrimiento** → el negocio ve página de Fundadores/Crece pública sin requerir iniciar sesión.  
**2. Interés** → asesor explica tarifa y alcance, verifica que el negocio quiere participar. La página pública NO recibe ni almacena solicitudes porque aún no hay endpoint consentido/seguro.  
**3. Identidad y contrato** → ADMIN autenticado en M4, permiso M9 específico, acuerdo/privacidad y verificación de tienda por M6. **Pendiente.**  
**4. Alta M6** → tienda, horarios, menú, fotos con permiso y validación de disponibilidad. **Funciones existentes; falta certificar el flujo de afiliación completo.**  
**5. Configuración** → el comercio confirma su disponibilidad y permisos de pedidos.  
**6. Acompañamiento** → capacitación y kit de difusión; QR solo si dominio y página realmente funcionan.  
**7. Primer pedido** → cliente confirma, backend valida pago/cash, restaurante prepara, repartidor recoge, entrega con PIN, finanzas concilia. **Bloqueado en Core v2 hasta G3–G9.**  
**8. Seguimiento** → métricas reales por comercio; recomendaciones sin inventar top-products, periodos o tasas.

## Código añadido al monolito

- `modules/integration/migrations/008_crece_founders_lab.sql` crea una cola de **interés interno** de Fundadores en la base `tala_integration_v2_test`; rechaza DBs LIVE o nombres ajenos.
- `modules/integration/adapters/crece-founders-lab.ts` verifica pertenencia actual del personal a tienda mediante **M6 real**, valida UUID y guarda una solicitud idempotente y su evento auditable; no expone HTTP, no otorga plaza, no altera comisión ni publica datos personales.
- `modules/integration/tests/crece-founders-lab.test.ts` prueba interacción con M6/M11 SQL real, replay sin duplicar, suplantación de staff, negativa de producción y ausencia de asignaciones automáticas.
- **La verificación definitiva de la identidad del usuario M4 y autorización ADMIN M9 todavía falta; el actor nunca debe provenir de una entrada directa del cliente.** El adaptador no es el gateway comercial.

Las bases de staging no deben acceder a Postgres18 LIVE ni a wallets; PM2 permanece en un único checkout y no requiere Docker.

## Requisitos para habilitar inscripción real

1. Auth de M4 con vinculación de identidad M4↔M6 y sesión real, no solo actorId.
2. M9 autoriza acciones exactas: `crece.interest.submit`, `crece.founder.approve`, `crece.benefit.activate`; la autorización debe verificar el recurso M6 en cada operación.
3. M6 verifica RFC/propietario cuando aplique, dirección, producto y consentimiento; recopila datos mínimos bajo política de privacidad.
4. Base duradera con capacidad de diez puestos y lock transaccional; único ADMIN aprobado podrá asignar cupo; condiciones contractuales y fecha de inicio/caducidad.
5. Campañas destacadas realmente publicadas en clientes antes de prometer el beneficio; pruebas de visibilidad justas y trazabilidad.
6. Cifras de M10 para consejos: solo métricas verificadas, ventana indicada y aislamiento por merchant. No inferir ganancias ni inventar indicadores.
7. M3/M8 para pagos y descuentos versionados; sin cambios silenciosos de comisiones ni propinas.
8. E2E con apps y staging aislado, respaldo/rollback y sign-off G1–G9.

## Indicadores del piloto (recopilación real)

Comercios invitados, conversaciones, interesados, negocios con consentimiento y alta aprobada, comercios publicados, pedidos recibidos/entregados, cancelaciones, incidentes, tiempos de preparación, recompras agregadas cuando haya consentimiento, margen de contribución real descontando repartidor, pasarela, soporte, publicidad y reembolsos. No inferir resultados en negocios sin pedidos.

## Protocolo comercial

No afirmar **«ventas garantizadas», «retiros automáticos», «publicidad ilimitada», «todo habilitado»** ni publicar logos/fotos ajenas sin autorización. El programa es voluntario, sus límites y condiciones se documentan; no añadir un comercio sin acreditar participación y consentimiento.

### Repositorio PWA

La interfaz está en [tala-eats-version-web / rama Crece](https://github.com/AlanPalacios23/tala-eats-version-web/tree/feat/restaurantes-crece-fundadores-20261108), basada en la última rama del restaurante RC169, con vista pública y sección privada para comercios. Requiere revisión, CI, prueba del enlace público y despliegue estático aislado cuando se apruebe. **No está en Kali LIVE por este cambio.**

## Endurecimiento del piloto: propietario y reintentos concurrentes (8/nov/2026)

El adaptador LAB de interés exige ahora `owner_id` M6 idéntico al actor confirmado por M6, además de la sesión/contexto de confianza del host. Un **manager** o **editor** puede administrar determinadas funciones internas, pero no puede suscribir comercialmente al negocio ni registrar interés en Fundadores.

La transacción M11 toma un **advisory transaction lock por identificador de tienda** antes de consultar si existe el registro. Doce solicitudes de LAB concurrentes con la misma clave deben recuperar el mismo `applicationId` (una creación + once replays), sin errores de unicidad ni eventos duplicados. Cambiar la clave o el actor es rechazado. Los eventos son append-only y el campo `selected_for_founders` permanece permanentemente `false` en esta migración LAB: **nadie puede asignar plazas desde este código**.

[Línea M11 — CI PostgreSQL integrado](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/42511523068). No equivale a habilitar un alta por HTTP ni disponer de M4/M9 comercial. Hasta crear las autorizaciones de ADMIN y registrar aceptación contractual, los prospectos deben continuar con el flujo de contacto y revisión manual.

## RC6 — ciclo de afiliación comprobable en LAB (9/nov/2026)

Para que el programa no sea únicamente una presentación, se añadió el flujo interno **solicitud → revisión → aprobación/rechazo → estado** al mismo Core v2:

1. **Identidad M4**: `createCreceEnrollmentLab(config).submit(...)` recibe una **sesión M4**, sin aceptar identificadores de actor del navegador. Exige rol comerciante vigente. M6 confirma que ese usuario es el **propietario actual** de la tienda. M9 registra una decisión por acción/recurso con grant firmado y de un solo uso.
2. **Consentimiento explícito y separado**: la solicitud solo se graba cuando el propietario acepta `crece-founder-pilot-2026-11-v1`. La suscripción a publicidad es un booleano **opcional e independiente**, sin valor verdadero por omisión. La migración 009 no inventa consentimiento para solicitudes antiguas.
3. **Bandeja ADMIN**: `listForAdmin({sessionToken})` requiere M4 `staff/owner` (sesión MFA de acuerdo con las reglas M4) y M9 `crece.founder.list`. Devuelve únicamente UUID de solicitud/tienda, fecha y decisión: no correos, teléfonos ni secretos.
4. **Decisión ADMIN**: `review({sessionToken,applicationId,operationId,decision,reasonCode?})` exige M4 staff/owner y M9 `crece.founder.review`, con UUID de solicitud como recurso. La aprobación consume **una de 10 plazas por transacción SQL**. El rechazo requiere motivo codificado y no consume plazas. Una solicitud no puede revisarse dos veces; el replay idéntico retorna el mismo resultado.
5. **Estado propio**: `readMyStatus` exige sesión M4 de comerciante y propiedad M6 actual. Devuelve interesado, aprobado o rechazado únicamente al dueño; no revela solicitudes de otros comercios.
6. **Auditoría/consistencia**: PostgreSQL exige `capacity=10` y `approved_count BETWEEN 0 AND 10`; cada aprobación toma un lock transaccional sobre el contador. Los registros de consentimiento/revisión/eventos son inmutables y los IDs de operación son únicos.

### Puertas de seguridad

- Sigue restringido a base `tala_integration_v2_test`, `NODE_ENV!=production` y `CORE_V2_INTEGRATION_RUNTIME=isolated-lab`. No hay endpoints HTTP públicos de inscripción, decisión ni listado.
- Se extendió intencionalmente la superficie de acciones M9 LAB: `crece.interest.submit`, `crece.founder.list` y `crece.founder.review`. El **árbol del módulo M9 se repineó con SHA explícito** en `modules/integration/source-lock.json` versión 3; la verificación CI de los diez módulos sigue obligatoria. No se modifica ninguna clave LIVE.
- `approval=true` del programa Fundadores **no equivale a restaurante activado**, saldo pagado, campaña publicada, usuario verificado contractualmente ni GO del backend; siguen pendientes contrato legal real, fraude, soporte, publicidad, identidad cruzada entre el LIVE actual y M4/M6, G3–G9 y reconciliación financiera.
- Este conjunto de pruebas se ejecuta exclusivamente en **GitHub-hosted Linux con PostgreSQL temporal**. Que la CI use contenedores desechables en GitHub no significa introducir Docker a Kali: el servidor de usuario permanece con PM2 y PostgreSQL 18.
- El plan de desplegar Core v2 en Kali reutiliza la única carpeta staging ya prevista. No hay instrucciones para reiniciar/reemplazar LIVE.

## RC7 — endurecimiento de revisión y crecimiento de la bandeja ADMIN (9/nov/2026)

**Mejoras implementadas en el mismo monolito modular:**

- **Elegibilidad revalidada en la aprobación.** Antes de asignar una plaza, el proceso consulta de nuevo M4 (cuenta activa, email verificado y rol comerciante vigente) y M6 (propietario actual de la tienda). Si el interesado perdió su rol, cambió de propietario o su cuenta dejó de estar activa, rechaza `M11_CRECE_APPLICANT_NO_LONGER_ELIGIBLE`. Un consentimiento antiguo no da derecho perpetuo a recibir una plaza.
- **Bandeja paginada por cursor.** ADMIN puede consultar hasta 100 solicitudes por página, con filtros `interested`, `approved` o `declined`. El orden combina fecha e identificador UUID. Para evitar registros duplicados al pasar de página, el cursor usa la misma precisión de milisegundos que los objetos Date serializados por Node, aunque PostgreSQL registre microsegundos.
- **Errores de cursor estables.** Límites fuera de rango, marcas de tiempo o UUID inválidos se rechazan con errores tipados de M11; no se expone SQL o datos sensibles al cliente.
- **No hay relajación de cuota.** Permanecen la aprobación atómica de 10 plazas, consentimiento obligatorio, control MFA de ADMIN, grants M9 por acción y recurso, idempotencia y auditoría inmutable.
- **Pruebas integradas reales.** Incluyen tres páginas de solicitudes sin duplicados, resultados filtrados, cursor malformado, cambio del rol M4 del interesado tras solicitar, 11 aprobaciones concurrentes para 10 plazas y bloqueo fuera del entorno de laboratorio.

**Pendiente para producción:** validación del contexto LIVE de identidad y el convenio legal, endpoints autenticados, administración real en la app, campañas de publicidad, y finalización G3–G9 del backend. Estas funciones continúan en **LAB / NO-GO**, no se han desplegado al servidor Kali.

## RC8 — inmutabilidad, conciliación y control de privacidad (9/nov/2026)

**M11 LAB** agrega dos migraciones avanzadas de integridad:

- `010_crece_founder_ledger_integrity_lab.sql`: las solicitudes, las condiciones aceptadas y la titularidad registrada se vuelven **inmutables**. Dos triggers transaccionales diferidos verifican que `approved_count` sea exactamente igual al número de decisiones `approved`, incluso si alguien intenta modificar directamente el contador SQL. Una aprobación sigue exigiendo M4 activo/verificado, propiedad M6 actual y M9 por recurso.
- `011_crece_revocable_marketing_lab.sql`: la autorización para recibir mensajes promocionales puede **retirarse** sin revocar la solicitud ni sobrescribir la aceptación contractual. Cada cambio tiene `operation_id` único y queda como evento append-only en `crece_founder_marketing_events`. El valor vigente se obtiene del evento más reciente o, si no hay cambios, del consentimiento original.

**Interfaz interna, NO endpoint público:** `updateMarketingPreference({sessionToken,storeId,operationId,marketingOptIn})` exige sesión M4 de comerciante, propietario M6 y el permiso `crece.marketing.preference` de M9. Bloquea modificaciones de otros comercios, respuestas sin booleano, reutilizaciones incompatibles de operación y accesos fuera de LAB. `readMyStatus` consulta el estado publicitario vigente además del estatus Fundadores. La auditoría original sigue intacta.

**Pruebas PostgreSQL:** reintentos concurrentes de una misma operación, cambio de sí→no, lectura del valor efectivo, rechazo de otro propietario, unicidad de eventos y rechazo de modificaciones directas del contador de plazas. La CI también rechaza 010 y 011 cuando se ejecutan contra bases de datos con nombres ajenos al laboratorio.

**Pendientes antes de usarlo con comercios reales:** aviso de privacidad aprobado, mecanismo de consentimiento/retirada accesible en el frontend a través de un gateway comercial seguro, política de retención/supresión compatible con obligaciones fiscales, y conexión de las sesiones/IDs reales del sistema LIVE. No enviar campañas por este nuevo código; las migraciones de laboratorio **no** se aplican a LIVE y no se ha desplegado nada en Kali.

## RC9 — cierre de los 27 beneficios en arquitectura, 10/nov/2026

Se incorporaron al **mismo M11, en LAB**, dos capas operativas:

### Siete servicios asistidos
- Migración `012_crece_assisted_benefits_lab.sql`: una solicitud por comercio/beneficio, una identidad y operación, registro inmutable de avance, motivo y hash SHA256 de evidencia.
- Métodos en `createCreceEnrollmentLab`: `requestAssistance` (solo dueño M4/M6, M9), `listMyAssistance` (aislado por comercio), `listAdminAssistance` (staff/owner MFA) y `reviewAssistance` (estados validados).
- Estados: `requested → in_progress → reported_completed` o `declined`. `reported_completed` significa que ADMIN **reportó evidencia**, no que se haya activado una campaña, comprobado una foto o pagado un servicio.
- Lista exacta: alta, fotos, kit, destacado, redes, comisiones y soporte. Cada beneficio queda ligado al comercio y no modifica precios, wallet, compras ni roles.

### Ocho funciones avanzadas en borrador
- Migración `013_crece_future_benefit_drafts_lab.sql`: borradores con una fila por `store_id+feature_id` y revisiones inmutables, limitadas a 100 por función y operación idempotente.
- `normalizeCreceDraft` valida campos de las ocho funciones: cupones, campañas de temporada, programación de pedidos, combos, sucursales, fidelidad, empresas/eventos y criterios de calidad. No admite campos desconocidos ni importes fraccionarios; maneja dinero en centavos.
- `saveFutureDraft` y `listMyFutureDrafts` exigen sesión M4 de comerciante vigente, titularidad M6 actual, firma M9 por comercio y lectura/escritura M11 en BD LAB. Las ediciones aplican bloqueo de versión y deduplicación por `operationId`.
- **Todos los resultados incluyen `published=false`**. Guardar un borrador NO activa el beneficio comercial: no existen todavía el motor de cupones, el libro de puntos, la creación segura de pedidos futuros ni la emisión real de distintivos en M1/M6/M8/M10.

### PWA y control de evidencia
- La interfaz existente (PR #48) presenta una acción para **cada uno de los 27 IDs**: navegar a funciones disponibles, compartir enlace verificado, consultar al canal comercial oficial o descargar un borrador local claramente rotulado no comercial.
- M11 012 y 013 son migraciones restringidas a BD de LAB; el CI prueba que fallan en una BD de nombre ajeno. Los tests contra PostgreSQL prueban el aislamiento por comercio, reintentos simultáneos, control de revisiones, evidencias requeridas, límites y denegación de operaciones no autorizadas.
- El cuadro de aceptación por beneficio y requisitos específicos de LIVE está en [RC175 — 27 beneficios](https://github.com/AlanPalacios23/tala-eats-version-web/blob/feat/restaurantes-crece-fundadores-20261108/docs/RC175-CRECE-27-BENEFICIOS-GATES.md).

**Estado verificable:** [integración M11 PASS](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/42885598207), [pedidos PASS](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/42885598320), [PM2 sin Docker PASS](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/42885598353), [PWA PASS](https://github.com/AlanPalacios23/tala-eats-version-web/actions/runs/42885849264).

**NO-GO comercial, NO tocado Kali LIVE.** El camino para llamar operativos los 27 beneficios exige completar integración con sesiones/IDs del sistema LIVE, M4/M9 y ADMIN, motor transaccional de las ocho funciones, publicaciones y soporte humanos verificables, E2E Stripe TEST/repartidor/finanzas y aprobación de despliegue en Kali PostgreSQL18/PM2. No ejecutar estas migraciones LAB sobre la base de producción. Ningún beneficio cambia la política económica 17% comercio, 7% cliente, 0% propinas.

## RC10 — atención verificable y capacidad de seguimiento ADMIN (21/nov/2026)

A partir de la migración M11 `012` previamente incorporada para siete servicios humanos, ahora se refuerza el **flujo de consulta** sin crear nuevas bases ni procesos:

1. `listAdminAssistance({sessionToken,limit,status,cursor})` devuelve `{requests,nextCursor}` y no una lista truncada silenciosamente. Usa paginación por cursor `created_at + UUID` con precisión de milisegundos, límite estricto 1–100 y filtrado por último estado inmutable `requested/in_progress/reported_completed/declined`. Exige sesión M4 de ADMIN, grant M9 limitado a la bandeja y comprobación de BD LAB. Nunca devuelve emails, tokens ni metadatos bancarios. Es un ajuste del contrato **solo LAB**; no existe consumidor HTTP LIVE que deba migrarse.
2. `readMyAssistanceTimeline({sessionToken,storeId,requestId})` permite al **propietario actual**, autenticado en M4 y validado en M6, obtener su cronología de servicio (estado, nota, fecha y bandera `evidenceRecorded`). No devuelve identidad de empleados, emails, hash de evidencia, URLs del almacenamiento ni entradas de otro comercio.
3. Pruebas PostgreSQL: tres páginas (3+3+1 solicitudes), filtros por estado, IDs de cursor malformados, prohibición de lista a un usuario sin rol ADMIN, visita por otro propietario denegada, notas y tres estados de fotografía entregada, ausencia de datos sensibles.

**Regla contractual:** `reported_completed` sigue siendo una declaración auditada del equipo, no prueba automática de servicio prestado. Sin fotos reales, entregables, responsable y aprobación comercial, no anunciar el beneficio como efectivamente satisfecho.

**Producción pendiente:** crear gateway comercial M4/M6/M9, revisar identidad de dueño entre backend actual y Core v2, integrar ADMIN y PWA, ejecutar QA en Kali PM2/PostgreSQL18 sin migrar tablas de laboratorio a LIVE. Estas consultas no alteran el procesamiento real de pedidos, los porcentajes de comisión, pagos Stripe o la entrega con PIN.


## RC11 — reintentos seguros de servicios y propuestas (29/nov/2026)

- Los siete servicios asistidos devuelven el estado vigente al repetir la misma solicitud, incluso después de ser atendida. La operación original y el historial permanecen intactos.
- Los servicios y revisiones ADMIN serializan el identificador de operación antes de bloquear el recurso. Reutilizar la misma clave en otra solicitud devuelve conflicto tipado en lugar de un error SQL.
- Los ocho borradores serializan también la clave de operación entre comercios y funciones; un reintento debe conservar la revisión esperada original. La ciudad de sucursales debe ser una cadena válida, no un valor coercible.
- Se añaden pruebas de regresión de reintentos tardíos, reutilización entre servicios y revisiones, colisión concurrente entre borradores y tipos inválidos. La CI debe pasar antes de cualquier promoción.
- **LAB ONLY / NO-GO LIVE**: sin nueva migración, sin HTTP comercial, sin publicación automática, sin cambios financieros, sin despliegue Kali.


## RC12 — transporte HTTP privado de laboratorio (29/nov/2026)

Doce rutas POST JSON bajo `/v1/integration/crece/` conectan Fundadores, consentimiento, siete servicios asistidos y ocho propuestas con el adaptador M4/M6/M9/M11 existente. Solo se montan en la misma shell M11 si el host inyecta el adaptador y activa `CORE_V2_CRECE_PRIVATE_HTTP_ENABLED=true`. Por defecto no existen. Loopback, sin Origin ni cabeceras de proxy, Bearer de M4, cuerpo máximo 16 KiB, claves permitidas estrictamente, errores tipados y `commercialReady:false`. No se admiten actorId ni sessionToken por JSON. Pruebas integradas de autenticación, aislamiento, permisos ADMIN, escritura y replay de un borrador real en PostgreSQL. **No está conectado a PM2 LIVE ni a la PWA comercial. No crea un segundo proceso ni permite activar descuentos, plazas LIVE, pagos o entregas.**

La cobertura RC12 incluye además una solicitud `alta` a través de HTTP, su cronología persistida y la denegación al propietario de otra tienda; el mismo registro se reutiliza en las pruebas de los siete servicios sin crear duplicados.


## RC13 — contrato cliente privado y corrección de CI (29/nov/2026)

- Corrige TS7022 detectado en la prueba integrada RC12 mediante un tipo explícito para la solicitud compartida.
- Cliente Node `createCreceLabClient` con 12 operaciones tipadas a partir del adaptador real, origen fijo `127.0.0.1` con puerto, sin redirecciones, timeout, Bearer y errores tipados. Rechaza producción y respuestas sin el sobre `isolated-lab / commercialReady:false`.
- Pruebas de URL, bloqueo de producción, rutas desactivadas por defecto y lectura de un borrador real a través del cliente en la CI PostgreSQL.
- **No es SDK para navegador ni API comercial.** La PWA y ADMIN todavía requieren un gateway de identidad comercial; los borradores no publican cupones, recompensas ni pedidos. No se modifica PM2/Kali LIVE.


## RC14 — simulación económica de cupones (29/nov/2026)

`previewCreceCoupon` valida el contrato de propuesta y la cotización M1 con el verificador independiente M11. Calcula descuentos en centavos, rechaza cupón vencido/agotado o descuento redondeado a cero, preserva envío y propina íntegros y verifica igualdad de las asignaciones. Escenario **propuesto**: el comercio financia el descuento, manteniendo las comisiones 17%/7% sobre los productos originales. El usuario debe aprobar esa base antes de cambiar checkout. La fecha comercial y uso se suministran solo para simulación, no son contador ni reloj autoritativos. No publica ni reserva cupones, no modifica snapshots v3, no afecta M3/M8. Pruebas de redondeo, límites, manipulación y conciliación aritmética. Pendientes: política comercial de financiación/base, cupón persistente autorizado, reserva transaccional por comprador/pedido, expiración, liberación y reembolso, snapshot nuevo y conciliación Stripe TEST. NO-GO LIVE.


## RC15 — persistencia y cupo de reservas de cupones LAB (29/nov/2026)

Migración 014: regla inmutable vinculada a una revisión de propuesta de cupón, única por comercio/código y por borrador; reservas inmutables con vigencia de 15 minutos calculada por PostgreSQL y liberaciones auditadas. El adaptador interno serializa por regla, limita reservas activas concurrentes, aísla el comercio, detecta conflictos de idempotencia y devuelve estado actual al repetir. Fecha de caducidad usa zona America/Mexico_City. No hay consumo definitivo de cupón, ni cliente autenticado, pedido real o autorización de publicación; checkoutRef es sintético y no se monta HTTP. Pruebas PostgreSQL de cupo 2 contra 8 solicitudes, reintento, liberación, aislamiento y no mutabilidad; CI incluye migración rechazada fuera de LAB. Se mantiene NO-GO LIVE, sin cambiar política v3 ni Stripe.


## RC16 — combos vinculados al catálogo M6 y caducidad de cupones LAB (29/nov/2026)

`previewCreceComboLab` lee la revisión vigente de una propuesta de combo persistida y consulta disponibilidad, precio, versión y stock de sus variantes en la sucursal M6 real. Calcula capacidad por componente limitante, ahorro frente a productos individuales e importes hipotéticos 17/7 sobre precio del paquete. Rechaza stock insuficiente, sucursal cerrada, comercio ajeno, revisión obsoleta y precio superior a la suma individual. Solo simulación de pickup: lecturas independientes no constituyen reserva ni garantizan inventario durante checkout. No hay HTTP público. Prueba PostgreSQL con dos variantes y validación de stock intacto. Las reservas de cupones se limitan también al fin de la fecha de validez en America/Mexico_City, aunque queden menos de 15 minutos. NO-GO LIVE; sin política comercial nueva, descuentos definitivos ni cobros.


## RC17 — descuentos financiados por Tala Eats y planeación de pickup programado (29/nov/2026)

**Sustituye la hipótesis de financiación RC14/RC16.** Decisión del titular: Tala Eats financia el 100% de promociones y el restaurante conserva el importe de la venta original. Interpretación de implementación: se mantiene comisión normal 17%, servicio 7% sobre subtotal original y propina íntegra. Cupón y combo muestran subsidio explícito, margen de plataforma firmado y financiación adicional si es negativo. Sin cambio de snapshot v3 ni journal LIVE. En una venta de $500 con 10% descuento: comercio $415, cliente $485 sin envío, margen bruto plataforma $70. Pendiente presupuesto de marketing, autorización, asiento de subsidio, Stripe TEST y reconciliación. `previewCreceScheduledPickupLab` comprueba propuesta vigente, aviso mínimo (leadHours interpretado como mínimo), horizonte propuesto 30 días, apertura M6 durante preparación completa y ausencia de cierres excepcionales. La capacidad es configurada, no confirmada ni reservada. Pruebas de catálogo/horarios reales, margen negativo y conservación de importes. NO-GO LIVE.


## RC18 — presupuesto promocional centralizado LAB (29/nov/2026)

Migración 015: fondo de marketing inmutable, campañas estacionales fijadas a revisión de propuesta, reservas de subsidio y resultado terminal (`released` o `simulated_spent`). El adaptador serializa por fondo y aplica límites global, campaña, comercio y cliente sintético; los importes se contabilizan en centavos y el gasto simulado permanece consumido. Reservas de hasta 15 minutos, acotadas al fin de campaña en America/Mexico_City. Prueba concurrente entre dos campañas; ninguna escritura financiera, saldo bancario o asiento real. El importe de subsidio y referencias son datos del host LAB, aún no provienen de un checkout autenticado ni del motor de precios; configuración interna, sin aprobación ADMIN ni HTTP. No se publica campaña, no se autoriza dinero LIVE. Pendientes integración de subsidio derivado de cotización, autorización y contabilidad M3/M8, cupón y checkout atómicos, cancelaciones/reembolso. NO-GO LIVE.


## RC19 — fidelización con puntos y caducidad LAB (29/nov/2026)

Migración 016: cuentas de fidelidad por comercio y cliente sintético vinculadas a revisión de propuesta; consentimiento específico revocable, créditos por referencia única de pedido, consumos y asignaciones inmutables por lote. El adaptador interno serializa por cuenta, calcula puntos enteros truncados sobre centavos de productos pagados simulados (excluye tarifas por diseño del contrato del host), limita saldo vigente, omite lotes vencidos y consume primero los de expiración más próxima. Reintentos y concurrencia sin duplicación; saldo informativo. Pruebas de consentimiento, revocación, límite, FIFO, expiración y consumo concurrente. Política provisional: no hay equivalencia puntos/pesos ni premio emitido; no son dinero. Los premios comerciales serán financiados por Tala Eats, sujetos a presupuesto y autorización. Pendientes evidencia real de compra entregada/pagada y reembolsos, autenticación M4/M9, integración con fondo de marketing y consentimiento real. Sin HTTP público ni cambios LIVE.


## RC20 — panel privado de múltiples sucursales LAB (29/nov/2026)

`readCreceBranchOverviewLab` integra sesión M4 rol merchant y membresía M6 owner/manager, con paginación por UUID de sucursal, horario real, cierres, estado, modalidades, preparación y capacidad configurada. Resume variantes habilitadas/deshabilitadas, stock físico por sucursal, bajo stock (umbral provisional 5), agotados, stock compartido no sumable y variantes sin seguimiento. Lee exclusivamente M6, no replica inventario ni modifica módulos fuente bloqueados. Pruebas PostgreSQL con dos sucursales, inventario separado, catálogo deshabilitado, paginación, comerciante ajeno, manager, editor y cliente. Permisos existentes son por comercio, no por sucursal; no hay HTTP, M9 grant de sucursales, gestión de pedidos, métricas financieras ni PWA conectada. Pendiente autorización por sucursal y bridge de identidades/checkout. NO-GO LIVE.


## RC21 — solicitudes empresariales y cotización pickup LAB (29/nov/2026)

Migración 017, solicitudes, cotizaciones y decisiones inmutables. M4 autentica comprador y comercio; M6 verifica propietario para cotizar y apertura de sucursal para fecha solicitada. Solicitud ligada a revisión de propuesta empresas, mínimo de personas/anticipación y horizonte provisional 90 días. Cotización negociada por persona (sin descuento promocional), cálculo 17/7 sobre subtotal, caduca al menor de 24 h y una hora antes de recogida. Aceptación de cotización no crea pedido, no reserva capacidad ni inventario, ni cobra; reintentos y decisión terminal. Prueba con M4/M6/M11 reales. Pendientes listado paginado, revisiones de cotización, permisos M9, detalles de menú/alérgenos, facturación, entrega, reserva de capacidad, checkout y PWA. NO-GO LIVE.


## RC22 — evaluación privada de calidad LAB (29/nov/2026)

`previewCreceQualityLab` verifica sesión merchant M4, propietario M6, revisión persistida y vínculo inmutable sucursal M6/merchant M1. Consulta hechos terminales M10 de emisores orders/logistics, deduplicados por pedido, en ventana provisional de hasta 30 días posterior al vínculo. Entregas requieren hecho de entrega y finalización; cancelaciones sobre todos los desenlaces terminales observados, sin atribuir responsabilidad al restaurante. Compara porcentajes con enteros exactos; muestra muestra mínima y umbral de cancelación. No recibe métricas del comercio. M10 no tiene hora prometida ni watermark de completitud; puntualidad desconocida, ningún distintivo emitido incluso si los otros criterios pasan. Prueba con eventos firmados M10, reintentos, otro comercio, muestra insuficiente y cancelaciones. Pendiente evidencia de puntualidad, completitud, política de atribución y aprobación ADMIN; PWA y publicación bloqueadas. NO-GO LIVE.


## RC23A — aceptación de los siete servicios y gateway privado de consultas avanzadas

Migración 018: propietario M4/M6 confirma o disputa la entrega reportada por ADMIN, vinculada al hash de evidencia inmutable. M9 scoped grant, operación idempotente y aislamiento; las listas comercio/ADMIN y cronología muestran decisión separada del estado reportado. Disputa aún requiere resolución humana; no hay segunda entrega ni repetición de caso. Cuatro consultas avanzadas (combo, pickup programado, sucursales, calidad) se integran en el transporte loopback autenticado y cliente Node tipado. Calidad requiere inyección explícita M10. No se exponen reservas sintéticas, dinero ni puntos al navegador. La prueba recorre siete servicios a través de HTTP privado con sesiones reales LAB. No hay bridge sesión cookie/ID numérico V1 hacia M4/M6; no se activa Nginx o PM2 público. Pendientes las 27 certificaciones LIVE y la UI ADMIN/PWA, soporte humano, presupuesto y checkout.


## RC23B — ocho herramientas avanzadas accesibles por gateway privado

Añade lecturas paginadas de reglas de cupón y campañas con aislamiento por propietario; no expone balances centrales, referencias de clientes ni reservas individuales. Saldo de fidelidad usa exclusivamente el sujeto M4 autenticado, sin endpoint de acumulación o canje sintético. Flujo empresarial privado submit/offer/respond/read con M4, propiedad M6 y grants M9 dedicados, rate limits por acción; conserva cotización no comercial. Prueba HTTP de cuatro beneficios restantes con identidades reales LAB, comercio ajeno y cliente ajeno; junto a RC23A cubre acceso privado inicial 8/8, no certificación comercial. No se habilita promoción, premio, pedido, dinero ni credenciales V1. Pendientes bridge V1, autorización presupuestal real, checkout, evidencias, UI ADMIN/PWA y pruebas de los 27 en staging.


## RC23C — registro de certificación comercial 27/27 (29/nov/2026)

Se restaura M9 al árbol fijado anterior a RC23B; se reutilizan temporalmente acciones M9 existentes de beneficios (lectura, solicitud y revisión) con recurso exacto, no se modifica el pin ni se elude la validación. La separación fina de permisos deberá aprobarse en el módulo fuente M9. `release/crece-commercial-certification.json` registra 27 criterios de aceptación y dependencias G1–G9. `scripts/verify-crece-certification.mjs` valida cobertura, categorías, dependencias y cierre NO_GO; `--require-commercial` falla explícitamente. CI verde del registro solo prueba que no se puede autoaprobar; 0/27 comercialmente certificados, sin evidencia comercial adjunta. No es verificador de evidencia LIVE ni libera producción; futura autoridad debe validar evidencias reales y aprobar artefacto exacto. Requiere pruebas reales de las cuatro aplicaciones, Stripe TEST, Kali y entrega humana. No despliegue.


## RC24A — seguimiento de inconformidades y corrección de servicios

Migración 019 añade corrección inmutable de una entrega disputada, evidencia distinta, confirmación/rechazo posterior del propietario y estado separado en listados. Una segunda inconformidad queda `escalation_required`, sin cierre automático ni nueva ronda automatizada. Permisos M4/M6/M9 existentes, espacio de operación idempotente compartido con las solicitudes y revisiones anteriores. Pruebas HTTP privadas de acceso, evidencia repetida, aceptación y preservación de la inconformidad original. No sustituye servicio humano, SLA, entrega de material ni certificación real. Sin cambios M1–M10, pagos ni LIVE.


## RC25A — integración comercial: identidad de propietarios (LAB)

Migración 020 y `createMerchantIdentityBridgeLab`: vínculo único M4/M1 mediante dos sesiones activas, rol merchant, email coincidente y propiedad M6, vínculo de catálogo sucursal M6/M1 inmutable y membresía M1 activa. Posteriormente una sesión M4 válida resuelve únicamente ámbito de lectura, con revalidación del propietario/sucursal/membresía/cuenta y revocación definitiva. No guarda email, contraseña ni tokens, no crea miembros ni emite sesiones. Pruebas PostgreSQL de acceso cruzado, doble sesión, concurrencia, expiración de sesión M1 después de vincular, retirada de membresía, revocación e inmutabilidad. La verificación entre bases no es una autorización transaccional de escritura. Aún no enlaza IDs numéricos/cookies del backend V1 ni reemplaza login de las PWA, no otorga permisos M9 nuevos, no publica HTTP, no integra checkout/Stripe. G3 parcial en LAB; NO-GO LIVE y 0/27 certificados comercialmente.


## RC25B — lectura de pedidos por identidad y sucursal (LAB)

Dos rutas privadas y cliente Node tipado: listado paginado por (createdAt truncado a ms, UUID) y detalle de pedido con productos congelados e historial público. M4 + vínculo M1/M6 verificado + grant M9 existente por sucursal; la consulta M1 vuelve a verificar cuenta/membresía activas en SQL y el restaurante exacto, incluso si un propietario tiene varias sucursales. Revocación serializada con lectura por vínculo M11. Sin comprador, email, PIN, payload de eventos ni datos internos de finanzas. No es snapshot de exportación ni transacción entre bases; no autoriza mutaciones, ni reemplaza cookies/IDs V1. Pruebas HTTP con pedidos M1 de dos sucursales, paginación, cursor cruzado, detalle ajeno, otro usuario, revocación. Sin modificación M1–M10 ni despliegue. Próximo: autorización de mutaciones dentro de M1 y bridge comercial V1 con aprobación explícita.


## RC25C — integración de cocina con M1 (LAB)

Ruta privada `merchant/orders/kitchen` y cliente tipado. M4 y vínculo M11 no revocado, propiedad M6, sucursal exacta, cuenta y membresía M1 activas, grant M9 existente de solicitud de beneficio con recurso pedido. Reutiliza `advanceMerchantOrder` sin cambiar el árbol fijado M1–M10; confirma/prepara/listo, versión optimista, idempotencia y escritura atómica de estado/evento/outbox M1. Prueba HTTP de concurrencia, salto de etapas, versión obsoleta, mismo op con distinto objetivo, sucursal ajena, Stripe pendiente (fixture sintético), membresía retirada y vínculo revocado. M9 requiere permiso dedicado de cocina en su módulo fuente; las comprobaciones previas de cuenta/sucursal M1 y propiedad M6 no son atómicas con la mutación M1 (M1 sí bloquea pedido y membresía); no habilitar comercial hasta reforzar el contrato transaccional. Sin sesión V1, dispatch confirmado, cobros ni LIVE. 0/27 certificados comercialmente.


## RC25D — identidad y presencia de repartidores (LAB)

Corrige fixture RC25C: pedido Stripe pendiente creado mediante puerto M1 TEST, sin violar snapshot inmutable. Migración 021: vínculo M4 courier/M1 driver con doble sesión, email coincidente, cuenta y perfil aprobados; revocación permanente y sin persistir tokens. Rutas privadas de logística, asignación activa, presencia versionada idempotente y heartbeat reutilizan M1/M2, con sesión M4 y grant M9 existente por sujeto. No se aceptan IDs de repartidor del navegador. Consulta de asignación filtra por identidad y estados activos, sin dirección ni PIN; falla si excede capacidad uno. Revocación bloquea el gateway, no fuerza offline ni cancela asignaciones existentes; requiere procedimiento de incidente y autorización transaccional comercial. Pruebas de roles, aprobación, concurrencia de vínculo, presencia y revocación; listado vacío únicamente, asignaciones reales/GPS/PIN pendientes. Sin cambio de pins M1–M10, sin HTTP público, Stripe LIVE, entrega o despliegue. Permisos dedicados M9 y bridge V1 pendientes.


## RC25E — Tala Dispatch conectado a identidad de repartidor (LAB)

Tres rutas privadas para listar, aceptar y rechazar ofertas. Resuelve M4 courier/M1 driver aprobado, vínculo no revocado y grant M9 existente, sin aceptar IDs de repartidor del navegador. Reutiliza exclusivamente el motor `tala-dispatch-engine.ts`: oferta de 60 segundos, vigencia de heartbeat, capacidad uno, orden FIFO entre pedidos elegibles y rotación justa, asignación/evento/outbox transaccionales, idempotencia de oferta. Prueba integrada de pedido CASH domicilio, cocina M1, tick privado con cohorte controlada, oferta aislada, rechazo/reintento, segunda oferta a otro conductor, aceptación concurrente, asignación única y bloqueo de desconexión durante entrega. No se publica dirección antes de aceptar; no se añade scheduler, ETA, distancia, GPS, PIN ni pagos Stripe al despacho. Los permisos M9 dedicados y la autenticación comercial V1 siguen pendientes. Motor no ofrece pedidos Stripe, no hay despliegue ni LIVE. Sin cambios M1–M10 ni migraciones nuevas. RC25E es incremento de despacho, no cierre de autenticación unificada.


## RC25F — Tala Dispatch: recogida, trayecto y GPS (LAB)

Tres rutas privadas: detalle de entrega activa (dirección únicamente para asignado, importe a cobrar CASH), transiciones picked_up/on_the_way con versión e idempotencia M1, GPS con escritor M2 canónico (perfil aprobado, online, entrega activa, secuencia, precisión, antigüedad y plausibilidad). El GPS es última posición por conductor, no historial ni prueba de presencia; no se publica al cliente. Sin ETA inventada, ruta, PIN ni confirmación de entrega. Pruebas integradas con asignación real de LAB, lectura cruzada denegada, GPS antes de asignar, reintento y conflicto, transición inválida y avance. Reutiliza grants M9 de lectura/solicitud de forma temporal; límites no adecuados para frecuencia comercial GPS. Sigue pendiente autorización específica, sesión V1, PIN, conciliación, worker continuo y despacho Stripe. Sin cambios M1–M10, migración, deploy o LIVE.


## RC25G — conectar, no reimplementar: entrega CASH con PIN

Se reutiliza `resolveLinkedBuyer` (vínculo M4/M1 existente), `issueBuyerHandoffPin`, `attestCash` y `finishCashOrder` de M1; el gateway valida roles y usa el permiso M9 ya existente `driver.delivery.complete`. M1 sigue siendo dueño de la transacción de pedido, comprobación de asignación, doble declaración de efectivo, PIN de un solo uso, versión, evento/outbox y borrado del GPS. Cuatro rutas privadas, ninguna nueva tabla, migración, máquina de estados, motor financiero o servicio. La prueba extiende el mismo pedido LAB de RC25D–F, desde cocina/Dispatch/GPS hasta entrega con PIN, rechazo de terceros, confirmación incompleta, PIN incorrecto y concurrencia. Efectivo declarado en custodia no equivale a liquidación ni evidencia de efectivo real. M6 checkout/reserva para domicilio, M3 held/conciliación, M5/M10 consumidores de entrega y M8 Stripe siguen sin conectar en ese escenario; no reutilizar consumidor pickup como si fuera delivery. M7 ubicaciones no es el escritor M2 GPS. M11 es coordinador; no reemplazar los contratos fijados de M1–M10. `assembly-lab9.ts` solo carga factories/health con pools inertes; el gateway privado es inyectado en test, no arranque PM2 comercial. Los permisos dedicados restantes y autorización entre bases necesitan aprobación. No LIVE, no despliegue, 0/27 certificados.


## RC25H — cierre integrado de entrega CASH (LAB)

El coordinador privado `connectCompletedCashDelivery` verifica pedido original M1 entregado, PIN consumido, doble confirmación y custodia del conductor asignado, evento y outbox originales; vuelve a validar precios y líneas con los contratos existentes. Reutiliza M11 publish/deliverOnce, M5 notificación, M10 ingestión firmada y M3 journal HELD + atribución al conductor. IDs deterministas, reintentos no duplican journal ni eventos; prueba sobre la misma entrega RC25D–G. No hay nueva tabla, ruta pública, motor financiero ni modificación de M1–M10. Las escrituras entre bases no son una transacción atómica; reintentar mismo pedido y revisar colas/dead letters. No confirma inventario M6 para domicilio, liquidación física, Stripe ni retiros; no se activa worker automático. NO-GO comercial.


## RC25I — reutilización de checkout reservado para domicilio CASH (LAB)

Corrige la prueba RC25H para leer `data.resourceId` del contrato M5. Extiende el mismo coordinador de intención/reserva/confirmación/recuperación M11 y la extensión temporal M6, con modalidad y dirección normalizada en el hash de checkout, conserva hashes pickup, verifica disponibilidad delivery en M6 y precio/líneas M1. No hay otra tabla ni motor. Prueba de caída después de commit M1, recuperación, cambio de dirección/modalidad y sucursal sin delivery. Domicilio aún necesita M7 cobertura y dirección verificada, checkout Stripe, integración de la reserva con el escenario completo de Dispatch y cancelación de reservas confirmadas. No elimina espejo de stock M1, no cambia módulos fijados M1–M10 ni activa LIVE.


## RC25J — pedido CASH domicilio de extremo a extremo con M7/M6

Ruta privada `customer/delivery/checkout` con sesión M4, grant M9 existente, dirección privada M7 del propio cliente y versión, ciudad igual a sucursal M6 y geocercas M7 v2 activas. Reusa el mismo coordinador de reserva y checkout. El escenario Dispatch ya no crea pedido directo: propietario M4 enlazado, sucursal, menú y stock M6, espejo M1, lugar M7, cobertura, checkout reservado, cocina por gateway, oferta, GPS, PIN, efectivo, M3/M5/M10. El cierre requiere intención y hold M6 confirmados del mismo pedido antes de contabilizar. Pruebas de dirección ajena, versión y cobertura, replay, stock final. Sin nueva tabla, migración ni módulo de negocio. M7 preflight no prueba ubicación física ni ruta, y no es atomicidad entre bases; cambios de dirección/cobertura pueden bloquear replay del gateway, recuperación interna requiere dirección original. No retira espejo M1, no liquida efectivo ni habilita Stripe delivery, producción o sesiones V1. Permiso M9 temporal reutilizado; NO-GO comercial.


## RC25K — Stripe TEST domicilio, mismo coordinador

Extiende puerto temporal M1 Stripe y coordinador M11 LAB8 a domicilio, reutiliza pricing M1 y reserva M6 existente; wrapper M7 de dirección propia/cobertura compartido con efectivo. Conserva fingerprints pickup y vincula modalidad/dirección en delivery. Un mismo lock por comprador/key en coordinadores reservados CASH/Stripe impide cambiar método con la misma clave entre sus tablas de intención. Reconciliación verifica método, modalidad, monto, snapshot, líneas y hold; replay no degrada estado verified. Prueba offline con transporte TEST simulado y webhook firmado local, sin credenciales Stripe reales. No se expone client secret por HTTP nuevo. Tala Dispatch M2 sigue CASH-only; entrega/finanzas tarjeta, cancelación de holds, Stripe TEST real y permisos comerciales siguen pendientes. No nueva tabla, migración ni módulo fijado M1–M10. No LIVE.


## RC25L — Tala Dispatch Stripe TEST, extensión mínima de M2

M2 conserva su único motor de ofertas, locks, expiración, asignación e idempotencia. CASH por defecto; Stripe únicamente con opt-in `CORE_V2_DISPATCH_STRIPE_TEST_ENABLED=true`, runtime isolated-lab, DB test y cohorte explícita. M2 comprueba evento/outbox M1 de pago TEST y monto, no solo estado paid. Adaptador host M11 comprueba intención M8 verificada, evidencia de fondos sin refund y reserva M6 confirmada antes de invocar M2. Prueba offline del checkout, denegación sin pago/flag/autoridad, oferta, aceptación concurrente y trayecto; aún no finaliza con PIN. Actualización intencional de pin M2 en source-lock, procedencia del árbol previo preservada. No se añade otro motor ni tablas. Las verificaciones M8/M6 son previas, no atómicas con M2; no despachar comercialmente ni habilitar flag fuera de LAB, falta bloquear reembolsos concurrentes, finalizar tarjeta y conciliación. No LIVE, no despliegue.


## RC25M — entrega Stripe TEST mediante PIN canónico

Refactor mínimo de M1: emisión y finalización comparten PIN scrypt, límites, autorización transaccional, versión, replay, evento/outbox y eliminación GPS. Las rutas cash originales conservan su contrato; Stripe usa puertos internos separados, flag LAB, DB test y prueba local M1. M11 reutiliza verificación de M8/M6 y resolución del comprador; adaptador de cierre M4 courier resuelve vínculo revocable, aún no montado en HTTP/M9 dedicado. Prueba del escenario Stripe de RC25L hasta entrega, PIN incorrecto/replay, comprador ajeno, cash prohibido. El campo legado `cash_amount_minor` de handoffs conserva el total como snapshot técnico incluso en Stripe; no significa efectivo cobrado, y no se generan declaraciones ni custodia. El test de finalización invoca el puerto M1 directamente; falta prueba del adaptador courier y conexión M5/M10/M3 para Stripe. Reembolso concurrente entre bases, liquidación, Stripe real, sesiones comerciales, worker y despliegue siguen pendientes. Cambio intencional del pin M1 documentado, sin nuevas tablas ni motores. NO-GO LIVE.


## RC25N — cierre de entrega Stripe TEST en M3/M5/M10

Extiende el mismo coordinador de entrega existente, sin duplicar eventos ni ledger. Prueba M1 entregado con PIN, evento Stripe TEST sin declaraciones de efectivo, verificación M8 (importe/estado/fondos/sin refunds), intención y hold M6 confirmados, snapshot v3 y líneas originales. Usa M3 HELD y claim del repartidor, M5 inbox y M10 hechos de pedido completado/entrega con IDs deterministas. No genera hecho PSP adicional ni trata clearing pendiente como saldo bancario. Prueba offline de cierre, modo incorrecto, autoridad, antes de entrega, asientos balanceados y reintentos. No transacción distribuida: reembolso simultáneo, compensaciones, worker durable, wallets comerciales y Stripe real pendientes. M3 no distingue cuentas de clearing por medio de pago; se conserva su contrato, no se certifica liquidación. Sin nuevas tablas, migraciones, cambios M1–M10 ni LIVE.


## RC25O — cambio de política aprobado 30-nov-2026

M1 aplica tope 2500 centavos a tarifa de servicio 7% para pickup y delivery, efectivo y Stripe TEST, con versión `pilot-2026-11-v4-17pct-7pct-cap2500`. M11 verifica v3 histórica sin tope y v4 con tope según snapshot congelado; recuperación de checkout CASH valida snapshot original también en pickup. Crece conserva base original y subsidio de Tala Eats; venta $500 con descuento 10%: restaurante $415, cliente $475 sin envío, margen bruto plataforma $60. No se cambia comisión 17%, propina íntegra, envío $39 ni pago base $32. Pruebas de límite, importes grandes, manipulación, histórico y contabilidad. Manifest de preproducción mantiene NO-GO. No LIVE, no deploy. Pendiente sincronizar aplicaciones/PWA y revisar compensaciones/reembolsos.


## RC25P — cancelación CASH y compensación de reserva confirmada

Corrige inferencia tuple de prueba de límite v4. Reusa cancelación original M4/M9/M1 (`orders.cancel`), y la misma operación M6 de devolución física, con evidencia del evento/outbox M1 cancelado, restocked y estado pendiente de efectivo, vinculado a confirmación M6 inmutable. Usa lock de checkout original comprador/key; conserva el ID del pedido en intención M11 y evento de confirmación M6, no reabre checkout cancelado. Pruebas pickup/delivery de identidad ajena, rechazo antes de cancelar, caída tras M1 y tras M6, replay concurrente y stock exacto. No se añade tabla, migración ni motor. Solo cancelación cliente antes de preparar; recuperación exige sesión y misma operación, falta worker host para incidencias/revocados, cancelación del comercio y compensación Stripe/refunds. No transacción distribuida; no liquidación, no LIVE ni despliegue.


## RC25Q — conciliación de reembolso total Stripe TEST antes de preparación

Corrige expectativa de Crece Empresas para v4 ($3000 + $25). Reutiliza M8 request/send y webhook mediante adaptador fijo; reconciliación host M11 verifica un único refund total succeeded, hecho firmado M8, importe, pago y snapshot original, reserva confirmada. M1 comparte cancelación/restock existente con puerto interno TEST y evidencia de pago original; M6 comparte devolución física y evento de confirmación, replay exacto con lock de checkout. Estado M1 cancelled/refunded. La intención Stripe verified conserva evidencia del cobro original, no significa pago vigente; checkout/reconciliación de pago y gate Dispatch bloquean reembolsos observados. Prueba offline de refund solicitado vs confirmado, restauración y replay. No iniciar reembolso automáticamente desde cliente; falta fence transaccional antes de solicitarlo, refund parcial/múltiple, pedidos avanzados, contabilidad posterior a entrega y recuperación worker. No LIVE ni transferencias. Pin M1 actualizado intencionalmente; sin nuevas tablas.


## RC25R — fence durable antes de solicitar refund total Stripe TEST

M1 bloquea el mismo pedido con FOR UPDATE que cocina, exige received/paid y evidencia de pago, incrementa versión y registra evento/outbox de intención de refund sin cambiar estado financiero. M11 solicita M8 solo después de commit, con operationId determinista, lease e idempotencia original; reintentos no duplican refund. Cocina rechaza fence existente, checkout y reconciliación de pago también. Pruebas de replay y carrera real cocina/refund. No nuevas tablas, migraciones ni motor; pin M1 actualizado. Fallo/resultado incierto mantiene fence para revisión, no desbloqueo automático. Solo port interno TEST autorizado, no cubre solicitud directa M8 fuera del coordinador, reembolso parcial o después de cocinar, M9 comercial ni worker; no LIVE ni despliegue.


## RC26A — conciliación interna de entregas por fuente de fondos

Puerto host-only TEST read-only `auditCompletedDeliveryFinance` sobre 1–50 pedidos delivery explícitos sin duplicados. Reutiliza prueba M1/M6/M8 de entrega y auditoría M3; compara snapshot congelado, importe, restaurante, claim del repartidor y reversión. Separa total de efectivo en custodia sin liquidar de Stripe TEST sin conciliación bancaria; reporta diferencias y excluye pedidos no verificados de los totales. Prueba antes/después de contabilizar, autorización, duplicados, pedido inexistente y falta de M8, conserva 17/7 con tope v4. No confunde coincidencia interna con efectivo entregado al restaurante, depósito bancario o retiro; disponible cero. Lecturas entre DB no atómicas; no escritura financiera, nueva tabla o motor. No cubre pickup, conciliación bancaria real, parciales, cierre de custodia ni worker. No LIVE.


## RC26B — evidencia bilateral de remesa en efectivo al comercio

Modelo LAB propuesto: repartidor entrega al restaurante exactamente merchantPayableMinor congelado (neto 83% de productos); conserva temporalmente el resto, que incluye su atribución y dinero de plataforma. M1 usa lock de pedido, prueba PIN/dual ack original, cuenta activa, asignación real, membresía de comercio y eventos/outbox deterministas; primero declara repartidor y luego confirma comercio, cada uno con sesión M4 y vínculo revocable M11. Pruebas de orden de firmas, actor ajeno, monto incorrecto, replay concurrente y auditoría antes/después. No acredita recepción física independiente de declaraciones, no liquida custodia completa, no modifica journal M3 ni saldos held (evita simular asiento inexistente), no habilita retiros. Auditoría conserva total bruto de custodia no liquidada y añade remesa bilateral y efectivo restante. Faltan asiento compensatorio M3, deuda plataforma, recibos/disputas, permisos M9 específicos y HTTP, conciliación Stripe y aprobación del modelo operativo. No LIVE. Sin migración ni tabla nueva.


## RC26C — asiento de remesa efectivo en M3

M3 registra remesa bilateral verificada por M11 con un asiento append-only: débito a liability.merchant_pending, crédito a asset.external_clearing_pending por el neto histórico del comercio. Una remesa por journal/pedido, evento M1 determinista, claim conductor y snapshot exactos. Bloquea reversión total tras remesa en servicio y trigger SQL usando lock original; historial del comercio y auditoría incluyen movimiento. Pruebas de replay concurrente, importe, ausencia de prueba, autorización, asiento balanceado e inmutabilidad. Nueva migración M3 004 y una tabla de movimientos dentro de la misma base M3, sin nuevo backend. No modifica journal original, no libera saldo ni declara custodia completa. Falta contabilizar retención conductor y deuda plataforma, recepción/verificación externa, disputas y reembolsos posteriores, Stripe bancario, M9/HTTP y worker. Modelo LAB no aprobado comercialmente. No LIVE ni despliegue.


## RC26D — retención propia del repartidor y saldo de efectivo por entregar

Modelo LAB (no aprobación comercial): después de remesa bilateral al restaurante, repartidor vinculado declara explícitamente retener su importe histórico, incluido tip si aplica, sin cambiar comisión. M1 audita declaración inmutable e idempotente; M11 verifica evidencia, remesa contabilizada y snapshot; M3 005 registra débito liability.delivery_held / crédito asset.external_clearing_pending. Reduce saldo pendiente del repartidor, no crea saldo retirable; vista de importe plataforma por entregar por repartidor, todavía no acredita un depósito. Auditoría cruza los movimientos y excluye Stripe; pruebas de identidad, precondiciones, importes, replay y saldo. Una tabla append-only en M3 existente; no backend extra. Falta recepción de la parte plataforma, comprobante/disputa, conciliación bancaria real, permisos M9 específicos y HTTP, worker y aprobación operativa. NO-GO LIVE.


## RC26E — recepción declarada de efectivo por Tala Eats

M11 host autorizado y sesión staff/owner M4 registran un recibo LAB del importe plataforma exacto, solo tras remesa y retención contabilizadas. M3 006 añade asiento append-only debit asset.platform_cash_received_lab / credit asset.external_clearing_pending, vínculo journal, conductor y actor administrativo, operationId y digest de evidencia únicos; vista deuda reduce exactamente una vez. Auditoría valida cadena y refleja deuda cero; liability.platform_pending sigue retenido, no ingreso bancario, retiro ni liberación. Pruebas de actor, monto, replay concurrente, conflicto y auditoría. Digest identifica comprobante declarado, no acredita archivo, depósito o recepción independiente. Modelo operativo pendiente de aprobación; requiere M9 dedicado, MFA reforzado, comprobantes/disputas, recepción bancaria y cierre M1/worker comercial. Nueva tabla en M3 existente, no nuevo backend. NO-GO LIVE.


## RC26F — observación de saldo Stripe TEST y conciliación interna

M8 consulta GET PaymentIntent con latest_charge.balance_transaction expandido, exige TEST, MXN, identidad M8, captura total, sin refund/disputa ni destination charge, source exacto, bruto menos fee igual neto, disponibilidad y ausencia de FX. Revalida pago local y hechos firmados antes/después de red; M11 compara entrega M1/M6/M8 y journal M3, preserva importes históricos y calcula margen después de fee y déficit potencial sin modificar saldos. Pruebas offline de pending/available, fraude de campos, ausencia de balance, déficit y autorización. Referencia API https://docs.stripe.com/api/balance_transactions/object y https://docs.stripe.com/api/charges/object. Disponibilidad de transacción NO equivale a depósito bancario, saldo global disponible, payout ni autorización de retiro. No persiste observación ni contabiliza fee aún; falta Stripe TEST remoto, reconciliación de payout/banco, refunds/disputas, pickup y Connect. Sin tabla ni backend nuevo; NO LIVE.


## RC26G — contabilización inmutable de Stripe TEST

M11 obtiene de nuevo evidencia M8 sin aceptar importe del caller; M3 007 reclasifica clearing bruto a cuenta por cobrar Stripe TEST neta y gasto de procesamiento. Identificadores únicos por journal/pedido/pago/transacción, reintentos exactos, conflicto si cambian importes, bloqueo mutuo con remesa CASH y reversión total usando lock original. Conserva los saldos held de comercio/repartidor/plataforma y calcula margen después del fee y déficit sin liberar fondos. Auditoría suma fee y neto registrado y contrasta vínculo local M8. Pruebas offline de asiento balanceado, autorización, replay concurrente y cambio de fee. Una tabla en M3 existente, sin backend extra. No certifica banco ni disponibilidad, no registra cambios de estado de saldo, no permite reversión parcial ni correcciones fee posteriores; requieren flujo compensatorio explícito. No transacción distribuida frente a refund directo M8; requiere worker, aprobación y Stripe TEST remoto. NO LIVE.

## RC26H.1 — desglose de auditoría de cobros Stripe TEST (M11)

La auditoría de entregas completadas conserva el campo histórico `stripeTestBankUnsettledMinor` como bruto de pedidos, pero separa `stripeGrossUnpostedMinor` (sin asiento de comisión) y `stripeGrossPostedMinor` (asiento M3 existente). La cuenta por cobrar neta y el gasto Stripe proceden del asiento inmutable, no de importes del caller. Cada pedido distingue `unposted`, `posted`, `not_applicable` y `unverified`; margen y déficit de un cobro sin asiento son desconocidos (`null`), no una comisión cero. Los totales de margen y déficit abarcan únicamente cobros contabilizados y el déficit suma pérdidas por pedido sin compensarlas con márgenes positivos de otros pedidos. No cambia ninguna participación, saldo ni cuenta M3; no hay migración, endpoint, proveedor o backend nuevo. Las pruebas integradas verifican bruto/neto, transición, conflicto y falta de prueba M8. CI del nuevo HEAD por verificar. No acredita conciliación bancaria, depósito, reembolso, disputa ni liquidación. Fondos disponibles y retiros permanecen bloqueados; NO LIVE. Siguiente: evidencia de payout/banco y asientos compensatorios verificables, sin inferir depósito por el estado available de Stripe.

## RC26H.2 — evidencia de payout automático Stripe TEST, sin depósito bancario

M8 reutiliza el cliente Stripe TEST de solo lectura para consultar un payout automático standard MXN card paid con reconciliation_status completed y obtener su cohorte mediante el filtro payout de balance_transactions. Límite 50 transacciones sin paginación, solo cobros positivos sin FX/ajustes/refunds, total neto exacto, IDs únicos, relectura del payout y rechazo de reversión/LIVE. No devuelve destino bancario. M11 limita a 10 pedidos delivery explícitos, exige M3 postings previos, reconsulta cada cobro M8 y compara identidad charge/txn, bruto/fee/neto, disponible, cohorte completa y auditoría anterior/posterior. Pruebas offline M8 y PostgreSQL LAB de autorización, pago sin asiento, duplicados, cobro ajeno, estado pending, fee discrepante y coincidencia exacta. Sin tabla, ruta, movimiento de dinero ni nueva instancia. No es conciliación de extracto bancario ni certificación Stripe remota; no cubre payouts manuales, mixtos, paginados, Connect, pickup o reversión posterior. El payout puede fallar posteriormente y no hay atomicidad entre DB y proveedor. CI del HEAD pendiente. NO LIVE. Referencias: https://docs.stripe.com/api/payouts/object y https://docs.stripe.com/api/balance_transactions/list.

## RC26H.3 — evidencia durable de payout TEST (M3/M11)

M3 migration 008 añade cabecera inmutable de payout observado y pertenencia exclusiva de los postings existentes, con restricciones diferidas de suma neta exacta y número de miembros, claves únicas para payout/txn/charge/posting, rechazo de borrados/ediciones y bloqueo de filas ordenado. M11 exige autorización distinta para escribir, vuelve a verificar el lote mediante el adaptador RC26H.2 y no acepta importes ni pruebas del navegador. Replay exacto, rollback completo en conflicto y rechazo de cohortes incompletas. Las pruebas integradas cubren dos solicitudes concurrentes, otro payout para el mismo posting, mutación SQL y evidencia inconsistente. Dos tablas dentro de la BD M3 existente, sin asiento bancario, saldo disponible, nuevo servicio ni despliegue. La evidencia es histórica de Stripe TEST, no confirmación bancaria ni garantía de pago irreversible; falta observación posterior de reversión, conciliación independiente de extracto y autorización comercial. CI del HEAD por verificar. NO LIVE.

## RC28A — permisos operativos dedicados M9/M11 (LAB)

Añade 16 acciones separadas para pedidos del comercio, cocina, presencia, heartbeat, asignaciones, ofertas, avance de entrega, GPS, declaraciones CASH y checkout/PIN del cliente. Sustituye permisos genéricos Crece en el gateway existente, conserva M4, los vínculos revocables, verificación de pertenencia M1/M6/M7, grant firmado de un uso y rate buckets por sujeto/acción. Mantiene driver.delivery.complete y acciones financieras con step-up sin cambio. Límites LAB provisionales por minuto (GPS 120, heartbeat 30, PIN 12); no son dimensionamiento comercial ni permiso para exponer HTTP. Pruebas M9 de scope cruzado, replay, recurso ajeno y acciones distintas; prueba integrada de auditoría del flujo CASH. Sin migración, servicio nuevo o modificación de pricing. Falta bridge V1, autorización transaccional entre dominios, rutas Stripe del cliente/repartidor, permisos finos de Crece avanzado y step-up comercial. NO LIVE; CI del nuevo HEAD pendiente.

## RC28B — checkout y PIN de cliente Stripe TEST en gateway privado

Dos operaciones tipadas del mismo transporte loopback y cliente Node reutilizan startCoveredStripeTestLabDelivery e issueLinkedStripeTestDeliveryPin. M4 customer + M9 acciones existentes de checkout/PIN, ubicación propia M7 con versión y cobertura, catálogo/stock M6, M1 y M8 TEST; no acepta importe, dirección libre, estado de pago ni IDs de actor del cliente. Habilitación explícita CORE_V2_CRECE_STRIPE_TEST_ENABLED=true, inyección de M8 TEST y DBs LAB; PIN requiere además el gate de despacho Stripe existente y pago verificado. El secreto de cliente TEST solo retorna a su comprador autenticado mediante respuesta no-store local. Regresión integrada RC25L con checkout privado, flag apagado, lugar ajeno y versión incorrecta, replay, webhook firmado offline, PIN ajeno y propio. No hay Stripe LIVE, HTTP comercial ni reconciliación bancaria; queda completar entrega digital desde sesión courier por el gateway, lectura de estado del cliente, webhooks reales y bridge V1. CI pendiente.
