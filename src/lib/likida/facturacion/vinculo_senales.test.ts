import { describe, it, expect, vi } from 'vitest';
import {
  pantallaDeLogin, clasificarFallo, recortarEstadoAlPortal, unirEstados,
} from './vinculo_senales';
import type { InventarioPagina } from './adaptadores/playwright_base';

vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// ═══════════════════════════════════════════════════════════════════════════
// LAS SEÑALES DEL VÍNCULO. Lo que se fija aquí:
//
//   · qué cuenta como "el portal me sacó" y qué no (un password OCULTO no
//     cuenta: Megasur trae uno en su formulario y contarlo diría «login» en
//     pantallas donde no lo hay);
//   · que «se venció la sesión» y «nunca la vinculaste» se separen por si el
//     lote ARRANCÓ con sesión — son dos mensajes distintos para la persona;
//   · que «el portal cambió» NO se confunda con ninguna de las dos: ahí no
//     hay nada que re-vincular y el arreglo es de Likida;
//   · que las cookies de un portal no acaben guardadas en la fila de otro.
// ═══════════════════════════════════════════════════════════════════════════

const INV = (p: Partial<InventarioPagina> = {}): InventarioPagina => ({
  url: 'https://facturacion.lagas.com.mx/tickets',
  titulo: 'Facturación',
  campos: [{ tag: 'input', type: 'text', id: 'folio', name: 'folio', placeholder: '', etiqueta: 'Folio', visible: true, opciones: [] }],
  botones: [{ tag: 'button', id: 'buscar', name: '', texto: 'Buscar', visible: true }],
  captcha: [],
  texto: 'Facturación electrónica',
  ...p,
});

const PASSWORD = { tag: 'input', type: 'password', id: 'Password', name: 'Password', placeholder: '', etiqueta: 'Contraseña', visible: true, opciones: [] };

describe('pantallaDeLogin', () => {
  it('estando dentro no ve nada — y eso es lo que no puede fallar', () => {
    expect(pantallaDeLogin(INV())).toBeNull();
  });

  it('un campo de contraseña VISIBLE es la señal fuerte, y nombra el campo', () => {
    const r = pantallaDeLogin(INV({ campos: [PASSWORD] }));
    expect(r).toMatch(/contraseña/i);
    expect(r).toContain('Password');
  });

  it('un password OCULTO no cuenta: Megasur trae uno y NO es su pantalla de entrar', () => {
    // Pre-vuelo del 20-ago-2026: el formulario de facturación de Megasur trae
    // un password oculto. Contarlo mandaría a re-vincular en cada corrida.
    const oculto = { ...PASSWORD, visible: false };
    expect(pantallaDeLogin(INV({ campos: [oculto] }))).toBeNull();
  });

  it('la dirección basta aunque el campo todavía no haya renderizado', () => {
    const r = pantallaDeLogin(INV({ url: 'http://megasur.com.mx:8029/Account/Login' }));
    expect(r).toMatch(/pantalla de entrar/i);
  });

  it('una URL que solo CONTIENE la palabra no dispara (facturacion.com/loginguide)', () => {
    expect(pantallaDeLogin(INV({ url: 'https://x.mx/loginguide/ayuda' }))).toBeNull();
  });

  it('la seña de estar dentro, ausente, es la tercera señal — y solo si se declara', () => {
    const inv = INV();
    expect(pantallaDeLogin(inv, 'Cerrar sesión')).toMatch(/seña de estar dentro/i);
    expect(pantallaDeLogin(inv), 'sin seña declarada, esta señal no existe').toBeNull();
  });

  it('…y presente, no dispara: se busca en texto, botones y campos', () => {
    expect(pantallaDeLogin(INV({ texto: 'Hola, TRANSPORTES SA · Cerrar sesión' }), 'Cerrar sesión')).toBeNull();
    expect(pantallaDeLogin(INV({ botones: [{ tag: 'a', id: 'salir', name: '', texto: 'Cerrar sesión', visible: true }] }), 'salir')).toBeNull();
  });
});

describe('clasificarFallo', () => {
  it('login SIN sesión guardada = nunca se vinculó', () => {
    const f = clasificarFallo({ loginVisto: 'campo de contraseña', arrancoConSesion: false });
    expect(f?.clase).toBe('requiere_vinculacion');
    expect(f?.queHacer).toMatch(/no teclea contraseñas/i);
  });

  it('login CON sesión guardada = se venció, y el mensaje lo dice', () => {
    const f = clasificarFallo({ loginVisto: 'campo de contraseña', arrancoConSesion: true });
    expect(f?.clase).toBe('sesion_caducada');
    expect(f?.queHacer).toMatch(/ya no sirve/i);
  });

  it('dentro pero sin los selectores del mapeo = EL PORTAL CAMBIÓ, y es problema nuestro', () => {
    const f = clasificarFallo({ loginVisto: null, arrancoConSesion: true, selectoresFaltantes: ['#rfc', '#uso'] });
    expect(f?.clase).toBe('portal_cambio');
    expect(f?.evidencia).toContain('#rfc');
    expect(f?.queHacer, 'mandar a re-vincular aquí sería mandarla a un login que ya funciona')
      .toMatch(/NO SE ARREGLA VOLVIENDO A ENTRAR/);
  });

  it('el orden importa: si estamos en el login, los selectores que faltan NO son "el portal cambió"', () => {
    // En la pantalla de entrar faltan TODOS los selectores del formulario. Sin
    // esta precedencia, cada caducidad se reportaría como un bug de mapeo.
    const f = clasificarFallo({ loginVisto: 'campo de contraseña', arrancoConSesion: true, selectoresFaltantes: ['#rfc'] });
    expect(f?.clase).toBe('sesion_caducada');
  });

  it('dentro y con todo en su sitio: no pasó nada', () => {
    expect(clasificarFallo({ loginVisto: null, arrancoConSesion: true })).toBeNull();
    expect(clasificarFallo({ loginVisto: null, arrancoConSesion: false, selectoresFaltantes: [] })).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════

const cookie = (name: string, domain: string, path = '/') => ({ name, value: 'x', domain, path });

describe('recortarEstadoAlPortal', () => {
  const estado = JSON.stringify({
    cookies: [
      cookie('ASP.NET_SessionId', 'megasur.com.mx'),
      cookie('lg_session', '.lagas.com.mx'),
      cookie('otra', 'facturacion.lagas.com.mx'),
    ],
    origins: [
      { origin: 'https://facturacion.lagas.com.mx', localStorage: [{ name: 'u', value: '1' }] },
      { origin: 'http://megasur.com.mx:8029', localStorage: [] },
    ],
  });

  it('se queda SOLO con lo del portal pedido — dominio con punto y sin punto', () => {
    const r = JSON.parse(recortarEstadoAlPortal(estado, 'https://facturacion.lagas.com.mx/')!);
    expect(r.cookies.map((c: { name: string }) => c.name).sort()).toEqual(['lg_session', 'otra']);
    expect(r.origins).toHaveLength(1);
  });

  it('y la fila del otro portal no se lleva nada ajeno', () => {
    const r = JSON.parse(recortarEstadoAlPortal(estado, 'http://megasur.com.mx:8029/')!);
    expect(r.cookies.map((c: { name: string }) => c.name)).toEqual(['ASP.NET_SessionId']);
  });

  it('sin nada del portal devuelve null: guardar una bolsa vacía diría «vinculado» sobre nada', () => {
    expect(recortarEstadoAlPortal(estado, 'https://otro.mx/')).toBeNull();
  });

  it('un JSON roto o una URL que no es URL devuelven null, no lanzan', () => {
    expect(recortarEstadoAlPortal('{no json', 'https://x.mx/')).toBeNull();
    expect(recortarEstadoAlPortal(estado, 'no-una-url')).toBeNull();
    expect(recortarEstadoAlPortal(JSON.stringify({ cookies: 'x' }), 'https://x.mx/')).toBeNull();
  });
});

describe('unirEstados', () => {
  it('junta las cookies de varios portales en una sola bolsa', () => {
    const a = JSON.stringify({ cookies: [cookie('a', 'uno.mx')], origins: [{ origin: 'https://uno.mx' }] });
    const b = JSON.stringify({ cookies: [cookie('b', 'dos.mx')], origins: [] });
    const r = JSON.parse(unirEstados([a, b])!);
    expect(r.cookies).toHaveLength(2);
    expect(r.origins).toHaveLength(1);
  });

  it('la misma cookie dos veces no se duplica, y gana la última', () => {
    const vieja = JSON.stringify({ cookies: [{ ...cookie('s', 'uno.mx'), value: 'vieja' }], origins: [] });
    const nueva = JSON.stringify({ cookies: [{ ...cookie('s', 'uno.mx'), value: 'nueva' }], origins: [] });
    const r = JSON.parse(unirEstados([vieja, nueva])!);
    expect(r.cookies).toHaveLength(1);
    expect(r.cookies[0].value).toBe('nueva');
  });

  it('una sesión corrupta se salta y NO deja sin las suyas a los demás portales', () => {
    const bueno = JSON.stringify({ cookies: [cookie('a', 'uno.mx')], origins: [] });
    const r = JSON.parse(unirEstados(['{roto', bueno])!);
    expect(r.cookies).toHaveLength(1);
  });

  it('sin nada que unir devuelve null (no un objeto vacío que parezca sesión)', () => {
    expect(unirEstados([])).toBeNull();
    expect(unirEstados([JSON.stringify({ cookies: [], origins: [] })])).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F11 (escaneo de seguridad del 2-dic-2026): recortar por DOMINIO no bastaba.
//
// Una cookie del dominio del portal pero con la forma rota (`name` que no es
// texto, `expires` fuera de rango, `sameSite` inventado, `path` vacío…) pasaba el
// filtro, se guardaba cifrada y, en la corrida siguiente, Playwright la rechazaba
// al crear el contexto. Ese fallo ocurre ANTES de que el cuerpo del lote corra:
// el cron lo leía como «Chromium no arrancó» y dejaba sin intentar a TODAS las
// flotas que venían después — y como la fila rota seguía guardada, se repetía en
// cada corrida. La forma se valida AL GUARDAR y AL RESTAURAR.
// ═══════════════════════════════════════════════════════════════════════════
describe('F11 · la FORMA de lo que se guarda y se restaura', () => {
  const PORTAL = 'https://facturacion.lagas.com.mx/';
  const buena = { name: 'lg_session', value: 'abc', domain: '.lagas.com.mx', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' };
  const bolsa = (cookies: unknown[], origins: unknown[] = []) => JSON.stringify({ cookies, origins });
  const nombres = (estado: string | null) => (JSON.parse(estado!) as { cookies: Array<{ name: string }> }).cookies.map((c) => c.name);

  /** Cookies del dominio del portal que Playwright (o Chromium al fijarlas) rechaza. */
  const ROTAS: Array<[string, Record<string, unknown>]> = [
    ['un name que no es texto', { ...buena, name: 42 }],
    ['sin value', { ...buena, value: undefined }],
    ['un value null', { ...buena, value: null }],
    ['un path vacío', { ...buena, path: '' }],
    ['un path sin barra inicial', { ...buena, path: 'sin-barra' }],
    ['un expires que no es número', { ...buena, expires: 'mañana' }],
    ['un expires null', { ...buena, expires: null }],
    ['un expires negativo distinto de -1', { ...buena, expires: -5 }],
    ['un expires más allá del año 9999', { ...buena, expires: 253_402_300_800 }],
    ['un httpOnly que no es booleano', { ...buena, httpOnly: 'sí' }],
    ['un secure que no es booleano', { ...buena, secure: 1 }],
    ['un sameSite inventado', { ...buena, sameSite: 'Cualquiera' }],
    ['SameSite=None sin Secure', { ...buena, sameSite: 'None', secure: false }],
    ['el prefijo __Secure- sin Secure', { ...buena, name: '__Secure-sid', secure: false }],
    ['el prefijo __Host- con un path distinto de /', { ...buena, name: '__Host-sid', path: '/app' }],
    ['un name con «;»', { ...buena, name: 'a;b' }],
    ['un name con «=»', { ...buena, name: 'a=b' }],
    ['un value con salto de línea', { ...buena, value: 'a\r\nSet-Cookie: x=y' }],
    ['un nombre más un valor de más de 4 KB', { ...buena, value: 'x'.repeat(5_000) }],
    ['un partitionKey que no es texto', { ...buena, partitionKey: 5 }],
  ];

  it.each(ROTAS)('AL GUARDAR: descarta la cookie con %s y conserva la buena', (_caso, rota) => {
    const r = recortarEstadoAlPortal(bolsa([rota, { ...buena, name: 'sana' }]), PORTAL);
    expect(nombres(r)).toEqual(['sana']);
  });

  it.each(ROTAS)('AL RESTAURAR: una fila ya guardada con %s no llega al navegador', (_caso, rota) => {
    const r = unirEstados([bolsa([rota, { ...buena, name: 'sana' }])]);
    expect(nombres(r)).toEqual(['sana']);
  });

  it('entradas que ni siquiera son objetos (null, texto, arreglo) se descartan sin lanzar', () => {
    const r = recortarEstadoAlPortal(bolsa([null, 'galleta', [], 7, { ...buena, name: 'sana' }]), PORTAL);
    expect(nombres(r)).toEqual(['sana']);
    expect(nombres(unirEstados([bolsa([null, 'galleta', [], 7, { ...buena, name: 'sana' }])]))).toEqual(['sana']);
  });

  it('un expires infinito (1e999 parsea a Infinity) se descarta', () => {
    const crudo = `{"cookies":[{"name":"inf","value":"1","domain":"lagas.com.mx","path":"/","expires":1e999},{"name":"sana","value":"1","domain":"lagas.com.mx","path":"/"}],"origins":[]}`;
    expect(nombres(recortarEstadoAlPortal(crudo, PORTAL))).toEqual(['sana']);
    expect(nombres(unirEstados([crudo]))).toEqual(['sana']);
  });

  it('si TODAS las cookies del portal están rotas devuelve null: no se guarda una bolsa que diga «vinculado» sobre nada', () => {
    expect(recortarEstadoAlPortal(bolsa([{ ...buena, path: '' }, { ...buena, name: 7 }]), PORTAL)).toBeNull();
    expect(unirEstados([bolsa([{ ...buena, path: '' }])])).toBeNull();
  });

  it('un JSON que es `null`, un arreglo o un número no lanza: devuelve null y la unión sigue con las demás', () => {
    for (const crudo of ['null', '[]', '7', '"x"']) {
      expect(recortarEstadoAlPortal(crudo, PORTAL), crudo).toBeNull();
    }
    const sana = bolsa([{ ...buena, name: 'sana' }]);
    expect(nombres(unirEstados(['null', '[]', sana]))).toEqual(['sana']);
  });

  it('solo viajan los campos que Playwright conoce: nada ajeno llega al cofre ni al navegador', () => {
    const conAjenos = { ...buena, name: 'con_ajenos', extra: 'ajeno', url: 'https://otro.example/', ['__proto__']: { admin: true } };
    const r = JSON.parse(recortarEstadoAlPortal(bolsa([conAjenos]), PORTAL)!) as { cookies: Array<Record<string, unknown>> };
    expect(Object.keys(r.cookies[0]).sort()).toEqual(['domain', 'expires', 'httpOnly', 'name', 'path', 'sameSite', 'secure', 'value']);
    const u = JSON.parse(unirEstados([bolsa([conAjenos])])!) as { cookies: Array<Record<string, unknown>> };
    expect(Object.keys(u.cookies[0]).sort()).toEqual(['domain', 'expires', 'httpOnly', 'name', 'path', 'sameSite', 'secure', 'value']);
  });

  it('LO LEGÍTIMO sobrevive idéntico: lo que Playwright exporta de un portal real no se toca', () => {
    const legitimas = [
      { name: 'ASP.NET_SessionId', value: 'a1b2c3d4e5', domain: 'facturacion.lagas.com.mx', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' },
      { name: '.ASPXAUTH', value: 'ABCDEF0123456789', domain: 'facturacion.lagas.com.mx', path: '/', expires: 1_893_456_000.5, httpOnly: true, secure: true, sameSite: 'None' },
      { name: '__RequestVerificationToken', value: 'Zm9v-_YmFy=', domain: '.lagas.com.mx', path: '/Capufe/', expires: -1, httpOnly: false, secure: false, sameSite: 'Strict' },
      { name: '__Secure-id', value: 'a "b" %20 c=d', domain: 'lagas.com.mx', path: '/', expires: -1, httpOnly: false, secure: true, sameSite: 'Lax' },
      { name: '__Host-sid', value: 'ñandú', domain: 'facturacion.lagas.com.mx', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' },
      { name: 'sin_opcionales', value: '1', domain: 'lagas.com.mx', path: '/' },
    ];
    const guardado = JSON.parse(recortarEstadoAlPortal(bolsa(legitimas), PORTAL)!) as { cookies: unknown[] };
    expect(guardado.cookies).toEqual(legitimas);
    const restaurado = JSON.parse(unirEstados([bolsa(legitimas)])!) as { cookies: unknown[] };
    expect(restaurado.cookies).toEqual(legitimas);
  });

  describe('los orígenes (localStorage)', () => {
    it('un origen SIN `localStorage` sale con [] — Playwright lo exige y rechaza el contexto si falta', () => {
      const origen = { origin: 'https://facturacion.lagas.com.mx' };
      const guardado = JSON.parse(recortarEstadoAlPortal(bolsa([buena], [origen]), PORTAL)!) as { origins: unknown[] };
      expect(guardado.origins).toEqual([{ origin: 'https://facturacion.lagas.com.mx', localStorage: [] }]);
      const restaurado = JSON.parse(unirEstados([bolsa([buena], [origen])])!) as { origins: unknown[] };
      expect(restaurado.origins).toEqual([{ origin: 'https://facturacion.lagas.com.mx', localStorage: [] }]);
    });

    it('las entradas de localStorage rotas se descartan y las sanas se conservan idénticas', () => {
      const origen = {
        origin: 'https://facturacion.lagas.com.mx',
        localStorage: [{ name: 'u', value: '1' }, { name: 5, value: 'x' }, { name: 'k' }, null, 'texto', { name: 'v', value: 'dos' }],
      };
      const restaurado = JSON.parse(unirEstados([bolsa([buena], [origen])])!) as { origins: unknown[] };
      expect(restaurado.origins).toEqual([{ origin: 'https://facturacion.lagas.com.mx', localStorage: [{ name: 'u', value: '1' }, { name: 'v', value: 'dos' }] }]);
    });

    it('un origen que no es una URL http(s) se descarta', () => {
      const malos = [{ origin: 'javascript:alert(1)', localStorage: [] }, { origin: 'no-es-url', localStorage: [] }, { origin: 7, localStorage: [] }, null];
      const r = JSON.parse(unirEstados([bolsa([buena], [...malos, { origin: 'https://uno.mx', localStorage: [] }])])!) as { origins: Array<{ origin: string }> };
      expect(r.origins.map((o) => o.origin)).toEqual(['https://uno.mx']);
    });
  });
});
