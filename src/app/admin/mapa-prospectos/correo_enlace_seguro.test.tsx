// ═══════════════════════════════════════════════════════════════════════════
// F29 (escaneo Claude Security, 2-dic-2026), EN EL RENDER — el correo de un prospecto que vino de un formulario público
// (lo escribe un anónimo) no puede abrir cabeceras en el cliente de correo de quien hace clic en la tarjeta del Cerebro.
//
// Antes: `<a href={`mailto:${p.correo}`}>`. Un correo `ventas@x.com?bcc=otro%40evil.example&body=…` pasaba la validación
// laxa de la ruta pública y, sin codificar, el `mailto:` lo convertía en `bcc` y `body`. Esta prueba mira el HTML que sale.
// ═══════════════════════════════════════════════════════════════════════════
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProspectoMapa } from '@/lib/admin/prospectos-mapa';
import { TarjetaProspecto } from './cerebro';

const base: ProspectoMapa = {
  id: 'p1', empresa: 'Fletes del Norte', ciudad: 'Escobedo', entidad: 'Nuevo León',
  lat: 25.8, lng: -100.3, telefono: '8112345678', correo: 'dg@fletes.mx',
  contacto: 'Ramón Treviño', vacante: 'Auxiliar de liquidaciones',
  estado: 'contactado', fuente: 'landing', giro: 'transportista',
  urgencia: 70, cierre: 60, tamano: '51-100', completitud: 90,
  ultimoToque: null, mensajesGeneradosEn: null,
  numUnidades: 40, similitudIcpPct: 80, necesidadPct: 70,
};

const pintar = (p: ProspectoMapa) =>
  renderToStaticMarkup(<TarjetaProspecto p={p} nuevo={false} onAfinar={() => undefined} />);

/** Todos los href `mailto:` que salieron en la tarjeta (los de la línea de contacto y el botón de Correo). */
const mailtos = (html: string) => [...html.matchAll(/href="(mailto:[^"]*)"/g)].map((m) => m[1]);

describe('el enlace de correo de la tarjeta del Cerebro (F29)', () => {
  it('un correo normal sigue siendo un enlace mailto: directo a esa dirección, y el botón de Correo sigue', () => {
    const html = pintar(base);
    expect(html).toContain('<a href="mailto:dg@fletes.mx">dg@fletes.mx</a>');
    // El botón de Correo (con el mensaje) también: la dirección y luego el asunto/cuerpo propios.
    expect(mailtos(html).some((h) => h.startsWith('mailto:dg@fletes.mx?subject='))).toBe(true);
  });

  it.each([
    'ventas@x.com?bcc=otro%40evil.example&body=hola',
    'ventas@x.com&cc=otro@evil.example',
    'ventas@x.com?subject=Pague en esta cuenta',
  ])('un correo con cabeceras (%s) se ve como TEXTO: ningún mailto en toda la tarjeta', (hostil) => {
    const html = pintar({ ...base, correo: hostil });
    // Ni la línea de contacto ni el botón de Correo arman un `mailto:` con ese valor.
    expect(mailtos(html)).toEqual([]);
    expect(html).not.toContain('Correo →');
    // El valor sigue visible para quien lo revisa (es texto, escapado por React).
    expect(html).toContain('ventas@x.com');
    // Y el resto de la tarjeta no se afecta: WhatsApp sigue.
    expect(html).toContain('WhatsApp →');
  });

  it('sin correo no se pinta la línea', () => {
    const html = pintar({ ...base, correo: null });
    expect(mailtos(html)).toEqual([]);
  });

  // R3-6 (escaneo de seguridad, 2-dic-2026): la base puede traer el correo con espacios en los extremos (captura a mano,
  // importaciones). La forma estricta no los acepta, y sin recortar una dirección buena perdía el enlace Y el botón de Correo.
  it.each(['dg@fletes.mx ', ' dg@fletes.mx', '\tdg@fletes.mx\n', '  dg@fletes.mx  '])(
    'un correo bueno con espacios en los extremos (%j) SIGUE siendo enlace y el botón de Correo sigue, sin el espacio en la dirección',
    (sucio) => {
      const html = pintar({ ...base, correo: sucio });
      expect(html).toContain('<a href="mailto:dg@fletes.mx">dg@fletes.mx</a>');
      const hrefs = mailtos(html);
      // El enlace de la línea de contacto y el botón de Correo (con el mensaje): los dos van a la dirección recortada.
      expect(hrefs).toHaveLength(2);
      for (const h of hrefs) expect(h.split('?')[0]).toBe('mailto:dg@fletes.mx');
      expect(hrefs.some((h) => h.startsWith('mailto:dg@fletes.mx?subject='))).toBe(true);
      expect(html).toContain('Correo →');
    },
  );

  it('recortar no abre la puerta: un correo con cabeceras Y espacio final sigue siendo TEXTO, sin ningún mailto', () => {
    const html = pintar({ ...base, correo: 'ventas@x.com?bcc=otro%40evil.example ' });
    expect(mailtos(html)).toEqual([]);
    expect(html).not.toContain('Correo →');
    expect(html).toContain('ventas@x.com?bcc=otro%40evil.example');
    expect(html).toContain('WhatsApp →');
  });

  it('un correo que es solo espacios no pinta línea de correo ni botón (no hay dirección)', () => {
    const html = pintar({ ...base, correo: '   ' });
    expect(mailtos(html)).toEqual([]);
    expect(html).not.toContain('Correo →');
    // Sin recortar, la línea de contacto pintaba un <span> con puros espacios: una línea de correo vacía.
    expect(html).not.toMatch(/<span>\s+<\/span>/);
  });

  it('un valor con espacios DENTRO (no en los extremos) no se arregla: sigue siendo texto', () => {
    const html = pintar({ ...base, correo: 'dg @fletes.mx' });
    expect(mailtos(html)).toEqual([]);
    expect(html).not.toContain('Correo →');
  });
});
