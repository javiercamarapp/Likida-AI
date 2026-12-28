import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PestanaConciliacion } from './conciliacion';
import { tiposDeDiferencia, type FilaCobro } from './cobros-modelo';
import { TR_ES } from '../i18n-agentes';
import type { FilaCandidato } from '@/lib/likida/peajes/candidatos_tabla';
import { SUPERFICIE_PEAJES_COMPLETA, SUPERFICIE_PEAJES_RESTRINGIDA } from '@/lib/likida/peajes/superficie_perfil';
import type { ResumenDesglose } from '@/lib/likida/intake/desglose_peaje';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

// T-A2-22: la pestaña Conciliación enlaza las descargas del archivo abierto (sin este enlace las rutas de export no las alcanza nadie),
// arrastra el tenant del superadmin y no ofrece las bitácoras del estímulo a una flota con perfil.

const accion = async () => null;
const base: ResumenDesglose = {
  desgloseId: 'd1', proveedor: 'PASE', archivoNombre: 'corte.csv', periodoDesde: '2026-08-01', periodoHasta: '2026-08-10',
  creadoEn: '2026-08-11T00:00:00Z', total: 10, cuadra: 6, noCuadra: 1, sinContraparte: 3, pctCuadra: 60,
};
const pintar = (o: { sufijo?: string; sel?: Partial<ResumenDesglose>; perfil?: boolean; anular?: boolean; pagina?: Parameters<typeof PestanaConciliacion>[0]['pagina']; porDia?: Parameters<typeof PestanaConciliacion>[0]['porDia']; contraste?: Parameters<typeof PestanaConciliacion>[0]['contraste'] } = {}) => {
  const sel = { ...base, ...o.sel };
  return renderToStaticMarkup(
    <PestanaConciliacion sufijo={o.sufijo ?? ''} archivos={[sel]} sel={sel} filtro="sin_conciliar" busqueda=""
      pagina={o.pagina === undefined ? { filas: [], total: 0, pagina: 1, paginas: 1 } : o.pagina} reclamados={null} porDia={o.porDia === undefined ? [] : o.porDia} porTipo={null} topCasetas={null} contraste={o.contraste} periodoOficial={null}
      superficie={o.perfil ? SUPERFICIE_PEAJES_RESTRINGIDA : SUPERFICIE_PEAJES_COMPLETA} puedeAnular={o.anular ?? false}
      conciliar={accion} anular={accion} declararPeriodo={accion} />,
  );
};

describe('descargas del archivo abierto', () => {
  it('casetas ligadas a viaje, revisión y reclamación', () => {
    const html = pintar();
    for (const r of ['peajes-vinculos', 'peajes-revision', 'peajes-candidatos']) expect(html).toContain(`/api/export/${r}?desglose=d1`);
  });
  it('arrastra el tenant del superadmin en cada descarga', () => {
    const html = pintar({ sufijo: '?tenant=t-9' });
    for (const r of ['peajes-vinculos', 'peajes-revision', 'bitacora-conciliada']) expect(html).toContain(`/api/export/${r}?desglose=d1&amp;tenant=t-9`);
  });
  it('la bitácora conciliada se puede bajar aunque NINGUNA línea cuadre; la 9.1.8 dice cuándo se habilita', () => {
    const html = pintar({ sel: { cuadra: 0, sinContraparte: 10, noCuadra: 0, pctCuadra: 0 } });
    expect(html).toContain('/api/export/bitacora-conciliada?desglose=d1');
    expect(html).not.toContain('/api/export/bitacora-peaje?');
    expect(html).toContain('La bitácora RMF 9.1.8 se habilita cuando al menos una línea cuadre');
  });
  it('con perfil: sin las bitácoras del estímulo', () => {
    const html = pintar({ perfil: true });
    expect(html).not.toContain('bitacora-peaje');
    expect(html).not.toContain('bitacora-conciliada');
    expect(html).not.toContain('9.1.8');
    expect(html).toContain('/api/export/peajes-vinculos?desglose=d1');
  });
});

describe('honestidad de la pestaña', () => {
  it('B2: el contraste con bitácoras cuenta, aclara que no es un viaje y no aparece si no aplica', () => {
    const html = pintar({ contraste: { una: 5, varias: 2, ninguna: 3, sinUnidad: 0 } });
    for (const x of ['Cubierto por bitácora', 'Varias bitácoras', 'Ninguna bitácora', 'No indica a qué viaje pertenece ni cambia lo conciliado']) expect(html).toContain(x);
    expect(html).not.toContain('Sin unidad o fecha');
    expect(pintar()).not.toContain('Contraste con bitácoras');
    expect(pintar({ contraste: null })).toContain('No se pudo comparar con las bitácoras');
  });
  it('sin lectura de los cobros o de la revisión lo dice; no pinta una lista vacía ni «sin diferencias»', () => {
    const html = pintar({ pagina: null });
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('Sin diferencias');
  });
  it('anular solo aparece para quien administra', () => {
    expect(pintar()).not.toMatch(/>Anular/);
    expect(pintar({ anular: true })).toMatch(/Anular/);
  });
});

describe('el cobro elegido y el reparto', () => {
  const cobro = (id: string, caseta: string, o: Partial<FilaCobro> = {}): FilaCobro => ({
    id, fecha: '19-dic', hora: '14:20', caseta, unidad: 'T-101', cobrado: '$537.00', esperado: '$451.00', notaEsperado: 'clase 5, tarifa confirmada', diferencia: '$86.00',
    tono: 'alerta', estado: 'No cuadra', nota: null, tag: 'TAG-1', clase: '5', viaje: 'F-1001', contraGasto: null, candidatos: [], ...o,
  });
  it('al lado de la tabla va el primero de la lista: caseta, unidad, hora y con qué se comparó; lo que no se midió dice «sin dato»', () => {
    const html = pintar({ pagina: { filas: [cobro('a', 'Caseta Uno'), cobro('b', 'Caseta Dos')], total: 2, pagina: 1, paginas: 1 } });
    const lado = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
    for (const x of ['Caseta Uno', 'T-101', '19-dic · 14:20', 'Con qué se comparó', 'F-1001', '$451.00', 'Diferencia $86.00', 'sin dato']) expect(lado).toContain(x);
    expect(lado).not.toContain('Caseta Dos');
    expect(lado).not.toContain('Bitácora');
  });
  it('con cero conciliados no se dibuja la barra: se dicen las dos cuentas', () => {
    const html = pintar({ sel: { cuadra: 0, noCuadra: 2, sinContraparte: 8, pctCuadra: 0 } });
    expect(html).not.toContain('vz-franja');
    expect(html).toContain('Ningún cobro de este archivo concilia todavía');
    expect(pintar()).toContain('vz-franja');
  });
});

describe('las gráficas de la pestaña', () => {
  it('monto por día: barras con dos días o más; con uno solo no se dibuja, y sin lectura completa lo dice', () => {
    const dos = pintar({ porDia: [{ fecha: '2026-08-05', monto: 100 }, { fecha: '2026-08-06', monto: 250.5 }] });
    expect(dos).toContain('Monto cobrado por día (según tus filtros)');
    expect(dos).toContain('06: $250.50');
    expect(pintar({ porDia: [{ fecha: '2026-08-05', monto: 100 }] })).not.toContain('Monto cobrado por día');
    expect(pintar({ porDia: null })).toContain('No se pudo sumar lo cobrado por día.');
  });
  it('por tipo de diferencia cuenta renglones pendientes por categoría y aparte lo que no concilia, sin inventar ceros', () => {
    const c = (indices: number[], etiquetaCategoria: string, estado = 'pendiente') => ({ indices, etiquetaCategoria, estado }) as unknown as FilaCandidato;
    expect(tiposDeDiferencia([c([1], 'Extemporáneo'), c([2], 'Extemporáneo'), c([2, 3, 4], 'Atípico'), c([9], 'Extemporáneo', 'reclamado')], { noCuadra: 0, sinContraparte: 5 }, TR_ES.t))
      .toEqual([{ etiqueta: TR_ES.t('pjp.e.sin_contraparte'), valor: 5 }, { etiqueta: 'Atípico', valor: 3 }, { etiqueta: 'Extemporáneo', valor: 2 }]);
  });
});
