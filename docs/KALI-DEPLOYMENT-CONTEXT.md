# TALA EATS — Inventario operativo y ruta oficial de despliegue en Kali

**Referencia permanente.** Leer este documento antes de preparar cualquier despliegue de Food, Menú Inteligente, Wallet o Crece. Última comprobación aportada por el operador: 18-dic-2026, 01:35 CST (México). No es una autorización de producción ni evidencia de que un servicio permanezca online.

## 1. Instalaciones existentes: no confundirlas

| Entorno | Ruta / destino | Uso |
|---|---|---|
| Piloto privado Telegram | `~/tala-telegram-pilot` (en el host existente, `/home/alan/tala-telegram-pilot`) | **Única instalación que se actualiza para Food y Menú Inteligente** |
| Core v2 staging histórico | `~/tala-core-v2-stage` | Diagnóstico/ensayos RC5; NO es el piloto Telegram |
| Laboratorio PostgreSQL persistente | `~/.local/share/tala-telegram-lab/data` | Datos TEST existentes; no reinicializar |
| Configuración privada | `~/.config/tala-telegram/pilot.env` | Reutilizar y revisar en el host; nunca subir ni imprimir el contenido |
| Respaldo privado | `~/.local/share/tala-telegram-lab/backups/` | Respaldo y restauración verificada; no subir archivos a GitHub |
| PM2 dedicado | `PM2_HOME="$HOME/.pm2-tala-telegram"` | Solo procesos del piloto; no confundir con PM2 global |

Repositorio de origen: `AlanPalacios23/Tala-Eats-NewBackend`. Usuario de servicio no root. Node.js 24, TypeScript, PostgreSQL 18, PM2. Redis y Cloudflare son componentes históricos del ecosistema; verificar su estado y configuración cuando sea pertinente, no reinstalarlos.

| Servicio | Identificador / puerto |
|---|---|
| Bot Telegram | `tala-eats-telegram` (PM2 dedicado) |
| Administración privada | `tala-eats-admin-lab` (PM2 dedicado) |
| Mini App Telegram | 18288 loopback |
| Administración | 18451 loopback |
| PostgreSQL piloto TEST | 127.0.0.1:15465; rol `tala_telegram_lab` |
| PostgreSQL staging histórico | 15435; separado, no migrar desde el piloto |
| PostgreSQL LIVE histórico | 15445; **NO TOCAR** |
| Core v2 diagnóstico RC5 | 18286; no es el servicio Telegram |

No publicar tokens, credenciales, URL de conexión, datos de usuarios, claves Stripe, roster, direcciones privadas de red ni archivos de respaldo en este repositorio público.

## 2. Diez bases TEST de la instalación existente

El despliegue anterior del 12-dic-2026 registró diez bases listas, un backup y un ensayo de restore aislado. No se presume que su estado actual sea idéntico: comprobar disponibilidad e historial antes de migrar.

| Dominio | Base TEST |
|---|---|
| M1/M2 Pedidos/logística | tala_core_v2_test |
| M3 Finanzas | tala_finance_v2_test |
| M4 Usuarios | tala_users_v2_test |
| M5 Notificaciones | tala_notifications_v2_test |
| M6 Restaurantes | tala_restaurants_v2_test |
| M7 Ubicaciones | tala_locations_v2_test |
| M8 Pagos | tala_payments_v2_test |
| M9 Seguridad | tala_security_v2_test |
| M10 Analítica | tala_analytics_v2_test |
| M11 Integración | tala_integration_v2_test |

## 3. Último despliegue y nueva versión candidata

- El 12-dic-2026 se actualizó el piloto existente en `~/tala-telegram-pilot`, con backup y restore aislado; bot y admin reportados online y endpoints locales PASS. El HEAD anterior se confirmó nuevamente por terminal el 18-dic: `1029a4253fa21c0681e8bcfe5dfa1a101e7fc0da`.
- Staging RC5 separado: HEAD observado `9cde1d884ecd9492115276fed0089b945a841570`, no utilizar como origen del piloto. No borrar locks locales sin revisar.
- Candidato privado Food + Menú Inteligente RC2: `release/food-menu-private-rc2`, SHA inmutable para esta operación `f71a96abec7f6f78647c0dff4ab9cef8052c5a9e` ([PR #252](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/252)). Seis workflows SUCCESS, M11 [run 50238917272](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/50238917272). PASS LAB no es GO comercial.
- Comparación Git real: 102 SQL en la versión anterior, 133 en RC2; 31 nuevos, 0 previos modificados, 0 eliminados. **No equivale a historial instalado**. Los 61 SQL de M11 forman parte de los 133. Verificar baseline, checksums y ausencia antes de aplicar solo pendientes.
- Estado host 18-dic-2026: fetch de RC2 en la carpeta del piloto completado, HEAD anterior conservado. Worktree temporal de revisión preparado con 10 locks versionados y dependencias de integración. PostgreSQL 18.4 piloto arrancó y reportó recuperación/fsync progresivo, todavía rechazaba conexiones a la última observación. Perfil privado anterior no listo para Food/Menu nuevo; no activar flags de forma indiscriminada. No se aplicaron DDL ni se reinició PM2. `NO-GO comercial`.

## 4. Procedimiento habitual para cualquier despliegue privado

1. Trabajar siempre desde `cd ~/tala-telegram-pilot`. No clonar otra instalación permanente, no usar la carpeta RC5 staging para reiniciar el bot.
2. Confirmar el SHA previamente certificado y descargar la rama candidata; comprobar repo, HEAD y estado. No cambiar el checkout activo mientras sus servicios estén ejecutándose:
   ```bash
   cd ~/tala-telegram-pilot
   git status -sb
   git rev-parse HEAD
   /usr/lib/postgresql/18/bin/pg_isready -h 127.0.0.1 -p 15465
   ```
3. Si PostgreSQL no acepta conexiones, comprobar el estado y el log del piloto. El script existente `deploy/kali-telegram-lab.sh --start-db` inicia la instancia persistente (verificar destino antes). **No usar --prepare para un LAB existente, borrar PID, resetear WAL ni forzar un reinicio durante recuperación.**
4. Reutilizar scripts de candidato: `deploy/kali-food-menu-rc1-preflight.sh` (solo inventario; nombre histórico), `scripts/telegram-kali-deployment-plan.mjs`, `scripts/telegram-kali-migration-history.mjs`, `scripts/telegram-kali-backup-lab.mjs`, `scripts/telegram-kali-backup-verify.mjs`, `scripts/telegram-kali-reviewed-upgrade.mjs`. No fabricar evidencia de historial/restauración. Congelar escrituras del piloto, respaldo privado, restore en destino aislado, revisión de DDL y rollback; aplicar solo la lista confirmada.
5. Revisar perfil privado combinado Food/Menu, identidad, operadores, Stripe TEST, configuración de red y guard de arranque. No copiar flags de activación masivamente ni reutilizar claves LIVE; conservar claves estables y no exponer secretos. La evidencia de arranque revisado es obligatoria.
6. Tras las verificaciones y mantenimiento autorizado, actualizar el checkout existente al SHA fijo, instalar solo dependencias necesarias con locks y sin scripts no revisados; usar `deploy/kali-telegram-bot.sh --check` y procedimiento de arranque revisado. Reiniciar solo los procesos autorizados del PM2 dedicado. Un único bot con el mismo token.
7. Ejecutar aceptación privada de Food delivery/pickup, Menú Inteligente QR individual/grupal, Wallet/contabilidad, administración, Crece (solo capacidades aceptadas), Telegram y Stripe TEST. Registrar SHA exacto, resultados y evidencia sanitizada. No declarar PASS SERVER hasta ejecutar pruebas reales.
8. Conservar NO-GO comercial hasta aceptación y autorización separadas. Nunca tocar 15435/15445, PM2 global, servicios ajenos, túneles públicos, cobros reales, transferencias o payouts.

Para reducir trabajo y costos: no reinstalar infraestructura, no duplicar módulos y automatizar comprobaciones sin omitir gates. No añadir Ride, Market, Express o WhatsApp en esta fase. El documento de aceptación del candidato está en [RC1 Food/Menu](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/blob/f71a96abec7f6f78647c0dff4ab9cef8052c5a9e/docs/RC1-FOOD-MENU-PREPRODUCTION-ACCEPTANCE.md).

## 5. Regla de continuidad

Actualizar el corte operativo de este documento con fecha, SHA realmente desplegado, servicios verificados, migraciones aplicadas, evidencia de respaldo/restore y bloqueos abiertos. El README de main enlaza esta referencia; la rama candidata certificada permanece separada. No confundir una descarga, un commit o un CI verde con un despliegue real. En futuras conversaciones, comenzar por este documento y la evidencia más reciente del host.

### Corte operativo 18-dic-2026 — UPDATE real de bases PASS
- Operador confirmó PostgreSQL 15465 accepting connections tras recuperación; respaldo privado predeploy-db3QOj: 10 archivos verificados, restauración aislada 10/10 PASS, ensayo forward 31/31 PASS y cuatro diferencias de formato CHECK revisadas (AND asociativo; sin cambio semántico).
- Actualizador real reportó `REVIEWED_UPGRADE_APPLIED`, `applied:31`, `created:0`, `remaining:0` y `RC2_DATABASE_UPGRADE_COMPLETED` para SHA f71a96abec7f6f78647c0dff4ab9cef8052c5a9e. No repetir DDL. Comercial false, serverStartRequested false.
- Checkout activo todavía en SHA anterior 1029a425: Git bloqueó switch por diez package-lock.json locales no versionados. Respaldar solamente esos archivos fuera del repositorio, checkout RC2 exacto, instalar locks versionados, revisar perfil privado y arrancar de forma controlada. No declarar despliegue operativo hasta verificar servicios. No LIVE/payouts.

### Corte operativo posterior — código RC2 instalado
Operador reportó HEAD f71a96ab y diez instalaciones npm ci correctas; salida RC2_CODIGO_ACTUALIZADO=PASS. El checkout anterior UX10 1029a425 contiene 16 commits que Git señaló sin rama local asociada; conservar referencia explícita de rollback/histórico. Comparación de árboles detecta cinco módulos chat-* históricos y seis documentos UX que no están con esos nombres en RC2; no asumir equivalencia funcional sin revisar el flujo nativo y pruebas de aceptación. No fusionar a ciegas. El nuevo perfil privado y arranque revisado siguen pendientes; no hay GO comercial.

### Corte 18-dic-2026 — arranque privado RC2 reportado ONLINE
- Configuración combinada `food-menu-private-test` comprobada ready=true, checks=[]; activada desde borrador con ocho evidencias de prearranque. No publicar configuración ni credenciales. Tarifa sintética de ensayo: 3000 centavos base, 500 centavos/km, máximo 10000 m; no tarifa comercial.
- Test local: 315/316 PASS; fallo del test de subprocess por carga .ts sin loader en Node 24.21.0. Control negativo del runtime ejecutado explícitamente con tsx: exit 78, TELEGRAM_PRIVATE_START_REVIEW_REQUIRED, CONTROL_SEGURIDAD=PASS. Gate exacto PRIVATE_START_EVIDENCE_REVIEWED; test original sigue FAIL, no afirmar 316/316.
- Operador reportó PM2 dedicado: tala-eats-telegram online (0 reinicios; 64.8 MB) y tala-eats-admin-lab online (0 reinicios; 64.7 MB). Se recreó definición admin con admin-lab.env existente y entrypoint modules/integration/scripts/admin-runtime-lab.ts. No duplicar procesos. Bot respuesta efectiva, salud de endpoints, Stripe TEST remoto y aceptación Food/Menu/Crece/Wallet aún por comprobar. No GO comercial, no LIVE.


### Corte 18-dic-2026 — RC2 registro privado corregido y validado
- PR #253 SHA `108badab955ca448262e1b7e419fd71ee9643cbf`: seis CI SUCCESS; M11 integración 137/137 PASS y tres jobs SUCCESS. Operador ejecutó actualizador `fac55cdbf4dc6c03c2e20272caa0874f18e7d98c` y confirmó `HOTFIX_CI_PASS=6/6`, `EXISTING_DATABASES=10/10; MIGRATIONS_UNCHANGED=31`, control negativo PASS, bot y admin ONLINE sin reinicios, `RC2_REGISTRATION_HOTFIX=ONLINE`.
- Aceptación privada observada a las 12:32–12:36 CST: registro mediante contacto propio de Telegram concluyó con confirmación de cuenta vinculada; entradas Food domicilio y recogida respondieron y listado inicial de restaurantes disponible. No se incluyen capturas ni datos personales. P0 registro cerrado en piloto para el caso observado; no certifica registro público o SMS.
- Siguiente prueba: pedido Food pickup con catálogo, carrito, confirmación, Stripe TEST firmado, preparación, PIN y cierre contable. Delivery, Menú Inteligente, Crece y Wallet pendientes de aceptación real integral; no LIVE, `commercialReady=false`.
