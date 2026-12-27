'use client';

import { useState, useRef, useEffect } from 'react';
import { mxn as mxnFmt } from '@/lib/formato';
import { useIdioma, useT } from '@/lib/i18n/proveedor';
import { publico } from '@/lib/i18n/es/publico';
import { MarcoPublico } from '../ui-v2/componentes/marco-publico';
import { Boton } from '../ui-v2/componentes/boton';
import { Chip } from '../ui-v2/componentes/chip';
import { comportamientoScroll, useMovimientoReducido } from '@/app/dashboard/chat/movimiento';
import '../legal/publico-r2.css';
import { EscenarioPublico } from '../escenario-publico';
import './demo.css';

interface Comprobante { concepto: 'diesel' | 'caseta' | 'factura'; monto: number; folio?: string; cfdiUuid?: string; rfcReceptor?: string; clave: 'diesel1' | 'diesel2' | 'caseta' | 'factura' }
interface Bubble { from: 'op' | 'likida'; text: string }

// INVENTADO: escenario de demo Silao→Laredo. Anticipo = total comprobado,
// así la ÚNICA diferencia es el diésel $200 sobre política (luce el diferenciador).
const ANTICIPO = 10600;
const PRESETS: Comprobante[] = [
  { concepto: 'diesel', monto: 4200, folio: 'DS-8801', clave: 'diesel1' },
  { concepto: 'diesel', monto: 3800, folio: 'DS-8802', clave: 'diesel2' },
  { concepto: 'caseta', monto: 1400, folio: 'CA-4471', clave: 'caseta' },
  // El receptor viene EN el preset (ensayo 14-ago-2026): en el camino real
  // sale del QR/XML de la foto; sin él, el motor —con razón— mandaba la
  // factura a revisión por receptor ilegible y el guion perdía su «única
  // diferencia». Es el RFC de la flota demo, el mismo del seed.
  { concepto: 'factura', monto: 1200, folio: 'FA-9007', cfdiUuid: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', rfcReceptor: 'GMX0902279I1', clave: 'factura' },
];


export default function Demo() {
  const { t } = useT('publico', publico);
  const idioma = useIdioma();
  const mxn = (n: number) => mxnFmt(n, idioma);
  const [bubbles, setBubbles] = useState<Bubble[]>([
    { from: 'likida', text: t('dem.saludo', { anticipo: mxn(ANTICIPO) }) },
  ]);
  const [added, setAdded] = useState<Comprobante[]>([]);
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const reducido = useMovimientoReducido();

  // Auto-scroll al último mensaje cuando entra una burbuja nueva. ME-16.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: comportamientoScroll(reducido) });
  }, [bubbles, reducido]);

  const add = (c: Comprobante) => {
    setAdded((a) => [...a, c]);
    setBubbles((b) => [
      ...b,
      { from: 'op', text: t(`dem.p.${c.clave}`) },
      { from: 'likida', text: t(c.cfdiUuid ? 'dem.recibi.cfdi' : 'dem.recibi', { concepto: t(`dem.concepto.${c.concepto}`), monto: mxn(c.monto) }) },
    ]);
  };

  const cerrar = async () => {
    setLoading(true);
    setBubbles((b) => [...b, { from: 'op', text: t('dem.cerrar.dicho') }]);
    try {
      const res = await fetch('/api/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comprobantes: added, anticipo: ANTICIPO }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const r = await res.json();
      const lines: string[] = [
        t('dem.cuadre.encabezado'),
        t('dem.cuadre.comprobado', { monto: mxn(r.totalComprobado) }),
        t('dem.cuadre.anticipo', { monto: mxn(r.totalAnticipo) }),
        r.diferencia > 0 ? t('dem.cuadre.sobro', { monto: mxn(r.diferencia) }) : r.diferencia < 0 ? t('dem.cuadre.bolsa', { monto: mxn(-r.diferencia) }) : t('dem.cuadre.exacto'),
      ];
      const obs = r.diferencias.filter((d: { tipo: string }) => d.tipo !== 'anticipo');
      setBubbles((b) => [...b, { from: 'likida', text: lines.join('\n') }]);
      if (obs.length) {
        setBubbles((b) => [...b, { from: 'likida', text: t('dem.ojo') + '\n' + obs.map((d: { nota: string }) => `• ${d.nota}`).join('\n') }]);
      }
      setBubbles((b) => [...b, { from: 'likida', text: t('dem.pdf') }]);
    } catch {
      // ME-16: si el cuadre falla (red/servidor), avisar en vez de colgar el demo.
      setBubbles((b) => [...b, { from: 'likida', text: t('dem.falla') }]);
    } finally {
      setLoading(false);
    }
  };

  const comprobado = added.reduce((n, c) => n + c.monto, 0);
  return (
    <MarcoPublico rotulo={t('dem.rotulo')} titulo={t('dem.titulo')} apoyo={t('dem.apoyo')} ancho="ancho">
      <div className="dem">
        {/* F16: todo lo que se ve aquí es de demostración (viaje, montos, folios y RFC ficticios): se rotula SIEMPRE. */}
        <EscenarioPublico titulo={t('dem.viaje')} estado={<Chip tono="warn"><span data-testid="etiqueta-ejemplo">{t('dem.ejemplo')}</span></Chip>}>
          <dl className="esc-pub__datos">
            <div><dt>{t('dem.anticipo')}</dt><dd>{mxn(ANTICIPO)}</dd></div>
            <div><dt>{t('dem.comprobado')}</dt><dd>{mxn(comprobado)}</dd></div>
          </dl>
        </EscenarioPublico>

        {/* Teléfono */}
        <div className="rv-demo" role="region" aria-label={t('dem.region')}>
          <div className="rv-demo__cab">
            <div className="rv-demo__avatar" aria-hidden="true">L</div>
            <div>
              <div className="rv-demo__nombre">Likida</div>
              <div className="rv-pub__nota">{t('dem.en_linea')}</div>
            </div>
          </div>
          <div ref={scrollRef} className="rv-demo__hilo" aria-live="polite">
            {bubbles.map((b, i) => (
              <div key={i} className="rv-demo__fila" data-de={b.from}>
                <div className="rv-demo__burbuja" data-de={b.from}>{b.text}</div>
              </div>
            ))}
          </div>
        </div>

        <section className="dem__controles" aria-label={t('dem.manda')}>
          <h2 className="dem__manda">{t('dem.manda')}</h2>
          <div className="dem__presets">
            {PRESETS.map((p, i) => (
              <Boton key={i} tamano="sm" onClick={() => add(p)}>{t(`dem.p.${p.clave}`)}</Boton>
            ))}
          </div>
          <div className="dem__cerrar">
            <Boton variante="primary" onClick={cerrar} disabled={loading || !added.length} loading={loading}>
              {loading ? t('dem.cuadrando') : t('dem.cerrar')}
            </Boton>
          </div>
        </section>
      </div>
    </MarcoPublico>
  );
}
