'use client';

import { useRef, useState } from 'react';
import { useActionState } from 'react';
import { fechaHoraMx } from '@/lib/formato';
import { Icono, type NombreIcono } from '@/app/ui-proto/iconos';
import { Boton, ChipBoton, Insignia } from '@/app/ui-proto/piezas';
import { Campo, CampoArea, RespuestaBo, type ResultadoBo } from '../../../bo/campos';
// De `insumos_tipos.ts`, NUNCA de `insumos.ts`: ese módulo importa
// `supabaseAdmin` (usa `node:async_hooks`), y este archivo es 'use client' —
// importar un VALOR desde ahí arrastra ese módulo entero al bundle del
// navegador y revienta el build ("UnhandledSchemeError: node:async_hooks").
import { TIPOS_ARCHIVO as TIPOS_ARCHIVO_LISTA, type InsumoAgente, type TipoInsumo } from '@/lib/likida/agentes/insumos_tipos';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';

type AccionInsumo = (previo: ResultadoBo, fd: FormData) => Promise<ResultadoBo>;

const ICONO_TIPO: Record<TipoInsumo, NombreIcono> = { documento: 'doc', imagen: 'eye', video: 'live', link: 'arrow', texto: 'chat' };

const rotuloTipo = (t: TSistema = T_SISTEMA_ES): Record<TipoInsumo, string> => ({
  documento: t('agentes_insumos_zona_insumos.documento'), imagen: t('agentes_insumos_zona_insumos.imagen'), video: t('agentes_insumos_zona_insumos.video'), link: t('agentes_insumos_zona_insumos.link'), texto: t('agentes_insumos_zona_insumos.idea_texto_libre'),
});

const ACEPTA_POR_TIPO: Record<'documento' | 'imagen' | 'video', string> = {
  documento: '.pdf,.csv,.xls,.xlsx,.doc,.docx',
  imagen: 'image/jpeg,image/png,image/webp',
  video: 'video/mp4,video/quicktime,video/webm',
};

const TIPOS_ARCHIVO = new Set<TipoInsumo>(TIPOS_ARCHIVO_LISTA);

/**
 * El formulario de la zona de arrastrar-y-soltar — tipificado a lo que ESTE
 * agente acepta (`tiposAceptados`, resuelto en el servidor por
 * `tiposAceptadosPorAgente`). Un tipo de archivo (documento/imagen/video)
 * dispara el sub-formulario de Storage; link/texto disparan el de
 * contenido en la propia fila. Nunca los dos formularios envían a la vez:
 * uno solo está montado según el tipo elegido.
 */
export function FormularioInsumo({
  tiposAceptados, accionArchivo, accionTexto,
}: {
  tiposAceptados: TipoInsumo[];
  accionArchivo: AccionInsumo;
  accionTexto: AccionInsumo;
}) {
  const { t } = useT('admin_sistema', admin_sistemaEs);
  const [tipo, setTipo] = useState<TipoInsumo>(tiposAceptados[0] ?? 'texto');

  return (
    <div>
      <div className="row chips mb" role="group" aria-label={t('agentes_insumos_zona_insumos.tipo_de_insumo')}>
        {tiposAceptados.map((tp) => (
          <ChipBoton key={tp} aria-pressed={tp === tipo} className={tp === tipo ? 'on' : undefined} onClick={() => setTipo(tp)}>{rotuloTipo(t)[tp]}</ChipBoton>
        ))}
      </div>

      {TIPOS_ARCHIVO.has(tipo)
        ? <FormaArchivo key={tipo} tipo={tipo as 'documento' | 'imagen' | 'video'} accion={accionArchivo} />
        : <FormaTexto key={tipo} tipo={tipo as 'link' | 'texto'} accion={accionTexto} />}
    </div>
  );
}

function FormaArchivo({ tipo, accion }: { tipo: 'documento' | 'imagen' | 'video'; accion: AccionInsumo }) {
  const { t } = useT('admin_sistema', admin_sistemaEs);
  const [estado, enviar, pendiente] = useActionState<ResultadoBo, FormData>(accion, null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [nombreArchivo, setNombreArchivo] = useState<string | null>(null);
  const [arrastrando, setArrastrando] = useState(false);

  function tomarArchivo(archivo: File | undefined) {
    if (!archivo || !inputRef.current) return;
    const dt = new DataTransfer();
    dt.items.add(archivo);
    inputRef.current.files = dt.files;
    setNombreArchivo(archivo.name);
  }

  return (
    <form action={enviar}>
      <input type="hidden" name="tipo" value={tipo} />
      {/* Una etiqueta con el campo de archivo real dentro: se abre con clic y también con el teclado. */}
      <label
        onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
        onDragLeave={() => setArrastrando(false)}
        onDrop={(e) => {
          e.preventDefault();
          setArrastrando(false);
          tomarArchivo(e.dataTransfer.files?.[0]);
        }}
        className={arrastrando ? 'ins-zona ins-zona--sobre' : 'ins-zona'}
      >
        <Icono nombre="up" />
        <span>{nombreArchivo ?? t('agentes_insumos_zona_insumos.arrastra_un_aqui_o_haz_click', { rotuloTipo: rotuloTipo(t)[tipo].toLowerCase() })}</span>
        <input
          ref={inputRef}
          type="file"
          name="archivo"
          accept={ACEPTA_POR_TIPO[tipo]}
          className="sr"
          onChange={(e) => setNombreArchivo(e.target.files?.[0]?.name ?? null)}
        />
      </label>
      <Campo name="titulo" required etiqueta={t('agentes_insumos_zona_insumos.titulo_del_insumo_que_es_esto')} />
      <Boton type="submit" variante="p" disabled={pendiente}>
        {pendiente ? t('agentes_insumos_zona_insumos.subiendo') : t('agentes_insumos_zona_insumos.agregar_insumo')}
      </Boton>
      <RespuestaBo estado={estado} />
    </form>
  );
}

function FormaTexto({ tipo, accion }: { tipo: 'link' | 'texto'; accion: AccionInsumo }) {
  const { t } = useT('admin_sistema', admin_sistemaEs);
  const [estado, enviar, pendiente] = useActionState<ResultadoBo, FormData>(accion, null);
  return (
    <form action={enviar}>
      <input type="hidden" name="tipo" value={tipo} />
      <Campo name="titulo" required etiqueta={t('agentes_insumos_zona_insumos.titulo_del_insumo')} />
      {tipo === 'link'
        ? <Campo name="contenido" required type="url" etiqueta={rotuloTipo(t).link} placeholder="https://…" />
        : <CampoArea name="contenido" required rows={4} etiqueta={t('agentes_insumos_zona_insumos.la_idea_en_tus_palabras_el')} />}
      <Boton type="submit" variante="p" disabled={pendiente}>
        {pendiente ? t('agentes_insumos_zona_insumos.guardando') : t('agentes_insumos_zona_insumos.agregar_insumo')}
      </Boton>
      <RespuestaBo estado={estado} />
    </form>
  );
}

/** "Qué le has dado, qué usó, qué aprendió de eso" — la frase del plan,
 *  literal. `Procesado` con su resumen cuando el agente ya lo consumió;
 *  `Pendiente` mientras espera la siguiente corrida. */
export function ListaInsumos({ insumos }: { insumos: Array<InsumoAgente & { url: string | null }> }) {
  const { t, idioma } = useT('admin_sistema', admin_sistemaEs);
  return (
    <div role="list">
      {insumos.map((i) => (
        <div key={i.id} role="listitem" className="ins-item">
          <div className="row">
            <Icono nombre={ICONO_TIPO[i.tipo]} />
            <b className="sp">{i.titulo}</b>
            {i.url ? <a href={i.url} target="_blank" rel="noreferrer">{t('agentes_insumos_zona_insumos.ver')}</a> : null}
            <Insignia tono={i.procesadoEn ? 'ok' : 'gris'}>{i.procesadoEn ? t('agentes_insumos_zona_insumos.procesado') : t('trust_safety.pendiente')}</Insignia>
          </div>
          <p className="muted sm">
            {t('agentes_insumos_zona_insumos.subido', { fechaHoraMx: fechaHoraMx(i.subidoEn, idioma) })}
            {i.tipo === 'link' && i.contenidoTexto ? <> · <a href={i.contenidoTexto} target="_blank" rel="noreferrer">{i.contenidoTexto}</a></> : null}
            {i.tipo === 'texto' && i.contenidoTexto ? <> · {i.contenidoTexto.slice(0, 140)}{i.contenidoTexto.length > 140 ? '…' : ''}</> : null}
          </p>
          {i.resumenUso ? <p className="sm"><b>{t('agentes_insumos_zona_insumos.que_uso_el_agente')}</b> {i.resumenUso}</p> : null}
        </div>
      ))}
    </div>
  );
}
