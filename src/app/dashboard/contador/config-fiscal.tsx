'use client';

import { useState, type ReactNode } from 'react';
import { Boton, Tarjeta } from '@/app/ui-proto/piezas';
import { Cajon } from '@/app/ui-proto/capas';

/**
 * La configuración fiscal del contador (estímulo de peaje, plantilla de la póliza y emisor de timbrado), que vivía en su panel propio: ahora
 * es una tarjeta de su Inicio que abre un cajón. Cada formulario conserva su acción de servidor y su puerta (`/dashboard/contador`).
 */
export function TarjetaConfigFiscal({ titulo, descripcion, boton, children }: { titulo: string; descripcion: string; boton: string; children: ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <Tarjeta titulo={titulo}>
      <p className="muted sm mb">{descripcion}</p>
      <Boton icono="settings" aria-haspopup="dialog" onClick={() => setAbierto(true)}>{boton}</Boton>
      <Cajon abierto={abierto} titulo={titulo} ancho={620} alCerrar={() => setAbierto(false)}>
        <div data-ui="v2" className="tema-neutro sk-legado">{children}</div>
      </Cajon>
    </Tarjeta>
  );
}
