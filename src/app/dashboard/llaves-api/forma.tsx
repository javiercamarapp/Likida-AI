'use client';

import { useState, useActionState } from 'react';
import { Campo, CampoOpciones } from '@/app/admin/bo/campos';
import { Confirmar } from '@/app/ui-proto/capas';
import { Boton } from '@/app/ui-proto/piezas';
// SOLO TIPOS de `llave-api-escritura.ts`: ese módulo importa `supabaseAdmin`,
// que no puede acabar en el bundle del navegador. El catálogo de áreas viaja
// como PROP desde la página, igual que `MODOS_TARIFA` en /dashboard/clientes.
import type { OpcionArea } from '@/lib/auth/llave-api-escritura';
import './llaves-api.css';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';
import { rico } from '@/lib/i18n/rico';

/** El resultado del alta trae el SECRETO — es el único momento en que existe
 *  fuera de la base (y en la base solo vive su hash). */
export type ResultadoForma =
  | { ok: true; mensaje: string; secreto?: { enClaro: string; prefijo: string } }
  | { ok: false; error: string }
  | null;
export type AccionForma = (previo: ResultadoForma, fd: FormData) => Promise<ResultadoForma>;

/** El error del servidor, VERBATIM. */
function AvisoError({ error }: { error: string }) {
  return <p className="badge b-critico lla-error" role="alert">{error}</p>;
}

/**
 * EL SECRETO, UNA VEZ. Este bloque es la única pantalla del producto donde la
 * llave completa existe: al recargar, navegar o emitir otra, se fue — en la
 * base solo queda su huella (SHA-256), y no hay endpoint que la devuelva.
 */
export function SecretoUnaVez({ enClaro }: { enClaro: string }) {
  const { t } = useT('resto', restoEs);
  const [copiado, setCopiado] = useState(false);

  function copiar() {
    void navigator.clipboard.writeText(enClaro).then(() => {
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1500);
    });
  }

  return (
    <div className="card soft mb" role="status"><div className="card-b">
      <b>{t('llaves.guardala_ahora_no_se_puede_volver')}</b>
      <div className="lla-clave">
        {/* Se parte y no se trunca: si el copiado falla, que al menos se pueda leer y transcribir completa. */}
        <code>{enClaro}</code>
        <Boton tam="sm" icono={copiado ? 'checkc' : 'doc'} onClick={copiar}>{copiado ? t('llaves.copiada') : t('llaves.copiar')}</Boton>
      </div>
      <p className="muted sm">{rico(t('llaves.se_manda_en_cada_peticion_como'), { e0: (c) => <code>{c}</code> })}</p>
    </div></div>
  );
}

/**
 * El alta. Tras emitir, el resultado ENSEÑA el secreto una vez (arriba); el
 * renglón nuevo de la lista solo trae la pista.
 */
export function FormaEmision({ estado, despachar, idForma, areas, vigencias, vigenciaDefault }: {
  /** El estado y el envío los lleva el cajón (`CajonEmitirLlave`): el botón de emitir vive en el PIE del cajón y apunta a esta forma con `form=`. */
  estado: ResultadoForma;
  despachar: (fd: FormData) => void;
  idForma: string;
  areas: ReadonlyArray<OpcionArea>;
  /** SEG-8: cuánto vale la llave. Como PROP, igual que las áreas — este
   *  componente no puede importar del módulo que arrastra `supabaseAdmin`. */
  vigencias: ReadonlyArray<{ valor: string; rotulo: string }>;
  vigenciaDefault: string;
}) {
  const { t } = useT('resto', restoEs);

  return (
    <>
      {estado?.ok && estado.secreto && <SecretoUnaVez enClaro={estado.secreto.enClaro} />}
      {estado?.ok && <p className="muted sm mb">{estado.mensaje}</p>}

      <form id={idForma} action={despachar}>
        <Campo etiqueta={t('llaves.para_que_sistema_es')} name="nombre" required maxLength={80}
          placeholder={t('llaves.tms_propio_tablero_de_tableau')} ayuda={t('llaves.el_nombre_es_lo_que_te')} />
        <CampoOpciones etiqueta={t('llaves.area_que_puede_leer')} name="area" defaultValue={areas[0]?.valor}
          ayuda={t('llaves.cada_area_alcanza_tambien_las_de', { areas: areas.map((a) => `${a.rotulo}: ${a.detalle}`).join(' ') })}>
          {areas.map((a) => <option key={a.valor} value={a.valor}>{a.rotulo}</option>)}
        </CampoOpciones>
        <CampoOpciones etiqueta={t('llaves.hasta_cuando_vale')} name="vigencia" defaultValue={vigenciaDefault} ayuda={t('llaves.pasada_esa_fecha_la_llave_deja')}>
          {vigencias.map((v) => <option key={v.valor} value={v.valor}>{v.rotulo}</option>)}
        </CampoOpciones>
        {estado && !estado.ok && <AvisoError error={estado.error} />}
      </form>
    </>
  );
}

/** Revocar, siempre con confirmación (el diálogo del sistema, nunca `confirm()`): dice qué llave y qué deja de funcionar. */
export function FormaRevocar({ accion, id, nombre }: {
  accion: AccionForma;
  id: string;
  nombre: string;
}) {
  const { t } = useT('resto', restoEs);
  const [estado, despachar, pendiente] = useActionState(accion, null);
  const [abierto, setAbierto] = useState(false);

  return (
    <form action={despachar}>
      <input type="hidden" name="id" value={id} />
      <Boton variante="d" tam="sm" disabled={pendiente} aria-haspopup="dialog" onClick={() => setAbierto(true)}>{t('llaves.revocar')}</Boton>
      <Confirmar abierto={abierto} titulo={t('llaves.revocar_la_llave', { nombre })} descripcion={t('llaves.el_sistema_que_use_esta_llave')}
        etiquetaConfirmar={t('llaves.si_revocar_esta_llave')} tipoConfirmar="submit" onConfirmar={() => setAbierto(false)} onCancelar={() => setAbierto(false)} />
      {estado && !estado.ok && <AvisoError error={estado.error} />}
    </form>
  );
}
