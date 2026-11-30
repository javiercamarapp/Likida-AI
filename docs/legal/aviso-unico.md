# Un solo responsable, un solo contacto de privacidad

Agregado el 30-nov-2026 (auditoría, C31 · H13-06 y C30 · H13-01).

## El problema

Había dos avisos de privacidad de Likida publicados que se contradecían: el del sitio de marketing (`likida.ai/privacidad`,
que no vive en este repo) decía que la razón social y el domicilio «están en trámite», y el de la app
(`app.likida.ai/privacidad`) nombraba a otro responsable con un contacto de correo gratuito. Un titular recibía dos respuestas
sobre a quién reclamarle.

## La regla

- **Una sola fuente en el código: `src/lib/legal/config.ts` (`LEGAL_CONFIG`).** La leen `/privacidad`, `/terminos`,
  `/aviso/prospectos` y, como contacto de respaldo de la encargada, el aviso de la flota cuando manda la nómina por correo.
  Ninguna página lleva el responsable ni el contacto escritos a mano.
- **Un solo aviso de Likida publicado:** `app.likida.ai/privacidad`. El sitio de marketing no tiene texto propio: enlaza a ese.
- **El contacto es un buzón de dominio propio** (por ejemplo `privacidad@likida.ai`), no uno gratuito: es donde llegan las
  solicitudes ARCO y los avisos de vulneración, y su constancia de recepción tiene que ser de la empresa. Sin
  `LEGAL_CONTACT_EMAIL` la app muestra el marcador `[COMPLETAR: …]`; en producción la compuerta legal ya exige la variable.
- **El aviso de cada flota** (`/aviso/<flota>?k=<firma>`) es otro documento, con otro responsable (la flota). Su liga lleva una
  firma (`src/lib/likida/privacidad_liga.ts`) para que el id de la flota no baste para leer su razón social.

## Pasos fuera del código (los hace el dueño)

1. Crear el buzón de dominio propio y ponerlo en Vercel (Production): `LEGAL_CONTACT_EMAIL`. Cuando exista la sociedad,
   `LEGAL_ENTITY_NAME`, `LEGAL_ENTITY_ADDRESS` y `LEGAL_JURISDICTION` con sus datos; hasta entonces, los del responsable
   vigente, iguales en los dos sitios.
2. En el sitio de marketing, reemplazar el texto de `likida.ai/privacidad` por un enlace (o redirección) a
   `https://app.likida.ai/privacidad`, y arreglar `likida.ai/terminos` (hoy 404) para que apunte a `https://app.likida.ai/terminos`.
3. Opcional: `LIKIDA_AVISO_SECRET` (Sensitive) en Vercel para firmar las ligas del aviso de la flota con un secreto propio. Sin
   ella se deriva de la llave de servicio de Supabase; rotar cualquiera de las dos cambia las ligas, y el aviso simplificado se
   reenvía solo con la nueva.
4. `public/.well-known/security.txt` todavía lista el buzón gratuito: cambiarlo al mismo buzón de dominio propio.
