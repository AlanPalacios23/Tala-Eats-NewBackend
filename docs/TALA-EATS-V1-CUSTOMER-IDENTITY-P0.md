# V1 P0.1 — Cliente independiente mediante Telegram
Inicio 12-dic-2026. Referencia TALA-EATS-V1-FOUNDING-COHORT-RELEASE-PLAN.md. Prioridad clientes antes de merchant/driver. No duplicar M4, M1 ni M11, preservar checkout y los tres pedidos certificados. Candidato en feat/core-v2-unified, no desplegado; versión UX instalada 1029a425 permanece intacta.

## Inventario verificado y reutilización
- M4 modules/users/src/auth.ts: registro pendiente, verificación, credenciales, autenticación, sesiones/revocación, recuperación, perfil, roles y MFA. M4 actualmente requiere email; no inventar email real, no certificar correo mediante un contacto Telegram ni reutilizar challenge de correo sintético como verificación comercial.
- M4 private-profile.ts: domicilios y preferencias del dueño, exportación. M7 ubicaciones/coverage ya existen. Reusar; separar datos reales de fixtures.
- M11 telegram-account-onboarding-lab.ts: consentimiento durable, versión/hash de términos y privacidad, identidad firmada. Actualmente solo LAB, aviso explícito de no datos reales, estado expira 7 días. No usar ese consentimiento para recopilar teléfonos reales.
- M11 telegram-identity-lab.ts: enlace de sujeto Telegram con M4 y cuenta M1 verificada, revocación. Mini App initData firmado, allowlist y antigüedad 300s. HMAC actual de consentimiento y HMAC de enlace usan dominios/keys diferentes; no intercambiarlos. No depender de teléfono como credencial.
- M11 telegram-registration-lab.ts y telegram-provision-customer-lab.ts: registro sintético por email @example.test y proyección M1 de clientes nuevos, idempotencia/dual login para cuentas existentes. No retirar guards ni fusionar cuentas históricas por número.
- M11 telegram-customer-space-lab.ts: perfil, domicilios y preferencias; ya implementados. telegram-demo-account-runtime.ts reutiliza M4/M1, carrito, cotización, compra, tracking, recibos y PIN; no reescribirlos. Runtime LAB actual genera credenciales sintéticas y se limita a un tester para operadores. No ampliar guard para uso real.
- Bot parseUpdate hoy ignora contacto nativo; no pasarlo al modelo de IA ni tratar como texto. Telegram Bot API KeyboardButton request_contact está disponible en chat privado, contacto user_id opcional (exigirlo para registro). Fuente https://core.telegram.org/bots/api#keyboardbutton y https://core.telegram.org/bots/api#contact.

## Primer cambio
2fc4eb9 src/modules/telegram/customer-phone-proof.mjs: helper host-only de solicitud nativa, exige identidad admitida y consentimiento vigente, intención de 5min, valida remitente/chat/contact.user_id, rechaza reenvío, datos sin identidad, bot, grupos, mensaje viejo o cambio de consentimiento; normaliza sintaxis internacional sin inferir país; devuelve HMAC de teléfono/sujeto con clave dedicada, nunca teléfono en resultado, no declara SMS verificado. Decisión pura de colisión: new_binding/same_binding/recovery_required, nunca fusiona ni autentica por número. 6b69acf: seis casos unitarios con variantes negativas y número ficticio reservado. CI pendiente. No recibe contactos reales, no conectado al polling, no persiste cuentas, no consume intención por sí solo; la transacción durable es siguiente entrega.

## Puertas restantes
1. Adaptar M4 con método de autenticación Telegram independiente de correo, sin reusar verificación email ni inventar usuario real; decidir con schema existente cambios mínimos versionados, sesión emitida solo por M4 tras prueba actual. Conservar los mecanismos de autorización y auditoría.
2. Persistir solicitud y vínculo en M11/PostgreSQL con claves únicas por sujeto y hash de teléfono, consumo atómico/replay, expiración, recuperación/revocación, locks de colisión y prueba de concurrencia. No guardar raw contacto/vCard; si operación necesita teléfono, cifrado con clave separada, acceso y retención justificados; no logs ni IA. Los HMAC son seudonimizados, no anónimos.
3. Conectar polling mediante modo aislado sintético, consentimiento específico, CTA nativo y cancelación; no exponer endpoint para fingir actualización Telegram. Mantener default-deny y la versión privada existente. Validar intent antes de registrar y renovar sesión sin solicitar número en cada conversación. Telegram self-contact no es OTP ni identidad legal.
4. Conectar proyección M1 y flujo de compra existente, no nueva tabla de pedidos, carrito o perfiles. Migrar vínculos históricos solo con prueba independiente/consentimiento, nunca por coincidencia de teléfono o correo. Validar aislamiento A/B de perfil, carrito, direcciones, compras, recibos y PIN.
5. Revisar política de privacidad real, protección de claves, recuperación de número reasignado y sesiones, beta controlada por invitación, dispositivos Android/iOS y CI con evidencia. No almacenar teléfonos reales en LAB actual. No cobros reales, no registro público.

CUSTOMER_PHONE_PROOF=IMPLEMENTED_CANDIDATE
CUSTOMER_ACCOUNT_PERSISTENCE=PENDING
CUSTOMER_PHONE_LOGIN=PENDING
MULTIUSER_ACCEPTANCE=PENDING
COMMERCIAL_READY=false
