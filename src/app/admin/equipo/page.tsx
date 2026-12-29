import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { getPersonas, ordenarPorJerarquia, type Persona } from '@/lib/admin/personas';
import { leerONull } from '@/lib/observability/leer_o_null';
import { getResumenNegocio } from '@/lib/admin/negocio';
import { leerAccesoEquipo } from '@/lib/perfil/acceso_equipo';
import { bajaPersonalLikidaHabilitada } from '@/lib/auth/baja_acceso';
import { ROLES_INVITABLES } from '@/lib/auth/invitar';
import { nombreDeRol } from '@/lib/auth/roles';
import { fechaHoraMx, fechaMx } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import { BotonEnlace, Chips } from '../../ui-proto/piezas';
import { Equipo, type PersonaEquipo } from '../../dashboard/usuarios/equipo';
import {
  accionCambiarRolUsuario, accionDarDeBajaUsuario, accionReactivarUsuario, accionReenviarAccesoUsuario, accionCerrarSesionesUsuario,
  accionDarDeBajaPersonalLikida, accionReactivarPersonalLikida,
} from '../usuarios/acciones';
import { accionNuevoAcceso } from '../usuarios/nuevo/acciones';
import '../../dashboard/cuenta.css';

export const dynamic = 'force-dynamic';

type Params = Record<string, string | string[] | undefined>;
const uno = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const FILTROS = ['todas', 'likida', 'activa', 'baja', 'sin_acceso'] as const;
const POR_PAGINA = 25;

/** Búsqueda por nombre, correo, rol o flota (sin acentos ni mayúsculas). */
function coincide(p: Persona, q: string): boolean {
  if (!q) return true;
  const plano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  return plano([p.nombre, p.email, p.rol, nombreDeRol(p.rol), p.tenantNombre].filter(Boolean).join(' ')).includes(plano(q));
}

/**
 * Equipo de la consola: la pantalla «Equipo y usuarios» con TODAS las personas con acceso (personal de Likida y de cada flota). Cruza
 * flotas a propósito. Cada lectura cae por su lado: si no se pudo leer el acceso, la celda dice «sin dato», nunca «nunca ha entrado».
 */
export default async function EquipoPage({ searchParams }: { searchParams?: Promise<Params> }) {
  const { t, idioma } = await getT('admin_flotas');
  const { t: tc } = await getT('resto');
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  const sesion = await requireSuperadmin();
  const sp = (await searchParams) ?? {};
  const q = uno(sp.q).trim();
  const estado = FILTROS.find((f) => f === uno(sp.estado)) ?? 'todas';
  const flotaId = uno(sp.flota);
  const abrir = uno(sp.abrir);

  const [lectura, negocio] = await Promise.all([
    getPersonas().catch(() => null),
    leerONull('admin.equipo.sin_flotas', getResumenNegocio),
  ]);
  const flotas = (negocio?.flotas ?? []).map((f) => ({ id: f.id, nombre: f.nombre }));
  const todas = lectura ? ordenarPorJerarquia(lectura.personas) : [];
  const filas = todas.filter((p) => coincide(p, q) && (!flotaId || p.tenantId === flotaId)
    && (estado === 'todas' || (estado === 'likida' ? p.esLikida : p.estado === estado)));

  const paginas = Math.max(1, Math.ceil(filas.length / POR_PAGINA));
  // `?abrir=` abre la página donde está esa persona.
  const indice = abrir ? filas.findIndex((p) => p.id === abrir) : -1;
  const pagina = indice >= 0 ? Math.floor(indice / POR_PAGINA) + 1 : Math.min(paginas, Math.max(1, Math.trunc(Number(uno(sp.pagina))) || 1));
  const visibles = filas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  // Los factores no vienen en el listado general de Auth: se piden solo para las personas a la vista.
  const accesos = lectura ? await leerAccesoEquipo(visibles.filter((p) => !p.sinCuentaAuth).map((p) => p.id)) : null;

  const bajaLikida = bajaPersonalLikidaHabilitada();
  const bloqueo = (p: Persona): string | null => {
    if (p.id === sesion.userId) return t('equipo_gestion_persona.es_tu_propia_cuenta');
    if (p.esLikida && !bajaLikida) return t('equipo_gestion_persona.dar_de_baja_o');
    if (p.estado === 'sin_acceso') return t('equipo_gestion_persona.esta_cuenta_existe_en');
    return null;
  };
  const personas: PersonaEquipo[] | null = lectura ? visibles.map((p) => ({
    id: p.id, nombre: p.nombre, email: p.email, rol: p.rol, rolNombre: nombreDeRol(p.rol),
    pertenece: p.esLikida ? 'Likida' : p.tenantNombre ?? undefined,
    estado: p.estado, bajaDesde: p.desactivadoEn ? fechaMx(p.desactivadoEn, idioma) : null,
    acceso: lectura.accesoLegible && !p.sinCuentaAuth
      ? { ultimo: p.ultimoAcceso ? fechaHoraMx(p.ultimoAcceso, idioma) : null, dosPasos: accesos?.get(p.id)?.dosPasos ?? null }
      : null,
    esYo: p.id === sesion.userId, bloqueo: bloqueo(p), soloAcceso: p.esLikida,
  })) : null;

  const con = (cambios: Record<string, string | null>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, estado: estado === 'todas' ? '' : estado, flota: flotaId, ...cambios })) if (v) u.set(k, v);
    const s = u.toString();
    return s ? `/admin/equipo?${s}` : '/admin/equipo';
  };
  const n = (f: (typeof FILTROS)[number]) => todas.filter((p) => f === 'todas' || (f === 'likida' ? p.esLikida : p.estado === f)).length;
  const rotulo = {
    todas: t('equipo.todas'), likida: tc('cta.eq.likida'), activa: t('equipo.activas'), baja: t('equipo.de_baja'), sin_acceso: t('equipo.sin_cuenta_de_acceso'),
  } as const;

  const filtros = lectura ? (
    <div className="toolbar">
      <Chips etiqueta={t('equipo.filtros_del_equipo')} items={FILTROS.map((f) => ({ href: con({ estado: f === 'todas' ? null : f }), nombre: rotulo[f], n: n(f), activo: f === estado }))} />
      {flotaId ? <BotonEnlace href={con({ flota: null })} variante="g" tam="sm" icono="x">{todas.find((p) => p.tenantId === flotaId)?.tenantNombre ?? t('equipo.flota')}</BotonEnlace> : null}
      <span className="sp" />
      {paginas > 1 ? (
        <nav className="row" aria-label={tc('cta.paginas')}>
          {pagina > 1 ? <BotonEnlace href={con({ pagina: String(pagina - 1) })} tam="sm">{tc('cta.anterior')}</BotonEnlace> : null}
          <span className="muted sm">{tc('cta.pagina_de', { pagina, paginas })}</span>
          {pagina < paginas ? <BotonEnlace href={con({ pagina: String(pagina + 1) })} tam="sm">{tc('cta.siguiente')}</BotonEnlace> : null}
        </nav>
      ) : null}
      <form method="get" action="/admin/equipo" role="search">
        {estado !== 'todas' ? <input type="hidden" name="estado" value={estado} /> : null}
        {flotaId ? <input type="hidden" name="flota" value={flotaId} /> : null}
        <input className="inp" type="search" name="q" defaultValue={q} placeholder={t('equipo.nombre_correo_rol_o')} aria-label={t('equipo.buscar_persona')} />
      </form>
    </div>
  ) : null;

  return (
    <Equipo
      titulo={t('equipo.equipo')} sub={tc('cta.eq.sub')} personas={personas} puedeAdministrar filtros={filtros} abrir={abrir || undefined}
      roles={ROLES_INVITABLES} rolesInvitar={ROLES_INVITABLES} flotas={flotas} avisoFlotas={negocio === null ? t('flotas.no_se_pudo_leer_3') : undefined} flotaElegida={flotas.some((f) => f.id === flotaId) ? flotaId : undefined}
      acciones={{
        invitar: accionNuevoAcceso, cambiarRol: accionCambiarRolUsuario, darDeBaja: accionDarDeBajaUsuario, reactivar: accionReactivarUsuario,
        reenviarAcceso: accionReenviarAccesoUsuario, cerrarSesiones: accionCerrarSesionesUsuario,
        darDeBajaLikida: accionDarDeBajaPersonalLikida, reactivarLikida: accionReactivarPersonalLikida,
      }}
    />
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_flotas');
  return { title: t('equipo.equipo') };
}
