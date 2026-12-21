'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Icono } from '../iconos';
import { Cajon, Modal, Prensa } from '../capas';
import { destinoActivo, filtrarBuscables, type Buscable, type CampanaMarco, type DestinoMarco, type GrupoMarco, type UsuarioMarco } from './tipos';

// ═══════════════════════════════════════════════════════════════════════════
// EL MARCO DEL PANEL, idéntico al prototipo «01 · Base» (`prototipo/core/shell.js` con `nav:'rail top'`):
//   · barra superior: logo LIKIDA · píldora de grupos con su menú desplegable · etiqueta de la cuenta · buscador Ctrl K · Pregúntale ·
//     campana con su número real · avatar y nombre con el menú de cuenta;
//   · riel flotante oscuro a la izquierda: símbolo, buscar, Pregúntale | accesos rápidos del rol;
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
  /** Filas extra del menú de cuenta (idioma, recorrido guiado…), ya armadas. */
  extraCuenta?: ReactNode;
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
  const activo = destinoActivo(pathname, todos);
  const actual = todos.find((d) => d.href === activo) ?? null;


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
      <a href="#contenido-principal" className="sk-saltar">Saltar al contenido</a>
      <div className="sk-col">
        <header className="sk-top" ref={barra}>
          <Link className="sk-brand" href={p.inicio} aria-label="Likida, ir al inicio">
            {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático de marca, sin optimizar */}
            <img src="/brand/likida-logo-horizontal-positivo.svg" alt="Likida" />
          </Link>
          <div className="sk-crumb">
            <b>{actual?.nombre ?? 'Likida'}</b>
            {actual?.sub ? <span>{actual.sub}</span> : null}
          </div>
          <BarraGrupos grupos={p.grupos} activo={activo} />
          <span className="sp" />
          {p.ctag ? <span className="sk-ctag" title="Cuenta que estás viendo">{p.ctag}</span> : null}
          <button type="button" className="sk-search" aria-label="Buscar (Ctrl K)" onClick={abrirPaleta}>
            <Icono nombre="search" /><span>Buscar pantalla, viaje u operador</span><kbd>Ctrl K</kbd>
          </button>
          {p.preguntale ? (
            <Link className="sk-iconb" href={p.preguntale} aria-label="Pregúntale" title="Pregúntale" aria-current={activo === p.preguntale ? 'page' : undefined}>
              <Icono nombre="chat" />
            </Link>
          ) : null}
          <div className="sk-rel">
            <button type="button" className="sk-iconb" data-pop aria-haspopup="true" aria-expanded={pop === 'campana'}
              aria-label={n === null ? 'Avisos (sin dato)' : n > 0 ? `Avisos, ${n} sin leer` : 'Avisos'}
              onClick={() => setPop((x) => (x === 'campana' ? null : 'campana'))}>
              <Icono nombre="bell" /><em className="contador" aria-hidden="true">{n && n > 0 ? (n > 99 ? '99+' : n) : ''}</em>
            </button>
            <div className={pop === 'campana' ? 'pop on' : 'pop'} role="menu" aria-label="Avisos">
              <Campana campana={p.campana} />
            </div>
          </div>
          <div className="sk-user">
            <button type="button" data-pop aria-haspopup="true" aria-expanded={pop === 'cuenta'} aria-label={`Cuenta de ${p.usuario.nombre}`}
              onClick={() => setPop((x) => (x === 'cuenta' ? null : 'cuenta'))}>
              <span className="av" aria-hidden="true">{p.usuario.iniciales}</span><span className="nm">{p.usuario.nombre}</span>
            </button>
            <div className={pop === 'cuenta' ? 'pop on' : 'pop'} role="menu" aria-label="Tu cuenta">
              <div className="pop-t">Tu cuenta</div>
              <div className="cta" role="none">
                <Icono nombre="user" />
                <span><b>{p.usuario.nombre}</b><span className="muted sm">{[p.usuario.rolEtiqueta, p.usuario.flota].filter(Boolean).join(' · ')}</span></span>
              </div>
              <hr />
              {p.menuCuenta.map((d) => (
                <Link key={d.href} href={d.href} role="menuitem" data-tour={d.ancla ? `nav-${d.ancla}` : undefined}><Icono nombre={d.icono} />{d.nombre}</Link>
              ))}
              {p.extraCuenta}
              {p.salir ? <><hr />{p.salir}</> : null}
            </div>
          </div>
        </header>
        {p.antes}
        <div id="contenido-principal" className="sk-view anim" tabIndex={-1}>
          {p.children}
        </div>
      </div>

      <aside className="sk-rail" aria-label="Accesos rápidos">
        <Link href={p.inicio} data-tip="Likida" aria-label="Likida, ir al inicio">
          {/* eslint-disable-next-line @next/next/no-img-element -- SVG estático de marca */}
          <img src="/brand/likida-simbolo-negativo.svg" alt="" />
        </Link>
        <i />
        <button type="button" data-tip="Buscar" aria-label="Buscar" onClick={abrirPaleta}><Icono nombre="search" /></button>
        {p.preguntale ? <Link href={p.preguntale} data-tip="Pregúntale" aria-label="Pregúntale" className={activo === p.preguntale ? 'on' : undefined}><Icono nombre="chat" /></Link> : null}
        {p.rail.length ? <i /> : null}
        {p.rail.map((d) => (
          <Link key={d.href} href={d.href} data-tip={d.nombre} aria-label={d.nombre} className={activo === d.href ? 'on' : undefined}
            aria-current={activo === d.href ? 'page' : undefined}><Icono nombre={d.icono} /></Link>
        ))}
      </aside>

      <nav className="sk-dock" aria-label="Navegación principal">
        {p.dock.map((d) => (
          <Link key={d.href} href={d.href} className={activo === d.href ? 'on' : undefined} aria-current={activo === d.href ? 'page' : undefined}>
            <Icono nombre={d.icono} /><span>{d.nombre.split(' ')[0]}</span>
          </Link>
        ))}
        <button type="button" aria-label="Más pantallas" onClick={() => setMas(true)}><Icono nombre="more" /><span>Más</span></button>
      </nav>

      <Cajon abierto={mas} titulo="Todas las pantallas" ancho={360} alCerrar={() => setMas(false)}>
        {p.grupos.map((g) => (
          <div key={g.id} className="sk-grp mb">
            <div className="sk-grp-t">{g.titulo}</div>
            {g.items.map((d) => <EnlaceMenu key={d.href} d={d} activo={activo} />)}
          </div>
        ))}
        <div className="sk-grp">
          <div className="sk-grp-t">Cuenta</div>
          {p.menuCuenta.map((d) => <EnlaceMenu key={d.href} d={d} activo={activo} />)}
        </div>
      </Cajon>

      <Paleta abierta={paleta} alCerrar={() => setPaleta(false)} buscables={p.buscables} buscarRemoto={p.buscarRemoto} />
      {p.despues}
    </div>
  );
}

function EnlaceMenu({ d, activo }: { d: DestinoMarco; activo: string | null }) {
  if (d.proximamente) {
    return (
      <span className="sk-link" aria-disabled="true" title={`${d.nombre}: próximamente`} data-tour={d.ancla ? `nav-${d.ancla}` : undefined}>
        <Icono nombre={d.icono} /><span>{d.nombre}</span><span className="lk">Próximamente</span>
      </span>
    );
  }
  const on = activo === d.href;
  return (
    <Link className={on ? 'sk-link on' : 'sk-link'} href={d.href} aria-current={on ? 'page' : undefined} title={d.nombre}
      data-tour={d.ancla ? `nav-${d.ancla}` : undefined}>
      <Icono nombre={d.icono} /><span>{d.nombre}</span>
      {d.contador && d.contador > 0 ? <em className="contador" aria-label={`${d.contador} pendientes`}>{d.contador > 99 ? '99+' : d.contador}</em> : null}
    </Link>
  );
}

/** La píldora con los grupos. Abre con el puntero, con el foco (Tab) o con clic; Esc cierra el grupo abierto. */
function BarraGrupos({ grupos, activo }: { grupos: GrupoMarco[]; activo: string | null }) {
  const [abierto, setAbierto] = useState<string | null>(null);
  const [cerrado, setCerrado] = useState<string | null>(null);
  if (grupos.length === 0) return null;
  return (
    <nav className="sk-gmenu" aria-label="Navegación principal"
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
              {g.titulo}<Icono nombre="down" />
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
  if (campana.n === null) {
    return <div className="vacio-box"><Icono nombre="bell" /><b>Sin dato</b><span>No se pudieron leer tus avisos.</span></div>;
  }
  return (
    <>
      {campana.items.length ? campana.items.map((a, i) => (
        <Link key={`${a.href}-${i}`} href={a.href} role="menuitem" className="cta">
          <Icono nombre={a.icono} />
          <span><b className="sm">{a.titulo}</b>{a.sub ? <span className="muted sm">{a.sub}</span> : null}</span>
        </Link>
      )) : (
        <div className="vacio-box"><Icono nombre="checkc" /><b>Sin avisos</b><span>No hay nada que requiera tu atención.</span></div>
      )}
      {campana.href ? <><hr /><Link href={campana.href} role="menuitem"><Icono nombre="bell" />Ver todos los avisos</Link></> : null}
    </>
  );
}

/** Ctrl K: pantallas del rol y, con 2+ letras, datos reales (si el marco trae `buscarRemoto`). Flechas, Enter y Esc. */
function Paleta({ abierta, alCerrar, buscables, buscarRemoto }: {
  abierta: boolean; alCerrar: () => void; buscables: Buscable[]; buscarRemoto?: (q: string) => Promise<Buscable[]>;
}) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [remotos, setRemotos] = useState<{ q: string; lista: Buscable[]; estado: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    if (!abierta || !buscarRemoto || q.trim().length < 2) return;
    let vivo = true;
    const t = window.setTimeout(() => {
      buscarRemoto(q.trim()).then((lista) => { if (vivo) setRemotos({ q, lista, estado: 'ok' }); })
        .catch(() => { if (vivo) setRemotos({ q, lista: [], estado: 'error' }); });
    }, 180);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [q, abierta, buscarRemoto]);

  const pantallas = filtrarBuscables(buscables, q);
  const datos = remotos && remotos.q === q && q.trim().length >= 2 ? remotos.lista : [];
  const todos = [...pantallas, ...datos];
  const cerrar = () => { setQ(''); setSel(0); setRemotos(null); alCerrar(); };
  const ir = (b: Buscable) => { cerrar(); router.push(b.href); };

  return (
    <Modal abierto={abierta} titulo="Buscar" ancho={600} alCerrar={cerrar} acciones={[{ texto: 'Cerrar' }]}>
      <input className="inp" placeholder="Pantalla, viaje, operador…" autoComplete="off" aria-label="Buscar" value={q}
        role="combobox" aria-expanded="true" aria-controls="sk-res" aria-activedescendant={todos[sel] ? `sk-r-${sel}` : undefined}
        onChange={(e) => { setQ(e.target.value); setSel(0); }}
        onKeyDown={(e) => {
          const total = todos.length;
          if (e.key === 'ArrowDown' && total) { e.preventDefault(); setSel((s) => (s + 1) % total); }
          else if (e.key === 'ArrowUp' && total) { e.preventDefault(); setSel((s) => (s - 1 + total) % total); }
          else if (e.key === 'Enter' && todos[sel]) { e.preventDefault(); ir(todos[sel]); }
        }} />
      <div id="sk-res" className="sk-res" role="listbox" aria-label="Resultados">
        {todos.length ? todos.map((b, i) => (
          <Link key={`${b.tipo}-${b.href}`} id={`sk-r-${i}`} href={b.href} role="option" aria-selected={i === sel}
            className={i === sel ? 'sk-r sel' : 'sk-r'} onClick={cerrar} onMouseEnter={() => setSel(i)}>
            <Icono nombre={b.icono} /><span>{b.nombre}</span><em>{b.tipo}</em>
          </Link>
        )) : (
          <div className="vacio-box"><Icono nombre="search" /><b>Sin resultados</b><span>Prueba con otra palabra.</span></div>
        )}
        {remotos?.estado === 'error' && remotos.q === q ? <div className="sk-r-t">No se pudo buscar en tus datos; solo se muestran pantallas.</div> : null}
      </div>
    </Modal>
  );
}
