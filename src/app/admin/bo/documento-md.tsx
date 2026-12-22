import type { ReactNode } from 'react';

/**
 * Pinta como documento el Markdown que arma el propio servidor: `#`, `##`, listas con `-` y párrafos; nada más. El texto entra como texto de
 * React (nunca como HTML), así que lo que traiga una cifra o un nombre no se interpreta.
 */
export function DocumentoMd({ markdown, etiqueta }: { markdown: string; etiqueta: string }) {
  const bloques = markdown.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return <article className="bo-doc" aria-label={etiqueta}>{bloques.map((b, i) => <Bloque key={i} texto={b} />)}</article>;
}

function Bloque({ texto }: { texto: string }): ReactNode {
  if (texto.startsWith('## ')) return <h4>{texto.slice(3)}</h4>;
  if (texto.startsWith('# ')) return <h3>{texto.slice(2)}</h3>;
  const lineas = texto.split('\n');
  if (lineas.every((l) => l.startsWith('- '))) return <ul>{lineas.map((l) => <li key={l}>{l.slice(2)}</li>)}</ul>;
  return <p>{texto}</p>;
}
