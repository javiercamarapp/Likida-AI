import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Conector } from '@/lib/likida/conexiones';
import type { RegistroWebhook } from '@/lib/likida/fuentes/registro_webhook';
import { evaluarFuentes } from '@/lib/likida/fuentes/estado';
import { armarTarjetas } from './fuentes-tarjetas';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => '/dashboard/conexiones', useSearchParams: () => new URLSearchParams() }));
import { VistaAvanzado, VistaConexiones } from './vista';
import { SeccionIntegraciones } from './seccion-integraciones';
import { catalogoIntegraciones } from '@/lib/likida/integraciones';

const conectores: Conector[] = [
  { id: 'whatsapp', nombre: 'WhatsApp (choferes y oficina)', estado: 'sin_configurar', detalle: 'No configurado.', falta: [] },
  { id: 'correo', nombre: 'Correo de avisos', estado: 'incompleto', detalle: 'Configurado.', falta: ['activar el envío'] },
  { id: 'timbrado', nombre: 'Emisión de CFDI (timbrado)', estado: 'ensayo', detalle: 'En ensayo.', falta: [] },
];
const AHORA = Date.UTC(2026, 11, 18, 20);
const registro: RegistroWebhook = { bitacoras: 5, empujes: [{ en: '2026-12-18T14:00:00Z', bitacoras: 5, retenidas: 2 }] };
const pintar = (o: Partial<Parameters<typeof VistaConexiones>[0]> = {}) => renderToStaticMarkup(
  <VistaConexiones registro={registro} hrefDe={(id) => `/dashboard/conexiones${id ? `?ver=${id}` : ''}`} tFuentes={(k) => k}
    tarjetas={armarTarjetas({ conectores, registro, ahoraMs: AHORA, evaluaciones: evaluarFuentes([{ id: 'whatsapp', lectura: 'medida', configurada: false, ultimaSenalMs: null }, { id: 'correo', lectura: 'caida', configurada: false, ultimaSenalMs: null }], AHORA) })} {...o} />);

describe('Conexiones: cinco fuentes con su estado medido y el registro del webhook', () => {
  it('pinta las cinco fuentes, y ni SAP ni Telepeaje (no son conexiones reales)', () => {
    const h = pintar();
    for (const x of ['TMS de la flota (webhook)', 'Correo (buzón de facturas)', 'Proveedor de GPS', 'WhatsApp Business', 'Timbrado de CFDI (PAC)']) expect(h).toContain(x);
    expect(h).not.toMatch(/\bSAP\b|Telepeaje/);
  });
  it('el estado va como insignia con texto (nunca solo color) y una lectura caída no se pinta como sin conectar', () => {
    const h = pintar();
    for (const x of ['Conectada', 'Sin conectar', 'En ensayo', 'Sin dato']) expect(h).toContain(`>${x}<`);
  });
  it('el registro dice cuándo, cuántas y con qué resultado; sin HTTP ni tiempos de respuesta', () => {
    const h = pintar();
    expect(h).toContain('Recibidas, 2 retenidas para revisión');
    expect(h).not.toMatch(/HTTP|\d+ ms/);
    expect(pintar({ registro: null })).toContain('No se pudo leer el registro del webhook');
  });
  it('ni la dirección del webhook ni un secreto salen en la pantalla principal, tampoco en el detalle', () => {
    for (const abierta of [null, 'tms', 'gps'] as const) expect(pintar({ abierta }).replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\/|\/api\/|secreto/i);
    expect(renderToStaticMarkup(<VistaAvanzado conectores={conectores} endpointTms="https://x.test/api/v1/liquidaciones-externas/desgloses" />)).toContain('https://x.test/api/v1/liquidaciones-externas/desgloses');
  });
  it('no filtra nombres de proveedores de infraestructura al cliente', () => {
    expect(pintar()).not.toMatch(/Resend|marketplace de Vercel/);
  });
});

describe('Logos de cada fuente', () => {
  it('sin nada conectado enseña con qué es compatible; con proveedor puesto, solo el suyo', () => {
    expect(pintar()).toContain('data-marca="navixy"');
    const h = pintar({ marcas: { tms: 'data:image/webp;base64,AAAA', gps: ['Samsara'], pac: 'sw' } });
    expect(h).toContain('src="data:image/webp;base64,AAAA"');
    expect(h.match(/logo-m logo-m--varios/g)).toHaveLength(1); // solo el correo sigue con dos
    expect(h).toContain('data-marca="sw"');
  });
  it('el logo de una flota no sale si no lo tiene: queda el icono', () => {
    expect(pintar()).not.toContain('logo-m--flota');
  });
});

describe('Catálogo de sistemas: logos oficiales', () => {
  it('cada sistema lleva el logo de su marca, ninguno el icono genérico', () => {
    const html = renderToStaticMarkup(<SeccionIntegraciones integraciones={catalogoIntegraciones({ credencialesRastreo: 0 })} />);
    expect(html).toContain('data-marca="excel"');
    expect(html).toContain('data-marca="sap"');
    expect(html).toContain('data-marca="whatsapp"');
    for (const m of ['contpaqi', 'aspel', 'samsara', 'geotab', 'wialon', 'navixy', 'pase', 'iave', 'televia', 'gmail', 'outlook']) expect(html).toContain(`data-marca="${m}"`);
    expect(html).not.toContain('data-marca="generico"');
    expect(html).not.toContain('etiqueta-mono');
  });
});
