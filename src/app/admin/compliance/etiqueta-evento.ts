import type { TBo } from '../bo/piezas-bo';
import type { TipoSeguridad } from '@/lib/seguridad/eventos';

const TIPOS = {
  firma_invalida: 'seg.tipo_firma_invalida',
  intent_invalido: 'seg.tipo_intent_invalido',
  step_up_rechazado: 'seg.tipo_step_up_rechazado',
  rate_limit: 'seg.tipo_rate_limit',
  inyeccion_prompt: 'seg.tipo_inyeccion_prompt',
  acceso_denegado: 'seg.tipo_acceso_denegado',
  cifra_sin_respaldo: 'seg.tipo_cifra_sin_respaldo',
  payload_excesivo: 'seg.tipo_payload_excesivo',
  otro: 'seg.tipo_otro',
  login_fallido: 'seg.tipo_login_fallido',
  llave_invalida: 'seg.tipo_llave_invalida',
  api_negada: 'seg.tipo_api_negada',
  exporte_dinero: 'seg.tipo_exporte_dinero',
  cambio_rol: 'seg.tipo_cambio_rol',
  pagina_negada: 'seg.tipo_pagina_negada',
  mfa_fallido: 'seg.tipo_mfa_fallido',
} as const satisfies Record<TipoSeguridad, string>;

/** El tipo de evento en palabras. Uno desconocido se enseña legible: nunca se oculta. */
export function etiquetaEvento(tb: TBo, tipo: string): string {
  return Object.hasOwn(TIPOS, tipo) ? tb(TIPOS[tipo as TipoSeguridad]) : tipo.replace(/_/g, ' ');
}
