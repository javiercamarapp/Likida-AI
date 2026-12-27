// ═══════════════════════════════════════════════════════════════════════════
// Consulta de estatus de CFDI ante el SAT — ConsultaCFDIService (SOAP público).
//
// REGLA DE ORO (demo-safe): esta llamada JAMÁS tumba la liquidación. Timeout
// corto; ante CUALQUIER error/timeout/SAT caído → estado 'pendiente' y el flujo
// continúa. Los pasos que NO dependen de red (QR, RFC receptor, dedup por UUID)
// funcionan aunque el SAT esté caído el día del demo.
//
// Verificar: formato exacto de `tt` en la expresión impresa (Anexo 20) y que el
// endpoint/WSDL siga vigente (el SAT cambia rutas sin aviso).
// ═══════════════════════════════════════════════════════════════════════════

import { logger } from '@/lib/logger';
import { esRfcValido, esUuidValido } from './cfdi';

const ENDPOINT = 'https://consultaqr.facturaelectronica.sat.gob.mx/ConsultaCFDIService.svc';
const SOAP_ACTION = 'http://tempuri.org/IConsultaCFDIService/Consulta';

export type EstadoSat = 'vigente' | 'cancelado' | 'no_encontrado' | 'pendiente';

export interface ResultadoSat {
  estado: EstadoSat;
  /** true = emisor en lista negra EFOS (art. 69-B) → fraude. null = no evaluable. */
  efos: boolean | null;
  /** SAT devolvió un código de ValidacionEFOS presente pero NO concluyente
   *  (≠ 200/201 y ≠ conocido) → escalar a bandeja, sin declarar fraude. 1.9. */
  efosDesconocido?: boolean;
  /** Los datos no tienen forma de CFDI (UUID, RFC o total): no se le preguntó nada al SAT. El estado es 'pendiente',
   *  pero reintentar no lo resuelve — no es lo mismo que «el SAT no contestó». */
  noVerificable?: boolean;
}

export interface QrCfdi {
  re?: string;   // RFC emisor
  rr?: string;   // RFC receptor
  tt?: number;   // total
  id?: string;   // UUID
}

export async function consultarCFDI(q: QrCfdi, timeoutMs = 4000): Promise<ResultadoSat> {
  if (!q.id) return { estado: 'pendiente', efos: null }; // sin UUID no hay qué consultar
  // Los datos salen de un archivo que mandó alguien: solo pasan con la forma exacta de un UUID y de un RFC. Un RFC
  // ausente se consulta en blanco, como siempre (el OCR no siempre lo lee); uno con otra forma no se manda.
  const re = q.re?.trim().toUpperCase() ?? '';
  const rr = q.rr?.trim().toUpperCase() ?? '';
  if (!esUuidValido(q.id) || (re !== '' && !esRfcValido(re)) || (rr !== '' && !esRfcValido(rr))
      || (q.tt != null && (!Number.isFinite(q.tt) || q.tt < 0 || q.tt >= 1e15))) {
    logger.warn('sat.datos_no_verificables', {});
    return { estado: 'pendiente', efos: null, noVerificable: true };
  }
  // Con esas formas el único carácter especial posible es el `&` de un RFC: el Anexo 20 lo escribe `&amp;` dentro de la
  // expresión impresa, para que no se confunda con el separador. La expresión completa va escapada para XML.
  const rfcImpreso = (r: string): string => r.replace(/&/g, '&amp;');
  const expr = `?re=${rfcImpreso(re)}&rr=${rfcImpreso(rr)}&tt=${q.tt != null ? q.tt.toFixed(6) : ''}&id=${q.id}`;
  const soap =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tem="http://tempuri.org/">` +
    `<s:Body><tem:Consulta><tem:expresionImpresa>${expr.replace(/&/g, '&amp;')}</tem:expresionImpresa></tem:Consulta></s:Body></s:Envelope>`;
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: SOAP_ACTION },
      body: soap,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { estado: 'pendiente', efos: null };
    const xml = await res.text();
    const estadoRaw = (/Estado>([^<]*)</i.exec(xml)?.[1] ?? '').toLowerCase();
    const efosRaw = /ValidacionEFOS>([^<]*)</i.exec(xml)?.[1] ?? '';
    const estado: EstadoSat = estadoRaw.includes('vigente')
      ? 'vigente'
      : estadoRaw.includes('cancelado')
      ? 'cancelado'
      : estadoRaw.includes('no encontrado')
      ? 'no_encontrado'
      : 'pendiente';
    // ValidacionEFOS del SAT. 200/201 = emisor LIMPIO (fuera de lista 69-B).
    // ME-2: NO marcamos fraude por descarte. Un valor inesperado (o cambio de
    // formato del SAT) → null (no evaluable), nunca true sobre un CFDI
    // legítimo. Un falso positivo de "fraude" es peor que un falso negativo.
    //
    // AUDITORÍA 9, ALTO (fiscal): aquí vivía `EFOS_EN_LISTA = new Set(['100'])`
    // mapeado directo a `efos: true` — el veredicto MÁS DURO que emite el
    // motor (NO_DEDUCIBLE_ISR, "lista negra del SAT" en tinta roja). El propio
    // comentario que reemplaza este admitía "presunto/definitivo (documentado)"
    // en la misma línea que trataba los dos como un solo estado. `cff-69-B.yaml`
    // (verificado_fuente_primaria) dice lo contrario: el efecto de "no producen
    // ni produjeron efecto fiscal alguno" es SOLO del listado DEFINITIVO (4º
    // párrafo); el PRESUNTO (1er párrafo) solo "se PRESUMIRÁ la inexistencia",
    // con derecho a desvirtuar. `ConsultaCFDIService` no distingue las dos
    // etapas en el código que devuelve, así que declarar fraude confirmado
    // sobre un presunto es exactamente el falso positivo que el párrafo de
    // arriba dice que es peor que un falso negativo. Nunca se afirma `efos:
    // true` desde este código — cualquier valor que no sea limpio cae en
    // `efosDesconocido` (bandeja, `cfdi_efos_indeterminado`), no en fraude.
    const efosCode = efosRaw.trim();
    const EFOS_LIMPIO = new Set(['200', '201']);
    const efos = !efosCode ? null : EFOS_LIMPIO.has(efosCode) ? false : null;
    // Código presente pero no limpio → no concluyente → a bandeja (1.9), sin fraude.
    const efosDesconocido = !!efosCode && !EFOS_LIMPIO.has(efosCode);
    if (efosDesconocido) logger.warn('sat.efos_desconocido', { code: efosCode });
    return { estado, efos, efosDesconocido };
  } catch (e) {
    logger.warn('sat.consulta', { err: e instanceof Error ? e.message : String(e) });
    return { estado: 'pendiente', efos: null }; // SAT caído/timeout → continuar
  }
}
