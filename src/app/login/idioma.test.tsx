import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const { VistaLogin } = await import('./vista-login');
const { mensajeDeError } = await import('@/lib/auth/motivo_login');
const { login: loginEs } = await import('@/lib/i18n/es/login');
const { login: loginEn } = await import('@/lib/i18n/en/login');
const { crearTraductor } = await import('@/lib/i18n/traducir');

const base = { next: '/dashboard', enviado: false, reenviado: false, entrarConGoogle: () => {}, entrarConEmail: () => {} };
const en = crearTraductor<typeof loginEs>('en', loginEn, loginEs);
const html = (props: Partial<Parameters<typeof VistaLogin>[0]>) => renderToStaticMarkup(VistaLogin({ ...base, ...props }));

describe('/login por idioma', () => {
  it('sin traductor dice lo de siempre, en español, sin atributo lang', () => {
    const h = html({});
    expect(h).toContain('Entra a tu flota');
    expect(h).toContain('Enviarme un enlace de acceso');
    expect(h).toContain('<a href="/terminos">Términos de Servicio</a>');
    expect(h).not.toContain('lang=');
  });

  it('con el traductor en inglés cambia el texto y conserva los dos enlaces legales', () => {
    const h = html({ tr: en, enviado: true });
    expect(html({ tr: en })).toContain('Sign in to your fleet');
    expect(html({ tr: en })).toContain('Send me a sign-in link');
    expect(h).toContain('We sent a link to your email.');
    expect(h).toContain('<a href="/terminos">Terms of Service</a>');
    expect(h).toContain('<a href="/privacidad">Privacy Notice</a>');
    expect(h).toContain('lang="en"');
    expect(h).not.toContain('Entra a');
  });

  it('cada motivo de fallo dice lo mismo que `mensajeDeError` en español y habla del enlace, no de la cuenta, en inglés', () => {
    for (const motivo of ['caducado', 'caducado_reciente', 'navegador', 'codigo', '1']) {
      expect(html({ error: motivo })).toContain(mensajeDeError(motivo).replace(/&/g, '&amp;'));
      expect(html({ error: motivo, tr: en })).not.toContain('Algo falló');
    }
    expect(html({ error: 'caducado', tr: en })).toContain('That link was already used or has expired');
  });
});
