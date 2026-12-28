import type { ReactNode } from 'react';
import { EsqTabla } from '../../bloque';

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
/** El recibo del desglose elegido: nombre, renglones y entrega. */
export const EsqRecibo = () => <section className="card liqp-recibo" aria-hidden="true"><div className="liqp-recibo-c"><Barra a="m" /><i className="sk-esq-bloque" style={{ height: 420, marginTop: 14 }} /></div></section>;
/** La lista y su recibo: las veinte filas de una página, para que las gráficas de abajo no salten al llegar. */
export const EsqMaestro = ({ elegido }: { elegido: boolean }) => (
  <div className="liqp-des mt" data-elegido={elegido ? '' : undefined}>
    <div className="toolbar"><i className="sk-esq-bloque" style={{ height: 38, flex: 1 }} /></div>
    <div className="liqp-maestro" data-elegido={elegido ? '' : undefined}>
      <div className="liqp-lista-des"><EsqTabla filas={20} /></div>
      <div className="liqp-recibo-w"><EsqRecibo /></div>
    </div>
  </div>
);
/** «Neto enviado»: el selector de periodo y sus barras. */
export const EsqNeto = () => <EsqTarjeta><i className="sk-esq-bloque" data-alto="l" /></EsqTarjeta>;
