// SOLO PARA PRUEBAS. Una base en memoria con la parte de supabase-js que usa la ingesta de CFDI: los filtros se aplican de
// verdad, para que una prueba falle si se quita una guarda. Incluye lo que la 1065 impone en la base (el disparador de
// `cfdi_xml`, `cfdi_consolidado_reiniciar` y la reconsulta al SAT), que se prueba contra Postgres en supabase/tests/1065.

export type Fila = Record<string, unknown>;

export function crearBaseFalsa() {
  const tablas: Record<string, Fila[]> = {};
  const de = (t: string): Fila[] => (tablas[t] ??= []);
  let serie = 0;

  function disparadorCfdiXml(antes: Fila, cambios: Fila): Fila {
    const n: Fila = { ...antes, ...cambios };
    const conf = (f: Fila) => Number(f.confianza ?? 0);
    if (conf(n) < conf(antes)) Object.assign(n, { confianza: antes.confianza, origen: antes.origen, estado_sat: antes.estado_sat, xml: antes.xml });
    if (n.xml !== antes.xml) {
      if (conf(n) > conf(antes)) de('cfdi_xml_version').push({ cfdi_xml_id: antes.id, xml: antes.xml, origen: antes.origen });
      else Object.assign(n, { xml: antes.xml, origen: antes.origen, estado_sat: antes.estado_sat });
    }
    return n;
  }

  function consulta(tabla: string) {
    const filtros: Array<(f: Fila) => boolean> = [];
    let accion: { tipo: 'select' } | { tipo: 'update'; fila: Fila } | { tipo: 'upsert'; filas: Fila[]; llave: string[]; ignorar: boolean } = { tipo: 'select' };
    let rango: [number, number] | null = null;
    let tope = Infinity;
    const val = (f: Fila, c: string): unknown => f[c] ?? null;
    const ejecutar = (): Fila[] => {
      if (accion.tipo === 'upsert') {
        const { filas, llave, ignorar } = accion;
        return filas.flatMap((n) => {
          const previa = de(tabla).find((f) => llave.every((k) => val(f, k) === val(n, k)));
          if (!previa) { const nueva = { id: `${tabla}-${++serie}`, ...n }; de(tabla).push(nueva); return [{ ...nueva }]; }
          if (ignorar) return [];
          Object.assign(previa, tabla === 'cfdi_xml' ? disparadorCfdiXml(previa, n) : n);
          return [{ ...previa }];
        });
      }
      const elegidas = de(tabla).filter((f) => filtros.every((p) => p(f)));
      if (accion.tipo === 'update') {
        const { fila } = accion;
        for (const f of elegidas) Object.assign(f, tabla === 'cfdi_xml' ? disparadorCfdiXml(f, fila) : fila);
      }
      const salida = elegidas.map((f) => ({ ...f }));
      return rango ? salida.slice(rango[0], rango[1] + 1) : salida.slice(0, tope);
    };
    const nodo = {
      select: () => nodo,
      update: (fila: Fila) => { accion = { tipo: 'update', fila }; return nodo; },
      upsert: (f: Fila | Fila[], o: { onConflict: string; ignoreDuplicates?: boolean }) => {
        accion = { tipo: 'upsert', filas: Array.isArray(f) ? f : [f], llave: o.onConflict.split(','), ignorar: o.ignoreDuplicates === true };
        return nodo;
      },
      eq: (c: string, v: unknown) => { filtros.push((f) => val(f, c) === v); return nodo; },
      is: (c: string, v: unknown) => { filtros.push((f) => val(f, c) === v); return nodo; },
      not: (c: string, op: string, v: unknown) => {
        if (op !== 'is') throw new Error(`filtro no simulado: not.${op}`);
        filtros.push((f) => val(f, c) !== v); return nodo;
      },
      in: (c: string, v: unknown[]) => { filtros.push((f) => v.includes(val(f, c))); return nodo; },
      gte: (c: string, v: string) => { filtros.push((f) => val(f, c) !== null && String(val(f, c)) >= v); return nodo; },
      lte: (c: string, v: string) => { filtros.push((f) => val(f, c) !== null && String(val(f, c)) <= v); return nodo; },
      lt: (c: string, v: number) => { filtros.push((f) => val(f, c) !== null && Number(val(f, c)) < v); return nodo; },
      /** `a.is.null,b.eq.X`, y el cursor `fecha.gt.F,and(fecha.eq.F,id.gt.I)` de las lecturas por llave. */
      or: (e: string) => {
        const cursor = /^fecha\.gt\.([\d-]+),and\(fecha\.eq\.\1,id\.gt\.(.+)\)$/.exec(e);
        if (cursor) { filtros.push((f) => String(f.fecha) > cursor[1] || (f.fecha === cursor[1] && String(f.id) > cursor[2])); return nodo; }
        const partes = e.split(',').map((p) => {
          const m = /^(\w+)\.(is|eq)\.(.+)$/.exec(p);
          if (!m) throw new Error(`filtro no simulado: ${p}`);
          return m[2] === 'is' ? (f: Fila) => String(val(f, m[1])) === m[3] : (f: Fila) => val(f, m[1]) === m[3];
        });
        filtros.push((f) => partes.some((p) => p(f)));
        return nodo;
      },
      order: () => nodo,
      limit: (n: number) => { tope = n; return nodo; },
      range: (d: number, h: number) => { rango = [d, h]; return nodo; },
      maybeSingle: async () => ({ data: ejecutar()[0] ?? null, error: null }),
      single: async () => ({ data: ejecutar()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, mal?: (e: unknown) => unknown) =>
        Promise.resolve().then(() => { const data = ejecutar(); return { data, error: null, count: rango ? null : data.length }; }).then(ok, mal),
    };
    return nodo;
  }

  /** Un viaje liquidado se marca en la prueba con una fila en `liquidacion`. */
  const liquidado = (g: Fila) => de('liquidacion').some((l) => l.viaje_id === g.viaje_id);
  const sinVeredicto = (f: Fila) => f.estado_sat == null || f.estado_sat === 'pendiente';

  function reclamar(limite: number): Fila[] {
    const llaves = new Map<string, [unknown, unknown]>();
    const poner = (f: Fila) => llaves.set(`${f.tenant_id}|${f.cfdi_uuid}`, [f.tenant_id, f.cfdi_uuid]);
    de('gasto').filter((g) => g.cfdi_uuid && sinVeredicto(g) && !liquidado(g)).forEach(poner);
    de('cfdi_xml').filter((x) => x.origen && x.origen !== 'sat' && Number(x.confianza ?? 0) < 2 && sinVeredicto(x) && !x.descartado_en).forEach(poner);
    let quedan = limite;
    return [...llaves.values()].flatMap(([t, u]): Fila[] => {
      if (quedan <= 0) return [];
      let r = de('cfdi_reconsulta').find((x) => x.tenant_id === t && x.cfdi_uuid === u);
      if (r && (r.estado === 'agotado' || Date.parse(String(r.proximo_en)) > Date.now())) return [];
      quedan--;
      if (!r) de('cfdi_reconsulta').push(r = { tenant_id: t, cfdi_uuid: u, intentos: 0, primero_en: new Date().toISOString() });
      Object.assign(r, { intentos: Number(r.intentos) + 1, estado: 'espera', proximo_en: new Date(Date.now() + 300_000).toISOString() });
      const gs = de('gasto').filter((g) => g.tenant_id === t && g.cfdi_uuid === u);
      const abiertos = gs.filter((g) => !liquidado(g));
      const x = de('cfdi_xml').find((f) => f.tenant_id === t && f.cfdi_uuid === u);
      return [{
        ...r, gastos: gs.length, abiertos: abiertos.length, gasto_id: abiertos[0]?.id ?? null, viaje_id: abiertos[0]?.viaje_id ?? null,
        total: gs.reduce((n, g) => n + Number(g.monto), 0), rfc_emisor: gs[0]?.rfc_emisor ?? null, rfc_receptor: gs[0]?.rfc_receptor ?? null,
        emision_propia: gs.some((g) => g.cfdi_emision_propia === true), ya_verificado: gs.some((g) => g.xml_verificado === true),
        tiene_xml: x !== undefined, xml_origen: x?.origen ?? null,
      }];
    });
  }

  function aplicarVeredicto(a: Fila) {
    const con = de('gasto').filter((g) => g.tenant_id === a.p_tenant && g.cfdi_uuid === a.p_cfdi_uuid);
    const tocables = con.filter((g) => !liquidado(g) && (a.p_estado === 'cancelado' ? g.estado_sat !== 'cancelado'
      : a.p_estado === 'vigente' ? g.xml_verificado !== true || g.estado_sat !== 'vigente' : sinVeredicto(g)));
    for (const g of tocables) {
      Object.assign(g, {
        estado_sat: a.p_estado, efos: a.p_efos ?? g.efos, efos_revisar: a.p_efos_revisar ?? g.efos_revisar,
        rfc_receptor: g.rfc_receptor ?? a.p_rfc_receptor, ...(a.p_xml_verificado === true ? { xml_verificado: true } : {}),
      });
    }
    de('cfdi_xml').filter((x) => x.tenant_id === a.p_tenant && x.cfdi_uuid === a.p_cfdi_uuid && x.origen !== 'sat' && sinVeredicto(x)).forEach((x) => { x.estado_sat = a.p_estado; });
    return { gastos: tocables.length, liquidados: con.filter(liquidado).length };
  }

  const rpc = async (nombre: string, a: Fila) => {
    if (nombre === 'reclamar_cfdi_por_confirmar') return { data: reclamar(Number(a.p_limite)), error: null };
    if (nombre === 'cfdi_aplicar_veredicto') return { data: aplicarVeredicto(a), error: null };
    if (nombre !== 'cfdi_consolidado_reiniciar') throw new Error(`rpc no simulada: ${nombre}`);
    const lineas = de('cfdi_consolidado_linea').filter((l) => l.cfdi_xml_id === a.p_cfdi_xml);
    const uuid = de('cfdi_xml').find((x) => x.id === a.p_cfdi_xml)?.cfdi_uuid;
    const sellados = de('gasto').filter((g) => g.cfdi_uuid === uuid && lineas.some((l) => l.indice === g.cfdi_orden));
    for (const g of sellados) Object.assign(g, { cfdi_uuid: null, cfdi_orden: 1, xml_verificado: null, estado_sat: null });
    tablas.cfdi_consolidado_linea = de('cfdi_consolidado_linea').filter((l) => l.cfdi_xml_id !== a.p_cfdi_xml);
    return { data: { lineas: lineas.length, gastos_sueltos: sellados.length, gastos_trabados: 0 }, error: null };
  };

  return { tablas, de, cliente: { from: consulta, rpc }, vaciar: () => { for (const k of Object.keys(tablas)) delete tablas[k]; serie = 0; } };
}
