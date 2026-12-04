# BAJA por respuesta sin verificar (alerta `campania_baja_sin_verificar`)

Código: `src/lib/correo/respuesta_campana.ts` (el aviso), `src/lib/correo/respuesta_campana_remitente.ts` (la verificación) y la ruta `src/app/api/correo/entrante/route.ts`.

## Qué es

Alguien contestó un correo de campaña (a `avisos@`) pidiendo la BAJA y no se pudo comprobar que el mensaje fuera de esa persona: el `From` de un correo lo falsifica cualquiera. Al operador le llega la alerta `campania_baja_sin_verificar`: un aviso por prospecto y hora (el piso de `alertarOperador`), con un tope de 10 avisos por hora. Pasado el tope sale UN aviso agregado (`campania_baja_sin_verificar_tope`) por hora y cada respuesta sigue quedando en el historial de su prospecto (Cerebro de ventas).

## Qué NO pasó

No se suprimió ninguna dirección ni se borró ningún dato. Solo se detuvo la cadencia del SDR (se puede reanudar) y el historial guarda un texto fijo, sin palabras del remitente.

## Qué hacer

1. Verifica al remitente por otro canal (por ejemplo, escríbele desde el Cerebro de ventas).
2. Si la baja es real, suprímelo a mano con el rol de servicio (hoy no hay botón): `insert into public.correo_suprimido (correo, motivo) values (lower('x@y.mx'), 'baja verificada a mano') on conflict (correo) do nothing;` El correo va en minúsculas y el motivo no puede ir vacío (restricciones de la migración 0217).
3. O pídele que use la liga de baja del pie del correo que recibió: esa sí actúa sola.

## Por qué hoy ninguna BAJA por respuesta actúa sola

El webhook `email.received` de Resend trae solo metadatos (sin cuerpo, sin cabeceras y sin `authentication`), así que no puede cumplirse ninguna de las dos pruebas del remitente: `authentication.dmarc` igual a `pass`, o la liga de baja firmada citada en el cuerpo. Una BAJA solo se detecta por el asunto. Consultar `GET /emails/receiving/{id}` para traer esos datos es una decisión pendiente; mientras no se tome, toda BAJA por respuesta termina en este aviso.
