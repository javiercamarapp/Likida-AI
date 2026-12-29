'use client';

import { useActionState, useId, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { Cajon, Modal } from '@/app/ui-proto/capas';
import { Boton, EncabezadoPagina, Insignia, SinDato, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { inicialesDe } from '@/app/ui-proto/marco/tipos';
import { AvisoResultado, type ResultadoUI } from '@/app/admin/ui/aviso-resultado';
import { BotonConfirmar } from '@/app/admin/ui/confirmar';
// SOLO TIPOS de `lib`: el catálogo de roles viaja como prop desde la página, para no atar este bundle al árbol de `invitar.ts`.
import type { OpcionRol } from '@/lib/auth/invitar';
import type { IntegracionViva } from '@/lib/auth/revocacion';
import { fechaHoraMx } from '@/lib/formato';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';

// ═══════════════════════════════════════════════════════════════════════════
// EQUIPO Y USUARIOS del prototipo (`core/pages/equipo.js`): tabla de personas, «Qué puede hacer cada rol», invitar en un modal y la
// ficha de cada persona en un cajón. La usan `/dashboard/usuarios` (una flota) y `/admin/equipo` (Likida y todas las flotas): cambian
// las acciones de servidor que reciben, que vuelven a comprobar rol, flota y segundo factor ADENTRO.
// ═══════════════════════════════════════════════════════════════════════════

/** Una server action de formulario del panel, con cualquiera de las formas de resultado que ya existen. */
export type AccionEquipo = (previo: never, fd: FormData) => Promise<ResultadoUI>;

export interface PersonaEquipo {
  id: string;
  nombre: string | null;
  email: string;
  rol: string;
  rolNombre: string;
  /** Solo en la consola: de qué flota es (o «Likida»). */
  pertenece?: string;
  telefono?: string | null;
  /** `pendiente`: invitación que nadie ha usado; su `id` es el de la invitación, no el de una cuenta. */
  estado: 'activa' | 'baja' | 'sin_acceso' | 'pendiente';
  /** Fecha de la baja, ya con formato. */
  bajaDesde?: string | null;
  /** `null` = no se pudo leer (la pantalla dice «sin dato»). `ultimo: null` = medido: nunca ha entrado. */
  acceso: { ultimo: string | null; dosPasos: boolean | null } | null;
  esYo: boolean;
  /** Por qué esta cuenta no se administra aquí; sin texto, se administra. */
  bloqueo?: string | null;
  /** Personal de Likida: solo baja y reactivación, con sus propias acciones. */
  soloAcceso?: boolean;
}

export interface AccionesEquipo {
  invitar: AccionEquipo;
  cambiarRol: AccionEquipo;
  darDeBaja: AccionEquipo;
  reactivar: AccionEquipo;
  reenviarAcceso: AccionEquipo;
  cerrarSesiones: AccionEquipo;
  darDeBajaLikida?: AccionEquipo;
  reactivarLikida?: AccionEquipo;
  reenviarInvitacion?: AccionEquipo;
  cancelarInvitacion?: AccionEquipo;
}

type T = ReturnType<typeof useT<'resto'>>['t'];

function useAccion(accion: AccionEquipo) {
  return useActionState<ResultadoUI, FormData>(accion as unknown as (previo: ResultadoUI, fd: FormData) => Promise<ResultadoUI>, null);
}

function BotonEnviar({ children, variante = 's', form }: { children: ReactNode; variante?: 'p' | 's'; form?: string }) {
  const { pending } = useFormStatus();
  return <Boton type="submit" form={form} variante={variante} disabled={pending} aria-busy={pending || undefined}>{children}</Boton>;
}

function EstadoPersona({ p, t }: { p: PersonaEquipo; t: T }) {
  if (p.estado === 'baja') return <Insignia tono="gris">{t('cta.eq.baja')}</Insignia>;
  if (p.estado === 'pendiente') return <Insignia tono="alerta">{t('cta.eq.inv_pendiente')}</Insignia>;
  if (p.estado === 'sin_acceso') return <Insignia tono="critico">{t('cta.eq.sin_cuenta')}</Insignia>;
  return <Insignia tono="ok">{t('cta.eq.activa')}</Insignia>;
}

function DosPasos({ p, t }: { p: PersonaEquipo; t: T }) {
  if (!p.acceso || p.acceso.dosPasos === null) return <SinDato texto={t('cta.sin_dato')} />;
  return p.acceso.dosPasos ? <Insignia tono="ok">{t('cta.eq.dos_activa')}</Insignia> : <Insignia tono="alerta">{t('cta.eq.dos_sin')}</Insignia>;
}

function UltimoAcceso({ p, t }: { p: PersonaEquipo; t: T }) {
  if (!p.acceso) return <SinDato texto={t('cta.sin_dato')} />;
  return <>{p.acceso.ultimo ?? t('cta.eq.nunca')}</>;
}

export function Equipo({ titulo, sub, personas, acciones, puedeAdministrar, roles, rolesInvitar, flotas, avisoFlotas, flotaElegida, filtros, abrir }: {
  titulo: string;
  sub: string;
  /** `null` = lectura caída (no es un equipo vacío). */
  personas: PersonaEquipo[] | null;
  acciones: AccionesEquipo;
  /** `puedeAdministrar(rol)`: sin él la pantalla es de solo lectura. */
  puedeAdministrar: boolean;
  /** Los roles que se pueden asignar a una cuenta que ya existe. */
  roles: ReadonlyArray<OpcionRol>;
  /** Los que ofrece invitar (y los que se explican a la derecha). */
  rolesInvitar: ReadonlyArray<OpcionRol>;
  /** Solo en la consola: a qué flota entra la persona invitada. */
  flotas?: ReadonlyArray<{ id: string; nombre: string }>;
  /** Las flotas no se pudieron leer: el selector lo dice en vez de ofrecer una lista vacía. */
  avisoFlotas?: string;
  flotaElegida?: string;
  filtros?: ReactNode;
  /** `?abrir=<id>`: la ficha que se abre al llegar. */
  abrir?: string;
}) {
  const { t } = useT('resto', restoEs);
  const [invitando, setInvitando] = useState(false);
  const [ficha, setFicha] = useState<string | null>(abrir ?? null);
  const persona = personas?.find((p) => p.id === ficha) ?? null;
  const conFlota = !!flotas;

  return (
    <>
      <EncabezadoPagina titulo={titulo} sub={sub} acciones={puedeAdministrar && personas !== null ? (
        <Boton variante="p" icono="plus" aria-haspopup="dialog" onClick={() => setInvitando(true)}>{t('cta.eq.invitar')}</Boton>
      ) : null} />
      {filtros}
      <div className="grid g21 cta-equipo">
        <Tarjeta variante="flush" etiqueta={t('cta.eq.tabla')}>
          {personas === null ? (
            <div className="cta-vacio"><Vacio titulo={t('cta.sin_dato')} sub={t('cfg.no_se_pudo_cargar_el_equipo')} icono="users" /></div>
          ) : (
            <div className="tbl-w">
              <table className="tbl tbl-m tbl-auto" role="table" aria-label={t('cta.eq.tabla')}>
                <thead>
                  <tr>
                    <th scope="col">{t('cta.eq.persona')}</th><th scope="col">{t('cta.eq.rol')}</th>
                    <th scope="col">{t('cta.eq.dos_pasos')}</th><th scope="col">{t('cta.eq.ultimo')}</th><th scope="col">{t('cta.eq.estado')}</th>
                  </tr>
                </thead>
                <tbody>
                  {personas.length === 0 ? (
                    <tr><td colSpan={5}><Vacio titulo={t('cta.eq.vacio')} sub={t('cta.eq.vacio_sub')} icono="users" /></td></tr>
                  ) : personas.map((p) => (
                    // Toda la fila abre la ficha (como en el prototipo); con teclado se llega por el botón del nombre.
                    <tr key={p.id} role="row" data-href="" onClick={() => setFicha(p.id)}>
                      <td role="cell" className="m-t">
                        <div className="row cta-persona">
                          <span className="av" aria-hidden="true">{inicialesDe(p.nombre ?? p.email)}</span>
                          <div>
                            <Boton variante="g" className="cta-nombre" aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); setFicha(p.id); }}>
                              {p.nombre ?? p.email}
                            </Boton>{p.esYo ? <span className="muted sm"> {t('cta.eq.tu')}</span> : null}
                            <div className="muted sm">{p.nombre ? p.email : null}{p.pertenece ? `${p.nombre ? ' · ' : ''}${p.pertenece}` : null}</div>
                          </div>
                        </div>
                      </td>
                      <td role="cell" data-l={t('cta.eq.rol')}>{p.rolNombre}</td>
                      <td role="cell" data-l={t('cta.eq.dos_pasos')}><DosPasos p={p} t={t} /></td>
                      <td role="cell" className="w" data-l={t('cta.eq.ultimo')}><UltimoAcceso p={p} t={t} /></td>
                      <td role="cell" data-l={t('cta.eq.estado')}><EstadoPersona p={p} t={t} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Tarjeta>
        <Tarjeta titulo={t('cta.eq.que_puede')}>
          <div className="lista">
            {rolesInvitar.map((r) => (
              <div className="li" key={r.valor}><div className="sp"><div className="li-t">{r.rotulo}</div><div className="li-s">{r.detalle}</div></div></div>
            ))}
          </div>
        </Tarjeta>
      </div>

      {puedeAdministrar && personas !== null ? (
        <Invitar abierto={invitando} alCerrar={() => setInvitando(false)} accion={acciones.invitar} roles={rolesInvitar} t={t}
          flotas={conFlota ? flotas : undefined} avisoFlotas={avisoFlotas} flotaElegida={flotaElegida} />
      ) : null}
      {persona && persona.estado === 'pendiente' ? (
        <FichaInvitacion key={persona.id} p={persona} t={t} alCerrar={() => setFicha(null)} acciones={acciones} administra={puedeAdministrar} />
      ) : persona ? (
        // La llave remonta la ficha al cambiar de persona: así ningún aviso de una cuenta aparece en la de otra.
        <Ficha key={persona.id} p={persona} t={t} alCerrar={() => setFicha(null)} acciones={acciones} roles={roles} administra={puedeAdministrar} />
      ) : null}
    </>
  );
}

const SIN_CAPTURA = { email: '', nombre: '', telefono: '' };

function Invitar({ abierto, alCerrar, accion, roles, flotas, avisoFlotas, flotaElegida, t }: {
  abierto: boolean; alCerrar: () => void; accion: AccionEquipo; roles: ReadonlyArray<OpcionRol>;
  flotas?: ReadonlyArray<{ id: string; nombre: string }>; avisoFlotas?: string; flotaElegida?: string; t: T;
}) {
  const id = useId();
  const [estado, enviar, pendiente] = useAccion(accion);
  // Campos controlados: React vacía los no controlados al terminar la acción, y un rechazo no debe obligar a capturar todo otra vez.
  const [c, setC] = useState(SIN_CAPTURA);
  const [rol, setRol] = useState<string>(roles[0]?.valor ?? '');
  const [flota, setFlota] = useState(flotaElegida ?? '');
  const [visto, setVisto] = useState(estado);
  if (visto !== estado) { setVisto(estado); if (estado && estado.ok) setC(SIN_CAPTURA); }
  const poner = (k: keyof typeof SIN_CAPTURA) => (e: { target: { value: string } }) => setC((v) => ({ ...v, [k]: e.target.value }));
  return (
    <Modal abierto={abierto} alCerrar={alCerrar} titulo={t('cta.eq.invitar')} pie={(
      <>
        <Boton onClick={alCerrar}>{t('cta.cancelar')}</Boton>
        <Boton type="submit" form={`${id}-f`} variante="p" disabled={pendiente} aria-busy={pendiente || undefined}>{pendiente ? t('cta.enviando') : t('cta.eq.enviar')}</Boton>
      </>
    )}>
      <form id={`${id}-f`} action={enviar}>
        {flotas ? (
          <div className="fld">
            <label htmlFor={`${id}-t`}>{t('cta.eq.flota')}</label>
            <select className="sel" id={`${id}-t`} name="tenantId" required value={flota} onChange={(e) => setFlota(e.target.value)}>
              <option value="" disabled>{avisoFlotas ?? t('cta.eq.elige_flota')}</option>
              {flotas.map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>)}
            </select>
          </div>
        ) : null}
        <div className="fld">
          <label htmlFor={`${id}-c`}>{t('cta.correo')}</label>
          <input className="inp" id={`${id}-c`} name="email" type="email" required maxLength={160} placeholder="nombre@empresa.mx" value={c.email} onChange={poner('email')} />
        </div>
        <div className="fld">
          <label htmlFor={`${id}-r`}>{t('cta.eq.rol')}</label>
          <select className="sel" id={`${id}-r`} name="rol" required value={rol} onChange={(e) => setRol(e.target.value)} aria-describedby={`${id}-rd`}>
            {roles.map((r) => <option key={r.valor} value={r.valor}>{r.rotulo}</option>)}
          </select>
          <span className="muted sm" id={`${id}-rd`}>{roles.find((r) => r.valor === rol)?.detalle}</span>
        </div>
        <div className="frow">
          <div className="fld">
            <label htmlFor={`${id}-n`}>{t('cta.eq.nombre_op')}</label>
            <input className="inp" id={`${id}-n`} name="nombre" maxLength={120} value={c.nombre} onChange={poner('nombre')} />
          </div>
          <div className="fld">
            <label htmlFor={`${id}-w`}>{t('cta.eq.whatsapp_op')}</label>
            <input className="inp" id={`${id}-w`} name="telefono" maxLength={20} inputMode="tel" placeholder={t('cfg.10_digitos')} value={c.telefono} onChange={poner('telefono')} />
          </div>
        </div>
        <p className="muted sm">{t('cta.eq.invitar_nota')}</p>
        <AvisoResultado estado={estado} compacto />
      </form>
    </Modal>
  );
}

/** Las integraciones que la acción devolvió pendientes de decisión (`integracionesPorDecidir`); `null` si no hay nada que decidir. */
function porDecidir(estado: ResultadoUI): IntegracionViva[] | null {
  const l = (estado as { integraciones?: IntegracionViva[] } | null | undefined)?.integraciones;
  return Array.isArray(l) && l.length > 0 ? l : null;
}

/** La decisión explícita sobre lo que está en uso: nada viene marcado, y la confirmación manda qué lista se vio. */
export function DecidirIntegraciones({ lista, accion, campos, etiqueta, pendiente, t }: {
  lista: IntegracionViva[]; accion: (fd: FormData) => void; campos: ReactNode; etiqueta: string; pendiente: boolean; t: T;
}) {
  const nombre = (i: IntegracionViva) => (i.tipo === 'llave' ? t('cta.eq.int_llave', { nombre: i.nombre ?? '' }) : i.tipo === 'gps' ? t('cta.eq.int_gps') : t('cta.eq.int_buzon'));
  return (
    <form action={accion} className="mt" aria-label={t('cta.eq.int_titulo')}>
      {campos}
      <b>{t('cta.eq.int_titulo')}</b>
      <p className="muted sm">{t('cta.eq.int_nota')}</p>
      <div className="lista">
        {lista.map((i) => (
          <label className="li" key={i.id}>
            <input type="hidden" name="integracion_vista" value={i.id} />
            <input type="checkbox" name="integracion_cortar" value={i.id} />
            <span className="sp">
              <span className="li-t">{nombre(i)}</span>
              <span className="li-s"> {i.flota ? `${i.flota} · ` : ''}{i.ultimoUsoEn ? t('cta.eq.int_uso', { fecha: fechaHoraMx(i.ultimoUsoEn) }) : t('cta.eq.int_sin_uso')}</span>
            </span>
          </label>
        ))}
      </div>
      <Boton type="submit" variante="p" disabled={pendiente} aria-busy={pendiente || undefined}>{etiqueta}</Boton>
    </form>
  );
}

/** La ficha de una invitación pendiente. No dice si detrás hay cuenta: esta pantalla tampoco lo sabe. */
function FichaInvitacion({ p, t, alCerrar, acciones, administra }: {
  p: PersonaEquipo; t: T; alCerrar: () => void; acciones: AccionesEquipo; administra: boolean;
}) {
  const nada: AccionEquipo = async () => null;
  const [eReenvio, reenviar, pReenvio] = useAccion(acciones.reenviarInvitacion ?? nada);
  const [eCancelar, cancelar, pCancelar] = useAccion(acciones.cancelarInvitacion ?? nada);
  const oculto = <input type="hidden" name="id" value={p.id} />;
  const quien = p.nombre ?? p.email;
  return (
    <Cajon abierto alCerrar={alCerrar} titulo={quien} pie={administra ? (
      <>
        <form action={cancelar}>{oculto}
          <BotonConfirmar etiqueta={t('cta.eq.inv_cancelar')} deshabilitado={pCancelar} tono="peligro" className="btn btn-s" titulo={t('cta.eq.inv_cancelar_titulo', { quien })}
            descripcion={t('cta.eq.inv_cancelar_desc')} etiquetaConfirmar={t('cta.eq.inv_cancelar_si')} />
        </form>
        <form action={reenviar}>{oculto}
          <Boton type="submit" variante="p" disabled={pReenvio} aria-busy={pReenvio || undefined}>{t('cta.eq.inv_reenviar')}</Boton>
        </form>
      </>
    ) : undefined}>
      <dl className="kv">
        <dt>{t('cta.correo')}</dt><dd>{p.email}</dd>
        <dt>{t('cta.eq.rol')}</dt><dd>{p.rolNombre}</dd>
        <dt>{t('cta.eq.estado')}</dt><dd><EstadoPersona p={p} t={t} /></dd>
      </dl>
      <p className="muted sm mt">{t('cta.eq.inv_nota')}</p>
      {[eReenvio, eCancelar].map((e, i) => <AvisoResultado key={i} estado={e} compacto />)}
    </Cajon>
  );
}

function Ficha({ p, t, alCerrar, acciones, roles, administra }: {
  p: PersonaEquipo; t: T; alCerrar: () => void; acciones: AccionesEquipo; roles: ReadonlyArray<OpcionRol>; administra: boolean;
}) {
  const id = useId();
  const quien = p.nombre ?? p.email;
  const [rol, setRol] = useState(p.rol);
  const likida = !!p.soloAcceso;
  const [eRol, cambiar, pRol] = useAccion(acciones.cambiarRol);
  const [eBaja, baja, pBaja] = useAccion(likida && acciones.darDeBajaLikida ? acciones.darDeBajaLikida : acciones.darDeBaja);
  const [eAlta, alta, pAlta] = useAccion(likida && acciones.reactivarLikida ? acciones.reactivarLikida : acciones.reactivar);
  const [eAcceso, reenviar] = useAccion(acciones.reenviarAcceso);
  const [eSesiones, cerrar, pSesiones] = useAccion(acciones.cerrarSesiones);
  const bloqueo = !administra ? t('cta.eq.solo_dueno') : p.bloqueo ?? null;
  const activa = p.estado === 'activa';
  const asignable = roles.some((r) => r.valor === p.rol);
  const oculto = <input type="hidden" name="id" value={p.id} />;

  const pie = bloqueo ? undefined : activa ? (
    <>
      <form action={baja}>{oculto}
        <BotonConfirmar etiqueta={t('cfg.dar_de_baja')} deshabilitado={pBaja} tono="peligro" className="btn btn-s" titulo={t('cta.eq.baja_titulo', { quien })}
          descripcion={likida ? t('cta.eq.baja_likida') : t('cta.eq.baja_desc')} etiquetaConfirmar={t('cfg.si_dar_de_baja')} />
      </form>
      {likida ? null : (
        <form id={`${id}-rol`} action={cambiar}>{oculto}<input type="hidden" name="rol" value={rol} />
          <Boton type="submit" variante="p" disabled={pRol || rol === p.rol} aria-busy={pRol || undefined}>{t('cta.eq.guardar_rol')}</Boton>
        </form>
      )}
    </>
  ) : (
    <form action={alta}>{oculto}
      <BotonConfirmar etiqueta={t('cfg.reactivar')} deshabilitado={pAlta} tono="normal" className="btn btn-p" titulo={t('cta.eq.alta_titulo', { quien })}
        descripcion={t('cta.eq.alta_desc')} etiquetaConfirmar={t('cta.eq.alta_si')} />
    </form>
  );

  return (
    <Cajon abierto alCerrar={alCerrar} titulo={quien} ancho={420} pie={pie}>
      <div className="row cta-ficha"><EstadoPersona p={p} t={t} /><span className="muted">{p.email}</span></div>
      {bloqueo || likida || !activa ? (
        <p className="cta-ficha">{p.rolNombre}{p.pertenece ? ` · ${p.pertenece}` : ''}</p>
      ) : (
        <div className="fld">
          <label htmlFor={`${id}-r`}>{t('cta.eq.rol')}</label>
          <select className="sel" id={`${id}-r`} value={rol} onChange={(e) => setRol(e.target.value)} aria-describedby={`${id}-rd`}>
            {/* El rol REAL siempre se ve: uno fuera de los asignables no se enseña como otro. */}
            {asignable ? null : <option value={p.rol}>{p.rolNombre}</option>}
            {roles.map((r) => <option key={r.valor} value={r.valor}>{r.rotulo}</option>)}
          </select>
          <span className="muted sm" id={`${id}-rd`}>{roles.find((r) => r.valor === rol)?.detalle}</span>
        </div>
      )}
      <dl className="kv">
        <dt>{t('cta.eq.dos_pasos_largo')}</dt><dd>{!p.acceso || p.acceso.dosPasos === null ? <SinDato texto={t('cta.sin_dato')} /> : p.acceso.dosPasos ? t('cta.eq.dos_activa') : t('cta.eq.dos_sin')}</dd>
        <dt>{t('cta.eq.ultimo')}</dt><dd><UltimoAcceso p={p} t={t} /></dd>
        {p.telefono !== undefined ? <><dt>WhatsApp</dt><dd>{p.telefono ?? t('cta.eq.sin_whatsapp')}</dd></> : null}
        {p.bajaDesde ? <><dt>{t('cta.eq.baja_desde')}</dt><dd>{p.bajaDesde}</dd></> : null}
      </dl>
      {bloqueo ? <p className="muted sm mt">{bloqueo}</p> : null}
      {!bloqueo && activa && !likida ? (
        <div className="row mt">
          <form action={reenviar}>{oculto}<BotonEnviar>{t('cfg.reenviar_acceso')}</BotonEnviar></form>
          <form action={cerrar}>{oculto}
            <BotonConfirmar etiqueta={t('cfg.cerrar_sus_sesiones')} deshabilitado={pSesiones} tono="normal" className="btn btn-s" titulo={t('cta.eq.sesiones_titulo', { quien })}
              descripcion={t('cta.eq.sesiones_desc')} etiquetaConfirmar={t('cta.eq.sesiones_si')} />
          </form>
        </div>
      ) : null}
      {activa && !bloqueo && porDecidir(eBaja) ? (
        <DecidirIntegraciones lista={porDecidir(eBaja)!} accion={baja} campos={oculto} etiqueta={t('cta.eq.int_baja')} pendiente={pBaja} t={t} />
      ) : null}
      {activa && !bloqueo && rol !== p.rol && porDecidir(eRol) ? (
        <DecidirIntegraciones lista={porDecidir(eRol)!} accion={cambiar} campos={<>{oculto}<input type="hidden" name="rol" value={rol} /></>}
          etiqueta={t('cta.eq.int_rol')} pendiente={pRol} t={t} />
      ) : null}
      {[eRol, eBaja, eAlta, eAcceso, eSesiones].map((e, i) => <AvisoResultado key={i} estado={e} compacto />)}
    </Cajon>
  );
}
