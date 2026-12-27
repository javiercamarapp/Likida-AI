import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// F40: `leerPdf` le entregaba el PDF a pdfjs sin tope de bytes, sin plazo y con la evaluación dinámica de pdfjs encendida. El
// PROCESO lector (F57) se sustituye por un doble para poder PROBAR el plazo de esta capa y ver qué se le pide; la lectura de un PDF real
// vive en archivo.test.ts, y los topes del proceso en pdf_seguro.test.ts.
const doble = vi.hoisted(() => ({
  abiertos: [] as unknown[],
  getText: vi.fn(),
  destroy: vi.fn(async () => {}),
}));

vi.mock('@/lib/archivos/pdf_proceso', async (original) => ({
  ...(await original<typeof import('@/lib/archivos/pdf_proceso')>()),
  abrirProcesoPdf: (_bytes: Uint8Array, limites: unknown) => {
    doble.abiertos.push(limites);
    return { texto: (p: unknown) => doble.getText(p), imagenes: async () => [], cerrar: () => doble.destroy() };
  },
}));

import { LectorPdfCaido } from '@/lib/archivos/pdf_proceso';
import { opcionesDePdf } from '@/lib/archivos/pdf_trabajador.mjs';
import { leerArchivoUniversal, ArchivoDemasiadoGrande, MAX_BYTES_PDF_LECTOR, PLAZO_LECTURA_PDF_MS, MAX_PAGINAS_PDF } from './archivo';

const TEXTO = 'Estado de cuenta TAG: total del periodo 4520.75 MXN en casetas de la ruta Silao Monterrey';

beforeEach(() => {
  doble.abiertos.length = 0;
  doble.getText.mockReset();
  doble.destroy.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

describe('leerArchivoUniversal: el PDF se lee ACOTADO (F40)', () => {
  it('un PDF que pasa del tope de bytes se rechaza ANTES de abrirlo, con un error de «demasiado grande» que dice que es un PDF', async () => {
    const error = await leerArchivoUniversal('enorme.pdf', Buffer.alloc(MAX_BYTES_PDF_LECTOR + 1, 0x25)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ArchivoDemasiadoGrande);
    expect((error as ArchivoDemasiadoGrande).tipo).toBe('pdf');
    expect((error as ArchivoDemasiadoGrande).causa).toBe('peso');
    expect((error as ArchivoDemasiadoGrande).message).toMatch(/PDF/);
    expect(doble.abiertos).toHaveLength(0);
    expect(doble.getText).not.toHaveBeenCalled();
  });

  it('un PDF dentro del tope se abre con la evaluación dinámica de pdfjs apagada y solo las últimas páginas, y se lee igual', async () => {
    doble.getText.mockResolvedValue({ texto: TEXTO, paginasLeidas: 2, total: 2, recortado: false });
    const r = await leerArchivoUniversal('estado-tag.pdf', Buffer.from('%PDF-1.4 relleno'));
    expect(r.clase).toBe('pdf');
    expect(r.extracto).toContain('4520.75');
    expect(r.meta).toContainEqual(['Páginas leídas', 2]);
    expect(opcionesDePdf(Buffer.from('x'), { maxPixelesImagen: 5 })).toMatchObject({ isEvalSupported: false, maxImageSize: 5 });
    expect(doble.abiertos).toHaveLength(1);
    expect(doble.getText).toHaveBeenCalledWith({ last: MAX_PAGINAS_PDF });
    expect(doble.destroy).toHaveBeenCalledTimes(1);
  });

  it('un PDF justo en el tope de bytes todavía se lee (el tope es de «más de»)', async () => {
    doble.getText.mockResolvedValue({ texto: TEXTO, paginasLeidas: 1, total: 1, recortado: false });
    await expect(leerArchivoUniversal('justo.pdf', Buffer.alloc(MAX_BYTES_PDF_LECTOR, 0x25))).resolves.toMatchObject({ clase: 'pdf' });
  });

  it('una lectura que no termina dentro del plazo se corta, se libera el analizador y falla cerrado diciendo que fue el tiempo', async () => {
    vi.useFakeTimers();
    doble.getText.mockReturnValue(new Promise(() => {})); // pdfjs colgado: nunca resuelve
    const lectura = leerArchivoUniversal('colgado.pdf', Buffer.from('%PDF-1.4 relleno')).catch((e: unknown) => e);
    // El plazo se arma justo antes de pedir el texto: se espera a que el analizador ya esté leyendo y luego se adelanta el reloj.
    await vi.waitFor(() => expect(doble.getText).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(PLAZO_LECTURA_PDF_MS + 1);
    const error = await lectura;
    expect(error).toBeInstanceOf(ArchivoDemasiadoGrande);
    expect((error as ArchivoDemasiadoGrande).tipo).toBe('pdf');
    expect((error as ArchivoDemasiadoGrande).causa).toBe('plazo'); // T4: el llamador no le dice «pesa demasiado» a un PDF que solo tardó
    expect((error as ArchivoDemasiadoGrande).message).toMatch(/tard/);
    expect(doble.destroy).toHaveBeenCalledTimes(1);
  });

  // T5: el plazo no corta la CPU síncrona de pdfjs, y su `destroy()` puede quedarse esperando a que pdfjs termine. Si la respuesta
  // esperara ese cierre, el plazo no serviría de nada: vencido el plazo la lectura contesta YA y el cierre queda en segundo plano.
  it('si el cierre del analizador no termina (destroy() no resuelve), la lectura igual contesta por plazo', async () => {
    vi.useFakeTimers();
    doble.getText.mockReturnValue(new Promise(() => {}));
    doble.destroy.mockImplementationOnce(() => new Promise<void>(() => {})); // pdfjs ocupado: su cierre no vuelve nunca
    const lectura = leerArchivoUniversal('colgado.pdf', Buffer.from('%PDF-1.4 relleno')).catch((e: unknown) => e);
    await vi.waitFor(() => expect(doble.getText).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(PLAZO_LECTURA_PDF_MS + 1);
    const error = await lectura; // con `await parser.destroy()` en la ruta del plazo, esto no contesta nunca
    expect(error).toBeInstanceOf(ArchivoDemasiadoGrande);
    expect((error as ArchivoDemasiadoGrande).causa).toBe('plazo');
    expect(doble.destroy).toHaveBeenCalledTimes(1);
  }, 2000);

  it('un cierre que FALLA después del plazo no deja un rechazo sin manejar, y la lectura sigue contestando por plazo', async () => {
    vi.useFakeTimers();
    const sinManejar: unknown[] = [];
    const registrar = (motivo: unknown) => { sinManejar.push(motivo); };
    process.on('unhandledRejection', registrar);
    try {
      doble.getText.mockReturnValue(new Promise(() => {}));
      doble.destroy.mockImplementationOnce(() => Promise.reject(new Error('pdfjs: el cierre falló')));
      const lectura = leerArchivoUniversal('colgado.pdf', Buffer.from('%PDF-1.4 relleno')).catch((e: unknown) => e);
      await vi.waitFor(() => expect(doble.getText).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(PLAZO_LECTURA_PDF_MS + 1);
      expect(await lectura).toBeInstanceOf(ArchivoDemasiadoGrande);
      vi.useRealTimers();
      await new Promise<void>((resolver) => setTimeout(resolver, 20)); // deja correr el ciclo de rechazos pendientes
      expect(sinManejar).toEqual([]);
    } finally { process.off('unhandledRejection', registrar); }
  });

  it('una lectura a tiempo no deja el temporizador del plazo vivo, y un fallo del analizador sigue siendo el fallo del analizador', async () => {
    vi.useFakeTimers();
    doble.getText.mockResolvedValue({ texto: TEXTO, paginasLeidas: 1, total: 1, recortado: false });
    await leerArchivoUniversal('rapido.pdf', Buffer.from('%PDF-1.4 relleno'));
    expect(vi.getTimerCount()).toBe(0);

    doble.getText.mockRejectedValue(new Error('Invalid PDF structure.'));
    await expect(leerArchivoUniversal('roto.pdf', Buffer.from('%PDF-1.4 relleno'))).rejects.toThrow('Invalid PDF structure.');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lo que detuvo al lector se dice como fue: tiempo, tamaño, o una falla nuestra que no culpa al archivo', async () => {
    const con = async (motivo: 'tiempo' | 'memoria' | 'no_disponible'): Promise<unknown> => {
      doble.getText.mockRejectedValueOnce(new LectorPdfCaido(motivo));
      return leerArchivoUniversal('x.pdf', Buffer.from('%PDF-1.4 relleno')).catch((e: unknown) => e);
    };
    expect(await con('tiempo')).toMatchObject({ name: 'ArchivoDemasiadoGrande', tipo: 'pdf', causa: 'plazo' });
    expect(await con('memoria')).toMatchObject({ name: 'ArchivoDemasiadoGrande', tipo: 'pdf', causa: 'peso' });
    expect(await con('no_disponible')).toMatchObject({ name: 'PdfRechazado', motivo: 'no_disponible' });
  });
});
