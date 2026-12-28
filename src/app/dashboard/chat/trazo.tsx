import type { FormaRespuesta } from './vistas';

/** El trazo de una tarjeta de pregunta: dice con un dibujo qué forma tendrá la respuesta. Decorativo, sin cifras; se dibuja al entrar y al
 *  pasar el puntero (chat.css, solo con movimiento permitido). */
export default function Trazo({ forma }: { forma: FormaRespuesta }) {
  return (
    <svg className="rv-chat__trazo" data-forma={forma} viewBox="0 0 48 28" width="48" height="28" fill="none" aria-hidden="true" focusable="false">
      {forma === 'linea' && <path className="t-linea" pathLength={1} d="M2 22l9-6 9 4 10-11 7 5 9-10" />}
      {forma === 'barras' && <><rect className="t-h" x="2" y="3" width="44" height="5" rx="2.5" /><rect className="t-h t-claro" x="2" y="12" width="30" height="5" rx="2.5" /><rect className="t-h t-claro" x="2" y="21" width="18" height="5" rx="2.5" /></>}
      {forma === 'cifra' && <><rect className="t-h" x="2" y="5" width="30" height="11" rx="3.5" /><rect className="t-h t-claro" x="2" y="21" width="42" height="4" rx="2" /></>}
      {forma === 'lista' && [4, 13, 22].map((y, i) => <g key={y}><circle className="t-p" cx="4" cy={y} r="2.5" /><rect className="t-h t-claro" x="11" y={y - 2} width={[35, 27, 31][i]} height="4" rx="2" /></g>)}
      {forma === 'reparto' && <><circle className="t-aro" cx="24" cy="14" r="10" /><circle className="t-arco" pathLength={1} cx="24" cy="14" r="10" transform="rotate(-90 24 14)" /></>}
      {forma === 'estado' && <><rect className="t-riel" x="8" y="6" width="32" height="16" rx="8" /><circle className="t-perilla" cx="32" cy="14" r="5" /></>}
    </svg>
  );
}
