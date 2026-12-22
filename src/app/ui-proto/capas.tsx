'use client';

import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react';
import { Drawer, Modal as ModalMotor } from '@/app/ui-v2/componentes/overlay';
import { textoUi } from './logica/texto-ui';

// ═══════════════════════════════════════════════════════════════════════════
// LAS CAPAS DEL PROTOTIPO (modal centrado y cajón lateral) SOBRE EL MOTOR ÚNICO DE OVERLAYS (`ui-v2/componentes/overlay.tsx`,
// guarda L3): foco atrapado, Esc, clic al fondo, devolución del foco y bloqueo del scroll los pone el motor; aquí solo se arma la
// API del prototipo (título + acciones en el pie). El aspecto (`.sk-modal`/`.sk-drawer`) está en `proto.css`, sección «Capas».
// ═══════════════════════════════════════════════════════════════════════════

export interface AccionCapa { texto: string; primario?: boolean; alHacer?: () => void | false }

function Pie({ acciones, pie, alCerrar }: { acciones?: AccionCapa[]; pie?: ReactNode; alCerrar: () => void }) {
  if (!pie && !acciones?.length) return null;
  return (
    <>
      {pie}
      {acciones?.map((a) => (
        <button key={a.texto} type="button" className={a.primario ? 'btn btn-p' : 'btn btn-s'}
          onClick={() => { const r = a.alHacer?.(); if (r !== false) alCerrar(); }}>{a.texto}</button>
      ))}
    </>
  );
}

/** El ancho pedido baja como variable; sin él rigen los del prototipo (modal 520, cajón 480). */
const anchoCapa = (ancho?: number): CSSProperties | undefined => (ancho ? { ['--sk-ancho' as string]: `${ancho}px` } : undefined);

/** Modal centrado (`u.modal`). */
export function Modal({ abierto, titulo, alCerrar, acciones, pie, ancho, children }: {
  abierto: boolean; titulo: string; alCerrar: () => void; acciones?: AccionCapa[]; pie?: ReactNode; ancho?: number; children: ReactNode;
}) {
  const piePintado = Pie({ acciones, pie, alCerrar });
  return (
    <div className="sk-capa sk-capa-motor" style={anchoCapa(ancho)}>
      <ModalMotor abierto={abierto} onCerrar={alCerrar} titulo={titulo} cierraConFondo
        {...(piePintado ? { pie: piePintado } : {})}>
        {children}
      </ModalMotor>
    </div>
  );
}

export interface PropsConfirmar {
  abierto: boolean;
  titulo: string;
  /** Qué va a pasar y a cuántos afecta; «¿Estás seguro?» a secas no es una confirmación. */
  descripcion: ReactNode;
  etiquetaConfirmar: string;
  etiquetaCancelar?: string;
  tono?: 'peligro' | 'normal';
  /** Con `tipoConfirmar="submit"` el envío del formulario ocurre igual; aquí solo se cierra el diálogo. */
  onConfirmar?: () => void;
  onCancelar: () => void;
  pendiente?: boolean;
  tipoConfirmar?: 'submit' | 'button';
  nombreConfirmar?: string;
  valorConfirmar?: string;
  /** `false` si el cuerpo lleva un campo: el clic al fondo no debe tirar lo escrito. */
  cierraConFondo?: boolean;
}

/** Confirmación. Lo destructivo es una alerta (`role="alertdialog"`) y su foco inicial cae en Cancelar, no en el botón de peligro. */
export function Confirmar({ abierto, titulo, descripcion, etiquetaConfirmar, etiquetaCancelar, tono = 'peligro', onConfirmar, onCancelar,
  pendiente = false, tipoConfirmar = 'button', nombreConfirmar, valorConfirmar, cierraConFondo }: PropsConfirmar) {
  const peligro = tono === 'peligro';
  const idTexto = useId();
  const t = textoUi();
  return (
    <div className="sk-capa sk-capa-motor">
      <ModalMotor alerta={peligro} abierto={abierto} onCerrar={onCancelar} titulo={titulo} describedBy={idTexto} cierraConFondo={cierraConFondo}
        pie={(
          <>
            <button type="button" className="btn btn-s" onClick={onCancelar} data-autofocus={peligro ? '' : undefined}>{etiquetaCancelar ?? t('comun.cancelar')}</button>
            <button type={tipoConfirmar} className={peligro ? 'btn btn-d' : 'btn btn-p'} name={nombreConfirmar} value={valorConfirmar} disabled={pendiente}
              onClick={onConfirmar} data-autofocus={peligro ? undefined : ''}>{pendiente ? t('comun.un_momento') : etiquetaConfirmar}</button>
          </>
        )}>
        <div id={idTexto}>{descripcion}</div>
      </ModalMotor>
    </div>
  );
}

/** El botón de un formulario que pide confirmación ANTES de enviarlo: va dentro del `<form>`; abre el diálogo y el envío es el botón del diálogo. */
export function BotonConfirmar({ etiqueta, titulo, descripcion, etiquetaConfirmar, tono = 'peligro', className = 'btn btn-s', icono, deshabilitado = false, nombreConfirmar, valorConfirmar }: {
  etiqueta: string; titulo: string; descripcion: ReactNode; etiquetaConfirmar: string; tono?: 'peligro' | 'normal'; className?: string; icono?: ReactNode;
  deshabilitado?: boolean; nombreConfirmar?: string; valorConfirmar?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const cerrar = () => setAbierto(false);
  return (
    <>
      <button type="button" className={className} disabled={deshabilitado} aria-haspopup="dialog" onClick={() => setAbierto(true)}>{icono}{etiqueta}</button>
      <Confirmar abierto={abierto} titulo={titulo} descripcion={descripcion} etiquetaConfirmar={etiquetaConfirmar} tono={tono} tipoConfirmar="submit"
        nombreConfirmar={nombreConfirmar} valorConfirmar={valorConfirmar} onConfirmar={cerrar} onCancelar={cerrar} />
    </>
  );
}

/** Cajón lateral derecho (`u.drawer`): a toda la altura, también en móvil. */
export function Cajon({ abierto, titulo, alCerrar, acciones, pie, ancho, cierraConFondo = true, children }: {
  abierto: boolean; titulo: string; alCerrar: () => void; acciones?: AccionCapa[]; pie?: ReactNode; ancho?: number;
  /** `false` en formularios largos: un clic fuera no debe borrar lo capturado. */
  cierraConFondo?: boolean; children: ReactNode;
}) {
  const piePintado = Pie({ acciones, pie, alCerrar });
  return (
    <div className="sk-capa sk-capa-motor" style={anchoCapa(ancho)}>
      <Drawer abierto={abierto} onCerrar={alCerrar} titulo={titulo} cierraConFondo={cierraConFondo} {...(piePintado ? { pie: piePintado } : {})}>
        {children}
      </Drawer>
    </div>
  );
}

/** La respuesta de todos los `.btn`: clase `.press` 260 ms y, con movimiento permitido, 7 partículas a 18-34 px durante 650 ms. */
export function Prensa() {
  useEffect(() => {
    const quieto = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const alPresionar = (e: PointerEvent) => {
      const b = (e.target as Element | null)?.closest?.('.btn') as HTMLElement | null;
      if (!b || (b as HTMLButtonElement).disabled) return;
      b.classList.add('press');
      window.setTimeout(() => b.classList.remove('press'), 260);
      if (quieto) return;
      for (let i = 0; i < 7; i++) {
        const p = document.createElement('i');
        p.className = 'pt';
        const a = (Math.PI * 2 * i) / 7 + Math.random() * 0.5;
        const d = 18 + Math.random() * 16;
        p.style.setProperty('--dx', `${Math.cos(a) * d}px`);
        p.style.setProperty('--dy', `${Math.sin(a) * d}px`);
        b.appendChild(p);
        window.setTimeout(() => p.remove(), 650);
      }
    };
    document.addEventListener('pointerdown', alPresionar, true);
    return () => document.removeEventListener('pointerdown', alPresionar, true);
  }, []);
  return null;
}
