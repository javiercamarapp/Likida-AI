import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// R3-3 (escaneo de seguridad, 2-dic-2026): la revisión manual de una BAJA que no se pudo verificar era débil. El aviso salía como
// `campania.respuesta` con `codigo: 'campania_respuesta'` y sin prospecto: compartía el piso de UNA hora con cualquier respuesta
// común, así que una BAJA sin verificar no avisaba si esa hora ya había salido otra contestación cualquiera. Ahora la BAJA sin
// verificar tiene aviso PROPIO (`campania_baja_sin_verificar`), con el prospecto en la huella del piso, y sigue SIN suprimir ni
// borrar nada. F92 (24-dic-2026): tampoco entra al historial del prospecto —eso detenía los seguimientos por un correo que cualquiera
// puede falsificar—: espera en `correo_respuesta_pendiente` (1060) a que decida una persona. Se prueba con el módulo REAL de alertas (el correo es el doble): lo que se afirma es QUÉ correos salen.
// ═══════════════════════════════════════════════════════════════════════════

const respuestas = new Map<string, Array<{ data: unknown; error: { message: string } | null }>>();
const inserts: Array<{ tabla: string; payload: Record<string, unknown> }> = [];
const updates: Array<{ tabla: string; payload: Record<string, unknown> }> = [];
const deletes: Array<{ tabla: string }> = [];

function builder(tabla: string) {
  let op: 'select' | 'update' | 'delete' = 'select';
  let payload: Record<string, unknown> | undefined;
  const b: Record<string, unknown> = {};
  Object.assign(b, {
    select: () => b, eq: () => b, ilike: () => b, is: () => b, or: () => b, limit: () => b, order: () => b, not: () => b, gte: () => b,
    upsert: (p: Record<string, unknown>) => { inserts.push({ tabla, payload: p }); return b; },
    insert: (p: Record<string, unknown>) => { inserts.push({ tabla, payload: p }); return b; },
    update: (p: Record<string, unknown>) => { op = 'update'; payload = p; return b; },
    delete: () => { op = 'delete'; return b; },
    then: (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve().then(() => {
        if (op === 'update') updates.push({ tabla, payload: payload! });
        if (op === 'delete') deletes.push({ tabla });
        const cola = respuestas.get(tabla);
        return cola && cola.length > 0 ? cola.shift()! : { data: [], error: null };
      }).then(res, rej),
  });
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: (t: string) => builder(t) }) }));
const suprimir = vi.fn(async (_correo: string, _motivo: string) => ({ ok: true as const }));
vi.mock('@/lib/likida/agentes/enviador', () => ({ suprimirCorreoConfirmado: (c: string, m: string) => suprimir(c, m) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, redactarTexto: (s: string) => s }));
vi.mock('@/lib/env', () => ({ appUrl: () => 'https://app.likida.ai' }));

// El módulo REAL de alertas (piso por huella incluido); solo el correo es el doble. Se envuelve `alertarOperador` para ver con qué se llamó.
const enviados: Array<{ asunto: string; titulo: string; cuerpo: string }> = [];
vi.mock('@/lib/correo/enviar', () => ({
  correoConfigurado: () => true,
  enviarCorreo: async (_para: string, m: { asunto: string; titulo: string; parrafos?: string[]; datos?: Array<[string, string]> }) => {
    enviados.push({ asunto: m.asunto, titulo: m.titulo, cuerpo: JSON.stringify(m.datos ?? []) + (m.parrafos ?? []).join(' ') });
    return { ok: true as const };
  },
}));
vi.mock('@/lib/observability/alerta', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/observability/alerta')>();
  return { ...real, alertarOperador: vi.fn(real.alertarOperador) };
});

// El tope por hora de los avisos: un limitador de ventana fija de verdad, con las llamadas anotadas. HONRA `fallaCerrado` como el real
// (ratelimit.ts) con Redis configurado y caído: sin la opción niega (default cerrado); con `fallaCerrado: false` degrada al conteo local.
const cuentas = new Map<string, number>();
const cobros: Array<{ clave: string; limite: number; ventanaMs: number; opciones?: { fallaCerrado?: boolean } }> = [];
let redisCaido = false;
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async (clave: string, limite: number, ventanaMs: number, opciones?: { fallaCerrado?: boolean }) => {
    cobros.push({ clave, limite, ventanaMs, opciones });
    if (redisCaido && (opciones?.fallaCerrado ?? true)) return false;
    const n = (cuentas.get(clave) ?? 0) + 1;
    cuentas.set(clave, n);
    return n <= limite;
  },
}));

const { procesarRespuestaCampana, TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA, TOPE_AVISOS_RESPUESTA_HORA } = await import('./respuesta_campana');
const { alertarOperador, huellaDeDetalle } = await import('@/lib/observability/alerta');
const { planDeRespuesta } = await import('./respuesta_campana_remitente');

const DE = 'Persona <persona@empresa.mx>';
/** El prospecto que el doble de la base «encuentra» para la siguiente respuesta. */
const prospecto = (id: string) => respuestas.set('prospecto', [{ data: [{ id }], error: null }]);
const llamadasDeAlerta = () => vi.mocked(alertarOperador).mock.calls.map(([evento, detalle, informativo]) => ({ evento, detalle: detalle as Record<string, unknown>, informativo }));

beforeEach(() => {
  respuestas.clear(); inserts.length = 0; updates.length = 0; deletes.length = 0;
  enviados.length = 0; cuentas.clear(); cobros.length = 0; redisCaido = false;
  suprimir.mockClear(); vi.mocked(alertarOperador).mockClear();
  process.env.ALERTA_EMAIL = 'javier@example.com';
  // Sin Redis, el piso de `alertarOperador` cae al Map de la instancia: el camino que se quiere medir.
  delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.UPSTASH_REDIS_REST_TOKEN;
});

describe('una BAJA SIN VERIFICAR no suprime ni borra nada, pero se registra y se avisa', () => {
  it('no suprime, no borra, no anonimiza ni toca el historial; queda por confirmar y avisa con código propio y el prospecto', async () => {
    prospecto('pr-solo-1');
    const r = await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true, emailId: 'em-1' });
    expect(r).toEqual({ ok: true, resultado: 'baja_sin_verificar' });

    expect(suprimir).not.toHaveBeenCalled();
    expect(deletes, 'no se borra ningún dato personal').toEqual([]);
    expect(updates, 'no se anonimiza el prospecto').toEqual([]);
    expect(inserts, 'una sola fila, en la lista por confirmar; nada en el historial').toEqual([
      { tabla: 'correo_respuesta_pendiente', payload: { correo: 'persona@empresa.mx', tipo: 'baja', verificacion: 'sin_informacion', email_id: 'em-1' } },
    ]);

    const alertas = llamadasDeAlerta();
    expect(alertas, 'un solo aviso y NO el de respuesta común').toHaveLength(1);
    expect(alertas[0].evento).toBe('campania.baja_sin_verificar');
    expect(alertas[0].detalle).toMatchObject({ codigo: 'campania_baja_sin_verificar', prospectoId: 'pr-solo-1' });
    expect(String(alertas[0].detalle.error)).toContain('BAJA SIN VERIFICAR');
    expect(String(alertas[0].detalle.error)).toContain('no se suprimió nada');
    expect(String(alertas[0].detalle.error)).toContain('Aprobaciones');
    // Texto propio de aviso (no «Falló …») y a la vista del operador.
    expect(enviados).toHaveLength(1);
    expect(enviados[0].asunto).toContain('BAJA SIN VERIFICAR');
    expect(enviados[0].cuerpo).toContain('campania_baja_sin_verificar');
  });

  it('nada de lo que escribió el remitente se guarda ni se avisa: ni su asunto, ni su cuerpo, ni su nombre', async () => {
    prospecto('pr-solo-2');
    await procesarRespuestaCampana(
      { from: DE, subject: 'BAJA — soy Juan Pérez, mi teléfono es 9991234567', text: 'secreto-del-remitente', html: '<p>secreto-del-remitente</p>' },
      { bajaSinVerificar: true },
    );
    const todo = JSON.stringify({ inserts, alertas: llamadasDeAlerta(), enviados });
    for (const rastro of ['Juan', 'Pérez', '9991234567', 'secreto-del-remitente']) expect(todo, rastro).not.toContain(rastro);
    expect(suprimir).not.toHaveBeenCalled();
  });

  it('aunque el evento diga BAJA en el asunto y en el cuerpo, con bajaSinVerificar jamás suprime: la opción manda sobre lo que escribió el remitente', async () => {
    prospecto('pr-solo-3');
    await procesarRespuestaCampana({ from: DE, subject: 'BAJA', text: 'BAJA' }, { bajaSinVerificar: true, cuerpo: 'BAJA' });
    expect(suprimir).not.toHaveBeenCalled();
    expect(deletes).toEqual([]);
  });

  it('sin prospecto que matchee: no suprime ni avisa, pero la baja queda por confirmar (es de la persona, no de nuestra lista)', async () => {
    respuestas.set('prospecto', [{ data: [], error: null }]);
    respuestas.set('prospecto_correo', [{ data: [], error: null }]);
    const r = await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    expect(r).toEqual({ ok: true, resultado: 'baja_sin_verificar' });
    expect(suprimir).not.toHaveBeenCalled();
    expect(inserts).toEqual([{ tabla: 'correo_respuesta_pendiente', payload: expect.objectContaining({ correo: 'persona@empresa.mx', tipo: 'baja' }) }]);
    expect(llamadasDeAlerta()).toEqual([]);
  });

  it('si la baja por confirmar no se puede guardar devuelve ok:false (503, el proveedor reintenta) y NO avisa todavía', async () => {
    prospecto('pr-solo-4');
    respuestas.set('correo_respuesta_pendiente', [{ data: null, error: { message: 'base caída' } }]);
    const r = await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    expect(r.ok).toBe(false);
    expect(llamadasDeAlerta()).toEqual([]);
  });
});

describe('el piso del aviso es POR PROSPECTO, no el de «una respuesta cualquiera»', () => {
  it('la huella del aviso lleva el código propio y el prospecto; la de una respuesta común no', async () => {
    prospecto('pr-huella-1');
    await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    prospecto('pr-huella-2');
    await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    const [a, b] = llamadasDeAlerta();
    expect(huellaDeDetalle(a.detalle)).toContain('codigo=campania_baja_sin_verificar');
    expect(huellaDeDetalle(a.detalle)).toContain('prospectoId=pr-huella-1');
    expect(huellaDeDetalle(a.detalle)).not.toEqual(huellaDeDetalle(b.detalle));
    expect(huellaDeDetalle({ codigo: 'campania_respuesta', error: 'x' })).not.toEqual(huellaDeDetalle(a.detalle));
  });

  it('una BAJA sin verificar SÍ avisa aunque en esa hora ya salió el aviso de otra respuesta común', async () => {
    prospecto('pr-piso-comun');
    await procesarRespuestaCampana({ from: 'Otro <otro@empresa.mx>', subject: 'Me interesa', text: 'llámame' });
    expect(enviados, 'salió el aviso de la respuesta común').toHaveLength(1);

    prospecto('pr-piso-baja');
    await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    // Con el código y el piso compartidos de antes, esto se descartaba en silencio.
    expect(enviados).toHaveLength(2);
    expect(enviados[1].asunto).toContain('BAJA SIN VERIFICAR');
  });

  it('dos prospectos distintos no se pisan: cada uno avisa; el MISMO prospecto dentro de la hora no repite', async () => {
    prospecto('pr-dos-A');
    await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    prospecto('pr-dos-B');
    await procesarRespuestaCampana({ from: 'Otro <otro@empresa.mx>' }, { bajaSinVerificar: true });
    expect(enviados, 'uno por prospecto').toHaveLength(2);

    prospecto('pr-dos-A');
    await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    expect(enviados, 'el mismo prospecto, dentro de la hora, no repite el correo').toHaveLength(2);
    // Pero la baja SÍ se guarda cada vez (la base deja una fila por dirección).
    expect(inserts.filter((i) => i.tabla === 'correo_respuesta_pendiente')).toHaveLength(3);
  });
});

describe('el aviso por prospecto lo dispara un remitente anónimo: tiene tope por hora', () => {
  it(`pasadas ${TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA} bajas sin verificar en una hora sale UN aviso agregado y no uno por prospecto; todas quedan por confirmar`, async () => {
    const n = TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA;
    for (let i = 0; i < n; i++) {
      prospecto(`pr-tope-${i}`);
      await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    }
    expect(enviados, 'dentro del tope, uno por prospecto').toHaveLength(n);

    for (let i = n; i < n + 5; i++) {
      prospecto(`pr-tope-${i}`);
      await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    }
    expect(enviados, 'pasado el tope, UN solo aviso agregado en toda la hora').toHaveLength(n + 1);
    expect(enviados[n].asunto).toContain('Muchas BAJAS SIN VERIFICAR');
    expect(enviados[n].cuerpo).toContain('campania_baja_sin_verificar_tope');
    expect(inserts.filter((i) => i.tabla === 'correo_respuesta_pendiente'), 'ninguna baja se pierde').toHaveLength(n + 5);
    expect(suprimir).not.toHaveBeenCalled();
    expect(deletes).toEqual([]);
  });

  it('el tope se cuenta por hora y degrada al conteo local si Redis falla (no niega el aviso por eso)', async () => {
    prospecto('pr-opciones');
    await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    expect(cobros).toEqual([{ clave: 'campania:baja_sin_verificar:avisos', limite: TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA, ventanaMs: 3_600_000, opciones: { fallaCerrado: false } }]);
  });

  it('con Redis caído el aviso de BAJA sin verificar IGUAL sale con su texto propio: el conteo degrada al local, no se niega', async () => {
    redisCaido = true;
    prospecto('pr-redis-caido');
    await procesarRespuestaCampana({ from: DE }, { bajaSinVerificar: true });
    // Sin `fallaCerrado: false` el conteo se negaba y salía el aviso AGREGADO de «muchas bajas» en lugar del de este prospecto.
    expect(enviados).toHaveLength(1);
    expect(enviados[0].asunto).toContain('BAJA SIN VERIFICAR');
    expect(enviados[0].asunto).not.toContain('Muchas');
    expect(llamadasDeAlerta()[0].detalle).toMatchObject({ codigo: 'campania_baja_sin_verificar', prospectoId: 'pr-redis-caido' });
  });

  it('una respuesta común o una BAJA verificada NO gastan el tope de avisos de BAJA sin verificar', async () => {
    prospecto('pr-no-cuenta-1');
    await procesarRespuestaCampana({ from: DE, subject: 'Me interesa' }, { cuerpo: 'llámame' });
    prospecto('pr-no-cuenta-2');
    await procesarRespuestaCampana({ from: DE, subject: 'BAJA' }, { cuerpo: '' });
    expect(cobros.map((c) => c.clave)).toEqual(['campania:respuesta:avisos']);
  });
});

describe('lo que NO cambia: una BAJA verificada suprime y borra como siempre', () => {
  it('con el remitente verificado (plan intacto), suprime, borra, anonimiza y avisa como respuesta de BAJA', async () => {
    const plan = planDeRespuesta({ from: DE, subject: 'BAJA', text: 'BAJA', authentication: { dmarc: 'pass' } });
    expect(plan.revisionManual).toBe(false);
    prospecto('pr-verificada');
    const r = await procesarRespuestaCampana(plan.evento, plan.opciones);
    expect(r).toEqual({ ok: true, resultado: 'baja_registrada' });
    expect(suprimir).toHaveBeenCalledWith('persona@empresa.mx', 'baja pedida (respuesta de campaña)');
    expect(deletes.map((d) => d.tabla)).toEqual(expect.arrayContaining(['prospecto_persona', 'prospecto_correo']));
    expect(updates.some((u) => u.tabla === 'prospecto' && u.payload.correo === null)).toBe(true);
    expect(inserts.find((i) => i.tabla === 'prospecto_contacto')?.payload).toMatchObject({ resumen: 'Pidió BAJA' });
    expect(llamadasDeAlerta()).toEqual([expect.objectContaining({ evento: 'campania.respuesta', detalle: expect.objectContaining({ codigo: 'campania_baja' }) })]);
  });

  it('sin opciones se comporta igual que antes: la BAJA del asunto suprime', async () => {
    prospecto('pr-sin-opciones');
    await procesarRespuestaCampana({ from: DE, subject: 'BAJA', text: '' });
    expect(suprimir).toHaveBeenCalledTimes(1);
  });
});

describe('R3-2: el texto plano ya calculado viaja en las opciones y NO se vuelve a calcular', () => {
  it('con `cuerpo` en las opciones la BAJA sale de ESE texto aunque el evento no traiga cuerpo', async () => {
    prospecto('pr-cuerpo-1');
    await procesarRespuestaCampana({ from: DE, subject: 'Re: hola' }, { cuerpo: 'BAJA' });
    expect(suprimir, 'el texto ya calculado manda: sin él, el evento (sin text ni html) no diría BAJA').toHaveBeenCalledTimes(1);
  });

  it('y a la inversa: si el texto ya calculado no pide la baja, un `text` distinto en el evento no la reabre (no se recalcula)', async () => {
    prospecto('pr-cuerpo-2');
    const r = await procesarRespuestaCampana({ from: DE, subject: 'Re: hola', text: 'BAJA' }, { cuerpo: 'sí, llámame' });
    expect(r).toEqual({ ok: true, resultado: 'respuesta_registrada' });
    expect(suprimir).not.toHaveBeenCalled();
  });

  it('sin `cuerpo` se calcula del evento, como siempre', async () => {
    prospecto('pr-cuerpo-3');
    await procesarRespuestaCampana({ from: DE, subject: 'Re: hola', html: '<p>BAJA</p>' });
    expect(suprimir).toHaveBeenCalledTimes(1);
  });
});

describe('F92 / F122 — una respuesta común sin verificar no detiene los seguimientos de nadie', () => {
  it('no entra al historial: queda por confirmar y el aviso lo dice, con su prospecto y sin el asunto', async () => {
    prospecto('pr-comun-1');
    const plan = planDeRespuesta({ from: DE, subject: 'texto-del-remitente', text: 'texto-del-remitente' });
    const r = await procesarRespuestaCampana(plan.evento, plan.opciones);
    expect(r).toEqual({ ok: true, resultado: 'respuesta_sin_verificar' });
    expect(inserts).toEqual([{ tabla: 'correo_respuesta_pendiente', payload: expect.objectContaining({ correo: 'persona@empresa.mx', tipo: 'respuesta' }) }]);
    const [a] = llamadasDeAlerta();
    expect(a.detalle).toMatchObject({ codigo: 'campania_respuesta_sin_verificar', prospectoId: 'pr-comun-1' });
    expect(String(a.detalle.error)).toContain('no se detuvieron');
    expect(JSON.stringify([inserts, llamadasDeAlerta()])).not.toContain('texto-del-remitente');
  });

  it('de quien no es prospecto no se guarda ni se avisa nada', async () => {
    const r = await procesarRespuestaCampana({ from: 'x@otro.mx' }, { sinVerificar: true });
    expect(r).toEqual({ ok: true, resultado: 'respuesta_sin_prospecto' });
    expect(inserts).toEqual([]);
    expect(llamadasDeAlerta()).toEqual([]);
  });

  it('las falsas no tapan el aviso de una comprobada: topes separados y cada uno con su prospecto', async () => {
    for (let i = 0; i < TOPE_AVISOS_RESPUESTA_HORA + 5; i++) {
      prospecto(`pr-falsa-${i}`);
      await procesarRespuestaCampana({ from: DE }, { sinVerificar: true });
    }
    const antes = enviados.length;
    prospecto('pr-buena');
    const plan = planDeRespuesta({ from: DE, subject: 'Me interesa', text: 'llámame', authentication: { dmarc: 'pass' } });
    expect(await procesarRespuestaCampana(plan.evento, plan.opciones)).toEqual({ ok: true, resultado: 'respuesta_registrada' });
    expect(llamadasDeAlerta().at(-1)?.detalle).toMatchObject({ codigo: 'campania_respuesta', prospectoId: 'pr-buena' });
    expect(enviados).toHaveLength(antes + 1);
  });

  it('F93: otra respuesta comprobada del mismo prospecto en el día no agrega otra fila al historial; una BAJA sí', async () => {
    const reciente = () => respuestas.set('prospecto_contacto', [{ data: [{ id: 'c-1' }], error: null }]);
    prospecto('pr-repite'); reciente();
    expect(await procesarRespuestaCampana({ from: DE, subject: 'otra vez' }, { cuerpo: '' })).toEqual({ ok: true, resultado: 'respuesta_registrada' });
    expect(inserts).toEqual([]);
    prospecto('pr-repite'); reciente();
    await procesarRespuestaCampana({ from: DE, subject: 'BAJA' }, { cuerpo: '' });
    expect(inserts).toEqual([{ tabla: 'prospecto_contacto', payload: expect.objectContaining({ resumen: 'Pidió BAJA' }) }]);
  });

  it('una BAJA comprobada que no se pudo guardar pide reintento: no se afirma que quedó', async () => {
    suprimir.mockResolvedValueOnce({ ok: false, reintentable: true, motivo: 'base caída' } as never);
    prospecto('pr-no-guardo');
    const r = await procesarRespuestaCampana({ from: DE, subject: 'BAJA' }, { cuerpo: '' });
    expect(r.ok).toBe(false);
    expect(deletes).toEqual([]);
  });
});
