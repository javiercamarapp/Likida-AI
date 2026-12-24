import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// A37-S05-01/S06-01: la página ahora llama su propia puerta; aquí la sesión es de superadmin.
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: vi.fn(async () => ({ rol: 'superadmin', tenantId: null, nombre: 'Prueba' })) }));

// ═══════════════════════════════════════════════════════════════════════════
// /admin/salud-sistema — CERO cobertura de la PÁGINA (sentryActivo,
// correoConfigurado, cofreConfigurado, redisConfigurado, envHealth ya tienen
// prueba propia en sus módulos). Sin server actions. Lo real que se vigila:
// esta pantalla existió antes con semáforos FIJOS en verde (auditoría 4, D3)
// — "un semáforo que no puede ponerse en rojo es decoración". Se prueba que
// SÍ se pone en rojo/ámbar cuando falta cada pieza, y el caso más peligroso:
// QStash con token PERO SIN llaves de firma es `bad`, no `warn` como "sin
// configurar" — es peor tener el token a medias que no tenerlo.
// ═══════════════════════════════════════════════════════════════════════════

const dobles = vi.hoisted(() => ({
  sentryActivo: vi.fn(),
  alertaConfigurada: vi.fn(),
  correoConfigurado: vi.fn(),
  cofreConfigurado: vi.fn(),
  envHealth: vi.fn(),
  faltantes: vi.fn(),
  redisConfigurado: vi.fn(),
  acotada: vi.fn(),
  detalleLatidos: vi.fn(),
  getSLOs: vi.fn(),
  getAgentesParados: vi.fn(),
  leerResumenBandeja: vi.fn(),
  leerEstado30Dias: vi.fn(),
  getEventosSeguridad: vi.fn(),
}));

vi.mock('@/lib/observability/sentry', () => ({ sentryActivo: dobles.sentryActivo }));
vi.mock('@/lib/observability/alerta', () => ({ alertaConfigurada: dobles.alertaConfigurada }));
vi.mock('@/lib/correo/enviar', () => ({ correoConfigurado: dobles.correoConfigurado }));
vi.mock('@/lib/likida/conectores/cofre', () => ({ cofreConfigurado: dobles.cofreConfigurado }));
vi.mock('@/lib/env', () => ({ envHealth: dobles.envHealth, faltantes: dobles.faltantes }));
vi.mock('@/lib/ratelimit', () => ({ redisConfigurado: dobles.redisConfigurado }));
vi.mock('@/lib/likida/presupuesto', async (importar) => ({ ...(await importar<typeof import('@/lib/likida/presupuesto')>()), acotada: dobles.acotada }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }), usePathname: () => '/admin/salud-sistema', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/admin/salud', async (importar) => ({ ...(await importar<typeof import('@/lib/admin/salud')>()), detalleLatidos: dobles.detalleLatidos, leerEstado30Dias: dobles.leerEstado30Dias }));
vi.mock('@/lib/admin/slo', () => ({ getSLOs: dobles.getSLOs }));
vi.mock('@/lib/admin/agentes-parados', async (importar) => ({ ...(await importar<typeof import('@/lib/admin/agentes-parados')>()), getAgentesParados: dobles.getAgentesParados }));
vi.mock('@/lib/admin/cola-aprobacion', async (importar) => ({ ...(await importar<typeof import('@/lib/admin/cola-aprobacion')>()), leerResumenBandeja: dobles.leerResumenBandeja }));
vi.mock('@/lib/seguridad/eventos', () => ({ getEventosSeguridad: dobles.getEventosSeguridad }));
vi.mock('@/lib/likida/fuentes/leer', () => ({ leerSilencioWebhook: async () => ({ hayAlerta: false, umbralHoras: 6, viajesAbiertos: 0 }) }));
vi.mock('../quema-slo', async (importar) => ({ ...(await importar<typeof import('../quema-slo')>()), leerQuema: async () => [] }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => ({ select: () => 'query-fantasma' }) }) }));

import { CRONS } from '@/lib/admin/salud';
import SaludSistemaPage from './page';

async function renderizar() { return renderToStaticMarkup(await SaludSistemaPage()); }

const ENV_ORIGINAL = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  process.env = { ...ENV_ORIGINAL };
  delete process.env.CRON_SECRET;
  delete process.env.UPSTASH_QSTASH_TOKEN;
  delete process.env.QSTASH_CURRENT_SIGNING_KEY;
  delete process.env.QSTASH_NEXT_SIGNING_KEY;
  delete process.env.ALERTA_EMAIL;

  dobles.sentryActivo.mockReturnValue(true);
  dobles.alertaConfigurada.mockReturnValue(false);
  dobles.correoConfigurado.mockReturnValue(true);
  dobles.cofreConfigurado.mockReturnValue(true);
  dobles.redisConfigurado.mockReturnValue(true);
  dobles.envHealth.mockReturnValue({ llm: true, whatsapp: true, supabase: true });
  dobles.faltantes.mockReturnValue({});
  dobles.acotada.mockResolvedValue({ error: null });
  dobles.detalleLatidos.mockResolvedValue(Object.fromEntries(CRONS.map((c) => [c, { estado: 'ok', haceMin: 1, ultimoEstado: 'ok', ultimoLatido: '2026-11-09T12:00:00Z', cadenciaMs: 60_000, detalle: {}, motivoSalto: null }])));
  dobles.getSLOs.mockResolvedValue([{ clave: 'a', nombre: 'Corridas de agentes exitosas', objetivo: '≥ 95%', medido: '99%', cumple: true, ventana: '30 días' }]);
  dobles.getAgentesParados.mockResolvedValue({ parados: [], habilitados: 3, umbralHoras: 72, latidoDelRunner: '2026-11-10T10:00:00Z' });
  dobles.leerResumenBandeja.mockResolvedValue(null);
  dobles.leerEstado30Dias.mockResolvedValue([]);
  dobles.getEventosSeguridad.mockResolvedValue([]);
});

afterEach(() => { process.env = ENV_ORIGINAL; });

it('Sentry sin DSN se marca "ciego", nunca un verde fijo (auditoría 4, D3)', async () => {
  dobles.sentryActivo.mockReturnValue(false);
  const html = await renderizar();
  expect(html).toContain('Sin seguimiento de errores');
  expect(html).not.toContain('Destino de errores puesto');
});

it('una base de Supabase caída se DICE — la consulta real comprueba el error por valor', async () => {
  dobles.acotada.mockResolvedValue({ error: { message: 'la base no respondió' } });
  const html = await renderizar();
  expect(html).toContain('No respondió');
  expect(html).toContain('la base no respondió');
});

it('si supabaseAdmin() lanza (faltan sus variables), también se lee como "no respondió"', async () => {
  dobles.acotada.mockRejectedValueOnce(new Error('faltan variables de Supabase'));
  const html = await renderizar();
  expect(html).toContain('No respondió');
});

it('sin CRON_SECRET, dice que NINGÚN cron corre — la cuenta sale de CRONS, no de un número escrito a mano', async () => {
  const html = await renderizar();
  expect(html).toContain('Sin clave: los relojes no corren');
  expect(html).toContain(`Los ${CRONS.length} relojes devuelven error sin ella`);
});

it('con CRON_SECRET, dice que los crons SÍ lo exigen', async () => {
  process.env.CRON_SECRET = 'un-secreto';
  const html = await renderizar();
  const idx = html.indexOf('Clave de los relojes');
  expect(html.slice(idx, idx + 700)).toContain('Configurada');
});

it('QStash con token PERO sin llaves de firma es BAD (peor que sin configurar), no warn', async () => {
  process.env.UPSTASH_QSTASH_TOKEN = 'tok_123';
  const html = await renderizar();
  expect(html).toContain('Token SIN llaves de firma');
  expect(html).toContain('la vuelta lo rechaza (error 503)');
});

it('QStash sin nada es "sin configurar" (warn) — distinto del caso token-sin-llaves', async () => {
  const html = await renderizar();
  expect(html).toContain('Cola de facturación (QStash)');
  const idx = html.lastIndexOf('Cola de facturación');
  expect(html.slice(idx, idx + 900)).toContain('Sin configurar');
});

it('QStash con token Y las dos llaves es OK', async () => {
  process.env.UPSTASH_QSTASH_TOKEN = 'tok_123';
  process.env.QSTASH_CURRENT_SIGNING_KEY = 'k1';
  process.env.QSTASH_NEXT_SIGNING_KEY = 'k2';
  const html = await renderizar();
  const idx = html.indexOf('Cola de facturación');
  expect(html.slice(idx, idx + 300)).toContain('Token y llaves de firma presentes');
});

it('sin Redis distribuido, el límite de tasa se marca BAD (no protege entre instancias) — mismo peso que Sentry', async () => {
  dobles.redisConfigurado.mockReturnValue(false);
  const html = await renderizar();
  expect(html).toContain('Sin configurar: el límite no se comparte entre servidores');
});

it('sin cofre (LIKIDA_COFRE_LLAVE ausente o corta), lo dice: no se puede guardar credenciales de conectores', async () => {
  dobles.cofreConfigurado.mockReturnValue(false);
  const html = await renderizar();
  expect(html).toContain('Ausente o demasiado corta');
});

it('un correo de alerta configurado se muestra OFUSCADO (j***@dominio), no completo', async () => {
  process.env.ALERTA_EMAIL = 'javier@likida.ai';
  dobles.alertaConfigurada.mockReturnValue(true);
  const html = await renderizar();
  expect(html).toContain('j***@likida.ai');
  expect(html).not.toContain('javier@likida.ai');
});

it('ALERTA_EMAIL puesto pero Resend sin configurar: dice que la alerta no puede salir, no que ya está lista', async () => {
  process.env.ALERTA_EMAIL = 'javier@likida.ai';
  dobles.alertaConfigurada.mockReturnValue(false);
  const html = await renderizar();
  expect(html).toContain('Correo sin configurar');
  expect(html).toContain('la alerta no puede salir');
});

it('un grupo de variables (llm/whatsapp/supabase) incompleto lista EXACTAMENTE las que faltan', async () => {
  dobles.envHealth.mockReturnValue({ llm: false, whatsapp: true, supabase: true });
  dobles.faltantes.mockReturnValue({ llm: ['OPENROUTER_API_KEY'] });
  const html = await renderizar();
  expect(html).toContain('Faltan: OPENROUTER_API_KEY');
});

it('Vercel siempre se marca "No medido" — nunca un verde de adorno que sólo prueba que la página renderizó', async () => {
  const html = await renderizar();
  const idx = html.indexOf('Disponibilidad y despliegues (Vercel)');
  expect(html.slice(idx, idx + 500)).toContain('No medido');
});

// ── La portada del prototipo: banner, servicios, tareas e incidentes ──

it('el banner cuenta los servicios degradados y los nombra; con todo bien dice «Todo operativo»', async () => {
  process.env.CRON_SECRET = 'x';
  dobles.redisConfigurado.mockReturnValue(false);
  const html = await renderizar();
  expect(html).toMatch(/Operativo con (1 servicio degradado|\d+ servicios degradados)/);
  expect(html).not.toContain('Todo operativo');
});

it('la disponibilidad de 30 días sale de las muestras guardadas; sin muestras dice «sin dato», jamás 0 %', async () => {
  dobles.leerEstado30Dias.mockResolvedValue([
    { componente: 'base', dia: '2026-12-01', muestras: 100, ok: 99, degradadas: 0, caidas: 1 },
    { componente: 'base', dia: '2026-12-02', muestras: 100, ok: 100, degradadas: 0, caidas: 0 },
  ]);
  const html = await renderizar();
  expect(html).toMatch(/99[.,]50?\s?%/);
  expect(html).toContain('sin dato');
  expect(html.replace(/\s/g, "")).not.toContain(">0%<");
  expect(html.replace(/\s/g, "")).not.toContain(">0.0%<");
});

it('una tarea que no late sube al principio; sin lectura del pulso lo dice', async () => {
  const sanos = await dobles.detalleLatidos();
  const ultimo = CRONS[CRONS.length - 1];
  dobles.detalleLatidos.mockResolvedValue({ ...sanos, [ultimo]: { ...sanos[ultimo], estado: 'vencido', haceMin: 600 } });
  expect(await renderizar()).toContain('Con retraso');
  dobles.detalleLatidos.mockRejectedValue(new Error('caída'));
  expect(await renderizar()).toContain('No se pudo leer');
});

it('incidentes de 7 días: caídas medidas y señales graves recientes; lo viejo no entra y una lectura caída no afirma «sin incidentes»', async () => {
  const hoy = new Date().toISOString();
  dobles.leerEstado30Dias.mockResolvedValue([{ componente: 'correo', dia: hoy.slice(0, 10), muestras: 10, ok: 6, degradadas: 0, caidas: 4 }]);
  dobles.getEventosSeguridad.mockResolvedValue([
    { id: 'e1', origen: 'wa_webhook', tipo: 'firma_invalida', severidad: 'alta', tenantId: null, actor: null, detalle: null, creadoEn: hoy, repeticiones: 3 },
    { id: 'e2', origen: 'auth', tipo: 'senal_vieja', severidad: 'alta', tenantId: null, actor: null, detalle: null, creadoEn: '2020-01-01T00:00:00Z', repeticiones: 1 },
  ]);
  const html = await renderizar();
  expect(html).toContain('Caída: correo');
  expect(html).toContain('Firma inválida ×3');
  expect(html).not.toContain('senal vieja');
  dobles.leerEstado30Dias.mockResolvedValue([]);
  dobles.getEventosSeguridad.mockResolvedValue([]);
  expect(await renderizar()).toContain('Sin incidentes registrados');
  dobles.getEventosSeguridad.mockRejectedValue(new Error('caída'));
  expect(await renderizar()).not.toContain('Sin incidentes registrados');
});

it('un objetivo medido que NO se cumple se lista con lo medido; sin muestra no se lista como fallo', async () => {
  dobles.getSLOs.mockResolvedValue([
    { clave: 'a', nombre: 'Corridas de agentes exitosas', objetivo: '≥ 95%', medido: '80% de 40 corridas', cumple: false, ventana: '30 días' },
    { clave: 'b', nombre: 'Tiempo de respuesta', objetivo: '≤ 120 s', medido: '2 corridas: muestra insuficiente', cumple: null, ventana: '30 días' },
  ]);
  const html = await renderizar();
  expect(html).toContain('Objetivos que no se cumplen');
  expect(html).toContain('80% de 40 corridas');
  expect(html).not.toContain('muestra insuficiente');
});

it('«Agentes que no corrieron y por qué»: cuenta, causa y motivo del runner; la bandeja que frena se dice y NO se toca el tope', async () => {
  dobles.getAgentesParados.mockResolvedValue({
    parados: [
      { agente: 'a1', nombre: 'Agente Uno', ultimaCorrida: '2026-09-02T00:00:00Z', horasSinCorrer: 1800, causa: 'contrapresion_bandeja', motivo: 'bandeja sin atender' },
      { agente: 'a2', nombre: null, ultimaCorrida: null, horasSinCorrer: null, causa: null, motivo: null },
    ],
    habilitados: 49, umbralHoras: 72, latidoDelRunner: '2026-11-10T10:00:00Z',
  });
  dobles.leerResumenBandeja.mockResolvedValue({ pendientes: 100, urgentes: 0, masViejaCreadaEn: '2026-08-20T00:00:00Z', diasMasVieja: 82, frenaAlRunner: true, motivoFreno: 'x', topeBandeja: 40, diasVencimiento: 7 });
  const html = await renderizar();
  expect(html).toContain('Agentes que no corrieron y por qué');
  // Fase 4f: la cuenta vive en la cifra «Agentes sin correr»; el bloque ya no la repite en un aviso, ni la bandeja repite su conteo.
  expect(html).not.toContain('2 de 49 agentes habilitados llevan más de 72 h sin correr');
  expect(html).not.toContain('100 piezas pendientes');
  expect(html).toContain('Frenado por la bandeja de aprobación');
  expect(html).toContain('Nunca ha corrido');
  expect(html).toContain('Sin dato: no figura entre los saltados');
  expect(html).toContain('La bandeja de aprobación está frenando a los agentes.');
  expect(html).toContain('/admin/aprobaciones');
});

it('muchos agentes parados: 8 a la vista y el resto plegado, sin perder ninguno', async () => {
  dobles.getAgentesParados.mockResolvedValue({
    parados: Array.from({ length: 49 }, (_, i) => ({ agente: `x${i}`, nombre: `Parado-${i}.`, ultimaCorrida: null, horasSinCorrer: null, causa: null, motivo: null })),
    habilitados: 49, umbralHoras: 72, latidoDelRunner: null,
  });
  const html = await renderizar();
  const [aLaVista, plegado] = html.slice(html.indexOf('id="agentes-parados"')).split('Ver los 41 restantes');
  expect(aLaVista.match(/Parado-\d+\./g)).toHaveLength(8);
  expect(plegado.match(/Parado-\d+\./g)).toHaveLength(41);
});

it('lectura de agentes caída: lo DICE, no afirma que ninguno esté parado', async () => {
  dobles.getAgentesParados.mockResolvedValue(null);
  const html = await renderizar();
  expect(html).toContain('No es que no haya agentes parados');
  expect(html).not.toContain('Ningún agente parado');
});

it('sin agentes parados: lo dice con el universo evaluado', async () => {
  const html = await renderizar();
  expect(html).toContain('Ningún agente parado');
  expect(html).toContain('Los 3 agentes habilitados corrieron en las últimas 72 h');
});

it('los nombres de variables solo van en «Cómo arreglarlo», plegado; el cuerpo de cada pieza habla en palabras', async () => {
  dobles.envHealth.mockReturnValue({ llm: false, whatsapp: true, supabase: true });
  dobles.faltantes.mockReturnValue({ llm: ['OPENROUTER_API_KEY'] });
  const html = await renderizar();
  expect(html).toContain('Cómo arreglarlo');
  const cuerpo = html.replace(/<details[\s\S]*?<\/details>/g, '');
  expect(cuerpo).not.toMatch(/OPENROUTER_API_KEY|CRON_SECRET|QSTASH|UPSTASH|LIKIDA_/);
});
