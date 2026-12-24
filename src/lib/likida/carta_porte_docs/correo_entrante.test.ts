import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./repo', async () => (await import('./repo_falso.fixture')).api);
vi.mock('../bitacora_escritura', () => ({ anotarBitacora: vi.fn(async () => true) }));
import { estado, reset } from './repo_falso.fixture';
import { A, B, lecturaAtlas, sembrarFlotas } from './escenario.fixture';
import {
  MAX_ADJUNTO_BYTES, atenderCorreoCartaPorte, direccionCp, generarTokenCp, remitenteReconocido, tokenCpDeDestinatarios, tokenCpDeDireccion, type DepsCorreo,
} from './correo_entrante';
import { llmFalso, lecturaBoreal } from './llm_falso.fixture';
import { correoTexto, defectuosos, excelAtlas, pdfBoreal, xmlCartaPorte } from './documentos_sinteticos.fixture';
import * as repo from './repo';
import { anotarBitacora } from '../bitacora_escritura';

const DOM = 'mail.likida.test';
const TOKEN_A = 'abcdefghjkmnpqrstvwxyz23';
const TOKEN_B = 'zyxwvtsrqpnmkjhgfedcba98'.slice(0, 24);

function deps(adjuntos: Record<string, Uint8Array | 'caida' | 'permanente'> = {}, over: Partial<DepsCorreo> = {}): DepsCorreo & { descargas: string[] } {
  const descargas: string[] = [];
  const llm = llmFalso((e) => lecturaBoreal(e.nivel));
  return {
    apagado: async () => false, llm: () => llm, restanteMs: () => 60_000,
    descargar: async (_email, id) => {
      descargas.push(id);
      const v = adjuntos[id];
      if (v === 'caida') return { ok: false, transitorio: true };
      if (v === 'permanente' || v === undefined) return { ok: false, transitorio: false };
      return { ok: true, bytes: v };
    },
    descargas, ...over,
  };
}

beforeEach(async () => {
  reset(); sembrarFlotas();
  process.env.RESEND_API_KEY = 're_test';
  await repo.crearBuzon(A, TOKEN_A);
  await repo.crearBuzon(B, TOKEN_B);
});

describe('la dirección del buzón', () => {
  it('se arma y se lee de vuelta; el token generado es del alfabeto de la casa', () => {
    const t = generarTokenCp();
    expect(t).toMatch(/^[abcdefghjkmnpqrstvwxyz2-9]{24}$/);
    expect(direccionCp(t, DOM)).toBe(`cp-${t}@${DOM}`);
    expect(tokenCpDeDireccion(`cp-${t}@${DOM}`, DOM)).toBe(t);
    expect(direccionCp('corto', DOM)).toBeNull();
    expect(direccionCp(t, null)).toBeNull();
  });
  it('tolera mayúsculas, «Nombre <correo>» y el sufijo +algo', () => {
    expect(tokenCpDeDireccion(`Logística <CP-${TOKEN_A.toUpperCase()}@${DOM.toUpperCase()}>`, DOM)).toBe(TOKEN_A);
    expect(tokenCpDeDireccion(`cp-${TOKEN_A}+reenviado@${DOM}`, DOM)).toBe(TOKEN_A);
  });
  it('un dominio ajeno, el prefijo del buzón de facturas o un token mal formado NO son nuestros', () => {
    expect(tokenCpDeDireccion(`cp-${TOKEN_A}@otro.com`, DOM)).toBeNull();
    expect(tokenCpDeDireccion(`f-${TOKEN_A}@${DOM}`, DOM)).toBeNull();
    expect(tokenCpDeDireccion(`cp-${TOKEN_A.slice(1)}@${DOM}`, DOM)).toBeNull();
    expect(tokenCpDeDireccion(`cp-${'0'.repeat(24)}@${DOM}`, DOM)).toBeNull();
    expect(tokenCpDeDireccion('sin-arroba', DOM)).toBeNull();
  });
  it('dos buzones distintos en el mismo correo = ninguno (no se adivina a cuál iba)', () => {
    expect(tokenCpDeDestinatarios([`cp-${TOKEN_A}@${DOM}`, 'otro@x.com'], DOM)).toBe(TOKEN_A);
    expect(tokenCpDeDestinatarios([`cp-${TOKEN_A}@${DOM}`, `cp-${TOKEN_B}@${DOM}`], DOM)).toBeNull();
    expect(tokenCpDeDestinatarios([`cp-${TOKEN_A}@${DOM}`, `cp-${TOKEN_A}@${DOM}`], DOM)).toBe(TOKEN_A);
  });
  // N-1: corre sobre CADA to/cc de todo correo firmado, antes de saber de quién es: `/<([^>]+)>/` reintentaba hasta el final desde cada «<».
  it('un «to» hostil (96 KB de «<» sin «>») se lee en menos de 200 ms y no tapa el buzón legítimo de al lado', () => {
    const hostil = '<'.repeat(96_000);
    const t0 = performance.now();
    expect(tokenCpDeDireccion(hostil, DOM)).toBeNull();
    expect(tokenCpDeDestinatarios([hostil, `cp-${TOKEN_A}@${DOM}`, hostil], DOM)).toBe(TOKEN_A);
    expect(performance.now() - t0).toBeLessThan(200);
  });
  it('remitenteReconocido: por correo, por dominio o por @dominio; sin lista no hay veredicto', () => {
    expect(remitenteReconocido('Ana <ana@cliente.com>', [])).toBeNull();
    expect(remitenteReconocido('Ana <ana@cliente.com>', ['ana@cliente.com'])).toBe(true);
    expect(remitenteReconocido('Ana <ana@cliente.com>', ['cliente.com'])).toBe(true);
    expect(remitenteReconocido('Ana <ana@cliente.com>', ['@cliente.com'])).toBe(true);
    expect(remitenteReconocido('x@evil-cliente.com', ['cliente.com'])).toBe(false);
    expect(remitenteReconocido('sin correo', ['cliente.com'])).toBe(false);
  });
});

describe('atenderCorreoCartaPorte', () => {
  const base = { emailId: 'em-1', from: 'Logística <logistica@cliente.example>', subject: 'Embarque CG-5521' };
  // S-06: un buzón SIN lista de remitentes ya no acepta a nadie; estas pruebas ejercen el camino de un buzón con la lista del cliente.
  beforeEach(async () => { await repo.configurarBuzon(A, { remitentesPermitidos: ['cliente.example'] }); await repo.configurarBuzon(B, { remitentesPermitidos: ['cliente.example'] }); });

  it('buzón desconocido o apagado: 200 sin hacer nada', async () => {
    expect(await atenderCorreoCartaPorte('x'.repeat(24), { ...base, text: correoTexto() }, deps())).toMatchObject({ status: 200, cuerpo: { ignorado: 'buzon_desconocido' } });
    await repo.configurarBuzon(A, { activo: false });
    expect(await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: correoTexto() }, deps())).toMatchObject({ status: 200, cuerpo: { ignorado: 'buzon_apagado' } });
    expect(estado.docs.size).toBe(0);
  });

  it('un «gracias» sin adjuntos no es un documento', async () => {
    expect(await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: 'Gracias, recibido.' }, deps())).toMatchObject({ status: 200, cuerpo: { ignorado: 'sin_contenido' } });
    expect(estado.docs.size).toBe(0);
    expect(estado.correos.size).toBe(0); // y no consumió el email_id
  });

  it('los adjuntos de varios formatos entran a la flota DEL TOKEN, con remitente y asunto, y se extraen', async () => {
    const xlsx = excelAtlas();
    const d = deps({ a1: await pdfBoreal(), a2: xlsx, a3: Buffer.from(xmlCartaPorte()) });
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'a1', filename: 'orden.pdf' }, { id: 'a2', filename: 'plan.xlsx' }, { id: 'a3', filename: 'ccp.xml' }, { id: 'a4', filename: 'firma.png.exe' }] }, d);
    expect(r).toMatchObject({ status: 200, cuerpo: { ok: true, recibidos: 3, duplicados: 0, procesados: 3, pendientes: 0 } });
    expect(d.descargas).toEqual(['a1', 'a2', 'a3']); // el .exe ni se descarga
    const docs = [...estado.docs.values()];
    expect(docs.every((x) => x.tenantId === A && x.canal === 'correo' && x.asunto === 'Embarque CG-5521' && x.remitente?.includes('logistica@cliente.example'))).toBe(true);
    expect(docs.map((x) => x.formato).sort()).toEqual(['excel', 'pdf_texto', 'xml']);
    expect(docs.every((x) => x.estado === 'por_revisar')).toBe(true);
    expect([...estado.docs.values()].some((x) => x.tenantId === B)).toBe(false);
  });

  it('el CUERPO del correo (con datos) también es un documento, y no se confunde con CSV', async () => {
    const cuerpo = correoTexto().replace(/\n/g, ',\n'); // parece delimitado a propósito
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: cuerpo }, deps());
    expect(r.cuerpo).toMatchObject({ recibidos: 1 });
    expect([...estado.docs.values()][0].formato).toBe('correo');
    expect([...estado.docs.values()][0].nombreArchivo).toBe('cuerpo-del-correo.txt');
  });

  it('el cuerpo HTML se convierte a texto', async () => {
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, html: `<p>${correoTexto().replace(/\n/g, '<br>')}</p><script>x</script>` }, deps());
    expect(r.cuerpo).toMatchObject({ recibidos: 1 });
  });

  it('IDEMPOTENCIA: el reintento de Resend (mismo email_id) no duplica; el mismo archivo en otro correo tampoco', async () => {
    const d = () => deps({ a1: pdfBytes });
    const pdfBytes = await pdfBoreal();
    const ev = { ...base, attachments: [{ id: 'a1', filename: 'orden.pdf' }] };
    const uno = await atenderCorreoCartaPorte(TOKEN_A, ev, d());
    expect(uno.cuerpo).toMatchObject({ recibidos: 1 });
    const dos = await atenderCorreoCartaPorte(TOKEN_A, ev, d());
    expect(dos).toMatchObject({ status: 200, cuerpo: { ignorado: 'ya_procesado' } });
    const reenvio = await atenderCorreoCartaPorte(TOKEN_A, { ...ev, emailId: 'em-2' }, d());
    expect(reenvio.cuerpo).toMatchObject({ recibidos: 0, duplicados: 1 });
    expect(estado.docs.size).toBe(1);
  });

  it('una descarga caída (transitoria) devuelve 503 y NO consume el correo: el reintento lo recupera', async () => {
    const pdf = await pdfBoreal();
    const ev = { ...base, attachments: [{ id: 'a1', filename: 'orden.pdf' }, { id: 'a2', filename: 'plan.xlsx' }] };
    const r1 = await atenderCorreoCartaPorte(TOKEN_A, ev, deps({ a1: pdf, a2: 'caida' }));
    expect(r1.status).toBe(503);
    expect(estado.correos.has('em-1')).toBe(false);
    const r2 = await atenderCorreoCartaPorte(TOKEN_A, ev, deps({ a1: pdf, a2: excelAtlas() }));
    expect(r2).toMatchObject({ status: 200, cuerpo: { recibidos: 1, duplicados: 1 } }); // a1 ya estaba (misma huella)
    expect(estado.docs.size).toBe(2);
  });

  it('un adjunto gigante o ilegible se ignora sin tumbar los demás ni pedir reintento', async () => {
    const grande = new Uint8Array(MAX_ADJUNTO_BYTES + 1).fill(37);
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'g', filename: 'enorme.pdf' }, { id: 'e', filename: 'virus.pdf' }, { id: 'b', filename: 'ok.pdf' }] },
      deps({ g: grande, e: defectuosos.ejecutable, b: await pdfBoreal() }));
    expect(r).toMatchObject({ status: 200, cuerpo: { recibidos: 1, ignorados: 2 } });
  });

  it('A37-S31-03: 12 remisiones o un adjunto de más de 8 MB dejan un evento «aviso_oficina» con la cuenta de lo omitido (no se callan)', async () => {
    const pdf = await pdfBoreal();
    const grande = new Uint8Array(MAX_ADJUNTO_BYTES + 1).fill(37);
    const doce = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, filename: `r${i}.pdf` }));
    const bytes: Record<string, Uint8Array> = { a0: pdf, a1: grande };
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: doce }, deps(bytes));
    expect(r).toMatchObject({ status: 200, cuerpo: { omitidos: 3 } }); // 2 sobrantes + 1 demasiado grande
    const aviso = estado.eventos.find((e) => e.tipo === 'aviso_oficina');
    expect(aviso?.detalle).toMatchObject({ motivo: 'adjuntos_omitidos', sobrantes: 2, demasiado_grandes: 1 });
  });

  it('A37-S31-03: un correo sin omisiones no deja aviso', async () => {
    await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'a1', filename: 'ok.pdf' }] }, deps({ a1: await pdfBoreal() }));
    expect(estado.eventos.some((e) => e.tipo === 'aviso_oficina')).toBe(false);
  });

  describe('CT-A345-09: nada se descarta sin rastro', () => {
    const anotado = () => vi.mocked(anotarBitacora).mock.calls.map((c) => c[0]).filter((e) => e.accion === 'cp_correo.descartes');
    beforeEach(() => { vi.mocked(anotarBitacora).mockClear(); });

    it('xlsm, zip, docx, tif y heic no se leen pero dejan UNA anotación con motivo y extensiones (sin nombres de archivo)', async () => {
      const nombres = ['macro.xlsm', 'todo.zip', 'oficio.docx', 'escaneo.tif', 'foto.heic'];
      const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: 'Gracias.', attachments: nombres.map((n, i) => ({ id: `x${i}`, filename: n })) }, deps());
      expect(r).toMatchObject({ status: 200, cuerpo: { ignorado: 'sin_contenido', descartados: 6 } }); // 5 extensiones + cuerpo corto
      expect(estado.docs.size).toBe(0);
      const a = anotado();
      expect(a).toHaveLength(1);
      expect(a[0]).toMatchObject({ tenantId: A, entidad: 'cp_correo', entidadId: 'em-1', detalle: { total: 6, por_motivo: { extension_no_admitida: 5, cuerpo_corto: 1 }, extensiones: ['docx', 'heic', 'tif', 'xlsm', 'zip'] } });
      expect(JSON.stringify(a[0])).not.toMatch(/macro|oficio|escaneo|todo\.zip/);
    });

    it('el mismo correo reenviado con cuerpo corto pide la anotación idempotente por emailId (sin filas duplicadas)', async () => {
      await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: 'Gracias.' }, deps());
      await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: 'Gracias.' }, deps());
      const llamadas = vi.mocked(anotarBitacora).mock.calls.filter((c) => c[0].accion === 'cp_correo.descartes');
      expect(llamadas).toHaveLength(2);
      for (const [e, o] of llamadas) { expect(e.entidadId).toBe('em-1'); expect(o).toMatchObject({ unica: true }); }
    });

    it('un cuerpo de menos de 80 caracteres sin adjuntos deja rastro «cuerpo_corto»', async () => {
      await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: 'Embarque CG-5521 sale mañana.' }, deps());
      expect(anotado()[0]).toMatchObject({ detalle: { por_motivo: { cuerpo_corto: 1 } } });
    });

    it('un adjunto con extensión válida pero ilegible o gigante también deja rastro, y el que sí se leyó entra', async () => {
      const grande = new Uint8Array(MAX_ADJUNTO_BYTES + 1).fill(37);
      const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'g', filename: 'enorme.pdf' }, { id: 'e', filename: 'virus.pdf' }, { id: 'b', filename: 'ok.pdf' }, { id: 'n', filename: 'raro.xlsm' }] },
        deps({ g: grande, e: defectuosos.ejecutable, b: await pdfBoreal() }));
      expect(r).toMatchObject({ status: 200, cuerpo: { recibidos: 1, descartados: 3 } });
      expect(anotado()[0]).toMatchObject({ detalle: { total: 3, por_motivo: { demasiado_grande: 1, formato_no_legible: 1, extension_no_admitida: 1 } } });
    });

    it('un adjunto sin identificador (no se puede bajar) deja rastro', async () => {
      await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: 'Gracias.', attachments: [{ filename: 'sin-id.pdf' }] }, deps());
      expect(anotado()[0]).toMatchObject({ detalle: { por_motivo: { sin_identificador: 1, cuerpo_corto: 1 } } });
    });

    it('un correo limpio no anota nada', async () => {
      await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'a1', filename: 'ok.pdf' }] }, deps({ a1: await pdfBoreal() }));
      expect(anotado()).toHaveLength(0);
    });
  });

  it('con el agente apagado: 503 (para que vuelva) y sin consumir el email_id', async () => {
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: correoTexto() }, deps({}, { apagado: async () => true }));
    expect(r.status).toBe(503);
    expect(estado.correos.size).toBe(0);
    expect(estado.docs.size).toBe(0);
  });

  it('sin RESEND_API_KEY y con adjuntos: 503 sin consumir el correo', async () => {
    delete process.env.RESEND_API_KEY;
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'a1', filename: 'x.pdf' }] }, deps({ a1: await pdfBoreal() }));
    expect(r.status).toBe(503);
    expect(estado.correos.size).toBe(0);
  });

  it('un correo en proceso por otra entrega: 503 con claim ocupado', async () => {
    estado.correos.set('em-1', { estado: 'claimed', token: 'otro' });
    expect((await atenderCorreoCartaPorte(TOKEN_A, { ...base, text: correoTexto() }, deps())).status).toBe(503);
  });

  const AUTENTICADO = { leerCuerpo: async () => ({ ok: true as const, text: '', html: '', authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' } }) };
  it.each([
    ['dmarc fail', { ok: true as const, text: '', html: '', authentication: { spf: 'fail', dkim: 'fail', dmarc: 'fail' } }, 'rechazado'],
    ['sin política DMARC', { ok: true as const, text: '', html: '', authentication: { spf: 'pass', dkim: 'pass', dmarc: 'gray' } }, 'sin_informacion'],
    ['el proveedor no contestó', { ok: false as const }, 'sin_informacion'],
  ])('F85: una dirección de la lista sin autenticar (%s) entra a revisión, sin darse por reconocida', async (_, lectura, dicho) => {
    await repo.configurarBuzon(A, { remitentesPermitidos: ['cliente.example'] });
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'a1', filename: 'a.pdf' }] }, deps({ a1: await pdfBoreal() }, { leerCuerpo: async () => lectura }));
    expect(r).toMatchObject({ status: 200, cuerpo: { recibidos: 1 } });
    const [d] = [...estado.docs.values()];
    expect(d.remitenteReconocido).toBe(false);
    expect(d.validacion?.hallazgos.find((h) => h.codigo === 'remitente_no_reconocido')?.mensaje).toMatch(/sin verificar[\s\S]*«Asignar cliente»/i);
    expect(estado.eventos.find((e) => e.documentoId === d.id && e.tipo === 'recibido')?.detalle).toMatchObject({ autenticacion_remitente: dicho });
  });

  it('el remitente fuera de la lista del buzón entra IGUAL, marcado para revisión', async () => {
    await repo.configurarBuzon(A, { remitentesPermitidos: ['cliente.example'] });
    await atenderCorreoCartaPorte(TOKEN_A, { ...base, emailId: 'em-ok', attachments: [{ id: 'a1', filename: 'a.pdf' }] }, deps({ a1: await pdfBoreal() }, AUTENTICADO));
    await atenderCorreoCartaPorte(TOKEN_A, { ...base, emailId: 'em-x', from: 'x@falso.test', attachments: [{ id: 'a2', filename: 'b.xlsx' }] }, deps({ a2: excelAtlas() }, AUTENTICADO));
    const docs = [...estado.docs.values()];
    expect(docs.find((d) => d.formato === 'pdf_texto')!.remitenteReconocido).toBe(true);
    const ajeno = docs.find((d) => d.formato === 'excel')!;
    expect(ajeno.remitenteReconocido).toBe(false);
    expect(ajeno.validacion?.hallazgos.some((h) => h.codigo === 'remitente_no_reconocido')).toBe(true);
  });

  it('sin tiempo en el reloj, el documento queda «recibido» para procesarlo desde la bandeja', async () => {
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'a1', filename: 'a.pdf' }] }, deps({ a1: await pdfBoreal() }, { restanteMs: () => 5_000 }));
    expect(r.cuerpo).toMatchObject({ recibidos: 1, procesados: 0, pendientes: 1 });
    expect([...estado.docs.values()][0].estado).toBe('recibido');
  });

  it('si la base falla al guardar: 503 y el claim se libera', async () => {
    estado.fallar.set('subirArchivo', new Error('storage 500'));
    const r = await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'a1', filename: 'a.pdf' }] }, deps({ a1: await pdfBoreal() }));
    expect(r.status).toBe(503);
    expect(estado.correos.has('em-1')).toBe(false);
  });

  it('máximo 10 adjuntos por correo', async () => {
    const adj = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`a${i}`, Buffer.from(correoTexto(`n${i}`))]));
    const d = deps(adj);
    await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: Object.keys(adj).map((id) => ({ id, filename: `${id}.txt` })) }, d);
    expect(d.descargas).toHaveLength(10);
  });
  void lecturaAtlas;
});

describe('S-06 / CT-SEG-06: la lista de remitentes vacía no acepta a cualquiera', () => {
  it('buzón activo con lista vacía: 200 sin_remitentes_autorizados, sin descargar ni reclamar el correo', async () => {
    // Fixture por omisión: crearBuzon deja la lista vacía (igual que la base real).
    await repo.configurarBuzon(A, { remitentesPermitidos: [] });
    const d = deps({ a1: await pdfBoreal() });
    const r = await atenderCorreoCartaPorte(TOKEN_A, { emailId: 'em-vacio', from: 'cualquiera@x.com', subject: 'Embarque', attachments: [{ id: 'a1', filename: 'a.pdf' }] }, d);
    expect(r).toMatchObject({ status: 200, cuerpo: { ok: true, ignorado: 'sin_remitentes_autorizados' } });
    expect(d.descargas).toEqual([]);
    expect(estado.correos.size).toBe(0);
    expect(estado.docs.size).toBe(0);
  });
});

describe('el cuerpo se pide a Resend cuando el webhook trae solo metadatos', () => {
  const base = { emailId: 'em-9', from: 'Logística <logistica@cliente.example>', subject: 'Embarque CG-5521' };
  beforeEach(async () => { await repo.configurarBuzon(A, { remitentesPermitidos: ['cliente.example'] }); });
  const con = (r: Awaited<ReturnType<NonNullable<DepsCorreo['leerCuerpo']>>>) => vi.fn(async () => r);

  it('un embarque escrito en el cuerpo entra como documento de la flota del buzón', async () => {
    const leerCuerpo = con({ ok: true, text: correoTexto(), html: '' });
    const r = await atenderCorreoCartaPorte(TOKEN_A, base, deps({}, { leerCuerpo }));
    expect(leerCuerpo).toHaveBeenCalledWith('em-9');
    expect(r).toMatchObject({ status: 200, cuerpo: { recibidos: 1 } });
    expect([...estado.docs.values()]).toMatchObject([{ tenantId: A, canal: 'correo', formato: 'correo' }]);
  });

  it('si no se pudo consultar: 503, sin consumir el correo ni darlo por vacío', async () => {
    expect(await atenderCorreoCartaPorte(TOKEN_A, base, deps({}, { leerCuerpo: con({ ok: false }) }))).toMatchObject({ status: 503 });
    expect(estado.correos.size).toBe(0);
    expect(estado.docs.size).toBe(0);
  });

  it('consultado y corto: ahora sí es «sin contenido»', async () => {
    expect(await atenderCorreoCartaPorte(TOKEN_A, base, deps({}, { leerCuerpo: con({ ok: true, text: 'Gracias.', html: '' }) }))).toMatchObject({ status: 200, cuerpo: { ignorado: 'sin_contenido' } });
  });

  it('con un documento adjunto el cuerpo no se lee (la consulta es solo por la autenticación); con puras imágenes incrustadas de la firma, sí', async () => {
    const leerCuerpo = con({ ok: true, text: correoTexto(), html: '' });
    await atenderCorreoCartaPorte(TOKEN_A, { ...base, attachments: [{ id: 'a1', filename: 'plan.xlsx', content_disposition: 'attachment' }] }, deps({ a1: excelAtlas() }, { leerCuerpo }));
    expect(leerCuerpo).toHaveBeenCalledTimes(1);
    expect([...estado.docs.values()].map((d) => d.formato)).toEqual(['excel']);
    await atenderCorreoCartaPorte(TOKEN_A, { ...base, emailId: 'em-10', attachments: [{ id: 'l1', filename: 'logo.png', content_type: 'image/png', content_disposition: 'inline' }] }, deps({ l1: 'permanente' }, { leerCuerpo }));
    expect(leerCuerpo).toHaveBeenCalledTimes(2);
    expect([...estado.docs.values()].map((d) => d.formato).sort()).toEqual(['correo', 'excel']);
  });

  it('sin remitentes autorizados o con el agente apagado no se llama a Resend', async () => {
    const leerCuerpo = con({ ok: true, text: correoTexto(), html: '' });
    expect(await atenderCorreoCartaPorte(TOKEN_A, base, deps({}, { leerCuerpo, apagado: async () => true }))).toMatchObject({ status: 503 });
    await repo.configurarBuzon(A, { remitentesPermitidos: [] });
    expect(await atenderCorreoCartaPorte(TOKEN_A, base, deps({}, { leerCuerpo }))).toMatchObject({ status: 200 });
    expect(leerCuerpo).not.toHaveBeenCalled();
  });
});
