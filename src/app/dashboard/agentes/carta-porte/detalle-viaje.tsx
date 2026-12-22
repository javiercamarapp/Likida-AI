import { trEs, type Tr } from '@/lib/i18n/dinero_tr';
import { rico } from '@/lib/i18n/rico';
import { TriangleAlert, CircleCheck, CircleHelp } from 'lucide-react';
import type { ViajeCcp } from '@/lib/likida/carta_porte_datos';
import type { EstadoCampoCcp } from '@/lib/likida/carta_porte';
import { numero } from '@/lib/formato';
import { FormaDeclaracion, FormaMercancia, FormaDatosCliente, BotonBorrarMercancia } from '../../carta-porte/forma';
import type { AccionesCcp } from './acciones-viajes';
import { Disclosure, Icono, StatusChip } from '../piezas';
import '../../carta-porte/carta-porte.css';

export const pillDe = (tr: Tr): Record<string, { rotulo: string; tono: 'warn' | 'ok' | 'bad' }> => ({
  si: { rotulo: tr('cartaPorte.vista.necesitaComplemento'), tono: 'warn' },
  no: { rotulo: tr('cartaPorte.vista.sinComplemento'), tono: 'ok' },
  falta_declarar: { rotulo: tr('cartaPorte.vista.faltaDeclarar'), tono: 'bad' },
});
/** El detalle de UN viaje (la decisión, qué falta y de quién, y las formas de declarar), dentro de la vista rápida: ya no se despliega en línea bajo la tabla. */
export function DetalleViaje({ v, acciones, tr = trEs }: { v: ViajeCcp; acciones: AccionesCcp; tr?: Tr }) {
  const pill = pillDe(tr)[v.decision.necesita];
  const c = v.checklist;
  const listos = 18 - c.faltanTransportista;
  const b = v.borrador;

  return (
    <>
      <div className="rv-ccp__viaje">
        <p className="rv-ccp__nota"><StatusChip tono={pill.tono}>{pill.rotulo}</StatusChip></p>
        <p className="rv-ccp__nota">
          {v.decision.motivo}{' '}
          <span className="rv-ccp__tenue">({v.decision.fundamento})</span>
        </p>
        {v.decision.pendientes.length > 0 && (
          <ul className="rv-ccp__pendientes">
            {v.decision.pendientes.map((p) => (
              <li key={p}><Icono icono={TriangleAlert} />{p}</li>
            ))}
          </ul>
        )}

        <div className="rv-ccp__datos">
          <span>{tr('cartaPorte.vista.unidadDosPuntos')} {v.unidadEconomico ?? <em className="rv-ccp__falta">{tr('cartaPorte.vista.sinAsignar')}</em>}</span>
          <span>{tr('cartaPorte.vista.operadorDosPuntos')} {v.operadorNombre ?? <em className="rv-ccp__falta">{tr('cartaPorte.vista.sinDatos')}</em>}</span>
          <span>{tr('cartaPorte.vista.clienteDosPuntos')} {v.clienteNombre ?? <em className="rv-ccp__falta">{tr('cartaPorte.vista.sinAsignar')}</em>}</span>
          <span>
            {tr('cartaPorte.vista.datosDelTransportista')} <strong>{tr('cartaPorte.vista.listosDe18', { n: numero(listos) })}</strong>
            {c.transportistaListo && <StatusChip tono="ok">{tr('cartaPorte.vista.completos')}</StatusChip>}
          </span>
          <span>
            {rico(tr('cartaPorte.vista.delClienteStrongDe', { v: numero(19 - c.faltanCliente) }), { strong: (c) => <strong>{c}</strong>, span: (c) => <span className="rv-ccp__tenue">{c}</span> })}
          </span>
        </div>

        <Disclosure variante="linea" titulo={tr('cartaPorte.vista.los37DatosUno')}>
          <div className="rv-ccp__dos">
            <ListaCampos tr={tr} titulo={tr('cartaPorte.vista.delTransportista18Responde')} campos={c.campos.filter((x) => x.responsable === 'transportista')} />
            <ListaCampos tr={tr} titulo={tr('cartaPorte.vista.delCliente19Pideselos')} campos={c.campos.filter((x) => x.responsable === 'cliente')} />
          </div>
        </Disclosure>

        {acciones.declarar && (
          <Disclosure variante="linea" titulo={tr('cartaPorte.vista.declararLaRutaDe')}>
            <FormaDeclaracion accion={acciones.declarar} viajeId={v.viajeId} inicial={v.declarado} />
          </Disclosure>
        )}

        <Disclosure variante="linea" titulo={tr('cartaPorte.vista.mercanciaDelViaje', { v: numero(v.mercancias.length), v2: v.mercancias.length === 1 ? tr('cartaPorte.vista.renglon') : tr('cartaPorte.vista.renglones') })}>
          <div className="rv-ccp__viaje">
            {v.mercancias.length > 0 && (
              <ul className="rv-ccp__merc">
                {v.mercancias.map((m) => (
                  <li key={m.id}>
                    <span>{m.descripcion}</span>
                    <span className="rv-ccp__mono">
                      {m.bienesTransp ?? <em className="rv-ccp__falta">{tr('cartaPorte.vista.sinClaveSat')}</em>}
                      {' · '}{numero(m.cantidad)} {m.claveUnidad ?? <em className="rv-ccp__falta">{tr('cartaPorte.vista.sinUnidad')}</em>}
                      {' · '}{m.pesoKg !== null ? `${numero(m.pesoKg)} kg` : <em className="rv-ccp__falta">{tr('cartaPorte.vista.sinPeso')}</em>}
                    </span>
                    {m.materialPeligroso === true && <StatusChip tono="warn">{tr('cartaPorte.vista.materialPeligroso')}</StatusChip>}
                    {m.materialPeligroso === null && <span className="rv-ccp__tenue">{tr('cartaPorte.vista.peligrosoSinDeclarar')}</span>}
                    {acciones.quitarMercancia && <BotonBorrarMercancia accion={acciones.quitarMercancia} mercanciaId={m.id} />}
                  </li>
                ))}
              </ul>
            )}
            {acciones.agregarMercancia && <FormaMercancia accion={acciones.agregarMercancia} viajeId={v.viajeId} />}
          </div>
        </Disclosure>

        {acciones.guardarDatosCliente && (
          <Disclosure variante="linea" titulo={tr('cartaPorte.vista.datosDelClienteCps')}>
            <FormaDatosCliente accion={acciones.guardarDatosCliente} viajeId={v.viajeId} inicial={v.datosCliente} />
          </Disclosure>
        )}

        <div className="rv-ccp__pie">
          {b.borrador !== null ? (
            b.fallas.length === 0 ? (
              <StatusChip tono="ok">{tr('cartaPorte.vista.borradorArmadoYSin')}</StatusChip>
            ) : (
              <StatusChip tono="warn">
                {tr(b.fallas.length === 1 ? 'cartaPorte.vista.borradorFallaUna' : 'cartaPorte.vista.borradorFallasVarias', { n: numero(b.fallas.length), campos: b.fallas.map((f) => f.campo).join(', ') })}
              </StatusChip>
            )
          ) : (
            <span className="rv-ccp__nota">
              {tr('cartaPorte.vista.borradorAunNoArmable', { v: numero(b.faltantes.length), v2: b.faltantes.length === 1 ? tr('cartaPorte.vista.dato') : tr('cartaPorte.vista.datos') })}
            </span>
          )}
        </div>
      </div>
    </>
  );
}

function ListaCampos({ titulo, campos, tr = trEs }: { titulo: string; campos: EstadoCampoCcp[]; tr?: Tr }) {
  return (
    <div>
      <p className="rv-ccp__sub">{titulo}</p>
      <ul className="rv-ccp__campos">
        {campos.map((c) => (
          <li key={c.clave}>
            <Icono icono={c.presente === true ? CircleCheck : c.presente === false ? TriangleAlert : CircleHelp} />
            <span>
              {c.rotulo}
              {c.presente === true && c.valor !== null && (
                <span className="rv-ccp__mono"> {c.valor}</span>
              )}
              {c.presente === false && c.fuente !== null && (
                <span className="rv-ccp__tenue"> {tr('cartaPorte.vista.seCapturaEn', { v: c.fuente.split('.')[0] === 'unidad' ? tr('cartaPorte.vista.unidades') : c.fuente.split('.')[0] === 'operador' ? tr('cartaPorte.vista.operadores') : c.fuente.split('.')[0] === 'viaje' ? tr('cartaPorte.vista.elViaje') : c.fuente.split('.')[0] === 'cliente' ? tr('cartaPorte.vista.clientes') : c.fuente })}</span>
              )}
              {c.presente === null && (
                <span className="rv-ccp__tenue">
                  {c.responsable === 'cliente'
                    ? ' ' + tr('cartaPorte.vista.sinCasillaEnLikida')
                    : ' ' + tr('cartaPorte.vista.sinCasillaEnLikida2')}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
