import { notFound } from 'next/navigation';
import { getDatosResponsable } from '@/lib/likida/repo';
import { avisoIntegral } from '@/lib/likida/privacidad';
import { verificarAvisoFlota } from '@/lib/likida/privacidad_liga';
import { fechaMx } from '@/lib/formato';
import { MarcoPublico } from '../../ui-v2/componentes/marco-publico';
import { getT } from '@/lib/i18n/servidor';
import { rico } from '@/lib/i18n/rico';
import '../../legal/publico-r2.css';

// ═══════════════════════════════════════════════════════════════════════════
// EL AVISO INTEGRAL DE UNA FLOTA. Página PÚBLICA, y tiene que serlo.
//
// El art. 16 fr. II obliga a "señalar el sitio donde se podrá consultar el aviso
// integral". El operador la abre desde WhatsApp, en el celular, probablemente
// con mala señal: sin sesión, sin JavaScript necesario, sin imágenes.
//
// ── QUÉ SE EXPONE, Y POR QUÉ NO ES UNA FUGA ───────────────────────────────
//
// La URL lleva el `tenant_id` en claro Y una firma: `/aviso/<flota>?k=<firma>`.
//
//   · Auditoría 30-nov-2026 (C30 · H13-01): sin firma, la página convertía un id
//     en la razón social de la flota. El id de la piloto quedó en el historial
//     del repo público y los de las demos se adivinan. «Tenerlo no abre nada»
//     evaluaba el acceso, no la revelación de identidad.
//   · Ahora hace falta la liga completa, que solo reciben el operador (en el
//     aviso simplificado) y la flota. Sin firma válida, 404 ANTES de consultar
//     la base, igual que un id inexistente (`privacidad_liga.ts`).
//   · Lo que la página muestra —razón social, domicilio y contacto— es lo que
//     el simplificado ya le manda a cada operador: para su destinatario sigue
//     siendo público, como pide el art. 16 fr. II.
//
// Lo que NO puede pasar de aquí: cualquier otra columna de `tenant`. El RFC, el
// plan y la config no tienen nada que hacer en un aviso de privacidad, y
// `getDatosResponsable` no los trae.
//
// `notFound()` ante un id desconocido, sin distinguir "no existe" de "está a
// medias": una página que respondiera distinto según el caso convertiría esta
// ruta en un detector de qué flotas están dadas de alta.
// ═══════════════════════════════════════════════════════════════════════════

export const dynamic = 'force-dynamic';

/** LEG-12: la fecha del último cambio sustantivo de `avisoIntegral()`, no la
 *  fecha en que alguien abre la página. Actualizar junto con el texto. */
const VIGENTE_DESDE = '2026-09-01';

export async function generateMetadata() {
  const { t } = await getT('publico');
  return {
    title: t('av.meta.titulo'),
    // El integral es público por obligación legal, pero no es contenido que deba
    // rankear: es un documento dirigido a quien ya recibió la liga.
    robots: { index: false, follow: false },
  };
}

/** Negritas de `**así**` sin traer un parser de Markdown a una página estática. */
function ConNegritas({ texto }: { texto: string }) {
  return (
    <>
      {texto.split(/(\*\*[^*]+\*\*)/g).map((t, i) =>
        t.startsWith('**') && t.endsWith('**')
          ? <strong key={i}>{t.slice(2, -2)}</strong>
          : <span key={i}>{t}</span>,
      )}
    </>
  );
}

function LigaCaducada({ t }: { t: Awaited<ReturnType<typeof getT>>['t'] }) {
  return (
    <MarcoPublico rotulo={t('av.caducada.rotulo')} titulo={t('av.caducada.titulo')} apoyo={t('av.caducada.apoyo')}>
      <div className="rv-pub__prosa">
        <p>{t('av.caducada.p1')}</p>
        <p>{t('av.caducada.p2')}</p>
        <p><a href="/privacidad">{t('av.caducada.likida')}</a></p>
      </div>
    </MarcoPublico>
  );
}

export default async function AvisoIntegral({ params, searchParams }: {
  params: Promise<{ tenant: string }>;
  searchParams?: Promise<{ k?: string | string[] }>;
}) {
  const { tenant } = await params;
  const k = (await searchParams)?.k;
  // LEGAL: la interfaz en inglés está pendiente de revisión legal; el cuerpo del aviso (privacidad.ts) no se traduce aquí.
  const { t, tp, idioma } = await getT('publico');

  // Un id que ni siquiera tiene forma de UUID no llega a consultar la base: es
  // ruido de un rastreador, y `maybeSingle` con un uuid inválido devuelve error
  // de Postgres, no `null` — se leería como una caída.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenant)) notFound();
  // N4 (re-auditoría 1-dic-2026): las ligas enviadas ANTES de la firma (sin `k`) no dan 404 mudo: explican que caducó y cómo
  // pedir la nueva. Sin tocar la base ni nombrar a la flota, así que tampoco distingue «existe» de «no existe».
  if (k === undefined) return <LigaCaducada t={t} />;
  // C30: con una firma alterada o de otra flota, 404 sin tocar la base (no distingue «existe» de «no existe»).
  if (!verificarAvisoFlota(tenant, typeof k === 'string' ? k : null)) notFound();

  const datos = await getDatosResponsable(tenant);
  // `null` SOLO cuando la flota no existe. Ni el domicilio (auditoría 19, legal
  // C3 / C.16) ni la RAZÓN SOCIAL (auditoría ola 1, #10) tumban ya la página: la
  // sección de la fr. I se pinta como pendiente —igual que el contacto del art. 29—
  // y nombra a la flota por su nombre de alta, porque un aviso que dice qué le
  // falta cumple más que un 404 mudo que deja al operador sin documento por un
  // dato que le toca capturar a su empresa.
  if (!datos) notFound();
  const nombreResponsable = datos.razonSocial || datos.nombreFlota || t('av.integral.responsable_por_omision');

  const secciones = avisoIntegral(datos);
  const pendientes = secciones.filter((s) => s.pendiente);

  return (
    <MarcoPublico
      rotulo={t('av.integral.rotulo')}
      titulo={nombreResponsable}
      apoyo={t('av.integral.apoyo', { fecha: fechaMx(VIGENTE_DESDE, idioma) })}
      pie={
        <p>{rico(t('av.integral.pie', { responsable: nombreResponsable }), { strong: (c) => <strong>{c}</strong> })}</p>
      }
    >
      {pendientes.length > 0 && (
        <p className="rv-pub__aviso-falta" data-ambar="">
          {tp('av.integral.faltan', pendientes.length)}
        </p>
      )}

      <div className="rv-pub__prosa">
        {secciones.map((s) => (
          <section key={s.titulo} className="rv-pub__sec">
            <h2>{s.titulo}</h2>
            <p className="rv-pub__nota">{s.fundamento}</p>
            {s.pendiente && <p className="rv-pub__nota"><strong>{t('av.integral.pendiente')}</strong></p>}
            {s.parrafos.map((p, i) => (
              <p key={i}><ConNegritas texto={p} /></p>
            ))}
          </section>
        ))}
      </div>
    </MarcoPublico>
  );
}
