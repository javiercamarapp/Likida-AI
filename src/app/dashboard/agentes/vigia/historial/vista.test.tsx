import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { analizarHistorial } from '@/lib/likida/vigia/historial/analisis';
import { pendientesDeHistorial } from '@/lib/likida/vigia/historial/pendientes';
import { VistaHistorialVigia, fraseHistorial } from './vista';

const accion = async () => null;
const acciones = { altaCliente: accion, alta: accion, critico: accion, borrar: accion, importar: accion, aprobarRapida: accion, retirarRapida: accion };
const base = (p: Partial<Parameters<typeof VistaHistorialVigia>[0]> = {}): Parameters<typeof VistaHistorialVigia>[0] => ({
  sufijo: '', grupos: [], clientes: [{ id: 'c1', nombre: 'Cliente A' }], reporte: null, grupoElegido: null, truncado: false, umbralMin: 10, puedeEditar: true, puedeAprobar: true, rapidas: [], acciones, ...p,
});
const pintar = (p?: Partial<Parameters<typeof VistaHistorialVigia>[0]>) => renderToStaticMarkup(<VistaHistorialVigia {...base(p)} />);

describe('grupos e histórico del Vigía (pantalla)', () => {
  it('base sin la 0484: lo dice y no enseña un «no hay grupos» que parezca verdad', () => {
    const html = pintar({ grupos: null });
    expect(html).toContain('Los grupos de clientes todavía no están disponibles');
    expect(html).not.toContain('Aún no hay grupos');
  });

  it('A1: el dueño ve el alta rápida de cliente con solo el nombre, aunque aún no haya grupos; quien no es dueño no', () => {
    const html = pintar();
    expect(html).toContain('Agregar un cliente');
    expect(html).toContain('Agregar cliente');
    const forma = html.slice(html.indexOf('Agregar un cliente</h2>'), html.indexOf('Agregar un grupo</h2>'));
    expect(forma).toContain('name="nombre"');
    expect(forma).not.toContain('name="rfc"');
    expect(pintar({ puedeEditar: false })).not.toContain('Agregar cliente');
  });

  it('sin grupos: invita a agregar el primero y no ofrece subir histórico', () => {
    const html = pintar();
    expect(html).toContain('Aún no hay grupos');
    expect(html).toContain('name="clienteId"');
    expect(html).not.toContain('name="archivo"');
  });

  it('sin poder leer los clientes, los dos selectores lo dicen en vez de salir vacíos', () => {
    const grupos = [{ id: 'g1', clienteId: 'c1', clienteNombre: 'Cliente A', nombre: 'Operación A', critico: false, importaciones: 0, mensajes: 0, ultimaImportacion: null }];
    expect(pintar({ grupos, clientes: null }).match(/No se pudo leer la lista ahora mismo/g)).toHaveLength(2);
    expect(pintar({ grupos })).not.toContain('No se pudo leer la lista ahora mismo');
  });

  it('con un grupo: el formulario de subida pide archivo y los nombres del equipo; marcar crítico y borrar están a mano', () => {
    const html = pintar({ grupos: [{ id: 'g1', clienteId: 'c1', clienteNombre: 'Cliente A', nombre: 'Operación A', critico: false, importaciones: 0, mensajes: 0, ultimaImportacion: null }] });
    expect(html).toContain('name="archivo"');
    expect(html).toContain('name="equipo"');
    expect(html).toContain('Marcar crítico');
    expect(html).toContain('Sin subir');
    expect(html).toContain('Todavía no hay histórico subido');
  });

  it('la subida acepta varios archivos, pide un solo campo de equipo y avisa que solo se lee texto', () => {
    const html = pintar({ grupos: [{ id: 'g1', clienteId: 'c1', clienteNombre: 'Cliente A', nombre: 'Operación A', critico: false, importaciones: 0, mensajes: 0, ultimaImportacion: null }] });
    expect(html).toMatch(/<input[^>]*type="file"[^>]*multiple|<input[^>]*multiple[^>]*type="file"/);
    expect(html.match(/name="equipo"/g)).toHaveLength(1);
    expect(html).toContain('El sistema solo lee el texto de los mensajes');
    expect(html).toContain('/dashboard/agentes/vigia/bandeja?origen=exportados');
  });

  it('quien no es dueño ve los grupos pero ningún formulario ni botón de cambio', () => {
    const html = pintar({ puedeEditar: false, grupos: [{ id: 'g1', clienteId: 'c1', clienteNombre: 'Cliente A', nombre: 'Operación A', critico: true, importaciones: 1, mensajes: 5, ultimaImportacion: '2026-09-12T16:00:00Z' }] });
    expect(html).toContain('Operación A');
    expect(html).not.toContain('name="archivo"');
    expect(html).not.toContain('Quitar crítico');
    expect(html).toContain('Solo el dueño');
  });

  it('el reporte enseña FAQs con la respuesta del equipo, tiempos contra el umbral y «histórico corto» sin base de comparación', () => {
    const m = (iso: string, rol: 'cliente' | 'equipo', texto: string) => ({ enviadoEn: iso, rol, texto });
    const reporte = analizarHistorial([
      m('2026-09-01T15:00:00Z', 'cliente', '¿Dónde va mi viaje?'), m('2026-09-01T15:30:00Z', 'equipo', 'Va por Querétaro.'),
      m('2026-09-02T15:00:00Z', 'cliente', 'donde va mi viaje por favor'), m('2026-09-02T15:30:00Z', 'equipo', 'Va por Querétaro.'),
    ]);
    const html = pintar({ grupos: [], reporte });
    expect(html).toContain('Preguntas frecuentes');
    expect(html).toContain('Va por Querétaro.');
    expect(html).toContain('pasaron de 10 min');
    expect(html).toContain('Histórico corto');
  });

  describe('respuestas rápidas y exportación (P5)', () => {
    const m = (iso: string, rol: 'cliente' | 'equipo', texto: string) => ({ enviadoEn: iso, rol, texto });
    const reporte = analizarHistorial([
      m('2026-09-01T15:00:00Z', 'cliente', '¿A qué hora puedo agendar mi cita de descarga?'), m('2026-09-01T15:30:00Z', 'equipo', 'De 8 a 18 h.'),
      m('2026-09-02T15:00:00Z', 'cliente', 'a que hora puedo agendar la cita de descarga'), m('2026-09-02T15:30:00Z', 'equipo', 'De 8 a 18 h.'),
    ]);
    const fila = { id: 'r1', tema: 'cita_anden', pregunta: 'a que hora puedo agendar la cita de descarga', texto: 'De 8 a 18 h.', usos: 2, ultimoUsoEn: '2026-09-10T15:00:00Z', aprobadaEn: '2026-09-05T15:00:00Z' };

    it('cada pregunta frecuente ofrece aprobar su respuesta (con el texto del equipo, editable) y lleva su tema', () => {
      const html = pintar({ grupos: [], reporte });
      expect(html).toContain('Aprobar como respuesta rápida');
      expect(html).toContain('name="tema"');
      expect(html).toContain('value="cita_anden"');
      expect(html).toContain('De 8 a 18 h.');
    });

    it('una pregunta ya aprobada dice que ya lo está y no repite el formulario; la lista enseña usos y el botón de retirar', () => {
      const html = pintar({ grupos: [], reporte, rapidas: [fila] });
      expect(html).toContain('Ya es una respuesta rápida aprobada');
      expect(html).not.toContain('Aprobar como respuesta rápida');
      expect(html).toContain('2 usos');
      expect(html).toContain('Retirar');
    });

    it('sin permiso de aprobar: ve la lista pero ningún formulario ni botón de retirar', () => {
      const html = pintar({ grupos: [], reporte, rapidas: [fila], puedeAprobar: false });
      expect(html).toContain('2 usos');
      expect(html).not.toContain('Aprobar como respuesta rápida');
      expect(html).not.toContain('Retirar');
    });

    it('base sin la 0647: lo dice y no ofrece aprobar (no hay dónde guardar)', () => {
      const html = pintar({ grupos: [], reporte, rapidas: null });
      expect(html).toContain('respuestas rápidas todavía no están disponibles');
      expect(html).not.toContain('Aprobar como respuesta rápida');
      expect(html).not.toContain('Aún no hay respuestas rápidas aprobadas');
    });

    it('con histórico, el reporte ofrece bajarlo en Excel y PDF, acotado al grupo elegido', () => {
      const html = pintar({ grupos: [], reporte, grupoElegido: 'g1' });
      expect(html).toContain('/api/export/vigia-faqs?grupo=g1&amp;formato=xlsx');
      expect(html).toContain('/api/export/vigia-faqs?grupo=g1&amp;formato=pdf');
      expect(pintar({ grupos: [], reporte })).toContain('/api/export/vigia-faqs?formato=xlsx');
      expect(pintar({ grupos: [], reporte: null })).not.toContain('/api/export/vigia-faqs');
    });
  });
  describe('pendientes del chat exportado (T-A4-34)', () => {
    const m = (iso: string, rol: 'cliente' | 'equipo', texto: string, grupo?: string) => ({ enviadoEn: iso, rol, texto, grupo });
    const datos = [
      m('2026-09-01T15:00:00Z', 'cliente', 'Necesito la factura', 'Grupo A'),
      m('2026-09-01T15:10:00Z', 'cliente', 'Es URGENTE el comprobante ASAP', 'Grupo A'),
      m('2026-09-01T15:20:00Z', 'cliente', 'gracias', 'Grupo A'),
    ];
    const reporte = analizarHistorial(datos);

    it('lista los pendientes con el alto primero, la antigüedad y el rótulo de que es una foto, no en vivo', () => {
      const html = pintar({ grupos: [], reporte, pendientes: pendientesDeHistorial(datos) });
      expect(html).toContain('Pendientes de contestar');
      expect(html).toContain('no en vivo');
      expect(html.indexOf('URGENTE')).toBeLessThan(html.indexOf('Necesito la factura'));
      expect(html).toContain('Alta');
      expect(html).toContain('Grupo A');
      expect(html).not.toMatch(/<li[^>]*>(?:(?!<\/li>)[\s\S])*gracias/);
    });

    it('sin pendientes: estado vacío; sin calcularlos (omitido): la sección no aparece', () => {
      expect(pintar({ grupos: [], reporte, pendientes: pendientesDeHistorial([m('2026-09-01T15:00:00Z', 'cliente', 'gracias')]) })).toContain('No quedó ningún mensaje de cliente sin contestar');
      expect(pintar({ grupos: [], reporte })).not.toContain('Pendientes de contestar');
    });
  });
});

describe('stand-by bajo el perfil (T-A4-32)', () => {
  const grupos = [{ id: 'g1', clienteId: 'c1', clienteNombre: 'Cliente A', nombre: 'Operación A', critico: false, importaciones: 1, mensajes: 4, ultimaImportacion: null }];
  const rapidas = [{ id: 'r1', pregunta: 'Pregunta de prueba', tema: 'eta', texto: 'Respuesta de prueba', usos: 2, ultimoUsoEn: null }] as unknown as Parameters<typeof VistaHistorialVigia>[0]['rapidas'];

  it('con perfil: la sección de respuestas rápidas y sus botones no existen', () => {
    const html = pintar({ grupos, rapidas, standby: true });
    expect(html).not.toContain('Respuestas rápidas aprobadas');
    expect(html).not.toContain('Pregunta de prueba');
    expect(html).not.toContain('Aprobar como respuesta rápida');
    expect(html).not.toContain('Retirar esta respuesta rápida');
  });
  it('sin perfil: la sección sigue igual que hoy', () => {
    const html = pintar({ grupos, rapidas });
    expect(html).toContain('Respuestas rápidas aprobadas');
    expect(html).toContain('Pregunta de prueba');
    expect(html).toContain('Retirar esta respuesta rápida');
    expect(pintar({ grupos, rapidas, standby: false })).toBe(html);
  });
});

describe('fraseHistorial (Fase 4d): una línea con lo de hoy', () => {
  it('sin grupos invita a agregar; con grupos cuenta críticos y el histórico subido', () => {
    expect(fraseHistorial([], null)).toBe('Aún no hay grupos de clientes; agrega el primero abajo.');
    expect(fraseHistorial([{ critico: true }, { critico: false }], null)).toBe('2 grupos marcados, 1 crítico. Todavía sin histórico subido.');
    expect(fraseHistorial([{ critico: false }], { mensajes: 1200 })).toBe('1 grupo marcado, ninguno crítico. 1,200 mensajes en el histórico subido.');
  });
});
