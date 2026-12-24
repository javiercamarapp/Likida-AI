import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// EL LEAD DE /getdemo — lo que se fija:
//  · CORS cerrado: solo likida.ai recibe la cabecera. Este endpoint ESCRIBE.
//  · Un lead confirmado devuelve `accepted: true`; una base caída devuelve
//    503 explícito para que la landing muestre reintento/fallback y no invente
//    una conversión.
//  · `unidades`, `empleados` y `urgencia` son dominios cerrados y se filtran
//    AQUÍ: un valor fuera de dominio no puede tirar el insert entero y
//    llevarse el prospecto.
//  · El canal se deduce de la atribución, y un click id manda sobre el utm_*
//    porque lo pega la plataforma, no quien armó la URL.
//  · Un lead sobre un prospecto que YA existe no toca esa fila (F20) y se guarda
//    aparte, por revisar (F72); contesta LO MISMO que un alta, sin oráculo.
//  · El cupo global diario de altas lo cobra solo quien va a insertar, y una IP
//    sola no lo gasta (F1).
//  · El correo que escribe un anónimo se guarda solo si tiene forma de correo
//    (F29: va a un `mailto:` del CRM).
// ═══════════════════════════════════════════════════════════════════════════

const llamadas: Array<{ op: string; payload: Record<string, unknown> }> = [];
const respuestas: Array<{ data: unknown; error: { message: string } | null }> = [];
const filtros: Array<[string, unknown]> = [];

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      Object.assign(b, {
        select: () => b,
        eq: (c: string, v: unknown) => { filtros.push([c, v]); return b; },
        limit: () => b,
        update: (p: Record<string, unknown>) => { llamadas.push({ op: 'update', payload: p }); return b; },
        insert: (p: Record<string, unknown>) => { llamadas.push({ op: 'insert', payload: p }); return b; },
        then: (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) =>
          Promise.resolve().then(() => respuestas.shift() ?? { data: [], error: null }).then(res, rej),
      });
      return b;
    },
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
// rateLimit REAL en miniatura (contador por llave), no un "sí" fijo: la
// llave natural del doble clic (B3) se prueba contra él.
const contadores = new Map<string, number>();
let ipActual = '1.2.3.4';
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async (key: string, limit: number) => {
    const n = (contadores.get(key) ?? 0) + 1;
    contadores.set(key, n);
    return n <= limit;
  },
  // Solo consulta, no cobra: el cupo global se MIRA antes de la búsqueda (F1).
  limiteAgotado: async (key: string, limit: number) => (contadores.get(key) ?? 0) >= limit,
  bodyExcede: () => false,
  clientIp: () => ipActual,
}));

const { POST, OPTIONS } = await import('./route');
const { logger } = await import('@/lib/logger');
const { TOPE_ALTAS_LEAD_DIA, LLAVE_TOPE_ALTAS, ALTAS_POR_IP_DIA, LEADS_POR_IP_MIN, llaveIpDiaLead } = await import('@/lib/seguridad/cupos_formularios_publicos');

const LANDING = 'https://likida.ai';

function postear(cuerpo: unknown, origen: string | null = LANDING) {
  return POST(new Request('https://app.likida.ai/api/lead', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(origen ? { origin: origen } : {}) },
    body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
  }));
}

const LEAD = {
  empresa: 'Transportes GAL', nombre: 'Alejandro', apellido: 'Vargas',
  correo: 'a@gal.mx', whatsapp: '8112345678',
  unidades: '101-250', empleados: '4-10', urgencia: 'inmediata',
};

/** Cola: primero la lectura de duplicados, luego la escritura. */
function nuevoLead() { respuestas.push({ data: [], error: null }, { data: null, error: null }); }

beforeEach(() => { filtros.length = 0; llamadas.length = 0; respuestas.length = 0; contadores.clear(); ipActual = '1.2.3.4'; vi.mocked(logger.info).mockClear(); vi.mocked(logger.warn).mockClear(); });

describe('CORS: la lista de orígenes es cerrada', () => {
  it('likida.ai sí recibe la cabecera', async () => {
    nuevoLead();
    expect((await postear(LEAD)).headers.get('Access-Control-Allow-Origin')).toBe(LANDING);
  });

  it('un origen cualquiera NO la recibe: escribir en prospecto no es para todos', async () => {
    nuevoLead();
    const r = await postear(LEAD, 'https://sitio-ajeno.example');
    expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('el preflight contesta 204', async () => {
    const r = await OPTIONS(new Request('https://app.likida.ai/api/lead', {
      method: 'OPTIONS', headers: { origin: LANDING },
    }));
    expect(r.status).toBe(204);
  });
});

describe('el lead se guarda con lo que califica', () => {
  it('entra con unidades, urgencia y fuente landing', async () => {
    nuevoLead();
    await postear(LEAD);
    expect(llamadas[0].op).toBe('insert');
    expect(llamadas[0].payload).toMatchObject({
      empresa: 'Transportes GAL',
      contacto_nombre: 'Alejandro Vargas',
      telefono: '8112345678',
      unidades: '101-250',
      empleados: '4-10',
      urgencia: 'inmediata',
      fuente: 'landing',
      estado: 'nuevo',
    });
  });

  it('la ETIQUETA traducida no pasa: solo el código estable', async () => {
    // "5 a 30 unidades" / "5 to 30 trucks" son la MISMA respuesta escrita
    // distinto según el idioma. Guardar la etiqueta parte el dato en dos.
    nuevoLead();
    await postear({ ...LEAD, unidades: '5 a 30 unidades' });
    expect(llamadas[0].payload.unidades).toBeNull();
  });

  it('un empleados inventado se cae solo y NO tira el lead (mismo criterio que unidades)', async () => {
    nuevoLead();
    await postear({ ...LEAD, empleados: '1000+' });
    expect(llamadas[0].payload.empleados).toBeNull();
    expect(llamadas[0].payload.empresa).toBe('Transportes GAL');
  });

  it('una urgencia inventada se cae sola y NO tira el lead', async () => {
    nuevoLead();
    await postear({ ...LEAD, urgencia: 'urgentisimo' });
    expect(llamadas[0].payload.urgencia).toBeNull();
    expect(llamadas[0].payload.empresa).toBe('Transportes GAL');
  });
});

describe('de dónde vino: el canal se deduce, el detalle se guarda', () => {
  it('un fbclid es ads-meta', async () => {
    nuevoLead();
    await postear({ ...LEAD, atribucion: { fbclid: 'abc123', utm_campaign: 'flotas-mx' } });
    expect(llamadas[0].payload.fuente).toBe('ads-meta');
    expect(llamadas[0].payload.atribucion).toEqual({ fbclid: 'abc123', utm_campaign: 'flotas-mx' });
  });

  it('un gclid es ads-google', async () => {
    nuevoLead();
    await postear({ ...LEAD, atribucion: { gclid: 'xyz' } });
    expect(llamadas[0].payload.fuente).toBe('ads-google');
  });

  it('el click id MANDA sobre el utm_source, que cualquiera escribe a mano', async () => {
    nuevoLead();
    await postear({ ...LEAD, atribucion: { gclid: 'xyz', utm_source: 'facebook' } });
    expect(llamadas[0].payload.fuente).toBe('ads-google');
  });

  it('utm sin click id es "campana", no "ads": decir ads inventaría un gasto', async () => {
    nuevoLead();
    await postear({ ...LEAD, atribucion: { utm_source: 'boletin', utm_medium: 'email' } });
    expect(llamadas[0].payload.fuente).toBe('campana');
  });

  it('las claves desconocidas se tiran: no es un basurero', async () => {
    nuevoLead();
    await postear({ ...LEAD, atribucion: { utm_source: 'meta', password: 'x', ['a'.repeat(50)]: 'y' } });
    expect(llamadas[0].payload.atribucion).toEqual({ utm_source: 'meta' });
  });

  it('sin atribución no se inventa nada', async () => {
    nuevoLead();
    await postear(LEAD);
    expect(llamadas[0].payload.atribucion).toBeNull();
    expect(llamadas[0].payload.fuente).toBe('landing');
  });
});

describe('deduplicar sin destruir', () => {
  it('un DOBLE CLIC (dos POST seguidos, ambos leen vacío) escribe UNA fila, y los dos reciben 200 (B3)', async () => {
    // Sin unique en `prospecto`, la lectura previa no protege de la carrera:
    // los dos leen `[]`. La llave natural en el rateLimit sí.
    nuevoLead(); nuevoLead();
    const [a, b] = await Promise.all([postear(LEAD), postear(LEAD)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(llamadas.filter((l) => l.op === 'insert')).toHaveLength(1);
  });

  it('la llave del doble clic es el envío entero: otra empresa no se bloquea', async () => {
    nuevoLead(); nuevoLead();
    await postear(LEAD);
    await postear({ ...LEAD, empresa: 'Fletes del Norte', correo: 'x@norte.mx' });
    expect(llamadas.filter((l) => l.op === 'insert')).toHaveLength(2);
  });

  it('la llave del doble clic no lleva el correo ni la empresa en claro: a Redis solo va una huella (R3-8)', async () => {
    nuevoLead();
    await postear(LEAD);
    const llaves = [...contadores.keys()];
    const dobleClic = llaves.filter((k) => k.startsWith('lead:envio:'));
    expect(dobleClic, 'la llave en vuelo y la de «ya guardado»').toHaveLength(2);
    for (const k of dobleClic) expect(k).toMatch(/^lead:envio:[0-9a-f]{32}(:guardado)?$/);
    for (const k of llaves) {
      expect(k.toLowerCase(), `llave «${k}»`).not.toContain(String(LEAD.correo).toLowerCase());
      expect(k.toLowerCase(), `llave «${k}»`).not.toContain(String(LEAD.empresa).toLowerCase());
    }
  });

  it('un correo conocido se guarda APARTE, marcado para revisión y ligado al original (F72)', async () => {
    respuestas.push({ data: [{ id: 'p-1', estado: 'negociacion' }], error: null }, { data: null, error: null });
    const r = await postear(LEAD);
    expect(r.status).toBe(200);
    expect(llamadas.map((l) => l.op)).toEqual(['insert']); // nunca update
    expect(llamadas[0].payload).toMatchObject({
      por_revisar: 'repetido', coincide_con: 'p-1', lead_clave: null, estado: 'nuevo', telefono: LEAD.whatsapp,
    });
    expect(String(llamadas[0].payload.notas)).toContain('POR REVISAR');
  });

  it('el correo se guarda y se busca normalizado: «A@GAL.MX» es «a@gal.mx» (F121)', async () => {
    nuevoLead();
    await postear({ ...LEAD, correo: '  A@GAL.MX ' });
    expect(filtros).toContainEqual(['correo_normalizado', 'a@gal.mx']);
    expect(llamadas[0].payload.correo).toBe('a@gal.mx');
  });

  it('otra red que manda antes el mismo correo no ocupa el lugar del envío verdadero (F103)', async () => {
    nuevoLead();
    ipActual = '5.5.5.5';
    await postear({ empresa: 'Cualquiera', correo: LEAD.correo });
    ipActual = '1.2.3.4';
    respuestas.push({ data: [{ id: 'p-ajeno' }], error: null }, { data: null, error: null });
    expect((await postear(LEAD)).status).toBe(200);
    expect(llamadas).toHaveLength(2);
    expect(llamadas[1].payload).toMatchObject({ empresa: LEAD.empresa, telefono: LEAD.whatsapp, coincide_con: 'p-ajeno' });
  });

  it('el reintento tras un 503 se guarda: la llave del doble clic no contesta 200 por algo que nunca se escribió (F103)', async () => {
    respuestas.push({ data: null, error: { message: 'db down' } });
    expect((await postear(LEAD)).status).toBe(503);
    nuevoLead();
    expect((await postear(LEAD)).status).toBe(200);
    expect(llamadas.filter((l) => l.op === 'insert')).toHaveLength(1);
  }, 15_000);

  it('buscar al prospecto pide solo `id`: no depende de columnas que una migración sin correr haría fallar', async () => {
    respuestas.push({ data: [{ id: 'p-1' }], error: null });
    const r = await postear(LEAD);
    expect(r.status).toBe(200);
  });
});

describe('la red de seguridad de la 1061', () => {
  it('sin las columnas de la 1061 el envío repetido se guarda igual y la nota dice que está por revisar', async () => {
    respuestas.push(
      { data: [{ id: 'p-1' }], error: null },
      { data: null, error: { message: "Could not find the 'coincide_con' column of 'prospecto' in the schema cache" } },
      { data: null, error: { message: "Could not find the 'por_revisar' column of 'prospecto' in the schema cache" } },
      { data: null, error: null },
    );
    expect((await postear(LEAD)).status).toBe(200);
    const ultima = llamadas[llamadas.length - 1].payload;
    expect(ultima).not.toHaveProperty('por_revisar');
    expect(String(ultima.notas)).toContain('POR REVISAR');
  });
});

describe('la red de seguridad de la 0137 (y la 0276)', () => {
  it('con las CUATRO columnas ausentes, el lead se salva y lo perdido va a notas', async () => {
    respuestas.push(
      { data: [], error: null },
      { data: null, error: { message: 'column "unidades" of relation "prospecto" does not exist' } },
      { data: null, error: { message: 'column "empleados" of relation "prospecto" does not exist' } },
      { data: null, error: { message: 'column "urgencia" of relation "prospecto" does not exist' } },
      { data: null, error: { message: 'column "atribucion" of relation "prospecto" does not exist' } },
      { data: null, error: null },
    );
    const r = await postear({ ...LEAD, atribucion: { fbclid: 'abc' } });
    expect(r.status).toBe(200);
    const ultima = llamadas[llamadas.length - 1].payload;
    expect(ultima).not.toHaveProperty('unidades');
    expect(ultima).not.toHaveProperty('empleados');
    expect(ultima).not.toHaveProperty('urgencia');
    expect(ultima).not.toHaveProperty('atribucion');
    expect(String(ultima.notas)).toContain('101-250');
    expect(String(ultima.notas)).toContain('4-10');
    expect(String(ultima.notas)).toContain('inmediata');
    // El canal NO se pierde: vive en `fuente`, que existe desde la 0105.
    expect(ultima.fuente).toBe('ads-meta');
  });

  it('reconoce la redacción de PostgREST, que es la que sale en un INSERT real', async () => {
    // Esta prueba existe porque en producción se perdió un lead: la ruta solo
    // sabía el texto de Postgres («column prospecto.x does not exist»), y el
    // INSERT lo contesta PostgREST con otra redacción. Es el mensaje LITERAL
    // que devolvió la base el 18-ago-2026.
    respuestas.push(
      { data: [], error: null },
      { data: null, error: { message: "Could not find the 'urgencia' column of 'prospecto' in the schema cache" } },
      { data: null, error: null },
    );
    const r = await postear({ ...LEAD, unidades: '' });
    expect(r.status).toBe(200);
    expect(llamadas).toHaveLength(2);
    expect(llamadas[1].payload).not.toHaveProperty('urgencia');
    expect(String(llamadas[1].payload.notas)).toContain('inmediata');
  });

  it('si lo que falta NO es de la 0137, GRITA: la tabla no es la que se cree', async () => {
    respuestas.push(
      { data: [], error: null },
      { data: null, error: { message: 'column "empresa" of relation "prospecto" does not exist' } },
    );
    const r = await postear(LEAD);
    expect(r.status).toBe(503);
    expect(llamadas).toHaveLength(1); // …pero no se reintentó una fila coja
  });
});

describe('el lead nunca falla en silencio', () => {
  it('si la base falla, contesta 503 y obliga a mostrar reintento/fallback', async () => {
    respuestas.push({ data: null, error: { message: 'db down' } });
    const r = await postear(LEAD);
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({ ok: false, accepted: false, retryable: true });
  });

  it('sin empresa es un payload inválido y no se escribe nada', async () => {
    const r = await postear({ ...LEAD, empresa: '   ' });
    expect(r.status).toBe(400);
    expect(llamadas).toHaveLength(0);
  });

  it('un JSON roto sí es 400: eso es el formulario mal armado', async () => {
    expect((await postear('{roto')).status).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA PROD (22-ago-2026) · SEG-2, y escaneo Claude Security (2-dic-2026) · F20 — un formulario público no
// escribe sobre un prospecto que ya existe.
//
// Este endpoint no tiene sesión: bastaba acertarle al correo de un prospecto (o al nombre de su empresa) para llegar a su
// fila. SEG-2 lo dejó en «solo rellena huecos y anota lo distinto en `notas`»; no alcanzó: rellenar un hueco es dejar que un
// anónimo escriba el teléfono AL QUE LLAMA EL VENDEDOR, y la nota «sin verificar» se anteponía a las notas del vendedor y las
// recortaba a 4,000 caracteres (unas cuantas peticiones bastaban para borrarlas).
//
// La regla de ahora: una petición pública solo CREA filas. Al prospecto que existe no se le toca; el envío queda aparte, por
// revisar (F72: antes se tiraba con un 200), y contesta lo mismo que un alta (sin oráculo de «¿este correo ya está en el CRM?»).
// ═══════════════════════════════════════════════════════════════════════════
describe('F20 — un lead público solo CREA filas; al prospecto que existe no se le toca', () => {
  /** Un prospecto que YA tiene todo, como el que viene del censo o el que un vendedor ya trabajó. */
  const YA_TIENE = {
    id: 'p-1', estado: 'negociacion', empresa: 'Transportes GAL',
    contacto_nombre: 'Alejandro Vargas', correo: 'a@gal.mx',
    telefono: '9991112233', unidades: '11-50', urgencia: 'explorando',
    atribucion: { utm_source: 'censo' }, notas: 'Habló Javier el martes: pide propuesta.',
  };

  it('NO le escribe nada al prospecto en negociación: ni teléfono, ni empresa, ni contacto, ni notas, ni updated_at', async () => {
    respuestas.push({ data: [YA_TIENE], error: null });
    const r = await postear({
      ...LEAD, whatsapp: '5500000000', empresa: 'Otra Cosa SA', nombre: 'Quien', apellido: 'Sea',
      unidades: '250+', empleados: '30+', urgencia: 'inmediata', atribucion: { fbclid: 'z' },
    });
    expect(r.status).toBe(200);
    expect(llamadas.map((l) => l.op), 'ningún update; el envío va en su propia fila').toEqual(['insert']);
    expect(llamadas[0].payload).toMatchObject({ por_revisar: 'repetido', coincide_con: 'p-1' });
  });

  it('un HUECO tampoco se rellena: antes el anónimo escribía el teléfono al que llama el vendedor', async () => {
    respuestas.push({ data: [{ ...YA_TIENE, telefono: null, unidades: '' }], error: null });
    await postear(LEAD);
    expect(llamadas.map((l) => l.op)).toEqual(['insert']);
  });

  it('reenviar el formulario una y otra vez no toca las notas del vendedor (0 updates en 6 reenvíos)', async () => {
    for (let i = 0; i < 6; i++) {
      contadores.clear(); // pasa el tiempo: ni el doble clic ni los topes por IP son lo que se prueba aquí
      respuestas.push({ data: [YA_TIENE], error: null });
      await postear({ ...LEAD, whatsapp: `55000000${i}0`, empresa: `Otra ${i}` });
    }
    expect(llamadas.filter((l) => l.op === 'update')).toEqual([]);
  });

  it('sin correo, un lead con el nombre de una empresa que ya existe tampoco la toca', async () => {
    respuestas.push({ data: [YA_TIENE], error: null });
    const r = await postear({ ...LEAD, correo: undefined, whatsapp: '5500000000' });
    expect(r.status).toBe(200);
    expect(llamadas.map((l) => l.op)).toEqual(['insert']);
    expect(llamadas[0].payload).toMatchObject({ por_revisar: 'empresa_repetida', coincide_con: 'p-1' });
  });

  it('la respuesta de un alta y la de un prospecto que YA existe son IDÉNTICAS (sin oráculo de existencia)', async () => {
    nuevoLead();
    const alta = await postear(LEAD);
    const cuerpoAlta = await alta.json();

    contadores.clear(); llamadas.length = 0; respuestas.length = 0;
    respuestas.push({ data: [YA_TIENE], error: null });
    const existente = await postear(LEAD);

    expect(existente.status).toBe(alta.status);
    expect(await existente.json()).toEqual(cuerpoAlta);
    expect(existente.headers.get('Access-Control-Allow-Origin')).toBe(alta.headers.get('Access-Control-Allow-Origin'));
  });

  it('queda constancia en el log de que llegó un lead sobre un prospecto existente', async () => {
    respuestas.push({ data: [YA_TIENE], error: null });
    await postear(LEAD);
    expect(logger.info).toHaveBeenCalledWith('lead.por_revisar', expect.objectContaining({ empresa: 'Transportes GAL', motivo: 'repetido' }));
  });

  it('la carrera entre dos instancias la gana el índice único de la base: este envío se guarda aparte, sin update', async () => {
    respuestas.push(
      { data: [], error: null }, // las dos instancias leyeron vacío…
      { data: null, error: { message: 'duplicate key value violates unique constraint "prospecto_lead_clave_unica"' } }, // …y la otra ya insertó
    );
    const r = await postear(LEAD);
    expect(r.status).toBe(200);
    expect(llamadas.map((l) => l.op)).toEqual(['insert', 'insert']);
    expect(llamadas[1].payload).toMatchObject({ por_revisar: 'repetido', lead_clave: null });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Escaneo Claude Security (2-dic-2026) · F1 — una petición anónima no puede agotar el cupo GLOBAL diario de altas.
//
// El tope global (200 altas / 24 h, C33) lo cobraba cualquier petición que llegara a insertar: una sola IP, con empresas
// inventadas, lo llenaba a 10 por minuto en ~20 minutos y NINGÚN visitante real volvía a darse de alta durante 24 horas.
// Ahora el cupo lo cobra solo quien pasó validación, deduplicación y el presupuesto DIARIO de su IP.
// ═══════════════════════════════════════════════════════════════════════════
describe('F1 — el cupo global diario de altas no se gasta desde una sola IP', () => {
  const inserts = () => llamadas.filter((l) => l.op === 'insert').length;

  it('una IP que manda empresas inventadas minuto tras minuto gasta como MUCHO su presupuesto diario del cupo global', async () => {
    // 30 minutos × el tope por minuto de la IP = 300 intentos, más que el cupo global entero (200).
    for (let minuto = 0; minuto < 30; minuto++) {
      contadores.delete(`lead:${ipActual}`); // pasa un minuto: se reinicia el tope por minuto de la IP
      for (let i = 0; i < LEADS_POR_IP_MIN; i++) {
        respuestas.length = 0;
        nuevoLead();
        await postear({ empresa: `Empresa Inventada ${minuto}-${i}`, correo: `inventado${minuto}-${i}@falso.test` });
      }
    }
    expect(inserts()).toBeLessThanOrEqual(ALTAS_POR_IP_DIA);
    expect(contadores.get(LLAVE_TOPE_ALTAS) ?? 0).toBeLessThanOrEqual(ALTAS_POR_IP_DIA);
  });

  it('…y después del ataque un visitante legítimo desde OTRA IP sigue pudiendo darse de alta', async () => {
    for (let minuto = 0; minuto < 30; minuto++) {
      contadores.delete(`lead:${ipActual}`);
      for (let i = 0; i < LEADS_POR_IP_MIN; i++) {
        respuestas.length = 0;
        nuevoLead();
        await postear({ empresa: `Empresa Inventada ${minuto}-${i}`, correo: `inventado${minuto}-${i}@falso.test` });
      }
    }
    const antes = inserts();

    ipActual = '9.9.9.9';
    respuestas.length = 0;
    nuevoLead();
    const r = await postear({ ...LEAD, empresa: 'Transportes Reales', correo: 'real@transportes.mx' });
    expect(r.status).toBe(200);
    expect(inserts()).toBe(antes + 1);
  });

  it('una IP con el presupuesto diario agotado recibe 429, no llega a la búsqueda y no toca el cupo global', async () => {
    contadores.set(llaveIpDiaLead('1.2.3.4'), ALTAS_POR_IP_DIA);
    respuestas.push({ data: [], error: null });
    const r = await postear(LEAD);
    expect(r.status).toBe(429);
    expect(llamadas).toEqual([]);
    expect(respuestas, 'la búsqueda no se hizo').toHaveLength(1);
    expect(contadores.get(LLAVE_TOPE_ALTAS) ?? 0).toBe(0);
  });

  it('el cupo global NO lo gasta una petición inválida, un doble clic ni un prospecto que ya existía', async () => {
    await postear({ ...LEAD, empresa: '   ' }); // 400
    expect(contadores.get(LLAVE_TOPE_ALTAS) ?? 0).toBe(0);

    nuevoLead(); nuevoLead();
    await Promise.all([postear(LEAD), postear(LEAD)]); // un doble clic: una sola escritura
    expect(contadores.get(LLAVE_TOPE_ALTAS)).toBe(1);

    respuestas.length = 0; contadores.clear();
    respuestas.push({ data: [{ id: 'p-1' }], error: null }); // ya existía
    await postear(LEAD);
    expect(contadores.get(LLAVE_TOPE_ALTAS) ?? 0).toBe(0);
  });

  it('el cupo global SÍ lo cobra el alta nueva que va a insertar', async () => {
    nuevoLead();
    await postear(LEAD);
    expect(contadores.get(LLAVE_TOPE_ALTAS)).toBe(1);
  });

  describe('sin oráculo de existencia: «¿este correo ya está en el CRM?» no se puede preguntar a golpes de 429', () => {
    const EXISTE = { id: 'p-1', estado: 'negociacion' };

    it('con el presupuesto diario de la IP agotado, un correo que existe y uno que no reciben EXACTAMENTE lo mismo', async () => {
      contadores.set(llaveIpDiaLead('1.2.3.4'), ALTAS_POR_IP_DIA);
      respuestas.push({ data: [EXISTE], error: null });
      const existente = await postear(LEAD);
      const nuevo = await postear({ ...LEAD, empresa: 'Nadie SA', correo: 'nadie@nadie.mx' });
      expect(existente.status).toBe(429);
      expect(nuevo.status).toBe(existente.status);
      expect(await nuevo.json()).toEqual(await existente.json());
    });

    it('con el cupo global lleno, un correo que existe y uno que no reciben EXACTAMENTE lo mismo', async () => {
      contadores.set(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA);
      respuestas.push({ data: [EXISTE], error: null }, { data: null, error: null });
      const existente = await postear(LEAD);
      const nuevo = await postear({ ...LEAD, empresa: 'Nadie SA', correo: 'nadie@nadie.mx' });
      // F77: el cupo lleno ya no rechaza; los dos se guardan, marcados.
      expect(existente.status).toBe(200);
      expect(nuevo.status).toBe(existente.status);
      expect(await nuevo.json()).toEqual(await existente.json());
      expect(llamadas.map((l) => l.payload.por_revisar)).toEqual(['repetido', 'sobre_cupo']);
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Escaneo Claude Security (2-dic-2026) · F29 — el correo que escribe un anónimo se guarda solo si tiene forma de correo.
// Va a `prospecto.correo` y de ahí a un `mailto:` del CRM: `a@x.com?bcc=otro%40evil&body=…` no es un correo, son cabeceras.
// ═══════════════════════════════════════════════════════════════════════════
describe('F29 — el correo de un formulario público', () => {
  it.each([
    'a@gal.mx?bcc=atacante%40evil.example',
    'a@gal.mx&cc=x@evil.example&body=hola',
    'a@gal.mx?subject=Pague aqui',
    'a@gal.mx#frag',
    'a b@gal.mx',
    'a@gal.mx,otro@evil.example',
    '<a@gal.mx>',
    'javascript:alert(1)@gal.mx',
  ])('con %j el lead ENTRA igual (por la empresa) pero sin ese correo', async (malo) => {
    nuevoLead();
    const r = await postear({ ...LEAD, correo: malo });
    expect(r.status).toBe(200);
    expect(llamadas[0].op).toBe('insert');
    expect(llamadas[0].payload.correo).toBeNull();
    expect(llamadas[0].payload.empresa).toBe('Transportes GAL');
    expect(llamadas[0].payload.lead_clave).toBe('empresa:transportes gal');
    // N-3: es un formulario público y anónimo: queda constancia a nivel `info`, NO como `warn` (que se replica a Sentry y lo inflaría quien rote IPs).
    expect(logger.info).toHaveBeenCalledWith('lead.correo_descartado', expect.any(Object));
    expect(logger.warn).not.toHaveBeenCalledWith('lead.correo_descartado', expect.anything());
  });

  it.each(['a@gal.mx', 'ana.perez+demo@transportes-gal.com.mx', "o'brien@gal.mx", 'josé@gal.mx'])(
    'un correo normal (%s) se guarda tal cual',
    async (bueno) => {
      nuevoLead();
      await postear({ ...LEAD, correo: bueno });
      expect(llamadas[0].payload.correo).toBe(bueno);
      expect(llamadas[0].payload.lead_clave).toContain('correo:');
    },
  );
});
