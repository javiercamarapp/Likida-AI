import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(), usePathname: () => '/dashboard/agentes/peajes',
}));
const { default: DashboardChromeV2 } = await import('./chrome-v2');

/** El texto de un fragmento de HTML: recorre los rangos `<…>` con indexOf (sin regex de saneado: no es un sanitizador, solo una lectura de prueba). */
function textoVisible(fragmento: string): string {
  let salida = '';
  let i = 0;
  while (i < fragmento.length) {
    const abre = fragmento.indexOf('<', i);
    if (abre < 0) { salida += fragmento.slice(i); break; }
    salida += fragmento.slice(i, abre);
    const cierra = fragmento.indexOf('>', abre);
    if (cierra < 0) break;
    i = cierra + 1;
  }
  return salida;
}

/** El interior del primer <div> cuya etiqueta de apertura contiene `marca` (sin divs anidados: la capa solo tiene un span y un svg). */
function contenidoDelDiv(html: string, marca: string): string {
  const m = html.indexOf(marca);
  if (m < 0) return '';
  const inicio = html.indexOf('>', m) + 1;
  return html.slice(inicio, html.indexOf('</div>', inicio));
}

const pintar = (rol: string, perfil: 'cinco_agentes' | null = 'cinco_agentes') =>
  renderToStaticMarkup(
    <DashboardChromeV2 nombre="Ana Pérez" rol={rol} perfil={perfil} cerrarSesion={async () => {}}>
      <p>contenido</p>
    </DashboardChromeV2>,
  );

describe('DashboardChromeV2: el contrato que no se rompe', () => {
  const html = pintar('flota_admin');

  it('el div raíz lleva data-ui="v2" junto a tema-neutro (renderizado en servidor)', () => {
    expect(html).toMatch(/<div class="[^"]*tema-neutro[^"]*" data-ui="v2"/);
  });

  it('<aside> con <nav> y enlaces reales, #contenido-principal y «Saltar al contenido»', () => {
    expect(html).toContain('<aside');
    expect(html).toContain('aria-label="Navegación principal"');
    expect(html).toContain('href="#contenido-principal"');
    expect(html).toContain('Saltar al contenido');
    expect(html).toContain('id="contenido-principal"');
    expect(html).toContain('<p>contenido</p>');
  });

  it('el ítem activo del menú lleva aria-current="page" y es uno solo; la pestaña activa de su entrada, otro', () => {
    // La barra superior (`rv-barra__link`) tiene UN activo: la entrada «Conciliación de peajes». Aparte, la barra de pestañas del hub (respaldo,
    // porque el contenido de la prueba no trae `MarcoPagina`) marca su pestaña «Conciliación».
    expect(html.match(/<a[^>]*rv-barra__link[^>]*aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*>(?:(?!<\/a>).)*Conciliación de peajes/);
    expect(html.match(/<a[^>]*rv-tabs__tab[^>]*aria-current="page"/g)).toHaveLength(1);
  });

  it('A4/A5 están en el menú con su enlace real (hoy el perfil los tiene encendidos)', () => {
    expect(html).toContain('href="/dashboard/agentes/vigia"');
    expect(html).toContain('href="/dashboard/agentes/conductores"');
  });

  it('"Cerrar sesión" existe en la tarjeta de cuenta y en la hoja móvil, y la etiqueta del rol viene del servidor', () => {
    expect(html.match(/aria-label="Cerrar sesión"/g)?.length).toBe(1);
    expect(html).toContain('Dueño de la flota');
  });

  it('hay cabecera móvil, barra inferior con el botón «Más» y la hoja existe (cerrada = sin open)', () => {
    expect(html).toContain('class="rv-cab-movil"');
    expect(html).toMatch(/<nav class="rv-nav-inf" aria-label="Navegación móvil">/);
    expect(html).toContain('aria-label="Más: abrir el menú completo"');
    // La hoja es el Drawer del sistema de overlays (único lugar con <dialog>); cerrada no trae ítems de menú.
    expect(html).toMatch(/<dialog[^>]*class="rv-ov rv-ov--drawer"/);
    expect(html).not.toMatch(/<dialog[^>]*\sopen/);
    expect(html).not.toContain('aria-label="Menú completo"');
  });

  it('cada ítem del menú lleva su ancla data-tour estable (para el recorrido guiado) y el botón Más también', () => {
    expect(html).toContain('data-tour="nav-agentes-peajes"');
    expect(html).toContain('data-tour="nav-conexiones"');
    expect(html).toContain('data-tour="nav-puesta-en-marcha"');
    expect(html).toContain('data-tour="nav-mas"');
  });

  it('«Guía» no se pinta cuando su menú no tiene filas (nómina) y sí con filas (dueño); la fecha de hoy solo vive en la cabecera móvil', () => {
    const nomina = pintar('nomina');
    expect(nomina).not.toContain('>Guía<');
    expect(nomina).not.toContain('aria-label="Guía"');
    expect(html).toContain('>Guía<');
    expect(html).toContain('aria-label="Guía"'); // la de la cabecera móvil, solo icono
    expect(html).toContain('class="rv-cab-movil__fecha"');
    expect(html).not.toContain('rv-cab-esc__fecha'); // retirada de la topbar de escritorio (igual que Rovaq)
  });

  it('ninguna ancla data-tour se repite y la barra móvil va DESPUÉS del sidebar (los localizadores que toman el primero ven el del sidebar)', () => {
    const anclas = [...html.matchAll(/data-tour="([^"]+)"/g)].map((m) => m[1]);
    expect(anclas.length).toBeGreaterThan(5);
    expect(anclas.filter((a, i) => anclas.indexOf(a) !== i), 'anclas repetidas').toEqual([]);
    expect(html.indexOf('class="rv-nav-inf"')).toBeGreaterThan(html.indexOf('<aside'));
    expect(html.indexOf('href="/dashboard/viajes"')).toBeLessThan(html.indexOf('class="rv-nav-inf"')); // el enlace de la barra superior es el primero
  });

  it('la capa de carga viaja en el HTML del servidor: una sola, visible desde el primer fotograma, solo el logo', () => {
    expect(html.match(/id="rv-carga"/g)).toHaveLength(1);
    expect(html).toMatch(/class="rv-carga" data-estado="inicial" role="status" aria-busy="true" aria-label="Cargando"/);
    const capa = contenidoDelDiv(html, 'id="rv-carga"');
    expect(capa).toContain('aria-label="Likida"');
    expect(textoVisible(capa).trim()).toBe(''); // sin texto visible
  });

  it('la barra superior trae un grupo desplegable por categoría (Agentes con sus cinco agentes) y todos nacen cerrados; el riel no trae el árbol', () => {
    const barra = html.slice(html.indexOf('<nav aria-label="Navegación principal"'), html.indexOf('</nav>', html.indexOf('<nav aria-label="Navegación principal"')));
    expect(barra).toMatch(/<button[^>]*rv-barra__tog[^>]*aria-expanded="false"[^>]*>\s*<span>Agentes<\/span>/);
    expect(barra.match(/aria-expanded="true"/g)).toBeNull();
    for (const h of ['/dashboard/agentes/liquidacion', '/dashboard/agentes/peajes', '/dashboard/agentes/carta-porte', '/dashboard/agentes/vigia', '/dashboard/agentes/conductores']) expect(barra, h).toContain(`href="${h}"`);
    const riel = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
    expect(riel).not.toContain('rv-grupo__tog');
    expect(riel).toContain('href="/dashboard/chat"');
  });

  it('el pie es el PieSidebar compartido: organización, tema e idioma y la tarjeta de cuenta; «Avisos» solo con rol que los ve', () => {
    const pie = html.slice(html.indexOf('class="rv-pie rv-ps"'), html.indexOf('</aside>'));
    expect(pie).toContain('Organización');
    expect(pie).toContain('data-conmutador="tema"');
    expect(pie).toContain('data-conmutador="idioma"');
    expect(pie).toContain('aria-haspopup="menu"');
    expect(pie).toContain('aria-label="Cerrar sesión"');
    expect(pie).not.toContain('Administración de Likida'); // solo el superadmin ve el acceso cruzado
  });

  it('la barra superior de escritorio: navegación en píldora, buscador central y «Guía»; sin plegar, sin campana ni fecha, sin miga de pan', () => {
    const top = html.slice(html.indexOf('<header class="rv-cab-esc"'), html.indexOf('</header>', html.indexOf('<header class="rv-cab-esc"')));
    expect(top).not.toContain('rv-migas');
    expect(top).not.toContain('rv-cab-esc__plegar');
    expect(top).toContain('>Guía<');
    expect(top).toContain('rv-cab-esc__buscar');
    expect(top).not.toContain('Notificaciones');
    expect(top).not.toContain('rv-cab-esc__fecha');
  });

  it('«Puesta en marcha <6/6» vive en el pie y no se duplica en el acordeón', () => {
    const conAvance = renderToStaticMarkup(
      <DashboardChromeV2 nombre="Ana Pérez" rol="flota_admin" perfil="cinco_agentes" insignias={{ '/dashboard/puesta-en-marcha': '3/6' }}>
        <p>x</p>
      </DashboardChromeV2>,
    );
    expect(conAvance.match(/data-tour="nav-puesta-en-marcha"/g)).toHaveLength(1);
    expect(conAvance).toContain('class="rv-puesta"');
    expect(conAvance).toContain('aria-label="Puesta en marcha, 3 de 6"');
    expect(html).not.toContain('class="rv-puesta"');
  });

  it('el logo es SVG propio (una instancia visible por variante) y no usa las máscaras PNG de v1', () => {
    expect(html).toContain('viewBox="0 0 726 149"');
    expect(html).not.toContain('logo-icono.png');
  });

  it('contrato e2e: UNA sola navegación visible a la vez (el sidebar y la barra móvil se excluyen por CSS) y la hoja se llama «Menú completo»', () => {
    // En el HTML hay dos landmarks de NAVEGACIÓN: el del sidebar (≥768) y el de la barra inferior (<768). `shell.css` los hace disjuntos
    // (display: none). La barra de pestañas del hub es un tercer <nav> con su propia etiqueta («Secciones de …»): es contexto de la
    // pantalla, no navegación principal, y existe una sola vez.
    expect(html.match(/<nav/g)).toHaveLength(3);
    expect(html.match(/aria-label="Secciones de [^"]+"/g)).toHaveLength(1);
    expect(html.match(/aria-label="Navegación principal"/g)).toHaveLength(1);
    expect(html.match(/aria-label="Navegación móvil"/g)).toHaveLength(1);
    expect(html).toContain('>Menú completo</h2>');
  });

  it('no pinta el shader de fondo de v1', () => {
    expect(html).not.toContain('sb-aside');
  });

  it('el contador no ve el Resumen del dueño; entra por Liquidación', () => {
    const c = pintar('contador');
    expect(c).not.toMatch(/href="\/dashboard"/);
    expect(c).toContain('href="/dashboard/agentes/liquidacion"');
  });

  it('sin perfil usa el menú genérico (Dinero y fiscal)', () => {
    expect(pintar('flota_admin', null)).toContain('Dinero y fiscal');
  });
});
