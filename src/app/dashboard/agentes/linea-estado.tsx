import type { ReactNode } from 'react';
import './linea-estado.css';

/**
 * UNA línea de estado (rediseño estilo Skipper, Fase 4b): sustituye a los avisos de color de fondo. Texto gris, un punto con el tono y,
 * si hace falta, la acción que lo arregla al final. Sin tono = informativa (punto gris).
 */
export function LineaEstado({ tono, children, accion, testId }: {
  tono?: 'ok' | 'warn' | 'bad'; children: ReactNode; accion?: ReactNode; testId?: string;
}) {
  return (
    // Un fallo se anuncia (role=alert) como lo hacía el aviso rojo que reemplaza; lo demás es texto.
    <p className="rv-ag-linea" data-tono={tono} data-testid={testId} role={tono === 'bad' ? 'alert' : undefined}>
      <span className="rv-ag-linea__punto" aria-hidden="true" />
      <span>{children}{accion ? <> {accion}</> : null}</span>
    </p>
  );
}
