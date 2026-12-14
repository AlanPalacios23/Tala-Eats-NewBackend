# TALA EATS — estrategia de portabilidad y migración limpia a producción

**Fecha de decisión:** 13 de diciembre de 2026 (México).  
**Alcance inicial:** TALA EATS Food / Menú Inteligente, Telegram como canal principal.  
**Estado:** decisión de arquitectura y plan operativo; NO-GO comercial. No es una autorización de instalación, migración de datos, despliegue ni activación de cobros.

## 1. Decisión de arquitectura

Conservar Kali como laboratorio de ingeniería y preproducción. Aprovisionar un servidor de producción limpio, exclusivo de TALA EATS, cuando la aceptación operativa en Kali termine. No clonar el disco, el sistema operativo, el directorio personal, las instalaciones globales ni el clúster de bases de datos de Kali.

La fuente de verdad del código es GitHub. Construir una entrega reproducible a partir de un SHA aprobado y sus lockfiles; la fuente de verdad de los datos comerciales serán las bases de producción. La transferencia desde Kali se limita a artefactos y datos expresamente autorizados, nunca a una copia indiscriminada del host.

Mantener la arquitectura actual Node.js 24, PostgreSQL 18, Redis 8, PM2 y Cloudflare, sujeto a confirmar versiones soportadas y dependencias efectivas. Debian estable o Ubuntu Server LTS son alternativas de sistema operativo limpio; la elección definitiva se hará al aprovisionar. No introducir Docker, n8n, nuevas aplicaciones ni nuevos servicios por defecto. No expandir a Ride, Market o Express en esta migración: diseñar límites reutilizables sin instalar sus componentes hasta que exista una necesidad operativa.

## 2. Punto de partida y límites actuales

- Base estable: `9673e002a899d6a7b6ca32efb1ed33b7a42fb031`.
- Candidato acumulado de endurecimiento P1–P11: `bcc9247ec15459e22abc57d4f411d021bd386b01`, PR [#34](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/34).
- 28 commits y 25 archivos de diferencia respecto de la base, 0 commits de atraso al realizar la comparación.
- Certificación CI del candidato y PR integral: 8/8 trabajos principales exitosos; Pedidos adicional exitoso. Evidencias [M11](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49200491828), [Telegram](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49200491886), [RC3](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49200491809), [Pedidos](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49200491805).
- El candidato no está fusionado ni desplegado. CI no acredita el inventario real de Kali, el respaldo/restauración, las pruebas remotas Telegram/Stripe TEST o el funcionamiento comercial.
- La ruta existente de Menú Inteligente tiene restricciones explícitas de entorno sintético, base de datos LAB, identidad, aprobaciones y pagos TEST. **No promover el código TEST a LIVE cambiando NODE_ENV, nombres de bases, flags, claves o eliminando guardas.** Es necesario definir, implementar y certificar adaptadores y límites comerciales separados.
- Runbook vigente de validación privada: [TALA-EATS-MENU-INTELIGENTE-GO-OPERATIVO.md](TALA-EATS-MENU-INTELIGENTE-GO-OPERATIVO.md). Este documento complementa ese procedimiento, no lo sustituye.

## 3. Matriz de ambientes

| Componente | Kali / STAGING | Producción futura |
|---|---|---|
| Host | Kali existente | Debian estable o Ubuntu Server LTS limpio |
| Código | ramas de desarrollo y candidatos | release inmutable por SHA aprobado |
| Identidad Telegram | bot privado, testers y contactos sintéticos | bot comercial separado; identidad real y consentimiento certificados |
| Stripe | TEST, webhooks y Connect TEST | LIVE y Connect comercial únicamente tras autorización y certificación |
| PostgreSQL | LAB PG18 loopback 15465 | clúster nuevo, bases/roles comerciales separados |
| Redis | entorno de prueba | instancia y credenciales exclusivas; habilitar solo si inventario acredita uso |
| PM2 | procesos de pruebas, PM2_HOME aislado | procesos comerciales bajo usuario dedicado y política revisada |
| Cloudflare | rutas TEST y túneles existentes | túnel dedicado, DNS y política de ingreso revisada |
| Datos | fixtures y operaciones simuladas | datos comerciales autorizados, sin fixtures |
| Secretos | credenciales TEST | provisionamiento separado; nunca reutilizar credenciales TEST |
| Observabilidad | evidencia de pruebas | métricas, alertas y logs sanitizados propios |

Nunca apuntar producción a Kali como base de datos, Redis, sistema de archivos o servicio de identidad. Mantener credenciales, redes, hosts, bot y webhooks separados.

## 4. Lista de inclusión y exclusión

| Elemento | Acción / condición |
|---|---|
| Backend Core V2 y dependencias transitivas necesarias | construir desde GitHub en SHA certificado, lockfiles y versión de runtime fijados |
| Menú Inteligente, adaptadores Telegram y servicios de pedidos, cocina, mesas, catálogos e inventarios | incluir solo artefactos operativos y conexiones comerciales certificadas |
| Módulos de identidad, pagos y finanzas | incluir dependencias realmente usadas; conectar límites comerciales aprobados |
| Configuración | recrear con esquema validado; secretos externos al repo, permisos restringidos |
| PostgreSQL | instalar limpio, crear esquemas con migraciones oficiales revisadas |
| Redis | instalar limpio únicamente si necesario; no importar cachés ni sesiones TEST |
| PM2 | instalar versión aprobada; recrear solo procesos permitidos; no copiar dump.pm2 global |
| Cloudflare Tunnel | crear túnel dedicado; no copiar credenciales de otros túneles |
| Catálogos, medios y datos comerciales reales | exportación selectiva autorizada, inventario, hashes y dependencias referenciales |
| Observabilidad y respaldos | configurar de nuevo; respaldos cifrados fuera del host |
| GENIA, CODEXIA, NEXA y otros proyectos | excluir |
| Herramientas Kali, entornos de desarrollo, repos históricos, node_modules antiguos, paquetes globales no requeridos | excluir |
| Datos ficticios, pedidos simulados, contactos sintéticos, transacciones TEST, sesiones antiguas y cachés | excluir |
| /home, /root, /etc, SSH keys, .env, pgdata, volúmenes globales, históricos de shell y logs antiguos | no copiar en bloque; recrear configuración específica mediante manifiesto |
| Herramientas de pruebas, compiladores y utilidades de construcción | solo en CI/build si son necesarios; no instalar en host final salvo requisito verificado |

Aplicar allowlist explícita: cada archivo, servicio, puerto, cuenta, dependencia o dato transferido tendrá propósito, propietario, origen y verificación. Cualquier componente no inventariado queda excluido hasta revisión.

## 5. Diseño del host y artefacto de entrega

Capacidad orientativa inicial: 4 vCPU, 8 GiB RAM, 100 GB NVMe; alternativa de crecimiento 8 vCPU, 16 GiB, 250 GB. Son hipótesis, no requisitos probados; ajustar con carga, ocupación, latencia, recuperación y presupuesto. No contratar infraestructura todavía por esta decisión.

Estructura propuesta (rutas finales sujetas al diseño del instalador):

```
/opt/tala-eats/
  releases/<sha>/        # artefactos inmutables
  current -> releases/<sha>
  scripts/               # operación revisada
/etc/tala-eats/          # configuración privada y secretos fuera de releases
/var/lib/tala-eats/      # estado/medios estrictamente necesarios
/var/log/tala-eats/      # logs rotados y sanitizados
/var/backups/tala-eats/  # staging temporal de respaldos cifrados
```

Usuario de servicio sin privilegios administrativos; usuarios de despliegue y respaldo separados según necesidad, propietarios y permisos mínimos. No ejecutar bot o backend como root. PostgreSQL y Redis solo por loopback/red privada autorizada; no exponer sus puertos públicamente. Firewall deny-by-default, acceso administrativo restringido, actualizaciones controladas y sincronización horaria. Cloudflare solo publica rutas comerciales explícitamente aprobadas; cocina y administración permanecen privadas y autenticadas. No usar la lista de rutas TEST como si fuera contrato LIVE.

Cada release debe incluir SHA completo, manifest de archivos y hashes, versiones de Node/PM2/DB/dependencias, lockfile, esquema de configuración sin valores secretos, migraciones y checksums, lista de procesos/rutas y evidencias CI. Build separado de runtime cuando sea posible; instalar dependencias productivas reproduciblemente, respetando las necesidades reales de ejecución de TypeScript/artefactos compilados. El inventario debe descubrir dependencias transitivas antes de excluirlas. No trasladar node_modules de Kali. Conservar una cantidad limitada de releases aprobadas para rollback y registrar cambios.

## 6. Estrategia de datos

Si no existen operaciones comerciales reales, iniciar con bases nuevas vacías y dar de alta restaurantes mediante el flujo autorizado. Los catálogos de prueba no deben convertirse automáticamente en registros comerciales.

Si hay datos legítimos que migrar:
1. Inventariar bases, esquemas, tablas, claves foráneas, roles, propietarios, extensiones, archivos multimedia y fuentes de verdad. Clasificar datos reales, sintéticos, sensibles y obsoletos. Bloquear conjuntos ambiguos.
2. Aprobar tabla/campo/fila a exportar y propósito. Proteger datos personales; preservar identidades y relaciones necesarias sin exportar secretos, sesiones o tokens. No inventar reglas de selección ni inferir que una fila es real por su nombre.
3. Congelar escritores durante ventana de mantenimiento autorizada si hay datos en uso. Crear respaldo consistente de DB y medios; conservar hash de manifiesto por separado. Ensayar restauración aislada y comparar conteos, restricciones, relaciones, totales y medios.
4. Crear clúster nuevo y aplicar migraciones oficiales verificadas, con historial y journal donde corresponda. Importar mediante proceso revisado y validaciones referenciales; no copiar PGDATA ni restaurar todo el clúster con roles de otros proyectos.
5. Comparar resultados, registrar excepciones y exigir aprobación. No transferir transacciones Stripe TEST, estados de checkout ni contabilidad simulada a LIVE. Si ya existen operaciones reales, conciliarlas con evidencia del proveedor; jamás reconstruir pagos desde mensajes o fixtures.
6. Definir tratamiento de Redis: reconstruir caché descartable; si una clave contiene estado durable indispensable, inventariar y migrar explícitamente con pruebas. No importar toda la instancia.

Preservar permisos y privacidad en respaldos. No subir dumps, credenciales ni evidencia con PII a GitHub. Respaldos cifrados externos, retención y acceso aprobados; objetivos RPO/RTO a definir según piloto y prueba de restauración.

## 7. Automatización a implementar después del TEST en Kali

Los siguientes nombres son propuestas, no scripts existentes ni ejecutados. Revisar herramientas actuales antes de crear otras; evitar duplicación y mantener modos inspect/dry-run y apply explícito.

| Script propuesto | Responsabilidad / condición |
|---|---|
| bootstrap-production.sh | inventario inicial y aprovisionamiento idempotente; no activar servicios comerciales |
| install-dependencies.sh | instalar versiones fijadas según manifiesto; sin paquetes no justificados |
| configure-production.sh | validar esquema, permisos, destinos, aislamiento y credenciales; no mostrar secretos |
| migrate-databases.sh | plan revisado, historial y checksums, aplicación autorizada y validaciones |
| deploy-release.sh | verificar SHA y hashes, instalar release, iniciar únicamente procesos permitidos |
| verify-production.sh | checks de readiness, DB, rutas, aislamiento, PM2 y observabilidad sin pagos reales |
| backup-production.sh | respaldo consistente, cifrado, hashes, almacenamiento externo y política de retención |
| rollback-release.sh | volver a release compatible; no revertir datos o pagos a ciegas |

Reutilizar las herramientas LAB ya disponibles (historial, verificación de respaldo, coordinador de migraciones revisadas, validación de configuración, barrera de arranque). No ejecutar sus comandos o flags TEST en producción. El diseño comercial debe contar con sus propias barreras explícitas; un script exitoso no sustituye la revisión operativa.

## 8. Plan de ejecución por gates

| Gate | Evidencia exigida |
|---|---|
| M0 — Certificar Kali | inventario, backup/restore, despliegue aislado, Telegram y Stripe TEST reales, QR, grupos, cocina, cierre, recibos, reembolso, conciliación, reinicio |
| M1 — Inventario portable | procesos y dependencias efectivas, archivos, DB/roles, servicios y puertos con allowlist; sin secretos |
| M2 — Diseño comercial | adaptadores y límites reales certificados, identidad, privacidad, Stripe/Connect, finanzas, rutas y roles; commercialReady sigue false durante preparación |
| M3 — Aprovisionamiento limpio | host dedicado, paquetes mínimos, usuarios, red, almacenamiento, backups y observabilidad verificados |
| M4 — Ensayo de migración | construir desde SHA, migraciones limpias, importación selectiva o DB vacía, restauración de prueba, prueba de rollback compatible |
| M5 — Aceptación del destino | pruebas funcionales y negativas, dispositivos reales, aislamiento, carga, reinicio, pérdida de conexión, instancia única y métricas |
| M6 — Go/no-go comercial | aprobación explícita del propietario, revisión de seguridad, conciliación, operación y soporte; activar bot comercial y Stripe LIVE solo aquí |
| M7 — Operación controlada | piloto limitado, monitorización, alertas, backups externos, incidencias y plan de expansión |

Un fallo o falta de evidencia bloquea el gate correspondiente. No interpretar CI 8/8 como certificación de host o autorización comercial. Registrar evidencias con SHA, fecha, ambiente, responsable y resultado.

## 9. Cutover, recuperación y crecimiento

- Si el bot comercial ya opera, planificar ventana de mantenimiento, detener consumidores del mismo token, conciliar operaciones en curso y evitar doble procesamiento o doble escritor. Si se crea un bot nuevo, no reutilizar token del piloto.
- Revisar DNS/túnel y webhooks exactos; no eliminar endpoints de un ambiente por configurar otro. Verificar firmas, deduplicación, reentregas y consistencia de pagos. No activar payout o cobro sin autorización.
- Mantener release previa, manifiesto y evidencia de compatibilidad de esquema. Rollback de código solo si compatible con migraciones; en otro caso, detener tráfico y usar plan forward-only o restauración autorizada. No restaurar una base antigua ignorando pagos confirmados posteriores; reconciliar con Stripe antes de reanudar.
- Verificar CPU, memoria, disco, latencia, colas, errores, locks, conexiones, tiempo de recuperación y disponibilidad. Definir umbrales y carga objetivo a partir del piloto. No sobredimensionar ni añadir componentes anticipadamente.
- Kali conserva desarrollo y preproducción, sin credenciales ni datos comerciales copiados por defecto. El ciclo futuro será desarrollo -> CI -> staging -> aprobación -> release en producción, con aislamiento permanente.

## 10. Estado y siguientes entregables

Este plan está documentado; el manifiesto ejecutable, el instalador, la selección real de datos, el diseño LIVE y la migración física aún no están implementados/certificados por este documento. No cambiar el candidato congelado para pruebas de Kali solo por incorporar documentación. Mantener la prioridad inmediata: validación de Menú Inteligente TEST de extremo a extremo. Tras dicha aceptación, iniciar M1 con inventario real y construir el proceso portable sin incorporar servicios ajenos a TALA EATS.
