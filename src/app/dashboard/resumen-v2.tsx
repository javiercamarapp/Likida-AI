import { Suspense } from 'react';
import { saludo, ahoraMs } from '@/lib/saludo';
import { fechaMx, hoyMx } from '@/lib/formato';
import { Aviso, BotonEnlace, Chip, FilaTarjetas, Tarjeta } from '@/app/ui-v2/componentes';
import { EsqueletoPortada } from '@/app/ui-v2/esqueletos';
import { leerSenalesAsistente } from '@/lib/likida/asistente/senales';
import type { AgenteInsight, Insight } from '@/lib/likida/insights/tipos';
import { puedeVerRuta, type AgenteCliente, type PerfilTenant } from '@/lib/auth/visibilidad';
import { AvisoSinFlota } from './sin-flota';
import { coberturaDe, filasAtencion, leerDatosResumen, type RangoResumen } from './resumen-datos';
import { FiltrosResumen, ListaAtencion } from './resumen-cliente';
import { PildorasMetodo } from './resumen-metodo';
import { itemsKpi, TarjetaCierres, TarjetaDiferencias, TarjetaHizoSolo, TarjetaViajesRecientes } from './resumen-tarjetas';
import { leerUltimasCorridas, leerViajesEnCurso } from './inicio-cinco-lectores';
import { fraseDelDia } from './inicio-frase';
import { fichasVisiblesInicio, saludDeAgentes, TarjetaEstadoAgentes } from './inicio-agentes-estado';
import { InicioMapa } from './inicio-mapa';
import { getT } from '@/lib/i18n/servidor';
import { PERIODO_RANGO } from './resumen-modelo';
import { cifrasUniformes } from './formato';
import './estados.css';
import './resumen.css';

// ═══════════════════════════════════════════════════════════════════════════
// INICIO DE UNA FLOTA COMPLETA (rediseño estilo Skipper, fase 2; MarcoPagina + FilaTarjetas + TiraCifras; 0 style=, 0 .card):
// la frase del día con cifras reales (viajes en ruta y liquidaciones por revisar) + la salud de los agentes → el periodo (un solo
// segmentado) → 4 cifras → el mapa de seguimiento SOLO si hay unidades en ruta con posición → tus agentes (los seis, a todo lo ancho) →
// atención · diferencias → lo reciente (viajes y, si actuó, lo que hizo solo) → la serie semanal de cierres. JAMÁS una cifra inventada: cada número sale de un lector
// existente; null = «—». Sin relleno: ni «Siguiente mejor acción», ni tira de procedencia (una fuente sin lectura se avisa).
// ═══════════════════════════════════════════════════════════════════════════

export async function ResumenV2({
  tenantId, userId, tenantNombre, nombre, tenantExiste, sufijo, soloLectura, veAsistente, veDinero = false, rango = '30', principales = [],
  fallidos = [], rol, perfil = null, avisoFiscalPospuesto = false, proximos = [],
}: {
  tenantId: string;
  userId: string;
  tenantNombre: string | null;
  nombre: string | null;
  tenantExiste: boolean;
  sufijo: string;
  soloLectura: boolean;
  /** ¿Este rol puede abrir /dashboard/puesta-en-marcha? Si no, no se lee ni se pinta nada del asistente. */
  veAsistente: boolean;
  /** ¿Este rol ve el área de dinero? Sin ello no se lee ni se pinta ningún peso. */
  veDinero?: boolean;
  rango?: RangoResumen;
  /** El insight más severo de cada agente que ya tenga lector (puede venir vacío). */
  principales?: readonly Insight[];
  /** Agentes cuyo lector de insights FALLÓ: se confiesan en «Requiere tu atención», no se omiten. */
  fallidos?: readonly AgenteInsight[];
  /** Rol efectivo y perfil de la flota: deciden qué enlaces se ofrecen (`puedeVerRuta`) y el rótulo del encabezado. */
  rol: string;
  perfil?: PerfilTenant | null;
  /** Flota normal con el perfil fiscal sin declarar («lo confirmo con mi contador»): el estímulo de peaje sigue en $0. */
  avisoFiscalPospuesto?: boolean;
  /** Los agentes «Próximamente» de ESTA flota (1038, `agentesProximamenteDeTenant`): su ficha dice «Próximamente» y no cuenta en la salud. */
  proximos?: readonly AgenteCliente[];
}) {
  const { t, idioma } = await getT('resto');
  const ahora = ahoraMs();
  const diaMx = hoyMx(new Date(ahora));
  const [d, senales, enRuta, corridas] = await Promise.all([
    leerDatosResumen(tenantId, rango, veDinero),
    veAsistente ? leerSenalesAsistente(tenantId) : Promise.resolve(null),
    leerViajesEnCurso(tenantId),
    leerUltimasCorridas(tenantId),
  ]);
  // Ningún enlace de la pantalla rebota: cada ruta se ofrece solo si este rol, en este perfil, la abre.
  const puede = (ruta: string) => puedeVerRuta(rol, ruta.split('?')[0], perfil);
  const filas = filasAtencion(d, principales, sufijo, 3, { puede, fallidos }, t);
  const cob = coberturaDe(d);
  const ambito = `${tenantId}:${userId}`;

  // La frase del día: viajes en ruta + liquidaciones por revisar, con las cifras reales (null = «no se pudo leer», nunca 0) y,
  // detrás, la salud de los agentes de ESTA flota.
  const frase = fraseDelDia({ enRuta, porRevisar: d.kpis?.porRevisar ?? null }, idioma, t);
  const salud = saludDeAgentes(corridas, perfil, idioma, t, proximos);
  const conAgentes = fichasVisiblesInicio(rol, perfil, t).length > 0;
  // «Lo que hizo solo» sin un solo hecho no ocupa una tarjeta: Viajes recientes toma el ancho. Si la lectura FALLÓ (null) sí se pinta, para
  // decirlo (un fallo no se esconde).
  const conHizoSolo = d.hechos === null || d.hechos.length > 0;

  return (
    <EsqueletoPortada
      clase="rv-inicio"
      area={tenantNombre ? `Resumen · viendo como superadmin · ${tenantNombre}` : undefined}
      titulo={t('op.resumen')}
      apoyo={`${saludo()}, ${nombre ?? 'equipo'}.`}
      titular={salud ? `${frase} ${salud}` : frase}
      acciones={<Chip className="rv-res__fecha">{fechaMx(diaMx, idioma)}</Chip>}
      filtros={<FiltrosResumen rango={rango} />}
      avisos={(
        <>
          {!tenantExiste && <AvisoSinFlota tenantId={tenantId} />}
          {cob.ok < cob.total && <Aviso tono="warn">{t('op.res.sin_lectura', { n: cob.total - cob.ok, total: cob.total })}</Aviso>}
          {avisoFiscalPospuesto && (
            <Aviso tono="warn" acciones={puede('/dashboard/onboarding') ? <BotonEnlace tamano="sm" variante="secondary" href={`/dashboard/onboarding${sufijo}`}>{t('op.declararlo_ahora')}</BotonEnlace> : undefined}>{t('op.tu_perfil_fiscal_sigue_sin_declararse')}</Aviso>
          )}
        </>
      )}
      metodo={<PildorasMetodo etiquetaComo={t('op.res.como_se_calculo')} comoTexto={t('op.res.como_texto', { periodo: PERIODO_RANGO[rango] })}
        etiquetaFuentes={t('op.res.fuentes_publicaciones')} fuentesTexto={t('op.res.fuentes_texto', { ok: cob.ok, total: cob.total, fecha: fechaMx(diaMx, idioma) })} />}
      cifras={cifrasUniformes(itemsKpi(d, sufijo, puede, t))}
      etiquetaCifras={t('op.tu_flota_en_likida')}
    >
      {/* El mapa de seguimiento: solo con unidades en ruta con posición medida y para quien ve rutas. Carga aparte, no frena lo demás. */}
      <Suspense fallback={null}>
        <InicioMapa tenantId={tenantId} rol={rol} perfil={perfil} sufijo={sufijo} ahora={ahora} idioma={idioma} t={t} />
      </Suspense>

      {/* Tus agentes: los seis (o los del rol), a todo lo ancho en tres columnas; así atención y diferencias quedan a la par, sin huecos. */}
      {conAgentes ? (
        <FilaTarjetas variante="12">
          <TarjetaEstadoAgentes corridas={corridas} perfil={perfil} rol={rol} sufijo={sufijo} ahora={ahora} t={t} proximos={proximos} />
        </FilaTarjetas>
      ) : null}

      <FilaTarjetas variante="6-6">
        <Tarjeta titulo={t('op.requiere_tu_atencion')} info="resumen.requiere_atencion">
          <ListaAtencion filas={filas} senales={senales} ambito={ambito} soloLectura={soloLectura} sufijo={sufijo} />
        </Tarjeta>
        <TarjetaDiferencias t={t} d={d} />
      </FilaTarjetas>

      {/* Lo reciente: los últimos viajes y, si el agente ya actuó solo (o su lectura falló), lo que hizo. */}
      <FilaTarjetas variante={conHizoSolo ? '6-6' : '12'}>
        <TarjetaViajesRecientes t={t} d={d} sufijo={sufijo} puede={puede} />
        {conHizoSolo ? <TarjetaHizoSolo t={t} d={d} sufijo={sufijo} puede={puede} /> : null}
      </FilaTarjetas>

      <FilaTarjetas variante="12">
        <TarjetaCierres t={t} d={d} />
      </FilaTarjetas>
    </EsqueletoPortada>
  );
}
