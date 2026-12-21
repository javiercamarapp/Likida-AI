import { Info } from 'lucide-react';
import { Aviso, Boton, BotonEnlace, CampoTexto, EstadoError, StatusChip, TablaBase, Tarjeta, type ColumnaBase, type TonoEstado } from '../../ui-v2/componentes';
import { CajonVistaRapida } from '../../ui-v2/esqueletos/cajon-vista-rapida';
import { BarList } from '@/app/ui-v2/graficas';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { TECHO_IA_MAX_USD, TECHO_IA_MIN_USD, type FilaTechoIa, type TechosIa } from '@/lib/admin/techo_ia';
import { usd } from '@/lib/utils';
import { guardarTechoIa } from './acciones-techo';
import './techo-ia.css';

// ═══════════════════════════════════════════════════════════════════════════
// Consumo de IA › Techo diario por flota (antes /admin/techo-ia, hoy 308 a /admin/consumo). Cada fila dice DE DÓNDE sale el techo que
// de verdad se aplica (declarado, del plan o el piso global) y cuánto lleva hoy; «sin medir» nunca es cero. Editar es el cajón (`?ver=`).
// ═══════════════════════════════════════════════════════════════════════════

const RUTA = '/admin/consumo';

const TONO_ORIGEN: Record<FilaTechoIa['origen'], TonoEstado> = { tenant: 'ok', plan: 'neutral', piso: 'neutral', explicito: 'neutral' };

const rotuloOrigen = (o: FilaTechoIa['origen'], t: TrDe<'admin_dinero'>): string => ({
  tenant: t('neg5.ti_declarado'), plan: t('neg5.ti_del_plan'), piso: t('techo_ia.como_piso'), explicito: t('neg5.ti_explicito'),
})[o];

const mensajeOk = (t: TrDe<'admin_dinero'>): Record<string, string> => ({
  fijado: t('neg5.ti_ok_fijado'),
  quitado: t('neg5.ti_ok_quitado'),
});

// A37-S08-07: códigos cerrados (como `ok`); el texto de `?error=` ya no se pinta tal cual.
const mensajeError = (t: TrDe<'admin_dinero'>): Record<string, string> => ({
  formato: t('neg5.ti_err_formato'),
  rango: t('neg5.ti_err_rango', { min: TECHO_IA_MIN_USD.toFixed(2), max: String(TECHO_IA_MAX_USD) }),
  flota: t('neg5.ti_err_flota'),
  inexistente: t('neg5.ti_err_inexistente'),
  guardar: t('neg5.ti_err_guardar'),
});

export interface ParamsTecho { ok?: string; error?: string; ver?: string; como?: string }

/** Techo diario de IA por flota: avisos del resultado de la acción, uso de hoy, tabla y cajón de edición. `datos === null`: no se pudo leer. */
export function TechosPorFlota({ datos, sp, t }: { datos: TechosIa | null; sp: ParamsTecho; t: TrDe<'admin_dinero'> }) {
  const resultado = (
    <>
      {sp.ok && mensajeOk(t)[sp.ok] && <Aviso tono="ok">{mensajeOk(t)[sp.ok]}</Aviso>}
      {sp.error && mensajeError(t)[sp.error] && <Aviso tono="error">{mensajeError(t)[sp.error]}</Aviso>}
    </>
  );
  if (datos === null) return <Tarjeta titulo={t('neg5.ti_titulo')} entra="tarjeta">{resultado}<EstadoError reintentar>{t('techo_ia.no_se_pudo_leer')}</EstadoError></Tarjeta>;

  const columnas: ColumnaBase<FilaTechoIa>[] = [
    { id: 'flota', titulo: t('techo_ia.flota'), principal: true, celda: (f) => f.nombre },
    { id: 'techo', titulo: t('techo_ia.techo_que_aplica'), alinear: 'der', celda: (f) => <span className="tabular">{usd(f.topeUsd)}</span> },
    { id: 'origen', titulo: t('techo_ia.origen'), celda: (f) => <StatusChip tono={TONO_ORIGEN[f.origen]}>{rotuloOrigen(f.origen, t)}</StatusChip> },
    {
      id: 'hoy', titulo: t('techo_ia.hoy'),
      celda: (f) => f.usadoHoyUsd === null ? (
        <span className="rv-techo-tenue">{t('neg5.ti_sin_medir')}</span>
      ) : (
        <span className="rv-techo-uso">
          <progress className="rv-techo-barra" value={Math.min(f.pctUsado ?? 0, 100)} max={100} data-alto={(f.pctUsado ?? 0) >= 80 || undefined} aria-hidden="true" />
          <span className="tabular">{usd(f.usadoHoyUsd)} · {f.pctUsado ?? 0}%</span>
        </span>
      ),
    },
    {
      id: 'declarar', titulo: t('techo_ia.declarar_techo'), tituloOculto: true, alinear: 'der',
      celda: (f) => (
        <BotonEnlace href={`${RUTA}?ver=${f.tenantId}#techos`} variante="ghost" tamano="sm" aria-label={`${f.declaradoUsd === null ? t('neg5.ti_fijar') : t('neg5.ti_cambiar')} · ${f.nombre}`}>
          {f.declaradoUsd === null ? t('neg5.ti_fijar') : t('neg5.ti_cambiar')}
        </BotonEnlace>
      ),
    },
  ];

  // Solo flotas con gasto de hoy MEDIDO y mayor que cero (sin dato ≠ 0): las más cerca de su techo primero, hasta seis.
  const usoMedido = datos.gastoIlegible ? [] : datos.filas.filter((f) => f.usadoHoyUsd !== null && f.usadoHoyUsd > 0).sort((a, b) => (b.pctUsado ?? 0) - (a.pctUsado ?? 0)).slice(0, 6);
  const elegida = sp.ver ? datos.filas.find((f) => f.tenantId === sp.ver) : undefined;
  const sinMedir = t('neg5.ti_sin_medir');
  const cajon = elegida ? (
    <CajonVistaRapida
      titulo={elegida.nombre}
      subtitulo={t('techo_ia.declarar_techo')}
      hrefCerrar={RUTA}
      cifras={[
        { etiqueta: t('techo_ia.techo_que_aplica'), valor: usd(elegida.topeUsd) },
        { etiqueta: t('techo_ia.origen'), valor: rotuloOrigen(elegida.origen, t) },
        { etiqueta: t('techo_ia.hoy'), valor: elegida.usadoHoyUsd === null ? sinMedir : usd(elegida.usadoHoyUsd) },
        { etiqueta: '%', valor: elegida.pctUsado === null ? '—' : `${elegida.pctUsado}%` },
      ]}
      pie={<Boton type="submit" form="forma-techo" variante="primary" tamano="sm">{elegida.declaradoUsd === null ? t('neg5.ti_fijar') : t('neg5.ti_cambiar')}</Boton>}
    >
      <form id="forma-techo" action={guardarTechoIa} className="rv-techo-forma rv-techo-forma--cajon">
        <input type="hidden" name="tenantId" value={elegida.tenantId} />
        <CampoTexto
          id={`techo-${elegida.tenantId}`} name="techoUsd" inputMode="decimal" autoComplete="off"
          etiqueta={t('neg5.ti_campo_etq', { nombre: elegida.nombre })}
          defaultValue={elegida.declaradoUsd === null ? '' : String(elegida.declaradoUsd)}
          placeholder={t('neg5.ti_sin_declarar')}
          claseControl="tabular"
          ayuda={t('techo_ia.dejalo_vacio_y_guarda')}
        />
      </form>
    </CajonVistaRapida>
  ) : !elegida && sp.como === '1' ? (
    <CajonVistaRapida
      titulo={t('techo_ia.como_enlace')}
      subtitulo={t('techo_ia.techo_que_aplica')}
      hrefCerrar={RUTA}
      cifras={[
        { etiqueta: t('techo_ia.como_piso'), valor: usd(datos.pisoUsd) },
        { etiqueta: t('techo_ia.como_min'), valor: usd(TECHO_IA_MIN_USD) },
        { etiqueta: t('techo_ia.como_max'), valor: usd(TECHO_IA_MAX_USD) },
        { etiqueta: t('techo_ia.k_declarado'), valor: String(datos.filas.filter((f) => f.origen === 'tenant').length) },
      ]}
    >
      <ol className="rv-techo-como">
        <li>{t('techo_ia.como_paso1')}</li>
        <li>{t('techo_ia.como_paso2')}</li>
        <li>{t('techo_ia.como_paso3', { piso: usd(datos.pisoUsd) })}</li>
      </ol>
      <p className="rv-techo-nota">{t('techo_ia.como_freno')}</p>
      <p className="rv-techo-nota">{t('techo_ia.como_rango', { min: usd(TECHO_IA_MIN_USD), max: usd(TECHO_IA_MAX_USD) })}</p>
    </CajonVistaRapida>
  ) : null;

  return (
    <section id="techos" aria-label={t('neg5.ti_titulo')} className="rv-techo-seccion">
      {resultado}
      {datos.gastoIlegible && <Aviso tono="warn">{t('techo_ia.el_gasto_de_hoy')}</Aviso>}
      <Tarjeta titulo={t('neg5.ti_titulo')} entra="tarjeta"
        acciones={<BotonEnlace href={`${RUTA}?como=1#techos`} variante="ghost" tamano="sm" icono={<Info width={14} height={14} strokeWidth={1.75} aria-hidden="true" />}>{t('techo_ia.como_enlace')}</BotonEnlace>}>
        {usoMedido.length > 0 ? (
          <BarList
            etiqueta={t('neg5.ti_grafica_etq')} maximo={100} formato={(v) => `${v}%`}
            items={usoMedido.map((f) => ({ clave: f.tenantId, etiqueta: f.nombre, valor: Math.min(f.pctUsado ?? 0, 100), texto: `${usd(f.usadoHoyUsd ?? 0)} / ${usd(f.topeUsd)}` }))}
          />
        ) : null}
        <TablaBase
          etiqueta={t('techo_ia.techo_de_gasto_de')}
          columnas={columnas}
          filas={datos.filas}
          idFila={(f) => f.tenantId}
          altoMaximo={false}
          tarjetaMovil
          vacio={{ titulo: t('techo_ia.sin_flotas'), texto: t('techo_ia.todavia_no_hay_flotas') }}
        />
        {datos.truncado && <p className="rv-techo-nota">{t('techo_ia.hay_mas_flotas_de')}</p>}
      </Tarjeta>
      {cajon}
    </section>
  );
}
