import { randomUUID } from 'node:crypto';
import { createLlmBudget } from '@/lib/llm/budget';
import type { PuertosPdf, LecturaVision } from './pdf_factura';

// ═══════════════════════════════════════════════════════════════════════════
// LOS PUERTOS REALES DEL PDF: el lector seguro (`lib/archivos/pdf_seguro.ts`: texto e imagen, medido antes de abrir) y el lector de
// visión del producto (`extraerComprobante`, con su presupuesto de IA cobrado a la
// flota). Todo con import dinámico: ni el texto ni el rendido ni la visión se cargan
// hasta que un PDF llega al buzón. Las pruebas de la orquestación usan dobles; la
// lectura de texto sobre un PDF real se prueba en pdf_adaptador.test.ts.
// ═══════════════════════════════════════════════════════════════════════════

const MAX_PAGINAS_TEXTO = 5;
const MAX_PAGINAS_IMAGEN = 2;

export function crearPuertosPdf(tenantId: string): PuertosPdf {
  return {
    async leerTexto(bytes) {
      const { abrirPdfSeguro, PdfRechazado } = await import('@/lib/archivos/pdf_seguro');
      let pdf: Awaited<ReturnType<typeof abrirPdfSeguro>> | null = null;
      try {
        pdf = await abrirPdfSeguro(bytes);
        return { ok: true, texto: (await pdf.texto({ first: MAX_PAGINAS_TEXTO })).texto };
      } catch (e) {
        // Lo que no se pudo medir o es demasiado grande no es un ataque probado: lo mira una persona. Lo que se infla de más, sí se rechaza.
        if (e instanceof PdfRechazado) {
          if (e.motivo === 'inflado' || e.motivo === 'lienzo') return { ok: false, motivo: 'inseguro' };
          // Sin lector no se sabe nada del archivo: tampoco se rechaza.
          return { ok: false, motivo: e.motivo === 'sin_medir' || e.motivo === 'no_disponible' ? 'sin_medir' : 'pesado' };
        }
        const nombre = e instanceof Error ? `${e.name} ${e.message}` : '';
        return { ok: false, motivo: /password/i.test(nombre) ? 'protegido' : 'corrupto' };
      } finally {
        await pdf?.cerrar().catch(() => {});
      }
    },

    async imagenes(bytes) {
      const { abrirPdfSeguro } = await import('@/lib/archivos/pdf_seguro');
      let pdf: Awaited<ReturnType<typeof abrirPdfSeguro>> | null = null;
      try {
        pdf = await abrirPdfSeguro(bytes);
        return await pdf.imagenes({ paginas: MAX_PAGINAS_IMAGEN, ancho: 1400 });
      } catch {
        return [];
      } finally {
        await pdf?.cerrar().catch(() => {});
      }
    },

    async vision(imagenes, signal): Promise<LecturaVision> {
      const { extraerComprobante } = await import('../intake/ocr');
      // A37-S30-01: el buzón recibe correo NO autenticado (cualquiera con el token manda PDFs distintos); su
      // visión es trabajo de FONDO y gasta de 'ocr_lote', que no puede tocar la reserva del camino interactivo
      // (el chofer que manda la foto de su ticket por WhatsApp). Al agotarse, la visión lanza y el correo se reintenta.
      const r = await extraerComprobante(imagenes, signal, createLlmBudget(tenantId, randomUUID(), 'ocr_lote'));
      const g = r.gasto;
      return {
        legible: r.legible,
        uuid: g.cfdiUuid ?? null,
        monto: g.monto,
        subTotal: typeof g.subTotal === 'number' ? g.subTotal : null,
        rfcEmisor: g.rfcEmisor ?? null,
        rfcReceptor: g.rfcReceptor ?? null,
        fecha: g.fecha ?? null,
        confianza: typeof g.ocrConfianza === 'number' ? g.ocrConfianza : null,
      };
    },
  };
}
