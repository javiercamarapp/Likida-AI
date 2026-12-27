import type { ReactNode } from 'react';

// Lo que ocupa cada bloque de Liquidaciones mientras llega su consulta: las mismas clases que lo real, para que al llegar no se mueva la lista.
const Barra = ({ a }: { a: 'xs' | 's' | 'm' | 'l' }) => <i className="sk-esq" data-a={a} />;

export function EsqCifrasLiq() {
  return (
    <div className="kpis" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="kpi"><span className="kpi-c"><span className="kpi-l"><Barra a="m" /></span><i className="vz-placa vz-placa-s" /></span><b className="kpi-v"><Barra a="s" /></b><span className="kpi-s"><Barra a="l" /></span></div>
      ))}
    </div>
  );
}

export const EsqCuadreDia = () => <section className="card liqp-cuadre mt" aria-hidden="true"><h3><Barra a="m" /></h3><Barra a="s" /><Barra a="s" /><Barra a="s" /></section>;

function EsqTarjeta({ children }: { children: ReactNode }) {
  return <section className="card mt" aria-hidden="true"><div className="card-h"><h3><Barra a="m" /></h3></div><div className="card-b">{children}</div></section>;
}
/** «Todas las bitácoras por estado»: la barra, los seis grupos y el total. */
export const EsqReparto = () => <EsqTarjeta><i className="sk-esq-bloque" style={{ height: 264 }} /></EsqTarjeta>;
/** «Neto enviado»: el selector de periodo y sus barras. */
export const EsqNeto = () => <EsqTarjeta><i className="sk-esq-bloque" data-alto="l" /></EsqTarjeta>;
