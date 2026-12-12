# F02 — Logística, despacho, repartidores y GPS
Inicio 12-dic-2026. F01_CLOSED_PASS (alcance LAB), acta KALI-TELEGRAM-F01-FINANCE-CERTIFICATION-2026-12-12.md. FASE_02_IN_PROGRESS. No repetir compras certificadas, ni reabrir orden, PIN, ledger o crear otro motor. Versión Kali conocida 1029a425; cambios F02 candidatos en feat/core-v2-unified, no desplegados ni merge.

## Matriz de aceptación
| Bloque | Evidencia inicial | Puerta de cierre |
|---|---|---|
| F02.1 Historial entrega 8506BFE9 | Entrega y asiento previos PASS_KALI | Auditor histórico read-only: oferta, asignación, eventos, PIN, outbox únicos |
| F02.2 Despacho M2 | Oferta manual host PASS_KALI; RC25L CI | Aislamiento de cohorte, simultaneidad, expiración/rechazo, elegibilidad y ausencia de asignación sin consentimiento |
| F02.3 Presencia | Heartbeat manual y stale observado | Reintentos, TTL, sesión, capacidad, online/offline; no inventar presencia |
| F02.4 GPS y consentimiento | Código M2 y Telegram, RC25L pruebas sintéticas | Secuencia, precisión, TTL, revocación, privacidad, orden terminal; distinguir dispositivo no probado |
| F02.5 Cobertura y rutas | Inside/outside DEMO previamente PASS_KALI | Validar M9 y ruta OSRM si existe, sin ETA inventada; no instalar ni exponer servicio sin autorización |
| F02.6 Recuperación logística | Manual cash-only recovery existente; Stripe TEST gap | Evaluar recuperación segura pre-pickup, sin liberar pedido recogido ni repetir PIN; no ampliar a efectivo |
| F02.7 Runtime permanente privado | runLogisticsRuntimeLab replay PASS_KALI, no servicio permanente | Alcance explícito, lease, apagado, reinicio, control de fallos y ejecución sin comercio real |
| F02.8 Cierre financiero automático | Recuperación parcial PASS_CI_LAB; replay PASS_KALI | Primer posting automático de nueva entrega no probado en Kali; aprovechar fixtures CI y evidencia existente, no reclamar prueba física inexistente |
| F02.9 Certificación y documentación | En curso | Evidencia CI + Kali por criterio, excepciones explícitas, no commercial readiness |

## Hallazgo inicial y cambios
- dispatchNext llamaba expireDispatchOffers sin alcance: podía cambiar una oferta de otra cohorte, incluso si el alcance estaba vacío. 8d078d9 limita expiración por orderIds/driverIds y retorna idle sin tocar DB para alcance explícitamente vacío. Invocación histórica sin alcance conserva comportamiento. No modifica reglas financieras ni DDL.
- Regresión 1e4da7d: RC25L, stale heartbeat en fixture CI y llamadas con orden/conductor ajenos o alcance vacío, oferta original permanece offered; restaura heartbeat solo en CI para continuar el recorrido existente. CI pendiente.
- Auditor histórico fe27eb2: logística-f02 (logistics-f02-baseline-audit-lab.ts), PG18 15465, dos DB read-only, exacto pedido/conductor aceptados, no imprime coordenadas ni PIN; comprueba duración/aceptación de oferta, asignación única, secuencia y outbox, PIN consumido y ausencia de efectivo. Presencia y filas GPS/share son observaciones actuales, no evidencia de GPS histórico. CI y ejecución Kali pendientes.
- Próximos gaps de revisión: vencimientos cuando no hay ready dentro del ciclo, recuperación de asignación Stripe TEST (actual helper cash-only), expiración/revocación de GPS, continuidad de presencia y despliegue persistente. No inferir que están resueltos.

COMMERCIAL_READY=false; REMOTE_STRIPE_TEST=NOT_CERTIFIED; PAYOUTS=DISABLED.

## CI inicial y corrección de alcance
1e4da7d: Orders FAIL en tests/tala-dispatch-engine.test.mjs:269 (reasignación a standby tras sesión antigua, oferta idle), M11/RC3 FAIL M11_SNAPSHOT_DRIFT:M2; no desplegar. Refinamiento 779efdd: si orderIds explícito, la expiración se limita a esos pedidos, incluidos conductores anteriores para permitir reasignación; si solo driverIds, limita a esos conductores. Alcance vacío no-op. Test ajustado a driver-only ajeno, conserva regresión de reasignación original. a022ba3 actualiza exclusivamente pin M2 a f5fb9db18fbc9498609ef97e220f87c2858b6bf5, árbol obtenido aplicando blob a8693b3e al árbol anterior 244fd043; no deshabilita verificación de snapshots ni modifica otros módulos. Nueva CI pendiente. Auditor histórico independiente read-only, no depende del nuevo dispatch. No atribuir PASS a corrección hasta resultados.
