// Un documento que no se leyó porque el proveedor de IA rechazó la llave o no hay saldo NO es un documento ilegible: queda en
// espera, no gasta uno de sus intentos y la bandeja dice la causa. Sin base ni red: la pantalla importa estas frases.
import type { ClaseCredencial } from '@/lib/llm/credencial';

const COLA = 'El documento está en espera y se vuelve a intentar solo; no hay que subirlo de nuevo.';

export const MENSAJE_ESPERA_IA: Record<ClaseCredencial, string> = {
  sin_saldo: `En espera: el servicio de IA no tiene saldo. ${COLA}`,
  llave_invalida: `En espera: el servicio de IA rechazó la llave de acceso. ${COLA}`,
  sin_permiso: `En espera: el servicio de IA negó el permiso para esta lectura. ${COLA}`,
};

/** ¿Este documento está detenido por el servicio de IA (y no por el archivo)? */
export const enEsperaDeIa = (d: { estado: string; ultimoError: string | null }): boolean =>
  d.estado === 'fallido' && d.ultimoError !== null && Object.values(MENSAJE_ESPERA_IA).includes(d.ultimoError);
