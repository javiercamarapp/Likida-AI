import type { Conector } from '@/lib/likida/conexiones';
import type { EvaluacionFuente } from '@/lib/likida/fuentes/estado';
import type { RegistroWebhook } from '@/lib/likida/fuentes/registro_webhook';

// ═══════════════════════════════════════════════════════════════════════════
// LAS CINCO FUENTES DE LA PANTALLA, juzgadas con lo ya leído. Módulo PURO: no consulta y no escribe copy.
// «Conectada» exige una señal real y reciente (o, en timbrado, la emisión encendida): una variable de entorno o una credencial guardada no bastan.
// ═══════════════════════════════════════════════════════════════════════════

export type IdTarjeta = 'tms' | 'correo' | 'gps' | 'whatsapp' | 'timbrado';
export const IDS_TARJETA: readonly IdTarjeta[] = ['tms', 'correo', 'gps', 'whatsapp', 'timbrado'];
export type EstadoTarjeta = 'conectada' | 'parcial' | 'sin_conectar' | 'sin_dato';

export interface TarjetaFuente {
  id: IdTarjeta;
  estado: EstadoTarjeta;
  /** Epoch ms de la última señal real; `null` = no hay ninguna (o no se pudo leer). */
  ultimaMs: number | null;
  /** La cuenta de demostración enseña conexiones simuladas y lo tiene que decir. */
  simulada: boolean;
  /** Emisión de CFDI en modo de ensayo: no es una falla, es una decisión. */
  ensayo: boolean;
  evaluacion: EvaluacionFuente | null;
  conector: Conector | null;
}

const DE_CONECTOR: Record<IdTarjeta, Conector['id'] | null> = { tms: null, correo: 'correo', gps: 'rastreo', whatsapp: 'whatsapp', timbrado: 'timbrado' };

function deEvaluacion(e: EvaluacionFuente | null): EstadoTarjeta {
  if (!e || e.estado === null) return 'sin_dato';
  return e.estado === 'al_dia' ? 'conectada' : e.estado === 'sin_conectar' ? 'sin_conectar' : 'parcial';
}

export function armarTarjetas({ conectores, evaluaciones, registro, ahoraMs }: {
  conectores: readonly Conector[]; evaluaciones: readonly EvaluacionFuente[]; registro: RegistroWebhook | null; ahoraMs: number;
}): TarjetaFuente[] {
  return IDS_TARJETA.map((id) => {
    const conector = conectores.find((c) => c.id === DE_CONECTOR[id]) ?? null;
    const evaluacion = id === 'timbrado' ? null : evaluaciones.find((e) => e.id === id) ?? null;
    const simulada = conector?.nombre.endsWith(' (simulado)') ?? false;
    const base = { id, conector, evaluacion, simulada, ensayo: false, ultimaMs: evaluacion && evaluacion.haceMs !== null ? ahoraMs - evaluacion.haceMs : null };
    if (id === 'timbrado') {
      if (!conector || conector.estado === 'no_medible') return { ...base, estado: 'sin_dato' };
      return { ...base, ensayo: conector.estado === 'ensayo', estado: conector.estado === 'listo' ? 'conectada' : conector.estado === 'sin_configurar' ? 'sin_conectar' : 'parcial' };
    }
    if (id === 'tms') {
      // El TMS puede EMPUJAR (webhook) o ser LEÍDO: cualquiera de las dos señales reales cuenta. Si el registro no se pudo leer y la otra vía no
      // está puesta, no se afirma «sin conectar».
      const empuje = registro?.empujes[0] ? Date.parse(registro.empujes[0].en) : null;
      const porLectura = deEvaluacion(evaluacion);
      const estado = empuje !== null ? 'conectada' : registro === null && porLectura === 'sin_conectar' ? 'sin_dato' : porLectura;
      return { ...base, estado, ultimaMs: empuje === null ? base.ultimaMs : Math.max(empuje, base.ultimaMs ?? 0) };
    }
    return { ...base, estado: simulada ? 'conectada' : deEvaluacion(evaluacion) };
  });
}

/** Las tres cifras de arriba más lo que no se pudo leer: siempre suman el total. */
export function contarTarjetas(ts: readonly TarjetaFuente[]): Record<EstadoTarjeta, number> {
  const n: Record<EstadoTarjeta, number> = { conectada: 0, parcial: 0, sin_conectar: 0, sin_dato: 0 };
  for (const t of ts) n[t.estado] += 1;
  return n;
}
