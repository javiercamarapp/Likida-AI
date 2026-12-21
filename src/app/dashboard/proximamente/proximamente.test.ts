/* eslint-disable security/detect-non-literal-fs-filename -- pruebas que leen el árbol de FUENTE del propio repo; ninguna ruta viene de entrada de usuario. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTENIDO_PROXIMAMENTE, textoProximamente } from './contenido';
import { trDashboardAEs } from '@/lib/i18n/tr_dashboard_a';
import { AGENTES_CLIENTE } from '@/lib/auth/roles';
import { RUTAS_POR_AGENTE, agenteProximamenteDeRuta, rutaProximamente } from '@/lib/auth/visibilidad';

const leer = (rel: string) => readFileSync(join(process.cwd(), 'src/app/dashboard/proximamente', rel), 'utf8');

describe('la pantalla «Próximamente» no toca datos de la flota', () => {
  const fuentes = { componente: leer('proximamente.tsx'), pagina: leer('[modulo]/page.tsx'), contenido: leer('contenido.ts') };

  it('ningún archivo consulta la base ni los repositorios de los agentes', () => {
    for (const [nombre, f] of Object.entries(fuentes)) {
      expect(f, nombre).not.toMatch(/supabase/i);
      expect(f, nombre).not.toMatch(/@\/lib\/likida\//);
      expect(f, nombre).not.toMatch(/\.from\(|\.rpc\(/);
    }
  });

  it('sin acciones de servidor, formularios ni botones de acción', () => {
    for (const [nombre, f] of Object.entries(fuentes)) {
      expect(f, nombre).not.toMatch(/['"]use server['"]/);
      expect(f, nombre).not.toMatch(/<form|<button|<input|FormaConAviso|onClick|fetch\(/);
    }
  });

  // Fase 3 (1038): «Próximamente» es por flota. Lo único que lee la página es la sesión, el perfil y la lista de la flota; sigue gateando
  // con `/dashboard` (T-PER-11).
  it('lo único que lee la página es sesión, perfil y la lista «Próximamente» de la flota', () => {
    expect(fuentes.pagina).toMatch(/resolverTenantEfectivo\('\/dashboard', sp\)/);
    expect(fuentes.pagina).toMatch(/perfilDeTenant\(/);
    expect(fuentes.pagina).toMatch(/agentesProximamenteDeTenant\(/);
    // Sin el agente marcado manda a la pantalla real; un rol que no la vería va a su casa.
    expect(fuentes.pagina).toMatch(/if \(!proximos\.includes\(/);
    expect(fuentes.pagina).toMatch(/if \(!puedeVerRuta\(rol, contenido\.rutaReal, perfil\)\)/);
  });

  it('el componente es accesible: encabezado, región con nombre y la etiqueta «Próximamente»', () => {
    // El h1 y la región con nombre ya los pone `MarcoPagina` (un solo encabezado): basta darle el id del título.
    expect(fuentes.componente).toMatch(/<MarcoPagina[^>]*idTitulo="proximamente-titulo"/);
    expect(fuentes.componente).not.toContain('BarraPagina');
    // El rótulo sale del diccionario (clave `prox.area`); en español dice «Próximamente».
    expect(fuentes.componente).toContain("t('prox.area')");
  });
});

describe('un módulo sin anuncio', () => {
  it('es una ruta inexistente: responde 404 (notFound), no un 200 con un vacío', () => {
    const pagina = leer('[modulo]/page.tsx');
    expect(pagina).toMatch(/if \(!contenido\) notFound\(\)/);
    expect(pagina).not.toContain('ModuloSinPantalla');
  });
});

describe('el contenido por módulo', () => {
  it('hay uno por cada uno de los seis agentes (cualquier flota puede tener cualquiera en «Próximamente», 1038)', () => {
    expect(Object.keys(CONTENIDO_PROXIMAMENTE).sort()).toEqual([...AGENTES_CLIENTE].sort());
    for (const agente of AGENTES_CLIENTE) {
      const c = CONTENIDO_PROXIMAMENTE[agente];
      // La pantalla real es la casa del agente, y marcarlo la manda aquí.
      expect(c.rutaReal, agente).toBe(RUTAS_POR_AGENTE[agente][0]);
      expect(agenteProximamenteDeRuta(c.rutaReal, [agente]), agente).toBe(agente);
      expect(rutaProximamente(agente)).toBe(`/dashboard/proximamente/${agente}`);
      const texto = textoProximamente(agente, trDashboardAEs);
      expect(texto.nombre).not.toContain('prox.');
      expect(texto.puntos.length).toBeGreaterThanOrEqual(3);
      expect(texto.queHara.length).toBeGreaterThan(20);
    }
  });
});
