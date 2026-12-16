# RC1 — estrés de convivencia Food y Menú Inteligente
16 diciembre 2026. Base congelada 5613c02c40668c1e84133db8ee507c80cebab1db. PR148 5/5 PASS en primer intento; repetición M11 solicitada. Este PR cambia solo pruebas y documentación, no runtime ni migraciones.

## Nuevas regresiones PostgreSQL
- M6: tres rondas de 18 solicitudes simultáneas alternando pickup/delivery/dine_in con seis unidades compartidas. Exactamente seis ganadoras por ronda, doce rechazos por stock, doce replays, doble liberación de cada hold y restauración exacta. Rechaza reutilizar hold en otra modalidad; verifica eventos únicos y ausencia de pedidos M1. 54 intentos de reserva, no 54 pedidos.
- M1: misma cuenta inicia dos pedidos sucesivos pickup/mesa; doce solicitudes concurrentes por cuatro unidades restantes; exactamente cuatro ganadoras, ocho rechazos, replay incluso tras agotar stock y aislamiento de idempotencia entre modalidades. Seis órdenes pendientes únicas, sin pago. Este ensayo separa M1 de M6 de manera deliberada y no prueba un checkout M11 completo ni pago real.

## Resultado
Pendiente CI del SHA de pruebas. No marcar PASS antes del resultado. Ejecutar workflow module11-integrated-ci.yml con DB TEST desechables, sin LIVE ni payouts. No ejecutar estas fixtures en Kali instalado.

## Aceptación posterior
Misma sucursal y producto mediante chat/QR real, pedidos recurrentes, stock compartido a través de M11, 6–10 comensales con pedidos adicionales, Stripe TEST remoto, cocina, entrega y mesa cerrada, reconcilia el mismo pedido en M3/M6/M8/M11. Repetir con pérdidas de conexión y doble clic; comprobar cero duplicados y ninguna escritura comercial. No afirmar PASS de esos escenarios a partir de esta prueba de límites.
