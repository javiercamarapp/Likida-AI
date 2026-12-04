import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  confirmarYResponder, correoCcpTimbrado, destinoDeRemitente, ESPERAS_PLAN_ILEGIBLE_MS, PRESUPUESTO_REINTENTO_PLAN_MS, leerCcpTimbrado, procesarCcpTimbrado, MAX_ADJUNTO_BYTES,
  type DepsCcp,
} from './ccp_respuesta';
import { dobleCcp, pdfSintetico, REFERENCIA, TENANT, OTRO_TENANT, UUID_FISCAL, xmlCcp, xmlSinCartaPorte } from './ccp_respuesta.fixture';

const entrada = (p: Partial<{ tenantId: string; referencia: string; xml: Uint8Array; pdf: Uint8Array }> = {}) =>
  ({ tenantId: TENANT, referencia: REFERENCIA, xml: xmlCcp(), pdf: pdfSintetico(), ...p });

/** Una flota que YA le respondió antes a ese cliente (la primera vez pide confirmación humana). */
const conClienteConocido = (e: ReturnType<typeof dobleCcp>['e']) => e.filas.push({
  id: 'previa', tenantId: TENANT, documentoId: 'd-x', envioId: 'e-x', uuid: 'cccccccc-1111-4222-8333-dddddddddddd',
  pdfRuta: 'p', xmlRuta: 'x', destinoCorreo: 'compras@cliente-sintetico.test', estado: 'respondido', respondidoEn: '2026-10-01T00:00:00.000Z',
});

describe('leerCcpTimbrado', () => {
  it('lee el UUID fiscal (en minúsculas) y el folio de un CCP con timbre', () => {
    expect(leerCcpTimbrado(xmlCcp())).toEqual({ uuid: UUID_FISCAL, folio: 'SF-100', folioSolo: 'F-100', rfcReceptor: null });
    expect(leerCcpTimbrado(xmlCcp(UUID_FISCAL, 'F-100', 'xaxx010101000'))?.rfcReceptor).toBe('XAXX010101000');
  });
  it('rechaza un XML sin complemento Carta Porte, sin timbre, mal formado, con entidades o que no es texto', () => {
    expect(leerCcpTimbrado(xmlSinCartaPorte())).toBeNull();
    expect(leerCcpTimbrado(xmlCcp(null))).toBeNull();
    expect(leerCcpTimbrado(new TextEncoder().encode('<a><b></a>'))).toBeNull();
    expect(leerCcpTimbrado(new TextEncoder().encode('<!DOCTYPE x [<!ENTITY e "boom">]><cfdi:Comprobante/>'))).toBeNull();
    expect(leerCcpTimbrado(new Uint8Array([0xff, 0xfe, 0x00]))).toBeNull();
    expect(leerCcpTimbrado(xmlCcp('no-es-uuid'))).toBeNull();
  });
});

describe('procesarCcpTimbrado', () => {
  it('flota activa + remitente reconocido y ya conocido: 1 correo con 2 adjuntos y respondido_en', async () => {
    const { deps, e } = dobleCcp(); conClienteConocido(e);
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'respondido', respondido: true });
    expect(e.correos).toHaveLength(1);
    expect(e.correos[0].para).toBe('compras@cliente-sintetico.test');
    expect(e.correos[0].adjuntos.map((a) => a.filename).sort()).toEqual([`${UUID_FISCAL}.pdf`, `${UUID_FISCAL}.xml`]);
    // El XML viaja byte a byte (su sello no se rompe) y el PDF también.
    const xml = e.correos[0].adjuntos.find((a) => a.contentType === 'application/xml')!;
    expect(Buffer.from(xml.content, 'base64').equals(Buffer.from(xmlCcp()))).toBe(true);
    const fila = e.filas.find((f) => f.uuid === UUID_FISCAL)!;
    expect(fila.respondidoEn).not.toBeNull();
    expect(fila.estado).toBe('respondido');
    expect(e.archivos.size).toBe(2); // PDF y XML guardados
  });

  it('el mismo UUID dos veces: una fila y UN solo correo', async () => {
    const { deps, e } = dobleCcp(); conClienteConocido(e);
    await procesarCcpTimbrado(deps, entrada());
    const r2 = await procesarCcpTimbrado(deps, entrada());
    expect(r2).toEqual({ ok: true, duplicado: true, estado: 'respondido', respondido: true });
    expect(e.correos).toHaveLength(1);
    expect(e.filas.filter((f) => f.uuid === UUID_FISCAL)).toHaveLength(1);
  });

  it('referencia ajena o inventada: no_encontrado, sin guardar y sin correo', async () => {
    const { deps, e } = dobleCcp(); conClienteConocido(e);
    expect(await procesarCcpTimbrado(deps, entrada({ referencia: 'REF-AJENA' }))).toMatchObject({ ok: false, codigo: 'no_encontrado' });
    // Una referencia que existe, pero en OTRA flota, tampoco aparece para esta.
    e.envios.set(`${OTRO_TENANT}|REF-DE-OTRA`, { envioId: 'e2', documentoId: 'd2', remitente: 'x@y.test', remitenteReconocido: true, folioDocumento: 'F-100', rfcsDocumento: [] });
    expect(await procesarCcpTimbrado(deps, entrada({ referencia: 'REF-DE-OTRA' }))).toMatchObject({ ok: false, codigo: 'no_encontrado' });
    expect(e.correos).toHaveLength(0);
    expect(e.archivos.size).toBe(0);
    expect(e.filas.filter((f) => f.uuid === UUID_FISCAL)).toHaveLength(0);
  });

  it('el mismo UUID bajo OTRO envío no se re-liga: no_encontrado', async () => {
    const { deps, e } = dobleCcp();
    await procesarCcpTimbrado(deps, entrada());
    e.envios.set(`${TENANT}|REF-2`, { envioId: 'otro-envio', documentoId: 'd9', remitente: null, remitenteReconocido: null, folioDocumento: 'F-100', rfcsDocumento: [] });
    expect(await procesarCcpTimbrado(deps, entrada({ referencia: 'REF-2' }))).toMatchObject({ ok: false, codigo: 'no_encontrado' });
  });

  it('remitente no reconocido: queda pendiente_confirmacion y 0 correos', async () => {
    const { deps, e } = dobleCcp(); conClienteConocido(e);
    e.envios.set(`${TENANT}|${REFERENCIA}`, { envioId: 'e1', documentoId: 'd1', remitente: 'desconocido@otro.test', remitenteReconocido: false, folioDocumento: 'F-100', rfcsDocumento: [] });
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'pendiente_confirmacion', respondido: false });
    expect(e.correos).toHaveLength(0);
  });

  it('la PRIMERA vez por cliente pide confirmación humana aunque el remitente sea reconocido', async () => {
    const { deps, e } = dobleCcp(); // sin respuestas previas a ese destino
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toMatchObject({ estado: 'pendiente_confirmacion', respondido: false });
    expect(e.correos).toHaveLength(0);
  });

  it('sin remitente (el documento no vino de un correo): pendiente_confirmacion sin destino', async () => {
    const { deps, e } = dobleCcp();
    e.envios.set(`${TENANT}|${REFERENCIA}`, { envioId: 'e1', documentoId: 'd1', remitente: null, remitenteReconocido: null, folioDocumento: 'F-100', rfcsDocumento: [] });
    expect(await procesarCcpTimbrado(deps, entrada())).toMatchObject({ estado: 'pendiente_confirmacion', respondido: false });
    expect(e.filas[0].destinoCorreo).toBeNull();
  });

  it('flota sin activar: guarda sin responder (0 correos) — el valor por omisión', async () => {
    const { deps, e } = dobleCcp({ config: { activa: false } }); conClienteConocido(e);
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'guardado', respondido: false });
    expect(e.correos).toHaveLength(0);
    expect(e.filas.some((f) => f.uuid === UUID_FISCAL)).toBe(true);
  });

  it('sin la migración 0794: sin_migracion y nada se guarda', async () => {
    const { deps, e } = dobleCcp({ config: { activa: 'sin_migracion' } });
    expect(await procesarCcpTimbrado(deps, entrada())).toMatchObject({ ok: false, codigo: 'sin_migracion' });
    expect(e.archivos.size).toBe(0);
  });

  it('si el correo no sale: queda error_envio y un nuevo aviso del MISMO UUID NO reenvía solo (A37-S31-08); lo confirma una persona', async () => {
    const { deps, e } = dobleCcp({ correoOk: false }); conClienteConocido(e);
    const r1 = await procesarCcpTimbrado(deps, entrada());
    expect(r1).toEqual({ ok: true, duplicado: false, estado: 'error_envio', respondido: false });
    expect(e.logs.some((l) => l.evento === 'ccp_respuesta.correo_no_salio')).toBe(true);
    e.correoOk = true;
    const r2 = await procesarCcpTimbrado(deps, entrada());
    expect(r2).toEqual({ ok: true, duplicado: true, estado: 'error_envio', respondido: false });
    expect(e.correos).toHaveLength(0);
  });

  it('si otro hilo ganó el candado, este no manda un segundo correo', async () => {
    const { deps, e } = dobleCcp({ perderCandado: true }); conClienteConocido(e);
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toMatchObject({ ok: true, respondido: false });
    expect(e.correos).toHaveLength(0);
  });

  it('adjuntos grandes, PDF falso y XML que no es CCP: error y nada guardado', async () => {
    const { deps, e } = dobleCcp(); conClienteConocido(e);
    expect(await procesarCcpTimbrado(deps, entrada({ pdf: new Uint8Array(MAX_ADJUNTO_BYTES + 1) }))).toMatchObject({ codigo: 'adjunto_grande' });
    expect(await procesarCcpTimbrado(deps, entrada({ xml: new Uint8Array(MAX_ADJUNTO_BYTES + 1) }))).toMatchObject({ codigo: 'adjunto_grande' });
    expect(await procesarCcpTimbrado(deps, entrada({ pdf: new TextEncoder().encode('no soy pdf') }))).toMatchObject({ codigo: 'pdf_invalido' });
    expect(await procesarCcpTimbrado(deps, entrada({ xml: xmlSinCartaPorte() }))).toMatchObject({ codigo: 'xml_invalido' });
    expect(e.correos).toHaveLength(0);
    expect(e.archivos.size).toBe(0);
  });

  it('el log no lleva direcciones, folios ni UUID', async () => {
    const { deps, e } = dobleCcp({ correoOk: false }); conClienteConocido(e);
    await procesarCcpTimbrado(deps, entrada());
    const volcado = JSON.stringify(e.logs);
    expect(volcado).not.toMatch(/@|compras|SF-100|aaaaaaaa/i);
  });
});

describe('A3-13 (cierre100): el XML tiene que ser DEL documento', () => {
  const activaYConocida = async (envio: Partial<import('./ccp_respuesta').EnvioPropio>) => {
    const { deps, e } = dobleCcp();
    e.envios.set(`${TENANT}|${REFERENCIA}`, { ...e.envios.get(`${TENANT}|${REFERENCIA}`)!, ...envio });
    conClienteConocido(e);   // el destino ya está confirmado: sin el chequeo, este aviso se respondería solo
    return { deps, e };
  };

  it('folio del XML distinto al del documento: se guarda y queda pendiente_confirmacion, SIN correo al cliente', async () => {
    const { deps, e } = await activaYConocida({ folioDocumento: 'OTRO-999' });
    const r = await procesarCcpTimbrado(deps, { tenantId: TENANT, referencia: REFERENCIA, xml: xmlCcp(), pdf: pdfSintetico() });
    expect(r).toMatchObject({ ok: true, estado: 'pendiente_confirmacion', respondido: false, verificacion: 'folio_distinto' });
    expect(e.correos).toHaveLength(0);
  });

  it('el documento sin folio no permite comprobar: pendiente_confirmacion, SIN correo', async () => {
    const { deps, e } = await activaYConocida({ folioDocumento: null });
    const r = await procesarCcpTimbrado(deps, { tenantId: TENANT, referencia: REFERENCIA, xml: xmlCcp(), pdf: pdfSintetico() });
    expect(r).toMatchObject({ ok: true, estado: 'pendiente_confirmacion', verificacion: 'folio_no_verificable' });
    expect(e.correos).toHaveLength(0);
  });

  it('el folio coincide pero el receptor del XML no es ningún RFC del documento: pendiente_confirmacion', async () => {
    const { deps, e } = await activaYConocida({ rfcsDocumento: ['AAA010101AAA'] });
    const r = await procesarCcpTimbrado(deps, { tenantId: TENANT, referencia: REFERENCIA, xml: xmlCcp(UUID_FISCAL, 'F-100', 'BBB020202BBB'), pdf: pdfSintetico() });
    expect(r).toMatchObject({ ok: true, estado: 'pendiente_confirmacion', verificacion: 'rfc_distinto' });
    expect(e.correos).toHaveLength(0);
  });

  it('folio y receptor coinciden: se responde como siempre', async () => {
    const { deps, e } = await activaYConocida({ rfcsDocumento: ['AAA010101AAA'] });
    const r = await procesarCcpTimbrado(deps, { tenantId: TENANT, referencia: REFERENCIA, xml: xmlCcp(UUID_FISCAL, 'F-100', 'aaa010101aaa'), pdf: pdfSintetico() });
    expect(r).toMatchObject({ ok: true, estado: 'respondido', respondido: true });
    expect(r).not.toHaveProperty('verificacion');
    expect(e.correos).toHaveLength(1);
  });
});

describe('confirmarYResponder (la primera vez por cliente)', () => {
  it('una persona confirma: sale UN correo con los archivos guardados y la próxima vez ya no pide confirmación', async () => {
    const { deps, e } = dobleCcp();
    await procesarCcpTimbrado(deps, entrada());
    const fila = e.filas[0];
    expect(fila.estado).toBe('pendiente_confirmacion');
    const r = await confirmarYResponder(deps, TENANT, fila);
    expect(r).toEqual({ ok: true, respondido: true, estado: 'respondido' });
    expect(e.correos).toHaveLength(1);
    expect(e.correos[0].correo.asunto).toContain('SF-100');
    // Otro CCP del mismo cliente: ya conocido, sale solo.
    const r2 = await procesarCcpTimbrado(deps, entrada({ xml: xmlCcp('eeeeeeee-1111-4222-8333-ffffffffffff') }));
    expect(r2).toMatchObject({ estado: 'respondido', respondido: true });
    expect(e.correos).toHaveLength(2);
  });

  it('puede corregir el destino; uno inválido se rechaza sin mandar nada', async () => {
    const { deps, e } = dobleCcp();
    e.envios.set(`${TENANT}|${REFERENCIA}`, { envioId: 'e1', documentoId: 'd1', remitente: null, remitenteReconocido: null, folioDocumento: 'F-100', rfcsDocumento: [] });
    await procesarCcpTimbrado(deps, entrada());
    const fila = e.filas[0];
    expect(await confirmarYResponder(deps, TENANT, fila)).toEqual({ ok: false, motivo: 'sin_destino' });
    expect(await confirmarYResponder(deps, TENANT, fila, 'esto no es un correo')).toEqual({ ok: false, motivo: 'destino_invalido' });
    expect(e.correos).toHaveLength(0);
    expect(await confirmarYResponder(deps, TENANT, fila, ' Otro@Cliente.test ')).toMatchObject({ ok: true, respondido: true });
    expect(e.correos[0].para).toBe('otro@cliente.test');
  });

  it('no actúa sobre filas de otra flota, ya respondidas o que solo se guardaron', async () => {
    const { deps, e } = dobleCcp({ config: { activa: false } });
    await procesarCcpTimbrado(deps, entrada());
    const guardada = e.filas[0];
    expect(await confirmarYResponder(deps, TENANT, guardada)).toEqual({ ok: false, motivo: 'no_aplica' });
    expect(await confirmarYResponder(deps, OTRO_TENANT, guardada)).toEqual({ ok: false, motivo: 'no_encontrada' });
    expect(await confirmarYResponder(deps, TENANT, null)).toEqual({ ok: false, motivo: 'no_encontrada' });
    expect(await confirmarYResponder(deps, TENANT, { ...guardada, estado: 'respondido' })).toEqual({ ok: false, motivo: 'ya_respondida' });
    expect(e.correos).toHaveLength(0);
  });
});

describe('utilidades', () => {
  it('destinoDeRemitente saca el correo de «Nombre <a@b>» y de «a@b»', () => {
    expect(destinoDeRemitente('Ana <Ana@Ejemplo.test>')).toBe('ana@ejemplo.test');
    expect(destinoDeRemitente('solo@ejemplo.test')).toBe('solo@ejemplo.test');
    expect(destinoDeRemitente('sin correo')).toBeNull();
    expect(destinoDeRemitente(null)).toBeNull();
  });
  it('el correo lleva folio y UUID, sin texto libre ni etiquetas del folio', () => {
    const c = correoCcpTimbrado(UUID_FISCAL, 'F-1 <script>alert(1)</script>');
    expect(c.asunto).not.toMatch(/[<>]/);
    expect(c.datos).toEqual([['UUID fiscal', UUID_FISCAL]]);
    expect(correoCcpTimbrado(UUID_FISCAL, null).asunto).toBe('Carta Porte timbrada');
  });
  it('este módulo no timbra ni importa el camino del timbre', () => {
    const fuentes: Record<string, string> = {
      'ccp_respuesta.ts': readFileSync('src/lib/likida/carta_porte_docs/ccp_respuesta.ts', 'utf8'),
      'ccp_respuesta_repo.ts': readFileSync('src/lib/likida/carta_porte_docs/ccp_respuesta_repo.ts', 'utf8'),
    };
    for (const [f, src] of Object.entries(fuentes)) {
      expect(/from ['"][^'"]*(carta_porte_timbre|carta_porte_cfdi|\/pac\/|pac\/index|carta_porte_xml)['"]/.test(src), `${f} importa el timbre`).toBe(false);
      expect(/resolverPac|LIKIDA_PAC_|\.timbrar\(|timbrarCcp|timbrarCfdi/.test(src), `${f} llama al timbre`).toBe(false);
    }
  });
});

// F39 (escaneo de seguridad del 2-dic-2026): la respuesta sale POR CUENTA de una flota; el envío real consulta el plan de ESA flota
// (`enviarCorreo` con `tenantId` ⇒ `veredictoSalidasDeFlota`). La función de decisión tiene que decirle de cuál flota se trata.
describe('F39 · la respuesta le dice a `enviarCorreo` por cuenta de QUÉ flota sale', () => {
  it('el correo automático lleva el tenant de la fila (para que el plan de la flota frene o deje salir)', async () => {
    const { deps, e } = dobleCcp(); conClienteConocido(e);
    await procesarCcpTimbrado(deps, entrada());
    expect(e.correos).toHaveLength(1);
    expect(e.correos[0].tenantId).toBe(TENANT);
  });

  it('también la confirmación humana (la primera vez por cliente) manda el tenant de la fila', async () => {
    const { deps, e } = dobleCcp();
    await procesarCcpTimbrado(deps, entrada());
    await confirmarYResponder(deps, TENANT, e.filas[0]);
    expect(e.correos).toHaveLength(1);
    expect(e.correos[0].tenantId).toBe(TENANT);
  });

  it('un envío que el plan frenó (`rechazado`, plan_en_pausa) NO cuenta como respondido: la fila queda en error_envio y se puede reintentar', async () => {
    // R4-T8: el doble frena COMO EL `enviarCorreo` REAL, solo si la respuesta dice por cuenta de qué flota sale. Antes contestaba `rechazado` siempre,
    // y la prueba pasaba aunque el `tenantId` no viajara (era vacua).
    const { deps, e } = dobleCcp({ planFrenado: 'plan_en_pausa' }); conClienteConocido(e);
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'error_envio', respondido: false });
    expect(e.filas.find((f) => f.uuid === UUID_FISCAL)).toMatchObject({ estado: 'error_envio', respondidoEn: null });
    expect(e.logs.some((l) => l.evento === 'ccp_respuesta.correo_no_salio' && l.datos.motivo === 'rechazado')).toBe(true);
    expect(e.correos).toHaveLength(0);
    expect(e.intentos).toBe(1); // una pausa es una decisión, no una caída: no se reintenta
    expect(e.esperas).toEqual([]);
  });
});

// R4-T8: el plan de la flota que NO se pudo leer (`plan_ilegible`, que `enviarCorreo` no recuerda) frena el envío ANTES de hablar con el proveedor: no salió
// nada y repetirlo no puede duplicar. Antes dejaba una respuesta de una flota ACTIVA en `error_envio` hasta que una persona la reenviara (A37-S31-08).
describe('R4-T8 · un plan ilegible se reintenta; una pausa, una cancelación y un fallo ambiguo no', () => {
  const LLAVE = `ccp-${TENANT}-${UUID_FISCAL}`;
  const laFila = (e: ReturnType<typeof dobleCcp>['e']) => e.filas.find((f) => f.uuid === UUID_FISCAL)!;
  /** Cuenta los candados tomados y soltados y las llaves de idempotencia de cada intento. */
  function contar(deps: DepsCcp) {
    const c = { candados: 0, liberaciones: 0, llaves: [] as string[] };
    const marcar = deps.marcarRespondido; const liberar = deps.liberarRespuesta; const enviar = deps.enviarCorreo;
    deps.marcarRespondido = async (...a) => { const r = await marcar(...a); if (r) c.candados += 1; return r; };
    deps.liberarRespuesta = async (...a) => { c.liberaciones += 1; return liberar(...a); };
    deps.enviarCorreo = async (...a) => { c.llaves.push(a[3]); return enviar(...a); };
    return c;
  }

  it('las esperas son las declaradas: dos reintentos, y el segundo espera más', () => {
    expect(ESPERAS_PLAN_ILEGIBLE_MS).toEqual([500, 1_500]);
  });

  it('la lectura del plan falla dos veces y a la tercera sale: UNA respuesta, la misma llave, el candado se toma una vez y no se suelta entre intentos', async () => {
    const { deps, e } = dobleCcp({ planFrenado: ['plan_ilegible', 'plan_ilegible'] }); conClienteConocido(e);
    const c = contar(deps);
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'respondido', respondido: true });
    expect(e.intentos).toBe(3);
    expect(e.esperas).toEqual([500, 1_500]);
    expect(e.correos).toHaveLength(1);
    expect(c).toEqual({ candados: 1, liberaciones: 0, llaves: [LLAVE, LLAVE, LLAVE] });
    expect(laFila(e)).toMatchObject({ estado: 'respondido' });
    expect(e.logs.filter((l) => l.evento === 'ccp_respuesta.plan_ilegible_reintento')).toHaveLength(2);
  });

  it('si el plan sigue sin poder leerse tras los reintentos: error_envio, sin correo y el candado se suelta UNA vez; un nuevo aviso no lo reenvía solo y la persona sí', async () => {
    const { deps, e } = dobleCcp({ planFrenado: 'plan_ilegible' }); conClienteConocido(e);
    const c = contar(deps);
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'error_envio', respondido: false });
    expect(e.intentos).toBe(1 + ESPERAS_PLAN_ILEGIBLE_MS.length);
    expect(e.esperas).toEqual([500, 1_500]);
    expect(e.correos).toHaveLength(0);
    expect(c).toMatchObject({ candados: 1, liberaciones: 1 });
    expect(laFila(e)).toMatchObject({ estado: 'error_envio', respondidoEn: null });
    // El plan vuelve. Un nuevo aviso del TMS del mismo UUID NO reenvía (A37-S31-08); la persona que confirma, sí, y sale una sola vez.
    e.planFrenado = null;
    const otro = await procesarCcpTimbrado(deps, entrada());
    expect(otro).toMatchObject({ duplicado: true, estado: 'error_envio', respondido: false });
    expect(e.correos).toHaveLength(0);
    expect(await confirmarYResponder(deps, TENANT, laFila(e))).toEqual({ ok: true, respondido: true, estado: 'respondido' });
    expect(e.correos).toHaveLength(1);
  });

  it('la confirmación humana también reintenta un plan ilegible', async () => {
    const { deps, e } = dobleCcp();
    await procesarCcpTimbrado(deps, entrada()); // primera vez por cliente: queda pendiente de confirmar
    e.planFrenado = ['plan_ilegible'];
    expect(await confirmarYResponder(deps, TENANT, laFila(e))).toEqual({ ok: true, respondido: true, estado: 'respondido' });
    expect(e.intentos).toBe(2);
    expect(e.esperas).toEqual([500]);
    expect(e.correos).toHaveLength(1);
  });

  it.each(['plan_en_pausa', 'plan_cancelada'])('%s es una decisión, no una caída: UN intento, sin esperas, error_envio', async (motivo) => {
    const { deps, e } = dobleCcp({ planFrenado: motivo }); conClienteConocido(e);
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toMatchObject({ estado: 'error_envio', respondido: false });
    expect(e.intentos).toBe(1);
    expect(e.esperas).toEqual([]);
  });

  it.each([
    ['el proveedor rechazó (HTTP 500)', { ok: false, motivo: 'rechazado', detalle: 'HTTP 500', status: 500 }],
    ['la red falló a media respuesta (ambiguo)', { ok: false, motivo: 'red', detalle: 'timeout' }],
    ['no hay llave de correo', { ok: false, motivo: 'sin_configurar' }],
  ] as const)('%s: UN intento, sin esperas (un reintento ciego podría duplicar PDF y XML al cliente, A37-S31-08)', async (_n, resultado) => {
    const { deps, e } = dobleCcp(); conClienteConocido(e);
    let llamadas = 0;
    deps.enviarCorreo = async () => { llamadas += 1; return resultado; };
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toMatchObject({ estado: 'error_envio', respondido: false });
    expect(llamadas).toBe(1);
    expect(e.esperas).toEqual([]);
  });
});

// R4 (retoque 1): `/v1/ccp-timbrado` vive con `maxDuration = 30` y los reintentos corren con el candado YA tomado. Una lectura del plan que se cuelga
// gasta su tope en cada intento: si la plataforma mata la función a media espera, la fila queda «respondido» sin correo y el reintento del TMS la ve
// duplicada. Pasados ~10 s desde el primer intento ya no arranca ningún otro. Reloj simulado: nadie duerme de verdad.
describe('R4 · los reintentos de un plan ilegible no estiran la llamada más allá de ~10 s', () => {
  const laFila = (e: ReturnType<typeof dobleCcp>['e']) => e.filas.find((f) => f.uuid === UUID_FISCAL)!;

  it.each([
    ['una caída rápida (< 1 s)', 300, 3],
    ['una caída de ~2 s', 2_000, 3],
    ['una lectura lenta (4 s)', 4_000, 2],
    ['una lectura colgada hasta el tope de consulta (8 s)', 8_000, 2],
    ['una lectura colgada hasta la red de seguridad (9.5 s)', 9_500, 1],
    ['una lectura que tarda más que todo el margen (20 s)', 20_000, 1],
  ])('%s (%i ms por intento): %i intentos, ninguno arranca a los 10 s o después, y queda en error_envio con el candado suelto', async (_n, duracion, intentos) => {
    const { deps, e } = dobleCcp({ planFrenado: 'plan_ilegible', duracionIntentoMs: duracion }); conClienteConocido(e);
    let liberaciones = 0;
    const liberar = deps.liberarRespuesta;
    deps.liberarRespuesta = async (...a) => { liberaciones += 1; return liberar(...a); };
    const r = await procesarCcpTimbrado(deps, entrada());
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'error_envio', respondido: false });
    expect(e.intentos).toBe(intentos);
    expect(e.esperas).toEqual([500, 1_500].slice(0, intentos - 1));
    expect(Math.max(...e.arranquesMs)).toBeLessThan(PRESUPUESTO_REINTENTO_PLAN_MS);
    expect(liberaciones).toBe(1);
    expect(laFila(e)).toMatchObject({ estado: 'error_envio', respondidoEn: null });
    expect(e.correos).toHaveLength(0);
    expect(e.logs.filter((l) => l.evento === 'ccp_respuesta.plan_ilegible_sin_reintento')).toHaveLength(intentos < 3 ? 1 : 0);
  });

  it('el margen declarado es de 10 s', () => {
    expect(PRESUPUESTO_REINTENTO_PLAN_MS).toBe(10_000);
  });

  it('con caídas de ~2 s, la tercera todavía alcanza a salir (como siempre)', async () => {
    const { deps, e } = dobleCcp({ planFrenado: ['plan_ilegible', 'plan_ilegible'], duracionIntentoMs: 2_000 }); conClienteConocido(e);
    expect(await procesarCcpTimbrado(deps, entrada())).toMatchObject({ estado: 'respondido', respondido: true });
    expect(e.arranquesMs).toEqual([0, 2_500, 6_000]);
    expect(e.correos).toHaveLength(1);
  });

  it('el margen se cuenta desde el PRIMER intento, no desde que empezó la llamada: un reloj ya avanzado no quita reintentos', async () => {
    const { deps, e } = dobleCcp({ planFrenado: ['plan_ilegible', 'plan_ilegible'], duracionIntentoMs: 2_000, relojMs: 1_700_000_000_000 }); conClienteConocido(e);
    expect(await procesarCcpTimbrado(deps, entrada())).toMatchObject({ respondido: true });
    expect(e.intentos).toBe(3);
  });

  it('la confirmación humana respeta el mismo margen', async () => {
    const { deps, e } = dobleCcp();
    await procesarCcpTimbrado(deps, entrada()); // queda pendiente de confirmar
    e.planFrenado = 'plan_ilegible'; e.duracionIntentoMs = 9_500;
    expect(await confirmarYResponder(deps, TENANT, laFila(e))).toMatchObject({ respondido: false, estado: 'error_envio' });
    expect(e.intentos).toBe(1);
    expect(e.esperas).toEqual([]);
  });
});
