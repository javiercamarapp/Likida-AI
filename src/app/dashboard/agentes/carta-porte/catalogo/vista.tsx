'use client';

import { useState, type ReactNode } from 'react';
import { CAMPO_FLOTA_PINTADA } from '@/lib/auth/flota_cambio';
import { useActionState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download, Plus, Upload } from 'lucide-react';
import '../carta-porte.css';
import { numero as fmtNumero } from '@/lib/formato';
import { llaveTexto } from '@/lib/likida/carta_porte_docs/catalogos';
import { plantillaCsv, TIPOS_PLANTILLA, type Registro, type TipoPlantilla } from '@/lib/likida/carta_porte_docs/catalogo_import';
import { COLUMNAS_CLAVE, ROTULO_COLUMNA, columnasDeFila, filtrarFilas, valoresDeFormulario, type FilasCatalogo } from '@/lib/likida/carta_porte_docs/catalogo_pantalla';
import { plantillaClientesCsv, plantillaDistanciasCsv } from '@/lib/likida/carta_porte_docs/plantillas_extra';
import type { ReglaTramoCliente } from '@/lib/likida/carta_porte_docs/perfiles';
import { Aviso, BotonEnvio, FormaAccion, type AccionDoc } from '../../../carta-porte/documentos/forma_accion';
import type { EstadoImportacion, TipoImportacion } from './actions';
import {
  Boton, BotonEnlace, CampoArchivo, CampoSelect, CampoTexto, clasesBoton, Disclosure, Drawer, EstadoError, Icono, PantallaAgente, Tarjeta, useAbrirPorUrl, VacioAgente,
} from '../../piezas';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { type TAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';

/**
 * LA PANTALLA «CATÁLOGO DEL CLIENTE» (T-A3-22): lo que el agente aprende UNA vez de cada cliente y usa en cada documento.
 *
 *   · productos: el SKU del cliente → clave SAT, unidad, embalaje y fracción (el documento de algunos clientes no los trae);
 *   · remitentes y destinatarios: nombre corto → RFC y domicilio;
 *   · el número interno del cliente que paga en el sistema (sin él el CCP no se liga).
 *
 * Se llena de tres formas: importando un CSV (plantillas aquí abajo), tecleando una fila, o desde la revisión de un
 * documento («¿Guardar estos datos en el catálogo?»). Las filas visibles son solo las de la flota de la sesión.
 */

export interface ClienteVista { id: string; nombre: string }
export interface DatosClienteVista { nombre: string; rfc: string | null; correo: string | null }
export interface FilaDistancia { tipo: 'cp' | 'municipio'; origen: string; destino: string; km: number }
export type TipoSitioVista = 'patio_propio' | 'frontera';
export interface TramoVista { regla: ReglaTramoCliente; sitios: Partial<Record<TipoSitioVista, Registro>> }
export interface CatalogoVista extends FilasCatalogo { truncado: boolean }
export interface VerComo { tenant?: string; rol?: string; vista?: string; /** La flota pintada, firmada (MX-002). */ flota?: string }
export interface AccionesCatalogo {
  guardarFila: AccionDoc;
  importar: (previo: EstadoImportacion, fd: FormData) => Promise<EstadoImportacion>;
  guardarCliente: AccionDoc;
  guardarRegla: AccionDoc;
  guardarSitio: AccionDoc;
}

/** Cuántas filas de una tabla se dibujan a la vez (el filtro afina el resto). */
export const FILAS_VISIBLES = 200;

export const fraseSinCatalogo = (tx: TAgentes = TR_ES.t) => (tx('rest.aun_no_hay_catalogo_para_este'));
export const FRASE_SIN_CATALOGO = fraseSinCatalogo();

const TIPOS_IMPORTACION: readonly TipoImportacion[] = ['cliente', ...TIPOS_PLANTILLA, 'distancia'];
const csvDe = (t: TipoImportacion): string => (t === 'cliente' ? plantillaClientesCsv() : t === 'distancia' ? plantillaDistanciasCsv() : plantillaCsv(t));

const rotuloTipo = (tx: TAgentes = TR_ES.t): Record<TipoImportacion, string> => ({
  cliente: tx('cpcat.imp_clientes'), distancia: tx('cpcat.imp_distancias'),
  producto: 'Productos (SKU → clave SAT)', parte: tx('rest.remitentes_y_destinatarios'), cliente_numero: tx('rest.cliente_numero_interno'),
});
const ARCHIVO_PLANTILLA: Record<TipoImportacion, string> = {
  cliente: 'plantilla-clientes.csv', distancia: 'plantilla-distancias.csv',
  producto: 'plantilla-productos.csv', parte: 'plantilla-remitentes-destinatarios.csv', cliente_numero: 'plantilla-cliente-numero.csv',
};

const hrefDe = (sufijo: string, clienteId: string): string => `/dashboard/agentes/carta-porte/catalogo${sufijo}${sufijo ? '&' : '?'}cliente=${encodeURIComponent(clienteId)}`;

function Ocultos({ ver }: { ver: VerComo }) {
  return (
    <>
      {ver.tenant && <input type="hidden" name="tenant" value={ver.tenant} />}
      {ver.rol && <input type="hidden" name="rol" value={ver.rol} />}
      {ver.vista && <input type="hidden" name="vista" value={ver.vista} />}
      {ver.flota && <input type="hidden" name={CAMPO_FLOTA_PINTADA} value={ver.flota} />}
    </>
  );
}

const textoDe = (v: Registro[string] | undefined): string => (v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'sí' : 'no') : v);

/** Los campos de una fila (editar o agregar). Las columnas de la clave natural de una fila que ya existe no se editan. */
function Campos({ tipo, valores, claveBloqueada }: { tipo: TipoPlantilla; valores: Record<string, string>; claveBloqueada: boolean }) {
  const { t: tx } = useT('agentes', agentesEs);
  return (
    <div className="rv-cp__cuad">
      {columnasDeFila(tipo).map((c) => {
        const id = `cat-${tipo}-${c}-${claveBloqueada ? 'e' : 'n'}-${valores[COLUMNAS_CLAVE[tipo][0] ?? c] ?? ''}`.replace(/\s+/g, '_');
        const bloqueada = claveBloqueada && COLUMNAS_CLAVE[tipo].includes(c);
        const rotulo = ROTULO_COLUMNA[c] ?? c;
        if (c === 'material_peligroso' || c === 'activo') {
          return (
            <CampoSelect key={c} id={id} etiqueta={rotulo} name={`c_${c}`} defaultValue={valores[c] || 'no'}>
              <option value="si">{tx('rest.si_2')}</option>
              <option value="no">no</option>
            </CampoSelect>
          );
        }
        if (c === 'rol') {
          return (
            <div key={c}>
              <CampoSelect id={id} etiqueta={rotulo} name={`c_${c}`} defaultValue={valores[c] || 'remitente'} disabled={bloqueada}>
                <option value="remitente">remitente</option>
                <option value="destinatario">destinatario</option>
              </CampoSelect>
              {bloqueada && <input type="hidden" name={`c_${c}`} value={valores[c]} />}
            </div>
          );
        }
        return <CampoTexto key={c} id={id} etiqueta={rotulo} name={`c_${c}`} defaultValue={valores[c] ?? ''} readOnly={bloqueada} autoComplete="off" spellCheck={false} />;
      })}
    </div>
  );
}

function FormaFila({ tipo, clienteId, ver, accion, fila, modo }: {
  tipo: TipoPlantilla; clienteId: string; ver: VerComo; accion: AccionDoc; fila: Registro | null; modo: 'editar' | 'nuevo';
}) {
  const { t: tx } = useT('agentes', agentesEs);
  return (
    <FormaAccion accion={accion} className="rv-cp__pila">
      <Ocultos ver={ver} />
      <input type="hidden" name="tipo" value={tipo} />
      <input type="hidden" name="cliente_id" value={clienteId} />
      <input type="hidden" name="modo" value={modo} />
      <Campos tipo={tipo} valores={valoresDeFormulario(tipo, fila)} claveBloqueada={modo === 'editar'} />
      <BotonEnvio variante="secundario" etiqueta={modo === 'nuevo' ? tx('rest.agregar') : tx('rest.guardar_cambios')} pendiente={tx('cobranza.formagasto.guardando')} />
    </FormaAccion>
  );
}

function resumen(tipo: TipoPlantilla, f: Registro, tx: TAgentes = TR_ES.t): ReactNode {
  if (tipo === 'producto') return <><strong className="rv-ag-num">{textoDe(f.sku)}</strong><span className="rv-cp__tenue"> · {textoDe(f.bienes_transp)} · {textoDe(f.clave_unidad)}{f.embalaje ? ` · ${textoDe(f.embalaje)}` : ''}</span></>;
  if (tipo === 'parte') return <><span className="rv-cp__tenue">{textoDe(f.rol)}</span> <strong>{textoDe(f.alias)}</strong><span className="rv-cp__tenue">{f.rfc ? ` · ${textoDe(f.rfc)}` : ' · sin RFC'}{f.cp ? ` · CP ${textoDe(f.cp)}` : ''}</span></>;
  return <><strong className="rv-ag-num">{textoDe(f.numero_interno)}</strong>{f.activo === false && <span className="rv-cp__nota" data-tono="warn">{tx('rest.inactivo')}</span>}</>;
}

const COLUMNAS_FILTRO: Record<TipoPlantilla, string[]> = {
  producto: ['sku', 'descripcion_patron', 'bienes_transp', 'clave_unidad', 'fraccion'],
  parte: ['rol', 'alias', 'razon_social', 'rfc', 'cp', 'municipio', 'estado'],
  cliente_numero: ['numero_interno', 'numero_pagador'],
};

function Tabla({ tipo, titulo, filas, clienteId, ver, acciones }: { tipo: TipoPlantilla; titulo: string; filas: Registro[]; clienteId: string; ver: VerComo; acciones: AccionesCatalogo }) {
  const { t: tx } = useT('agentes', agentesEs);
  const [filtro, setFiltro] = useState('');
  const visibles = filtrarFilas(filas, filtro, COLUMNAS_FILTRO[tipo]);
  return (
    <Tarjeta titulo={`${titulo} (${fmtNumero(filas.length)})`} info={tipo === 'producto' ? 'carta_porte_catalogo.productos' : 'carta_porte_catalogo.partes'}
      acciones={filas.length > 0 ? (
        <input className="inp cpp-filtro-tabla" type="search" value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder={tx('rest.escribe_para_filtrar')} aria-label={`${tx('rest.filtrar')}: ${titulo}`} />
      ) : undefined}>
      <div className="rv-cp__pila">
        {filas.length === 0 ? (
          <VacioAgente titulo={tx('rest.todavia_no_hay_nada_aqui')} />
        ) : visibles.length === 0 ? (
          <VacioAgente titulo={tx('rest.ninguna_fila_coincide_con', { filtro })} />
        ) : (
          <ul className="rv-cp__filas">
            {visibles.slice(0, FILAS_VISIBLES).map((f, i) => (
              <li key={`${textoDe(f.sku)}|${textoDe(f.rol)}|${textoDe(f.alias)}|${i}`}>
                <Disclosure titulo={resumen(tipo, f)} variante="linea">
                  <FormaFila tipo={tipo} clienteId={clienteId} ver={ver} accion={acciones.guardarFila} fila={f} modo="editar" />
                </Disclosure>
              </li>
            ))}
          </ul>
        )}
        {visibles.length > FILAS_VISIBLES && (
          <p className="rv-cp__nota" data-tono="faint">{tx('rest.se_muestran_de_filas_afina_el', { fmtNumero: fmtNumero(FILAS_VISIBLES), fmtNumero2: fmtNumero(visibles.length) })}</p>
        )}
        <Disclosure titulo={tx('rest.agregar_una_fila')} variante="linea">
          <FormaFila tipo={tipo} clienteId={clienteId} ver={ver} accion={acciones.guardarFila} fila={null} modo="nuevo" />
        </Disclosure>
      </div>
    </Tarjeta>
  );
}

function Numero({ fila, clienteId, ver, acciones }: { fila: Registro | null; clienteId: string; ver: VerComo; acciones: AccionesCatalogo }) {
  const { t: tx } = useT('agentes', agentesEs);
  return (
    <Tarjeta titulo={tx('rest.numero_interno_del_cliente')} info="carta_porte_catalogo.numero_interno">
      <div className="rv-cp__pila">
        <p className="rv-cp__nota">{tx('rest.es_el_numero_con_el_que')}</p>
        {fila ? <p className="rv-cp__nota">Hoy: {resumen('cliente_numero', fila)}</p> : <p className="rv-cp__nota" data-tono="warn">{tx('rest.este_cliente_todavia_no_tiene_numero')}</p>}
        <FormaFila tipo="cliente_numero" clienteId={clienteId} ver={ver} accion={acciones.guardarFila} fila={fila} modo={fila ? 'editar' : 'nuevo'} />
      </div>
    </Tarjeta>
  );
}

function Importador({ ver, importar }: { ver: VerComo; importar: AccionesCatalogo['importar'] }) {
  const { t: tx } = useT('agentes', agentesEs);
  const [estado, despachar] = useActionState(importar, null);
  const [tipo, setTipo] = useState<TipoImportacion>('producto');
  const [archivo, setArchivo] = useState<File | null>(null);
  return (
    <>
      <div className="rv-cp__pila">
        <p className="rv-cp__nota">{tx('rest.descarga_la_plantilla_llenala_una_fila')}</p>
        <ul className="rv-cp__acciones" aria-label={tx('rest.plantillas')}>
          {TIPOS_IMPORTACION.map((t) => (
            <li key={t}>
              <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(csvDe(t))}`} download={ARCHIVO_PLANTILLA[t]} className={clasesBoton('secondary', 'sm')}>
                <Icono icono={Download} tam={14} />{rotuloTipo(tx)[t]}
              </a>
            </li>
          ))}
        </ul>
        {/* El envío arma su propio FormData: React limpia los campos tras cada envío y la vista previa y el «confirmar» deben ser del MISMO archivo. */}
        <form className="rv-cp__pila" action={(fd) => { fd.set('tipo', tipo); if (archivo) fd.set('archivo', archivo); despachar(fd); }}>
          <Ocultos ver={ver} />
          <div className="rv-cp__cuad">
            <CampoSelect id="cat-imp-tipo" etiqueta={tx('rest.que_vas_a_importar')} value={tipo} onChange={(e) => setTipo(e.target.value as TipoImportacion)}>
              {TIPOS_IMPORTACION.map((t) => <option key={t} value={t}>{rotuloTipo(tx)[t]}</option>)}
            </CampoSelect>
            <CampoArchivo id="cat-imp-archivo" etiqueta={tx('rest.archivo_csv_hasta_4_mb')} accept=".csv,text/csv" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
          </div>
          {tipo === 'cliente' && <p className="rv-cp__nota">{tx('cpcat.nota_clientes')}</p>}
          {archivo && <p className="rv-cp__nota" data-tono="faint">{tx('rest.archivo_elegido')}{' '}{archivo.name}</p>}
          <div className="rv-cp__acciones">
            <BotonEnvio variante="secundario" intencion="previsualizar" etiqueta={tx('rest.ver_vista_previa')} pendiente={tx('rest.revisando')} />
            <BotonEnvio intencion="confirmar" etiqueta={tx('rest.confirmar_e_importar')} pendiente={tx('rest.importando')} />
          </div>
        </form>
        <ResultadoImportar estado={estado} />
      </div>
    </>
  );
}

/** «Importar CSV» como en Rovaq: un botón secundario en la cabecera que abre un cajón (la carga no ocupa una tarjeta larga de la página). La acción de servidor es la misma. */
function CajonImportador({ ver, importar }: { ver: VerComo; importar: AccionesCatalogo['importar'] }) {
  const { t: tx } = useT('agentes', agentesEs);
  const { abierto, abrir, cerrar } = useAbrirPorUrl({ id: 'importar' });
  return (
    <>
      <Boton type="button" variante="secondary" tamano="sm" icono={<Icono icono={Upload} tam={14} />} aria-haspopup="dialog" onClick={abrir}>{tx('rest.importar_un_csv')}</Boton>
      <Drawer abierto={abierto} onCerrar={cerrar} titulo={tx('rest.importar_un_csv')}>
        <Importador ver={ver} importar={importar} />
      </Drawer>
    </>
  );
}

/** Los tres datos con que se da de alta o se corrige un cliente. */
function CamposCliente({ datos, id }: { datos: DatosClienteVista | null; id: string }) {
  const { t: tx } = useT('agentes', agentesEs);
  return (
    <>
      <CampoTexto id={`${id}-nombre`} etiqueta={tx('cpcat.nombre')} name="nombre" defaultValue={datos?.nombre ?? ''} required maxLength={120} autoComplete="off" />
      <CampoTexto id={`${id}-rfc`} etiqueta={tx('cpcat.rfc')} name="rfc" defaultValue={datos?.rfc ?? ''} autoComplete="off" spellCheck={false} />
      <CampoTexto id={`${id}-correo`} etiqueta={tx('cpcat.correo')} name="correo" tipo="email" defaultValue={datos?.correo ?? ''} autoComplete="off" spellCheck={false} />
    </>
  );
}

/** «Nuevo cliente»: el alta que antes solo existía fuera del agente. Va en un cajón, como la importación. */
function CajonNuevoCliente({ ver, accion }: { ver: VerComo; accion: AccionDoc }) {
  const { t: tx } = useT('agentes', agentesEs);
  const { abierto, abrir, cerrar } = useAbrirPorUrl({ id: 'nuevo-cliente' });
  return (
    <>
      <Boton type="button" tamano="sm" icono={<Icono icono={Plus} tam={14} />} aria-haspopup="dialog" onClick={abrir}>{tx('cpcat.nuevo_cliente')}</Boton>
      <Drawer abierto={abierto} onCerrar={cerrar} titulo={tx('cpcat.nuevo_cliente')}>
        <FormaAccion accion={accion} className="rv-cp__pila">
          <Ocultos ver={ver} />
          <input type="hidden" name="modo" value="nuevo" />
          <div className="rv-cp__cuad">
            <CamposCliente datos={null} id="cat-cliente-nuevo" />
            <CampoTexto id="cat-cliente-nuevo-numero" etiqueta={tx('cpcat.numero_interno')} name="numero_interno" maxLength={60} autoComplete="off" />
          </div>
          <p className="rv-cp__nota">{tx('cpcat.nota_correo')}</p>
          <BotonEnvio etiqueta={tx('cpcat.dar_de_alta')} pendiente={tx('cobranza.formagasto.guardando')} />
        </FormaAccion>
      </Drawer>
    </>
  );
}

function DatosDelCliente({ datos, clienteId, ver, accion }: { datos: DatosClienteVista; clienteId: string; ver: VerComo; accion: AccionDoc }) {
  const { t: tx } = useT('agentes', agentesEs);
  return (
    <Tarjeta titulo={tx('cpcat.datos_del_cliente')} info="carta_porte_catalogo.cliente">
      <FormaAccion accion={accion} className="rv-cp__pila">
        <Ocultos ver={ver} />
        <input type="hidden" name="modo" value="editar" />
        <input type="hidden" name="cliente_id" value={clienteId} />
        <div className="rv-cp__cuad"><CamposCliente datos={datos} id="cat-cliente" /></div>
        <p className="rv-cp__nota">{tx('cpcat.nota_correo')}</p>
        <BotonEnvio variante="secundario" etiqueta={tx('rest.guardar_cambios')} pendiente={tx('cobranza.formagasto.guardando')} />
      </FormaAccion>
    </Tarjeta>
  );
}

function Distancias({ filas }: { filas: FilaDistancia[] | null }) {
  const { t: tx } = useT('agentes', agentesEs);
  const [filtro, setFiltro] = useState('');
  const k = llaveTexto(filtro);
  const visibles = (filas ?? []).filter((f) => k === '' || llaveTexto(`${f.origen} ${f.destino}`).includes(k));
  return (
    <Tarjeta titulo={`${tx('cpcat.distancias')}${filas ? ` (${fmtNumero(filas.length)})` : ''}`} info="carta_porte_catalogo.distancias"
      acciones={filas && filas.length > 0 ? (
        <input className="inp cpp-filtro-tabla" type="search" value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder={tx('rest.escribe_para_filtrar')} aria-label={`${tx('rest.filtrar')}: ${tx('cpcat.distancias')}`} />
      ) : undefined}>
      <div className="rv-cp__pila">
        {filas === null ? <p className="rv-cp__nota" data-tono="warn">{tx('cpcat.distancias_fallo')}</p> : (
          <>
            <p className="rv-cp__nota">{tx('cpcat.distancias_nota')}</p>
            {filas.length === 0 ? <VacioAgente titulo={tx('cpcat.distancias_vacias')} />
              : visibles.length === 0 ? <VacioAgente titulo={tx('rest.ninguna_fila_coincide_con', { filtro })} /> : (
                <ul className="rv-cp__filas">
                  {visibles.slice(0, FILAS_VISIBLES).map((f) => (
                    <li key={`${f.tipo}|${f.origen}|${f.destino}`} className="rv-cp__linea">{f.origen} → {f.destino}<span className="rv-cp__tenue"> · {fmtNumero(f.km)} km</span></li>
                  ))}
                </ul>
              )}
            {visibles.length > FILAS_VISIBLES && <p className="rv-cp__nota" data-tono="faint">{tx('rest.se_muestran_de_filas_afina_el', { fmtNumero: fmtNumero(FILAS_VISIBLES), fmtNumero2: fmtNumero(visibles.length) })}</p>}
          </>
        )}
      </div>
    </Tarjeta>
  );
}

/** La regla del tramo mexicano y el domicilio de los dos sitios que puede usar. Sin regla, el agente deja el documento como viene. */
function Tramo({ tramo, clienteId, ver, acciones }: { tramo: TramoVista | null; clienteId: string; ver: VerComo; acciones: AccionesCatalogo }) {
  const { t: tx } = useT('agentes', agentesEs);
  if (tramo === null) return <Tarjeta titulo={tx('cpcat.tramo')} info="carta_porte_catalogo.tramo"><p className="rv-cp__nota" data-tono="warn">{tx('cpcat.tramo_fallo')}</p></Tarjeta>;
  const { destinoExportacion: expo, origenImportacion: impo } = tramo.regla;
  const usa = (s: TipoSitioVista): boolean => expo === s || impo === s;
  const rotulo: Record<TipoSitioVista, string> = { patio_propio: tx('cpcat.op_patio_propio'), frontera: tx('cpcat.op_frontera') };
  return (
    <Tarjeta titulo={tx('cpcat.tramo')} info="carta_porte_catalogo.tramo">
      <div className="rv-cp__pila">
        <p className="rv-cp__nota">{tx('cpcat.tramo_nota')}</p>
        <FormaAccion key={`${expo ?? ''}|${impo ?? ''}`} accion={acciones.guardarRegla} className="rv-cp__pila">
          <Ocultos ver={ver} />
          <input type="hidden" name="cliente_id" value={clienteId} />
          <div className="rv-cp__cuad">
            <CampoSelect id="cat-tramo-expo" etiqueta={tx('cpcat.expo')} name="destinoExportacion" defaultValue={expo ?? ''}>
              <option value="">{tx('cpcat.op_sin_regla')}</option>
              <option value="patio_propio">{rotulo.patio_propio}</option>
              <option value="frontera">{rotulo.frontera}</option>
              <option value="documento">{tx('cpcat.op_doc_destino')}</option>
            </CampoSelect>
            <CampoSelect id="cat-tramo-impo" etiqueta={tx('cpcat.impo')} name="origenImportacion" defaultValue={impo ?? ''}>
              <option value="">{tx('cpcat.op_sin_regla')}</option>
              <option value="patio_propio">{rotulo.patio_propio}</option>
              <option value="documento">{tx('cpcat.op_doc_origen')}</option>
            </CampoSelect>
          </div>
          {(expo === undefined) !== (impo === undefined) && <p className="rv-cp__nota" data-tono="warn">{tx('cpcat.tramo_media_regla')}</p>}
          <BotonEnvio variante="secundario" etiqueta={tx('cpcat.guardar_regla')} pendiente={tx('cobranza.formagasto.guardando')} />
        </FormaAccion>
        {(['patio_propio', 'frontera'] as const).map((s) => {
          const fila = tramo.sitios[s] ?? null;
          const valores = valoresDeFormulario('parte', fila);
          return (
            <div key={s} className="rv-cp__pila">
              {usa(s) && !fila && <p className="rv-cp__nota" data-tono="warn">{rotulo[s]}: {tx('cpcat.falta_sitio')}</p>}
              <Disclosure variante="linea" titulo={<><strong>{rotulo[s]}</strong><span className="rv-cp__tenue"> · {fila ? `${textoDe(fila.alias)}${fila.cp ? ` · CP ${textoDe(fila.cp)}` : ''}` : tx('cpcat.sin_capturar')}</span></>}>
                <FormaAccion accion={acciones.guardarSitio} className="rv-cp__pila">
                  <Ocultos ver={ver} />
                  <input type="hidden" name="cliente_id" value={clienteId} />
                  <input type="hidden" name="tipo_sitio" value={s} />
                  <div className="rv-cp__cuad">
                    {columnasDeFila('parte').filter((c) => c !== 'rol').map((c) => (
                      <CampoTexto key={c} id={`cat-sitio-${s}-${c}`} etiqueta={ROTULO_COLUMNA[c] ?? c} name={`c_${c}`} defaultValue={valores[c] ?? ''} autoComplete="off" spellCheck={false} />
                    ))}
                  </div>
                  <BotonEnvio variante="secundario" etiqueta={tx('cpcat.guardar_sitio')} pendiente={tx('cobranza.formagasto.guardando')} />
                </FormaAccion>
              </Disclosure>
            </div>
          );
        })}
      </div>
    </Tarjeta>
  );
}

function ResultadoImportar({ estado }: { estado: EstadoImportacion }) {
  const { t: tx } = useT('agentes', agentesEs);
  if (!estado) return null;
  if ('error' in estado) return <Aviso estado={{ ok: false, error: estado.error }} />;
  return (
    <div className="rv-cp__pila" role="status">
      <Aviso estado={estado.ok ? { ok: true, mensaje: estado.aplicado ? `Importado. ${estado.mensaje}` : `Vista previa: ${estado.mensaje}` } : { ok: false, error: estado.mensaje }} />
      {estado.errores.length > 0 && (
        <ul className="rv-cp__lista rv-cp__error" aria-label={tx('rest.filas_con_error')}>
          {estado.errores.map((e) => <li key={e.fila}>{tx('rest.fila', { fmtNumero: fmtNumero(e.fila) })}{' '}{e.mensaje}</li>)}
          {estado.conError > estado.errores.length && <li>{tx('rest.y_mas', { fmtNumero: fmtNumero(estado.conError - estado.errores.length) })}</li>}
        </ul>
      )}
    </div>
  );
}

export function VistaCatalogo({ clientes, clienteId, catalogo, datos = null, distancias = null, tramo = null, lecturaFallida = false, sufijo = '', ver = {}, acciones }: {
  clientes: ClienteVista[];
  /** El cliente elegido (uno de `clientes`) o null si aún no se elige. */
  clienteId: string | null;
  /** Su catálogo; null = no se eligió cliente o no se pudo leer (`lecturaFallida`). */
  catalogo: CatalogoVista | null;
  /** Nombre, RFC y correo del cliente elegido. */
  datos?: DatosClienteVista | null;
  /** Sus rutas y su regla del tramo mexicano; `null` = no se pudieron leer (el recuadro lo dice). */
  distancias?: FilaDistancia[] | null;
  tramo?: TramoVista | null;
  lecturaFallida?: boolean;
  sufijo?: string;
  ver?: VerComo;
  acciones: AccionesCatalogo;
}) {
  const { t: tx } = useT('agentes', agentesEs);
  const [buscar, setBuscar] = useState('');
  const elegido = clientes.find((c) => c.id === clienteId) ?? null;
  const k = llaveTexto(buscar);
  const clientesVisibles = k === '' ? clientes : clientes.filter((c) => llaveTexto(c.nombre).includes(k));
  const vacio = catalogo !== null && catalogo.numero === null && catalogo.productos.length === 0 && catalogo.partes.length === 0;
  return (
    <PantallaAgente
      titulo={tx('rest.catalogo_del_cliente')}
      apoyo={tx('rest.lo_que_el_agente_aprende_una')}
      acciones={(
        <>
          <CajonNuevoCliente ver={ver} accion={acciones.guardarCliente} />
          <CajonImportador ver={ver} importar={acciones.importar} />
          <BotonEnlace tamano="sm" variante="ghost" href={`/dashboard/agentes/carta-porte${sufijo}`} icono={<Icono icono={ArrowLeft} tam={14} />}>{tx('cp_frase.volver_panel')}</BotonEnlace>
        </>
      )}
      filtros={clientes.length === 0 ? undefined : (
        <div className="rv-cp__pila" role="group" aria-label={tx('vigia.vista.cliente')}>
          {clientes.length > 8 && (
            <div className="rv-cp__form">
              <CampoTexto id="cat-buscar-cliente" etiqueta={tx('rest.buscar_cliente')} value={buscar} onChange={(e) => setBuscar(e.target.value)} autoComplete="off" />
            </div>
          )}
          {(
            <ul className="rv-cp__acciones">
              {clientesVisibles.map((c) => (
                <li key={c.id}>
                  <Link href={hrefDe(sufijo, c.id)} aria-current={c.id === clienteId ? 'true' : undefined} className={clasesBoton(c.id === clienteId ? 'primary' : 'secondary', 'sm')}>
                    {c.nombre}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      avisos={(
        <>
          <p className="rv-cp__linea">{tx('rest.un_dato_del_catalogo_nunca_pisa')}</p>
          {elegido !== null && catalogo?.truncado ? <p className="rv-cp__linea"><span className="rv-cp__punto" data-tono="warn" aria-hidden="true" />{tx('rest.el_catalogo_de_este_cliente_es')}</p> : null}
        </>
      )}
      cifras={elegido !== null && !lecturaFallida && catalogo !== null ? [
        { placa: 'box', etiqueta: tx('f26d.catalogo.productos'), valor: `${fmtNumero(catalogo.productos.length)}${catalogo.truncado ? '+' : ''}` },
        { placa: 'users', etiqueta: tx('f26d.catalogo.partes'), valor: `${fmtNumero(catalogo.partes.length)}${catalogo.truncado ? '+' : ''}` },
      ] : undefined}
      etiquetaCifras={tx('rest.catalogo_del_cliente')}
    >
      {clientes.length === 0 && (
        <Tarjeta titulo={tx('rest.catalogo_del_cliente')} info="carta_porte_catalogo.productos">
          <VacioAgente render="expediente" titulo={tx('rest.aun_no_hay_clientes_en_tu')} />
        </Tarjeta>
      )}
      {elegido === null ? (
        clientes.length > 0 && (
          <Tarjeta titulo={tx('rest.catalogo_del_cliente')} info="carta_porte_catalogo.productos">
            <VacioAgente render="expediente" titulo={tx('rest.elige_un_cliente_para_ver_y')} />
          </Tarjeta>
        )
      ) : lecturaFallida || catalogo === null ? (
        <EstadoError reintentar>{tx('rest.no_se_pudo_leer_el_catalogo', { nombre: elegido.nombre })}</EstadoError>
      ) : (
        <>
          {vacio && <VacioAgente titulo={tx('rest.aun_sin_catalogo')}>{fraseSinCatalogo(tx)}</VacioAgente>}
          {datos && <DatosDelCliente key={elegido.id} datos={datos} clienteId={elegido.id} ver={ver} accion={acciones.guardarCliente} />}
          <Numero fila={catalogo.numero} clienteId={elegido.id} ver={ver} acciones={acciones} />
          <Tabla tipo="producto" titulo={tx('rest.productos')} filas={catalogo.productos} clienteId={elegido.id} ver={ver} acciones={acciones} />
          <Tabla tipo="parte" titulo={tx('rest.remitentes_y_destinatarios')} filas={catalogo.partes} clienteId={elegido.id} ver={ver} acciones={acciones} />
          <Distancias filas={distancias} />
          <Tramo tramo={tramo} clienteId={elegido.id} ver={ver} acciones={acciones} />
        </>
      )}
    </PantallaAgente>
  );
}
