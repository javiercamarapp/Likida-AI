import { fechaMx, fechaHoraMx } from '@/lib/formato';
import { AREAS_DE_LLAVE, llaveVencida, type LlaveListada } from '@/lib/auth/llave-api-escritura';
import { Insignia, Tabla, Tarjeta } from '@/app/ui-proto/piezas';
import { FormaRevocar, type AccionForma } from './forma';
import './llaves-api.css';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';

/**
 * La lista de llaves, PURA PROPS — separada de la página (que es la puerta y
 * las server actions) con el mismo corte que Facturación e Integraciones: lo
 * presentacional se puede mirar con fixtures sin sesión, y la verificación de
 * render del repo depende de eso.
 */

const ROTULO_AREA: Record<string, string> = Object.fromEntries(
  AREAS_DE_LLAVE.map((a) => [a.valor, a.rotulo]),
);

// SEG-8: una llave VENCIDA ya no sirve —`resolverLlave` la rechaza con el mismo 401 que una revocada—, así que se lee igual de
// muerta en la lista. Tachada pero VISIBLE: ocultar una llave revocada borraría de la pantalla la evidencia de qué se revocó y cuándo.
const muerta = (l: LlaveListada): boolean => l.revocadaEn !== null || llaveVencida(l.expiraEn);

export function ListaLlaves({ llaves, revocarLlave, t = T_RESTO_ES }: {
  llaves: LlaveListada[];
  revocarLlave: AccionForma; t?: TResto;
}) {
  return (
    <Tarjeta variante="flush" clase="mt" titulo={t('llaves.llaves_de_api')}>
      <Tabla
        etiqueta={t('llaves.llaves_de_api')}
        columnas={[
          { titulo: t('llaves.nombre') }, { titulo: t('llaves.pista') }, { titulo: t('llaves.area') }, { titulo: t('llaves.creada') },
          { titulo: t('llaves.vence') }, { titulo: t('llaves.ultimo_uso') }, { titulo: t('llaves.estado') },
        ]}
        filas={llaves.map((l) => {
          const clase = muerta(l) ? 'lla-muerta' : undefined;
          return {
            clave: l.id,
            celdas: [
              <b key="n" className={clase}>{l.nombre}</b>,
              <code key="p" className={clase}>{l.prefijo}…</code>,
              <span key="a" className={clase}>{ROTULO_AREA[l.area] ?? l.area}</span>,
              fechaMx(l.creadaEn),
              // «no caduca» es la verdad de `expira_en` null, y una verdad incómoda a propósito: una llave eterna se ve como lo que es.
              l.expiraEn === null ? t('llaves.no_caduca') : fechaMx(l.expiraEn),
              // La verdad, no un guion: «nunca» es la respuesta a «¿la puedo revocar sin romperle nada a nadie?».
              l.ultimoUsoEn === null ? t('e26.mcp_nunca') : fechaHoraMx(l.ultimoUsoEn),
              <EstadoLlave key="e" l={l} revocarLlave={revocarLlave} t={t} />,
            ],
          };
        })}
        vacio={{ titulo: t('llaves.aun_no_hay_llaves_emitidas'), sub: t('llaves.nada_fuera_de_este_panel_puede').replace(/<\/?strong>/g, ''), icono: 'key' }}
      />
    </Tarjeta>
  );
}

function EstadoLlave({ l, revocarLlave, t }: { l: LlaveListada; revocarLlave: AccionForma; t: TResto }) {
  if (l.revocadaEn !== null) return <Insignia>{t('llaves.revocada_el', { fecha: fechaMx(l.revocadaEn) })}</Insignia>;
  // Vencida pero NO revocada: se deja el botón, porque revocarla sella la fila y deja constancia de que ya nadie la va a resucitar.
  return (
    <div className="row">
      {l.expiraEn !== null && llaveVencida(l.expiraEn) ? <Insignia tono="critico">{t('llaves.vencida_el', { fecha: fechaMx(l.expiraEn) })}</Insignia> : <Insignia tono="ok">{t('llaves.vigente')}</Insignia>}
      <FormaRevocar accion={revocarLlave} id={l.id} nombre={l.nombre} />
    </div>
  );
}
