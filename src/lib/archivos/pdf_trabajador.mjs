// ═══════════════════════════════════════════════════════════════════════════
// EL PROCESO QUE ABRE LOS PDF. Lo lanza `pdf_proceso.ts`; nadie más lo ejecuta (importarlo no hace nada).
//
// Dos papeles en un archivo:
//   · el PROCESO recibe el documento, vigila su propia memoria residente y muere con quien lo lanzó;
//   · el HILO, dentro de ese proceso, corre pdfjs con el montón acotado. Mientras calcula, el proceso sigue libre para vigilar.
// Por qué un proceso y no solo un hilo: cuando a V8 se le acaba el montón de un hilo puede abortar el proceso ENTERO, y ese límite tampoco
// cuenta los búferes ni el lienzo.
//
// Es JavaScript sin compilar a propósito: corre fuera del empaquetado de Next, tal cual está aquí, y resuelve `pdf-parse` de node_modules.
// `next.config.ts` (outputFileTracingIncludes) lo lleva a las funciones que leen PDF.
// ═══════════════════════════════════════════════════════════════════════════
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

export const ROL_PDF = 'likida-lector-pdf';

/** Con qué se abre todo PDF: sin evaluación dinámica y con tope de píxeles por imagen. */
export const opcionesDePdf = (bytes, limites) => ({ data: Buffer.from(bytes), isEvalSupported: false, maxImageSize: limites.maxPixelesImagen });

const rechazo = (motivo) => Object.assign(new Error(motivo), { motivo });

/** El rango que de verdad se procesa: lo pedido, sin pasar del tope de páginas. */
export function rangoDePaginas({ first, last } = {}, tope) {
  if (first !== undefined || last !== undefined) {
    return { ...(first !== undefined ? { first: Math.min(first, tope) } : {}), ...(last !== undefined ? { last: Math.min(last, tope) } : {}) };
  }
  return { first: tope };
}

async function leerDocumento({ bytes, limites: l }) {
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse(opcionesDePdf(bytes, l));

  /** El documento abierto (pdf-parse lo tiene como método privado). */
  const documento = async () => {
    const doc = await parser.load();
    if (!(doc.numPages <= l.maxPaginas)) throw rechazo('paginas');
    return doc;
  };

  return {
    async texto(paginas) {
      const doc = await documento();
      const sinRango = paginas?.first === undefined && paginas?.last === undefined;
      const r = await parser.getText(rangoDePaginas(paginas, l.maxPaginasLectura));
      const completo = r.text ?? '';
      return {
        texto: completo.length > l.maxCaracteresTexto ? completo.slice(0, l.maxCaracteresTexto) : completo,
        paginasLeidas: r.pages?.length ?? 0, total: r.total ?? r.pages?.length ?? 0,
        recortado: completo.length > l.maxCaracteresTexto || (sinRango && doc.numPages > l.maxPaginasLectura),
      };
    },
    async imagenes({ paginas, ancho }) {
      const doc = await documento();
      const salida = [];
      for (let i = 1; i <= Math.min(paginas, l.maxPaginasLectura, doc.numPages); i += 1) {
        const pagina = await doc.getPage(i);
        const { width, height } = pagina.getViewport({ scale: 1 });
        if (!(width > 0 && height > 0 && Number.isFinite(width * height))) throw rechazo('lienzo');
        // Al ancho pedido, salvo que el alto o el área no quepan: un ticket muy largo se dibuja más chico, no se pierde.
        const pedida = ancho / width;
        const escala = Math.min(pedida, l.maxLadoLienzo / width, l.maxLadoLienzo / height, Math.sqrt(l.maxAreaLienzo / (width * height)));
        if (width * escala < 1 || height * escala < 1) throw rechazo('lienzo');
        const r = await parser.getScreenshot({ partial: [i], scale: escala, imageDataUrl: true, imageBuffer: false });
        const url = r.pages?.[0]?.dataUrl;
        if (url) salida.push(url);
      }
      return salida;
    },
  };
}

const describir = (e) => ({ nombre: String(e?.name ?? 'Error'), mensaje: String(e?.message ?? e).slice(0, 2_000), motivo: e?.motivo ?? null });

async function correrHilo() {
  let lector;
  try { lector = await leerDocumento(workerData); } catch (e) { parentPort.postMessage({ tipo: 'sin_arranque', error: describir(e) }); return; }
  parentPort.on('message', async ({ id, operacion, argumento }) => {
    try { parentPort.postMessage({ tipo: 'respuesta', id, valor: await lector[operacion](argumento) }); } catch (e) {
      parentPort.postMessage({ tipo: 'respuesta', id, error: describir(e) });
    }
  });
  parentPort.postMessage({ tipo: 'listo' });
}

function correrProceso() {
  let hilo = null;
  let terminado = false;
  const terminar = (mensaje) => {
    if (terminado) return;
    terminado = true;
    process.send(mensaje, () => process.exit(0));
  };
  process.on('disconnect', () => process.exit(0));
  process.on('message', (m) => {
    if (m.tipo !== 'abrir') { hilo?.postMessage(m); return; }
    const { bytes, limites, recursos } = m;
    setInterval(() => { if (process.memoryUsage.rss() > recursos.maxResidenteMb * 1024 * 1024) terminar({ tipo: 'memoria' }); }, recursos.msVigilancia);
    hilo = new Worker(new URL(import.meta.url), {
      workerData: { rol: ROL_PDF, bytes, limites },
      resourceLimits: { maxOldGenerationSizeMb: recursos.maxMontonMb, maxYoungGenerationSizeMb: 32 },
      execArgv: [], env: {},
    });
    hilo.on('message', (r) => { if (r.tipo === 'sin_arranque') terminar(r); else if (!terminado) process.send(r); });
    hilo.on('error', (e) => terminar(e?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? { tipo: 'memoria' } : { tipo: 'sin_arranque', error: describir(e) }));
  });
}

if (!isMainThread && workerData?.rol === ROL_PDF) await correrHilo();
else if (isMainThread && process.argv[2] === ROL_PDF && typeof process.send === 'function') correrProceso();
