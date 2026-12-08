# M12 LAB3 — memoria e identidad de clientes

La conversación persiste solamente tema, marca temporal, identificador pseudónimo y expiración (30 minutos). No se añade historial libre ni se almacenan credenciales. El worker actualiza contexto y adquiere el claim en una transacción, serializa por remitente y descarta mensajes anteriores al último segundo procesado. Mensajes con la misma marca temporal pueden procesarse en orden de llegada al worker; no se garantiza FIFO de entrega externa.

Vinculación: el usuario solicita vincular cuenta en WhatsApp, recibe un código aleatorio de 128 bits, con hash persistido y caducidad de 10 minutos. Solo el adaptador interno M4 con sesión real de cliente puede consumirlo. La transacción evita múltiples consumos y vínculos cruzados. La revocación es terminal en este LAB. No se aceptan contraseñas ni roles proporcionados por chat. El vínculo no concede autorización de pedidos, pagos, negocios ni repartidores; harán falta M1/M4/M9 y una experiencia autenticada para completar el flujo. No hay endpoint público de vinculación ni Graph real.

Pruebas `--test-m12` preparan PostgreSQL temporal para WhatsApp y M4; también se incluyen en el QA conjunto. Las fases M6/V4 siguen pendientes de certificación en Kali. No desplegar ni habilitar Meta/Stripe LIVE.
