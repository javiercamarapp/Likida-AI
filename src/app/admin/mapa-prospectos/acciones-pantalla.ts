import { TRANSICIONES_PROSPECTO } from '@/lib/likida/vendedores';
import { accionAsignar, accionMover, accionNota, accionRedactar } from '../vendedores/acciones';
import type { AccionesSeguimiento } from './seguimiento';

/** Las server actions de siempre (cada una vuelve a pedir superadmin y MFA) y las transiciones que el servidor permite, para el cliente. */
export const accionesSeguimiento = (): AccionesSeguimiento => ({
  mover: accionMover, asignar: accionAsignar, guardarNota: accionNota, redactar: accionRedactar, transiciones: TRANSICIONES_PROSPECTO,
});
