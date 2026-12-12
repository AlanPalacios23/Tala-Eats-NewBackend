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
 git merge-base --is-ancestor "$REF" "origin/$BRANCH"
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
