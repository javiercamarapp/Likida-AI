'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { CargaPagina } from '@/app/ui-proto/cargas';
import { textoUi } from '@/app/ui-proto/logica/texto-ui';

// Mientras carga un agente (CT-CAL-06: sin esto cada navegación dejaba la pantalla anterior congelada). Tres pantallas llevan su propia
// forma porque la común reservaba otra altura y todo brincaba al llegar los datos; las demás usan `CargaPagina`.

const Barra = ({ a }: { a: 'xs' | 's' | 'm' | 'l' | 'full' }) => <i className="sk-esq" data-a={a} />;
const veces = (n: number, f: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => f(i));

const HuecoCifra = ({ oscura }: { oscura?: boolean }) => (
  <div className={oscura ? 'kpi dark' : 'kpi'}>
    <span className="kpi-c"><span className="kpi-l"><Barra a="m" /></span><span className="vz-placa vz-placa-s" /></span>
    <b className="kpi-v"><Barra a="s" /></b><span className="kpi-s"><Barra a="l" /></span>
  </div>
);
const Encabezado = ({ acciones }: { acciones: number }) => (
  <div className="ph">
    <div><div className="sk-carga-h"><Barra a="m" /></div><div className="ph-s"><Barra a="l" /></div></div>
    <div className="ph-a">{veces(acciones, (i) => <span key={i} className="btn btn-sm"><Barra a="s" /></span>)}</div>
  </div>
);
const Tarjeta = ({ alto }: { alto: 'm' | 'l' | 'xl' }) => (
  <div className="card"><div className="card-h"><h3><Barra a="m" /></h3></div><div className="card-b"><i className="sk-esq-bloque" data-alto={alto} /></div></div>
);

const FORMAS: Readonly<Record<string, () => ReactNode>> = {
  '/dashboard/agentes': () => (
    <>
      <Encabezado acciones={1} />
      <div className="kpis k3">{veces(3, (i) => <HuecoCifra key={i} />)}</div>
      <div className="mt">
        <div className="grid g3">
          {veces(6, (i) => (
            <div key={i} className="card agente">
              <div className="top"><span className="ico ico-r" /><div className="sp"><Barra a="m" /></div></div>
              <p><Barra a="full" /><br /><Barra a="l" /></p>
              <div className="met">{veces(3, (k) => <div key={k}><b><Barra a="xs" /></b><span><Barra a="s" /></span></div>)}</div>
              <span className="btn"><Barra a="s" /></span>
            </div>
          ))}
        </div>
      </div>
    </>
  ),
  '/dashboard/agentes/vigia/avisos': () => (
    <>
      <Encabezado acciones={2} />
      <div className="tabs">{veces(4, (i) => <span key={i} className="tab"><Barra a="xs" /></span>)}</div>
      <div className="stack">
        <div className="kpis"><HuecoCifra oscura /><HuecoCifra /></div>
        <div className="toolbar"><span className="inp" /></div>
        <Tarjeta alto="xl" />
      </div>
    </>
  ),
  '/dashboard/agentes/carta-porte/catalogo': () => (
    <>
      <Encabezado acciones={2} />
      <div className="stack">
        <div className="kpis"><HuecoCifra oscura /><HuecoCifra /></div>
        <p><Barra a="full" /></p>
        <div className="toolbar">{veces(4, (i) => <span key={i} className="btn btn-sm"><Barra a="s" /></span>)}</div>
        {veces(3, (i) => <Tarjeta key={i} alto="l" />)}
      </div>
    </>
  ),
};

export default function CargaAgentes() {
  const forma = FORMAS[(usePathname() ?? '').replace(/\/$/, '')];
  if (!forma) return <CargaPagina />;
  return (
    <div role="status" aria-busy="true" aria-label={textoUi()('comun.cargando')} data-carga="pagina">
      <div className="sk-carga" aria-hidden="true">{forma()}</div>
    </div>
  );
}
