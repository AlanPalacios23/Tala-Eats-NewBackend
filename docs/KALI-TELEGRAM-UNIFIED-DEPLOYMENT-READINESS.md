# TALA EATS — preparación de actualización Kali / Telegram Food
2026-12-10 · PR #27 · feat/core-v2-unified

**Estado: CI CERTIFICADA; INVENTARIO KALI PENDIENTE; NO-GO comercial.** No se ha cambiado Kali, PM2, Cloudflare, PostgreSQL ni configuración de pagos. No fusionar ni reiniciar el piloto por este documento. El objetivo es actualizar una sola instalación existente, conservar sus datos y validar todos los componentes antes de un despliegue autorizado.

## Fuente y certificados
- Baseline funcional f7cb338f17602927a972c3b95b95e91d9f8b9dd3: 4/4 workflows PASS; M11 115/115, M3 29/29, Telegram 83/83, cero omitidas/fallidas. Certificación visual previa ambos motores. Ver docs/5I2-LAB-CERTIFICATION.md y docs/5I3-LAB-ACCEPTANCE.md.
- Baseline histórico e9a0b5a: Telegram browser FAIL por no abrir personalización. Corregido en 92de071; cuatro workflows PASS. Candidato fijo posterior `2bef41abbd8717598c2f50b9b1541dda4088024a`: cuatro workflows PASS y ensayo de restauración anterior/posterior en PG16 y PG18. Ver acta al final.
- Script de inventario añadido en ab8704e y corregido en 22c210a y 3843c3b; solo lectura, no cambia runtime. Aún no ejecutado contra Kali.
- Manifiesto de liberación todavía tiene commercialActivation=false, commercialReady=false; los 27 beneficios Crece tienen estado comercial bloqueado. Los controles RC3 son NO-GO por diseño; que pasen no habilita LIVE.

## Inventario de nuevas funciones e integraciones
| Componente | Evidencia | Preparación requerida en Kali |
|---|---|---|
| Cliente Telegram: onboarding, roles, sesión persistente, búsqueda contextual, catálogo, directorio, filtros y paginación | LAB PASS | Mantener allowlist, bot único, HTTPS Mini App y conexión a M1/M4/M6/M11 |
| Checkout personalizado, varias variantes de una sucursal, carrito durable, revisión firmada | LAB PASS | Esquema de modificadores y migraciones M11 032-034; habilitar dependencias sintéticas en bloque |
| Cupones: reserva, aplicación, consumo, contabilidad, compensación | LAB PASS | M3 001-009, M11 019/032-034, M8 y stocks; cupón de prueba explícito |
| Fotografías, portada, JPEG/PNG/WebP convertidos localmente | LAB PASS; navegador ampliado PASS en CI | Directorio privado de medios, permisos M1/M6 coincidentes, imágenes autorizadas |
| Restaurantes patrocinados separados del orgánico | LAB PASS | M11 035; aprobar fixture de prueba, sin ventas de anuncios |
| Restaurantes y repartidores: pedidos, cocina, disponibilidad, PIN | LAB integrado | Identidades demo ya existentes, estado, stock y flujo sintético |
| Domicilio, despacho, GPS opt-in, ruta y mapa | Contratos LAB; operación física pendiente | M7 ubicación, M11 027-028, cobertura, destinos; OSRM/tiles locales opcionales; worker acotado |
| Stripe hosted TEST, webhooks, reversión y expiración | Contratos y pruebas LAB; sin aceptación remota | M8 extensión 005 y M11 029-031; prueba externa separada, nunca claves LIVE |
| Saldos retenidos, conciliación, entrega y worker M5/M10 | LAB | Finanzas, notificaciones, analítica y configuración de trabajador; sin retiros |
| Panel administrativo local M4/TOTP | 5I.3 CLOSED_LAB | Acceso loopback, sesión MFA y revisión TLS; no exponer a Internet |
| Crece (27 beneficios) | Contratos y beneficios asistidos en LAB | Mantener publicación, cobros y contratos comerciales desactivados; falta aceptación comercial |
| IA Groq | Piloto sintético opt-in | Mantener configuración privada, validar intención y respuestas sin enviar datos sensibles |

Política vigente: comisión de restaurante 17%, servicio cliente 7% con tope de 2500 centavos MXN, propina sin comisión. Food primero, Telegram como único canal operativo. No habilitar WhatsApp; sus migraciones internas de datos reutilizan contratos compartidos.

## Hallazgos concretos de revisión
1. deploy/kali-telegram-lab.sh --prepare crea cinco DB (core/restaurants/users/integration/payments) en 15465 y rechaza configuración existente, carpeta existente y puerto ocupado. NO es un actualizador. No volver a sembrar ni borrar el LAB que ya funciona.
2. No crea M3 (finanzas), M7 (ubicaciones), M5, M9 o M10. M3 es obligatorio para checkout personalizado con descuento; M7 para domicilio. El runtime de logística necesita todos los esquemas de su composición.
3. El instalador solo aplica M8 extensión 004, mientras CI aplica 004 y 005. Tampoco aplica la serie retenida modules/whatsapp/migrations/001-016 a M1; la 007 define modificadores y es necesaria para el checkout. Revisar cada migración anterior, sus dependencias y tablas existentes; no repetir SQL DDL a ciegas.
4. El seed asigna M6 owner a un UUID distinto al comercio demo M1; aunque la membresía M1 exista, la interfaz de fotos requiere el mismo actor M6 autorizado. Se necesita una asignación explícita por propietario/host sobre la tienda de prueba, no un bypass ni rol global. El seed crea recogida habilitada y domicilio deshabilitado; cobertura y destino de prueba requieren preparación separada.
5. El preflight anterior solo comprueba catálogo, compra, offline y operador. No comprueba disponibilidad de checkout custom, media, patrocinados, balances ni ubicación; el nuevo script solo inventaría objetos, no certifica funcionalidad ni aplica cambios.
6. deploy/kali-core-v2-pm2-stage.sh exige rama release/core-v2-rc5-pm2-single-stage. No usar su start contra feat/core-v2-unified; el runtime RC5 en 18286 usa credenciales inertes y no es el piloto real. El bot privado existente usa PM2_HOME=$HOME/.pm2-tala-telegram, nombre tala-eats-telegram y Mini App loopback 18288.
7. El script del bot usa --no-autorestart y --start rechaza un proceso existente. Una actualización requiere ventana de mantenimiento y rollback ensayado; no iniciar otra instancia con el mismo token.
8. Las funcionalidades nuevas tienen aprobaciones LAB independientes; no exportar todas automáticamente. El actual inventario muestra presencia de flags, no valida sus valores. Mantener NODE_ENV=test, runtime isolated-lab y HTTP comercial/live/payouts deshabilitados.

## Fase 0 — inventario de solo lectura
Ejecutar desde la raíz de la instalación piloto actual, con usuario de servicio no root; no usar sudo ni copiar el repositorio. Los comandos no cambian el checkout, PM2, configuración o base de datos. git fetch solo actualiza objetos y referencias remotas. No imprimir pilot.env.

```bash
git status --short
git rev-parse HEAD
node --version
pm2 --version
/usr/lib/postgresql/18/bin/postgres --version
git fetch origin feat/core-v2-unified
set -o pipefail
git show 3843c3b04555d418a9c66705de6693233b7c9411:scripts/telegram-kali-inventory-readonly.mjs |
  NODE_ENV=test CORE_V2_INTEGRATION_RUNTIME=isolated-lab \
  CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=false \
  node --env-file="$HOME/.config/tala-telegram/pilot.env" --input-type=module
```

El inventario exige PostgreSQL 18, localhost, puerto 15465, usuario tala_telegram_lab, nombres exactos TEST y transacciones de solo lectura. Imprime nombres de objetos y estados, nunca valores de secretos. Si un guard falla, detener preparación y revisar la topología; no cambiar el guard para hacer que acepte producción. Las flags CONFIGURED_UNVERIFIED no equivalen a aprobación. Si faltan dependencias, no ejecutar npm install en un proceso activo sin mantenimiento. Antes de compartir salida de git status revisar que no contenga información privada.

## Fase 1 — certificación y esquema de actualización
- Corregir prueba browser, ejecutar M11, Telegram (pilot, seed, Chromium/WebKit), Pedidos y RC3 sobre un mismo SHA. Acta cerrada solo con 4/4. Usar CI para crear DB desechables; no ejecutar pruebas DB que creen fixtures contra el piloto persistente.
- Inventariar versiones y objetos realmente presentes en el LAB 15465. Comparar con árbol canónico, registrar historial y checksums por DB; crear una lista explícita de pendientes. El manifiesto de CI no es un historial de migraciones de Kali.
- Matriz de referencia CI: M1 migrations/*.sql + m1-extension/011 + retained whatsapp 001-016; M6 001-007 + m6-extension/008; M8 001-003 + m8-extension/004-005; M3 001-009; M4 001-009; M7 001-002; M11 001-035; M5/M9/M10 sus migraciones ordenadas si se prueba worker completo. Aplicar solo faltantes verificados; nuevas DB TEST se crean en el mismo cluster LAB, no nuevo servidor ni copia de backend.
- Preparar copia de seguridad lógica de DB existentes y configuración de permisos 600, con credenciales solo por archivo privado/entorno; no pegar URLs en terminal/log. Verificar restore en DB/clúster desechable, historial de transacciones, datos y posibilidad de rollback.
- Preparar migraciones forward-only con ledger/checksum y parada ante cualquier diferencia; ensayar sobre copia desechable, incluyendo interrupción y reanudación. Este documento no contiene un script mutador aprobado. La lista exacta depende del inventario real.

## Fase 2 — configuración privada, sin commerce
Reutilizar pilot.env existente y sus claves estables (especialmente ACCOUNT_KEY, STATE y ubicación); no generar otras por defecto. Crear copia 600 y validar antes de sustituirla. Usar valores exactos de los guards del SHA certificado, no copiar aprobaciones automáticamente:
- Catálogo: modificadores, cupón preview y medio local; media root 700 propiedad del usuario del servicio.
- Compra: M4, M1/M6, M8, M3, revisión firmada; custom UI mantiene su literal histórico SINGLE_PRODUCT_CHECKOUT_ONLY aunque la implementación admite múltiples líneas. Revisar guard y pruebas, no renombrarlo sin migración.
- Foto operador: tres aprobaciones de medio/carga/merchant, actor M6 explícito.
- Patrocinio: aprobación sintética, evento y tienda disponibles.
- Finanzas: solo held balances; sin transferencias ni payouts.
- Domicilio/logística: M7 + ubicación cifrada, cohort sintética, flags delivery/dispatch/tracking, prueba local OSRM/tiles solo si existen.
- Admin: entrypoint modules/integration/scripts/admin-runtime-lab.ts, puerto loopback 18451 por defecto; no tunnel público.
- Worker: entrypoint modules/integration/scripts/logistics-runtime-lab.ts, claves independientes y cohort explícita; un solo loop con drain. No arrancar hasta que sus DB, pruebas y config estén verificadas.

## Fase 3 — ventana autorizada y actualización
Con SHA certificado y lista de migraciones revisada, congelar escrituras del piloto, registrar SHA anterior, estado PM2, config y snapshot. Ensayar los pasos en entorno desechable. Actualizar el checkout existente una sola vez con commit fijado, instalar dependencias requeridas en mantenimiento y verificar que no se alteraron archivos versionados. Migrar solo DB TEST 15465. Validar preflight real y pruebas no mutadoras. Reiniciar únicamente tala-eats-telegram mediante PM2_HOME dedicado, sin tocar PM2 LIVE, puertos 15435/15445, otros proyectos, túneles o proxy. No reiniciar PostgreSQL LIVE ni lanzar el bot dos veces. Verificar salud loopback, Mini App HTTPS y tester autorizado. No efectuar cobros.

## Fase 4 — aceptación operacional y rollback
- Android/iOS: consentimiento, registro, búsqueda natural, catálogo, foto de prueba, carrito de dos productos, cupón, revisión, pago sintético, recibo, cocina/PIN, saldo HELD y cancelación. Verificar retención de sesión, seguridad de identidad y ausencia de cargos.
- Patrocinados: etiquetado visible y revocación; no alterar ranking orgánico.
- Reparto: disponibilidad, despacho, aceptación, estados, GPS con consentimiento, PIN y vencimiento. Worker no duplica tareas; mapas solo locales si disponibles.
- Admin MFA/roles; no exposición pública; reinicio y recuperación.
- Prueba de no regresión de los datos anteriores y monitorización de errores. Si falla un gate: detener solo el proceso nuevo, volver a SHA/config anterior y restaurar DB de LAB verificada si se requiere. No restaurar sobre una DB que recibió nuevas escrituras sin reconciliar; no borrar bases por defecto.
- Guardar evidencia sanitizada por SHA, versiones, migraciones, backups/restores, smoke, navegador/dispositivo y aprobación. Mantener el go/no-go comercial separado.

## Decisión
Preparación de despliegue iniciada; inventario real pendiente y actualización todavía no autorizada. No cambiar LIVE ni aprobar release comercial. Recorrido visual ampliado certificado en CI; aceptación en Telegram físico pendiente.


## Herramientas preparadas posteriormente — actualización en sitio
- `scripts/telegram-kali-deployment-plan.mjs` (53ce379): genera manifiesto por SHA de las diez DB TEST y blob Git de cada migración, en orden por módulo y extensiones. En modo inspect conecta solo a PG18 local 15465, consulta DB existentes, valores exactos de aprobaciones, medio privado y cobertura de membresía M1/M6, sin mostrar secretos ni IDs. Historial sigue UNVERIFIED hasta revisar evidencias; no hay ejecución automática.
- `scripts/telegram-kali-backup-lab.mjs` (72cae0f): herramienta de backup lógico, solo para mantenimiento autorizado con conexiones del piloto drenadas; copia privada de pilot.env y archivos pg_dump custom de DB TEST existentes, comprueba índice de los archivos y SHA256, no restaura ni migra. No demuestra consistencia entre DB si no se congela escritura ni reemplaza prueba de restore. Preserva backup parcial si falla, sin tocar datos.
- Regresiones en tests/core-v2-unified.test.mjs: manifiesto de diez DB y blobs exactos, rechazo de inspect en producción, rechazo de backup sin aprobación o fuera de LAB. CI nuevo requerido.

### Comando siguiente (solo lectura, seguro para piloto en ejecución)
Desde raíz del checkout existente; no hacer checkout de otra rama, no npm install, no detener PM2:

```bash
set -o pipefail
git fetch origin feat/core-v2-unified
REF=2bef41abbd8717598c2f50b9b1541dda4088024a
git merge-base --is-ancestor "$REF" origin/feat/core-v2-unified || exit 1
git show "$REF:scripts/telegram-kali-deployment-plan.mjs" |
  node --input-type=module - --manifest "$REF"
git show "$REF:scripts/telegram-kali-deployment-plan.mjs" |
  NODE_ENV=test CORE_V2_INTEGRATION_RUNTIME=isolated-lab \
  CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=false \
  node --env-file="$HOME/.config/tala-telegram/pilot.env" \
  --input-type=module - --inspect "$REF"
```

El segundo comando devuelve 1 intencionalmente aun con objetos presentes, pues faltan pruebas de historial y restore. Compartir solo JSON sanitizado; no ejecutar ningún SQL de la lista hasta revisar la evidencia real. El manifiesto describe archivos de la fuente, no las migraciones ya aplicadas.

### Backup posterior (NO ejecutar mientras esté activo el bot)
Después de autorización de mantenimiento, congelar escrituras, drenar procesos de LAB y verificar el SHA previo. El script comprueba conexiones visibles antes y después de cada archivo; la ventana de mantenimiento sigue siendo necesaria. Ejecutar desde el checkout que contiene el script, usando el config privado, con el literal de aprobación explícita documentado en el script. Almacenar respaldo en la carpeta privada del LAB; nunca subir a GitHub ni compartir pilot.env. Restaurar y ensayar únicamente en un entorno desechable con destino aislado antes de aplicar migraciones reales.

### Bloqueos restantes
- Bloqueo visual resuelto por 92de071 y certificado nuevamente por 2bef41a en Chromium y WebKit; no se eliminaron pruebas.
- Sin acceso directo a Kali no se conoce el historial real de 15465, permisos ni configuración instalada. No se puede decidir qué DDL aplicar, conceder permisos M6, generar claves nuevas ni reiniciar PM2 a ciegas.
- No se han creado bases, realizado backups, aplicado migraciones, iniciado worker/admin ni desplegado procesos. Estado: PREPARED_FOR_READONLY_PREFLIGHT, no READY_FOR_DEPLOY ni GO LIVE.


## Evidencia de ensayo de actualización — 2026-12-10
- [CI M11 y private-pilot-upgrade-rehearsal](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48651274741): ambos jobs PASS, head bea5f6000144e893b43ce55ab508397b24ba08d3, checkout de merge ef94243fd5ea49541f433e2c6e02a3d2e9adacb2 (padres baseline 4ed902a y head bea5f60).
- PostgreSQL 16.16. Perfil original del instalador: 5 DB y 44 migraciones. Aplicadas 58 adicionales en el ensayo (total 102, 10 DB), incluyendo bases que no existían y DDL de canal retenido no instalado en el perfil previo. Esto no contradice la comparación de árboles (72 archivos históricos, 30 nuevos): presencia en el repo no implica instalación en Kali.
- Conservación de 10 restaurantes, 100 productos y fingerprints de 9 tablas de fixtures, con rechazo de reseed. M11 115/115 y M3 29/29, cero omitidas y fallidas. Pedidos y RC3 PASS; Telegram visual FAIL separado. No se probó contra datos de Kali.
- [Nueva matriz 16/18](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48666170116), head 77c9742d705d79baeb417fc9d8bfa49d1191beeb: amplía el mismo ensayo a PG16 y PG18. Cada job usa un cluster de origen 15451 y un cluster de restauración independiente 15452 en runner GitHub-hosted desechable, no en Kali. Se comprueba backup custom, SHA256, pg_restore --exit-on-error --single-transaction, nombres de tablas, cantidad y huella de datos por tabla de los dominios, además del fingerprint de fixtures. Estado: CI pendiente al registrar. No equivale a restore del backup real ni rollback anterior a la migración en Kali.
- La producción sigue bloqueada; sin inventario de 15465, no aplicar DDL ni actualizar PM2. La ampliación del ensayo browser estaba pendiente en esa fecha; resuelta en el candidato posterior.


## Acta de candidato fijo y punto de entrada al inventario — 2026-12-10 (México)

Candidato de código: `2bef41abbd8717598c2f50b9b1541dda4088024a`. No sustituir por HEAD móvil sin nueva certificación. Evidencia de workflows push del mismo SHA:

- [M11 #957](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48716167856): PASS, composición y ensayos PostgreSQL 16.16/18.7.
- [Telegram #582](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48716167876): PASS.
- [Pedidos #2118](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48716167932): PASS.
- [RC3 #739](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48716167938): PASS (NO-GO comercial por diseño).

Los dos jobs de actualización certifican 44 migraciones iniciales + 58 adicionales = 102 en diez DB TEST; nueve tablas fixture preservadas, diez restaurantes, cien productos, rechazo de reseed, restauración de diez DB actualizadas y cinco DB previas con comparación de tablas y huellas, ACL de rol limitado conservada. Los respaldos y destinos fueron desechables de CI, no Kali. Esto no demuestra rollback en el servidor real ni reanudación de una migración interrumpida allí.

### Paso inmediato: inventario real, sin mantenimiento

Desde la raíz del checkout piloto **existente**, con usuario no root, Bash y Node 24. Ejecutar el bloque en una subshell para no cerrar la sesión interactiva. No imprime configuración, tokens, IDs ni logs PM2. El código de salida 1 del plan es intencional y no autoriza despliegue.

```bash
(
  set -euo pipefail
  REF=2bef41abbd8717598c2f50b9b1541dda4088024a
  CFG="$HOME/.config/tala-telegram/pilot.env"
  [[ $(id -u) != 0 ]]
  [[ -f "$CFG" && ! -L "$CFG" && ! -L "$(dirname "$CFG")" ]]
  [[ $(stat -c '%u:%a' "$CFG") == "$(id -u):600" ]]
  [[ $(stat -c '%u:%a' "$(dirname "$CFG")") == "$(id -u):700" ]]
  [[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]]
  [[ -z $(git status --porcelain --untracked-files=no) && ! -e .env ]]
  git fetch origin feat/core-v2-unified
  git merge-base --is-ancestor "$REF" origin/feat/core-v2-unified
  printf 'CURRENT_SHA=%s\nCANDIDATE_SHA=%s\n' "$(git rev-parse HEAD)" "$REF"
  export NODE_ENV=test CORE_V2_INTEGRATION_RUNTIME=isolated-lab
  export CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=false
  # No approval or payment flag is set here.
  rc=0
  git show "$REF:scripts/telegram-kali-inventory-readonly.mjs" |
    node --env-file="$CFG" --input-type=module - || rc=$?
  printf 'OBJECT_INVENTORY_EXIT=%s\n' "$rc"
  rc=0
  git show "$REF:scripts/telegram-kali-deployment-plan.mjs" |
    node --env-file="$CFG" --input-type=module - --inspect "$REF" || rc=$?
  printf 'DEPLOY_PLAN_EXIT=%s\n' "$rc"
)
```

Interpretación: revisar ambos resultados y el SHA actual; cualquier guard denegado obliga a detener la preparación. La presencia de tablas no prueba versiones DDL ni checksums. El inventario no debe abrir acceso a LIVE ni aprobar flags faltantes.

### Puertas posteriores (no ejecutar automáticamente)

1. Conciliar historia de cada DB con el manifiesto fijo, elaborar lista exacta de SQL pendientes y revisión de dependencias; no asumir que las 58 de CI sean las de Kali.
2. Ventana autorizada: congelar escrituras de LAB, drenar bot/worker/admin y tomar backup de DB, configuración y medios usando el script de backup existente; probar restore independiente previo a tocar esquemas.
3. Ensayar el plan exacto sobre copia desechable del servidor, incluyendo parada/reanudación y rollback; aprobar ledger/checksums. No reseed, no DROP ni reescritura de migraciones históricas.
4. Actualizar únicamente la instalación piloto fijada a un SHA certificado. Reutilizar configuración y claves, instalar dependencias en mantenimiento, aplicar solo migraciones revisadas y validar permisos específicos de operadores.
5. Preflight de puertos, un solo bot PM2, Mini App HTTPS y pruebas físicas de los tres perfiles; worker/admin solo tras su propia admisión. Stripe remoto TEST requiere autorización separada y conciliación verificable. LIVE, payouts y comercio permanecen deshabilitados.

Decisión: `CANDIDATE_CI_PASS / KALI_INVENTORY_PENDING / NO_GO_LIVE`. No se ha autorizado ni ejecutado despliegue, backup o migración en el servidor.


## Actualización operativa — 2026-12-11

La decisión histórica anterior queda superada para el piloto privado por las evidencias reportadas de actualización en Kali, arranque de bot/admin, cobertura sintética y primera recogida simulada. Ver [acta operativa y backlog de certificación](KALI-TELEGRAM-PILOT-ACCEPTANCE-2026-12-11.md). SHA funcional instalado: `769eab9bf0154126fc42a1d657d48b8aab1235bf`. El historial DDL sigue pendiente de reconciliación; no repetir migraciones ni reseed. Stripe TEST remoto, despacho, multiusuario y aceptación comercial no certificados. NO-GO LIVE. Las actas históricas se conservan sin alterar sus resultados originales.


## Actualización de candidato — 16 diciembre 2026
PR144 `d953b3db6f856a2cfb60379242119095dd2497a0` 4/4 PASS; nuevo candidato de vinculación requiere CI. No se ejecutó Kali. Ver corte consolidado en docs/TALA-EATS-FOOD-V1-GO-MASTER.md.

Modo operador privado: conservar usuario no root, directorio ~/.config/tala-telegram 0700. Con login aprobado usar food-operator-roster.json 0600, no almacenar credenciales. Cada entrada: telegramId (string allowlist), role merchant/driver, m4UserId (UUID existente), storeId/branchId (UUID solo merchant); opcional enrollmentAllowed:true únicamente durante vinculación explícitamente revisada. SHA256 exacto en TELEGRAM_INDEPENDENT_OPERATOR_MANIFEST_SHA256. Mantener TELEGRAM_INDEPENDENT_OPERATOR_KEY existente para no perder vínculos, TOTP key correspondiente al M4 existente (nunca generar reemplazo sin revisión). TALA_TELEGRAM_INDEPENDENT_OPERATOR_LOGIN_APPROVAL=I_APPROVE_ISOLATED_EXISTING_OPERATOR_LOGIN_ONLY; para vinculación inicial solamente TALA_TELEGRAM_INDEPENDENT_OPERATOR_ENROLL_APPROVAL=I_APPROVE_REVIEWED_EXISTING_OPERATOR_LINK_ONLY. No habilitar si no existe vínculo M4/M1 aprobado, membresía/sucursal o conductor autorizado. El operador abre Mini App, acepta política, elige rol, ingresa sus credenciales M4 y confirma vincular; no usar chat para contraseñas. Retirar enrollmentAllowed y flag tras revisión y actualizar hash bajo gate de arranque. No revivir vínculos revocados. Probar login, logout, expiración, revocación y aislamiento por rol antes de aceptación. No publicar ni abrir registro.

### Preflight de roster independiente (candidato)
El plan --inspect-menu-digital verifica archivo privado/hash y proyecta únicamente conteos de operadores, merchants, drivers, vínculos existentes y enrolamientos pendientes; comprueba M4 activo/rol, vínculo M4/M1 no revocado, dueño M6 y staff, sucursal/membresía M1 o perfil repartidor aprobado, asociación Telegram exacta y no revocada. No emite sesiones ni modifica datos; el mismo control se ejecuta al iniciar el modo credenciales. `sessionVerified:false` requiere todavía login real, consentimiento y evidencia por operador. El planner conserva salida no GO (exit 1) incluso con roster correcto; no sustituye historial, respaldo ni revisión de arranque. No imprimir roster ni credenciales.

### Auditoría de un pedido Hosted Food completado (candidato)
Desde checkout exacto revisado en Kali, usar Node 24 y pilot.env privado: `node --env-file="$HOME/.config/tala-telegram/pilot.env" modules/integration/scripts/native-food-hosted-audit-lab.ts REFERENCIA8` (sustituir referencia por ocho hex minúsculos de un pedido ya entregado). Cinco pools PG18 loopback 15465 con default_transaction_read_only. Comprueba Hosted, hecho M8, hold M6, líneas M1, PIN consumido y evento/outbox terminal, journal canónico M3, claim driver o ausencia pickup, cupón si corresponde y ledger retenido. No imprime UUIDs, PIN, secretos, direcciones ni credenciales. No consulta Stripe remoto, no hace writes ni repara pedidos. Aceptación remota y notificación/dispositivo requieren evidencia aparte. Ejecutar sin mutaciones concurrentes; lecturas entre DB no son snapshot atómico. Reembolsos y pedidos no entregados quedan fuera del alcance de esta herramienta.
