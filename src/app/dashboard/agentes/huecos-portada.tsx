// Los huecos de la pantalla «Agentes» mientras llega cada lectura: la misma caja que el contenido, para que nada brinque.

export const Barra = ({ a }: { a: 'xs' | 's' | 'm' | 'l' | 'full' }) => <i className="sk-esq" data-a={a} />;

export const HuecoCifra = ({ oscura }: { oscura?: boolean }) => (
  <div className={oscura ? 'kpi dark' : 'kpi'}>
    <span className="kpi-c"><span className="kpi-l"><Barra a="m" /></span><span className="vz-placa vz-placa-s" /></span>
    <b className="kpi-v"><Barra a="s" /></b><span className="kpi-s"><Barra a="l" /></span>
  </div>
);

export const HuecoAgente = () => (
  <div className="card agente ag" aria-hidden="true">
    <div className="ag-esc"><div className="ag-t"><Barra a="s" /><Barra a="m" /><Barra a="full" /></div><span className="ag-r ag-r-h" /></div>
    <div className="met">{[0, 1, 2].map((k) => <div key={k}><b><Barra a="xs" /></b><span><Barra a="s" /></span></div>)}</div>
    <div className="agp-pie"><div><Barra a="m" /></div><span className="btn"><Barra a="xs" /></span></div>
  </div>
);

export const HuecoActividad = () => (
  <div className="card mt ag-act" aria-hidden="true"><div><Barra a="m" /><Barra a="l" /></div><span className="ag-act-h" /></div>
);
