import Link from 'next/link';
import type { ReactNode } from 'react';
import { Insignia, Tabla, type TonoInsignia } from '@/app/ui-proto/piezas';
import { ConLogo } from '@/app/ui-proto/logo-marca';

/** Un servicio de Salud o de Conexiones: lo que se mide, su estado en palabras, qué significa y, aparte y plegado, cómo se arregla (ahí sí van
 *  los nombres que usa quien configura). Cada renglón está MEDIDO o dice que no lo está (`neutral`). */
export interface RenglonSistema {
  titulo: string;
  tono: 'ok' | 'warn' | 'bad' | 'neutral';
  etiqueta: string;
  detalle: string;
  /** Para quien configura: variables o pasos concretos. Va plegado, nunca en el cuerpo. */
  arreglo?: string;
  /** Una ruta interna o una dirección externa (abre en otra pestaña). */
  link?: { href: string; texto: string };
  /** Disponibilidad de 30 días ya escrita (solo Salud); sin ella la celda dice «sin dato». */
  disponibilidad?: string;
}

export const TONO_RENGLON: Record<RenglonSistema['tono'], TonoInsignia> = { ok: 'ok', warn: 'alerta', bad: 'critico', neutral: 'gris' };
const ORDEN: Record<RenglonSistema['tono'], number> = { bad: 0, warn: 1, ok: 2, neutral: 3 };

function Enlace({ link }: { link: NonNullable<RenglonSistema['link']> }) {
  return link.href.startsWith('/')
    ? <Link href={link.href} className="btn btn-g btn-sm">{link.texto}</Link>
    : <a href={link.href} target="_blank" rel="noopener noreferrer" className="btn btn-g btn-sm">{link.texto}</a>;
}

/** La tabla de servicios del prototipo: lo que falla va primero. `extra` pinta la columna de disponibilidad. */
export function TablaServicios({ renglones, etiqueta, columnas, comoArreglar, sinDato, abrirPrimero = false }: {
  renglones: readonly RenglonSistema[]; etiqueta: string;
  columnas: { servicio: ReactNode; estado: ReactNode; disponibilidad?: ReactNode; enlace: ReactNode };
  comoArreglar: string; sinDato: ReactNode;
  /** El primer renglón (el más grave) sale ya abierto: qué pasa y cómo se arregla sin tocar nada. */
  abrirPrimero?: boolean;
}) {
  return (
    <Tabla
      etiqueta={etiqueta}
      columnas={[
        { titulo: columnas.servicio }, { titulo: columnas.estado },
        ...(columnas.disponibilidad ? [{ titulo: columnas.disponibilidad, num: true }] : []),
        { titulo: <span className="sr">{columnas.enlace}</span>, num: true },
      ]}
      filas={[...renglones].sort((a, b) => ORDEN[a.tono] - ORDEN[b.tono]).map((r, i) => ({
        clave: r.titulo,
        celdas: [
          <details key="s" className="bo-servicio" open={(abrirPrimero && i === 0) || undefined}>
            <summary><ConLogo nombre={r.titulo} /></summary>
            <span className="muted sm">{r.detalle}</span>
            {r.arreglo ? <span className="muted sm"><b>{comoArreglar}:</b> {r.arreglo}</span> : null}
          </details>,
          <Insignia key="e" tono={TONO_RENGLON[r.tono]}>{r.etiqueta}</Insignia>,
          ...(columnas.disponibilidad ? [r.disponibilidad ?? sinDato] : []),
          r.link ? <Enlace key="l" link={r.link} /> : null,
        ],
      }))}
    />
  );
}
