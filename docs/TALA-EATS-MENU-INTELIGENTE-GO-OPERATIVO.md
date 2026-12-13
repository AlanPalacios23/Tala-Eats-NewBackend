# Menú Inteligente V1.0 — preparación GO
Referencia funcional certificada: 48889e4d180e0db4aa517c36aae350068e9dab92 (8/8).
Este documento y las herramientas de revisión no autorizan despliegue ni operación comercial.
## G0.1–G0.2: historial y plan forward-only
Desde un checkout de preparación, no el proceso activo:
```bash
SHA="$(git rev-parse HEAD)"
node scripts/telegram-kali-migration-history.mjs --manifest "$SHA"
node scripts/telegram-kali-migration-history.mjs --template "$SHA"
```
La plantilla queda UNREVIEWED. Guardarla en un archivo privado; comparar cada base
con el inventario real y registros originales. No deducir un SQL aplicado por
la existencia de una tabla. Para cada base revisada, anotar estado
REVIEWED_EXISTING o REVIEWED_ABSENT, hash SHA-256 de la evidencia revisada y
los registros aplicados {path,blob,sha256} exactos. No copiar los 120 registros
del manifiesto a ciegas. Un hueco, SQL desconocido, checksum cambiado o evidencia
ausente bloquea el plan. El hash de evidencia es una referencia de auditoría,
no autenticación automática de la base. No compartir secretos, filas o URLs.
```bash
node scripts/telegram-kali-migration-history.mjs --review "$SHA" /ruta/privada/historial.json
```
El resultado HISTORY_PLAN_REVIEWED es un plan, no autorización de ejecución.
CI ensaya el plan en clusters desechables; Kali debe aportar evidencia propia.
No ejecutar --prepare del instalador sobre datos existentes. No resembrar.
No usar comandos de producción, 15435 ni 15445. El LAB previsto es PG18 loopback 15465.
## G0.3–G0.6: condiciones aún abiertas
1. Inventario real del checkout, DB, versiones, puertos, roles, configuración 600,
   medios 700 y accesos M4/M1/M6. Confirmar que las claves de identidad y QR
   existentes se conservan. No activar aprobaciones automáticamente.
2. Ventana de mantenimiento autorizada, congelar todos los escritores LAB y
   verificar respaldo de DB, medios y configuración. Restaurar en cluster aislado,
   comparar datos/ACL/checksums y probar rollback; pg_restore --list no es restore.
3. Solo tras revisión humana, preparar executor forward-only que journalice cada
   SQL y su checksum en la misma transacción cuando sea posible; tratar
   operaciones no transaccionales y creación de DB como pasos separados,
   con inspección previa/posterior. No existe un ejecutor Kali autorizado aún.
4. Arranque por SHA certificado, sin otro proceso con el mismo bot/token,
   configuración privada exacta y prueba de dependencias. Política PM2 opt-in:
   ensayar pérdida de conexión, parada y reinicio; no asumir recuperación del
   servidor completo ni habilitar arranque automático sin aprobación.
5. Ingreso HTTPS exclusivamente para POST /stripe/test/mesa y GET
   /checkout/resultado y /checkout/cancelado. Denegar /mesa/* públicamente;
   mantener panel local o acceso privado autenticado. Probar rutas negativas,
   firma inválida y webhook real TEST sin compartir credenciales.
6. Aceptación operativa con testers permitidos y números sintéticos: QR, mesa,
   carrito, personalización, pago TEST, cocina, servicio, cierre, comprobante,
   reembolso y recuperación. Verificar finanzas retenidas y ausencia de LIVE.
## GO
CI no certifica la configuración real. Mantener commercialReady=false, LIVE,
payouts y HTTP comercial deshabilitados. GO privado requiere inventario,
historial, restore, configuración y aprobación de mantenimiento; GO comercial
requiere nueva certificación y retiro explícito de restricciones sintéticas.

## Verificación de integridad del respaldo v2
La herramienta de backup registra hashes también para pilot.env y lab-role.json.
Guardar por separado el SHA-256 de manifest.json obtenido al crear el respaldo.
```bash
node scripts/telegram-kali-backup-verify.mjs /ruta/privada/predeploy-XXXX SHA_ORIGEN HASH_MANIFIESTO
```
La verificación es de solo lectura, deniega archivos alterados, symlinks y permisos
inseguros. No prueba que los dumps puedan restaurarse: el ensayo con el respaldo
real sigue siendo obligatorio. Los manifiestos v1 requieren revisión independiente.

## G0.5 — Separación de listeners
El receptor TEST escucha en 127.0.0.1:TALA_DINE_IN_STRIPE_TEST_PORT (ejemplo 18289). Cocina requiere un puerto distinto TALA_DINE_IN_STAFF_PORT (ejemplo 18290), también loopback. El primero solo admite webhook POST y retornos GET explícitos; nunca despacha /mesa/*, ni siquiera con Host local. No publicar el segundo en Cloudflare. Verificar ocupación de puertos y túnel real antes de arrancar; los valores son ejemplos, no inventario de Kali.

## G0.3 — Barrera de arranque manual
El arranque Menú Digital exige un expediente privado en ~/.config/tala-telegram/menu-digital-go (700). Ocho archivos JSON 600: ci, inventory, migrations, backup-integrity, restore, merchant-scope, network-isolation, pm2-single-instance, cada uno con su evidencia real sanitizada. El operador autorizado conserva review.json (600) con version=1, profile=menu-digital-private-test, source SHA completo actual, configSha256 del pilot.env exacto, reviewedAt UTC (máximo 24 horas), commercialReady=false, approval=I_APPROVE_REVIEWED_PRIVATE_MENU_DIGITAL_START_ONLY y evidence [{name,status:"REVIEWED_PASS",sha256}] por cada archivo. No crear PASS artificiales. La herramienta comprueba hashes y permisos; no consulta GitHub ni certifica el contenido de esos expedientes por sí sola. No habilita comercio. Las reanudaciones automáticas de PM2 se rigen por su política independiente; validar esa política en Kali antes de aprobarla.

## G0.1 — Journal transaccional en ensayo CI
El ensayo aplica los SQL pendientes revisados con un journal de base de datos y hash exacto dentro de la misma transacción, un lock de migración y rechazo de SQL fuera de la envoltura BEGIN/COMMIT. Inyecta un fallo previo al commit, verifica rollback y repite cada migración desde una conexión nueva sin ejecutar DDL nuevamente. Los pasos de creación de bases y la adopción del historial anterior siguen separados; el único ejecutor conectado autorizado por ahora es CI desechable. No ejecutar contra Kali hasta revisar la evidencia real y el procedimiento de mantenimiento.

## G0.6 — Pérdida de lease y recuperación
El estado PostgreSQL conserva un advisory lock por bot. Una pérdida inesperada de la conexión o fallo de commit del estado notifica al runtime y provoca salida 78, sin reinicio automático; un segundo proceso que encuentre el lease ocupado también debe detenerse. El cierre deliberado no dispara la alerta. La prueba DB termina exclusivamente el backend de la fixture y exige que un nuevo proceso recupere la sesión y deduplicación previas. PM2 limita reinicios consecutivos inestables (no una cuota total de reinicios); el ensayo real de PM2, arranque de host y revisión de operaciones pendientes sigue siendo obligatorio en Kali. La salida fatal puede interrumpir trabajo en curso; revisar conciliación durable antes de reanudar.

## Cierre adicional: reanudación y PM2
El reconciliador comprueba el journal contra el plan revisado y exige un prefijo exacto de commits por DB y en orden del plan. Rechaza checksums, SHA obsoleto, duplicados y huecos. El ensayo CI lee el journal antes y después de aplicar pendientes. El ensayo PM2 usa la política existente con un proceso sintético, PM2_HOME desechable y PM2 7.1.4 instalado solo en RUNNER_TEMP: verifica reinicio temporal, cierre controlado y no reinicio ante 0/78. No añade dependencia de runtime ni cambia PM2 de Kali. La prueba no equivale a reboot real del servidor ni recuperación del bot real. El ejecutor de Kali sigue condicionado a inventario, historial y restore reales; no crear ni adoptar bases desconocidas automáticamente.

## G0.1 — Executor local revisado (sin ejecutar en Kali)
La herramienta scripts/telegram-kali-reviewed-upgrade.mjs acepta --inspect y --apply I_APPROVE_REVIEWED_QUIESCED_KALI_TEST_UPGRADE_ONLY. Requiere checkout limpio Node 24, PG18 127.0.0.1:15465, rol tala_telegram_lab y data_directory exacto del LAB. Configuración privada completa con flags comerciales false. Expediente 700 ~/.config/tala-telegram/menu-digital-upgrade con history.json, restore.json y approval.json (600). Approval: version=1, source SHA, configSha256, historySha256, reviewedAt UTC (<24h), restoreVerified=true, writersStopped=true, commercialReady=false, backupSource SHA, backupId predeploy-..., backupManifestSha256 y restoreEvidenceSha256. Revisar manualmente las evidencias y detener todos los escritores antes de aplicar; la herramienta verifica hashes, respaldo y ausencia de sesiones, pero no acredita por sí sola el restore ni impide que un servicio externo se vuelva a conectar. No iniciar servicios durante mantenimiento. Bloquea historial ambiguo, incluyendo DB creada sin journal tras interrupción; revisar esa DB manualmente antes de continuar. No aplica LIVE, no siembra, no inicia PM2. El ensayo conectado previo es CI desechable, el wrapper local requiere prueba real autorizada.

## Cierre de equivalencia CI/Kali
Los ensayos PG16/18 invocan el mismo coordinador executeReviewedUpgrade que el wrapper local: actualización completa y repetición sin DDL. El wrapper verifica que los archivos de backup cubran exactamente las bases del baseline revisado, que la identidad de cada conexión psql corresponda al cluster LAB y que la inspección rechace una existencia de DB incompatible con el historial. Mantener la ventana de mantenimiento exclusiva; no confundir las pruebas CI con ejecución del wrapper o restore real en Kali.
