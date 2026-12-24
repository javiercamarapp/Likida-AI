import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { armarListaConv, type ViajeConv } from '@/lib/likida/conductor/conversaciones';
import type { DatosConversacion } from '@/lib/likida/conductor/repo_conversaciones';
import type { PropsResponder } from './responder-forma';
import { duracion, VistaConversaciones, fraseConversaciones } from './vista';

vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), useRouter: () => ({ refresh: vi.fn() }) }));

const AHORA = new Date('2026-11-17T18:00:00.000Z');
const hace = (m: number) => new Date(AHORA.getTime() - m * 60_000).toISOString();
const viaje = (id: string, e: Partial<ViajeConv> = {}): ViajeConv => ({
  id, folio: `F-${id}`, origen: 'León', destino: 'CDMX', operadorId: 'o', operadorNombre: `Operador ${id}`, terminalId: null, terminalNombre: 'Patio Norte',
  avisadoEn: hace(125), aceptadoEn: null, aceptadoOrigen: null, escaladoEn: null, avisosEnviados: 1, citaOrigenEn: null, citaDestinoEn: null, operadorSinTelefono: false, ...e,
});
const base = { filtros: { estado: '' as const, terminalId: '', operadorId: '' }, catalogos: { terminales: [], clientes: [], operadores: [] }, hayMas: false, error: null, seleccion: '', hilo: null, hiloError: false, ocultos: {} };

describe('vista de conversaciones', () => {
  it('formatea duraciones', () => {
    expect(duracion(45)).toBe('45 min');
    expect(duracion(125)).toBe('2 h 5 min');
    expect(duracion(1500)).toBe('1 d 1 h');
  });
  it('lista con el estado, el tiempo sin respuesta y el elige-una-conversación', () => {
    const filas = armarListaConv([viaje('1'), viaje('2', { aceptadoEn: hace(5) })], [], AHORA);
    const html = renderToStaticMarkup(<VistaConversaciones {...base} filas={filas} />);
    expect(html).toContain('Operador 1');
    expect(html).toContain('No ha respondido');
    expect(html).toContain('Sin respuesta hace 2 h 5 min');
    expect(html).toContain('Elige una conversación');
  });
  it('estado vacío claro sin viajes y con filtro sin resultados', () => {
    expect(renderToStaticMarkup(<VistaConversaciones {...base} filas={[]} />)).toContain('Sin conversaciones');
    const filas = armarListaConv([viaje('1')], [], AHORA);
    expect(renderToStaticMarkup(<VistaConversaciones {...base} filtros={{ ...base.filtros, estado: 'acepto' }} filas={filas} />)).toContain('Ninguna conversación en este estado');
  });
  it('falla cerrado: el error no se pinta como lista vacía', () => {
    const html = renderToStaticMarkup(<VistaConversaciones {...base} filas={[]} error="No se pudieron leer las conversaciones." />);
    expect(html).toContain('No se pudieron leer');
    expect(html).not.toContain('Sin conversaciones');
  });
  const v1 = viaje('1', { aceptadoEn: hace(60) });
  const hilo = { viaje: v1, hitos: [], avisos: [], validaciones: [], eventos: [], escalaciones: [], atencion: [], oficina: [], entrantes: [] };
  const accion = async () => null;
  const resp = (estado: PropsResponder['estado'], e: Partial<PropsResponder> = {}): PropsResponder => ({
    viajeId: '1', estado, hasta: null, puedeConfigurar: false, maximo: 1000, minutosPausa: 30, enCola: false, responder: accion, cambiarInterruptor: accion, ...e,
  });
  const pintar = (respuesta: PropsResponder | null, h: Partial<DatosConversacion> = {}) =>
    renderToStaticMarkup(<VistaConversaciones {...base} filas={armarListaConv([v1], [], AHORA)} seleccion="1" hilo={{ ...hilo, ...h }} respuesta={respuesta} />);

  it('con la ventana abierta hay campo, límite y hasta cuándo; el interruptor solo lo ve quien administra', () => {
    const html = pintar(resp({ puede: true, expiraEn: hace(-60) }, { hasta: '17 nov 13:00' }));
    expect(html).toContain('Aceptó el viaje');
    expect(html).toContain('maxLength="1000"');
    expect(html).toContain('Puedes escribirle hasta el 17 nov 13:00');
    expect(html).not.toContain('Apagar respuestas');
    expect(pintar(resp({ puede: true, expiraEn: null }, { puedeConfigurar: true }))).toContain('Apagar respuestas');
  });
  it('si no se puede, dice por qué y no hay campo donde escribir', () => {
    for (const [motivo, texto] of [
      ['ventana_cerrada', 'El operador tiene que escribir primero'], ['sin_telefono', 'no tiene un teléfono'], ['linea', 'línea de WhatsApp de tu flota no está disponible'],
      ['operador_baja', 'dado de baja'], ['oposicion', 'derecho de oposición'], ['en_marcha', 'va en marcha'], ['emergencia', 'emergencia abierta'], ['plan', 'en pausa o cancelado'],
    ] as const) {
      const html = pintar(resp({ puede: false, motivo }));
      expect(html, motivo).toContain(texto);
      expect(html, motivo).not.toContain('<textarea');
    }
  });
  it('apagado: el dueño lo enciende y tráfico solo lee quién lo enciende', () => {
    expect(pintar(resp({ puede: false, motivo: 'apagado' }, { puedeConfigurar: true }))).toContain('Encender respuestas');
    const trafico = pintar(resp({ puede: false, motivo: 'apagado' }));
    expect(trafico).toContain('Las enciende el dueño');
    expect(trafico).not.toContain('Encender respuestas');
    expect(pintar(resp({ puede: false, motivo: 'no_disponible' }, { puedeConfigurar: true }))).not.toContain('Encender respuestas');
  });
  it('pinta lo que escribió la oficina con autor y estado, y lo que mandó el operador sin enseñar datos reservados', () => {
    const html = pintar(null, {
      oficina: [{ id: 'm1', texto: 'Pasa a la caseta 4', autor: 'Persona de Tráfico', estado: 'fallo', motivo: 'ventana', en: hace(5), venceEn: hace(-5) }],
      entrantes: [{ id: 'w1', clase: 'texto', texto: 'Ya voy <b>', reservado: false, en: hace(6) }, { id: 'w2', clase: 'texto', texto: null, reservado: true, en: hace(7) }],
    });
    expect(html).toContain('Persona de Tráfico');
    expect(html).toContain('Pasa a la caseta 4');
    expect(html).toContain('No salió: pasaron más de 24 horas');
    expect(html).toContain('Ya voy &lt;b&gt;');
    expect(html).toContain('Mandó un dato de seguridad');
  });
  it('si no se pudieron leer los mensajes lo dice, y el resto del hilo se sigue viendo', () => {
    const html = pintar(null, { oficina: null, entrantes: null });
    expect(html).toContain('No se pudieron leer los mensajes de la oficina');
    expect(html).toContain('No se pudieron leer los mensajes que mandó el operador');
    expect(html).toContain('Aceptó el viaje');
  });
});

describe('fraseConversaciones (Fase 4d)', () => {
  const c = (escalado: number, sin_respuesta: number) => ({ escalado, sin_respuesta, sin_telefono: 0, acepto: 0 });
  it('dice cuántas conversaciones hay y cuántas esperan a tráfico', () => {
    expect(fraseConversaciones(0, c(0, 0))).toBe('Todavía no hay conversaciones con operadores en este periodo.');
    expect(fraseConversaciones(1, c(0, 0))).toBe('1 conversación con operadores. Ninguna espera a tráfico.');
    expect(fraseConversaciones(5, c(1, 2))).toBe('5 conversaciones con operadores. Escaladas a tráfico: 1; sin respuesta: 2.');
  });
});
