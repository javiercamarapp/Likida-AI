'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { textoUi } from './logica/texto-ui';
import { formaDeRuta, type Carga } from './logica/forma-carga';

// ═══════════════════════════════════════════════════════════════════════════
// LA PANTALLA MIENTRAS CARGA (todos los `loading.tsx` de /dashboard y /admin).
//
// Se arma con las MISMAS clases que la pantalla real (`.ph .tabs .kpis .toolbar .card .tbl`) y una barra gris donde irá cada texto: el alto
// lo dan los renglones de verdad, así que al llegar los datos nada se mueve. Qué partes lleva cada ruta lo dice `logica/forma-carga.ts`.
// ═══════════════════════════════════════════════════════════════════════════

type Ancho = 'xs' | 's' | 'm' | 'l' | 'full';
const Barra = ({ a = 'm' }: { a?: Ancho }) => <i className="sk-esq" data-a={a} />;
const veces = (n: number, f: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => f(i));

function TablaGris({ filas }: { filas: number }) {
  return (
    <div className="tbl-w">
      <table className="tbl" aria-label="Cargando" aria-hidden="true">
        <thead><tr>{veces(5, (c) => <th scope="col" key={c}><Barra a="s" /></th>)}</tr></thead>
        <tbody>{veces(filas, (f) => <tr key={f}>{veces(5, (c) => <td key={c}><Barra a={c === 0 ? 'l' : c === 4 ? 's' : 'm'} /></td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
function TarjetaGris({ children }: { children: ReactNode }) {
  return <div className="card"><div className="card-h"><h3><Barra a="m" /></h3></div><div className="card-b">{children}</div></div>;
}
const Bloque = ({ alto }: { alto: 'm' | 'l' | 'xl' }) => <i className="sk-esq-bloque" data-alto={alto} />;
const Renglones = ({ n }: { n: number }) => <div className="sk-esq-renglones">{veces(n, (i) => <Barra key={i} a={i % 3 === 2 ? 'm' : 'full'} />)}</div>;

function Cuerpo({ cuerpo }: { cuerpo: Carga['cuerpo'] }) {
  switch (cuerpo) {
    case 'columnas': return <div className="grid g21"><TarjetaGris><Bloque alto="xl" /></TarjetaGris><TarjetaGris><Renglones n={8} /></TarjetaGris></div>;
    case 'tarjetas': return <div className="grid g3">{veces(6, (i) => <TarjetaGris key={i}><Bloque alto="m" /></TarjetaGris>)}</div>;
    case 'formulario': return <>{veces(2, (i) => <TarjetaGris key={i}><Bloque alto="l" /></TarjetaGris>)}</>;
    case 'conversacion': return <div className="card"><div className="card-b"><Bloque alto="xl" /></div></div>;
    default: return <TarjetaGris><TablaGris filas={8} /></TarjetaGris>;
  }
}

/** El esqueleto de la pantalla a la que se va. `sinEncabezado`: la pantalla cuelga de un marco que ya pinta el título y las pestañas. */
export function CargaPagina({ sinEncabezado = false, ruta }: { sinEncabezado?: boolean; /** Solo para pruebas: por omisión, la ruta activa. */ ruta?: string }) {
  const activa = usePathname() ?? '';
  const f = formaDeRuta(ruta ?? activa);
  return (
    <div role="status" aria-busy="true" aria-label={textoUi()('comun.cargando')} data-carga="pagina" data-cuerpo={f.cuerpo} data-sin-encabezado={sinEncabezado || undefined}>
      <div className="sk-carga" aria-hidden="true">
        {sinEncabezado ? null : <div className="ph"><div><div className="sk-carga-h"><Barra a="m" /></div><div className="ph-s"><Barra a="l" /></div></div></div>}
        {f.pestanas && !sinEncabezado ? <div className="tabs">{veces(f.pestanas, (i) => <span key={i} className="tab"><Barra a="xs" /></span>)}</div> : null}
        <div className="stack">
          {f.cifras ? (
            <div className={f.cifras === 3 ? 'kpis k3' : 'kpis'}>
              {veces(f.cifras, (i) => <div key={i} className="kpi"><span className="kpi-l"><Barra a="m" /></span><b className="kpi-v"><Barra a="s" /></b><span className="kpi-s"><Barra a="l" /></span></div>)}
            </div>
          ) : null}
          {f.filtros ? <div className="toolbar"><span className="inp" /><span className="inp" /></div> : null}
          <Cuerpo cuerpo={f.cuerpo} />
        </div>
      </div>
    </div>
  );
}
