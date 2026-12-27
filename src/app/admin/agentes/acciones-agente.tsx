'use client';

import { useActionState, useId, useState } from 'react';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { Cajon, Modal } from '@/app/ui-proto/capas';
import { Boton } from '@/app/ui-proto/piezas';
import { useT } from '@/lib/i18n/proveedor';
import { admin_agentes as admin_agentesEs } from '@/lib/i18n/es/admin_agentes';
import { Campo, CampoArea, CampoOpciones, RespuestaBo, type ResultadoBo } from '../bo/campos';

// ═══════════════════════════════════════════════════════════════════════════
// LAS ACCIONES DE UNA FILA: el interruptor y la configuración.
//
// El interruptor es un BOTÓN con diálogo y MOTIVO obligatorio, no un Switch: apagar o encender un agente suelta o corta una operación sobre
// clientes reales y debe dejar nota. Apagar y encender son simétricos (motivo + bitácora), igual que en el Copiloto. Cada fila tiene sus propios
// `useActionState`: en un incidente se tocan dos palancas seguidas y un estado compartido esconde cuál respondió. NO decide permisos: los server
// actions re-gatean superadmin adentro.
// ═══════════════════════════════════════════════════════════════════════════

export type AccionFila = (previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>;

export interface ConfigActual {
  estado: string;
  runnerHabilitado: boolean;
  presupuestoDiaUsd: number | null;
  modeloRol: string | null;
}

/** Una capa con su `useActionState` propio: se cierra sola cuando llega un resultado ok NUEVO (derivado, sin setState en un efecto).
 *  `montada`: la ventana y su formulario se arman la primera vez que se abre; con más de 60 agentes, pintarlas cerradas era la mayor parte del HTML. */
function useDialogo(accion: AccionFila) {
  const [abiertoEn, setAbiertoEn] = useState<{ base: ResultadoAccion } | null>(null);
  const [montada, setMontada] = useState(false);
  const [estado, enviar, pendiente] = useActionState<ResultadoAccion, FormData>(accion, null);
  const ok = estado !== null && typeof estado === 'object' && 'ok' in estado && Boolean(estado.ok);
  const abierto = abiertoEn !== null && !(ok && estado !== abiertoEn.base);
  const setAbierto = (v: boolean) => { if (v) setMontada(true); setAbiertoEn(v ? { base: estado } : null); };
  return { estado, enviar, pendiente, abierto, montada, setAbierto };
}

/** Apagar o encender UNA palanca (`agente:<id>` o `global`), siempre con motivo. */
export function BotonPalanca({ palanca, nombre, apagado, accion }: { palanca: string; nombre: string; apagado: boolean; accion: AccionFila }) {
  const { t } = useT('admin_agentes', admin_agentesEs);
  const forma = useId();
  const pal = useDialogo(accion);
  const verbo = apagado ? t('agentes_acciones_agente.encender') : t('agentes_acciones_agente.apagar');
  return (
    <>
      <Boton variante={apagado ? 'p' : 's'} tam="sm" aria-haspopup="dialog" onClick={() => pal.setAbierto(true)}>{verbo}<span className="sr"> {nombre}</span></Boton>
      {pal.montada ? <Modal
        abierto={pal.abierto} titulo={`${verbo} ${nombre}`} alCerrar={() => pal.setAbierto(false)}
        pie={(
          <>
            <Boton onClick={() => pal.setAbierto(false)}>{t('agentes_acciones_agente.cancelar')}</Boton>
            <Boton type="submit" form={forma} variante={apagado ? 'p' : 'd'} disabled={pal.pendiente}>{verbo}</Boton>
          </>
        )}
      >
        <form id={forma} action={pal.enviar}>
          <p className="mb">{apagado ? t('agentes_acciones_agente.su_proxima_corrida_deja') : t('agentes_acciones_agente.corta_su_proxima_corrida')}</p>
          <input type="hidden" name="id" value={palanca} />
          <input type="hidden" name="operacion" value={apagado ? 'encender' : 'apagar'} />
          <CampoArea etiqueta={t('agentes_acciones_agente.motivo')} name="motivo" required rows={2} placeholder={apagado ? t('agentes_acciones_agente.por_que_se_enciende') : t('agentes_acciones_agente.por_que_se_apaga')} />
          <RespuestaBo estado={pal.estado as ResultadoBo} />
        </form>
      </Modal> : null}
    </>
  );
}

/** Configurar un agente (estado, runner, presupuesto y modelo): solo se guarda lo que cambie, con motivo. */
export function BotonConfigurar({ id, nombre, accion, estados, actual }: {
  id: string; nombre: string; accion: AccionFila; estados: ReadonlyArray<{ valor: string; rotulo: string }>; actual: ConfigActual;
}) {
  const { t } = useT('admin_agentes', admin_agentesEs);
  const forma = useId();
  const cfg = useDialogo(accion);
  const sinCambio = t('agentes_acciones_agente.sin_cambio');
  return (
    <>
      <Boton variante="g" tam="sm" icono="settings" aria-haspopup="dialog" onClick={() => cfg.setAbierto(true)}>{t('agentes_acciones_agente.configurar_corto')}<span className="sr"> {nombre}</span></Boton>
      {cfg.montada ? <Cajon
        abierto={cfg.abierto} titulo={t('agentes_acciones_agente.configurar', { nombre })} alCerrar={() => cfg.setAbierto(false)}
        pie={(
          <>
            <Boton onClick={() => cfg.setAbierto(false)}>{t('agentes_acciones_agente.cancelar')}</Boton>
            <Boton type="submit" form={forma} variante="p" disabled={cfg.pendiente}>{t('agentes_acciones_agente.guardar_cambios')}</Boton>
          </>
        )}
      >
        <form id={forma} action={cfg.enviar}>
          <p className="muted mb">{t('agentes_acciones_agente.solo_se_guarda_lo')}</p>
          <input type="hidden" name="id" value={id} />
          <CampoOpciones etiqueta={t('agentes_acciones_agente.estado')} name="estado" defaultValue="" ayuda={t('agentes_acciones_agente.hoy', { estado: actual.estado })}>
            <option value="">{sinCambio}</option>
            {estados.map((e) => <option key={e.valor} value={e.valor}>{e.rotulo}</option>)}
          </CampoOpciones>
          <CampoOpciones etiqueta={t('agentes_acciones_agente.runner')} name="runnerHabilitado" defaultValue="" ayuda={t('agentes_acciones_agente.hoy_sin_presupuesto_el', { runnerHabilitado: actual.runnerHabilitado ? t('agentes_acciones_agente.habilitado') : t('agentes_acciones_agente.no_habilitado') })}>
            <option value="">{sinCambio}</option>
            <option value="si">{t('agentes_acciones_agente.habilitar')}</option>
            <option value="no">{t('agentes_acciones_agente.deshabilitar')}</option>
          </CampoOpciones>
          <Campo
            etiqueta={t('agentes_acciones_agente.presupuesto_por_dia_usd')} name="presupuestoDiaUsd" inputMode="decimal" autoComplete="off" placeholder={sinCambio}
            ayuda={t('agentes_acciones_agente.hoy_escribe_sin_tope', { presupuestoDiaUsd: actual.presupuestoDiaUsd === null ? t('agentes_contenido.sin_tope_declarado') : `${actual.presupuestoDiaUsd} USD` })}
          />
          <Campo
            etiqueta={t('agentes_acciones_agente.rol_de_modelo')} name="modeloRol" autoComplete="off" placeholder={sinCambio}
            ayuda={t('agentes_acciones_agente.hoy_escribe_sin_declarar', { modeloRol: actual.modeloRol ?? t('agentes_contenido.modelo_sin_declarar') })}
          />
          <CampoArea etiqueta={t('agentes_acciones_agente.motivo')} name="motivo" required rows={2} placeholder={t('agentes_acciones_agente.por_que_se_hace')} />
          <RespuestaBo estado={cfg.estado as ResultadoBo} />
        </form>
      </Cajon> : null}
    </>
  );
}
