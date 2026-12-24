// ═══════════════════════════════════════════════════════════════════════════
// LANZA Y ACOTA el proceso que abre un PDF (`pdf_trabajador.mjs`). Lo usa SOLO `pdf_seguro.ts`: los lectores del repo entran por ahí.
//
// Un proceso por documento, que se reutiliza entre su texto y sus imágenes. Pase lo que pase adentro (memoria, CPU, un aborto del motor), este
// proceso solo ve un `LectorPdfCaido`. Si el lector no arranca se FALLA con registro: nunca se abre el PDF aquí.
// ═══════════════════════════════════════════════════════════════════════════
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { logger } from '@/lib/logger';
import type { LimitesPdf, PdfSeguro, TextoPdf } from './pdf_seguro';

export interface RecursosPdf {
  /** Montón de JavaScript del hilo que corre pdfjs. */
  maxMontonMb: number;
  /** Memoria residente del proceso completo: incluye búferes, imágenes decodificadas y lienzo. */
  maxResidenteMb: number;
  msVigilancia: number;
  /** Tiempo de trabajo por documento, sumando sus lecturas. */
  msDocumento: number;
  /** Documentos abiertos a la vez en esta instancia (2 GB en producción: dos al tope no caben); los demás esperan su turno. */
  maxSimultaneos: number;
}

export const RECURSOS_PDF: Readonly<RecursosPdf> = {
  maxMontonMb: 256, maxResidenteMb: 900, msVigilancia: 25, msDocumento: 30_000, maxSimultaneos: 1,
};

export type MotivoCaida = 'tiempo' | 'memoria' | 'no_disponible';
export class LectorPdfCaido extends Error {
  constructor(readonly motivo: MotivoCaida) { super(`lector de PDF: ${motivo}`); this.name = 'LectorPdfCaido'; }
}

/** El error que dio pdfjs, con su `name` y `message`; `motivo` si fue un tope nuestro. */
export class ErrorDelLector extends Error {
  constructor(nombre: string, mensaje: string, readonly motivo: string | null) { super(mensaje); this.name = nombre; }
}

interface Falla { nombre: string; mensaje: string; motivo: string | null }
type Mensaje =
  | { tipo: 'listo' } | { tipo: 'memoria' } | { tipo: 'sin_arranque'; error: Falla }
  | { tipo: 'respuesta'; id: number; valor?: unknown; error?: Falla };

/** El archivo real, no una copia del empaquetado. */
export const RUTA_TRABAJADOR = path.join(process.cwd(), 'src', 'lib', 'archivos', 'pdf_trabajador.mjs');
const ROL = 'likida-lector-pdf';

/** Lo único del entorno que ve el lector: rutas de librerías y fuentes. Ninguna llave. */
function entornoMinimo(): NodeJS.ProcessEnv {
  const e: Record<string, string> = {};
  for (const k of ['HOME', 'LD_LIBRARY_PATH', 'FONTCONFIG_PATH', 'TZ']) { const v = process.env[k]; if (v !== undefined) e[k] = v; }
  return e as NodeJS.ProcessEnv;
}

let ocupados = 0;
const fila: Array<() => void> = [];
function soltarTurno(): void { ocupados -= 1; fila.shift()?.(); }
function tomarTurno(maximo: number, ms: number): Promise<void> {
  if (ocupados < maximo) { ocupados += 1; return Promise.resolve(); }
  return new Promise((resolver, rechazar) => {
    const entrar = (): void => { clearTimeout(reloj); ocupados += 1; resolver(); };
    const reloj = setTimeout(() => { fila.splice(fila.indexOf(entrar), 1); rechazar(new LectorPdfCaido('tiempo')); }, ms);
    fila.push(entrar);
  });
}

export function abrirProcesoPdf(bytes: Uint8Array, limites: LimitesPdf, opciones: Partial<RecursosPdf> & { ruta?: string } = {}): PdfSeguro {
  const { ruta = RUTA_TRABAJADOR, ...o } = opciones;
  const recursos: RecursosPdf = { ...RECURSOS_PDF, ...o };
  let hijo: ChildProcess | null = null;
  let arranque: Promise<void> | null = null;
  let caida: LectorPdfCaido | null = null;
  let listo = false;
  let siguiente = 0;
  let restante = recursos.msDocumento;
  const pendientes = new Map<number, { resolver: (v: unknown) => void; rechazar: (e: Error) => void }>();

  const caer = (motivo: MotivoCaida, detalle: Record<string, unknown> = {}): void => {
    if (caida) return;
    caida = new LectorPdfCaido(motivo);
    if (motivo === 'no_disponible') logger.error('pdf.lector_no_disponible', detalle);
    else logger.warn('pdf.lector_detenido', { motivo, bytes: bytes.length });
    for (const p of pendientes.values()) p.rechazar(caida);
    pendientes.clear();
    hijo?.kill('SIGKILL');
  };

  const recibir = (m: Mensaje): void => {
    if (m.tipo === 'listo') listo = true;
    else if (m.tipo === 'memoria') caer('memoria');
    else if (m.tipo === 'sin_arranque') caer('no_disponible', { err: `${m.error.nombre}: ${m.error.mensaje}`.slice(0, 500) });
    else {
      const p = pendientes.get(m.id);
      pendientes.delete(m.id);
      if (m.error) p?.rechazar(new ErrorDelLector(m.error.nombre, m.error.mensaje, m.error.motivo));
      else p?.resolver(m.valor);
    }
  };

  const lanzar = async (): Promise<void> => {
    await tomarTurno(recursos.maxSimultaneos, recursos.msDocumento);
    let suelto = false;
    const soltar = (): void => { if (!suelto) { suelto = true; soltarTurno(); } };
    if (caida) { soltar(); throw caida; }
    try {
      hijo = spawn(process.execPath, [ruta, ROL], { env: entornoMinimo(), stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced' });
    } catch (e) {
      soltar();
      caer('no_disponible', { err: e instanceof Error ? e.message : String(e) });
      return;
    }
    hijo.on('message', (m) => recibir(m as Mensaje));
    hijo.on('error', (e) => { if (hijo?.pid === undefined) soltar(); caer('no_disponible', { err: e.message }); });
    // Murió sin avisar: si ya había arrancado fue el documento (el motor abortó); si no, el lector no está bien instalado.
    // El respiro deja llegar el último mensaje del canal, que trae la causa.
    hijo.on('exit', (codigo, senal) => { soltar(); setTimeout(() => caer(listo ? 'memoria' : 'no_disponible', { codigo, senal }), 50); });
    hijo.send({ tipo: 'abrir', bytes: new Uint8Array(bytes), limites, recursos }, () => {}); // si el canal ya cayó, lo cuenta `exit`
    hijo.unref();
    hijo.channel?.unref();
  };

  const pedir = async (operacion: 'texto' | 'imagenes', argumento: unknown): Promise<unknown> => {
    await (arranque ??= lanzar());
    if (caida) throw caida;
    const id = (siguiente += 1);
    const inicio = performance.now();
    const reloj = setTimeout(() => caer('tiempo'), Math.max(1, restante));
    try {
      return await new Promise((resolver, rechazar) => {
        pendientes.set(id, { resolver, rechazar });
        hijo!.send({ tipo: 'pedir', id, operacion, argumento }, () => {});
      });
    } finally {
      clearTimeout(reloj);
      restante -= performance.now() - inicio;
    }
  };

  return {
    texto: async (paginas = {}) => (await pedir('texto', paginas)) as TextoPdf,
    imagenes: async (q) => (await pedir('imagenes', q)) as string[],
    async cerrar() {
      caida ??= new LectorPdfCaido('no_disponible'); // cerrado: ya no se pide nada, y no es una falla que registrar
      for (const p of pendientes.values()) p.rechazar(caida);
      pendientes.clear();
      hijo?.kill('SIGKILL');
    },
  };
}
