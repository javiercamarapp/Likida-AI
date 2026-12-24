# Respuestas de campaña sin verificar (alertas `campania_baja_sin_verificar` y `campania_respuesta_sin_verificar`)

Código: `src/lib/correo/respuesta_campana.ts` (qué se hace y el aviso), `src/lib/correo/respuesta_campana_remitente.ts` (la verificación), `src/lib/correo/respuesta_pendiente.ts` (la lista, migración 1060) y la ruta `src/app/api/correo/entrante/route.ts`.

## Qué es

Alguien contestó un correo de campaña (a `avisos@`) y no se pudo comprobar que el mensaje fuera de esa persona: el `From` de un correo lo falsifica cualquiera. Queda en `correo_respuesta_pendiente` y al operador le llega un aviso por prospecto, con tope por hora; pasado el tope sale uno agregado y las respuestas siguen en la lista.

## Qué NO pasó

No se suprimió ninguna dirección, no se borró ningún dato y no se escribió en el historial del prospecto, así que sus seguimientos siguen. La excepción es una BAJA: mientras se decide, no se manda campaña a esa dirección, salvo que el servidor receptor haya dicho expresamente que el mensaje no viene de ese dominio (`dmarc` igual a `fail`).

## Qué hacer

En `/admin/aprobaciones`, botón «Rebotes y bajas», lista «Respuestas por confirmar»:

- **Dar de baja**: suprime la dirección para siempre y borra los datos de la persona. Ante la duda, esta.
- **Es real** (solo respuestas que no piden la baja): entra al historial y los seguimientos se detienen.
- **Descartar**: se quita de la lista; si era una BAJA, los envíos a esa dirección se reanudan.

Quien recibió el correo también puede usar la liga de baja del pie: esa actúa sola.

## Cuándo se verifica sola

El webhook `email.received` de Resend trae solo metadatos. La ruta pide el cuerpo y la autenticación a `GET /emails/receiving/{id}` con `RESEND_API_KEY`. El remitente queda verificado con `authentication.dmarc` igual a `pass` o con la liga de baja firmada citada en el cuerpo. **Si esa llave falta o no tiene permiso para leer correos recibidos, todo queda por confirmar**, llega la alerta `correo_recibido_sin_permiso` y las respuestas de prospectos salen en la lista como «No se pudo leer: puede pedir la baja», con los envíos a esa dirección en pausa. Hay que leerlas en Resend y decidir; las de una dirección que no es de un prospecto solo quedan en Resend. Se corrige con una llave de acceso completo en `RESEND_API_KEY`.
