import { fechaMx, mxn } from '@/lib/formato';
import type { AtipicoGuardado } from '@/lib/likida/peajes/repo';
import { AvisoCompacto, Boton, CampoTexto, StatusChip, TablaBase, Tarjeta, type TonoEstado } from '../piezas';
import { TR_ES, type TrAgentes } from '../i18n-agentes';

type Rotulo = 'nuevo' | 'sin_destinatario' | 'fallo_envio' | 'avisado' | 'revisado' | 'justificado';
const TONO: Record<Rotulo, TonoEstado> = { nuevo: 'warn', sin_destinatario: 'warn', fallo_envio: 'bad', avisado: 'warn', revisado: 'ok', justificado: 'ok' };
/** Un caso sin avisar dice por qué, si se sabe. */
const rotuloDe = (f: AtipicoGuardado): Rotulo =>
  f.estado !== 'nuevo' ? f.estado : f.avisoEstado === 'sin_destinatario' || f.avisoEstado === 'fallo_envio' ? f.avisoEstado : 'nuevo';

/**
 * Los cruces inusuales GUARDADOS del archivo: los mismos de los que habla el aviso, con su estado y cómo cerrarlos. La lista de cobros
 * de abajo se calcula con otras reglas al abrir la pantalla; por eso el aviso y la pantalla podían contar casos distintos.
 */
export function InusualesDelAviso({ filas, desglose, marcar, tr = TR_ES }: {
  filas: AtipicoGuardado[] | null; desglose: string; marcar?: (fd: FormData) => Promise<void>; tr?: TrAgentes;
}) {
  const { t } = tr;
  if (filas === null) return <AvisoCompacto tono="error" resumen={t('pjp.i.error')} />;
  if (filas.length === 0) return null;
  return (
    <Tarjeta titulo={t('pjp.i.titulo')}>
      <p className="muted sm">{t('pjp.i.nota')}</p>
      <TablaBase<AtipicoGuardado> etiqueta={t('pjp.i.titulo')} filas={filas} idFila={(f) => f.id} densa columnas={[
        { id: 'unidad', titulo: t('pjp.col.unidad'), principal: true, celda: (f) => f.unidad },
        { id: 'caso', titulo: t('pjp.i.caso'), celda: (f) => <>{f.quePaso ?? f.desde ?? '—'}{f.queHacer && f.estado !== 'justificado' && <span className="rv-pj-nota">{f.queHacer}</span>}</> },
        { id: 'monto', titulo: t('pjp.col.cobrado'), alinear: 'der', celda: (f) => mxn(f.monto, tr.idioma) },
        {
          id: 'estado', titulo: t('pjp.col.estado'),
          celda: (f) => (
            <div className="rv-pj-celda">
              <StatusChip tono={TONO[rotuloDe(f)]}>{t(`pjp.i.${rotuloDe(f)}`)}</StatusChip>
              {(f.nota || f.revisadoEn) && <p className="rv-pj-nota">{[f.nota, f.revisadoEn ? fechaMx(f.revisadoEn) : null].filter(Boolean).join(' · ')}</p>}
            </div>
          ),
        },
        ...(marcar ? [{
          id: 'accion', titulo: t('pjp.col.accion'),
          celda: (f: AtipicoGuardado) => (f.estado === 'justificado' ? null : (
            <div className="pj-acciones">
              {f.estado !== 'revisado' && (
                <form action={marcar}>
                  <Campos desglose={desglose} id={f.id} estado="revisado" />
                  <Boton type="submit" tamano="sm" variante="secondary">{t('pjp.i.marcar_revisado')}</Boton>
                </form>
              )}
              <details className="pj-motivo">
                <summary className="btn btn-g btn-sm">{t('pjp.i.justificar')}</summary>
                <form action={marcar}>
                  <Campos desglose={desglose} id={f.id} estado="justificado" />
                  <CampoTexto etiquetaOculta etiqueta={`${t('pjp.i.motivo')}: ${f.unidad}`} name="motivo" required minLength={3} maxLength={300} placeholder={t('pjp.i.motivo')} />
                  <Boton type="submit" tamano="sm" variante="primary">{t('pjp.i.justificar')}</Boton>
                </form>
              </details>
            </div>
          )),
        }] : []),
      ]} />
    </Tarjeta>
  );
}

function Campos({ desglose, id, estado }: { desglose: string; id: string; estado: 'revisado' | 'justificado' }) {
  return (
    <>
      <input type="hidden" name="desglose" value={desglose} />
      <input type="hidden" name="hallazgo" value={id} />
      <input type="hidden" name="estado" value={estado} />
    </>
  );
}
