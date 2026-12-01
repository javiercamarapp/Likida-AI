# Cierre de una flota al terminar el contrato

Agregado el 30-nov-2026 (auditoría, C31 · H13-09). Los términos (§6 y §15) prometen que, al terminar, Likida entrega la
información a la empresa, **conserva lo que la ley obliga a conservar y elimina el resto**. Hasta hoy no había ni procedimiento
ni función para cumplirlo. Este documento es el procedimiento **manual** mientras no exista la RPC `cerrar_flota` (ver el final).

Likida es persona encargada de los datos de los operadores: el cierre se hace **por instrucción escrita de la flota** y se le
entrega constancia. Nada de este procedimiento se ejecuta sin esa instrucción, salvo la terminación por falta de pago de la §5,
que primero suspende y no borra.

## Pasos

1. **Instrucción y fecha.** Pedir a la flota, por escrito, la fecha de terminación y si quiere el paquete de exportación.
   Fijar la fecha de borrado: la que diga el contrato (DPA §6, hoy `[COMPLETAR]`) o, a falta de pacto, 30 días naturales
   después de entregar la exportación.
2. **Apagar.** Apagar los agentes de la flota (interruptores por agente en `/admin/observabilidad`), revocar sus llaves de
   integración (TMS, GPS, peajes) y las credenciales de conectores que capturó, y desactivar su canal de correo de
   liquidaciones (`liquidacion_correo_config.activa = false`). Así no entra ni sale nada nuevo.
3. **Exportar.** Con la palanca `LIKIDA_OFFBOARDING_EXPORTACION=activo`, `POST /api/admin/offboarding` (solo superadmin con
   segundo factor) genera el paquete y deja la constancia en `tenant_exportacion`. Límite conocido: la respuesta es un solo JSON
   y una flota mediana puede rebasar los 4.5 MB de Vercel; hasta que el paquete salga por Storage con URL firmada, exportar por
   partes. Entregar el paquete por un canal seguro y guardar el acuse.
4. **Separar lo fiscal.** Lo que **no** se borra antes de su plazo: comprobantes, CFDI, liquidaciones emitidas, pólizas y
   desgloses de pago que respaldan deducciones, por la conservación de **al menos cinco años del CFF art. 30** (más en los
   supuestos que el propio artículo alarga). Se conserva **desligado de la persona** cuando se pueda (el mismo criterio que la
   cancelación ARCO) y con su fecha de caducidad anotada.
5. **Borrar o anonimizar el resto**, en una transacción revisada antes en una base de prueba: operadores y contactos (nombre,
   teléfono, correo, contacto de emergencia), conversaciones de WhatsApp y de asistentes, notas de voz y transcripciones,
   posiciones GPS y eventos de cámara, destinatarios de correo y bitácoras de entrega, usuarios del panel de esa flota. Encolar
   el borrado de los objetos de Storage que no sean fiscales (`comprobantes` huérfanos no fiscales, Excel de nómina fuera del
   plazo fiscal). **No usar `delete from tenant`**: el borrado en cascada se llevaría también lo fiscal.
   - **Cuerpo crudo del webhook del TMS** (`liquidaciones/<flota>/webhook-tms/…`, nómina con nombres e importes tal como la
     mandó el TMS, C11). En operación normal la purga nocturna lo encola a los **90 días** (`purgar_cuerpo_webhook_tms`, mig.
     1020, re-auditoría N3). Al cerrar la flota no se espera ese plazo: encolar **todos** sus objetos de esa carpeta en
     `storage_huerfano_candidato` (motivo `retencion_cuerpo_webhook_tms`) para que el cron `purgar` los borre por la API de
     Storage. No es evidencia fiscal: lo que respalda el pago es la liquidación normalizada (`liquidacion_externa`), que se
     conserva según el paso 4.
6. **Verificar.** Consultas de solo lectura que cuenten, por tabla, lo que queda de esa flota; cada número distinto de cero
   tiene que estar en la lista del paso 4.
7. **Constancia.** Entregar a la flota, por escrito: fecha de terminación, qué se exportó (con la huella del paquete), qué se
   borró o anonimizó (tablas y conteos), qué se conserva, por qué y hasta cuándo, y quién lo ejecutó. Guardar copia en el wiki
   privado (no en este repo).
8. **Proveedores.** Pedir el borrado a los encargados que guardan copias: correo (adjuntos de nómina), mensajería y monitoreo
   de errores, según su retención configurada; anotar la respuesta en la constancia.

## Lo que falta en el código (pendiente, no se finge)

- **RPC `cerrar_flota(tenant, fecha_corte)`**: que haga los pasos 2, 4, 5 y 6 en una sola transacción, con dos firmas
  (dos superadmins) y un modo de simulación que solo cuente. Requiere migración y revisión del modelo de datos por tabla.
- **Exportación por Storage** con URL firmada, para quitar el límite de 4.5 MB.
- **Plazos en el DPA** (`docs/legal/01-DPA-PLANTILLA.md` §6): exportación, devolución y eliminación, hoy `[COMPLETAR]`.
