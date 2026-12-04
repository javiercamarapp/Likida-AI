import { describe, it, expect } from 'vitest';
import { vieneDeNuestroSitio, vieneDeNuestraPantalla, escribe } from './csrf';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA PROD (22-ago-2026) · SEG-9 — las escrituras por cookie no miraban
// de dónde venían.
//
// `/api/admin/palette` APAGA INTERRUPTORES (el kill switch global incluido) y
// `/v1/*` da de alta viajes y unidades; las dos aceptan la cookie de sesión.
// `sameSite: 'lax'` lo mitiga, pero es una decisión del navegador, no nuestra:
// se apaga sola el día que alguien necesite `sameSite: 'none'`, y ninguna
// prueba se pondría roja.
// ═══════════════════════════════════════════════════════════════════════════

const pedir = (cabeceras: Record<string, string>) =>
  new Request('https://app.likida.ai/api/admin/palette', { method: 'POST', headers: cabeceras });

describe('vieneDeNuestroSitio', () => {
  it('Sec-Fetch-Site manda: same-origin y none pasan', () => {
    expect(vieneDeNuestroSitio(pedir({ 'sec-fetch-site': 'same-origin', host: 'app.likida.ai' }))).toBe(true);
    expect(vieneDeNuestroSitio(pedir({ 'sec-fetch-site': 'none' }))).toBe(true);
  });

  it('cross-site NO pasa, ni aunque el Origin diga lo que sea', () => {
    expect(vieneDeNuestroSitio(pedir({
      'sec-fetch-site': 'cross-site', origin: 'https://app.likida.ai', host: 'app.likida.ai',
    }))).toBe(false);
  });

  it('same-site tampoco: likida.ai y app.likida.ai son orígenes distintos', () => {
    expect(vieneDeNuestroSitio(pedir({ 'sec-fetch-site': 'same-site', host: 'app.likida.ai' }))).toBe(false);
  });

  it('sin Sec-Fetch-Site se compara el Origin contra el host de la petición', () => {
    expect(vieneDeNuestroSitio(pedir({ origin: 'https://app.likida.ai', host: 'app.likida.ai' }))).toBe(true);
    expect(vieneDeNuestroSitio(pedir({ origin: 'https://evil.example', host: 'app.likida.ai' }))).toBe(false);
    // Iframe aislado: el Origin literal "null" no coincide con nada.
    expect(vieneDeNuestroSitio(pedir({ origin: 'null', host: 'app.likida.ai' }))).toBe(false);
  });

  it('x-forwarded-host gana cuando hay un proxy delante', () => {
    expect(vieneDeNuestroSitio(pedir({
      origin: 'https://app.likida.ai', 'x-forwarded-host': 'app.likida.ai', host: 'interno.vercel.app',
    }))).toBe(true);
  });

  it('sin NINGUNA de las dos cabeceras pasa: eso no es un navegador', () => {
    // Un CSRF es, por definición, un navegador — y un navegador siempre manda
    // Origin en un POST cross-site. Aquí quien llama es curl, un TMS o un
    // cron: rechazarlo rompería integraciones sin cerrarle la puerta a nadie.
    expect(vieneDeNuestroSitio(pedir({ host: 'app.likida.ai' }))).toBe(true);
  });
});

describe('CT-SEG-17 · Referer cuando no hay Sec-Fetch ni Origin (navegador viejo)', () => {
  it('Referer de otro sitio NO pasa', () => {
    expect(vieneDeNuestroSitio(pedir({ host: 'app.likida.ai', referer: 'https://malo.example/pagina' }))).toBe(false);
  });
  it('Referer de nuestro host pasa', () => {
    expect(vieneDeNuestroSitio(pedir({ host: 'app.likida.ai', referer: 'https://app.likida.ai/dashboard/x' }))).toBe(true);
  });
  it('Referer ilegible no pasa', () => {
    expect(vieneDeNuestroSitio(pedir({ host: 'app.likida.ai', referer: 'no-es-url' }))).toBe(false);
  });
  it('Sec-Fetch-Site y Origin siguen mandando sobre el Referer', () => {
    expect(vieneDeNuestroSitio(pedir({ 'sec-fetch-site': 'same-origin', host: 'app.likida.ai', referer: 'https://malo.example/' }))).toBe(true);
    expect(vieneDeNuestroSitio(pedir({ origin: 'https://app.likida.ai', host: 'app.likida.ai', referer: 'https://malo.example/' }))).toBe(true);
  });
});

describe('escribe', () => {
  it('solo los métodos que cambian algo', () => {
    expect(['POST', 'PUT', 'PATCH', 'DELETE'].every(escribe)).toBe(true);
    expect(['GET', 'HEAD', 'OPTIONS'].some(escribe)).toBe(false);
  });
});

// F35 (escaneo 2-dic-2026): `Sec-Fetch-Site: none` (enlace de un correo de escritorio, marcador, barra de direcciones) pasaba la comprobación
// y las tres GET que escriben (carta-porte-docs, carta-porte-xml, export/pdf/[id]) sellaban estado con solo abrir un enlace ajeno.
describe('vieneDeNuestraPantalla (F35: GET que escribe)', () => {
  const get = (cabeceras: Record<string, string>) => new Request('https://app.likida.ai/api/export/carta-porte-docs', { headers: cabeceras });

  it('none NO pasa (la diferencia con vieneDeNuestroSitio, que lo deja pasar)', () => {
    expect(vieneDeNuestroSitio(get({ 'sec-fetch-site': 'none' }))).toBe(true);
    expect(vieneDeNuestraPantalla(get({ 'sec-fetch-site': 'none' }))).toBe(false);
    // Ni aunque lo acompañen un Referer o un Origin nuestros: Sec-Fetch-Site lo pone el navegador y manda.
    expect(vieneDeNuestraPantalla(get({ 'sec-fetch-site': 'none', host: 'app.likida.ai', referer: 'https://app.likida.ai/dashboard' }))).toBe(false);
    expect(vieneDeNuestraPantalla(get({ 'sec-fetch-site': 'none', host: 'app.likida.ai', origin: 'https://app.likida.ai' }))).toBe(false);
  });

  it('el botón del panel (enlace del mismo origen) sigue pasando', () => {
    expect(vieneDeNuestraPantalla(get({ 'sec-fetch-site': 'same-origin', host: 'app.likida.ai' }))).toBe(true);
  });

  it('cross-site y same-site siguen sin pasar', () => {
    expect(vieneDeNuestraPantalla(get({ 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(vieneDeNuestraPantalla(get({ 'sec-fetch-site': 'same-site', host: 'app.likida.ai' }))).toBe(false);
  });

  it('sin Fetch Metadata decide lo de siempre: Origin, luego Referer, y sin nada pasa (curl, TMS, cron)', () => {
    expect(vieneDeNuestraPantalla(get({ origin: 'https://app.likida.ai', host: 'app.likida.ai' }))).toBe(true);
    expect(vieneDeNuestraPantalla(get({ origin: 'https://evil.example', host: 'app.likida.ai' }))).toBe(false);
    expect(vieneDeNuestraPantalla(get({ host: 'app.likida.ai', referer: 'https://app.likida.ai/dashboard/carta-porte' }))).toBe(true);
    expect(vieneDeNuestraPantalla(get({ host: 'app.likida.ai', referer: 'https://malo.example/x' }))).toBe(false);
    expect(vieneDeNuestraPantalla(get({ host: 'app.likida.ai' }))).toBe(true);
  });
});
