import { describe, it, expect, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// C31 · H13-03 (auditoría 30-nov-2026): el aviso integral de una flota que manda
// la nómina por correo tiene que DECIRLO — qué datos (incluida la pensión
// alimenticia), para qué, a quién va y cuánto se conserva — y dar un contacto
// que funcione sin WhatsApp. Las flotas sin ese canal conservan su texto
// byte por byte: su firma de versión no cambia y no se les reenvía nada.
// ═══════════════════════════════════════════════════════════════════════════

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => { throw new Error('sin base en esta prueba'); } }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const { avisoIntegral, versionAvisoVigente } = await import('./privacidad');
const { LEGAL_CONFIG, LEGAL_PLACEHOLDERS } = await import('@/lib/legal/config');

const BASE = {
  razonSocial: 'TRANSPORTES PÉREZ SA DE CV',
  nombreFlota: 'Pérez',
  domicilio: 'Calle 1, Mérida',
  urlAvisoIntegral: 'https://app.likida.ai/aviso/11111111-1111-4111-8111-111111111111?k=abc',
  contactoPrivacidad: null,
  gps: 'sin_conector' as const,
};

const texto = (secciones: ReturnType<typeof avisoIntegral>) =>
  secciones.map((s) => [s.titulo, ...s.parrafos].join('\n')).join('\n\n');

describe('aviso integral — nómina por correo', () => {
  it('sin el canal de correo, el texto y la versión son los de siempre', () => {
    expect(versionAvisoVigente({ ...BASE, nominaPorCorreo: false }).version).toBe(versionAvisoVigente(BASE).version);
    expect(texto(avisoIntegral(BASE))).not.toMatch(/n[oó]mina|Infonavit/i);
  });

  it('con el canal de correo declara los datos de nómina, la pensión alimenticia, el destino y el plazo', () => {
    const t = texto(avisoIntegral({ ...BASE, nominaPorCorreo: true }));
    for (const debe of [/desglose de pago/i, /IMSS/, /Infonavit/, /Fonacot/, /préstamo/i, /pensión alimenticia/i,
      /Recursos Humanos/, /proveedor de envío de correo/i, /Excel/, /CFF art\. 30/, /terminar tu empresa el servicio/i]) {
      expect(t).toMatch(debe);
    }
    expect(versionAvisoVigente({ ...BASE, nominaPorCorreo: true }).version).not.toBe(versionAvisoVigente(BASE).version);
  });

  it('da un contacto que no depende de WhatsApp: el de la flota o, si falta, el de Likida como encargada (configurable)', () => {
    const sinContacto = texto(avisoIntegral({ ...BASE, nominaPorCorreo: true }));
    expect(sinContacto).toContain(LEGAL_CONFIG.contactoConfigurado ?? LEGAL_PLACEHOLDERS.contacto);
    const conContacto = texto(avisoIntegral({ ...BASE, nominaPorCorreo: true, contactoPrivacidad: 'privacidad@perez.mx' }));
    expect(conContacto).toContain('privacidad@perez.mx');
  });
});
