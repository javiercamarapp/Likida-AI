'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Cajon, Modal } from '@/app/ui-proto/capas';
import { Boton } from '@/app/ui-proto/piezas';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { DialogoConfirmar } from '../ui/confirmar';

// Las capas del back-office sobre `ui-proto/capas.tsx` (el motor único de overlays): una que abre un botón y otra que abre la dirección.

/** Un botón que abre un cajón o un modal con lo que el servidor ya pintó (formularios con su acción incluidos). */
export function BotonCapa({ texto, titulo, tipo = 'modal', variante = 's', tam, icono, ancho, abiertoAlInicio = false, children }: {
  texto: string; titulo: string; tipo?: 'modal' | 'cajon'; variante?: 'p' | 's' | 'g' | 'd'; tam?: 'sm' | 'l'; icono?: NombreIcono;
  ancho?: number; abiertoAlInicio?: boolean; children: ReactNode;
}) {
  const [abierto, setAbierto] = useState(abiertoAlInicio);
  const Capa = tipo === 'cajon' ? Cajon : Modal;
  return (
    <>
      <Boton variante={variante} tam={tam} icono={icono} aria-haspopup="dialog" onClick={() => setAbierto(true)}>{texto}</Boton>
      <Capa abierto={abierto} titulo={titulo} alCerrar={() => setAbierto(false)} ancho={ancho}>{children}</Capa>
    </>
  );
}

/** El detalle de una fila (`?ver=<id>`): lo pinta el servidor y al cerrar se vuelve a la lista con sus filtros. */
export function CajonUrl({ titulo, hrefCerrar, pie, children }: { titulo: string; hrefCerrar: string; pie?: ReactNode; children: ReactNode }) {
  const router = useRouter();
  return <Cajon abierto titulo={titulo} alCerrar={() => router.push(hrefCerrar, { scroll: false })} pie={pie}>{children}</Cajon>;
}

/** Botón de un formulario que pide confirmación antes de enviarlo (dentro del `<form>`): el diálogo único, con el botón del prototipo. */
export function ConfirmarBo({ etiqueta, titulo, descripcion, etiquetaConfirmar, tono = 'peligro', variante = 's', tam = 'sm', icono, deshabilitado = false, nombre, valor }: {
  etiqueta: string; titulo: string; descripcion: ReactNode; etiquetaConfirmar: string; tono?: 'peligro' | 'normal';
  variante?: 'p' | 's' | 'g' | 'd'; tam?: 'sm' | 'l'; icono?: NombreIcono; deshabilitado?: boolean; nombre?: string; valor?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Boton variante={variante} tam={tam} icono={icono} disabled={deshabilitado} onClick={() => setAbierto(true)}>{etiqueta}</Boton>
      <div data-ui="v2" className="tema-neutro sk-legado sk-capa-motor">
        <DialogoConfirmar
          abierto={abierto} titulo={titulo} descripcion={descripcion} etiquetaConfirmar={etiquetaConfirmar} tono={tono} tipoConfirmar="submit"
          nombreConfirmar={nombre} valorConfirmar={valor} onConfirmar={() => setAbierto(false)} onCancelar={() => setAbierto(false)}
        />
      </div>
    </>
  );
}
