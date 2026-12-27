'use client';

import { useState, useSyncExternalStore, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { fechaHoraMx, numero } from '@/lib/formato';
import { Cajon } from '@/app/ui-proto/capas';
import { Boton, ChipBoton, Insignia, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { CampoArea } from '@/app/admin/bo/campos';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { ui_comun as ui_comunEs } from '@/lib/i18n/es/ui_comun';
import { estadoProspectoTr, nombreEtapaTr } from '@/lib/i18n/rotulos_tr';

// ═══════════════════════════════════════════════════════════════════════════
// EL TABLERO DEL VENDEDOR: la lista (empresa, etapa, ciudad) con chips por etapa y, al lado, el prospecto elegido con su siguiente paso, su
// contacto y su nota. Sin ancho para dos columnas, el mismo detalle se abre en un cajón. El superadmin trabaja el censo completo en el Mapa de prospectos; aquí entra solo por soporte (y ve de quién es cada uno).
//
// TODO LO QUE DECIDE VIVE EN EL SERVIDOR. Este componente recibe columnas ya filtradas y recortadas, el mapa de transiciones y los rótulos
// COMO PROPS: importar `vendedores.ts` aquí arrastraría `supabaseAdmin` al bundle del navegador. Aunque los botones solo ofrecen
// transiciones válidas, el servidor las vuelve a validar: un botón escondido no es una regla.
// ═══════════════════════════════════════════════════════════════════════════

export interface TarjetaProspecto {
  id: string;
  empresa: string;
  vacante: string | null;
  ciudad: string | null;
  notas: string | null;
  estado: string;
  vendedorId: string | null;
  /** Resuelto por el servidor; `null` = sin asignar. */
  vendedorNombre: string | null;
  contacto?: string | null;
  telefono?: string | null;
  correo?: string | null;
  /** Alguien reservó con el correo de este prospecto y falta confirmarlo con la persona. */
  citaPorConfirmar?: { inicio: string | null } | null;
}

export interface ColumnaTablero {
  estado: string;
  rotulo: string;
  /** La cifra REAL de la etapa, aunque abajo solo se pinten `tarjetas.length`: el recorte se dice, nunca se esconde. */
  total: number;
  tarjetas: TarjetaProspecto[];
  /** FE-10: a dónde lleva «ver los que faltan» cuando la etapa está recortada. */
  mas?: { href: string; etiqueta: string } | null;
  /** El enlace de vuelta cuando la etapa está EXPANDIDA (misma razón). */
  menos?: { href: string; etiqueta: string } | null;
}

export type ResultadoAccion = { ok: true; mensaje?: string } | { ok: false; error: string };

/** El mismo corte que `vendedor.css`: desde aquí caben la lista y el detalle lado a lado. */
const DOS_COLUMNAS = '(min-width: 1100px)';
const escucharAncho = (avisar: () => void) => {
  const m = window.matchMedia(DOS_COLUMNAS);
  m.addEventListener('change', avisar);
  return () => m.removeEventListener('change', avisar);
};
const useDosColumnas = () => useSyncExternalStore(escucharAncho, () => window.matchMedia(DOS_COLUMNAS).matches, () => false);

const esPerdido = (a: string) => a === 'lost' || a === 'perdido';
const esGanado = (a: string) => a === 'won' || a === 'cerrado';

function Detalle({ p, orden, transiciones, rotulos, mover, guardarNota, conVendedor, etapa, camino, conTitulo = false, alMover }: {
  p: TarjetaProspecto;
  orden: string[];
  transiciones: Record<string, readonly string[]>;
  rotulos: Record<string, string>;
  mover: (id: string, a: string) => Promise<ResultadoAccion>;
  guardarNota: (id: string, nota: string) => Promise<ResultadoAccion>;
  conVendedor: boolean;
  etapa: string;
  camino: readonly string[];
  /** En el cajón el nombre ya es su título. */
  conTitulo?: boolean;
  alMover: () => void;
}) {
  const { t: tr } = useT('admin_sistema', admin_sistemaEs);
  const { t, idioma } = useT('ui_comun', ui_comunEs);
  const [pendiente, empezar] = useTransition();
  const [respuesta, setRespuesta] = useState<ResultadoAccion | null>(null);
  const [nota, setNota] = useState(p.notas ?? '');

  const correr = (accion: () => Promise<ResultadoAccion>, hecho: string, movio = false) => {
    setRespuesta(null);
    empezar(async () => {
      const r = await accion();
      setRespuesta(r.ok ? { ok: true, mensaje: r.mensaje ?? hecho } : r);
      if (r.ok && movio) alMover();
    });
  };

  const destinos = transiciones[p.estado] ?? [];
  const idx = orden.indexOf(p.estado);
  const paso = camino.indexOf(p.estado);
  const nombre = (a: string): string => (esPerdido(a) ? nombreEtapaTr('perdido', tr) : esGanado(a) ? nombreEtapaTr('won', tr) : estadoProspectoTr(a, tr, rotulos[a]));
  // La acción primaria: ganar si se puede; si no, el siguiente paso hacia adelante.
  const primaria = destinos.find(esGanado) ?? destinos.find((a) => !esPerdido(a) && orden.indexOf(a) > idx) ?? null;
  const secundarias = destinos.filter((a) => a !== primaria);
  const sinDato = <span className="sd">{t('vend.sin_dato')}</span>;

  return (
    <>
      <header className="vnd-cab">
        {conTitulo ? <h2>{p.empresa}</h2> : null}
        <Insignia tono={esGanado(p.estado) ? 'ok' : 'gris'}>{etapa}</Insignia>
      </header>
      {paso >= 0 ? <div className="vnd-camino" aria-hidden="true">{camino.map((c, i) => <i key={c} className={i <= paso ? 'on' : undefined} />)}</div> : null}

      {p.citaPorConfirmar ? (
        <p className="vnd-cita"><b>{t('vend.cita_por_confirmar')}</b> {p.citaPorConfirmar.inicio ? `${fechaHoraMx(p.citaPorConfirmar.inicio, idioma)}. ` : ''}{t('vend.cita_por_confirmar_nota')}</p>
      ) : null}

      {destinos.length > 0 ? (
        <div className="vnd-paso">
          <h3 className="vnd-h">{primaria ? t('vend.siguiente') : t('vend.mover_a')}</h3>
          <div className="row">
            {primaria ? <Boton variante="p" disabled={pendiente} onClick={() => correr(() => mover(p.id, primaria), t('vend.movido'), true)}>{nombre(primaria)}</Boton> : null}
            {secundarias.map((a) => (
              <Boton key={a} disabled={pendiente} onClick={() => correr(() => mover(p.id, a), t('vend.movido'), true)}>{nombre(a)}</Boton>
            ))}
          </div>
        </div>
      ) : null}

      <dl className="vnd-datos">
        {conVendedor ? <div><dt>{t('vend.vendedor')}</dt><dd>{p.vendedorNombre ?? t('vend.sin_asignar')}</dd></div> : null}
        <div><dt>{t('vend.contacto')}</dt><dd>{p.contacto ?? sinDato}</dd></div>
        <div><dt>{t('vend.telefono')}</dt><dd>{p.telefono ? <a href={`tel:${p.telefono.replace(/[^\d+]/g, '')}`}>{p.telefono}</a> : sinDato}</dd></div>
        <div><dt>{t('vend.correo')}</dt><dd>{p.correo ? <a href={`mailto:${p.correo}`}>{p.correo}</a> : sinDato}</dd></div>
        <div><dt>{t('vend.ciudad')}</dt><dd>{p.ciudad ?? sinDato}</dd></div>
        <div><dt>{t('vend.vacante')}</dt><dd>{p.vacante ?? sinDato}</dd></div>
      </dl>

      <CampoArea etiqueta={t('vend.nota')} rows={3} maxLength={2000} value={nota} placeholder={t('vend.nota_ayuda')} onChange={(e) => setNota(e.target.value)} />
      <Boton tam="sm" disabled={pendiente} onClick={() => correr(() => guardarNota(p.id, nota), t('vend.nota_guardada'))}>{t('vend.guardar_nota')}</Boton>

      {respuesta ? (
        <p className={`badge ${respuesta.ok ? 'b-ok' : 'b-critico'} vnd-respuesta`} role={respuesta.ok ? 'status' : 'alert'}>{respuesta.ok ? respuesta.mensaje : respuesta.error}</p>
      ) : null}
    </>
  );
}

export function TableroProspectos({ columnas, orden, transiciones, rotulos, mover, guardarNota, conVendedor = false, camino = [], pie }: {
  columnas: ColumnaTablero[];
  /** El embudo en orden, para saber qué paso va hacia adelante. */
  orden: string[];
  transiciones: Record<string, readonly string[]>;
  rotulos: Record<string, string>;
  mover: (id: string, a: string) => Promise<ResultadoAccion>;
  guardarNota: (id: string, nota: string) => Promise<ResultadoAccion>;
  /** Solo en soporte (superadmin): en su propio tablero todas las tarjetas son del vendedor y la columna sobra. */
  conVendedor?: boolean;
  /** Las etapas que llevan al cierre, para pintar en cuál va. */
  camino?: readonly string[];
  /** Lo que va debajo de la lista (avance de la cartera y comisión). */
  pie?: ReactNode;
}) {
  const { t: tr } = useT('admin_sistema', admin_sistemaEs);
  const { t, idioma } = useT('ui_comun', ui_comunEs);
  const dosColumnas = useDosColumnas();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [elegido, setElegido] = useState<string | null>(null);
  const [etapa, setEtapa] = useState<string | null>(null);

  const conAlgo = columnas.filter((c) => c.total > 0);
  if (conAlgo.length === 0) {
    return <div className="vnd-lista"><Tarjeta><Vacio icono="users" titulo={t('vend.sin_asignados')} sub={t('vend.sin_asignados_detalle')} /></Tarjeta>{pie}</div>;
  }
  const nombreEtapa = (estado: string, rotulo?: string) => estadoProspectoTr(estado, tr, rotulo ?? rotulos[estado]);
  // Una etapa que se vació al mover su último prospecto deja de filtrar: nunca una tabla vacía sin salida.
  const elegida = conAlgo.some((c) => c.estado === etapa) ? etapa : null;
  const visibles = elegida ? conAlgo.filter((c) => c.estado === elegida) : conAlgo;
  const filas = visibles.flatMap((c) => c.tarjetas);
  const todas = conAlgo.flatMap((c) => c.tarjetas);
  const enCajon = dosColumnas ? null : todas.find((f) => f.id === abierto) ?? null;
  // El que se acaba de mover sigue elegido aunque salga del filtro: su respuesta no desaparece.
  const enPanel = todas.find((f) => f.id === elegido) ?? filas[0] ?? null;
  const filtrar = (e: string | null) => { setEtapa(e); setElegido(null); };
  const detalle = (p: TarjetaProspecto, conTitulo: boolean, alMover: () => void) => (
    <Detalle key={p.id} p={p} orden={orden} transiciones={transiciones} rotulos={rotulos} mover={mover} guardarNota={guardarNota}
      conVendedor={conVendedor} etapa={nombreEtapa(p.estado)} camino={camino} conTitulo={conTitulo} alMover={alMover} />
  );
  const recortes = visibles.filter((c) => c.mas || c.menos || c.total > c.tarjetas.length);
  const total = conAlgo.reduce((n, c) => n + c.total, 0);

  return (
    <div className="vnd-dos">
      <div className="vnd-lista">
      <div className="toolbar" role="group" aria-label={t('vend.filtrar_etapa')}>
        <div className="row chips">
          <ChipBoton aria-pressed={elegida === null} className={elegida === null ? 'on' : undefined} onClick={() => filtrar(null)}>{t('vend.todas')}<b>{numero(total, idioma)}</b></ChipBoton>
          {conAlgo.map((c) => (
            <ChipBoton key={c.estado} aria-pressed={elegida === c.estado} className={elegida === c.estado ? 'on' : undefined} onClick={() => filtrar(c.estado)}>
              {nombreEtapa(c.estado, c.rotulo)}<b>{numero(c.total, idioma)}</b>
            </ChipBoton>
          ))}
        </div>
      </div>

      <Tarjeta variante="flush" clase="vnd-tabla" etiqueta={t('vend.tabla')}>
        <Tabla
          etiqueta={t('vend.tabla')}
          columnas={[
            { titulo: t('vend.empresa'), movil: 'a' }, { titulo: t('vend.etapa'), movil: 'b' }, { titulo: t('vend.ciudad'), movil: 'no' },
            ...(conVendedor ? [{ titulo: t('vend.vendedor'), movil: 'c' as const }] : []),
          ]}
          filas={filas.map((f) => ({
            clave: f.id,
            celdas: [
              <button key="e" type="button" className="vnd-abrir"
                {...(dosColumnas ? { 'aria-pressed': f.id === enPanel?.id } : { 'aria-haspopup': 'dialog' as const })}
                onClick={() => (dosColumnas ? setElegido(f.id) : setAbierto(f.id))}>
                <b>{f.empresa}</b>
                {f.vacante ? <span className="muted sm">{t('vend.vacante')}: {f.vacante}</span> : null}
              </button>,
              <Insignia key="i" tono={esGanado(f.estado) ? 'ok' : 'gris'}>{nombreEtapa(f.estado)}</Insignia>,
              f.ciudad ?? <span key="c" className="sd">{t('vend.sin_dato')}</span>,
              ...(conVendedor ? [f.vendedorNombre ?? t('vend.sin_asignar')] : []),
            ],
          }))}
        />
      </Tarjeta>

      {recortes.length > 0 ? (
        <ul className="vnd-recortes muted sm">
          {recortes.map((c) => (
            <li key={c.estado}>
              <b>{nombreEtapa(c.estado, c.rotulo)}</b>{' '}
              {c.total > c.tarjetas.length ? `${numero(c.tarjetas.length, idioma)} / ${numero(c.total, idioma)}` : null}
              {c.mas ? <> <Link href={c.mas.href}>{c.mas.etiqueta}</Link></> : null}
              {c.menos ? <> <Link href={c.menos.href}>{c.menos.etiqueta}</Link></> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {pie}
      </div>

      {enPanel ? (
        <section className="card vnd-elegido" aria-label={t('vend.elegido')}>{detalle(enPanel, true, () => setElegido(enPanel.id))}</section>
      ) : null}

      <Cajon abierto={enCajon !== null} titulo={enCajon?.empresa ?? ''} alCerrar={() => setAbierto(null)}>
        {enCajon ? detalle(enCajon, false, () => setAbierto(null)) : null}
      </Cajon>
    </div>
  );
}
