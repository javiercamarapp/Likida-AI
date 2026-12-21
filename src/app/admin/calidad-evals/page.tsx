import { uniformes } from '@/app/admin/cifras-uniformes';
import { observadas } from '@/app/admin/sello-observado';
import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import Link from 'next/link';
import { getCalidadCorridas } from '@/lib/admin/calidad';
import { ahoraMs } from '@/lib/saludo';
import { numero } from '@/lib/formato';
import { TablaBase, Tarjeta, type ColumnaBase } from '../../ui-v2/componentes';
import { NotaVacia } from '../nota-vacia';
import { getT } from '@/lib/i18n/servidor';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';
import { rico } from '@/lib/i18n/rico';
import { EsqueletoPanelCifras } from '@/app/ui-v2/esqueletos';
import type { Idioma } from '@/lib/i18n/idioma';
import './calidad-evals.css';
import '../compacto-lote-a.css';
import { leerONull } from '@/lib/observability/leer_o_null';

export const dynamic = 'force-dynamic';

/**
 * Calidad › Resumen: cómo les fue a las corridas de los agentes en los últimos días (agente_corrida, 0102).
 *
 * Fase 4f: una cifra vive en un solo lugar. El examen de cada agente vive en Exámenes y la precisión del OCR en Pruebas reales; aquí
 * solo queda lo que ninguna de las dos dice: el veredicto de las corridas de la semana y qué agentes tropezaron. La lectura cae a null
 * y se DICE: un tablero de calidad que pinta ceros sobre una base caída afirmaría exactamente lo que existe para desmentir.
 */

const DIAS_VENTANA = 7;

type AgenteCorridas = NonNullable<Awaited<ReturnType<typeof getCalidadCorridas>>>['porAgente'][number];

const columnasTropiezos = (tx: TSistema = T_SISTEMA_ES, idioma?: Idioma): ColumnaBase<AgenteCorridas>[] => ([
  { id: 'agente', titulo: tx('calidad_evals.agente_con_tropiezos'), principal: true, celda: (a) => <span className="cifra-mono">{a.agente}</span> },
  { id: 'ok', titulo: 'Ok', alinear: 'der', celda: (a) => <span className="tabular">{numero(a.ok, idioma)}</span> },
  { id: 'parcial', titulo: tx('calidad_evals.parciales'), alinear: 'der', celda: (a) => <span className="tabular" data-tono={a.parcial > 0 ? 'warn' : undefined}>{numero(a.parcial, idioma)}</span> },
  { id: 'fallo', titulo: tx('observabilidad.fallos'), alinear: 'der', celda: (a) => <span className="tabular" data-tono={a.fallo > 0 ? 'bad' : undefined}>{numero(a.fallo, idioma)}</span> },
]);

export default async function CalidadEvalsPage() {
  const { t: tx, idioma } = await getT('admin_sistema');
  const { t } = await getT('admin_agentes');
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  await requireSuperadmin();
  const desdeIso = new Date(ahoraMs() - DIAS_VENTANA * 24 * 3600 * 1000).toISOString();
  const corridas = await leerONull('admin.calidad_evals.sin_corridas', () => getCalidadCorridas(desdeIso));

  const tropiezos = corridas === null ? [] : corridas.porAgente
    .filter((a) => a.fallo > 0 || a.parcial > 0)
    .sort((a, b) => (b.fallo * 2 + b.parcial) - (a.fallo * 2 + a.parcial));

  return (
    <EsqueletoPanelCifras
      titulo={tx('f4f.resumen')}
      apoyo={corridas === null
        ? t('calidad_evals.titular_corto')
        : tx('f4f.resumen_frase', { dias: DIAS_VENTANA, n: numero(corridas.total, idioma), fallo: numero(corridas.fallo, idioma) })}
      etiquetaCifras={t('calidad_evals.calidad_evals')}
      cifras={observadas(uniformes([
        corridas === null || corridas.total === 0
          ? { etiqueta: t('calidad_evals.kpi_pct_ok'), valor: null, estado: 'vacio' as const, mensaje: corridas === null ? t('calidad_evals.no_leido') : t('calidad_evals.sin_corridas_ventana') }
          : { etiqueta: t('calidad_evals.kpi_pct_ok'), valor: (corridas.ok / corridas.total) * 100, formato: 'porcentaje' as const },
        corridas === null
          ? { etiqueta: tx('f4f.parciales_semana'), valor: null, estado: 'vacio' as const, mensaje: t('calidad_evals.no_leido') }
          : { etiqueta: tx('f4f.parciales_semana'), valor: corridas.parcial, formato: 'entero' as const, tono: corridas.parcial > 0 ? 'warn' as const : undefined },
        corridas === null
          ? { etiqueta: tx('f4f.agentes_con_tropiezos'), valor: null, estado: 'vacio' as const, mensaje: t('calidad_evals.no_leido') }
          : { etiqueta: tx('f4f.agentes_con_tropiezos'), valor: tropiezos.length, formato: 'entero' as const, tono: tropiezos.length > 0 ? 'warn' as const : undefined },
      ]), t('calidad_evals.observado'))}
    >
      <Tarjeta titulo={t('calidad_evals.corridas_de_agentes_ultimos', { DIAS_VENTANA })} contenida>
        {corridas === null ? (
          <NotaVacia>{t('calidad_evals.no_se_pudieron_leer')}</NotaVacia>
        ) : corridas.total === 0 ? (
          <NotaVacia>{rico(tx('calidad_evals.cero_corridas_en_la_ventana_eso'), { e0: (c) => <Link href="/admin/crons" className="rv-ce-enlace">{c}</Link> })}</NotaVacia>
        ) : tropiezos.length > 0 ? (
          <TablaBase
            etiqueta={t('calidad_evals.agentes_con_tropiezos_en')}
            columnas={columnasTropiezos(tx, idioma)}
            filas={tropiezos}
            idFila={(a) => a.agente}
            altoMaximo={false}
            densa tarjetaMovil />
        ) : (
          <NotaVacia>{tx('f4f.sin_tropiezos')}</NotaVacia>
        )}
      </Tarjeta>
    </EsqueletoPanelCifras>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_sistema');
  return { title: t('f4f.resumen') };
}
