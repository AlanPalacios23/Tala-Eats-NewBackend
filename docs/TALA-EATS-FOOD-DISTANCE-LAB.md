# Food F0.3 — Tarifa por distancia LAB
Incremento acumulativo posterior al PR #43. Conserva el candidato congelado de Menú Inteligente. Sin autorización de merge, despliegue, cobro, transferencia ni operación comercial.

## Contrato
El adaptador nativo de Food reutiliza M7, createDeliveryRouteLab, resolveDistanceTariff y quoteWithDeliveryPricing. Primero verifica el mapeo base de M1/M6 contra la tarifa fija histórica LAB; luego calcula el importe final por distancia con el contrato M11. Revalida cobertura y tarifa, firma actor/carrito/domicilio/versión/evidencia/importe, caducidad cinco minutos. El chat contrasta el cálculo con deliveryFeeLab y quoteOrder; el cliente no proporciona precios ni coordenadas de origen.

La distancia es geodésica redondeada hacia arriba, exclusivamente para destinos ficticios autorizados de Tala. No equivale a ruta vial, kilometraje de reparto ni ETA. No introducir una distancia comercial ni una política de remuneración sin aprobación; el contrato sintético entrega toda la tarifa de envío a la base del conductor. No hay propina en esta variante LAB. La tarifa fija permanece para el perfil previo cuando no se solicita distancia. Cuando se solicita distancia, cualquier configuración incompleta o ruta no disponible falla cerrada sin regresar a tarifa fija.

## Configuración de host aislado
Además de las aprobaciones, DB locales y claves privadas requeridas por PR #43:
- TALA_TELEGRAM_NATIVE_FOOD_DISTANCE_APPROVAL=I_APPROVE_SYNTHETIC_NATIVE_DISTANCE_ONLY
- TALA_DISTANCE_TARIFF_APPROVAL=I_APPROVE_SYNTHETIC_DISTANCE_TARIFF_ONLY
- TELEGRAM_NATIVE_FOOD_TARIFF_VERSION=distance-lab-<revision> (identificador único por revisión)
- TELEGRAM_NATIVE_FOOD_TARIFF_BASE_MINOR: entero de 1 a 100000 centavos
- TELEGRAM_NATIVE_FOOD_TARIFF_PER_KM_MINOR: entero de 0 a 100000 centavos/km
- TELEGRAM_NATIVE_FOOD_TARIFF_MAX_METERS: entero de 1 a 50000

No establecer valores comerciales por defecto. Definir un conjunto de prueba explícito y cambiar la revisión al modificar parámetros. No copiar configuración a producción. Verificar las guardas en el preflight de despliegue antes de habilitar el perfil Food, con manifiesto revisado y aprobación de host. No compartir claves en chat.

## Certificación pendiente
Pruebas automatizadas de configuración, límite de distancia, aritmética, cambio de versión y confirmación. Añadir recorrido de integración real PostgreSQL M6/M7/M1 con fixture de sucursal activa, cobertura, destino propio y ajeno, cambio de tarifa y fuera de zona; posteriormente ruta vial/ETA de proveedor autorizado, personalizaciones delivery, alta de destinos controlada y conexión Stripe TEST. Una aprobación de cotización no crea un pedido, reserva inventario ni autoriza cobro.
