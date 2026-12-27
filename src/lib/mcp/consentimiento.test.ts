import { describe, it, expect } from 'vitest';
import { publico as ES } from '@/lib/i18n/es/publico';
import { publico as EN } from '@/lib/i18n/en/publico';
import {
  perfilDeDestino, requiereConfirmacionReforzada, confirmacionValida, FRASES_LOOPBACK, evaluarConsentimiento,
} from './consentimiento';

describe('perfilDeDestino', () => {
  it('claude.ai y chatgpt.com son conocidos; enseña el host', () => {
    expect(perfilDeDestino('https://claude.ai/api/mcp/auth_callback')).toMatchObject({ host: 'claude.ai', conocido: true, loopback: false });
    expect(perfilDeDestino('https://chatgpt.com/connector_platform_oauth_redirect')).toMatchObject({ host: 'chatgpt.com', conocido: true });
  });
  // F142: antes esta prueba afirmaba `conocido: true`; el loopback no identifica al programa que lo pide.
  it('loopback NO es un destino conocido y se marca como la propia máquina', () => {
    expect(perfilDeDestino('http://localhost:53124/callback')).toMatchObject({ hostname: 'localhost', host: 'localhost:53124', conocido: false, loopback: true });
  });
  it('un host desconocido NO es conocido y el host se muestra completo', () => {
    expect(perfilDeDestino('https://atacante.tld/cb')).toMatchObject({ host: 'atacante.tld', conocido: false });
  });
  it('un host que solo se PARECE a uno conocido no lo es', () => {
    for (const u of [
      'https://claude.ai.atacante.tld/cb',
      'https://atacante.tld/claude.ai/cb',
      'https://xclaude.ai/cb',
      'https://claude.ai:8443/cb',
      'https://claude.ai.@atacante.tld/cb',
    ]) {
      expect(perfilDeDestino(u)?.conocido, u).toBe(false);
    }
  });
  it('F36: el host solo no basta — una ruta de GPT de terceros en chatgpt.com / chat.openai.com NO es un destino conocido, y la pantalla no la presenta como tal', () => {
    for (const u of [
      'https://chatgpt.com/aip/g-0123456789abcdef/oauth/callback',
      'https://chat.openai.com/aip/g-0123456789abcdef/oauth/callback',
      'https://claude.ai/otra/ruta',
      'https://chatgpt.com/connector_platform_oauth_redirect?x=1',
    ]) {
      expect(perfilDeDestino(u)?.conocido, u).toBe(false);
    }
    // El host sigue mostrándose completo: quien consiente lo lee igual.
    expect(perfilDeDestino('https://chatgpt.com/aip/g-abc/oauth/callback')).toMatchObject({ host: 'chatgpt.com', conocido: false, loopback: false });
  });
  it('una URL inválida no tiene perfil', () => {
    expect(perfilDeDestino('no-es-url')).toBeNull();
  });
});

describe('confirmación reforzada (alcance de dinero)', () => {
  it('solo el área de dinero la exige', () => {
    expect(requiereConfirmacionReforzada(['operacion', 'dinero'])).toBe(true);
    expect(requiereConfirmacionReforzada(['operacion', 'administracion'])).toBe(false);
    expect(requiereConfirmacionReforzada([])).toBe(false);
  });
  it('exige escribir EXACTAMENTE el host de destino', () => {
    const u = 'https://claude.ai/api/mcp/auth_callback';
    expect(confirmacionValida(u, 'claude.ai')).toBe(true);
    expect(confirmacionValida(u, '  Claude.AI. ')).toBe(true);
    expect(confirmacionValida(u, 'claude')).toBe(false);
    expect(confirmacionValida(u, 'claude.ai.evil.tld')).toBe(false);
    expect(confirmacionValida(u, '')).toBe(false);
    expect(confirmacionValida(u, null)).toBe(false);
    expect(confirmacionValida(u, undefined)).toBe(false);
  });
  // F142: antes bastaba teclear «localhost», que no dice nada de quién pide el acceso.
  it('en loopback se exige afirmar que la persona inició la conexión; el nombre de host ya no basta', () => {
    for (const u of ['http://localhost:53124/cb', 'http://127.0.0.1/cb']) {
      for (const mal of ['localhost', 'localhost:53124', '127.0.0.1', 'conexión', '']) expect(confirmacionValida(u, mal), mal).toBe(false);
      for (const bien of [FRASES_LOOPBACK.es, FRASES_LOOPBACK.en, ' Yo  inicie esta conexion. ', 'I started this connection']) expect(confirmacionValida(u, bien), bien).toBe(true);
    }
    // Y la frase no sirve para un destino que no es loopback.
    expect(confirmacionValida('https://claude.ai/api/mcp/auth_callback', FRASES_LOOPBACK.es)).toBe(false);
  });

  it('la pantalla pide en cada idioma exactamente la frase que se acepta', () => {
    expect(ES['mcp.consent.reforzada_loopback']).toContain(FRASES_LOOPBACK.es);
    expect(EN['mcp.consent.reforzada_loopback'].toLowerCase()).toContain(FRASES_LOOPBACK.en);
  });
});

describe('evaluarConsentimiento (lo que decide el server action)', () => {
  const base = { redirectUri: 'https://claude.ai/api/mcp/auth_callback', areas: ['operacion'], confirmacion: '' };

  it('cliente aprobado, sin dinero: basta el clic', () => {
    expect(evaluarConsentimiento({ ...base, estadoCliente: 'aprobado' })).toEqual({ ok: true });
  });
  it('un cliente pendiente o rechazado NUNCA consiente, aunque lo manden por POST a mano', () => {
    expect(evaluarConsentimiento({ ...base, estadoCliente: 'pendiente' })).toEqual({ ok: false, motivo: 'cliente_no_aprobado' });
    expect(evaluarConsentimiento({ ...base, estadoCliente: 'rechazado' })).toEqual({ ok: false, motivo: 'cliente_no_aprobado' });
  });
  it('con dinero en el alcance y sin confirmación, no pasa', () => {
    expect(evaluarConsentimiento({ ...base, estadoCliente: 'aprobado', areas: ['operacion', 'dinero'] }))
      .toEqual({ ok: false, motivo: 'falta_confirmacion' });
  });
  it('con dinero y el host tecleado bien, pasa; con otro host, no', () => {
    expect(evaluarConsentimiento({ ...base, estadoCliente: 'aprobado', areas: ['dinero'], confirmacion: 'claude.ai' })).toEqual({ ok: true });
    expect(evaluarConsentimiento({ ...base, estadoCliente: 'aprobado', areas: ['dinero'], confirmacion: 'atacante.tld' }))
      .toEqual({ ok: false, motivo: 'falta_confirmacion' });
  });
  it('un destino inválido se niega', () => {
    expect(evaluarConsentimiento({ ...base, estadoCliente: 'aprobado', redirectUri: 'zzz' })).toEqual({ ok: false, motivo: 'destino_invalido' });
  });
});
