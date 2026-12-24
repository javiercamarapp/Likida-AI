// ═══════════════════════════════════════════════════════════════════════════
// CLIENTES POR CSV DESDE EL CATÁLOGO DE CARTA PORTE.
//
// El agente reconoce a un cliente por su correo y arma el libro con su número interno; ambos cuelgan de un cliente que antes no se podía
// dar de alta desde el agente. Misma mecánica que las otras plantillas: leer, validar por renglón, comparar, vista previa y confirmar.
//
//   · Se reconoce al cliente que ya existe por su RFC y, si no, por su nombre. Si el RFC es de uno y el nombre de otro, es un error de fila.
//   · Una celda vacía NO borra: deja el dato como está (un RFC o un correo no se pierden por subir una lista parcial).
//   · Solo se tocan nombre, RFC, correo y número interno; crédito, contacto y teléfono del cliente no se tocan.
//   · Las reglas de cada dato son las de la pantalla de clientes (`validarCliente`): un solo juego de reglas.
// ═══════════════════════════════════════════════════════════════════════════

import { numero } from '@/lib/formato';
import { validarCliente } from '../clientes';
import { DatoInvalido } from '../errores';
import { llaveTexto } from './catalogos';
import { CONTROL, INICIO_FORMULA, TOPE_ERRORES_VISIBLES, leerCsv, normEncabezado, type ErrorFila, type ResultadoImportacion } from './catalogo_import';
import { CLIENTE_DE_EJEMPLO, COLUMNAS_CLIENTE } from './plantillas_extra';

/** Cada cliente que cambia es una escritura propia: con más que esto la petición no alcanzaría a terminar. */
export const TOPE_CLIENTES_CSV = 1_000;
export const MAX_NUMERO_INTERNO = 60;

export interface ClienteActual { id: string; nombre: string; rfc: string | null; correo: string | null; numeroInterno: string | null }
export interface DatosCliente { nombre: string; rfc: string | null; correo: string | null }
export interface AltaCliente { datos: DatosCliente; numeroInterno: string | null }
export interface CambioCliente { id: string; datos: Partial<DatosCliente>; numeroInterno?: string }

/** Lo que la importación necesita de la base, siempre acotado al tenant que se le pasa. */
export interface PuertoClientes {
  actuales(tenantId: string): Promise<ClienteActual[]>;
  /** Da de alta un lote y sus números internos. */
  crear(tenantId: string, altas: AltaCliente[], actorId: string): Promise<void>;
  cambiar(tenantId: string, cambios: CambioCliente[], actorId: string): Promise<void>;
}

/** Valida los datos de un cliente con las reglas de la pantalla de clientes. */
export function validarDatosCliente(v: { nombre: string; rfc: string; correo: string }): DatosCliente {
  const c = validarCliente({ ...v, contacto: '', telefono: '', diasCredito: '', activo: true });
  return { nombre: c.nombre, rfc: c.rfc, correo: c.correo };
}

/** El número interno que tecleó la persona, o la frase de por qué no sirve. */
export function leerNumeroInterno(crudo: string): { ok: true; valor: string | null } | { ok: false; mensaje: string } {
  const t = crudo.trim();
  if (t.length > MAX_NUMERO_INTERNO) return { ok: false, mensaje: `«numero_interno» pasa de ${MAX_NUMERO_INTERNO} caracteres.` };
  if (INICIO_FORMULA.test(t) || CONTROL.test(t)) return { ok: false, mensaje: '«numero_interno» trae un carácter que una hoja de cálculo toma como fórmula o que no es texto.' };
  return { ok: true, valor: t === '' ? null : t };
}

export interface PlanClientes { altas: AltaCliente[]; cambios: CambioCliente[]; sinCambio: number; errores: ErrorFila[]; campos: string[] }
export type LecturaClientes = { ok: false; mensaje: string } | ({ ok: true } & PlanClientes);

export function planificarClientes(filas: string[][], actuales: readonly ClienteActual[]): LecturaClientes {
  if (filas.length === 0) return { ok: false, mensaje: 'El archivo está vacío.' };
  const cab = filas[0].map(normEncabezado);
  const desconocidas = cab.filter((h) => !(COLUMNAS_CLIENTE as readonly string[]).includes(h));
  if (desconocidas.length > 0) return { ok: false, mensaje: `Columna no reconocida: ${desconocidas.map((h) => `«${h || '(sin nombre)'}»`).join(', ')}. Descarga la plantilla y usa sus columnas.` };
  const repetida = cab.find((h, i) => cab.indexOf(h) !== i);
  if (repetida) return { ok: false, mensaje: `La columna «${repetida}» está repetida.` };
  if (!cab.includes('nombre')) return { ok: false, mensaje: 'Falta la columna obligatoria «nombre».' };
  const datos = filas.slice(1);
  if (datos.length === 0) return { ok: false, mensaje: 'El archivo solo trae el encabezado: no hay filas que importar.' };
  if (datos.length > TOPE_CLIENTES_CSV) return { ok: false, mensaje: `El archivo trae más de ${numero(TOPE_CLIENTES_CSV)} clientes. Pártelo en varios.` };

  const porRfc = new Map(actuales.filter((c) => c.rfc).map((c) => [String(c.rfc).toUpperCase(), c]));
  const porNombre = new Map<string, ClienteActual[]>();
  for (const c of actuales) { const k = llaveTexto(c.nombre); porNombre.set(k, [...(porNombre.get(k) ?? []), c]); }

  const plan: PlanClientes = { altas: [], cambios: [], sinCambio: 0, errores: [], campos: [] };
  const campos = new Set<string>();
  const vistos = new Map<string, number>();
  datos.forEach((celdas, i) => {
    const fila = i + 2;
    const problemas: string[] = [];
    const leer = (k: string): string => (celdas[cab.indexOf(k)] ?? '').trim();
    cab.forEach((h, k) => {
      const cruda = celdas[k] ?? '';
      if (INICIO_FORMULA.test(cruda) || INICIO_FORMULA.test(cruda.trim())) problemas.push(`«${h}» empieza con un carácter que una hoja de cálculo toma como fórmula. Quítalo.`);
      else if (CONTROL.test(cruda)) problemas.push(`«${h}» trae caracteres que no son texto.`);
    });
    const num = leerNumeroInterno(leer('numero_interno'));
    if (!num.ok && problemas.length === 0) problemas.push(num.mensaje);
    let d: DatosCliente | null = null;
    if (problemas.length === 0) {
      try { d = validarDatosCliente({ nombre: leer('nombre'), rfc: leer('rfc'), correo: leer('correo') }); } catch (e) {
        if (!(e instanceof DatoInvalido)) throw e;
        problemas.push(e.message);
      }
    }
    if (d && llaveTexto(d.nombre) === llaveTexto(CLIENTE_DE_EJEMPLO)) { problemas.push('Es la fila de ejemplo de la plantilla: bórrala.'); d = null; }
    if (!d || !num.ok) { plan.errores.push({ fila, mensaje: problemas.join(' ') }); return; }

    const homonimos = porNombre.get(llaveTexto(d.nombre)) ?? [];
    const deRfc = d.rfc ? porRfc.get(d.rfc) : undefined;
    if (!deRfc && homonimos.length > 1) problemas.push(`Hay ${homonimos.length} clientes llamados «${d.nombre}»: agrega su RFC para saber cuál es.`);
    if (deRfc && homonimos.length > 0 && !homonimos.some((c) => c.id === deRfc.id)) problemas.push(`El RFC es de «${deRfc.nombre}», pero ya hay otro cliente llamado «${d.nombre}».`);
    const previo = deRfc ?? homonimos[0];
    for (const llave of [previo ? `id|${previo.id}` : null, `n|${llaveTexto(d.nombre)}`, d.rfc ? `r|${d.rfc}` : null]) {
      if (!llave) continue;
      const antes = vistos.get(llave);
      if (antes !== undefined && antes !== fila) { problemas.push(`Repite el cliente de la fila ${antes}.`); break; }
      vistos.set(llave, fila);
    }
    if (problemas.length > 0) { plan.errores.push({ fila, mensaje: problemas.join(' ') }); return; }

    if (!previo) { plan.altas.push({ datos: d, numeroInterno: num.valor }); return; }
    const cambio: CambioCliente = { id: previo.id, datos: {} };
    if (d.nombre !== previo.nombre) { cambio.datos.nombre = d.nombre; campos.add('nombre'); }
    if (d.rfc && d.rfc !== previo.rfc) { cambio.datos.rfc = d.rfc; campos.add('rfc'); }
    if (d.correo && d.correo !== previo.correo) { cambio.datos.correo = d.correo; campos.add('correo'); }
    if (num.valor && num.valor !== previo.numeroInterno) { cambio.numeroInterno = num.valor; campos.add('numero_interno'); }
    if (Object.keys(cambio.datos).length === 0 && cambio.numeroInterno === undefined) plan.sinCambio++;
    else plan.cambios.push(cambio);
  });
  plan.campos = COLUMNAS_CLIENTE.filter((c) => campos.has(c));
  return { ok: true, ...plan };
}

const VACIO = { nuevas: 0, cambian: 0, sinCambio: 0, conError: 0, errores: [] as ErrorFila[] };

export async function importarClientes(
  e: { tenantId: string; actorId: string; bytes: Uint8Array; confirmar: boolean }, puerto: PuertoClientes,
): Promise<ResultadoImportacion> {
  const lectura = leerCsv(e.bytes);
  if (!lectura.ok) return { ok: false, aplicado: false, mensaje: lectura.mensaje, ...VACIO };
  const p = planificarClientes(lectura.filas, await puerto.actuales(e.tenantId));
  if (!p.ok) return { ok: false, aplicado: false, mensaje: p.mensaje, ...VACIO };

  const base = { nuevas: p.altas.length, cambian: p.cambios.length, sinCambio: p.sinCambio, conError: p.errores.length, errores: p.errores.slice(0, TOPE_ERRORES_VISIBLES), camposQueCambian: p.campos };
  const resumen = `${numero(base.nuevas)} ${base.nuevas === 1 ? 'cliente nuevo' : 'clientes nuevos'}, ${numero(base.cambian)} ${base.cambian === 1 ? 'cambia' : 'cambian'}, ${numero(base.conError)} ${base.conError === 1 ? 'fila con error' : 'filas con error'}`;
  const detalle = `${base.sinCambio > 0 ? ` (${numero(base.sinCambio)} sin cambio)` : ''}.${p.campos.length > 0 ? ` Cambian estas columnas: ${p.campos.join(', ')}.` : ''}`;
  if (!e.confirmar) {
    return { ok: true, aplicado: false, ...base, mensaje: `${resumen}${detalle} ${base.conError > 0 ? 'Corrige las filas con error y vuelve a subir el archivo.' : 'Nada se ha guardado todavía: confirma para aplicarlo.'}` };
  }
  if (base.conError > 0) return { ok: false, aplicado: false, ...base, mensaje: `No se aplicó nada: ${resumen}. Corrige esas filas y vuelve a subir el archivo.` };
  if (base.nuevas + base.cambian === 0) return { ok: true, aplicado: false, ...base, mensaje: 'Nada que cambiar: tus clientes ya están así.' };
  try {
    if (p.altas.length > 0) await puerto.crear(e.tenantId, p.altas, e.actorId);
    if (p.cambios.length > 0) await puerto.cambiar(e.tenantId, p.cambios, e.actorId);
  } catch (err) {
    if (err instanceof Error && /migración 0792/.test(err.message)) throw err;
    return { ok: false, aplicado: false, ...base, mensaje: 'La importación se interrumpió y pudo quedar a medias. Vuelve a subir el mismo archivo: lo que ya se guardó no se duplica.' };
  }
  return { ok: true, aplicado: true, ...base, mensaje: `${resumen.split(', ').slice(0, 2).join(' y ')}.` };
}
