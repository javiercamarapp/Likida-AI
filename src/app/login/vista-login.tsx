import type { ReactNode } from 'react';
import Link from 'next/link';
import { Icono } from '../ui-proto/iconos';
import { BotonEnvio } from './boton-envio';
import { Casillas } from './casillas';
import { CampoCorreo } from './campo-correo';
import { SelectorIdiomaLogin } from './selector-idioma';
import { TurnstileWidget } from './turnstile-widget';
import { login as loginEs } from '@/lib/i18n/es/login';
import { crearTraductor, type Traductor } from '@/lib/i18n/traducir';
import type { DiccionarioDe } from '@/lib/i18n/catalogo';

type TraductorLogin = Traductor<DiccionarioDe<'login'>>;
/** El traductor en español: lo que dice /login sin idioma elegido (y lo que usan las pruebas que recorren `VistaLogin`). */
const TRADUCTOR_ES: TraductorLogin = crearTraductor<DiccionarioDe<'login'>>('es', loginEs, loginEs);

const MOTIVOS_ERROR = ['caducado', 'caducado_reciente', 'navegador', 'codigo', 'clave'] as const;
/** Los estados en los que ofrecer el código de 6 dígitos: se acaba de pedir un correo, o el enlace falló por usado/otro navegador. */
const MOTIVOS_CON_CODIGO: readonly string[] = ['caducado', 'caducado_reciente', 'navegador', 'codigo'];
/** El texto del motivo de fallo (`?error=…`): el parámetro desconocido o `1` cae al mensaje genérico, como `mensajeDeError`. */
function textoDeError(parametro: string, t: TraductorLogin['t']): string {
  const motivo = (MOTIVOS_ERROR as readonly string[]).includes(parametro) ? (parametro as (typeof MOTIVOS_ERROR)[number]) : 'generico';
  return t(`error.${motivo}`);
}

/**
 * Presentación de /login: la pantalla «Acceso» del prototipo 01 · Base (formulario a la izquierda, panel oscuro a la derecha; bajo
 * 860 px solo el formulario). Es solo marcado y sin hooks: la lógica de autenticación (límites por IP y por cuenta,
 * `shouldCreateUser:false`, respuesta idéntica en texto y en tiempo, destinos permitidos) vive en `page.tsx` y llega como server actions.
 */
export type PropsVistaLogin = {
  next: string;
  enviado: boolean;
  reenviado: boolean;
  error?: string;
  entrarConGoogle: (formData: FormData) => void | Promise<void>;
  entrarConEmail: (formData: FormData) => void | Promise<void>;
  /** Entrar con el código de 6 dígitos del correo (cualquier navegador). Sin ella, el bloque no se pinta. */
  entrarConCodigo?: (formData: FormData) => void | Promise<void>;
  /** Entrar con la contraseña creada en Mi perfil. Sin ella, el cambio de método no se ofrece. */
  entrarConClave?: (formData: FormData) => void | Promise<void>;
  /** `?metodo=contrasena`: la pantalla pide correo y contraseña en vez de mandar el enlace. */
  conClave?: boolean;
  /** El traductor del namespace `login` (la página lo arma en el servidor con `getT`). Sin él, español. */
  tr?: TraductorLogin;
};

function IconoGoogle(): ReactNode {
  return (
    <svg width="17" height="17" viewBox="0 0 18 18" aria-hidden="true">
      <path className="login-g-azul" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.71-1.57 2.68-3.89 2.68-6.62z" />
      <path className="login-g-verde" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.81.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
      <path className="login-g-amarillo" d="M3.97 10.72a5.41 5.41 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z" />
      <path className="login-g-rojo" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.47.9 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
    </svg>
  );
}

function Separador({ texto }: { texto: string }) {
  return <div className="row login-o"><hr />{texto}<hr /></div>;
}

export function VistaLogin({ next, enviado, reenviado, error, entrarConGoogle, entrarConEmail, entrarConCodigo, entrarConClave, conClave: pideClave = false, tr = TRADUCTOR_ES }: PropsVistaLogin) {
  const { t } = tr;
  const conCodigo = !!entrarConCodigo && (enviado || (error !== undefined && MOTIVOS_CON_CODIGO.includes(error)));
  const conClave = pideClave && !!entrarConClave && !conCodigo;
  const siguiente = `/login?next=${encodeURIComponent(next)}`;
  // El aviso legal lleva dos enlaces: la frase completa es UNA clave con `{terminos}` y `{privacidad}`, y aquí solo se parte donde están.
  const piezasLegal = t('pie.aceptas').split(/(\{terminos\}|\{privacidad\})/);
  return (
    <main className="sk-app login" lang={tr.idioma === 'es' ? undefined : tr.idioma}>
      <section className="login-f">
        {/* eslint-disable-next-line @next/next/no-img-element -- SVG local de la marca, sin optimización que hacer */}
        <img className="login-logo" src="/brand/likida-logo-horizontal-positivo.svg" alt="Likida" width={127} height={26} />
        <h1>{conCodigo ? t('codigo.titulo') : t('titulo')}</h1>
        <p className="muted login-sub">{enviado ? t('enviado.detalle') : conCodigo ? t('codigo.detalle') : conClave ? t('clave.intro') : t('intro')}</p>

        {/* `role="alert"` y texto por motivo: un enlace usado o caducado no dice «intenta otra vez». Habla del estado del ENLACE,
            nunca de la cuenta (sin oráculo de enumeración). */}
        {error && (
          <div className="login-aviso" data-tipo="error" role="alert">
            <Icono nombre="alert" />
            <p>{textoDeError(error, t)}</p>
          </div>
        )}
        <div role="status">
          {enviado && (
            <>
              <div className="login-aviso" data-tipo="enviado">
                <Icono nombre="mail" />
                <div>
                  <p><b>{reenviado ? t('reenviado.titulo') : t('enviado.titulo')}</b></p>
                  {reenviado && <p>{t('reenviado.detalle')}</p>}
                  <p className="muted sm">{t('enviado.nota')}</p>
                </div>
              </div>
            </>
          )}
        </div>

        {/* UN solo campo Correo. Con código a la vista, el mismo formulario lleva las dos salidas: entrar con el código y, bajo la raya,
            reenviar el enlace a ese correo (`formAction`: funciona también sin JavaScript). */}
        <form action={conCodigo ? entrarConCodigo : conClave ? entrarConClave : entrarConEmail} aria-label={conCodigo ? t('codigo.resumen') : conClave ? t('clave.formulario') : t('correo.formulario')}>
          <input type="hidden" name="next" value={next} />
          <div className="fld login-correo">
            <label htmlFor="login-email">{t('correo.etiqueta')}</label>
            <CampoCorreo id="login-email" placeholder={t('correo.placeholder')} />
            {/* A la vista en el renglón de la etiqueta y después del campo al tabular. Es un enlace: funciona sin JavaScript y conserva el correo escrito. */}
            {entrarConClave && !conCodigo && (
              <Link className="login-metodo" href={conClave ? siguiente : `${siguiente}&metodo=contrasena`} replace scroll={false} prefetch={false}>
                {conClave ? t('clave.con_enlace') : t('clave.con_clave')}
              </Link>
            )}
          </div>
          {conClave && (
            <div className="fld">
              <label htmlFor="login-clave">{t('clave.etiqueta')}</label>
              <input className="inp" id="login-clave" name="clave" type="password" required maxLength={200} autoComplete="current-password" />
            </div>
          )}
          {conCodigo && (
            <>
              <div className="fld">
                <label htmlFor="login-codigo">{t('codigo.etiqueta')}</label>
                <Casillas id="login-codigo" />
              </div>
              <BotonEnvio variante="p" reposo={t('codigo.reposo')} enVuelo={t('codigo.enVuelo')} />
              <Separador texto={t('separador')} />
            </>
          )}
          <TurnstileWidget />
          {conCodigo
            ? <BotonEnvio variante="s" icono={<Icono nombre="mail" />} accion={entrarConEmail} valida="email" reposo={t('correo.reenviar')} enVuelo={t('correo.enVuelo')} />
            : conClave ? <BotonEnvio variante="p" reposo={t('codigo.reposo')} enVuelo={t('codigo.enVuelo')} />
            : <BotonEnvio variante="p" icono={<Icono nombre="mail" />} reposo={t('correo.reposo')} enVuelo={t('correo.enVuelo')} />}
        </form>

        {!conCodigo && <Separador texto={t('separador')} />}
        <form action={entrarConGoogle} className={conCodigo ? 'login-google' : undefined}>
          <input type="hidden" name="next" value={next} />
          <BotonEnvio variante="s" reposo={t('google.reposo')} enVuelo={t('google.enVuelo')} icono={<IconoGoogle />} />
        </form>

        <p className="muted sm login-pie">
          {t('alta.pregunta')} {t('alta.accion')}{' '}
          {piezasLegal.map((pieza, i) => (pieza === '{terminos}'
            ? <a key={i} href="/terminos">{t('pie.terminos')}</a>
            : pieza === '{privacidad}' ? <a key={i} href="/privacidad">{t('pie.privacidad')}</a> : pieza))}
        </p>
        <SelectorIdiomaLogin activo={tr.idioma} etiqueta={t('idioma.titulo')} noDisponible={t('idioma.pronto')} />
      </section>

      <aside className="login-d" aria-label={t('historia.aria')}>
        {/* eslint-disable-next-line @next/next/no-img-element -- SVG local de la marca, sin optimización que hacer */}
        <img src="/brand/likida-simbolo-negativo.svg" alt="" width={54} height={54} className="login-simbolo" />
        <h2>{t('historia.titulo')}</h2>
        <ul>
          <li><Icono nombre="receipt" /><span>{t('historia.liquidaciones')}</span></li>
          <li><Icono nombre="toll" /><span>{t('historia.casetas')}</span></li>
          <li><Icono nombre="wa" /><span>{t('historia.comprobantes')}</span></li>
        </ul>
      </aside>
    </main>
  );
}
