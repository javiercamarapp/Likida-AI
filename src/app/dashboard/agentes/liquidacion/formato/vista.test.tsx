import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VistaFormatoLiquidacion, type AccionesFormato } from './vista';
import { FORMATO_BASE } from '@/lib/likida/liquidacion_externa/formato_flota';
import type { ConfigFormatoFlota } from '@/lib/likida/liquidacion_externa/repo';

const nada = async () => {};
const acciones: AccionesFormato = { subirMuestra: nada, guardarAjustes: nada, quitar: nada, guardarTelefonos: nada };
const config: ConfigFormatoFlota = {
  formato: { ...FORMATO_BASE, titulo: 'LIQUIDACIÓN SEMANAL' }, nombreMuestra: 'muestra.xlsx',
  copiaTelefonos: ['525511110001'], discrepanciaTelefonos: ['525511110002'],
};
const pintar = (o: Partial<Parameters<typeof VistaFormatoLiquidacion>[0]> = {}) => renderToStaticMarkup(
  <VistaFormatoLiquidacion error={null} config={config} puedeAdministrar acciones={acciones} {...o} />,
);

describe('la pantalla del formato de las liquidaciones', () => {
  it('sin formato lo dice y no inventa columnas', () => {
    const html = pintar({ config: null });
    expect(html).toContain('Todavía no hay formato');
    expect(html).toContain('Subir muestra');
    expect(html).not.toContain('Columnas de la tabla');
  });

  it('«Subir muestra» espera a que haya un archivo: sin él está deshabilitado', () => {
    const html = pintar({ config: null });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Subir muestra/);
  });

  it('con formato muestra título, columnas con su campo de origen, datos de arriba y los teléfonos', () => {
    const html = pintar();
    expect(html).toContain('LIQUIDACIÓN SEMANAL');
    expect(html).toContain('Se llena con: Percepciones');
    expect(html).toContain('Se llena con: Operador');
    expect(html).toContain('525511110001');
    expect(html).toContain('525511110002');
    expect(html).toContain('muestra.xlsx');
    expect(html).toContain('Reemplazar muestra');
  });

  it('quien no administra lo ve pero no puede subir, guardar ni quitar', () => {
    const html = pintar({ puedeAdministrar: false });
    expect(html).toContain('Solo el dueño de la flota');
    expect(html).not.toContain('Guardar cambios');
    expect(html).not.toContain('Quitar el formato');
    expect(html).not.toContain('type="file"');
  });

  it('muestra el error (con rol de alerta) y escapa lo que traiga', () => {
    const html = pintar({ error: 'Falló <script>' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Falló &lt;script&gt;');
  });

  // El regreso y el aviso de éxito son del marco y de la página (pestañas, 21-dic-2026): aquí queda el error de lectura.
});

describe('los teléfonos SIN formato de Excel (0645)', () => {
  it('sin formato se pueden designar al jefe de la copia y a quien revisa discrepancias, con lo ya guardado', () => {
    const html = pintar({ config: null, telefonos: { copia: ['525511110001'], discrepancia: ['525511110002'] } });
    expect(html).toContain('Todavía no hay formato');
    expect(html).toContain('No necesitas un Excel de muestra');
    expect(html).toContain('Guardar teléfonos');
    expect(html).toContain('525511110001');
    expect(html).toContain('525511110002');
    expect(html).toContain('name="copia"');
    expect(html).toContain('name="discrepancia"');
  });

  it('sin teléfonos guardados los campos salen vacíos (no se inventa un destinatario)', () => {
    const html = pintar({ config: null, telefonos: null });
    expect(html).toContain('Guardar teléfonos');
    expect(html).not.toMatch(/5255\d{8}/);
  });

  it('quien no administra los ve deshabilitados y sin botón', () => {
    const html = pintar({ config: null, telefonos: null, puedeAdministrar: false });
    expect(html).not.toContain('Guardar teléfonos');
    expect(html).toContain('disabled');
  });

  it('con formato los teléfonos van en el formulario de ajustes (no se duplica la sección)', () => {
    const html = pintar();
    expect(html).not.toContain('Guardar teléfonos');
    expect(html).toContain('525511110001');
  });

  it('sin la acción del host no se pinta el formulario', () => {
    const html = pintar({ config: null, acciones: { subirMuestra: nada, guardarAjustes: nada, quitar: nada } });
    expect(html).not.toContain('Guardar teléfonos');
  });
});

