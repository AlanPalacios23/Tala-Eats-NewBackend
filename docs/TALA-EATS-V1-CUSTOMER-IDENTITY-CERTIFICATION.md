# TALA EATS V1 — Acta de aceptación de registro nativo Telegram
Fecha: 12-dic-2026 (CST). PR #27, rama feat/core-v2-unified.
## Alcance
Registro e identificación de clientes exclusivamente en candidato aislado TEST. Sin Mini App obligatoria, correo verificable ni contraseña introducida por el usuario. No se autoriza LIVE, altas públicas, contactos reales, comercio, cambios de la instancia Kali instalada ni recuperación automática por teléfono. El estado comercial sigue NO-GO.

## Implementación y procedencia
- M11 043: telegram_contact_requests (cinco minutos, consentimiento vigente), bindings únicos por bot/sujeto y bot/phoneHash, recibo inmutable por update/request, revocaciones append-only. Clave HMAC dedicada, separación de dominios; no almacenamiento del contacto original, no PII en IA o logs. La prueba del contacto Telegram no equivale a SMS ni documento de identidad.
- M4 extensión 010: identidad Telegram independiente y exclusivamente customer, marcador técnico no entregable tg.UUID@users.invalid, email_verified_at nulo, ausencia de password_credentials. Sesión temporal de cinco minutos auth_source=telegram, revocada al terminar callback interno. Las sesiones tradicionales conservan sus controles de email/password y MFA; se impide elevación de rol en cuenta nativa.
- M11 044: vínculo con M1 de procedencia native_telegram_projection_lab, verified_email_match=false. Se reutiliza customer_identity_links y tabla de proyección M1, no se fusionan cuentas existentes. Los commits entre DB no son atómicos globalmente; la reanudación repite la prueba nativa y reaprovecha la identidad única y la proyección, y el acceso requiere vínculo final activo.
- Host telegram-contact-registration-lab.mjs y telegram-native-identity-runtime.mjs: prueba privada actual y consentimiento durable bajo lock, registro, consulta de perfil, cancelación, revocación y bloqueo de colisiones. El polling intercepta contacto antes de texto/Groq. b1a8ca5 reconoce lenguaje natural; 383d858 ofrece registro después de consentimiento/rol cliente y rechaza convivencia con modo DEMO de cuenta; 4999a07 añade pruebas. Sin ruta HTTP pública ni initData fabricado.
- M4 010 y M11 043/044 incluidas en manifiesto TEST y CI, con hashes de migración. Migraciones históricas intactas. 9044565/b553e86 repararon SQL y conteo de archivos; no se desactivaron guardias.

## Matriz de aceptación
Las pruebas de integración en unified-identity-dispatch-db.test.ts verifican:
1. Gate default-deny, consentimiento vigente y botón nativo, rechazo de terceros y números reales.
2. Consumo único del contacto, concurrencia, repetición tras reinicio, colisión, cancelación.
3. Dos cuentas independientes M4/M1; no verificación de email/SMS, sin credencial password M4, sin cambio a merchant.
4. Sesión interna, perfil propio, revocación al concluir, suspensión.
5. Acceso a una sesión de mesa mediante M4/M11, rechazo del no participante.
6. Respuestas chat sin identificadores internos, rechazo de usuarios no admitidos y registro natural.
7. Revocación idempotente y bloqueo de acceso posterior.
8. Pruebas de regresión de pedidos, piloto Telegram, RC3 y ensayo de migración/restauración PostgreSQL 16/18.

## Evidencia CI al corte de esta sesión
| Revisión | Pedidos | Telegram | RC3 | M11 |
|---|---|---|---|---|
| b553e86a329b24130ab4eef318d391cca1f40c69 | PASS 49072248061 | PASS 49072248035 | PASS 49072248096 | PASS 49072248071 |
| 7d94da30f3db1d89ddd26385f495855aeb3812d1 | PASS 49072385577 | PASS 49072385574 | PASS 49072385569 | PASS 49072385682 |
| efa749234ea2d619ac2a4440d16397e6b1e9b8f6 | PASS 49072442905 | PASS 49072442877 | PASS 49072442956 | En ejecución 49072442897 |
| 4999a0702627f75720d8ef18a27ef6c91551fad3 | Pendiente | Pendiente | Pendiente | Pendiente |

Ensayos M11 de upgrade privado PG16/18 de 7d94da3: jobs 150948703020 / 150948702868 PASS. No confundir con aprobación de la suite M11 completa. El núcleo M4/M1/M11 de registro independiente (incluyendo fixture 7050dd3) queda PASS en b553e86: 4/4 suites y ensayo PostgreSQL 16/18. Job 150948271747: fixture unified M4/M1/M6/M11 aprobado y M11_COMMERCIAL_NO_GO_ENFORCED. Las ampliaciones de chat/mesa de 7d94da3 y 4999a07 deben certificar su propia revisión; este PASS no las cubre.

## Condiciones de ejecución
Solo NODE_ENV=test, CORE_V2_INTEGRATION_RUNTIME=isolated-lab, CORE_V2_INTEGRATION_PUBLIC_HTTP_ENABLED=false, TALA_TELEGRAM_NATIVE_CHAT_APPROVAL=I_APPROVE_SYNTHETIC_NATIVE_CHAT_ONLY, TALA_TELEGRAM_CONTACT_REGISTRATION_APPROVAL=I_APPROVE_SYNTHETIC_NATIVE_CONTACT_REGISTRATION_ONLY, TALA_TELEGRAM_NATIVE_IDENTITY_APPROVAL=I_APPROVE_SYNTHETIC_TELEGRAM_NATIVE_IDENTITY_ONLY. DB loopback TEST, allowlist privada, clave telefónica y pepper M4 independientes, custodia segura; no activar en el bot actual ni incluir valores secretos en documentación. El modo DEMO de cuenta debe estar deshabilitado. El modo aislado acepta exclusivamente NANP ficticios 555-0100 a 0199; no intentar registrar contactos reales en este entorno.

## Límites y criterios para promoción
- Completar/confirmar CI del código candidato; no declarar PASS de una revisión no certificada.
- Recuperación de número/cuenta reasignada requiere prueba independiente y soporte autorizado; actualmente colisión y revocación se bloquean, no se transfieren por coincidencia telefónica. Revisión de retención/privacidad, mínimo privilegio y gestión/rotación de claves antes de alta real.
- Validar en dispositivos Telegram iOS/Android y Kali privado con política aprobada; integrar todas las herramientas conversacionales de compra con la autoridad nativa, sin exponer bearer ni alias al cliente. La prueba de mesa no acredita el checkout completo desde Telegram.
- Identidad de personal/restaurantes es otra puerta de aceptación; este registro no concede esos roles.
- COMMERCIAL_READY=false. No merge, despliegue ni pagos reales en esta entrega.

## Confirmación posterior — 12-dic-2026 23:44 CST
7d94da3 obtiene 4/4 PASS, incluidos los ensayos PG16/18 y el job M11 150948703740. El log confirma fixture unified M4/M1/M6/M11 aprobado (182245 ms) y M11_COMMERCIAL_NO_GO_ENFORCED. Se certifican registro nativo, identificación, chat básico, suspensión y acceso autorizado a mesa. Acumulado b553e86 + 7d94da3: 8/8 suites PASS. CUSTOMER_NATIVE_IDENTITY_CORE=PASS_TEST; CUSTOMER_NATIVE_TABLE_ACCESS=PASS_TEST. Las ampliaciones de lenguaje natural y CTA posteriores (4999a07) todavía no tienen las cuatro suites concluidas. CHAT_NATIVE_IDENTITY_FINAL_ACCEPTANCE=PENDING_CI. No declarar cierre comercial, no cambiar flags LIVE.

## Cierre técnico definitivo de registro nativo — 12-dic-2026 23:57 CST
Verificación de GitHub Actions: efa7492 (Pedidos 49072442905, Telegram 49072442877, RC3 49072442956, M11 49072442897), 4999a07 (Pedidos 49072848672, Telegram 49072848642, RC3 49072848765, M11 49072848684), 093d2e5 (Pedidos 49073164663, Telegram 49073164666, RC3 49073164670, M11 49073164623): las doce ejecuciones concluyeron success. Con b553e86 y 7d94da3, cinco revisiones verificadas, 20/20 suites PASS. Esta entrada sustituye los estados PENDING_CI anteriores para la aceptación técnica del registro y chat nativo.
CUSTOMER_NATIVE_IDENTITY_CORE=PASS_TEST; CUSTOMER_NATIVE_TABLE_ACCESS=PASS_TEST; CHAT_NATIVE_IDENTITY_FINAL_ACCEPTANCE=PASS_TEST. Se cierra el punto de desarrollo y certificación del registro e identificación de clientes en entorno aislado. Incluye lenguaje natural, CTA después del consentimiento, identidad independiente, asociación M1/M4/M11, acceso a mesa, cancelación y revocación. La recuperación de cuenta/número con prueba independiente, política y privacidad comercial, validación física en Telegram/Kali y conexión de herramientas conversacionales restantes se conservan como puertas de lanzamiento; no se consideran certificadas aquí. COMMERCIAL_READY=false. PR #27 sigue draft, sin merge, alta real, cambios LIVE ni cobros. La nueva revisión documental no se declara certificada por anticipado.
