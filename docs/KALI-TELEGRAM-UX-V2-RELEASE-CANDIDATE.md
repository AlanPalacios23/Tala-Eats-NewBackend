# TALA EATS Food — candidato UX/UI 2.0 para Kali
Fecha: 12-dic-2026. Estado: PREPARED_FOR_PRIVATE_DEPLOYMENT / KALI_PREFLIGHT_PENDING / NO_GO_LIVE.
Commit funcional fijado: `1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da`.
Base comparada: `41e57dfda560af2096ca6134e4a272ae5d99620b`. PR [#28](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/28) en borrador, mergeable clean; no fusionado.
No se ejecutó ningún cambio en Kali. El candidato es privado, no una autorización comercial.

## Evidencia de admisión
| Suite | Run | Resultado |
|---|---|---|
| Telegram | [48932450719](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48932450719) | pilot 107/107, 0 fallos; demo-catalog, Chromium, WebKit SUCCESS |
| Core v2 Pedidos | [48932450726](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48932450726) | SUCCESS |
| M11 | [48932450801](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48932450801) | suite final 117/117, 0 fallos; upgrade PG16 y PG18 SUCCESS |

UX10 integrated chat journey y canonical financial boundaries: PASS. Total ocho trabajos exitosos. Las pruebas de CI utilizan laboratorio, no dispositivos ni Stripe remoto.

## Inventario de cambios
Comparación base → candidato: 16 commits, 21 archivos, 0 commits detrás de base. Seis documentos, runtime Telegram, laboratorio visual, módulos chat-first (onboarding, catálogo, medios, checkout, personalización, servicio), tema común y dos archivos de pruebas. Sin cambios en migraciones, lockfiles, dependencias, deploy scripts o servicios financieros respecto a la base. No significa que una instalación anterior tenga esas migraciones o dependencias: comprobar su SHA real y delta completo antes de admitir la actualización. Si está fuera de la ascendencia o cambia componentes ajenos a la lista, detener y preparar candidato reconciliado, sin reset forzado ni cherry-pick a ciegas.

## Fase A — Preflight de fuente (sin detener servicios)
Desde la raíz del checkout piloto existente, usuario de servicio no root. Solo git fetch modifica refs/objetos locales; no cambia el checkout, DB, PM2 ni config. No mostrar archivos privados. Este bloque es una puerta inicial, no una prueba de salud completa.

```bash
(
 set -euo pipefail
 REF=1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da
 BRANCH=design/telegram-chat-first-ux-v2
 CFG="$HOME/.config/tala-telegram/pilot.env"
 [[ $(id -u) != 0 ]]
 [[ -z $(git status --porcelain --untracked-files=no) && ! -e .env ]]
 [[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]]
 [[ -f "$CFG" && ! -L "$CFG" && ! -L "$(dirname "$CFG")" ]]
 [[ $(stat -c '%u:%a' "$CFG") == "$(id -u):600" ]]
 [[ $(stat -c '%u:%a' "$(dirname "$CFG")") == "$(id -u):700" ]]
 git fetch origin "$BRANCH"
 git merge-base --is-ancestor "$REF" FETCH_HEAD
 CURRENT=$(git rev-parse HEAD)
 printf 'CURRENT_SHA=%s\nCANDIDATE_SHA=%s\n' "$CURRENT" "$REF"
 if ! git merge-base --is-ancestor "$CURRENT" "$REF"; then
   echo SOURCE_GATE=BLOCKED_DIVERGED; exit 1
 fi
 git diff --name-only "$CURRENT" "$REF" | awk '
  !/^docs\// && !/^src\/modules\/telegram\// && !/^scripts\/(telegram-bot-runtime|ux-browser-lab)\.mjs$/ && !/^tests\/telegram-[^/]+\.test\.mjs$/ { print "OUT_OF_SCOPE=" $0; bad=1 }
  END {exit bad?1:0}'
 echo SOURCE_GATE=PASS
 [[ -x modules/integration/node_modules/.bin/tsx ]]
 echo RUNNER_PRESENT=YES
 echo KALI_RUNTIME_PREFLIGHT=REQUIRED
)
```

Si git diff encuentra cambios ajenos al alcance UX, no actualizar; revisar con el operador. No instalar dependencias sobre un proceso activo. Un SHA histórico de acta no sustituye la comprobación real.

## Fase B — Admisión operativa antes de mantenimiento
Reutilizar inventario y backup documentados en [plan previo](KALI-TELEGRAM-UNIFIED-DEPLOYMENT-READINESS.md), y acta [11-dic](KALI-TELEGRAM-PILOT-ACCEPTANCE-2026-12-11.md), conservando el alcance de sus evidencias. Verificar:
- PG18 TEST local 15465 y diez DB, historial y objetos esperados; no tocar stage/live 15435/15445.
- PM2_HOME dedicado $HOME/.pm2-tala-telegram, exactamente un bot tala-eats-telegram en el checkout correcto; verificar PID, CWD y estado sin imprimir entorno de proceso. Inventariar admin y workers independientes, sin reiniciarlos por defecto.
- Puerto Mini App local 18288 y ruta HTTPS existente, Cloudflare Tunnel, Redis si aplica; confirmar salud y configuración real, no asumirla.
- Config 600, directorio 700, claves y allowlist existentes, solo LAB; conservar flags y aprobaciones privadas sin agregar nuevas. Rich catalog sigue opt-in y no se habilita por esta liberación. No imprimir ni compartir token, initData, URLs de DB, claves ni config.
- Ventana autorizada, escrituras drenadas y backup de LAB/config/medios con restore verificado en destino desechable. No reseed, no DDL automático, no crear otro bot.

## Fase C — Actualización autorizada (no ejecutar hasta aprobar A/B)
1. Guardar SHA anterior y evidencias sanitizadas; congelar nuevas compras de prueba y drenar bot. Confirmar que no hay otra instancia con el token.
2. Detener únicamente el proceso dedicado con el procedimiento existente de deploy/kali-telegram-bot.sh --stop, previa comprobación de PM2_HOME y nombre.
3. Actualizar el checkout existente al SHA fijo mediante git switch --detach del candidato, sin reset destructivo. Mantener configuración y archivos privados. Si el checkout no estaba limpio o no coincide con el plan, detener.
4. Verificar sintaxis, dependencias y preflight privado existentes. No aplicar migraciones por rutina; el delta admisible no cambia DDL. El comando --start del script existente ejecuta --check antes de arrancar: ese gate técnico es obligatorio incluso si las pruebas físicas se hacen posteriormente.
5. Arrancar solo el bot dedicado con el script existente y su aprobación privada previamente autorizada. Confirmar PM2 online, un único poller, health HTTP loopback y ruta Mini App HTTPS. No habilitar cobros, flags nuevos, worker ni admin por arrastre.
6. Registrar SHA instalado y salud inicial. No certificar UX10 todavía.

## Fase D — Pruebas posteriores al despliegue
Usar [matriz UX10 de 22 criterios](TELEGRAM-UX10-INTEGRAL-CERTIFICATION.md). Primero smoke de bienvenida/consentimiento, catálogo, Mini App y aislamiento; después compra sintética para recoger y a domicilio con cuentas independientes, estados, PIN, cierre contable y reintentos. Stripe remoto TEST solo en prueba autorizada separada, jamás LIVE. Revisar UX en Android/iOS. Casos BLOCKED de implementación siguen abiertos: no sustituirlos por una aprobación de salud.

## Reversión
Ante fallo de arranque, acceso, inconsistencia de sesión o regresión de seguridad: detener solo el candidato, volver al SHA anterior registrado (checkout limpio), reutilizar config estable y arranque privado anterior; verificar salud y registros. Si hubo nuevas escrituras, reconciliar antes de restaurar datos; no restaurar a ciegas ni eliminar pedidos. Respaldos no se suben al repo. Mantener estado NO_GO_LIVE.

## Continuidad del despliegue previo — 12-dic-2026
Se recuperó el historial del operador: checkout /home/alan/tala-telegram-pilot, usuario alan, PM2_HOME dedicado, bot y admin online, último SHA reportado a8b6d253a5ae51a2cd781f9dcd4fecc31ed37145. Automatización financiera y FINANCE_RETRY_WORKER reportados PASS; hubo resultados contradictorios de HTTP loopback, por lo que se exige comprobar de nuevo. No se dispone de acceso directo al host.

GitHub compara ese SHA con 1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da: ahead 38, behind 0, 25 archivos. El delta incluye el adaptador de disponibilidad de sucursal, además de customer-browser y miniapp-server; no hay migraciones, lockfiles, dependencias ni cambios de worker financiero. La Fase A genérica anterior usa un alcance más estrecho basado en la rama base del PR; para este SHA histórico se utiliza la puerta exacta siguiente, que no permite un baseline distinto. No instalar si la versión real difiere.

### Puerta inicial específica del host
```bash
(
  set -euo pipefail
  cd "$HOME/tala-telegram-pilot"
  REF=1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da
  PREV=a8b6d253a5ae51a2cd781f9dcd4fecc31ed37145
  BRANCH=design/telegram-chat-first-ux-v2
  CFG="$HOME/.config/tala-telegram/pilot.env"
  export PM2_HOME="$HOME/.pm2-tala-telegram"
  [[ $(id -un) == alan ]]
  [[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]]
  [[ -z $(git status --porcelain --untracked-files=no) && ! -e .env ]]
  [[ -f "$CFG" && ! -L "$CFG" && ! -L "$(dirname "$CFG")" ]]
  [[ $(stat -c '%u:%a' "$CFG") == "$(id -u):600" ]]
  [[ $(stat -c '%u:%a' "$(dirname "$CFG")") == "$(id -u):700" ]]
  git fetch origin "$BRANCH"
  git merge-base --is-ancestor "$REF" FETCH_HEAD
  CURRENT=$(git rev-parse HEAD)
  printf 'CURRENT_SHA=%s\nCANDIDATE_SHA=%s\n' "$CURRENT" "$REF"
  if [[ "$CURRENT" != "$PREV" ]]; then echo BASELINE_REVIEW_REQUIRED; exit 1; fi
  git merge-base --is-ancestor "$CURRENT" "$REF"
  printf 'CHANGED_FILES=%s\n' "$(git diff --name-only "$CURRENT" "$REF" | wc -l)"
  [[ -x modules/integration/node_modules/.bin/tsx ]]
  [[ -S "$PM2_HOME/rpc.sock" ]]
  pm2 jlist | node --input-type=module -e 'let data="";for await(const c of process.stdin)data+=c;const ps=JSON.parse(data);const bot=ps.filter(p=>p.name==="tala-eats-telegram");if(bot.length!==1||bot[0].pm2_env.status!=="online"||bot[0].pm2_env.pm_cwd!==process.cwd())throw Error("BOT_PM2_GATE_FAILED");console.log("BOT_PM2=PASS");console.log("ADMIN_PM2="+(ps.some(p=>p.name==="tala-eats-admin-lab"&&p.pm2_env.status==="online")?"ONLINE":"REVIEW"));'
  /usr/lib/postgresql/18/bin/pg_isready -h 127.0.0.1 -p 15465 -q
  echo LAB_PG_PORT=READY
  curl -fsS --max-time 10 http://127.0.0.1:18288/telegram/ -o /dev/null
  echo MINIAPP_LOOPBACK=PASS
  curl -fsS --max-time 10 http://127.0.0.1:18451/admin-lab/ -o /dev/null
  echo ADMIN_LOOPBACK=PASS
  echo PREFLIGHT_INITIAL=PASS
  echo BACKUP_AND_MAINTENANCE_GATE=REQUIRED
)
```

Este bloque no detiene, arranca ni modifica servicios o DB. La disponibilidad de puerto PostgreSQL no valida esquema o identidad. Revisar backup actualizado, restore, permisos y aislamiento antes de cualquier mantenimiento. No confundir PREFLIGHT_INITIAL=PASS con autorización de instalación. Si falla HTTP, no reiniciar a ciegas; revisar bind y logs filtrados. No ejecutar --prepare; no resembrar. Mantener worker financiero y admin sin reiniciar salvo necesidad comprobada. Validaciones físicas después de actualización. El candidato permanece fijado a 1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da.

### Delta revisado desde último SHA reportado
- `docs/KALI-TELEGRAM-PILOT-ACCEPTANCE-2026-12-11.md`
- `docs/TELEGRAM-CHAT-FIRST-UX-V2.md`
- `docs/TELEGRAM-UX02-UX03-ACCEPTANCE.md`
- `docs/TELEGRAM-UX03-UX05-ACCEPTANCE.md`
- `docs/TELEGRAM-UX04-UX06-UX07-ACCEPTANCE.md`
- `docs/TELEGRAM-UX08-UX09-UX10-ACCEPTANCE.md`
- `docs/TELEGRAM-UX10-INTEGRAL-CERTIFICATION.md`
- `modules/integration/adapters/telegram-restaurant-directory-lab.ts`
- `scripts/telegram-bot-runtime.mjs`
- `scripts/ux-browser-lab.mjs`
- `src/modules/telegram/catalog-browser.mjs`
- `src/modules/telegram/catalog-view.mjs`
- `src/modules/telegram/chat-checkout.mjs`
- `src/modules/telegram/chat-custom-selection.mjs`
- `src/modules/telegram/chat-directory.mjs`
- `src/modules/telegram/chat-media.mjs`
- `src/modules/telegram/chat-service.mjs`
- `src/modules/telegram/customer-browser.mjs`
- `src/modules/telegram/miniapp-server.mjs`
- `src/modules/telegram/onboarding.mjs`
- `src/modules/telegram/pilot.mjs`
- `src/modules/telegram/respond.mjs`
- `src/modules/telegram/workspace-theme.mjs`
- `tests/telegram-catalog-ux.test.mjs`
- `tests/telegram-pilot.test.mjs`

## Corrección de preflight observada en Kali
12-dic-2026: fetch de rama UX finalizó en FETCH_HEAD pero no materializó origin/design/telegram-chat-first-ux-v2 (refspec local limitado). Se valida el SHA certificado directamente contra FETCH_HEAD inmediatamente después del fetch explícito. No hay checkout ni cambios a servicios; conservar los demás guards. La primera ejecución se detuvo antes de comprobar PM2 o HTTP.

## Evidencia operativa reportada por Alan — 12-dic-2026, 10:46–10:52 CST
- SHA instalado a8b6d253a5ae51a2cd781f9dcd4fecc31ed37145; candidato 1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da. SOURCE_GATE=PASS; BOT_PM2=PASS; PG LAB 15465 accepting connections; MINIAPP_LOOPBACK=PASS; ADMIN_LOOPBACK=PASS; PREFLIGHT_INITIAL=PASS. Bot y admin online en PM2 dedicado.
- Mantenimiento: ambos procesos detenidos, script existente de backup en entorno isolated-lab ejecutado con aprobación privada. TELEGRAM_LAB_BACKUP_ARCHIVES=10; BACKUP_ID=predeploy-iehTlK; BACKUP_MEDIA=0; BACKUP_COMPLETED=PASS. Ambos procesos reanudados online. Cero archivos de medios respaldados no acredita existencia ni restauración de fotografías.
- Restore separado por socket privado en PG18 puerto 15467: CHECKSUMS=PASS; rol NOLOGIN creado; pg_restore --exit-on-error --single-transaction PASS en analytics, core, finance, integration, locations, notifications, payments, restaurants, security y users; RESTORE_DATABASES=10; clúster temporal detenido y eliminado; BACKUP_VERIFICATION=PASS. No se comprobó comparación de filas/huellas post-restore ni operación de aplicación sobre el restore. El manifest original conserva restoreVerified=false: evidencia externa reportada, no reescribirlo como si el generador lo hubiera probado. Los respaldos no se subieron al repo.
- Admisión para actualización privada de código, sin DDL ni dependencias nuevas respecto a SHA instalado. Mantener config, PM2 y servicios financieros; repetir comprobaciones de fuente y salud; pausar solo bot para checkout y arranque, conservar capacidad de reversión al SHA previo. No restaurar DB sobre escrituras posteriores. No usar --update-env ni activar nuevos flags. Sin despliegue observado todavía. UX10_FULL_ACCEPTANCE=NOT_CERTIFIED; REMOTE_STRIPE_TEST=NOT_CERTIFIED; COMMERCIAL_READY=false.

## Acta de despliegue privado — 12-dic-2026, 10:55 CST
Evidencia aportada por operador Alan: checkout previo a8b6d253a5ae51a2cd781f9dcd4fecc31ed37145 actualizado a 1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da (detached HEAD). SOURCE_UPDATE=PASS. Comprobación técnica local: 107 pruebas, 107 pass, 0 fail, 0 skipped, 0 cancelled; incluyen UX10 recorrido integrado y límites financieros. TECHNICAL_CHECK=PASS. Bot PM2 reiniciado; dos intentos iniciales curl al puerto 18288 rechazados durante arranque, luego MINIAPP_LOOPBACK=PASS. ADMIN_LOOPBACK=PASS; bot y admin online; no se reinició admin en esta actualización. PID y memoria observados al cierre: bot 64.9 MB, admin 64.8 MB; CPU host 24.5%, RAM host 50.8%, muestra puntual no prueba de carga. SHA final coincide con candidato. UX_V2_DEPLOYMENT=PASS; COMMERCIAL_ACTIVATION=false según salida del procedimiento. Sin rollback, DDL, reseed ni instalación de dependencias en el bloque ejecutado. Backup predeploy-iehTlK y restore aislado documentados anteriormente. Evidencia de terminal aportada por usuario, no acceso remoto independiente.

Estado: PRIVATE_DEPLOYMENT_PASS / LOCAL_TELEGRAM_TESTS_PASS / INITIAL_LOOPBACK_HEALTH_PASS. Pruebas físicas Telegram y aceptación integral UX10 pendientes. Verificar mensajes reales de bot y acceso HTTPS, después recorridos pickup y delivery con datos sintéticos, identidad y permisos, UX, PIN, conciliación, recuperación. No afirmar salud continuada, worker financiero nuevo, GPS, Stripe TEST remoto, notificaciones durables ni comercio real a partir del arranque. Mantener COMMERCIAL_READY=false, REMOTE_STRIPE_TEST=NOT_CERTIFIED y UX10_FULL_ACCEPTANCE=NOT_CERTIFIED. No repetir pedidos anteriores ni habilitar funciones bloqueadas para forzar PASS.
