/* eslint-disable security/detect-non-literal-fs-filename -- lee fuentes del propio repo */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { VistaAgentePeajes, PESTANAS_PEAJES } from './vista';
import { VistaConfiguracionPeajes } from './configuracion/vista';
import { SUPERFICIE_PEAJES_COMPLETA, SUPERFICIE_PEAJES_RESTRINGIDA } from '@/lib/likida/peajes/superficie_perfil';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

// T-A2-31: bajo el perfil `cinco_agentes` la pantalla de peajes NO pinta el stand-by (estímulo 50 %, CFDI/tickets,
// bitácoras del estímulo, evidencia GPS, cursos/geocercas) y SÍ pinta lo pedido. Sin perfil, igual que siempre.

const accion = async () => null;
const vista = (superficie: typeof SUPERFICIE_PEAJES_COMPLETA) => renderToStaticMarkup(
  <VistaAgentePeajes tab="conciliacion" pestanas={PESTANAS_PEAJES} sufijo="" desgloseId="d1" archivos={1}
    cifras={{ importe: 1, periodo: null, conciliadoPct: 40, cobros: 10, porRevisar: 0, reclamosAbiertos: 0, reclamosPorVencer: 0 }}
    conteos={{}} superficie={superficie} colaTickets={0} subirDesglose={accion} ejecutarAhora={accion} importarDesglose={accion}>x</VistaAgentePeajes>,
);

describe('pantalla del agente de peajes por perfil', () => {
  it('cinco_agentes: ni estímulo, ni GPS, ni 9.1.8; siguen las cuatro pestañas', () => {
    const html = vista(SUPERFICIE_PEAJES_RESTRINGIDA);
    expect(html).not.toMatch(/est[ií]mulo|9\.1\.8|Evidencia GPS|Subir estado de cuenta|Esperan a un humano/i);
    for (const t of ['conciliacion', 'excepciones', 'reclamaciones', 'catalogo']) expect(html).toContain(`tab=${t}`);
  });
  it('el CFDI y el barrido se pintan solo detrás de `superficie.cfdiYTickets`', () => {
    expect(fuente('vista.tsx')).toMatch(/superficie\.cfdiYTickets && \([\s\S]{0,1200}<BotonEjecutar/);
  });
});

describe('configuración de peajes por perfil', () => {
  const cfg = (superficie?: typeof SUPERFICIE_PEAJES_COMPLETA) => renderToStaticMarkup(
    <VistaConfiguracionPeajes
      sufijo="" aviso={null} error={null} agenteApagado={null}
      tags={[]} unidades={[]} casetas={[]} geocercas={[]} cursos={[]} convenios={[]} mapeos={[]} archivos={[]}
      tiposGeocerca={['caseta']}
      buzon={{ estado: 'inactivo', rotacion: null, secretoConfigurado: false, puedeAdministrar: false, llave: null, url: 'https://x/api/peajes/ingesta', flotaId: 't' }}
      entradas={{ config: null, puedeAdministrar: false, direccionCorreo: null, cofreConfigurado: false }}
      acciones={new Proxy({}, { get: () => accion }) as never}
      superficie={superficie}
    />,
  );
  it('sin perfil: geocercas y cursos aparecen', () => {
    const html = cfg();
    expect(html).toContain('id="geocercas"');
    expect(html).toContain('id="cursos"');
  });
  it('cinco_agentes: ni geocercas ni cursos; el resto sigue', () => {
    const html = cfg(SUPERFICIE_PEAJES_RESTRINGIDA);
    expect(html).not.toContain('id="geocercas"');
    expect(html).not.toContain('id="cursos"');
    expect(html).toContain('id="casetas"');
  });
});

// Cableado en servidor: cada página resuelve la superficie desde el perfil y cada acción de stand-by la repite adentro.
const fuente = (ruta: string) => readFileSync(join(process.cwd(), 'src/app/dashboard/agentes/peajes', ruta), 'utf8');
const cuerpoAccion = (src: string, nombre: string) => {
  const i = src.indexOf(`async function ${nombre}(`);
  expect(i, `no existe ${nombre}`).toBeGreaterThan(-1);
  return src.slice(i, i + 1500);
};

describe('cableado en servidor', () => {
  it('la página del agente resuelve la superficie, no lee lo de stand-by y corta sus acciones', () => {
    const src = fuente('page.tsx');
    expect(src).toContain('superficiePeajesDeTenant(tenantId)');
    expect(src).toContain('superficie={superficie}');
    expect(cuerpoAccion(src, 'subirDesglose')).toContain('superficiePeajesDeTenant');
    expect(cuerpoAccion(src, 'ejecutarAhora')).toContain('superficiePeajesDeTenant');
    // El rediseño retiró de la página la evidencia GPS y el estado conciliado: que no vuelvan a leerse sin su puerta.
    expect(src).not.toMatch(/evidenciaGpsDeDesglose|bitacoraConciliada|peajeAcreditable/);
    expect(src).toMatch(/superficie\.cfdiYTickets\s*\?[\s\S]{0,60}getLineasPorConciliar/);
  });
  it('la reclamación no arma el reporte con GPS para una flota con perfil', () => {
    const src = fuente('reclamacion/pestana.tsx');
    expect(src).toContain('superficiePeajesDeTenant(tenantId)');
    expect(src).toMatch(/superficie\.gps\s*\?[\s\S]{0,120}reporteReclamacion/);
  });
  it('la configuración corta geocercas y cursos (lectura y acciones)', () => {
    const src = fuente('configuracion/pestana.tsx');
    expect(src).toContain('superficiePeajesDeTenant(tenantId)');
    for (const a of ['accionGuardarGeocerca', 'accionEstadoGeocerca', 'accionImportarCursos', 'accionImportarCursosDeTabla', 'accionEstadoCurso']) {
      expect(cuerpoAccion(src, a), a).toContain('puertaStandBy');
    }
    expect(src).toMatch(/superficie\.gps\s*\?[\s\S]{0,60}listarGeocercas/);
    expect(src).toMatch(/superficie\.cursos\s*\?[\s\S]{0,60}listarCursos/);
  });
});
