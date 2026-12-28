import { trEs, type Tr } from '@/lib/i18n/dinero_tr';
import { rico } from '@/lib/i18n/rico';
import { TriangleAlert, Upload, Download, Layers } from 'lucide-react';
import { numero } from '@/lib/formato';
import { AVISO_SIN_REMITENTES } from '@/lib/correo/remitente';
import { ROTULO_FORMATO } from '@/lib/likida/carta_porte_docs/presentacion';
import { BotonEnvio, FormaAccion, type AccionDoc } from '../../carta-porte/documentos/forma_accion';
import type { AccionesDocumentos } from './acciones-documentos';
import {
  BotonEnlace, CampoArchivo, CampoSelect, CampoTexto, CampoTextarea, Disclosure, EstadoVacio, Icono, LineaEstado, StatusChip, Tarjeta,
} from '../piezas';
import '../../carta-porte/documentos/documentos.css';
import { ConLogo } from '@/app/ui-proto/logo-marca';

// Lo que vive en los cajones de Carta Porte: subir a mano y los ajustes (por dónde entran los documentos, los formatos que ya lee y la
// exportación de lo aprobado). Pura props.

export interface PerfilVista {
  id: string; nombre: string; formato: string; versionActiva: number; mapeos: number;
  versiones: Array<{ version: number; nota: string | null; mapeos: number }>;
}
export interface BuzonVista { direccion: string | null; activo: boolean; remitentes: string[]; dominioConfigurado: boolean }
export interface ConfigVista { id: string; nombre: string; formato: 'csv' | 'json'; config: unknown }

export function SubirDocumento({ accion, clientes, tr = trEs }: { accion: AccionDoc; clientes: Array<{ id: string; nombre: string }>; tr?: Tr }) {
  return (
    <FormaAccion accion={accion}>
        {/* Sin archivo elegido el envío queda apagado (punteado): lo pone el CSS sobre la validación nativa. */}
        <div className="rv-doc__zona">
          <CampoArchivo id="cp-archivo" name="archivo" required accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.xml,.eml,.txt"
            textoBoton={tr('cartaPorte.documentos.vista.seleccionarArchivo')} etiqueta={tr('cartaPorte.documentos.vista.archivoPdfFotoExcel')} />
        </div>
        <div className="ag-cuad">
          <CampoSelect id="cp-cliente" name="clienteId" defaultValue="" etiqueta={tr('cartaPorte.documentos.vista.deQueClienteEs')}>
            <option value="">{tr('cartaPorte.documentos.vista.sinIndicar')}</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </CampoSelect>
        </div>
        <BotonEnvio icono={<Icono icono={Upload} />} etiqueta={tr('cartaPorte.documentos.vista.subirYLeer')} pendiente={tr('cartaPorte.documentos.vista.leyendoElDocumento')} />
    </FormaAccion>
  );
}

export function Canales({ buzon, acciones, tr = trEs }: { buzon: BuzonVista | null; acciones: AccionesDocumentos; tr?: Tr }) {
  return (
    <section className="rv-doc__canales">
      <Tarjeta titulo={tr('cartaPorte.documentos.vista.correoDeTuFlota')} info="carta_porte_docs.correo">
        {buzon === null ? (
          <>
            <p className="rv-doc__nota">{tr('cartaPorte.documentos.vista.activaUnBuzonPropio')}</p>
            {acciones.activarBuzon && (
              <FormaAccion accion={acciones.activarBuzon}><BotonEnvio etiqueta={tr('cartaPorte.documentos.vista.activarBuzon')} /></FormaAccion>
            )}
          </>
        ) : (
          <>
            {buzon.direccion ? (
              <p className="rv-doc__nota">
                {tr('cartaPorte.documentos.vista.direccion')} <code className="rv-doc__codigo rv-doc__selecta">{buzon.direccion}</code>
                {!buzon.activo && <StatusChip tono="warn">{tr('cartaPorte.documentos.vista.apagado')}</StatusChip>}
              </p>
            ) : (
              <LineaEstado tono="warn">{buzon.dominioConfigurado ? tr('cartaPorte.documentos.vista.laDireccionNoSe') : tr('cartaPorte.documentos.vista.elDominioDeCorreo')}</LineaEstado>
            )}
            {buzon.activo && buzon.remitentes.length === 0 && <LineaEstado tono="warn">{AVISO_SIN_REMITENTES}</LineaEstado>}
            {acciones.guardarRemitentes && (
              <FormaAccion accion={acciones.guardarRemitentes}>
                <CampoTextarea id="cp-remitentes" name="remitentes" rows={3} defaultValue={buzon.remitentes.join('\n')}
                  etiqueta={tr('cartaPorte.documentos.vista.remitentesDeTusClientes')}
                  ayuda={tr('cartaPorte.documentos.vista.unCorreoDeOtro')} />
                <BotonEnvio variante="secundario" etiqueta={tr('cartaPorte.documentos.vista.guardarRemitentes')} />
              </FormaAccion>
            )}
          </>
        )}
      </Tarjeta>
      <Tarjeta titulo="WhatsApp" info="carta_porte_docs.whatsapp">
        <p className="rv-doc__nota"><ConLogo nombre="WhatsApp">{tr('cartaPorte.documentos.vista.quienDespachaEnTu')}</ConLogo></p>
      </Tarjeta>
    </section>
  );
}

export function Perfiles({ perfiles, acciones, tr = trEs }: { perfiles: PerfilVista[]; acciones: AccionesDocumentos; tr?: Tr }) {
  return (
    <Tarjeta titulo={tr('cartaPorte.documentos.vista.formatosQueLikidaYa')} info="carta_porte_docs.formatos">
      {perfiles.length === 0 ? (
        <EstadoVacio icono={Layers} contenido titulo={tr('cartaPorte.documentos.vista.tituloSinFormatos')}>{tr('cartaPorte.documentos.vista.todaviaNingunoCuandoApruebes')}</EstadoVacio>
      ) : (
        perfiles.map((p) => (
          <Disclosure key={p.id} titulo={p.nombre} resumen={tr('cartaPorte.documentos.vista.versionCamposReconocidos', { v: ROTULO_FORMATO[p.formato] ?? p.formato, versionActiva: p.versionActiva, v2: numero(p.mapeos) })}>
            <ul className="rv-doc__lista">
              {p.versiones.map((v) => (
                <li key={v.version}>
                  <span className="rv-doc__codigo">v{v.version}</span>
                  <span className="rv-doc__sub--tenue">{v.nota ?? tr('cartaPorte.documentos.vista.versionInicial')}</span>
                  {v.version === p.versionActiva ? (
                    <StatusChip tono="ok">{tr('cartaPorte.documentos.vista.activa')}</StatusChip>
                  ) : acciones.volverVersion && (
                    <FormaAccion accion={acciones.volverVersion} className="rv-doc__accion">
                      <input type="hidden" name="perfilId" value={p.id} /><input type="hidden" name="version" value={v.version} />
                      <BotonEnvio variante="secundario" etiqueta={tr('cartaPorte.documentos.vista.volverAEsta')} pendiente="…" />
                    </FormaAccion>
                  )}
                </li>
              ))}
            </ul>
          </Disclosure>
        ))
      )}
    </Tarjeta>
  );
}

const EJEMPLO_CONFIG = `{
  "porMercancia": true,
  "delimitador": ",",
  "columnas": [
    { "encabezado": "Folio", "campo": "folio_cliente" },
    { "encabezado": "RFC Remitente", "campo": "origen_rfc" },
    { "encabezado": "CP Origen", "campo": "origen_cp" },
    { "encabezado": "Producto", "campo": "mercancia.bienes_transp" },
    { "encabezado": "Peso kg", "campo": "mercancia.peso_kg" },
    { "encabezado": "Sistema", "constante": "LIKIDA" }
  ]
}`;

export function Exportacion({ configs, acciones, apiSufijo, aprobados, tr = trEs }: { configs: ConfigVista[]; acciones: AccionesDocumentos; apiSufijo: string; aprobados: number | null; tr?: Tr }) {
  const liga = (config: string, formato: string) => `/api/export/carta-porte-docs?config=${encodeURIComponent(config)}&formato=${formato}${apiSufijo}`;
  // Sin documentos aprobados no hay nada que exportar: el botón activo bajaría un archivo vacío. Se dice, punteado, en vez de ofrecerlo.
  const descarga = (href: string, rotulo: string, clave: string) => (
    <BotonEnlace key={clave} tamano="sm" variante="secondary" href={href} icono={<Icono icono={Download} />}>{rotulo}</BotonEnlace>
  );
  return (
    <Tarjeta titulo={tr('cartaPorte.documentos.vista.exportarLoAprobado')} info="carta_porte_docs.exportar">
      <p className="rv-doc__nota">
        {rico(tr('cartaPorte.documentos.vista.soloSalenDocumentosStrong'), { strong: (c) => <strong>{c}</strong> })}
      </p>
      {aprobados === 0 ? (
        <div className="rv-doc__enlaces">
          <p className="muted sm">{tr('cartaPorte.documentos.vista.sinAprobadosParaExportar')}</p>
        </div>
      ) : (
      <div className="rv-doc__enlaces">
        {descarga(liga('estandar', 'csv'), tr('cartaPorte.documentos.vista.estandarCsv'), 'csv')}
        {descarga(liga('estandar', 'json'), tr('cartaPorte.documentos.vista.estandarJson'), 'json')}
        {descarga(liga('estandar', 'xlsx'), tr('cartaPorte.documentos.vista.estandarExcel'), 'xlsx')}
        {/* A37-L-03: si una descarga se cortó, los aprobados ya figuran como exportados; esta liga los baja todos otra vez. */}
        {descarga(`${liga('estandar', 'csv')}&todos=1`, tr('cartaPorte.documentos.vista.volverADescargarTodos'), 'todos')}
        {configs.map((c) => descarga(liga(c.id, c.formato), `${c.nombre} · ${c.formato.toUpperCase()}`, c.id))}
        {configs.map((c) => descarga(liga(c.id, 'xlsx'), `${c.nombre} · ${tr('cartaPorte.documentos.vista.excel')}`, `${c.id}-xlsx`))}
      </div>
      )}
      {acciones.guardarExport && (
        <Disclosure variante="linea" titulo={tr('cartaPorte.documentos.vista.declararUnFormatoDestino')}>
          <FormaAccion accion={acciones.guardarExport} className="rv-doc__forma">
            <div className="ag-cuad">
              <CampoTexto id="cp-exp-nombre" name="nombre" required maxLength={80} placeholder={tr('cartaPorte.documentos.vista.clienteDemo')} etiqueta={tr('cartaPorte.documentos.vista.nombreSiYaExiste')} />
              <CampoSelect id="cp-exp-formato" name="formato" defaultValue="csv" etiqueta={tr('cartaPorte.documentos.vista.formato')}>
                <option value="csv">CSV</option><option value="json">JSON</option>
              </CampoSelect>
            </div>
            <CampoTextarea id="cp-exp-config" name="config" rows={10} required defaultValue={EJEMPLO_CONFIG} etiqueta={tr('cartaPorte.documentos.vista.mapeoJson')} claseControl="rv-doc__codigo"
              ayuda={<>{rico(tr('cartaPorte.documentos.vista.codePormercanciaFalseCode'), { code: (c) => <code>{c}</code> })}</>} />
            <Disclosure variante="linea" titulo={tr('cartaPorte.documentos.vista.camposDelSistema')}>
              <dl className="kv">
                <div className="cpp-kv"><dt>{tr('cartaPorte.documentos.vista.delComplemento')}</dt><dd><code>origen_cp</code>, <code>destino_rfc</code>… <span className="muted sm">{tr('cartaPorte.documentos.vista.loQueSeLeyo')}</span></dd></div>
                <div className="cpp-kv"><dt>{tr('cartaPorte.documentos.vista.deLaMercancia')}</dt><dd><code>mercancia.peso_kg</code>… <span className="muted sm">{tr('cartaPorte.documentos.vista.unaFilaPorPartida')}</span></dd></div>
                <div className="cpp-kv"><dt>{tr('cartaPorte.documentos.vista.delSistema')}</dt><dd><code>documento.id</code>, <code>documento.archivo</code>, <code>documento.viaje_folio</code>… <span className="muted sm">{tr('cartaPorte.documentos.vista.losPoneLikidaNo')}</span></dd></div>
              </dl>
            </Disclosure>
            <BotonEnvio etiqueta={tr('cartaPorte.documentos.vista.guardarFormato')} />
          </FormaAccion>
          {configs.length > 0 && acciones.borrarExport && (
            <ul className="rv-doc__lista">
              {configs.map((c) => (
                <li key={c.id}>
                  <span>{c.nombre}</span>
                  <FormaAccion accion={acciones.borrarExport as AccionDoc} className="rv-doc__accion">
                    <input type="hidden" name="id" value={c.id} />
                    <BotonEnvio variante="peligro" etiqueta={tr('cartaPorte.documentos.vista.quitar')} pendiente="…"
                      confirmar={{ titulo: tr('cartaPorte.documentos.vista.quitarFormatoTitulo', { nombre: c.nombre }), descripcion: tr('cartaPorte.documentos.vista.quitarFormatoAlcance'), etiquetaConfirmar: tr('cartaPorte.documentos.vista.quitarFormato') }} />
                  </FormaAccion>
                </li>
              ))}
            </ul>
          )}
        </Disclosure>
      )}
      <p className="rv-doc__pie">
        <Icono icono={TriangleAlert} tam={14} />
        {tr('cartaPorte.documentos.vista.elArchivoLoAbre')}
      </p>
    </Tarjeta>
  );
}
