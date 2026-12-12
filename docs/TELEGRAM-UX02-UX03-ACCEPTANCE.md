# TALA EATS Food — UX02 y UX03: cierre de desarrollo y CI
Fecha de evidencia: 2026-12-11 hora México / 2026-12-12 UTC.
Commit funcional certificado: 73423fb301df792178cb712717a3ad8e64cef93a.
Rama: design/telegram-chat-first-ux-v2. PR: https://github.com/AlanPalacios23/Tala-Eats-NewBackend/pull/28 (borrador; no merge ni despliegue).

## Veredicto
UX02_REGISTRO_IDENTIDAD=PASS_CI_LAB
UX03_PATROCINADOS_CATALOGOS=PASS_CI_LAB
CI_JOBS=8/8
TELEGRAM_NATIVE_DEVICE_ACCEPTANCE=NOT_RUN
RICH_TELEGRAM_REMOTE_ACCEPTANCE=NOT_RUN
KALI_DEPLOYMENT_OF_UX_BRANCH=NOT_RUN
COMMERCIAL_READY=false

Cierre de desarrollo automatizado del alcance implementado, no certificación comercial ni aceptación UX en dispositivo. La denominación PASS_CI_LAB no se extiende a requisitos todavía no comprobados. No activar pagos, publicidad comercial ni registro público.

## Evidencia reproducible
| Flujo | Run | Trabajo | Resultado |
|---|---|---|---|
| Telegram | [48918851286](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48918851286) | pilot | SUCCESS; 100 tests, 100 pass, 0 fail (cada ejecución observada; no sumar duplicados) |
| Telegram | 48918851286 | demo-catalog | SUCCESS |
| Telegram | 48918851286 | ux-browser (chromium) | SUCCESS; TALA_UX_BROWSER_PASS chromium |
| Telegram | 48918851286 | ux-browser (webkit) | SUCCESS; TALA_UX_BROWSER_PASS webkit |
| Core | [48918851312](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48918851312) | orders-foundation | SUCCESS |
| M11 | [48918851262](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/48918851262) | isolated-composed-core | SUCCESS; suite final 117 tests, 117 pass, 0 fail |
| M11 | 48918851262 | private-pilot-upgrade-rehearsal (18) | SUCCESS |
| M11 | 48918851262 | private-pilot-upgrade-rehearsal (16) | SUCCESS |

## Matriz de aceptación automatizada
| ID | Criterio | Evidencia |
|---|---|---|
| I01 | Bienvenida comercial con aviso privado diferenciado | prueba production-quality onboarding copy PASS |
| I02 | Consentimiento explícito y entrada Food con identidad de transporte verificada | UX02 verified Food-first consent PASS |
| I03 | Sin consentimiento ni identidad válida no se concede acceso | UX01/02 natural entry does not bypass identity PASS; restaurant link denied without consent PASS |
| I04 | Sin escalado a roles operativos por lenguaje natural | UX01/02 natural entry does not bypass identity or grant operator role PASS |
| I05 | Cuenta vinculada independiente de identidad Telegram | UX02 identity copy never claims account linkage PASS |
| I06 | Registro M4, verificación sintética, login, perfil vinculado | M11 Telegram LAB: new M4 registration, email fixture, login, linked profile and private address book PASS |
| I07 | Consentimiento durable y cuentas autenticadas independientemente | M11 Telegram LAB: onboarding existing customer requires durable current consent and independently authenticated accounts PASS |
| I08 | Revocación no autoriza acceso ni pedidos | M11 LAB4 revoked link denies PASS; piloto conserva pruebas de retiro |
| C01 | Máximo seis anuncios vigentes, etiqueta patrocinado separada | UX03 native sponsored directory caps active ads at six PASS; sponsored directory clearly labels advertising separately PASS |
| C02 | Cuadrícula dos columnas sin botón redundante en Mini App | UX03 sponsored tiles are two-column cards PASS |
| C03 | Portada autorizada del propio restaurante, fallback | UX03 sponsor cover only uses verified same-restaurant presentation PASS |
| C04 | Abrir menú por nombre y seleccionar en chat sin Mini App | UX03 native sponsored directory, native catalog and cart PASS |
| C05 | Validar de nuevo restaurante y ofertas | UX03 restaurant link rechecks availability PASS |
| C06 | Fotos acotadas y transitorias, fallback textual | UX03 native media is transient, bounded, multipart PASS |
| C07 | Payload enriquecido local en pares y acciones discretas | UX03 rich catalog groups verified photos in pairs PASS; no llamada remota real |
| C08 | Flujo visual complementario en Chromium/WebKit | ambos trabajos SUCCESS |

## Aceptación real obligatoria, aún sin ejecutar
Ejecutar solo en entorno privado autorizado, sin modificar producción. Conservar evidencia redactada (sin token, initData, identificadores ni datos personales).
1. Con tester autorizado nuevo: abrir bot, verificar aviso y aceptar; confirmar entrada Food. Rechazar, retirar y reingresar; comprobar ausencia de acceso sin consentimiento.
2. Crear/recuperar cuenta de prueba mediante acceso seguro existente; verificar identidad vinculada real de laboratorio y recuperación tras reinicio, sin contraseña por chat. No asumir vínculo a partir del transporte.
3. Con seis campañas de prueba vigentes y fotos autorizadas: comprobar orden, seis etiquetas Patrocinado, separación orgánica, apertura de menú, precios y selección. Repetir con menos de seis y fotos ausentes.
4. Solo con aprobación privada de rich catalog, probar formato enriquecido en iOS y Android. Confirmar tres pares visuales y enlaces de nombre; comprobar fallback ante incompatibilidad. Telegram controla render de imágenes; tocar foto no se certifica como callback. Si la cuadrícula nativa no satisface el objetivo, registrar desviación sin marcar PASS de dispositivo.
5. Comprobar recuperación del carrito, sin cobros reales. Adjuntar SHA instalado, estados PASS/FAIL por caso, capturas redactadas y fecha.
6. No declarar producción lista: faltan términos comerciales aprobados, certificación de identidad comercial, configuración financiera y autorización de lanzamiento.

No se despliega ni se cambia configuración en este cierre documental.
