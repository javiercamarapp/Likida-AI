import type { Metadata } from 'next';
import { Boton, BotonEnlace, EncabezadoPagina, Insignia, Pestanas, Pila, Rejilla, SinDato, Tarjeta } from '@/app/ui-proto/piezas';
import { AvisoResultado } from '@/app/admin/ui/aviso-resultado';
import { estadoMfa } from '@/lib/auth/mfa';
import { supabaseServer } from '@/lib/supabase/server';
import { CampoIdioma } from '@/app/dashboard/mi-perfil/piezas-perfil';
import { pestanasPerfilAdmin } from '@/app/dashboard/mi-perfil/pestanas';
import { getT } from '@/lib/i18n/servidor';
import { requireSuperadmin } from '@/lib/auth/guard';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import { ROL_LABEL, type RolAppUser } from '@/lib/auth/provisionar';
import AvatarUploader from './avatar-uploader';
import { descartarAvataresViejos } from '@/lib/perfil/avatar_huerfanos';
import '@/app/dashboard/cuenta.css';

export const dynamic = 'force-dynamic';

/** Tipos de imagen que el bucket acepta. Un `.svg` puede traer script
 *  adentro y el bucket `avatares` es PÚBLICO — servirlo desde nuestro
 *  dominio sería XSS almacenado, así que no entra. MISMA lista y MISMO
 *  tope que `dashboard/mi-perfil/page.tsx` (auditoría 13, seguridad,
 *  MEDIO): esta ruta —la del superadmin, no la del cliente— nació sin
 *  esta puerta, aunque el hermano correcto ya la tenía documentada con
 *  esta misma razón. Sin ella, subir aquí no validaba tipo ni peso: un
 *  `.svg` renombrado o un archivo de varios MB entraban igual al bucket
 *  público. */
const TIPOS = new Set(['image/jpeg', 'image/png', 'image/webp']);
const TOPE_BYTES = 2 * 1024 * 1024;

/**
 * Editable de verdad — nombre y foto de perfil escriben a `app_user`
 * (0046_perfil_avatar.sql), no son un formulario decorativo. Correo y rol
 * se muestran pero NO son editables aquí: el correo está ligado a la
 * cuenta de Supabase Auth (cambiarlo es un flujo de verificación aparte,
 * no un campo de texto) y el rol lo asigna otro superadmin, no uno mismo.
 * Mismo patrón que `usuarios/nuevo/page.tsx`: Server Action inline,
 * gateada por `requireSuperadmin()` otra vez adentro, `supabaseAdmin()`
 * para la escritura (no hay policy de UPDATE en `app_user` para "yo
 * mismo" — añadir una para este único caso no vale más que reusar el
 * mismo patrón ya probado del resto del repo).
 */
export default async function MiPerfilPage({
  searchParams,
}: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireSuperadmin();
  const sp = await searchParams;
  const { t, idioma } = await getT('resto');
  const { t: ts } = await getT('admin_sistema');
  const admin = supabaseAdmin();
  const { data: fila, error: errFila } = await admin.from('app_user').select('email').eq('id', s.userId).maybeSingle();
  // El segundo factor se inscribe, verifica y quita en UN solo lugar (/dashboard/mi-perfil, que es a donde rebota la puerta de la
  // consola); aquí siempre está su estado y su entrada.
  const mfa = await estadoMfa(await supabaseServer());

  async function actualizarNombre(formData: FormData) {
    'use server';
    const { userId } = await requireSuperadmin();
    const nombre = String(formData.get('nombre') ?? '').trim();
    if (!nombre) redirect('/admin/mi-perfil?error=nombre');
    // ADM-14 (auditoría 24, MEDIO): el `error` de este update se
    // descartaba — "Guardado" salía SIEMPRE, aunque la escritura fallara.
    // Viola "fallar cerrado y decirlo": un guardado que no guardó es peor
    // que uno que dice que falló.
    const { error } = await supabaseAdmin().from('app_user').update({ nombre }).eq('id', userId);
    if (error) redirect('/admin/mi-perfil?error=nombre_guardar');
    redirect('/admin/mi-perfil?ok=nombre');
  }

  async function subirAvatar(formData: FormData) {
    'use server';
    const { userId } = await requireSuperadmin();
    const archivo = formData.get('avatar');
    if (!(archivo instanceof File) || archivo.size === 0) redirect('/admin/mi-perfil?error=avatar');
    // TIPO y PESO, antes de tocar storage — mismo candado que
    // dashboard/mi-perfil/page.tsx. `archivo.type` lo declara el navegador
    // y es del cliente, pero decidir la extensión CON ÉL (y no con el
    // nombre del archivo) es lo que impide que un `.svg` renombrado a
    // `.png` decida cómo se sirve luego.
    if (!TIPOS.has(archivo.type)) redirect('/admin/mi-perfil?error=tipo');
    if (archivo.size > TOPE_BYTES) redirect('/admin/mi-perfil?error=peso');
    const admin2 = supabaseAdmin();
    const ext = archivo.type === 'image/png' ? 'png' : archivo.type === 'image/webp' ? 'webp' : 'jpg';
    const ruta = `${userId}/avatar.${ext}`;
    const { error } = await admin2.storage.from('avatares').upload(ruta, archivo, { upsert: true, contentType: archivo.type });
    if (error) redirect('/admin/mi-perfil?error=avatar');
    const { data: pub } = admin2.storage.from('avatares').getPublicUrl(ruta);
    // `?t=` para reventar el caché del navegador — la ruta pública es
    // siempre la misma (mismo userId, mismo nombre de archivo), así que
    // sin esto el navegador podría seguir mostrando la foto vieja.
    //
    // ADM-14: este segundo `error` también se descartaba — el archivo ya
    // subió a Storage, pero si ESTA escritura falla, `app_user.avatar_url`
    // se queda apuntando a la foto VIEJA mientras la pantalla dice
    // "Foto de perfil actualizada."
    const { error: errAvatar } = await admin2.from('app_user').update({ avatar_url: `${pub.publicUrl}?t=${Date.now()}` }).eq('id', userId);
    if (errAvatar) redirect('/admin/mi-perfil?error=avatar_guardar');
    // A37-S07-06: el bucket es público; si cambió la extensión, el avatar anterior
    // quedaría servido sin referencia. Se retira SOLO tras guardar el nuevo.
    await descartarAvataresViejos(admin2, userId, ext);
    redirect('/admin/mi-perfil?ok=avatar');
  }

  const mensajeError = sp.error === 'avatar' ? ts('mi_perfil.error_avatar')
    : sp.error === 'tipo' ? ts('mi_perfil.error_tipo')
      : sp.error === 'peso' ? ts('mi_perfil.error_peso')
        : sp.error === 'avatar_guardar' ? ts('mi_perfil.error_avatar_guardar')
          : sp.error === 'nombre_guardar' ? ts('mi_perfil.error_nombre_guardar')
            : ts('mi_perfil.error_nombre_vacio');

  return (
    <>
      <EncabezadoPagina titulo={t('cta.pf.titulo')} sub={t('cta.pf.sub')} />
      <Pestanas etiqueta={t('cta.pf.secciones')} items={pestanasPerfilAdmin(t, '/admin/mi-perfil')} />
      {sp.ok ? <div className="cta-aviso"><AvisoResultado estado={{ ok: true, mensaje: sp.ok === 'avatar' ? ts('mi_perfil.ok_avatar') : ts('mi_perfil.ok_nombre') }} /></div> : null}
      {sp.error ? <div className="cta-aviso"><AvisoResultado estado={{ ok: false, error: mensajeError }} /></div> : null}
      <Rejilla cols="g2">
        <Tarjeta titulo={t('cta.pf.datos')}>
          <AvatarUploader nombre={s.nombre ?? t('cta.pf.tu')} avatarUrl={s.avatarUrl} accion={subirAvatar} />
          <form action={actualizarNombre}>
            <div className="frow">
              <div className="fld">
                <label htmlFor="perfil-nombre">{t('llaves.nombre')}</label>
                <input className="inp" id="perfil-nombre" name="nombre" defaultValue={s.nombre ?? ''} required maxLength={80} autoComplete="name" />
              </div>
              <CampoIdioma actual={idioma} etiqueta={t('cta.pf.idioma')} fallo={t('cta.pf.idioma_fallo')} />
            </div>
            <div className="fld">
              <label htmlFor="perfil-correo">{t('cta.pf.correo')}</label>
              <input className="inp" id="perfil-correo" value={errFila ? t('cfg.no_se_pudo_leer') : (fila?.email as string) ?? t('cta.sin_dato')} disabled readOnly />
            </div>
            <div className="row">
              <Boton type="submit" variante="p">{t('cta.pf.guardar')}</Boton>
              <span className="muted sm">{t('cta.pf.rol', { rol: ROL_LABEL[s.rol as RolAppUser] ?? s.rol })}</span>
            </div>
          </form>
        </Tarjeta>
        <Pila>
          <Tarjeta titulo={t('cta.pf.dos')}>
            <div className="row cta-fijo">
              <span className="sp"><b>{t('cta.pf.app')}</b><div className="muted">{t('cta.pf.app_sub_admin')}</div></span>
              {!mfa.legible ? <SinDato texto={t('cta.sin_dato')} />
                : <Insignia tono={mfa.inscrito ? 'ok' : 'alerta'}>{mfa.inscrito ? t('cta.eq.dos_activa') : t('cta.eq.dos_sin')}</Insignia>}
            </div>
            <div className="row cta-arriba">
              {mfa.legible && !mfa.inscrito
                ? <BotonEnlace href="/dashboard/mi-perfil?mfa=inscribir" variante="p">{t('cta.pf.activar')}</BotonEnlace>
                : <BotonEnlace href="/dashboard/mi-perfil">{t('cta.pf.administrar')}</BotonEnlace>}
            </div>
          </Tarjeta>
          <Tarjeta titulo={t('cta.pf.sesiones')}>
            <p className="muted">{t('cta.pf.sesiones_desc')}</p>
            <div className="row cta-arriba"><BotonEnlace href="/dashboard/mi-perfil#sesiones">{t('cta.pf.cerrar_todas')}</BotonEnlace></div>
          </Tarjeta>
        </Pila>
      </Rejilla>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('resto');
  return { title: t('cta.pf.titulo') };
}
