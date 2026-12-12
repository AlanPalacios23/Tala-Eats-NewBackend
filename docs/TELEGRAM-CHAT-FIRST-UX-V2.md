# TALA EATS Food — UX/UI 2.0 · Chat-first
Fecha: 2026-12-11 · Estado: propuesta de diseño para implementación y validación, NO certificación.
Base: 41e57dfda560af2096ca6134e4a272ae5d99620b (feat/core-v2-unified).
Alcance: cliente desde primer contacto hasta pago confirmado, con continuidad hasta entrega y posventa. Telegram es el canal operativo; Mini Apps son vistas opcionales, no un requisito de compra. Stripe Checkout alojado es una excepción necesaria para datos de tarjeta. Piloto privado: sin cobro real, sin exposición comercial ni cambios a infraestructura.
## Estándar comercial de diseño (obligatorio)
La referencia visual y conversacional de todas las etapas es el producto comercial definitivo, nunca una interfaz de demostración. No usar DEMO, LAB, nombres de módulos o detalles técnicos como identidad, navegación o tono de marca. Diseñar estados completos, accesibilidad, errores y recuperación como producción. Las etiquetas de entorno, avisos de consentimiento privado y resultados de pago/entrega simulados deben seguir siendo claros y veraces en el piloto, separados de la narrativa comercial y visibles donde cambie el significado de una acción. No esconderlos ni reutilizar términos privados como consentimiento comercial. No habilitar un modo comercial con un interruptor visual: requiere autorización, términos definitivos, verificación de Stripe, seguridad y certificación operativa.

### Copy objetivo comercial (diseño, no activado)
| Momento | Mensaje / CTA |
|---|---|
| Entrada | ¡Hola! 👋 Bienvenido a TALA EATS. Tu comida favorita, a un mensaje. Cuéntame qué se te antoja y te ayudo a encontrar opciones y armar tu pedido sin salir del chat. |
| Consentimiento | Antes de comenzar, revisa nuestros términos y aviso de privacidad. [Términos y condiciones] [Aviso de privacidad] [Aceptar y comenzar] [No aceptar] |
| Descubrimiento | ¡Listo! ¿Qué se te antoja hoy? Cuéntame qué buscas, para cuántas personas o cuánto quieres gastar. |
| Selección | ¡Buena elección! ¿Cómo prefieres tu pedido? [Agregar al carrito] |
| Carrito | Esto es lo que llevas. ¿Agregamos algo más o continuamos? [Revisar pedido] |
| Entrega | ¿Te lo llevamos a domicilio o prefieres recogerlo? |
| Checkout | Revisa tu pedido y el total. [Confirmar y pagar] [Modificar pedido] |
| Pago pendiente | Estamos verificando tu pago. Te avisaré cuando se confirme. |
| Pago verificado | ¡Tu pedido está confirmado! Te mantendré al tanto por aquí. |
| Entrega verificada | ¡Buen provecho! ¿Cómo estuvo tu pedido? |

En piloto, los CTA de pago, los recibos y los estados simulados conservarán su identificación de prueba; el flujo visual y de interacción deberá ser equivalente al comercial, sin afirmar resultados reales.

## Principios
- Conversación en español MX, breve, cálida, sin simular ser persona; una pregunta concreta por turno; sin comandos obligatorios. El botón nativo Start de Telegram puede ser necesario.
- Texto libre y botones invocan la misma operación autorizada. El modelo propone intención; el backend valida precio, identidad, disponibilidad, permisos, estados, cotización y efectos. No inventar resultados.
- Priorizar el motivo de llegada sobre menús; guardar la intención inicial únicamente si consentimiento y política lo permiten; si no, invitar a repetirla. No almacenar datos personales innecesarios.
- Jerarquía visual: nombre del producto, foto autorizada (si existe), precio y unidad, restaurante, una acción principal; máximo tres recomendaciones por turno como default, ampliar a petición. No usar fotos inventadas ni nombres ambiguos.
- Negros/blancos de marca en assets y Mini Apps, superficies neutras, color de acción según tema Telegram, éxito verde y errores con texto explícito. No imponer colores al chat nativo; no simular componentes que Telegram no soporta.
- No exigir cuenta o domicilio antes de explorar si controles de acceso lo permiten; conservar autenticación y consentimiento actuales hasta certificar alternativa segura. No pedir tarjeta, PIN de pago, contraseña o credenciales por chat.
## Contrato de recorrido y mensajes
| ID | Estado / entrada | Respuesta principal (piloto, ejemplos) | Acción y condición de salida |
|---|---|---|---|
| UX01 | Nuevo usuario / saludo / QR | ¡Hola! Soy el asistente de TALA EATS. ¿Qué se te antoja hoy? Esta es una prueba privada, sin cobros. Antes de continuar revisa los términos y privacidad. | Consentimiento versionado, rechazo disponible; no crear pedido ni conceder rol por texto. |
| UX02 | Consentimiento aceptado | ¡Listo! Cuéntame qué tienes ganas de comer. | Usar identidad verificada, si existe; resolución segura de cuenta antes del checkout. Rol cliente como entrada Food cuando autorizado; otros roles por solicitud. |
| UX03 | Antojo / presupuesto / personas | Encontré estas opciones para dos. ¿Cuál te gusta? | Catálogo real del entorno autorizado, no fallback ficticio si catálogo conectado; aclarar si presupuesto incluye entrega y servicio. |
| UX04 | Seleccionar producto | ¿Cuántas órdenes quieres? / ¿Cómo las prefieres? | Resolver oferta por ID y versión, cantidad y modificadores válidos. Si no hay foto mostrar tarjeta textual. |
| UX05 | Personalizar | Una sin cebolla y otra con extra queso. El extra cuesta [precio validado]. ¿Así está bien? | Líneas separadas cuando cambian modificadores; confirmar restricciones y alérgenos sin promesas no acreditadas. |
| UX06 | Carrito | Llevas [líneas y subtotal]. ¿Agregamos algo o revisamos entrega? | Mostrar estado del carrito en chat, editar/eliminar por referencia inequívoca, preservar carrito tras interrupciones. |
| UX07 | Entrega/recogida | ¿A domicilio o prefieres recogerlo? | Seleccionar modalidad explícita, validar dirección de prueba y cobertura o sucursal, pedir solo datos mínimos. |
| UX08 | Cotización | Estos son los importes de tu pedido de prueba: productos, servicio, envío, descuentos, propina y total. | Cotización canónica vigente; no duplicar cálculo. Confirmar solo snapshot actual; invalidar ante cambio de cantidades, dirección, modalidad, cupón, propina o precio. |
| UX09 | Confirmación / pago | Confirma tu pedido de prueba por [total]. | Consentimiento explícito e idempotencia. Solo tarjeta Stripe TEST si certificado; modo sintético claramente rotulado. Nunca solicitar números de tarjeta en chat. |
| UX10 | Pago pendiente | Estoy comprobando el pago. Te aviso aquí cuando se confirme. | No inferir pago de retorno del navegador; verificación remota/conciliación según modo. Reintentos seguros. |
| UX11 | Pago verificado | ¡Pedido de prueba confirmado! [ID y modalidad]. | Estado persistido y fuente autorizada; si rechazado conservar carrito y ofrecer reintento, no duplicar cargo. |
| UX12 | Seguimiento | Tu pedido está [estado real]. | Consultar estado por identidad/propiedad, editar mensaje de seguimiento si es viable; notificar cambios relevantes, no fabricar ETA. |
| UX13 | Cierre | ¡Listo! Tu pedido de prueba se entregó/recogió. ¿Cómo estuvo? | PIN cuando corresponde, cierre validado, recibo y soporte; recompra requiere nueva disponibilidad y cotización. |
## Composición de mensajes Telegram
Bienvenida: una tarjeta de marca opcional, saludo de 1-2 frases, botones [Términos] [Privacidad], [Aceptar demostración], [No aceptar]. El texto legal vigente se conserva íntegro y versionado.
Catálogo: introducción corta + 1-3 mensajes de producto con foto/caption de fuente autorizada, botón callback de selección con key vigente; [Ver más] si soportado, [Abrir catálogo (opcional)]. sendPhoto con fallback a sendMessage; adaptar a límites de Bot API, no poner datos personales en callback. Las selecciones antiguas expiran sin mutación.
Carrito: una tarjeta textual con líneas, variantes, cantidades, subtotal y acciones [Editar] [Revisar total]. Acciones de edición guiadas por contexto; evitar que un web_app sustituya al resumen.
Checkout: modalidad, sucursal/dirección enmascarada, líneas, desglose completo, validez, [Confirmar pedido de prueba], [Modificar]. Si el total cambia, mostrar diferencia y pedir consentimiento nuevamente. No llamar a Stripe real.
Seguimiento: mensaje compacto, estado actual, [Consultar estado], [Ayuda], Mini App de mapa opcional si se autoriza. Nunca mostrar dirección o PIN en grupos; respetar privacidad de cada rol.
## Integración y hallazgos verificados en la base
| Módulo existente | Hallazgo y trabajo requerido |
|---|---|
| src/modules/telegram/onboarding.mjs | Mantener POLICY_MANIFEST y retiro de consentimiento; simplificar copy, continuidad de intención y selección cliente sin bypass de identidad; verificar acceso fuera de Mini App únicamente con transporte confiable. |
| src/modules/telegram/respond.mjs | customerHome, catalog:cart, restaurantes, historial y confirmación tienen rutas web_app; convertir atajos a respuestas nativas usando puertos existentes, conservar gates y priorizar comandos explícitos de Mini App solo cuando se soliciten. |
| src/modules/telegram/catalog-view.mjs | visualCatalogReply reemplaza botones catalog:pick por web_app; nuevo presentador nativo debe conservar callbacks y ofrecer vista ampliada opcional. No alterar proyecciones canónicas ni revisión de compra. |
| src/modules/telegram/catalog-reader.mjs / recommendations.mjs | Reutilizar búsqueda, ofertas, claves y precio. Paginar presentación sin alterar índice de callback ni stock. |
| src/modules/telegram/catalog-cart.mjs / connected-conversation.mjs | Inspeccionar contratos de modificadores, cuenta, entrega, cotización y compra antes de habilitar mutaciones chat-first; reutilizar adaptadores existentes. |
| scripts/telegram-bot-runtime.mjs | Transportar presentación autorizada y callback; mantener serialización, persistencia, privacidad, identidad, límites y manejo de errores. Evaluar soporte de fotografía sin duplicar catálogo. |
| src/modules/telegram/miniapp-server.mjs / workspace-theme.mjs | Vistas complementarias: catálogo amplio, mapa, historial y configuración; diseño responsivo claro/oscuro, mismo carrito y mismas reglas. |
## Criterios de aceptación de diseño y pruebas futuras
No se marca PASS hasta ejecutar y adjuntar evidencia de cada caso.
| Caso | Resultado esperado |
|---|---|
| CX01 Nuevo cliente con saludo y primera intención | Bienvenida única, términos accesibles, sin perder intención si está permitido. |
| CX02 Rechazo, retiro, usuario ajeno o grupo | Sin acceso ni escrituras comerciales; no divulgar datos. |
| CX03 Búsqueda, presupuesto, opciones agotadas y catálogo sin fotos | Resultados autorizados, orden claro, fallback textual, selección posible por chat. |
| CX04 Selección por texto y botón; callback vencido | Misma operación autorizada; expiración sin efectos. |
| CX05 Variantes y cantidades distintas; modificador inválido | Líneas correctas, ninguna modificación no permitida. |
| CX06 Carrito, borrar, retomar sesión | Consistencia con Mini App, sin pérdida o duplicado. |
| CX07 Domicilio y pickup, cobertura inválida, cambio de sucursal | Modalidad y cobertura verificadas; recuperable sin bloquear usuario. |
| CX08 Servicio 7% y tope $25, propina sin comisión | Mismo cálculo canónico; comisión restaurante 17%, no efectivo, sin cargo fijo adicional inicial. |
| CX09 Cambio de precio o cupón, doble confirmación, callback repetido | Nueva revisión cuando corresponda; idempotencia y consentimiento vigente. |
| CX10 Pago sintético vs Stripe TEST remoto | Etiquetas y evidencias separadas; ningún cobro real; retorno no equivale a pago. |
| CX11 Error API, reintento, desconexión y reingreso | Mensaje humano y estado durable; no afirmar éxito sin fuente. |
| CX12 Seguimiento, PIN, recogida y cierre | Estados autorizados y notificaciones correctas; no confundir DEMO con comercio. |
| CX13 Recorrido con Mini App no configurada | Descubrimiento, selección, carrito y revisión chat-first; compra completa solo si identidad y gateway seguro están disponibles. Registrar cualquier dependencia restante como bloqueo. |
| CX14 Android, iOS, escritorio y temas claro/oscuro | Mensajes legibles, botones nativos, imágenes no recortadas críticamente; no depender solo del color. |
## Secuencia de implementación
1. UX01/02 bienvenida, copy y acceso; UX03/04 catálogo nativo y selección. 2. UX05/06 personalización y carrito. 3. UX07/08/09/10/11 entrega, cotización, confirmación y pago. 4. UX12/13 seguimiento y posventa. 5. Mini Apps opcionales y perfiles operadores, en trabajo separado. Cada PR incluye pruebas focalizadas y suites Telegram/Core; validar en LAB y dispositivo antes de promover. No modificar main, rama unificada, Kali, bases ni flags comerciales en esta fase.
## Límites
Este documento define objetivos y criterios, no certifica funcionalidades. Las capacidades actuales de chat para cuenta, personalización, entrega y cierre deben inspeccionarse e integrarse antes de prometer compra completa. Los resultados históricos de 5I.2/5I.3 y Stripe remoto conservan su alcance. Referencia: docs/KALI-TELEGRAM-PILOT-ACCEPTANCE-2026-12-11.md.

## UX03/04 — Incremento inicial
La opción chatFirstCatalog se activa explícitamente en el runtime privado; el presentador conserva el texto canónico y los callbacks de oferta, agrega una vista ampliada opcional y permite consultar el carrito por texto o callback. Los contratos anteriores siguen cubiertos por pruebas de compatibilidad. Los productos con modificadores aún requieren integrar el flujo personalizado; fotos nativas, checkout de entrega y confirmación/pago conectados siguen pendientes. El resumen de carrito existente solo cotiza recogida, no inventar tarifas de domicilio. CI y prueba en dispositivo pendientes.

## UX03 — Dirección visual aprobada: escaparate de patrocinados y menú
El objetivo comercial es seis restaurantes patrocinados en dos columnas y tres filas, con fotografía, nombre y etiqueta Patrocinado. Solo campañas aprobadas y vigentes; si hay menos, no completar con publicidad falsa. La tarjeta entera funciona como acción en la Mini App; no repetir un botón Ver menú debajo. La portada utiliza una foto verificada de producto del propio restaurante, cuando existe; de lo contrario, estado neutral. El chat nativo muestra la sección patrocinada y orgánica separada, permite escribir «ver menú de [nombre]» y continúa con selección de productos usando callbacks existentes. No se simula un hotspot en fotos nativas ni se exige abrir la Mini App. La composición visual 2×3 en Telegram chat y las acciones enriquecidas requieren verificación de compatibilidad y transporte; aún pendientes. No se cambia la venta de publicidad ni se factura; solo se reutilizan placements del piloto. El menú sigue mostrando controles esenciales para cantidades, personalización y confirmación; su simplificación adicional se validará sin perder accesibilidad o funcionalidad.

## UX04 — Catálogo compacto y detalle bajo demanda
La Mini App auxiliar conserva una cuadrícula visual de productos con fotografía, nombre, restaurante/variante y precio unitario. La fotografía se convierte en control accesible (nombre, aria-expanded y aria-controls), sin botones adicionales visibles en la cuadrícula. Al tocarla se muestran cantidad, descripción, personalización y acciones de selección; tocarla nunca agrega ni confirma ni paga. Los controles preexistentes conservan sus validaciones y el carrito permanece visible. La búsqueda o cambio de menú reinicia expansión y cantidades locales; las escrituras siguen siendo las del backend. Se agrega prueba de interacción y se adapta el recorrido Chromium/WebKit. El transporte de fotos y la personalización conectada por texto del chat nativo aún son trabajo pendiente.

## UX02/03 — Candidato de cierre técnico
En modo chat-first, consentimiento explícito + identidad del transporte verificada seleccionan el espacio cliente y muestran la vitrina sin paso de rol obligatorio. El modo sin verificación conserva los gates; roles de navegación no conceden permisos ni equivalen a cuenta M4 vinculada. No se genera initData artificial ni se mueve el registro de credenciales al chat. Para registro comercial definitivo siguen pendientes el mecanismo de vinculación seguro y los términos aprobados. Los resultados de búsqueda, menú y patrocinados pueden adjuntar hasta seis fotos verificadas y acotadas en álbum Telegram (o foto única), después de un mensaje textual funcional; sin URLs externas, sin estado de fotos persistido, sin pagos. La disposición de un álbum depende del cliente Telegram; no garantiza 2×3 ni callbacks al tocar la foto. Mini App conserva 2×3 y tarjetas táctiles. Fuente técnica: https://core.telegram.org/bots/api (sendPhoto/sendMediaGroup). Validación CI y en dispositivo obligatoria; no marcar cierre comercial ni PASS de transporte real hasta contar con evidencia.

## UX02/03 — Evidencia y límites de cierre (11-dic-2026)
Base validada d72241b15d395d31469e26310c07256ff38af162: GitHub Actions Telegram Food pilot 48918018981 (pilot, demo-catalog, chromium, webkit SUCCESS); Core Pedidos 48918019005 SUCCESS; M11 48918018983 SUCCESS. Evidencia automatizada, no aceptación de dispositivo. Incremento: acceso seguro de cuenta explicado por intención de identidad, sin afirmar vínculo M4 desde el chat. No se altera el registro firmado existente ni se habilita registro comercial. Catálogo enriquecido opt-in TALA_TELEGRAM_RICH_CATALOG_APPROVAL=I_APPROVE_PRIVATE_RICH_CATALOG_ONLY; collages en pares y enlaces discretos por nombre, con callback de restaurante revalidado en directorio y selección canónica. Fallback álbum/texto ante rechazo explícito 400/404, no reintento duplicado ante resultado incierto. Referencia https://core.telegram.org/bots/api#sendrichmessage. No garantiza geometría ni hotspots de imagen en todos los clientes. Cierre final bloqueado hasta CI del incremento y validación Telegram/Kali con seis campañas reales de prueba, fotos autorizadas, apertura de menú, rechazo/retiro/reingreso y registro/vinculación efectiva mediante acceso seguro; términos comerciales definitivos aparte. Sin publicación, cargos ni cambio de entorno.

## Cierre automatizado UX02 y UX03
Estado: PASS_CI_LAB para el alcance implementado, con commit funcional 73423fb301df792178cb712717a3ad8e64cef93a y ocho trabajos exitosos. Ver [matriz y evidencias de cierre](./TELEGRAM-UX02-UX03-ACCEPTANCE.md). La aceptación en Telegram físico y Kali continúa NOT_RUN; COMMERCIAL_READY=false. Este registro no certifica callbacks sobre imágenes ni registro comercial público.

## UX05 — Checkout y pagos: primer incremento
Checkout:start / revisar pedido ofrece recogida o domicilio, sin cotizar hasta elegir modalidad. Recogida reutiliza catalogCartReply y revisión M6/M1; confirmación vinculada a carrito, versión, precio y expiración; revalida al continuar. Domicilio invalida revisión de recogida, consulta disponibilidad del restaurante y dirige al acceso seguro existente para destino y cotización canónica; sin inventar tarifa. Pago sigue limitado a tarjeta y al entorno privado: solo se prepara o simula mediante el flujo autorizado existente, nunca se cobra ni se declara pagado desde el chat. El registro y catálogo PASS-CI_LAB del commit 73423fb se conservan como evidencia histórica. Pendientes: domicilio y personalización íntegramente conversacionales, Stripe TEST remoto certificado, recuperación y aceptación real. El nuevo incremento requiere CI.

## UX03/UX05 — regresión y cierre de alcance funcional
PASS_CI_LAB para el commit 69809b37fb7d30079d4429aa15dd1dc5f588d1b4. 102/102 pruebas de Telegram; detalle de resultados y límites en [aceptación UX03/UX05](./TELEGRAM-UX03-UX05-ACCEPTANCE.md).

## UX04/06/07 — Incremento conversacional
UX04: selección de modificadores por opción vigente y nombres exactos del esquema M6, cantidad explícita, relectura, cotización validada y selección durable mediante el mismo basket existente. Consulta y eliminación por chat; no mezcla carritos, no variantes con distintas personalizaciones de la misma línea (se reemplaza selección), no infiere ingredientes ni alergias; checkout personalizado sigue en acceso seguro. UX06: navegación de seguimiento e incidencias, sin inventar estado, ticket, devolución ni cancelación. UX07: navegación a restaurante con operador configurado; el panel sigue validando autoridad y transiciones, no se concede permiso por rol de chat. CI pendiente, no cierre definitivo ni despliegue.

## Validación del incremento UX04/UX06/UX07
Commit funcional 482416de8ec1c0c64d5baea2facb063d422d3c87: 8/8 trabajos exitosos; Telegram 104/104 y suite final M11 117/117. Ver [matriz de aceptación](./TELEGRAM-UX04-UX06-UX07-ACCEPTANCE.md). PASS_CI_LAB en el alcance implementado de UX04 y navegación segura UX06/UX07. Requisitos restantes y aceptación de dispositivo continúan abiertos; COMMERCIAL_READY=false.

## UX08/UX09 — Incremento inicial
Navegación de consulta de repartidor a su espacio seguro, sin otorgar permisos por selección de rol. Reutiliza la interfaz existente. Sistema visual compartido monocromático, contraste adaptable, tarjetas compactas, foco visible y ajustes de catálogo. No se alteran operaciones de entrega ni ubicación. CI y aceptación en dispositivo pendientes; no se considera rediseño integral cerrado.

## Aceptación automatizada UX08/UX09 y puerta UX10
Commit 31f6e98188e04bd30b11504d2bb9237666d24d5c: 8/8 trabajos exitosos, Telegram 105/105, M11 final 117/117. PASS_CI_LAB para navegación de consulta de repartidor, capa visual compartida y regresión automatizada. Ver [evidencias y matriz de pendientes UX08/UX09/UX10](./TELEGRAM-UX08-UX09-UX10-ACCEPTANCE.md). UX10_FULL_ACCEPTANCE=NOT_CERTIFIED; COMMERCIAL_READY=false.

## UX10 — Certificación integral
Se incorporan pruebas de recorrido y fronteras financieras; matriz de 22 criterios en [certificación integral](./TELEGRAM-UX10-INTEGRAL-CERTIFICATION.md). El cierre depende de evidencia del SHA, no solo de CI previo.
