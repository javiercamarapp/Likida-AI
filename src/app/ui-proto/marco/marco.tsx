'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Icono } from '../iconos';
import { Cajon, Modal, Prensa } from '../capas';
import { VistaUnaVez } from '../visual/vista-una-vez';
import { proto as protoEs } from '@/lib/i18n/es/proto';
import { shell as shellEs } from '@/lib/i18n/es/shell';
import { useT } from '@/lib/i18n/proveedor';
import { etiquetaNav } from '@/lib/i18n/nav';
import { destinoActivo, filtrarBuscables, nombreCorto, type Buscable, type CampanaMarco, type DestinoMarco, type GrupoMarco, type UsuarioMarco } from './tipos';

// ═══════════════════════════════════════════════════════════════════════════
// EL MARCO DEL PANEL, idéntico al prototipo «01 · Base» (`prototipo/core/shell.js` con `nav:'rail top'`):
//   · barra superior: logo LIKIDA · píldora de grupos con su menú desplegable · etiqueta de la cuenta · buscador Ctrl K · Pregúntale ·
//     campana con su número real · avatar y nombre con el menú de cuenta;
//   · riel flotante oscuro a la izquierda: símbolo (el inicio) | Pregúntale | los agentes, cada uno con su ícono;
//   · bajo 860 px: encabezado con el título de la pantalla, botones redondos y el dock inferior (con «Más» → cajón con todo el menú).
// Accesibilidad: un solo `nav` principal visible a la vez (la píldora en escritorio, el dock en móvil), `aria-current` en el activo,
// enlace «Saltar al contenido», teclado (Tab, flechas en el buscador, Esc cierra menús y capas). No decide QUÉ ve cada rol: recibe los
// destinos ya filtrados (`menu-dashboard.ts`, `menu-admin.ts`) con la misma regla que gatea las páginas.
// ═══════════════════════════════════════════════════════════════════════════

export interface PropsMarco {
  /** A dónde lleva el logo (la «casa» del rol). */
  inicio: string;
  grupos: GrupoMarco[];
  rail: DestinoMarco[];
  dock: DestinoMarco[];
  /** Pregúntale (el chat con los datos); `null` = el rol no lo abre. */
  preguntale: string | null;
  buscables: Buscable[];
  /** Búsqueda en los datos (viajes, operadores, flotas…) con 2+ letras. Opcional. */
  buscarRemoto?: (consulta: string) => Promise<Buscable[]>;
  usuario: UsuarioMarco;
  /** Etiqueta de la cuenta que se está viendo (la flota, o «Back-office»). */
  ctag: string | null;
  campana: CampanaMarco;
  menuCuenta: DestinoMarco[];
  /** Nombre de la pantalla abierta cuando no cuelga de ninguna entrada del menú (barra del teléfono). */
  tituloSuelto?: string | null;
  /** Filas extra del menú de cuenta (idioma, recorrido guiado…), ya armadas. */
  extraCuenta?: ReactNode;
  /** Las mismas filas extra, para el cajón «Todas las pantallas» del móvil. */
  extraCajon?: ReactNode;
  /** El formulario de «Cerrar sesión» (server action armada en el servidor). */
  salir?: ReactNode;
  /** Lo que va encima del contenido (aviso de «viendo como», etc.). */
  antes?: ReactNode;
  /** Lo que va fuera de la columna (paneles laterales propios de /admin, p. ej. el Copiloto). */
  despues?: ReactNode;
  children: ReactNode;
}

type Pop = 'campana' | 'cuenta' | null;

export default function MarcoProto(p: PropsMarco) {
  const { t } = useT('proto', protoEs);
  const nom = useNombre();
  const pathname = usePathname() ?? '';
  // Los menús abiertos recuerdan en qué ruta se abrieron: al navegar se leen cerrados, sin un efecto que los cierre.
  const [popEn, setPopEn] = useState<{ v: Pop; ruta: string }>({ v: null, ruta: '' });
  const pop = popEn.ruta === pathname ? popEn.v : null;
  const setPop = useCallback((v: Pop | ((x: Pop) => Pop)) => {
    setPopEn((a) => {
      const previo = a.ruta === pathname ? a.v : null;
      return { v: typeof v === 'function' ? v(previo) : v, ruta: pathname };
    });
  }, [pathname]);
  const [paleta, setPaleta] = useState(false);
  const [masEn, setMasEn] = useState<string | null>(null);
  const mas = masEn === pathname;
  const setMas = useCallback((v: boolean) => setMasEn(v ? pathname : null), [pathname]);
  const barra = useRef<HTMLElement>(null);

  const todos = useMemo(() => [...p.grupos.flatMap((g) => g.items), ...p.rail, ...p.dock, ...p.menuCuenta], [p.grupos, p.rail, p.dock, p.menuCuenta]);
  const vista = useSearchParams()?.get('vista') ?? null;
  const activo = destinoActivo(pathname, todos, vista);
  const actual = todos.find((d) => d.href === activo) ?? null;
  // El riel se enciende por su cuenta: la ficha de un agente enciende «Agentes» en la barra de arriba y su propio ícono aquí.
  const activoRail = destinoActivo(pathname, p.rail, vista);
  const enCasa = activo === p.inicio && activoRail === null;


  useEffect(() => {
    const alTeclear = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setPop(null); setPaleta((a) => !a); return; }
      if (e.key === 'Escape') setPop((x) => (x ? null : x));
    };
    const alClic = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest?.('.pop') && !t?.closest?.('[data-pop]')) setPop(null);
    };
    document.addEventListener('keydown', alTeclear);
    document.addEventListener('click', alClic);
    return () => { document.removeEventListener('keydown', alTeclear); document.removeEventListener('click', alClic); };
  }, [setPop]);

  const abrirPaleta = useCallback(() => { setPop(null); setPaleta(true); }, [setPop]);
  const n = p.campana.n;

  return (
    <div className="sk-app" data-nav="rail top">
      <Prensa />
      <a href="#contenido-principal" className="sk-saltar">{t('m.saltar')}</a>
      <div className="sk-col">
        <header className="sk-top" ref={barra} data-muchos={p.grupos.length > 4 ? '' : undefined}>
          <Link className="sk-brand" href={p.inicio} aria-label={t('m.inicio')}>
            {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático de marca, sin optimizar */}
            <img src="/brand/likida-logo-horizontal-positivo.svg" alt="Likida" />
          </Link>
          <div className="sk-crumb">
            <b>{actual ? nom(actual.nombre) : p.tituloSuelto ? nom(p.tituloSuelto) : 'Likida'}</b>
            {actual?.sub ? <span>{t(actual.sub)}</span> : null}
          </div>
          <BarraGrupos grupos={p.grupos} activo={activo} />
          <span className="sp" />
          {p.ctag ? <span className="sk-ctag" title={t('m.cuenta_vista')}>{p.ctag}</span> : null}
          <button type="button" className="sk-search" aria-label={t('m.buscar_aria')} onClick={abrirPaleta}>
            <Icono nombre="search" /><span>{t('m.buscar_ph')}</span><kbd>Ctrl K</kbd>
          </button>
          {p.preguntale ? (
            <Link className="sk-iconb" href={p.preguntale} data-tour="nav-chat" aria-label={t('m.preguntale')} title={t('m.preguntale')} aria-current={activo === p.preguntale ? 'page' : undefined}>
              <Icono nombre="chat" />
            </Link>
          ) : null}
          <div className="sk-rel">
            <button type="button" className="sk-iconb" data-pop data-tour="nav-notificaciones" aria-haspopup="true" aria-expanded={pop === 'campana'}
              aria-label={n === null ? t('m.avisos_sd') : n > 0 ? t('m.avisos_n', { n }) : t('m.avisos')}
              onClick={() => setPop((x) => (x === 'campana' ? null : 'campana'))}>
              <Icono nombre="bell" /><em className="contador" aria-hidden="true">{n && n > 0 ? (n > 99 ? '99+' : n) : ''}</em>
            </button>
            <div className={pop === 'campana' ? 'pop on' : 'pop'} role="menu" aria-label={t('m.avisos')}>
              <Campana campana={p.campana} />
            </div>
          </div>
          <div className="sk-user">
            <button type="button" data-pop aria-haspopup="true" aria-expanded={pop === 'cuenta'} aria-label={t('m.cuenta_de', { nombre: p.usuario.nombre })}
              onClick={() => setPop((x) => (x === 'cuenta' ? null : 'cuenta'))}>
              <span className="av" aria-hidden="true">{p.usuario.iniciales}</span><span className="nm">{p.usuario.nombre}</span>
            </button>
            <div className={pop === 'cuenta' ? 'pop on' : 'pop'} role="menu" aria-label={t('m.tu_cuenta')}>
              <div className="pop-t">{t('m.tu_cuenta')}</div>
              <div className="cta" role="none">
                <Icono nombre="user" />
                <span><b>{p.usuario.nombre}</b><span className="muted sm">{[p.usuario.rolEtiqueta, p.usuario.flota].filter(Boolean).join(' · ')}</span></span>
              </div>
              <hr />
              {p.menuCuenta.map((d) => (
                <Link key={d.href} href={d.href} role="menuitem" data-tour={d.ancla ? `nav-${d.ancla}` : undefined}><Icono nombre={d.icono} />{nom(d.nombre)}</Link>
              ))}
              {p.extraCuenta}
              {p.salir ? <><hr />{p.salir}</> : null}
            </div>
          </div>
        </header>
        {p.antes}
        <VistaUnaVez />
        <main id="contenido-principal" className="sk-view anim" tabIndex={-1}>
          {p.children}
        </main>
      </div>

      <aside className="sk-rail" aria-label={t('m.rapidos')}>
        {/* El logo ES el inicio (no hay casita aparte) y la búsqueda vive en la barra de arriba: aquí solo dos zonas, Pregúntale y los agentes. */}
        <Link href={p.inicio} data-tip={t('m.inicio_corto')} aria-label={t('m.inicio')} className={enCasa ? 'on' : undefined} aria-current={enCasa ? 'page' : undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático de marca */}
          <img src={`/brand/likida-simbolo-${enCasa ? 'positivo' : 'negativo'}.svg`} alt="" />
        </Link>
        {p.preguntale ? <><i /><Link href={p.preguntale} data-tip={t('m.preguntale_likida')} aria-label={t('m.preguntale_likida')} className={activo === p.preguntale ? 'on' : undefined} aria-current={activo === p.preguntale ? 'page' : undefined}><Icono nombre="chat" /></Link></> : null}
        {p.rail.length ? <i /> : null}
        {p.rail.map((d) => d.proximamente ? (
          <span key={d.href} className="prox" role="img" data-tip={`${nom(d.nombre)} · ${t('m.prox')}`} aria-label={`${nom(d.nombre)} · ${t('m.prox')}`}><Icono nombre={d.icono} /></span>
        ) : (
          <Link key={d.href} href={d.href} data-tip={nom(d.nombre)} aria-label={nom(d.nombre)} className={activoRail === d.href ? 'on' : undefined}
            aria-current={activoRail === d.href ? 'page' : undefined}><Icono nombre={d.icono} /></Link>
        ))}
      </aside>

      <nav className="sk-dock" aria-label={t('m.nav')}>
        {p.dock.map((d) => (
          <Link key={d.href} href={d.href} className={activo === d.href ? 'on' : undefined} aria-current={activo === d.href ? 'page' : undefined}>
            <Icono nombre={d.icono} /><span>{nombreCorto(nom(d.nombre))}</span>
          </Link>
        ))}
        <button type="button" aria-label={t('m.mas_aria')} onClick={() => setMas(true)}><Icono nombre="more" /><span>{t('m.mas')}</span></button>
      </nav>

      <Cajon abierto={mas} titulo={t('m.todas')} ancho={360} alCerrar={() => setMas(false)}>
        {p.grupos.map((g) => (
          <div key={g.id} className="sk-grp mb">
            <div className="sk-grp-t">{nom(g.titulo)}</div>
            {g.items.map((d) => <EnlaceMenu key={d.href} d={d} activo={activo} />)}
          </div>
        ))}
        <div className="sk-grp">
          <div className="sk-grp-t">{t('m.tu_cuenta')}</div>
          {p.menuCuenta.filter((d) => !p.grupos.some((g) => g.items.some((i) => i.href === d.href))).map((d) => <EnlaceMenu key={d.href} d={d} activo={activo} />)}
          {p.extraCajon}
        </div>
      </Cajon>

      <Paleta abierta={paleta} alCerrar={() => setPaleta(false)} buscables={p.buscables} buscarRemoto={p.buscarRemoto} />
      {p.despues}
    </div>
  );
}

/** El nombre de una entrada del menú en el idioma activo (los datos del menú van en español, que es su llave). */
function useNombre(): (nombre: string) => string {
  const tr = useT('shell', shellEs);
  return (nombre) => etiquetaNav(tr, nombre);
}

function EnlaceMenu({ d, activo }: { d: DestinoMarco; activo: string | null }) {
  const { t } = useT('proto', protoEs);
  const nom = useNombre();
  if (d.proximamente) {
    return (
      <span className="sk-link" aria-disabled="true" title={t('m.prox_t', { nombre: nom(d.nombre) })} data-tour={d.ancla ? `nav-${d.ancla}` : undefined}>
        <Icono nombre={d.icono} /><span>{nom(d.nombre)}</span><span className="lk">{t('m.prox')}</span>
      </span>
    );
  }
  const on = activo === d.href;
  return (
    <Link className={on ? 'sk-link on' : 'sk-link'} href={d.href} aria-current={on ? 'page' : undefined} title={nom(d.nombre)}
      data-tour={d.ancla ? `nav-${d.ancla}` : undefined}>
      <Icono nombre={d.icono} /><span>{nom(d.nombre)}</span>
      {d.contador && d.contador > 0 ? <em className="contador" aria-label={t('m.pend', { n: d.contador })}>{d.contador > 99 ? '99+' : d.contador}</em> : null}
    </Link>
  );
}

/** La píldora con los grupos. Abre con el puntero, con el foco (Tab) o con clic; Esc cierra el grupo abierto. */
function BarraGrupos({ grupos, activo }: { grupos: GrupoMarco[]; activo: string | null }) {
  const { t } = useT('proto', protoEs);
  const nom = useNombre();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [cerrado, setCerrado] = useState<string | null>(null);
  if (grupos.length === 0) return null;
  return (
    <nav className="sk-gmenu" aria-label={t('m.nav')}
      onKeyDown={(e) => { if (e.key === 'Escape') { const g = (e.target as Element).closest('[data-g]')?.getAttribute('data-g') ?? null; setAbierto(null); setCerrado(g); (e.target as HTMLElement).closest('[data-g]')?.querySelector<HTMLElement>('.t')?.focus(); } }}>
      {grupos.map((g) => {
        const tieneOn = g.items.some((d) => d.href === activo);
        const clase = ['sk-g', tieneOn && 'has-on', abierto === g.id && 'abierto', cerrado === g.id && 'cerrado'].filter(Boolean).join(' ');
        const id = `sk-dd-${g.id}`;
        return (
          <div key={g.id} className={clase} data-g={g.id}
            onMouseLeave={() => { setAbierto((a) => (a === g.id ? null : a)); setCerrado((c) => (c === g.id ? null : c)); }}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setAbierto((a) => (a === g.id ? null : a)); setCerrado((c) => (c === g.id ? null : c)); } }}>
            <button type="button" className="t" aria-expanded={abierto === g.id} aria-controls={id}
              onClick={() => { setCerrado(null); setAbierto((a) => (a === g.id ? null : g.id)); }}>
              {nom(g.titulo)}<Icono nombre="down" />
            </button>
            <div className="sk-dd" id={id}>
              <div>{g.items.map((d) => <EnlaceMenu key={d.href} d={d} activo={activo} />)}</div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

function Campana({ campana }: { campana: CampanaMarco }) {
  const { t } = useT('proto', protoEs);
  if (campana.n === null) {
    return <div className="vacio-box"><Icono nombre="bell" /><b>{t('m.sin_dato')}</b><span>{t('m.avisos_error')}</span></div>;
  }
  return (
    <>
      {campana.items.length ? campana.items.map((a, i) => (
        <Link key={`${a.href}-${i}`} href={a.href} role="menuitem" className="cta">
          <Icono nombre={a.icono} />
          <span><b className="sm">{a.titulo}</b>{a.sub ? <span className="muted sm">{a.sub}</span> : null}</span>
        </Link>
      )) : (
        <div className="vacio-box"><Icono nombre="checkc" /><b>{t('m.sin_avisos')}</b><span>{t('m.sin_avisos_sub')}</span></div>
      )}
      {campana.href ? <><hr /><Link href={campana.href} role="menuitem"><Icono nombre="bell" />{t('m.ver_avisos')}</Link></> : null}
    </>
  );
}

/** Ctrl K: pantallas del rol y, con 2+ letras, datos reales (si el marco trae `buscarRemoto`). Flechas, Enter y Esc. */
function Paleta({ abierta, alCerrar, buscables, buscarRemoto }: {
  abierta: boolean; alCerrar: () => void; buscables: Buscable[]; buscarRemoto?: (q: string) => Promise<Buscable[]>;
}) {
  const router = useRouter();
  const { t } = useT('proto', protoEs);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [remotos, setRemotos] = useState<{ q: string; lista: Buscable[]; estado: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    if (!abierta || !buscarRemoto || q.trim().length < 2) return;
    let vivo = true;
    const reloj = window.setTimeout(() => {
      buscarRemoto(q.trim()).then((lista) => { if (vivo) setRemotos({ q, lista, estado: 'ok' }); })
        .catch(() => { if (vivo) setRemotos({ q, lista: [], estado: 'error' }); });
    }, 180);
    return () => { vivo = false; window.clearTimeout(reloj); };
  }, [q, abierta, buscarRemoto]);

  const pantallas = filtrarBuscables(buscables, q);
  const datos = remotos && remotos.q === q && q.trim().length >= 2 ? remotos.lista : [];
  const todos = [...pantallas, ...datos];
  const cerrar = () => { setQ(''); setSel(0); setRemotos(null); alCerrar(); };
  const ir = (b: Buscable) => { cerrar(); router.push(b.href); };

  return (
    <Modal abierto={abierta} titulo={t('m.buscar')} ancho={600} alCerrar={cerrar} acciones={[{ texto: t('m.cerrar') }]}>
      <input className="inp" placeholder={t('m.pal_ph')} autoComplete="off" aria-label={t('m.buscar')} value={q}
        role="combobox" aria-expanded="true" aria-controls="sk-res" aria-activedescendant={todos[sel] ? `sk-r-${sel}` : undefined}
        onChange={(e) => { setQ(e.target.value); setSel(0); }}
        onKeyDown={(e) => {
          const total = todos.length;
          if (e.key === 'ArrowDown' && total) { e.preventDefault(); setSel((s) => (s + 1) % total); }
          else if (e.key === 'ArrowUp' && total) { e.preventDefault(); setSel((s) => (s - 1 + total) % total); }
          else if (e.key === 'Enter' && todos[sel]) { e.preventDefault(); ir(todos[sel]); }
        }} />
      <div id="sk-res" className="sk-res" role="listbox" aria-label={t('m.resultados')}>
        {todos.length ? todos.map((b, i) => (
          <Link key={`${b.tipo}-${b.href}`} id={`sk-r-${i}`} href={b.href} role="option" aria-selected={i === sel}
            className={i === sel ? 'sk-r sel' : 'sk-r'} onClick={cerrar} onMouseEnter={() => setSel(i)}>
            <Icono nombre={b.icono} /><span>{b.nombre}</span><em>{t(`m.tipo.${b.tipo}`)}</em>
          </Link>
        )) : (
          <div className="vacio-box"><Icono nombre="search" /><b>{t('m.sin_res')}</b><span>{t('m.sin_res_sub')}</span></div>
        )}
        {remotos?.estado === 'error' && remotos.q === q ? <div className="sk-r-t">{t('m.pal_error')}</div> : null}
      </div>
    </Modal>
  );
}
