import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import {
  BloqueConfiguracion, BloqueBitacora, BloqueContactos, BloqueDirectores, BloqueCorreos, SenalesBorrador, duracion, type AccionesVigia,
} from './vista';
import type { DatosTablero } from '@/lib/likida/vigia/repo';
import { TR_ES } from '../i18n-agentes';
import { configApagada } from '@/lib/likida/vigia/tipos';

// ═══════════════════════════════════════════════════════════════════════════
// El tablero del Vigía dice la VERDAD: «—/sin datos» donde no hay medición, el
// teléfono completo nunca se pinta, el contador no ve botones, y cada excepción
// (molesto, sin respuesta, escalada) se nombra con su causa.
// `renderToStaticMarkup` no monta <Bloque> (Suspense de servidor): se llaman las
// piezas async directamente con la promesa ya resuelta (mismo patrón que Conductores).
// ═══════════════════════════════════════════════════════════════════════════

const AHORA = Date.parse('2026-10-01T18:00:00Z');
const hace = (min: number) => new Date(AHORA - min * 60_000).toISOString();
const noop = (async () => null) as AccionesVigia['config'];
const acciones: AccionesVigia = { config: noop, alta: noop, contacto: noop, director: noop };

const base = (extra: Partial<DatosTablero> = {}): DatosTablero => ({
  config: { ...configApagada('t1'), habilitado: true },
  conversaciones: [], pendientes: [], fallidos: [], contactos: [], eventos: [],
  respuesta: { muestra: 0, promedioMin: null, medianaMin: null }, clientes: [{ id: 'c1', nombre: 'Compras Acme' }], gerentes: [],
  ...extra,
});

async function pintar(el: Promise<ReactElement>): Promise<string> {
  return renderToStaticMarkup(await el);
}

describe('helpers puros', () => {
  it('duracion: minutos, horas y horas con minutos', () => {
    expect(duracion(45)).toBe('45 min');
    expect(duracion(120)).toBe('2 h');
    expect(duracion(135)).toBe('2 h 15 min');
  });
});

describe('configuración, bitácora y contactos', () => {
  it('el dueño ve el formulario con los valores actuales; los demás ven un resumen de solo lectura', async () => {
    const d = base({ config: { ...configApagada('t1'), habilitado: true, slaRespuestaMin: 45, retencionDias: 90 } });
    const dueno = await pintar(BloqueConfiguracion({ datos: Promise.resolve(d), puedeAdministrar: true, acciones }));
    expect(dueno).toContain('value="45"');
    expect(dueno).toContain('value="90"');
    expect(dueno).toContain('Guardar');
    const otro = await pintar(BloqueConfiguracion({ datos: Promise.resolve(d), puedeAdministrar: false, acciones }));
    expect(otro).not.toContain('Guardar');
    expect(otro).toContain('SLA de respuesta: 45 min');
    expect(otro).toContain('Solo el dueño de la flota cambia esto');
  });

  it('la bitácora nombra los eventos y declara que no guarda textos ni teléfonos', async () => {
    const html = await pintar(BloqueBitacora({ datos: Promise.resolve(base({ eventos: [
      { id: 2, tipo: 'escalada', nivel: 2, creadoEn: hace(3), conversacionId: null }, { id: 1, tipo: 'optout', nivel: null, creadoEn: hace(9), conversacionId: null },
    ] })) }));
    expect(html).toContain('Escalamiento (nivel 2)');
    expect(html).toContain('Un cliente pidió su baja');
    expect(html).toContain('No guarda el texto de los clientes ni sus teléfonos');
  });

  it('contactos: solo las últimas 4 cifras (jamás el teléfono completo), consentimiento fechado y acciones solo para el dueño', async () => {
    const d = base({ contactos: [
      { id: '44444444-4444-4444-8444-444444444444', nombre: 'María', clienteNombre: 'Compras Acme', telefonoTerminacion: '0001', estado: 'activo', consentimientoEn: hace(1000), gerenteUserId: null },
      { id: '55555555-5555-4555-8555-555555555555', nombre: null, clienteNombre: 'Otro', telefonoTerminacion: '9999', estado: 'baja', consentimientoEn: null, gerenteUserId: null },
    ] });
    const dueno = await pintar(BloqueContactos({ datos: Promise.resolve(d), puedeAdministrar: true, acciones }));
    expect(dueno).toContain('…0001');
    expect(dueno).not.toMatch(/5255\d{8}/);
    expect(dueno).toContain('Activo');
    expect(dueno).toContain('Dado de baja');
    expect(dueno).toContain('Consentimiento:');
    expect(dueno).toContain('Suprimir sus datos (ARCO)');
    expect(dueno).toContain('autorizó recibir mensajes por WhatsApp');
    expect(dueno).toContain('Dar de baja');
    // un contacto ya dado de baja no ofrece «Dar de baja» otra vez, pero sí suprimir (ARCO)
    const filaBaja = dueno.split('…9999')[1] ?? '';
    expect(filaBaja).toContain('Suprimir sus datos (ARCO)');
    expect(filaBaja).not.toContain('value="baja"');
    const otro = await pintar(BloqueContactos({ datos: Promise.resolve(d), puedeAdministrar: false, acciones }));
    expect(otro).not.toContain('Suprimir');
    expect(otro).not.toContain('Autorizar contacto');
    expect(otro).toContain('Solo el dueño de la flota autoriza');
  });

  it('sin clientes en el catálogo, manda a darlos de alta primero', async () => {
    const html = await pintar(BloqueContactos({ datos: Promise.resolve(base({ clientes: [] })), puedeAdministrar: true, acciones }));
    expect(html).toContain('Primero da de alta al cliente');
  });
});

describe('P14 · lista de directores y respaldo por correo', () => {
  const dirs: NonNullable<DatosTablero['directores']> = [
    { id: '66666666-6666-4666-8666-666666666661', nivel: 1, nombre: 'Ana Gerente', telefono: '525577770001', correo: 'ana@flota.mx' },
    { id: '66666666-6666-4666-8666-666666666662', nivel: 2, nombre: 'Beto Dueño', telefono: null, correo: 'beto@flota.mx' },
  ];

  it('el dueño ve a cada persona en su nivel con sus campos para corregir y quitar, y la forma de agregar', async () => {
    const html = await pintar(BloqueDirectores({ datos: Promise.resolve(base({ directores: dirs })), puedeAdministrar: true, acciones }));
    expect(html).toContain('Nivel 1 — gerente de servicio');
    expect(html).toContain('Nivel 2 — director o dueño');
    expect(html).toContain('value="Ana Gerente"');
    expect(html).toContain('value="ana@flota.mx"');
    expect(html).toContain('value="5577770001"');                       // el 52 no se le pide al dueño
    expect(html).toContain('Guardar cambios');
    expect(html).toContain('Quitar');
    expect(html).toContain('Agregar a la lista');
  });
  it('advierte de quien solo tiene correo cuando el respaldo está apagado, y no cuando está encendido (ronda 17)', async () => {
    const apagado = await pintar(BloqueDirectores({ datos: Promise.resolve(base({ directores: dirs })), puedeAdministrar: true, acciones }));
    expect(apagado).toContain('Beto Dueño solo tiene correo y el respaldo por correo está apagado: no recibirá ningún aviso');
    expect(apagado).not.toContain('Ana Gerente solo tiene correo');
    const mira = await pintar(BloqueDirectores({ datos: Promise.resolve(base({ directores: dirs })), puedeAdministrar: false, acciones }));
    expect(mira).toContain('no recibirá ningún aviso');
    const encendido = await pintar(BloqueDirectores({ datos: Promise.resolve(base({ directores: dirs, config: { ...configApagada('t1'), respaldoCorreo: true } })), puedeAdministrar: true, acciones }));
    expect(encendido).not.toContain('no recibirá ningún aviso');
  });
  it('quien solo mira no ve campos ni botones, y el teléfono completo NUNCA se pinta', async () => {
    const html = await pintar(BloqueDirectores({ datos: Promise.resolve(base({ directores: dirs })), puedeAdministrar: false, acciones }));
    expect(html).toContain('Ana Gerente');
    expect(html).toContain('…0001');
    expect(html).not.toContain('525577770001');
    expect(html).not.toContain('ana@flota.mx');
    expect(html).not.toContain('Quitar');
    expect(html).not.toContain('Agregar a la lista');
    expect(html).toContain('Solo el dueño de la flota cambia esta lista');
  });
  it('sin lista, dice que se avisa como siempre; y dice si el respaldo por correo está apagado o encendido', async () => {
    const apagado = await pintar(BloqueDirectores({ datos: Promise.resolve(base({ directores: [] })), puedeAdministrar: true, acciones }));
    expect(apagado).toContain('Nadie en la lista: se avisa como siempre');
    expect(apagado).toContain('El respaldo por correo está apagado');
    const encendido = await pintar(BloqueDirectores({ datos: Promise.resolve(base({ config: { ...configApagada('t1'), respaldoCorreo: true } })), puedeAdministrar: true, acciones }));
    expect(encendido).toContain('El respaldo por correo está encendido');
  });
  it('los correos de respaldo se ven con su estado; «falta configuración» se dice tal cual y sin correos no se inventa nada', async () => {
    const vacio = await pintar(BloqueCorreos({ datos: Promise.resolve(base()) }));
    expect(vacio).toContain('Ningún aviso ha necesitado el respaldo por correo');
    const html = await pintar(BloqueCorreos({ datos: Promise.resolve(base({ correos: [
      { id: 'a', nivel: 1, estado: 'sin_configurar', detalle: null, creadoEn: hace(3), conversacionId: 'c1' },
      { id: 'b', nivel: 2, estado: 'enviado', detalle: null, creadoEn: hace(9), conversacionId: 'c2' },
    ] })) }));
    expect(html).toContain('No se pudo mandar por correo: falta configuración');
    expect(html).toContain('Enviado');
    expect(html).not.toMatch(/@/);
  });
  it('la bitácora nombra los dos eventos nuevos', async () => {
    const html = await pintar(BloqueBitacora({ datos: Promise.resolve(base({ eventos: [
      { id: 2, tipo: 'correo_fallo', nivel: 1, creadoEn: hace(3), conversacionId: null }, { id: 1, tipo: 'correo_enviado', nivel: 2, creadoEn: hace(9), conversacionId: null },
    ] })) }));
    expect(html).toContain('No se pudo mandar el aviso por correo');
    expect(html).toContain('Se mandó el aviso de escalamiento por correo');
  });
  it('la configuración ofrece el interruptor del respaldo por correo al dueño', async () => {
    const html = await pintar(BloqueConfiguracion({ datos: Promise.resolve(base()), puedeAdministrar: true, acciones }));
    expect(html).toContain('name="respaldoCorreo"');
    expect(html).toContain('Respaldo por correo');
  });
});

// T-A4-32 · stand-by bajo el perfil cinco_agentes: los controles de autoenvío y el POD adjunto no se muestran;
// sin el perfil (standby ausente o false) la pantalla es idéntica a la de siempre.
describe('stand-by bajo el perfil (T-A4-32)', () => {
  const pend = { id: '22222222-2222-4222-8222-222222222222', conversacionId: '1', clienteNombre: 'Compras Acme', mensajeCliente: 'm',
    borrador: 'b', intencion: 'eta' as const, riesgo: 'bajo' as const, senales: [], adjuntos: ['Comprobante de entrega (POD)'], creadoEn: hace(2) };

  it('configuración con perfil: sin la opción de autoenviar ni su umbral; el modo queda en «siempre aprobar»', async () => {
    const html = await pintar(BloqueConfiguracion({ datos: Promise.resolve(base()), puedeAdministrar: true, acciones, standby: true }));
    expect(html).not.toContain('autoenviar_bajo_riesgo');
    expect(html).not.toContain('Autoenviar');
    expect(html).not.toContain('Aprobaciones sin editar');
    expect(html).toContain('value="siempre"');
  });
  it('configuración sin perfil: idéntica a hoy (con la opción y el umbral), con o sin la propiedad', async () => {
    const sin = await pintar(BloqueConfiguracion({ datos: Promise.resolve(base()), puedeAdministrar: true, acciones }));
    const falso = await pintar(BloqueConfiguracion({ datos: Promise.resolve(base()), puedeAdministrar: true, acciones, standby: false }));
    expect(sin).toBe(falso);
    expect(sin).toContain('autoenviar_bajo_riesgo');
    expect(sin).toContain('Aprobaciones sin editar');
  });
  it('quien solo mira, con perfil: no ve la línea «Modo» (autoenvío)', async () => {
    const d = base({ config: { ...configApagada('t1'), habilitado: true, modoAprobacion: 'autoenviar_bajo_riesgo' } });
    const con = await pintar(BloqueConfiguracion({ datos: Promise.resolve(d), puedeAdministrar: false, acciones, standby: true }));
    expect(con).not.toContain('autoenviar');
    const sin = await pintar(BloqueConfiguracion({ datos: Promise.resolve(d), puedeAdministrar: false, acciones }));
    expect(sin).toContain('autoenviar solo bajo riesgo ya validado');
  });
  it('señales del borrador: riesgo, instrucciones raras, folio ajeno y qué archivo saldrá; con perfil no anuncia el adjunto', () => {
    const p = { ...pend, riesgo: 'medio' as const, senales: ['inyeccion', 'folio_ajeno'] };
    const sin = renderToStaticMarkup(<SenalesBorrador m={p} tr={TR_ES} standby={false} />);
    expect(sin).toContain('A qué hora llega');
    expect(sin).toContain('Riesgo medio');
    expect(sin).toContain('Mensaje con instrucciones raras');
    expect(sin).toContain('Preguntó por un folio que no es suyo');
    expect(sin).toContain('Adjuntará: Comprobante de entrega (POD)');
    const con = renderToStaticMarkup(<SenalesBorrador m={p} tr={TR_ES} standby />);
    expect(con).not.toContain('Adjuntará');
    expect(con).toContain('Riesgo medio');
  });
});

