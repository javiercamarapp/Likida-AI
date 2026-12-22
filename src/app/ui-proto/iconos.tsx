// ═══════════════════════════════════════════════════════════════════════════
// Los íconos del prototipo (trazo 24×24, 1.8): el MISMO diccionario de `prototipo/core/util.js` (`u.icon`). Se nombran con texto
// para que el marco los reciba serializados desde el servidor (un componente de lucide no cruza a un Client Component).
// Sin 'use client': lo usan componentes de servidor y de cliente.
// ═══════════════════════════════════════════════════════════════════════════

const TRAZOS = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10', agent: 'M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4zM18 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z', receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  toll: 'M4 20V9l8-5 8 5v11M2 20h20M8 20v-7h8v7M9 9h6', doc: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h6', truck: 'M2 6h11v10H2zM13 9h5l3 3v4h-8zM6 19a2 2 0 100-4 2 2 0 000 4M17 19a2 2 0 100-4 2 2 0 000 4', route: 'M6 19a2 2 0 100-4 2 2 0 000 4M18 9a2 2 0 100-4 2 2 0 000 4M8 17h6a3 3 0 003-3v0a3 3 0 00-3-3h-4a3 3 0 01-3-3v0a3 3 0 013-3h6',
  live: 'M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11M12 12a2 2 0 100-4 2 2 0 000 4', map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14', target: 'M12 21a9 9 0 100-18 9 9 0 000 18M12 16a4 4 0 100-8 4 4 0 000 8M12 12v.01', brain: 'M9 4a3 3 0 00-3 3 3 3 0 00-2 4 3 3 0 002 4 3 3 0 003 4h1V4zM15 4a3 3 0 013 3 3 3 0 012 4 3 3 0 01-2 4 3 3 0 01-3 4h-1V4',
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 01-12 0zM12 17v4', users: 'M16 19v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 10a3.5 3.5 0 100-7 3.5 3.5 0 000 7M21 19v-1a4 4 0 00-3-3.9M16 3.1a3.5 3.5 0 010 6.8', user: 'M12 12a4 4 0 100-8 4 4 0 000 8M4 21v-1a6 6 0 016-6h4a6 6 0 016 6v1', shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 12l2 2 4-4',
  help: 'M12 21a9 9 0 100-18 9 9 0 000 18M9.5 9.5a2.5 2.5 0 114 2c-.8.6-1.5 1-1.5 2M12 17v.01', building: 'M4 21V5l8-2v18M12 9h8v12M4 21h16M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2', coins: 'M12 7c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 4v6c0 1.7 3.6 3 8 3s8-1.3 8-3V4M4 10v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6', pulse: 'M3 12h4l3-8 4 16 3-8h4', check: 'M4 12l5 5L20 6', checkc: 'M12 21a9 9 0 100-18 9 9 0 000 18M8 12l3 3 5-6', invoice: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 018 0v3', search: 'M11 18a7 7 0 100-14 7 7 0 000 14M21 21l-4.5-4.5', bell: 'M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9M10 21a2 2 0 004 0', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', chev: 'M9 6l6 6-6 6', down: 'M6 9l6 6 6-6',
  chat: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5', mail: 'M3 6h18v12H3zM3 7l9 7 9-7', gps: 'M12 21a9 9 0 100-18 9 9 0 000 18M12 3v3M12 18v3M3 12h3M18 12h3M12 15a3 3 0 100-6 3 3 0 000 6', download: 'M12 4v11M7 11l5 5 5-5M5 20h14', print: 'M7 9V3h10v6M7 17H4v-6h16v6h-3M7 14h10v7H7z', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6M19 12a7 7 0 00-.1-1.2l2-1.5-2-3.5-2.3.9a7 7 0 00-2-1.2L14 3h-4l-.6 2.5a7 7 0 00-2 1.2l-2.3-.9-2 3.5 2 1.5A7 7 0 005 12a7 7 0 00.1 1.2l-2 1.5 2 3.5 2.3-.9a7 7 0 002 1.2L10 21h4l.6-2.5a7 7 0 002-1.2l2.3.9 2-3.5-2-1.5c.1-.4.1-.8.1-1.2z',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z', clock: 'M12 21a9 9 0 100-18 9 9 0 000 18M12 7v5l3 2', alert: 'M12 3l10 18H2zM12 10v5M12 18v.01', flag: 'M5 21V4M5 4h12l-2 4 2 4H5', layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5', cube: 'M12 2l9 5v10l-9 5-9-5V7zM12 12l9-5M12 12L3 7M12 12v10',
  logout: 'M9 4H4v16h5M16 8l4 4-4 4M20 12H9', key: 'M14 10a4 4 0 11-3.5 6L3 16v-3h3v-2h3l2-2.5A4 4 0 0114 10M16.5 7.5v.01', qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v6h-4M14 18v2', refresh: 'M20 12a8 8 0 11-3-6.2M20 4v5h-5', arrow: 'M5 12h14M13 6l6 6-6 6', up: 'M7 14l5-5 5 5', phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2', wa: 'M3 21l1.6-5A8.5 8.5 0 1112 20.5a8.4 8.4 0 01-4-1zM9 9c0 3 3 6 6 6l1.5-1.5-2.5-1.5-1 1c-1-.4-2.3-1.7-2.7-2.7l1-1-1.5-2.5z', cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', pin: 'M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11M12 12a2 2 0 100-4 2 2 0 000 4', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', list: 'M8 6h13M8 12h13M8 18h13M3 6v.01M3 12v.01M3 18v.01', box: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10', more: 'M5 12v.01M12 12v.01M19 12v.01', send: 'M4 12l16-8-6 16-3-7z', compass: 'M12 21a9 9 0 100-18 9 9 0 000 18M15.5 8.5l-2 5-5 2 2-5z', copy: 'M9 9h11v11H9zM5 15V4h11', trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  fuel: 'M5 21V5a2 2 0 012-2h6a2 2 0 012 2v16M5 21h10M15 9h2a2 2 0 012 2v6a1.5 1.5 0 003 0V9l-3-3M7 8h6', wallet: 'M3 7h16a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 7l2-3h12l1 3M16 14h2', chartbar: 'M4 20V10M10 20V4M16 20v-7M22 20H2', percent: 'M19 5L5 19M7 9a2 2 0 100-4 2 2 0 000 4M17 19a2 2 0 100-4 2 2 0 000 4', pause: 'M8 5v14M16 5v14', unlock: 'M6 11h12v9H6zM8 11V8a4 4 0 017.5-2', ban: 'M12 21a9 9 0 100-18 9 9 0 000 18M5.6 5.6l12.8 12.8', book: 'M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3zM5 17a3 3 0 013-3h11', tag: 'M3 12V4h8l10 10-8 8zM7.5 8v.01', fence: 'M4 20V8l3-3 3 3v12M10 20V8l3-3 3 3v12M16 20V8l3-3 3 3v12M2 14h20', webhook: 'M7 18a4 4 0 110-8M17 18a4 4 0 100-8M12 6a3 3 0 110 6M10 12l-3 6M14 12l3 6', db: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3', cart: 'M3 4h3l2 12h11l2-8H7M10 20a1 1 0 100-2 1 1 0 000 2M18 20a1 1 0 100-2 1 1 0 000 2', star: 'M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.3l1.1-6.2L3 9.7l6.2-.9z', award: 'M12 14a6 6 0 100-12 6 6 0 000 12M8.5 13l-1.5 8 5-3 5 3-1.5-8', swap: 'M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4', userplus: 'M15 19v-1a4 4 0 00-4-4H6a4 4 0 00-4 4v1M8.5 10a3.5 3.5 0 100-7 3.5 3.5 0 000 7M19 8v6M16 11h6', sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4', fileText: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h6M9 9h2', rotate: 'M3 12a9 9 0 019-9 9.7 9.7 0 016.7 2.7L21 8M21 3v5h-5M21 12a9 9 0 01-9 9 9.7 9.7 0 01-6.7-2.7L3 16M3 21v-5h5',
} as const;

export type NombreIcono = keyof typeof TRAZOS;
export const NOMBRES_ICONO = Object.keys(TRAZOS) as NombreIcono[];

export function esIcono(n: string): n is NombreIcono {
  return n in TRAZOS;
}

/** Un ícono del prototipo. Siempre decorativo (`aria-hidden`): el nombre accesible lo lleva el botón o enlace que lo contiene. */
export function Icono({ nombre, clase }: { nombre: NombreIcono | string; clase?: string }) {
  const d = esIcono(nombre) ? TRAZOS[nombre] : TRAZOS.box;
  return (
    <svg className={clase ? `ic ${clase}` : 'ic'} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}
