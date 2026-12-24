import type { Correo } from './plantilla';
import { marcoIdioma, trCorreo } from './tr';

// Los dos correos del portal del proveedor (1045). Los recibe un tercero que no tiene cuenta: dicen quién lo invita, para qué sirve y
// que puede ignorarlos.

export function correoInvitacionProveedor(d: { flota: string | null; rfc: string; dias: number; href: string }, idioma?: unknown): Correo {
  const tr = trCorreo(idioma);
  const { t } = tr;
  const flota = d.flota?.trim() || t('inv.flota_por_omision');
  return {
    imagen: 'acceso',
    asunto: t('ppv.inv.asunto', { flota }),
    avance: t('ppv.inv.avance'),
    titulo: t('ppv.inv.titulo', { flota }),
    parrafos: [t('ppv.inv.p1', { flota }), t('ppv.inv.p2', { dias: d.dias })],
    datos: [[t('ppv.inv.rfc'), d.rfc]],
    boton: { texto: t('ppv.inv.boton'), href: d.href },
    enlaceLiteral: true,
    nota: t('ppv.inv.nota'),
    tono: 'neutral',
    porQueLoRecibes: t('ppv.inv.porque', { flota }),
    ...marcoIdioma(tr),
  };
}

export function correoCodigoProveedor(d: { codigo: string; minutos: number }, idioma?: unknown): Correo {
  const tr = trCorreo(idioma);
  const { t } = tr;
  return {
    imagen: 'acceso',
    asunto: t('ppv.cod.asunto'),
    avance: t('ppv.cod.avance', { minutos: d.minutos }),
    titulo: t('ppv.cod.titulo'),
    parrafos: [t('ppv.cod.p1', { minutos: d.minutos })],
    codigo: d.codigo,
    nota: t('ppv.cod.nota'),
    tono: 'neutral',
    porQueLoRecibes: t('ppv.cod.porque'),
    ...marcoIdioma(tr),
  };
}
