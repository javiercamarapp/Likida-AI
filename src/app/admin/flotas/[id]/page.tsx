import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getFichaCliente } from '@/lib/admin/ficha-cliente';
import {
  getInterruptoresPipelineDeTenant, apagarPipelineDeTenant, encenderPipelineDeTenant, fijarAgenteChoferHabilitado,
} from '@/lib/admin/negocio';
import { requireSuperadmin } from '@/lib/auth/guard';
import { leerAgenteChoferHabilitado } from '@/lib/likida/conductor/repo';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import { BotonEnlace, EncabezadoPagina, FilaKpi, Kpi, Vacio } from '@/app/ui-proto/piezas';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { CifraBo } from '../../bo/cifra-bo';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { getResumenNegocio } from '@/lib/admin/negocio';
import { leerONull } from '@/lib/observability/leer_o_null';
import { getOnboardingFlotas } from '@/lib/admin/onboarding';
import { casillasDeArranque } from '@/lib/admin/arranque';
import { getPersonas } from '@/lib/admin/personas';
import { telefonosJefe } from '@/lib/likida/contactos';
import { accionFacilidad } from '../acciones';
import { Declaracion15 } from './declaracion-15';
import { etiquetaInterruptor } from '../../observabilidad/etiquetas';
import { getPlanes } from '@/lib/saas/suscripcion';
import { accionGestionarPlan } from '../acciones-plan';
import { accionAgenteProximamente } from '../acciones-proximamente';
import { leerAgentesProximamente } from '@/lib/auth/perfil_tenant';
import { Ficha360, encabezadoFicha, cifrasFicha } from './ficha';
import { GestionPlan } from './gestion-plan';
import { AvisoPlanEnPausa } from '../../../dashboard/aviso-plan-en-pausa';

import { getT } from '@/lib/i18n/servidor';
import '../../bo/bo.css';
import '../flotas.css';
export const dynamic = 'force-dynamic';

const ICONO_CIFRA: Record<string, NombreIcono> = { viajes: 'route', monto: 'coins', revisar: 'alert', ia: 'brain' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /admin/flotas/[id] — la ficha 360 del cliente. La puerta vive en
 * admin/layout.tsx (requireSuperadmin gatea el árbol entero); el contenido
 * en ficha.tsx (exportado para el preview). Un id que no es UUID o sin
 * tenant detrás es 404; una BASE caída es error CON reintento — "no existe"
 * y "no se pudo leer" son afirmaciones distintas.
 */
export default async function PaginaFicha({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ seccion?: string }> }) {
  const { t } = await getT('admin_flotas');
  const { t: tv } = await getT('vis_admin');
  // A39-S05-01/S06-01: puerta PROPIA en el render (el layout no se re-ejecuta en una petición RSC parcial).
  await requireSuperadmin();
  const { id } = await params;
  const seccion = (await searchParams)?.seccion;
  if (!UUID.test(id)) notFound();

  // ADM-6 (auditoría 24): la palanca por flota del pipeline del chofer
  // (`accion` es un server action — el patrón de FormaConAviso/
  // SeccionInterruptores lo exige — así que vive aquí, con acceso a `id`
  // por closure, y no en ficha.tsx, que es puro presentacional).
  async function accionInterruptorPipeline(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
  const { t } = await getT('admin_flotas');
    // RE-GATEO: el action es un endpoint público en la práctica — el layout
    // solo protegió el render (mismo patrón que observabilidad/page.tsx).
    const { userId } = await requireSuperadmin();
    const idCrudo = String(fd.get('id') ?? '');
    const pipeline = idCrudo.startsWith('pipeline:') ? idCrudo.slice('pipeline:'.length) : idCrudo;
    const operacion = String(fd.get('operacion') ?? '');
    const motivo = String(fd.get('motivo') ?? '');
    try {
      if (operacion === 'apagar') await apagarPipelineDeTenant(id, pipeline, motivo, userId);
      else if (operacion === 'encender') await encenderPipelineDeTenant(id, pipeline, userId);
      else return { error: t('flotas.operacion_desconocida') };
    } catch (e) {
      return { error: mensajeParaPantalla(e, `${operacion} el pipeline ${pipeline}`) };
    }
    revalidatePath(`/admin/flotas/${id}`);
    return {
      ok: operacion === 'apagar'
        ? t('flotas.apagado_para_esta_flota', { idCrudo: etiquetaInterruptor(idCrudo) })
        : t('flotas.encendido_para_esta_flota', { idCrudo: etiquetaInterruptor(idCrudo) }),
    };
  }

  // A5-01: el interruptor `agente_chofer_habilitado` (0859). SOLO superadmin (re-gateado aquí: la acción es un endpoint), con motivo y bitácora.
  async function accionAgenteChofer(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
  const { t } = await getT('admin_flotas');
    const { userId } = await requireSuperadmin();
    const operacion = String(fd.get('operacion') ?? '');
    if (operacion !== 'habilitar' && operacion !== 'deshabilitar') return { error: t('flotas.operacion_desconocida') };
    try {
      await fijarAgenteChoferHabilitado(id, operacion === 'habilitar', String(fd.get('motivo') ?? ''), userId);
    } catch (e) {
      return { error: mensajeParaPantalla(e, `${operacion} el Agente 5`) };
    }
    revalidatePath(`/admin/flotas/${id}`);
    return {
      ok: operacion === 'habilitar'
        ? t('flotas.agente_5_habilitado_para')
        : t('flotas.agente_5_deshabilitado_para'),
    };
  }

  // "No existe" (404) y "no se pudo leer" (error con reintento) son afirmaciones distintas.
  const ficha = await getFichaCliente(id).catch(() => 'error' as const);
  if (ficha === null) notFound();
  if (ficha === 'error') {
    return (
      <PantallaFicha titulo={t('flotas.cliente')} apoyo={t('flotas.no_se_pudo_leer')} acciones={<BotonEnlace href="/admin/flotas" variante="g">{t('flotas_ficha.volver_a_clientes')}</BotonEnlace>}>
        <Vacio titulo={t('flotas.no_se_pudo_leer_2')} icono="alert"><BotonEnlace href={`/admin/flotas/${id}`} tam="sm" icono="refresh">{t('px.reintentar')}</BotonEnlace></Vacio>
      </PantallaFicha>
    );
  }

  // Cada sección cae por su lado (`null` = no se pudo leer, y se dice) y ninguna depende de otra: van todas a la vez.
  //  · interruptores: sin la 0297 aplicada la ficha NO debe dejar de mostrarse.
  //  · `leerAgenteChoferHabilitado` nunca lanza y falla cerrado: «compuerta_ilegible» se dice como tal, no como «apagado».
  //  · planes: `null`, nunca una lista vacía que parezca «no hay planes». «Próximamente» en `null` no ofrece cambiarlos.
  const [interruptoresPipeline, agenteChofer, planes, agentesProximamente, resumen, onboarding, telefonos, personasTodas] = await Promise.all([
    leerONull('admin.flota_ficha.sin_interruptores', getInterruptoresPipelineDeTenant(id)),
    leerAgenteChoferHabilitado(id),
    leerONull('admin.flota_ficha.sin_planes', getPlanes().then((l) => l.map((p) => ({ clave: p.clave, nombre: p.nombre })))),
    leerONull('admin.flota_ficha.sin_proximamente', leerAgentesProximamente(id)),
    leerONull('admin.flota_ficha.sin_resumen', getResumenNegocio()),
    leerONull('admin.flota_ficha.sin_onboarding', getOnboardingFlotas()),
    leerONull('admin.flota_ficha.sin_telefonos', telefonosJefe([id])),
    leerONull('admin.flota_ficha.sin_personas', getPersonas()),
  ]);
  const fila = resumen?.flotas.find((x) => x.id === id);
  const arranque = resumen === null || !fila ? null : {
    casillas: casillasDeArranque({
      id, viajes: fila.viajes, politicaPropia: fila.politicaPropia, telefono: telefonos === null ? undefined : telefonos[id] ?? null,
      telefonosLegibles: telefonos !== null,
      onboarding: onboarding === null ? null
        : onboarding.get(id) ?? { credenciales: { total: 0, probadas: 0 }, avisosConfigurados: 0, avisoPrivacidad: { razonSocial: false, domicilio: false } },
    }),
    declaracion: (
      <Declaracion15 flotaId={id} ded={fila.facilidad15?.dedicacionExclusivaCarga} reg={fila.facilidad15?.regimenElegible} accion={accionFacilidad} />
    ),
  };

  const enc = encabezadoFicha(ficha, t);
  return (
    <PantallaFicha {...enc}>
    <div className="fl-ficha">
    {/* Las demás flotas al lado (la misma lectura del arranque): se cambia de empresa sin volver a la lista. Sin lectura, no se pinta. */}
    {resumen && resumen.flotas.length > 1 ? (
      <nav className="card flush fl-lista fl-otras" aria-label={tv('ficha.otras')}>
        <ul>
          {resumen.flotas.map((x) => (
            <li key={x.id} className={x.id === id ? 'fl-fila on' : 'fl-fila'}>
              <Link href={`/admin/flotas/${x.id}`} aria-current={x.id === id ? 'page' : undefined}><b>{x.nombre}</b></Link>
            </li>
          ))}
        </ul>
      </nav>
    ) : null}
    <div className="fl-ficha__c">
    <div className="fl-aviso"><AvisoPlanEnPausa tenantId={id} /></div>
    <FilaKpi>
      {cifrasFicha(ficha, t).map((c, i) => (
        <Kpi key={c.clave} icono={ICONO_CIFRA[c.clave]} tono={i === 0 ? 'dark' : undefined} etiqueta={c.etiqueta} valor={<CifraBo valor={c.valor} formato={c.formato} sinDato={t('flotas_ficha.sin_dato').toLowerCase()} />} sub={c.sub} />
      ))}
    </FilaKpi>
    <Ficha360
      t={t} tv={tv}
      f={ficha} seccionInicial={seccion}
      personas={personasTodas === null ? null : personasTodas.personas.filter((p) => p.tenantId === id)}
      accesoLegible={personasTodas?.accesoLegible ?? false}
      arranque={arranque}
      interruptoresPipeline={interruptoresPipeline} accionInterruptorPipeline={accionInterruptorPipeline}
      agenteChofer={agenteChofer} accionAgenteChofer={accionAgenteChofer}
      agentesProximamente={agentesProximamente} accionAgenteProximamente={accionAgenteProximamente}
      gestionPlan={<GestionPlan tenantId={id} planes={planes} accion={accionGestionarPlan} />}
    />
    </div>
    </div>
    </PantallaFicha>
  );
}

/** El marco de la ficha, UNO solo para toda la ruta: el mismo encabezado cuando la lectura falla y cuando carga. */
function PantallaFicha({ titulo, apoyo, acciones, children }: { titulo: string; apoyo: string; acciones: ReactNode; children: ReactNode }) {
  return <><EncabezadoPagina titulo={titulo} sub={apoyo} acciones={acciones} />{children}</>;
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_flotas');
  return { title: t('flotas.flota') };
}
