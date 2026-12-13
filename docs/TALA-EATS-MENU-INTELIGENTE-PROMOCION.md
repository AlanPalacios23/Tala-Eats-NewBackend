# TALA EATS Menú Inteligente V1.0 — promoción operativa y comercial

## Referencia congelada (13-dic-2026)
Candidato privado certificado: 9673e002a899d6a7b6ca32efb1ed33b7a42fb031
Tree: ed8ccaa92b0c86076d3fc4fc2effded8d7cafaf6
Rama de referencia: release/menu-inteligente-v1-private-certified.
8/8 jobs PASS, Core [49157555084](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49157555084),
Telegram [49157555060](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49157555060),
M11 [49157555124](https://github.com/AlanPalacios23/Tala-Eats-NewBackend/actions/runs/49157555124).
Telegram 130/130 y M11 129/129; 120 SQL, 10 DB, restore/rollback PG16/18, PM2 sintético.
Estos resultados no acreditan una instalación real ni autorizan LIVE.

## P0 — Aceptación de la instalación privada
1. Revisar inventario de Kali, historial exacto, configuración privada y scope M4/M1/M6.
2. Detener escritores en ventana aprobada; respaldar y restaurar en un cluster separado.
3. Revisar plan y ejecutar actualizador únicamente del LAB 15465 con autorización explícita.
4. Preparar evidencia de red previa al arranque (configuración de túnel, puertos y reglas).
   Usar barrera de arranque existente y comprobar que no haya otra instancia del bot.
5. Tras arranque privado y antes de realizar compra TEST, ejecutar desde checkout revisado:
   node --env-file="$HOME/.config/tala-telegram/pilot.env" scripts/telegram-menu-digital-network-preflight.mjs I_APPROVE_PRIVATE_TEST_NETWORK_PROBE_ONLY
   La prueba es no comercial, no envía eventos firmados ni tokens. Rechaza redirecciones,
   retorno falso, webhook sin firma aceptado y exposición pública del panel de personal.
   No utilizar un origen comercial. No confundir NETWORK_PROBE_PASS con aprobación de Stripe.
6. Con Telegram real y testers sintéticos autorizados, realizar pedido TEST y verificar el
   webhook firmado, conciliación independiente, cocina, servido, cierre, recibo, reembolso,
   reanudación y balances retenidos. Probar varias mesas/sucursales sin datos reales.
7. Registrar resultados, incidencias y rollback. Autorizar solo piloto privado.

## P1 — Promoción comercial (NO-GO)
La implementación actual exige contactos sintéticos, máximo 20 testers, DBs TEST, claves
Stripe sk_test y guardias de escritura/LIVE/payouts deshabilitados. No cambiar estas
protecciones para simular un GO. El guard RC3 mantiene NO_GO por diseño.

Antes de lanzar, especificar y certificar separadamente:
- Registro real con consentimiento/privacidad, minimización, recuperación, revocación,
  antifraude y límites de abuso; identidad M4/M9, autorización por rol y sucursal.
- Afiliación comercial de restaurantes, gestión de personal, catálogo/stock/horarios,
  operación de QR/mesas y soporte, sin compartir credenciales.
- Perfil comercial aislado del LAB, secretos, roles mínimos, configuración explícita,
  logs sanitizados, monitoreo y recuperación en topología real.
- Contrato Stripe/Connect comercial, propiedad y conciliación de fondos, reembolsos,
  impuestos y comisiones, propinas si se aprueban y certifican, verificación remota TEST
  antes de una promoción LIVE distinta y expresamente autorizada.
- Carga, idempotencia, concurrencia, auditoría de seguridad, operación E2E y rollback;
  aceptación del operador, piloto limitado y aprobación humana de lanzamiento.

Alcance inicial: consumo en mesa por Telegram, sin reparto, pickup ni WhatsApp como
bloqueos de lanzamiento. No n8n ni nuevas dependencias de runtime.
