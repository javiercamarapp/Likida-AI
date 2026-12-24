import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

import {
  PanelDetalleAtencion, VistaAtencion, leerFiltroAtencion, leerMensajeAtencion, leerObjetivo, textoMotivo, paramsDeFiltro,
} from './vista';
import { FILTRO_ATENCION_VACIO, type ItemAtencion } from '@/lib/likida/liquidacion_externa/atencion';
import { estadoFicha, type DetalleAtencionExcepcion, type DetalleAtencionLiquidacion, type LecturaFicha } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { FichaOperador } from '../../../operadores/[id]/ficha';

// La bandeja «Necesitan atención», su detalle y la ficha del operador, pintados en el servidor con datos 100 % sintéticos.

const LIQ = '0b6f2c1e-7d3a-4c8e-9f10-123456789abc';
const item = (extra: Partial<ItemAtencion> = {}): ItemAtencion => ({
  clave: `liq:${LIQ}`, tipo: 'retenida', tipos: ['retenida'], liquidacionId: LIQ, excepcionId: null, bitacora: 'B-0001',
  operadorId: 'op-1', operadorNombre: 'Operador Sintético', numeroEmpleado: '9001', fecha: '2026-11-30T16:00:00Z',
  periodoDesde: '2026-11-20', periodoHasta: '2026-11-26', neto: -1234.56, moneda: 'MXN',
  motivos: [{ tipo: 'neto_negativo', neto: -1234.56 }], estado: 'sin_revisar', ultima: null, ...extra,
});

describe('lo que viene de la URL', () => {
  it('el filtro por omisión es «necesitan atención»; lo desconocido no filtra', () => {
    expect(leerFiltroAtencion({})).toEqual(FILTRO_ATENCION_VACIO);
    expect(leerFiltroAtencion({ tipo: 'nada', motivo: 'x', estado: 'raro', desde: '2026-02-30' })).toEqual(FILTRO_ATENCION_VACIO);
    expect(leerFiltroAtencion({ tipo: 'extraordinaria', motivo: 'concepto_nuevo', estado: 'todas', operador: '  9001 ', desde: '2026-11-01', hasta: '2026-11-30' }))
      .toEqual({ tipo: 'extraordinaria', motivo: 'concepto_nuevo', estado: null, operador: '9001', desde: '2026-11-01', hasta: '2026-11-30' });
    expect(paramsDeFiltro(FILTRO_ATENCION_VACIO)).toEqual([['estado', 'abiertas']]);
  });

  it('el objetivo del detalle solo acepta `liq:<uuid>` o `exc:<n>`', () => {
    expect(leerObjetivo(`liq:${LIQ.toUpperCase()}`)).toEqual({ tipo: 'liquidacion', id: LIQ });
    expect(leerObjetivo('exc:42')).toEqual({ tipo: 'excepcion', id: 42 });
    expect(leerObjetivo('liq:no-es-uuid')).toBeNull();
    expect(leerObjetivo("exc:1;drop")).toBeNull();
  });

  it('solo pinta mensajes de códigos conocidos (un texto inventado en la URL no sale)', () => {
    expect(leerMensajeAtencion('ok_descartar')).toEqual({ texto: 'Listo: se descartó y no se enviará.', tono: 'ok' });
    expect(leerMensajeAtencion('r_nota_obligatoria')?.tono).toBe('bad');
    expect(leerMensajeAtencion('<script>')).toBeNull();
  });
});

describe('el motivo en palabras, completo', () => {
  it('con su dato: neto, conceptos, número de empleado', () => {
    expect(textoMotivo({ tipo: 'neto_negativo', neto: -1234.56 }, 'MXN')).toMatch(/^Neto negativo: .*1,234\.56/);
    expect(textoMotivo({ tipo: 'concepto_prohibido', conceptos: ['Préstamo'] }, 'MXN')).toBe('Concepto prohibido: Préstamo');
    expect(textoMotivo({ tipo: 'operador_no_encontrado', motivo: 'no_existe', numeroEmpleado: '123', nombre: null }, 'MXN')).toBe('Operador no encontrado (número 123)');
    expect(textoMotivo({ tipo: 'operador_no_encontrado', motivo: 'baja', numeroEmpleado: null, nombre: null }, 'MXN')).toBe('Operador dado de baja');
    expect(textoMotivo({ tipo: 'neto_alto', promedio: 1000, factor: 2, previas: 8 }, 'MXN', undefined, 2500)).toMatch(/más de 2 veces su promedio de .*1,000\.00.*últimas 8/);
    expect(textoMotivo({ tipo: 'otro', texto: 'Regla nueva.' }, 'MXN')).toBe('Retenida: Regla nueva.');
  });
});

describe('la bandeja', () => {
  const lectura = (items: ItemAtencion[], extra = {}) => ({ ok: true as const, items, pagina: 1, paginas: 1, filtradas: items.length, abiertas: items.length, total: items.length, ...extra });

  it('pinta cada renglón con su motivo completo, su estado y el enlace a su detalle', () => {
    const html = renderToStaticMarkup(<VistaAtencion lectura={lectura([item()])} filtro={FILTRO_ATENCION_VACIO} contexto={[]} mensaje={null} decidir={async () => {}} />);
    expect(html).toContain('Necesitan atención');
    expect(html).toContain('B-0001');
    expect(html).toContain('Operador Sintético');
    expect(html).toContain('Nº 9001');
    expect(html).toMatch(/Neto negativo: [^<]*1,234\.56/);
    expect(html).toContain('Sin revisar');
    expect(html).toContain(`det=liq%3A${LIQ}`);
  });

  it('pagina con enlaces anterior/siguiente que conservan el filtro', () => {
    const html = renderToStaticMarkup(<VistaAtencion lectura={lectura([item()], { pagina: 2, paginas: 3, filtradas: 60 })} filtro={{ ...FILTRO_ATENCION_VACIO, tipo: 'retenida' }} contexto={[['tenant', 't-1']]} mensaje={null} decidir={async () => {}} />);
    expect(html).toContain('Página 2 de 3');
    expect(html).toContain('tenant=t-1&amp;tipo=retenida&amp;estado=abiertas&amp;p=1');
    expect(html).toContain('tenant=t-1&amp;tipo=retenida&amp;estado=abiertas&amp;p=3');
  });

  it('una lectura caída enseña su error, jamás una bandeja vacía', () => {
    const html = renderToStaticMarkup(<VistaAtencion lectura={{ ok: false }} filtro={FILTRO_ATENCION_VACIO} contexto={[]} mensaje={null} decidir={async () => {}} />);
    expect(html).toContain('No se pudo leer la bandeja');
    expect(html).not.toContain('Nada que revisar');
  });
});

const detalleLiq = (extra: Partial<DetalleAtencionLiquidacion> = {}): DetalleAtencionLiquidacion => ({
  tipo: 'liquidacion', liquidacionId: LIQ, bitacora: 'B-0001', claveExterna: 'T1|B-0001', operadorId: 'op-1', operadorNombre: 'Operador Sintético',
  periodoDesde: '2026-11-20', periodoHasta: '2026-11-26', terminal: 'T1', unidad: 'U-526', tipoOperador: 'foraneo', neto: -1234.56, moneda: 'MXN',
  totalOrigen: 'tms', percepciones: [{ descripcion: 'Sueldo', monto: 1000 }], deducciones: [{ descripcion: 'Préstamo', monto: 2234.56 }],
  viajes: ['V-1', 'V-2'], creadoEn: '2026-11-30T16:00:00Z', retenidaMotivo: 'El neto es negativo.', motivos: [{ tipo: 'neto_negativo', neto: -1234.56 }],
  extraordinaria: [], marcada: false, estado: 'sin_revisar',
  decisiones: [{ accion: 'pendiente', actor: 'u-1', actorNombre: 'Persona de Nómina', nota: 'Revisando con el coordinador', en: '2026-11-30T17:00:00Z' }],
  avisadaEn: null, excepciones: [], liberable: true, descargaUrl: 'https://storage.ejemplo.test/x.xlsx', descargaNombre: 'desglose-B-0001.xlsx', pdf: false, ...extra,
});
const props = (lectura: Parameters<typeof PanelDetalleAtencion>[0]['lectura'], puedeDecidir: boolean) => ({
  lectura, puedeDecidir, decidir: async () => {}, hrefOperador: (id: string) => `/dashboard/operadores/${id}`, hrefCerrar: '/x', hrefLiquidacion: (id: string) => `/y/${id}`,
});

describe('el detalle', () => {
  it('trae motivo completo, texto original, renglones, viajes, operador con su ficha, historial y la descarga', () => {
    const html = renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'ok', detalle: detalleLiq() }, true)} />);
    for (const t of ['Bitácora B-0001', 'Texto de la retención: El neto es negativo.', 'Sueldo', 'Préstamo', 'V-1, V-2', 'U-526', '/dashboard/operadores/op-1',
      'Persona de Nómina', 'Revisando con el coordinador', 'desglose-B-0001.xlsx']) expect(html, t).toContain(t);
  });

  it('quien puede decidir ve las tres decisiones (liberar, pendiente con nota obligatoria, descartar)', () => {
    const html = renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'ok', detalle: detalleLiq() }, true)} />);
    expect(html.match(/<form/g)).toHaveLength(3);
    expect(html).toContain('Liberar y enviar');
    expect(html).toContain('Dejar pendiente');
    expect(html).toContain('Descartar');
    expect(html.match(/required=""/g)?.length).toBe(2);
  });

  it('quien NO puede decidir (contador) no ve ni un botón ni un formulario', () => {
    const html = renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'ok', detalle: detalleLiq() }, false)} />);
    expect(html).not.toContain('<form');
    expect(html).toContain('no decidir sobre ella');
  });

  it('una decisión final ya no ofrece decisiones; una retenida no liberable no ofrece liberar', () => {
    expect(renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'ok', detalle: detalleLiq({ estado: 'descartada' }) }, true)} />)).not.toContain('<form');
    const bloqueada = renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'ok', detalle: detalleLiq({ liberable: false }) }, true)} />);
    expect(bloqueada.match(/<form/g)).toHaveLength(2);
    expect(bloqueada).toContain('prohibió enviar');
  });

  it('una extraordinaria no retenida ofrece «Marcar como revisada» en lugar de liberar', () => {
    const html = renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'ok', detalle: detalleLiq({
      retenidaMotivo: null, motivos: [], extraordinaria: [{ tipo: 'concepto_nuevo', conceptos: ['Bono'], previas: 5 }], marcada: true,
    }) }, true)} />);
    expect(html).toContain('Marcar como revisada');
    expect(html).toContain('Concepto nuevo para este operador: Bono');
    expect(html).not.toContain('Liberar y enviar');
  });

  it('una excepción sin desglose trae su contexto y solo pendiente/descartar', () => {
    const d: DetalleAtencionExcepcion = {
      tipo: 'excepcion', excepcionId: 7, tipoExcepcion: 'operador_no_encontrado', bitacora: 'B-0077', claveExterna: 'T1|B-0077', numeroEmpleado: '123',
      motivo: { tipo: 'operador_no_encontrado', motivo: 'baja', numeroEmpleado: '123', nombre: null }, primeraVez: '2026-11-29T10:00:00Z', ultimaVez: '2026-11-30T10:00:00Z',
      resueltaEn: null, datos: [['bitacora', 'B-0077'], ['numeroEmpleado', '123']], estado: 'sin_revisar', decisiones: [], operadorId: 'op-9', liquidacionExistenteId: null,
    };
    const html = renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'ok', detalle: d }, true)} />);
    expect(html).toContain('Operador dado de baja (número 123)');
    expect(html).toContain('Número de empleado');
    expect(html).toContain('/dashboard/operadores/op-9');
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html).not.toContain('Liberar y enviar');
  });

  it('un cambio de correo retenido: quien administra lo aprueba o descarta; los demás solo dejan nota', () => {
    const d: DetalleAtencionExcepcion = {
      tipo: 'excepcion', excepcionId: 8, tipoExcepcion: 'correccion_pendiente', bitacora: 'B-0078', claveExterna: 'CORREO:op-9', numeroEmpleado: '123',
      motivo: { tipo: 'cambio_correo', numeroEmpleado: '123', correo: 'nuevo@ejemplo.test' }, primeraVez: '2026-11-29T10:00:00Z', ultimaVez: '2026-11-30T10:00:00Z',
      resueltaEn: null, datos: [], estado: 'sin_revisar', decisiones: [], operadorId: 'op-9', liquidacionExistenteId: null,
    };
    const admin = renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'ok', detalle: d }, true)} puedeAprobarCorreo />);
    expect(admin).toContain('nuevo@ejemplo.test');
    expect(admin).toContain('Aprobar el correo nuevo');
    expect(admin.match(/<form/g)).toHaveLength(3);
    const nomina = renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'ok', detalle: d }, true)} />);
    expect(nomina).not.toContain('Aprobar el correo nuevo');
    expect(nomina.match(/<form/g)).toHaveLength(1);
  });

  it('un detalle que no se pudo leer lo dice', () => {
    expect(renderToStaticMarkup(<PanelDetalleAtencion {...props({ estado: 'error' }, true)} />)).toContain('No se pudo leer el detalle');
  });
});

describe('la ficha del operador', () => {
  const ficha = (neto: number | null): LecturaFicha => ({
    estado: 'ok', tipoOperador: 'foraneo', pagina: 1, paginas: 2, total: 21,
    operador: { id: 'op-1', nombre: 'Operador Sintético', telefono: 'sin-tel:abcdefghijklmnopqrst', numeroEmpleado: '9001', correo: 'operador.prueba@ejemplo.test', activo: true, altaEn: '2026-01-15T00:00:00Z' },
    filas: [{ liquidacionId: LIQ, bitacora: 'B-0001', creadoEn: '2026-11-30T16:00:00Z', periodoDesde: '2026-11-20', periodoHasta: '2026-11-26', neto, moneda: 'MXN', estado: 'retenida', extraordinaria: true, descargaUrl: neto === null ? null : 'https://storage.ejemplo.test/x.xlsx', descargaNombre: 'desglose-B-0001.xlsx' }],
    perfil: {
      bitacoras: 21, primera: '2026-01-20T00:00:00Z', ultima: '2026-11-30T16:00:00Z', netoPromedio: neto === null ? null : 4321.09, netoMinimo: neto === null ? null : -1234.56,
      netoMaximo: neto === null ? null : 9876.54, moneda: 'MXN', porMes: [{ mes: '2026-11', n: 4 }], conceptos: [{ concepto: 'Sueldo', veces: 21 }], unidades: ['U-526'],
      retenciones: 2, extraordinarias: 1,
    },
  });

  it('con acceso al dinero: datos, perfil con netos, historial con neto, estado y Excel', () => {
    const html = renderToStaticMarkup(<FichaOperador lectura={ficha(-1234.56)} contexto={[]} conDinero puedeEditar verLiquidaciones />);
    for (const t of ['Operador Sintético', '9001', 'foraneo', 'operador.prueba@ejemplo.test', '4,321.09', '9,876.54', 'Retenida', 'Extraordinaria', 'Sueldo', 'U-526',
      'desglose-B-0001.xlsx', 'Página 1 de 2', `det=liq%3A${LIQ}`, 'editar=op-1']) expect(html, t).toContain(t);
    // El marcador interno de «sin WhatsApp» no se enseña como teléfono.
    expect(html).not.toContain('sin-tel:');
  });

  it('sin acceso al dinero (encargado): ni un importe, ni el Excel', () => {
    const html = renderToStaticMarkup(<FichaOperador lectura={ficha(null)} contexto={[]} conDinero={false} puedeEditar verLiquidaciones={false} />);
    expect(html).not.toMatch(/\$|MXN|1,234|4,321|9,876/);
    expect(html).not.toContain('.xlsx');
    expect(html).toContain('Retenida');
    expect(html).not.toContain('det=liq');
  });

  it('el estado de cada bitácora del historial', () => {
    expect(estadoFicha(true, 'sin_revisar', [])).toBe('retenida');
    expect(estadoFicha(true, 'pendiente', [])).toBe('pendiente');
    expect(estadoFicha(true, 'descartada', [])).toBe('descartada');
    expect(estadoFicha(false, 'liberada', [{ estado: 'enviada', rol: 'operador' }])).toBe('liberada');
    expect(estadoFicha(false, 'sin_revisar', [{ estado: 'entregada', rol: 'operador' }])).toBe('enviada');
    expect(estadoFicha(false, 'sin_revisar', [{ estado: 'omitida', rol: 'operador' }, { estado: 'omitida', rol: 'rh' }])).toBe('omitida');
    expect(estadoFicha(false, 'sin_revisar', [{ estado: 'pendiente', rol: 'rh' }])).toBe('por_enviar');
  });
});

describe('liberar en bloque las retenidas por tipo sin regla', () => {
  const lectura = (n: number) => ({
    ok: true as const, items: [item({ motivos: [{ tipo: 'tipo_sin_regla' as const, tipoOperador: 'rabon' }] })], pagina: 1, paginas: 1, filtradas: 1, abiertas: 1, total: 1,
    sinRegla: { ids: Array.from({ length: n }, (_, i) => `id${i}`), porTipo: { rabon: n } },
  });
  const base = { filtro: FILTRO_ATENCION_VACIO, contexto: [] as Array<[string, string]>, mensaje: null };

  it('muestra el motivo con el tipo y qué hacer, y el bloque con el conteo y la confirmación', () => {
    const html = renderToStaticMarkup(<VistaAtencion {...base} lectura={lectura(3)} liberarEnBloque={async () => {}} />);
    expect(html).toContain('No hay regla de envío para operadores de tipo rabón');
    expect(html).toContain('la oficina decide si se envía');
    expect(html).toContain('Liberar todas las retenidas por tipo sin regla');
    expect(html).toContain('rabón: 3');
  });

  it('sin la acción (rol que no decide) o sin elegibles no se pinta el bloque', () => {
    expect(renderToStaticMarkup(<VistaAtencion {...base} lectura={lectura(3)} />)).not.toContain('Liberar todas las retenidas');
    expect(renderToStaticMarkup(<VistaAtencion {...base} lectura={lectura(0)} liberarEnBloque={async () => {}} />)).not.toContain('Liberar todas las retenidas');
  });

  it('los mensajes llevan las cifras de la URL solo si son enteros', () => {
    expect(leerMensajeAtencion('r_bloque_parcial', undefined, { liberadas: '4', rechazadas: '2' })?.texto).toMatch(/Se liberaron 4; 2 no se pudieron liberar/);
    expect(leerMensajeAtencion('ok_bloque_resto', undefined, { liberadas: '100', restantes: '7' })?.texto).toMatch(/100.*Quedan 7/);
    expect(leerMensajeAtencion('ok_bloque', undefined, { liberadas: '<b>' })?.texto).toMatch(/se liberaron 0 /);
  });
});
