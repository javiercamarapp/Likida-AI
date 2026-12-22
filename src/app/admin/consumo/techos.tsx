import type { TrDe } from '@/lib/i18n/tr_tipos';
import { TECHO_IA_MAX_USD, TECHO_IA_MIN_USD, type FilaTechoIa, type TechosIa } from '@/lib/admin/techo_ia';
import { usd } from '@/lib/formato';
import { Progreso } from '@/app/ui-proto/graficas';
import { Boton, BotonEnlace, Insignia, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Campo } from '../bo/campos';
import { BotonCapa, CajonUrl } from '../bo/capas-bo';
import { conParams, uno, type ParamsPagina, type TBo } from '../bo/piezas-bo';
import { guardarTechoIa } from './acciones-techo';

// ═══════════════════════════════════════════════════════════════════════════
// Consumo de IA › Techo diario por flota (antes /admin/techo-ia, hoy 308 a /admin/consumo). Cada fila dice DE DÓNDE sale el techo que
// de verdad se aplica (declarado, del plan o el piso global) y cuánto lleva hoy; «sin medir» nunca es cero. Editar es el cajón (`?ver=`).
// ═══════════════════════════════════════════════════════════════════════════

const RUTA = '/admin/consumo';

const TONO_ORIGEN: Record<FilaTechoIa['origen'], TonoInsignia> = { tenant: 'ok', plan: 'gris', piso: 'gris', explicito: 'gris' };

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

/** Techo diario de IA por flota: el resultado de la acción, la tabla y el cajón de edición. `datos === null`: no se pudo leer. */
export function TechosPorFlota({ datos, sp, t, tb }: { datos: TechosIa | null; sp: ParamsPagina; t: TrDe<'admin_dinero'>; tb: TBo }) {
  const ok = mensajeOk(t)[uno(sp.ok)];
  const error = mensajeError(t)[uno(sp.error)];
  const resultado = (
    <>
      {ok ? <p className="badge b-ok bo-respuesta mb" role="status">{ok}</p> : null}
      {error ? <p className="badge b-critico bo-respuesta mb" role="alert">{error}</p> : null}
    </>
  );
  if (datos === null) return <section id="techos" className="mt">{resultado}<Tarjeta titulo={t('neg5.ti_titulo')}><Vacio titulo={tb('comun.no_se_pudo_leer')} sub={t('techo_ia.no_se_pudo_leer')} icono="alert" /></Tarjeta></section>;

  const verbo = (f: FilaTechoIa) => (f.declaradoUsd === null ? t('neg5.ti_fijar') : t('neg5.ti_cambiar'));
  const elegida = datos.filas.find((f) => f.tenantId === uno(sp.ver));
  const cerrar = conParams(RUTA, sp, { ver: null, ok: null, error: null });
  return (
    <section id="techos" aria-label={t('neg5.ti_titulo')} className="mt">
      {resultado}
      <Tarjeta
        titulo={t('neg5.ti_titulo')} variante="flush"
        accion={(
          <BotonCapa texto={t('techo_ia.como_enlace')} titulo={t('techo_ia.como_enlace')} variante="g" tam="sm" icono="help">
            <p>{t('techo_ia.como_paso1')}</p>
            <p>{t('techo_ia.como_paso2')}</p>
            <p>{t('techo_ia.como_paso3', { piso: usd(datos.pisoUsd) })}</p>
            <p className="muted sm mt">{t('techo_ia.como_freno')}</p>
            <p className="muted sm">{t('techo_ia.como_rango', { min: usd(TECHO_IA_MIN_USD), max: usd(TECHO_IA_MAX_USD) })}</p>
          </BotonCapa>
        )}
      >
        {datos.gastoIlegible ? <p className="bo-pie muted" role="alert">{t('techo_ia.el_gasto_de_hoy')}</p> : null}
        <Tabla
          etiqueta={t('techo_ia.techo_de_gasto_de')}
          columnas={[
            { titulo: t('techo_ia.flota') }, { titulo: t('techo_ia.techo_que_aplica'), num: true }, { titulo: t('techo_ia.origen') }, { titulo: t('techo_ia.hoy') },
            { titulo: <span className="sr">{t('techo_ia.declarar_techo')}</span> },
          ]}
          vacio={{ titulo: t('techo_ia.sin_flotas'), sub: t('techo_ia.todavia_no_hay_flotas'), icono: 'coins' }}
          filas={datos.filas.map((f) => ({
            clave: f.tenantId,
            celdas: [
              <b key="n">{f.nombre}</b>, usd(f.topeUsd), <Insignia key="o" tono={TONO_ORIGEN[f.origen]}>{rotuloOrigen(f.origen, t)}</Insignia>,
              f.usadoHoyUsd === null ? <span key="h" className="sd">{t('neg5.ti_sin_medir')}</span> : (
                <span key="h" className="bo-dos"><Progreso pct={f.pctUsado ?? 0} etiqueta={f.nombre} /><span className="muted sm">{usd(f.usadoHoyUsd)} · {f.pctUsado ?? 0}%</span></span>
              ),
              <BotonEnlace key="e" href={conParams(RUTA, sp, { ver: f.tenantId, ok: null, error: null })} tam="sm" etiqueta={`${verbo(f)} · ${f.nombre}`}>{verbo(f)}</BotonEnlace>,
            ],
          }))}
        />
        {datos.truncado ? <p className="muted sm bo-pie">{t('techo_ia.hay_mas_flotas_de')}</p> : null}
      </Tarjeta>
      {elegida ? (
        <CajonUrl titulo={elegida.nombre} hrefCerrar={cerrar}>
          <dl className="kv">
            <dt>{t('techo_ia.techo_que_aplica')}</dt><dd>{usd(elegida.topeUsd)}</dd>
            <dt>{t('techo_ia.origen')}</dt><dd>{rotuloOrigen(elegida.origen, t)}</dd>
            <dt>{t('techo_ia.hoy')}</dt><dd>{elegida.usadoHoyUsd === null ? t('neg5.ti_sin_medir') : `${usd(elegida.usadoHoyUsd)} · ${elegida.pctUsado ?? 0}%`}</dd>
          </dl>
          <form action={guardarTechoIa} className="mt">
            <input type="hidden" name="tenantId" value={elegida.tenantId} />
            <Campo
              name="techoUsd" inputMode="decimal" autoComplete="off" etiqueta={t('neg5.ti_campo_etq', { nombre: elegida.nombre })}
              defaultValue={elegida.declaradoUsd === null ? '' : String(elegida.declaradoUsd)} placeholder={t('neg5.ti_sin_declarar')} ayuda={t('techo_ia.dejalo_vacio_y_guarda')}
            />
            <Boton type="submit" variante="p">{verbo(elegida)}</Boton>
          </form>
        </CajonUrl>
      ) : null}
    </section>
  );
}
