import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Aislamiento del portal (1045) sobre una base en memoria que aplica DE VERDAD los filtros de cada consulta: si a una lectura le falta el
// `eq` de la flota o del RFC, aquí aparece la fila ajena. La función SQL se imita con las mismas reglas que prueba 1045_portal_proveedor.sql.

type Fila = Record<string, unknown>;
const { bd, correos } = vi.hoisted(() => ({ bd: {} as Record<string, Array<Record<string, unknown>>>, correos: [] as Array<{ para: string; correo: { codigo?: string; boton?: { href: string } } }> }));
let caida = false;
let serie = 0;

const like = (v: unknown, p: string) => typeof v === 'string' && v.startsWith(p.replace(/%$/, ''));
function consulta(tabla: string) {
  const filtros: Array<(f: Fila) => boolean> = [];
  let accion: 'leer' | 'insertar' | 'cambiar' | 'borrar' = 'leer';
  let valores: Fila = {};
  let tope = Infinity;
  const q: Record<string, unknown> = {};
  const con = (f: (x: Fila) => boolean) => { filtros.push(f); return q; };
  Object.assign(q, {
    select: () => q, order: () => q,
    limit: (n: number) => { tope = n; return q; },
    insert: (v: Fila) => { accion = 'insertar'; valores = v; return q; },
    update: (v: Fila) => { accion = 'cambiar'; valores = v; return q; },
    delete: () => { accion = 'borrar'; return q; },
    eq: (c: string, v: unknown) => con((f) => f[c] === v),
    is: (c: string, v: unknown) => con((f) => (f[c] ?? null) === v),
    not: (c: string, _o: string, v: unknown) => con((f) => (f[c] ?? null) !== v),
    gt: (c: string, v: string) => con((f) => String(f[c]) > v),
    lt: (c: string, v: string) => con((f) => String(f[c]) < v),
    like: (c: string, p: string) => con((f) => like(f[c], p)),
    then: (ok: (r: unknown) => unknown) => {
      if (caida) return Promise.resolve({ data: null, error: { message: 'base caída' } }).then(ok);
      const filas = (bd[tabla] ??= []);
      if (accion === 'insertar') {
        if (tabla === 'proveedor_acceso' && filas.some((f) => !f.revocado_en && f.tenant_id === valores.tenant_id && f.rfc === valores.rfc && f.correo === valores.correo)) {
          return Promise.resolve({ data: null, error: { code: '23505', message: 'dup' } }).then(ok);
        }
        const nueva = { id: `${tabla}-${++serie}`, creado_en: new Date(Date.now() + serie).toISOString(), ...valores };
        filas.push(nueva);
        return Promise.resolve({ data: [nueva], error: null }).then(ok);
      }
      const hallan = filas.filter((f) => filtros.every((g) => g(f))).slice(0, tope);
      if (accion === 'cambiar') hallan.forEach((f) => Object.assign(f, valores));
      if (accion === 'borrar') bd[tabla] = filas.filter((f) => !hallan.includes(f));
      return Promise.resolve({ data: hallan.map((f) => ({ ...f })), error: null }).then(ok);
    },
  });
  return q;
}
async function verificar(p: Record<string, string>) {
  const vivos = (bd.proveedor_acceso ?? []).filter((a) => a.correo === p.p_correo && !a.revocado_en && a.activado_en);
  const k = (bd.proveedor_codigo ?? []).filter((c) => vivos.some((a) => a.id === c.acceso_id)).at(-1);
  if (!k || k.usado_en || String(k.expira_en) <= new Date().toISOString() || Number(k.intentos ?? 0) >= 5) return { data: [], error: null };
  if (k.codigo_hash !== p.p_codigo_hash) { k.intentos = Number(k.intentos ?? 0) + 1; return { data: [], error: null }; }
  k.usado_en = new Date().toISOString();
  (bd.proveedor_sesion ??= []).push({ id: `s-${++serie}`, tenant_id: k.tenant_id, acceso_id: k.acceso_id, token_hash: p.p_sesion_hash, expira_en: p.p_sesion_expira });
  return { data: [{ acceso_id: k.acceso_id, tenant_id: k.tenant_id }], error: null };
}

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: consulta, rpc: (_n: string, p: Record<string, string>) => verificar(p) }) }));
vi.mock('@/lib/correo/enviar', () => ({ enviarCorreo: async (para: string, correo: never) => { correos.push({ para, correo }); return { ok: true }; } }));
vi.mock('../bitacora_escritura', () => ({ anotarBitacora: vi.fn(async () => true) }));

import { accesoDeSesion, archivosEnRevision, cerrarSesion, facturasDelProveedor, invitacionVigente, listarAccesos, moverSesion } from './repo';
import { aceptarInvitacion, entrarConCodigo, invitarProveedor, pedirCodigo, reenviarInvitacion, revocarProveedor } from './servicio';
import { hashDeInvitacion, sha256Hex } from './puro';

const A = 'flota-a'; const B = 'flota-b';
const RFC1 = 'AAA010101AAA'; const RFC2 = 'BBB010101BBB';
const DIA = 86_400_000;
const enlace = () => correos.filter((c) => c.correo.boton).at(-1)!.correo.boton!.href.split('/').pop()!;
const codigo = () => correos.filter((c) => c.correo.codigo).at(-1)!.correo.codigo!;

async function alta(tenant: string, rfc: string, correo: string) {
  await invitarProveedor(tenant, 'dueno', { rfc, correo, nombre: '', idioma: 'es' }, null);
  const a = (await aceptarInvitacion(enlace()))!;
  await pedirCodigo(correo);
  const token = (await entrarConCodigo(correo, codigo()))!;
  return { acceso: a, token, hash: sha256Hex(token) };
}
const factura = (tenant_id: string, emisor_rfc: string, id: string): Fila => ({
  id, tenant_id, emisor_rfc, cfdi_uuid: `${id}-uuid`, fecha: '2026-12-01', total: 10, estado: 'pendiente', created_at: '2026-12-01T00:00:00Z', requiere_revision: true,
  revision_motivo: 'NOTA INTERNA', decidido_por: 'Persona interna', estado_sat: 'vigente', fuente_datos: 'xml', ocr_confianza: null, pdf_ruta: null,
  receptor_es_flota: true, motivo_rechazo_proveedor: null,
});

beforeEach(() => {
  vi.stubEnv('PORTAL_PROVEEDOR_SECRET', 'llave-de-prueba-larga');
  for (const k of Object.keys(bd)) delete bd[k];
  correos.length = 0; caida = false;
});
afterEach(() => vi.unstubAllEnvs());

describe('cada proveedor ve solo lo suyo', () => {
  it('ni las facturas de otro proveedor ni las suyas en otra flota, ni una nota interna', async () => {
    bd.factura_proveedor = [factura(A, RFC1, 'mia'), factura(A, RFC2, 'de-otro'), factura(B, RFC1, 'otra-flota')];
    const { acceso } = await alta(A, RFC1, 'uno@x.mx');
    const r = await facturasDelProveedor(acceso);
    expect(r.facturas.map((f) => f.id)).toEqual(['mia']);
    expect(JSON.stringify(r)).not.toMatch(/NOTA INTERNA|Persona interna|vigente/);
  });
  it('los archivos en revisión son solo los que subió ese acceso', async () => {
    const { acceso } = await alta(A, RFC1, 'uno@x.mx');
    const base = { tenant_id: A, estado: 'revision', factura_id: null, recibido_en: '2026-12-01T00:00:00Z' };
    bd.buzon_recepcion = [
      { ...base, id: 'r1', nombre: 'mio.pdf', email_id: `portal:${acceso.id}:x` },
      { ...base, id: 'r2', nombre: 'por-correo.pdf', email_id: 'em_1' },
      { ...base, id: 'r3', nombre: 'de-otro.pdf', email_id: 'portal:otro:x' },
    ];
    expect((await archivosEnRevision(acceso)).map((a) => a.id)).toEqual(['r1']);
  });
  it('la flota A no lista, reenvía ni revoca un acceso de la flota B', async () => {
    const { acceso, hash } = await alta(B, RFC1, 'uno@x.mx');
    expect(await listarAccesos(A)).toEqual([]);
    expect(await reenviarInvitacion(A, 'x', acceso.id)).toBeNull();
    expect(await revocarProveedor(A, 'x', acceso.id)).toBe(false);
    expect(await accesoDeSesion(hash, new Date())).not.toBeNull();
  });
  it('la sesión solo se mueve a otro acceso del MISMO correo', async () => {
    const mia = await alta(A, RFC1, 'uno@x.mx');
    const ajena = await alta(B, RFC2, 'dos@x.mx');
    expect(await moverSesion(mia.hash, mia.acceso, ajena.acceso.id, new Date())).toBe(false);
    expect((await accesoDeSesion(mia.hash, new Date()))!.id).toBe(mia.acceso.id);
    const otra = await alta(B, RFC1, 'uno@x.mx');
    expect(await moverSesion(mia.hash, mia.acceso, otra.acceso.id, new Date())).toBe(true);
    expect((await accesoDeSesion(mia.hash, new Date()))!.tenantId).toBe(B);
  });
});

describe('invitación de un solo uso', () => {
  it('mirarla no la gasta; aceptarla sí, y la segunda vez no vale', async () => {
    await invitarProveedor(A, 'd', { rfc: RFC1, correo: 'uno@x.mx', nombre: '', idioma: 'es' }, null);
    const t = enlace();
    expect(await invitacionVigente(hashDeInvitacion(t)!, new Date())).not.toBeNull();
    expect(await aceptarInvitacion(t)).not.toBeNull();
    expect(await aceptarInvitacion(t)).toBeNull();
    expect(await invitacionVigente(hashDeInvitacion(t)!, new Date())).toBeNull();
  });
  it('vencida, revocada o reemplazada por un reenvío: no vale', async () => {
    await invitarProveedor(A, 'd', { rfc: RFC1, correo: 'uno@x.mx', nombre: '', idioma: 'es' }, null);
    const t = enlace(); const id = bd.proveedor_acceso[0].id as string;
    expect(await aceptarInvitacion(t, new Date(Date.now() + 8 * DIA))).toBeNull();
    await reenviarInvitacion(A, 'd', id);
    expect(await aceptarInvitacion(t)).toBeNull();
    const nuevo = enlace();
    await revocarProveedor(A, 'd', id);
    expect(await aceptarInvitacion(nuevo)).toBeNull();
  });
  it('la base no guarda el enlace, el código ni el token en claro', async () => {
    const { token } = await alta(A, RFC1, 'uno@x.mx');
    const todo = JSON.stringify(bd);
    for (const secreto of [enlace(), codigo(), token]) expect(todo).not.toContain(`"${secreto}"`);
  });
  it('rechaza el RFC propio, el genérico y el acceso repetido', async () => {
    const inv = (rfc: string) => invitarProveedor(A, 'd', { rfc, correo: 'uno@x.mx', nombre: '', idioma: 'es' }, RFC2);
    expect(await inv(RFC2)).toEqual({ ok: false, motivo: 'rfc_propio' });
    expect(await inv('XAXX010101000')).toEqual({ ok: false, motivo: 'rfc' });
    expect(await inv(RFC1)).toEqual({ ok: true, enviado: true });
    expect(await inv(RFC1)).toEqual({ ok: false, motivo: 'ya_existe' });
    expect(correos).toHaveLength(1);
  });
});

describe('código y sesión', () => {
  it('un correo sin acceso, o con la invitación sin aceptar, no recibe nada y nadie se entera', async () => {
    await invitarProveedor(A, 'd', { rfc: RFC1, correo: 'uno@x.mx', nombre: '', idioma: 'es' }, null);
    correos.length = 0;
    await expect(pedirCodigo('uno@x.mx')).resolves.toBeUndefined();
    await expect(pedirCodigo('nadie@x.mx')).resolves.toBeUndefined();
    caida = true;
    await expect(pedirCodigo('uno@x.mx')).resolves.toBeUndefined();
    expect(correos).toEqual([]);
  });
  it('el código se usa una vez, y solo con su correo', async () => {
    await alta(A, RFC1, 'uno@x.mx'); await alta(A, RFC2, 'dos@x.mx');
    await pedirCodigo('uno@x.mx');
    const c = codigo();
    expect(await entrarConCodigo('dos@x.mx', c)).toBeNull();
    expect(await entrarConCodigo('uno@x.mx', c)).not.toBeNull();
    expect(await entrarConCodigo('uno@x.mx', c)).toBeNull();
  });
  it('a los cinco intentos fallidos el código correcto deja de valer', async () => {
    await alta(A, RFC1, 'uno@x.mx');
    await pedirCodigo('uno@x.mx');
    const malo = codigo() === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) expect(await entrarConCodigo('uno@x.mx', malo)).toBeNull();
    expect(await entrarConCodigo('uno@x.mx', codigo())).toBeNull();
  });
  it('vencida, cerrada o revocado el acceso, la sesión deja de abrir', async () => {
    const s = await alta(A, RFC1, 'uno@x.mx');
    expect(await accesoDeSesion(s.hash, new Date())).not.toBeNull();
    expect(await accesoDeSesion(s.hash, new Date(Date.now() + 5 * 3_600_000))).toBeNull();
    await cerrarSesion(s.hash, new Date());
    expect(await accesoDeSesion(s.hash, new Date())).toBeNull();
    await pedirCodigo('uno@x.mx');
    const otro = sha256Hex((await entrarConCodigo('uno@x.mx', codigo()))!);
    await revocarProveedor(A, 'd', s.acceso.id);
    expect(await accesoDeSesion(otro, new Date())).toBeNull();
    expect(bd.proveedor_sesion.every((x) => x.revocada_en)).toBe(true);
  });
  it('una base caída lanza: no se confunde con «sin facturas» ni con «sin acceso»', async () => {
    const s = await alta(A, RFC1, 'uno@x.mx');
    caida = true;
    await expect(facturasDelProveedor(s.acceso)).rejects.toThrow();
    await expect(accesoDeSesion(s.hash, new Date())).rejects.toThrow();
  });
});
