import { describe, expect, it } from 'vitest';
import { autenticacionDelProveedor, autenticacionDeRemitente, evaluarRemitente } from './autenticacion_entrante';

const ar = (v: string) => [{ name: 'Authentication-Results', value: v }];

describe('autenticacionDeRemitente', () => {
  it('sin cabeceras o sin Authentication-Results: sin_informacion', () => {
    expect(autenticacionDeRemitente(undefined, 'b.test')).toBe('sin_informacion');
    expect(autenticacionDeRemitente([], 'b.test')).toBe('sin_informacion');
    expect(autenticacionDeRemitente({ Subject: 'x' }, 'b.test')).toBe('sin_informacion');
  });
  it('SPF o DKIM pasado y alineado: verificado', () => {
    expect(autenticacionDeRemitente(ar('mx.x.com; spf=pass smtp.mailfrom=b.test; dkim=fail header.d=otro.com'), 'b.test')).toBe('verificado');
    expect(autenticacionDeRemitente(ar('mx.x.com; spf=fail smtp.mailfrom=b.test; dkim=pass header.d=b.test'), 'b.test')).toBe('verificado');
    expect(autenticacionDeRemitente({ 'authentication-results': 'mx; dkim=pass header.d=b.test' }, 'b.test')).toBe('verificado');
  });
  it('fail en ambos, softfail o none: rechazado (falla cerrado)', () => {
    expect(autenticacionDeRemitente(ar('mx; spf=fail smtp.mailfrom=b.test; dkim=fail header.d=b.test'), 'b.test')).toBe('rechazado');
    expect(autenticacionDeRemitente(ar('mx; spf=softfail smtp.mailfrom=b.test; dkim=none'), 'b.test')).toBe('rechazado');
  });
  it('pasó, pero para otro dominio (no alineado con el From): rechazado', () => {
    expect(autenticacionDeRemitente(ar('mx; spf=pass smtp.mailfrom=atacante.com; dkim=pass header.d=atacante.com'), 'b.test')).toBe('rechazado');
  });
  it('cabecera ARC o ajena no cuenta', () => {
    expect(autenticacionDeRemitente([{ name: 'ARC-Authentication-Results', value: 'i=1; mx; spf=pass' }], 'b.test')).toBe('sin_informacion');
  });
});

describe('evaluarRemitente: lo que calculó el proveedor', () => {
  const LISTA = ['cliente.example', 'ana@otro.example'];
  it('solo dmarc «pass», exacto, verifica', () => {
    expect(autenticacionDelProveedor({ spf: 'fail', dkim: 'pass', dmarc: 'pass' })).toBe('verificado');
    expect(autenticacionDelProveedor({ spf: 'pass', dkim: 'pass', dmarc: 'fail' })).toBe('rechazado');
    for (const a of [undefined, null, 'pass', [], {}, { spf: 'pass', dkim: 'pass' }, { dmarc: 'PASS' }, { dmarc: 'gray' }, { dmarc: true }]) expect(autenticacionDelProveedor(a)).toBe('sin_informacion');
  });
  it('reconocido = en la lista Y verificado', () => {
    expect(evaluarRemitente('Ana <ana@cliente.example>', { dmarc: 'pass' }, LISTA)).toEqual({ direccion: 'ana@cliente.example', autenticacion: 'verificado', enLista: true, reconocido: true });
    expect(evaluarRemitente('ana@cliente.example', undefined, LISTA)).toMatchObject({ enLista: true, reconocido: false, autenticacion: 'sin_informacion' });
    expect(evaluarRemitente('x@ajeno.example', { dmarc: 'pass' }, LISTA)).toMatchObject({ enLista: false, reconocido: false });
    expect(evaluarRemitente('x@ajeno.example', { dmarc: 'pass' }, [])).toMatchObject({ enLista: null, reconocido: false });
  });
  it('un From con varias direcciones no es de nadie: no dice cuál comprobó el proveedor', () => {
    for (const from of ['x@ajeno.example, Ana <ana@cliente.example>', 'X <x@ajeno.example>, <ana@cliente.example>', 'x@ajeno.example, ana@cliente.example']) {
      expect(evaluarRemitente(from, { dmarc: 'pass' }, LISTA)).toMatchObject({ direccion: null, reconocido: false });
    }
    for (const from of ['"Pérez, Ana" <ana@cliente.example>', 'Pérez, Ana <ana@cliente.example>', '"x@ajeno.example, Ana" <ana@cliente.example>', 'ana@cliente.example <ana@cliente.example>']) {
      expect(evaluarRemitente(from, { dmarc: 'pass' }, LISTA)).toMatchObject({ direccion: 'ana@cliente.example', reconocido: true });
    }
  });
  it('el nombre visible no cuenta, aunque el dominio de quien manda sí autentique', () => {
    expect(evaluarRemitente('"ana@cliente.example" <x@ajeno.example>', { dmarc: 'pass' }, LISTA)).toMatchObject({ direccion: 'x@ajeno.example', reconocido: false });
  });
});
