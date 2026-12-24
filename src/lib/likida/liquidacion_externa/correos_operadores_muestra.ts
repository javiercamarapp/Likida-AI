// ═══════════════════════════════════════════════════════════════════════════
// CORREO DEL OPERADOR EN EL FORMATO «muestra-tms» (`EmailOperador`, 23-dic-2026).
//
// La fuente manda, junto a cada bitácora, el correo del operador. Aquí se guarda en su ficha ANTES de recibir el desglose, para que la
// entrega de esa misma bitácora ya lo encuentre. Si se le envía o no lo sigue decidiendo la configuración de la flota (`envia_operador`).
//
// Es información de nómina: ante la duda NO se guarda, y la bitácora entra igual (solo se avisa, sin escribir el correo en ningún aviso):
//   · Ausente, null o vacío ⇒ no vino. Nunca borra un correo ya guardado.
//   · Sin forma de correo ⇒ `correo_descartado`.
//   · El mismo correo para dos operadores (en el lote o ya guardado en otro) ⇒ `correo_repetido`: uno recibiría el desglose del otro.
//   · Un correo que ya rebotó en esta flota ⇒ `correo_rebotado`: no se vuelve a poner en lugar de uno corregido.
//   · Distinto del guardado ⇒ con credencial de quien administra manda la fuente, y con él se limpia la marca de rebote del anterior. Con
//     la llave de solo ingesta (`retenerCambio`), si el registrado FUNCIONA no se cambia y la bitácora sale al registrado: queda por aprobar en el panel (`cambio_correo.ts`) ⇒ `correo_por_aprobar`. Si el registrado ya rebotó, el nuevo se acepta (`reemplazarRebotado`) con aviso en el panel.
// Solo se aplica a las bitácoras que quedaron listas: ahí el número de empleado ya se validó contra el nombre.
// ═══════════════════════════════════════════════════════════════════════════

import { bitacorasCrudas } from './alta_operadores_muestra';
import type { DesgloseBitacora } from './desglose_contrato';

export interface OperadorConCorreo { id: string; numeroEmpleado: string; correo: string | null; /** El correo guardado ya rebotó: no llega nada a él. */ rebotado?: boolean }

export interface DepsCorreosMuestra {
  /** Los operadores de la flota con esos números de empleado. */
  porNumero: (tenantId: string, numeros: string[]) => Promise<OperadorConCorreo[]>;
  /** Los operadores de la flota que ya tienen alguno de esos correos. */
  porCorreo: (tenantId: string, correos: string[]) => Promise<OperadorConCorreo[]>;
  /** De esos correos, los que ya rebotaron en la flota. */
  rebotados: (tenantId: string, correos: string[]) => Promise<string[]>;
  guardar: (tenantId: string, operadorId: string, correo: string) => Promise<void>;
  /** Presente = quien llama no administra contactos: un correo registrado que funciona no se cambia, se manda a aprobar. */
  retenerCambio?: (tenantId: string, p: { operadorId: string; numeroEmpleado: string; correo: string; bitacora: string }) => Promise<void>;
  /** Con `retenerCambio`: el registrado ya rebotó, así que el nuevo entra sin esperar, con auditoría y aviso. */
  reemplazarRebotado?: (tenantId: string, p: { operadorId: string; numeroEmpleado: string; correo: string; bitacora: string }) => Promise<void>;
}

export interface AvisoCorreo { codigo: 'correo_descartado' | 'correo_repetido' | 'correo_rebotado' | 'correo_por_aprobar'; campo: 'EmailOperador' }

const FORMA_CORREO = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;

/** `null` = no vino; `false` = vino y no se puede usar. */
export function correoDeMuestra(v: unknown): string | null | false {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') return false;
  const t = v.trim().toLowerCase();
  if (t === '') return null;
  return t.length <= 254 && FORMA_CORREO.test(t) ? t : false;
}

/** Guarda los correos del lote. Devuelve los avisos por posición y cuántas fichas cambió. */
export async function aplicarCorreosDeMuestra(
  tenantId: string, cuerpo: Record<string, unknown>, listas: { desgloses: readonly DesgloseBitacora[]; indices: readonly number[] },
  opciones: { simular: boolean }, deps: DepsCorreosMuestra,
): Promise<{ avisos: Map<number, AvisoCorreo>; guardados: number }> {
  const avisos = new Map<number, AvisoCorreo>();
  const crudas = bitacorasCrudas(cuerpo);
  const pedidos: Array<{ indice: number; numero: string; correo: string; bitacora: string }> = [];
  listas.desgloses.forEach((d, pos) => {
    const indice = listas.indices[pos] ?? pos;
    const cruda = crudas[indice];
    const correo = correoDeMuestra(cruda !== null && typeof cruda === 'object' ? (cruda as Record<string, unknown>).EmailOperador : undefined);
    if (correo === null) return;
    if (correo === false) { avisos.set(indice, { codigo: 'correo_descartado', campo: 'EmailOperador' }); return; }
    pedidos.push({ indice, numero: d.operador.numeroEmpleado.trim(), correo, bitacora: d.bitacora });
  });
  if (pedidos.length === 0) return { avisos, guardados: 0 };

  const correos = [...new Set(pedidos.map((p) => p.correo))];
  const [operadores, duenos, rebotados] = await Promise.all([
    deps.porNumero(tenantId, [...new Set(pedidos.map((p) => p.numero))]), deps.porCorreo(tenantId, correos), deps.rebotados(tenantId, correos),
  ]);
  const rebotes = new Set(rebotados);
  const numerosDe = new Map<string, Set<string>>();
  const correosDe = new Map<string, Set<string>>();
  for (const p of pedidos) {
    numerosDe.set(p.correo, (numerosDe.get(p.correo) ?? new Set()).add(p.numero));
    correosDe.set(p.numero, (correosDe.get(p.numero) ?? new Set()).add(p.correo));
  }

  let guardados = 0;
  const hechos = new Set<string>();
  for (const p of pedidos) {
    const mios = operadores.filter((o) => o.numeroEmpleado.trim() === p.numero);
    if (mios.length !== 1) continue; // en simulación el alta nueva no existe; un número en dos fichas no se adivina
    const op = mios[0];
    const deOtro = duenos.some((o) => o.id !== op.id && (o.correo ?? '').trim().toLowerCase() === p.correo);
    if (deOtro || (numerosDe.get(p.correo)?.size ?? 0) > 1 || (correosDe.get(p.numero)?.size ?? 0) > 1) {
      avisos.set(p.indice, { codigo: 'correo_repetido', campo: 'EmailOperador' });
      continue;
    }
    if ((op.correo ?? '').trim().toLowerCase() === p.correo || hechos.has(op.id)) continue;
    if (rebotes.has(p.correo)) { avisos.set(p.indice, { codigo: 'correo_rebotado', campo: 'EmailOperador' }); continue; }
    const peticion = { operadorId: op.id, numeroEmpleado: p.numero, correo: p.correo, bitacora: p.bitacora };
    const yaTiene = (op.correo ?? '').trim() !== '';
    if (deps.retenerCambio && yaTiene && !(op.rebotado && deps.reemplazarRebotado)) {
      if (!opciones.simular) await deps.retenerCambio(tenantId, peticion);
      avisos.set(p.indice, { codigo: 'correo_por_aprobar', campo: 'EmailOperador' });
      hechos.add(op.id);
      continue;
    }
    if (!opciones.simular) {
      if (deps.retenerCambio && yaTiene && deps.reemplazarRebotado) await deps.reemplazarRebotado(tenantId, peticion);
      else await deps.guardar(tenantId, op.id, p.correo);
    }
    hechos.add(op.id);
    guardados += 1;
  }
  return { avisos, guardados };
}
