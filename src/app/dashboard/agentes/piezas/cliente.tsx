'use client';

import { useInfoTexto, type InfoClave } from '@/app/ui-proto/info';
import { cloneElement, isValidElement, useActionState, useId, useState, useTransition } from 'react';
import type { InputHTMLAttributes, ReactElement, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useRouter } from 'next/navigation';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { Paperclip } from 'lucide-react';
import { Cajon, Confirmar } from '@/app/ui-proto/capas';
import { useAbrirPorUrl } from '@/app/ui-proto/logica/abrir-por-url';
import { cx } from '@/app/ui-proto/logica/clases';
import type { AccionDeForma, ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { AvisoResultado, Boton, clasesBoton } from './basicas';

// Los controles de formulario del prototipo (`.fld .inp .sel .txt`) y las capas, con la misma firma que ya usan estas pantallas: el
// nombre, el valor y las validaciones de cada campo viajan igual en el FormData. Ver `basicas.tsx`.

type PropsInput = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'children'>;

/** Un texto fijo de estas piezas en el idioma activo: lo usan las que se pintan en el servidor. */
export function TextoAg({ k }: { k: 'reintentar' | 'aplicar' | 'limpiar' | 'anterior' | 'siguiente' | 'ver_mas' | 'sin_filas' | 'no_disponible' | 'no_es_cero' }) {
  return <>{useT('agentes', agentesEs).t(`ag.ui.${k}`)}</>;
}

/** La explicación del catálogo en el `title`, en el idioma del panel. */
export function ConAyuda({ clave, children }: { clave: InfoClave; children: ReactNode }) {
  const ayuda = useInfoTexto(clave);
  return <span title={`${ayuda.titulo}: ${ayuda.queEs}`}>{children}</span>;
}

/** «Reintentar» desde el servidor: vuelve a pedir los datos de la página. */
export function BotonReintentar() {
  const router = useRouter();
  const [pendiente, empezar] = useTransition();
  return <Boton tamano="sm" loading={pendiente} onClick={() => empezar(() => router.refresh())}><TextoAg k="reintentar" /></Boton>;
}

function Marca({ tipo, etiqueta, ayuda, id, className, ...resto }: PropsInput & { tipo: 'checkbox' | 'radio'; etiqueta: ReactNode; ayuda?: ReactNode }) {
  const auto = useId();
  const idCampo = id ?? auto;
  return (
    <div className={cx('ag-marca', className)}>
      <label htmlFor={idCampo}>
        <input {...resto} id={idCampo} type={tipo} aria-describedby={ayuda ? `${idCampo}-ayuda` : resto['aria-describedby']} />
        <span>{etiqueta}</span>
      </label>
      {ayuda ? <span id={`${idCampo}-ayuda`} className="ag-ayuda">{ayuda}</span> : null}
    </div>
  );
}
export function Casilla(p: PropsInput & { etiqueta: ReactNode; ayuda?: ReactNode }) { return <Marca tipo="checkbox" {...p} />; }
export function Radio(p: PropsInput & { etiqueta: ReactNode; ayuda?: ReactNode }) { return <Marca tipo="radio" {...p} />; }

interface PropsCampo {
  etiqueta: ReactNode; etiquetaOculta?: boolean; ayuda?: ReactNode; error?: ReactNode; obligatorio?: boolean; id?: string; className?: string; claseControl?: string;
}
type Control = ReactElement<{ id?: string; className?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean; required?: boolean }>;

/** Etiqueta + UN control + ayuda + error: le pone `id`, `aria-describedby`, `aria-invalid`, `required` y la clase del prototipo. */
export function Campo({ etiqueta, etiquetaOculta, ayuda, error, obligatorio, id, className, children }: Omit<PropsCampo, 'claseControl'> & { children: Control }) {
  const auto = useId();
  const idCampo = id ?? auto;
  const describe = [isValidElement(children) ? children.props['aria-describedby'] : null, ayuda ? `${idCampo}-ayuda` : null, error ? `${idCampo}-error` : null].filter(Boolean).join(' ') || undefined;
  const clase = children.type === 'input' ? 'inp' : children.type === 'select' ? 'sel' : children.type === 'textarea' ? 'txt' : undefined;
  return (
    <div className={cx('fld', className)}>
      <label htmlFor={idCampo} className={etiquetaOculta ? 'sr' : undefined}>{etiqueta}{obligatorio ? <span aria-hidden="true"> *</span> : null}</label>
      {cloneElement(children, {
        id: idCampo, 'aria-describedby': describe, 'aria-invalid': error ? true : undefined, required: obligatorio || children.props.required,
        className: cx(clase, children.props.className?.replace(/\brv-\S+/g, '').trim()) || undefined,
      })}
      {ayuda ? <span id={`${idCampo}-ayuda`} className="ag-ayuda">{ayuda}</span> : null}
      {error ? <span id={`${idCampo}-error`} role="alert" className="ag-error">{error}</span> : null}
    </div>
  );
}

export function Fieldset({ leyenda, ayuda, children }: { leyenda: ReactNode; ayuda?: ReactNode; className?: string; children: ReactNode }) {
  return <fieldset className="ag-grupo"><legend>{leyenda}</legend>{ayuda ? <p className="ag-ayuda">{ayuda}</p> : null}{children}</fieldset>;
}
export function CampoTexto({ etiqueta, etiquetaOculta, ayuda, error, obligatorio, id, className, claseControl, tipo = 'text', ...input }: PropsCampo & Omit<PropsInput, 'id' | 'className'> & { tipo?: string }) {
  return <Campo {...{ etiqueta, etiquetaOculta, ayuda, error, obligatorio, id, className }}><input {...input} type={tipo} className={claseControl} /></Campo>;
}
export function CampoFecha(p: PropsCampo & Omit<PropsInput, 'id' | 'className'>) { return <CampoTexto {...p} tipo="date" />; }
export function CampoSelect({ etiqueta, etiquetaOculta, ayuda, error, obligatorio, id, className, claseControl, children, ...select }: PropsCampo & Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'className'>) {
  return <Campo {...{ etiqueta, etiquetaOculta, ayuda, error, obligatorio, id, className }}><select {...select} className={claseControl}>{children}</select></Campo>;
}
export function CampoTextarea({ etiqueta, etiquetaOculta, ayuda, error, obligatorio, id, className, claseControl, ...area }: PropsCampo & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'className'>) {
  return <Campo {...{ etiqueta, etiquetaOculta, ayuda, error, obligatorio, id, className }}><textarea {...area} className={claseControl} /></Campo>;
}

/** El `<input type="file">` real viaja en el formulario; se ve un botón del prototipo y el nombre elegido. */
export function CampoArchivo({ etiqueta, etiquetaOculta, ayuda, error, obligatorio, id, className, textoBoton = 'Seleccionar archivo', nombreArchivo, entradaRef, onChange, ...input }:
  PropsCampo & Omit<PropsInput, 'id' | 'className' | 'value'> & { textoBoton?: string; nombreArchivo?: string | null; entradaRef?: Ref<HTMLInputElement> }) {
  const [nombre, setNombre] = useState('');
  return (
    <Campo {...{ etiqueta, etiquetaOculta, ayuda, error, obligatorio, id, className }}>
      <ControlArchivo {...input} entradaRef={entradaRef} textoBoton={textoBoton} nombre={nombreArchivo !== undefined ? (nombreArchivo ?? '') : nombre}
        onChange={(e) => {
          const f = e.currentTarget.files;
          setNombre(!f || f.length === 0 ? '' : f.length === 1 ? f[0].name : `${f.length} archivos`);
          onChange?.(e);
        }} />
    </Campo>
  );
}
function ControlArchivo({ nombre, textoBoton, id, className, entradaRef, ...input }: PropsInput & { nombre: string; textoBoton: string; entradaRef?: Ref<HTMLInputElement> }) {
  return (
    <div className={cx('ag-archivo', className)}>
      <input {...input} ref={entradaRef} id={id} type="file" className="sr" />
      <label htmlFor={id} className="btn btn-s btn-sm"><Paperclip width={14} height={14} strokeWidth={1.75} aria-hidden />{textoBoton}</label>
      <span className="muted sm">{nombre || 'Sin archivo seleccionado'}</span>
    </div>
  );
}

// ── Filtros (`.toolbar`): formulario GET; elegir aplica ───────────────────
export interface OpcionFiltro { valor: string; rotulo: string; href?: string }
type PropsOpciones = { etiqueta: string; opciones: readonly OpcionFiltro[]; valor: string; porDefecto?: string; nombre?: string; onCambio?: (v: string) => void; deshabilitado?: boolean };
/** Con destinos propios navega; dentro de un formulario, elegir lo envía. */
export function FiltroOpciones(p: PropsOpciones) {
  return !p.onCambio && p.opciones.some((o) => o.href) ? <OpcionesConDestino {...p} /> : <SelectorOpciones {...p} />;
}
function OpcionesConDestino(p: PropsOpciones) {
  const router = useRouter();
  return <SelectorOpciones {...p} alElegir={(v) => { const href = p.opciones.find((o) => o.valor === v)?.href; if (href) router.push(href, { scroll: false }); }} />;
}
function SelectorOpciones({ etiqueta, opciones, valor, nombre, onCambio, alElegir, deshabilitado }: PropsOpciones & { alElegir?: (v: string) => void }) {
  const comunes = {
    name: nombre, disabled: deshabilitado, className: 'sel', 'aria-label': etiqueta,
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => {
      const elegir = onCambio ?? alElegir;
      if (elegir) elegir(e.currentTarget.value); else e.currentTarget.form?.requestSubmit();
    },
  };
  // La opción «todos» se rotula con el nombre del filtro: sin eso, tres selectores dirían los tres «Todos».
  const hijos = opciones.map((o) => <option key={o.valor} value={o.valor}>{o.valor === '' ? `${etiqueta}: ${o.rotulo.toLowerCase()}` : o.rotulo}</option>);
  return onCambio ? <select {...comunes} value={valor}>{hijos}</select> : <select key={valor} {...comunes} defaultValue={valor}>{hijos}</select>;
}
export function FiltroBusqueda({ nombre, valor, placeholder, etiqueta, maxLength = 80 }: { nombre: string; valor?: string; placeholder?: string; etiqueta?: string; maxLength?: number }) {
  const buscar = useT('agentes', agentesEs).t('ag.ui.buscar');
  return <input className="inp" type="search" name={nombre} defaultValue={valor ?? ''} placeholder={placeholder ?? buscar} aria-label={etiqueta ?? placeholder ?? buscar} maxLength={maxLength} />;
}

/** Una fecha del rango de la barra, con su nombre accesible en el idioma activo. */
export function FechaRango({ cual, nombre, valor, etiqueta }: { cual: 'desde' | 'hasta'; nombre?: string; valor?: string | null; etiqueta?: string }) {
  const propia = useT('agentes', agentesEs).t(`cobranza.estrategia.${cual}`);
  return <input className="inp ag-fecha" type="date" name={nombre ?? cual} defaultValue={valor ?? ''} aria-label={etiqueta ?? propia} title={etiqueta ?? propia} />;
}

// ── Capas ────────────────────────────────────────────────────────────────
interface PropsCapa { abierto: boolean; onCerrar: () => void; titulo: string; descripcion?: ReactNode; pie?: ReactNode; children: ReactNode }
export function Drawer({ abierto, onCerrar, titulo, descripcion, pie, cierraConFondo, children }: PropsCapa & { tamano?: string; cierraConFondo?: boolean }) {
  return <Cajon abierto={abierto} titulo={titulo} alCerrar={onCerrar} pie={pie} cierraConFondo={cierraConFondo}>{descripcion ? <p className="muted sm mb">{descripcion}</p> : null}{children}</Cajon>;
}
/** Cajón de detalle que se abre por URL (`?ver=`): los datos en `.kv` y, debajo, las acciones. */
export function CajonVistaRapida({ titulo, subtitulo, cifras, pie, hrefCerrar, children }: {
  titulo: string; subtitulo?: string; cifras: ReadonlyArray<{ etiqueta: string; valor: ReactNode }>; pie?: ReactNode; hrefCerrar: string; children?: ReactNode;
}) {
  const router = useRouter();
  return (
    <Drawer abierto onCerrar={() => router.replace(hrefCerrar, { scroll: false })} titulo={titulo} descripcion={subtitulo} pie={pie}>
      <dl className="kv mb">{cifras.map((c) => <div key={c.etiqueta} className="ag-kv"><dt>{c.etiqueta}</dt><dd>{c.valor}</dd></div>)}</dl>
      {children}
    </Drawer>
  );
}
/** Botón que abre un cajón con un formulario ya armado en el servidor. `?abrir=<id>` también lo abre. */
export function BotonCajon({ disparador, titulo, variante = 'secondary', tamano = 'sm', id, children }: {
  disparador: ReactNode; titulo: string; variante?: 'primary' | 'secondary' | 'ghost'; tamano?: 'md' | 'sm'; id: string; children: ReactNode;
}) {
  const { abierto, abrir, cerrar } = useAbrirPorUrl({ id });
  return (
    <>
      <Boton variante={variante} tamano={tamano} aria-haspopup="dialog" onClick={abrir}>{disparador}</Boton>
      <Cajon abierto={abierto} titulo={titulo} alCerrar={cerrar}>{children}</Cajon>
    </>
  );
}

export const DialogoConfirmar = Confirmar;

/** Lo irreversible: el botón abre un diálogo que dice el alcance; el envío es el botón del diálogo. */
export function BotonConfirmar({ etiqueta, titulo, descripcion, etiquetaConfirmar, tono = 'peligro', className, icono, deshabilitado = false, nombreConfirmar, valorConfirmar }: {
  etiqueta: string; titulo: string; descripcion: ReactNode; etiquetaConfirmar: string; tono?: 'peligro' | 'normal'; className?: string; icono?: ReactNode;
  deshabilitado?: boolean; nombreConfirmar?: string; valorConfirmar?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button type="button" className={className ?? clasesBoton(tono === 'peligro' ? 'danger' : 'secondary', 'sm')} disabled={deshabilitado} aria-haspopup="dialog" onClick={() => setAbierto(true)}>{icono}{etiqueta}</button>
      {/* Dentro del formulario que contiene al botón: su confirmar es el submit. */}
        <DialogoConfirmar abierto={abierto} titulo={titulo} descripcion={descripcion} etiquetaConfirmar={etiquetaConfirmar} tono={tono}
          tipoConfirmar="submit" nombreConfirmar={nombreConfirmar} valorConfirmar={valorConfirmar}
          onConfirmar={() => setAbierto(false)} onCancelar={() => setAbierto(false)} />
    </>
  );
}

/** Formulario con su resultado al lado (mismo contrato que `admin/ui/forma`: los campos conservan lo escrito si el servidor rechaza). */
export function FormaConAviso({ accion, boton, children, columnas = 'md:grid-cols-3', confirmar, enLinea = false }: {
  accion: AccionDeForma; boton: string; children: ReactNode; columnas?: string; enLinea?: boolean;
  confirmar?: { titulo: string; descripcion: ReactNode; etiquetaConfirmar: string };
}) {
  const [estado, enviar, pendiente] = useActionState<ResultadoAccion, FormData>(accion, null);
  const rotulo = pendiente ? 'Guardando…' : boton;
  return (
    <form action={enviar}>
      <div className={enLinea ? 'row' : columnas.includes('cols-1') ? undefined : 'ag-cuad'}>
        {children}
        {enLinea ? <Boton type="submit" tamano="sm" disabled={pendiente}>{rotulo}</Boton> : null}
      </div>
      <AvisoResultado estado={estado} />
      {enLinea ? null : (
        <div className="row">
          {confirmar ? <BotonConfirmar etiqueta={rotulo} deshabilitado={pendiente} {...confirmar} /> : <Boton type="submit" variante="primary" disabled={pendiente}>{rotulo}</Boton>}
        </div>
      )}
    </form>
  );
}
