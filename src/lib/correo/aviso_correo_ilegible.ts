// El aviso al operador cuando el proveedor no deja leer el correo que contestó un prospecto (llave sin permiso de lectura, o correo que ya no está).
// Sin el cuerpo no se sabe si pide la baja: esto no puede quedar solo en el registro.
import { alertarOperador, type TextoInformativo } from '@/lib/observability/alerta';

const SIN_PERMISO: TextoInformativo = {
  asunto: '[Likida] No se pueden leer las respuestas a la campaña',
  titulo: 'La llave de Resend no puede leer correos recibidos',
  avance: 'Una respuesta puede estar pidiendo la baja y el sistema no la ve.',
  parrafos: [
    'Resend no dejó leer el cuerpo de una respuesta a la campaña: la llave RESEND_API_KEY falta o no tiene permiso para leer correos recibidos. Mientras siga así, una BAJA escrita en el cuerpo no se detecta sola.',
    'Las respuestas de prospectos esperan en Aprobaciones, «Rebotes y bajas», con los envíos a esa dirección en pausa. Las de una dirección que no está en la lista de prospectos no se guardan: búscalas en Resend, en los correos recibidos por avisos@.',
    'Para resolverlo, pon en RESEND_API_KEY una llave con acceso completo.',
  ],
};

const UN_CORREO: TextoInformativo = {
  asunto: '[Likida] Una respuesta a la campaña no se pudo leer',
  titulo: 'Una respuesta no se pudo leer',
  avance: 'Puede estar pidiendo la baja: léela en Resend.',
  parrafos: [
    'Resend no entregó el cuerpo de una respuesta a la campaña (el correo ya no está, es demasiado grande o llegó dañado). Puede estar pidiendo la baja.',
    'Si es de un prospecto, espera en Aprobaciones, «Rebotes y bajas», con los envíos a esa dirección en pausa. Si no, búscala en Resend, en los correos recibidos por avisos@.',
  ],
};

/** Nunca lanza. El piso de `alertarOperador` evita repetirlo por cada correo. */
export async function avisarCorreoIlegible(estado: number | undefined): Promise<void> {
  const sinPermiso = estado === undefined ? !process.env.RESEND_API_KEY : estado === 401 || estado === 403;
  await alertarOperador('correo_entrante.recibido_ilegible', {
    codigo: sinPermiso ? 'correo_recibido_sin_permiso' : 'correo_recibido_ilegible',
    error: sinPermiso ? 'La llave de Resend no puede leer correos recibidos.' : 'Resend no entregó el cuerpo de una respuesta a la campaña.',
  }, sinPermiso ? SIN_PERMISO : UN_CORREO);
}
