// ═══════════════════════════════════════════════════════════════════════════
// C14 (re-auditoría 1-dic-2026) — LOS AGENTES 2 A 5 SIN INSUMOS.
//
// Las fichas del Inicio ya dicen el modo real de Peajes, Carta Porte, Servicio al cliente y Conductor (08a996958). Lo que faltaba es
// que alguien se ENTERE cuando uno lleva días sin recibir nada que procesar: un latido «ok» en vacío no es un agente trabajando.
// Aquí vive la regla pura (cuántos días sin el último insumo) y el texto de la alerta al equipo de Likida (`alertarOperador`), que
// sale UNA vez al día, en la corrida de la mañana del runner, igual que la de la bandeja sin atender (C21). No escribe a la flota.
// ═══════════════════════════════════════════════════════════════════════════

/** Desde cuántos días sin insumos un agente se reporta. */
export const DIAS_SIN_INSUMOS = 7;

/** Los agentes 2 a 5 del perfil `cinco_agentes` y qué cuenta como su insumo (la lectura vive en `repo.ts`). */
export const AGENTES_CON_INSUMO = [
  { clave: 'peajes', etiqueta: 'Peajes', insumo: 'estado de cuenta de casetas cargado' },
  { clave: 'carta_porte', etiqueta: 'Carta Porte', insumo: 'documento recibido en la bandeja' },
  { clave: 'vigia', etiqueta: 'Servicio al cliente', insumo: 'mensaje de un cliente' },
  { clave: 'conductor', etiqueta: 'Conductor', insumo: 'hito reportado por un operador' },
] as const;

export type AgenteConInsumo = (typeof AGENTES_CON_INSUMO)[number]['clave'];

/** Fecha ISO del último insumo; `null` = nunca recibió uno; `undefined` = no se pudo leer (no se reporta como «sin insumos»). */
export type UltimosInsumos = Partial<Record<AgenteConInsumo, string | null | undefined>>;

export interface AgenteSinInsumos { agente: AgenteConInsumo; dias: number | null }

const MS_DIA = 86_400_000;

/** PURA. Los agentes sin insumo en los últimos `dias` días (o nunca). Una lectura fallida o una fecha ilegible no cuentan. */
export function agentesSinInsumos(ultimos: UltimosInsumos, ahora: Date, dias: number = DIAS_SIN_INSUMOS): AgenteSinInsumos[] {
  const r: AgenteSinInsumos[] = [];
  for (const { clave } of AGENTES_CON_INSUMO) {
    const v = ultimos[clave];
    if (v === undefined) continue;
    if (v === null) { r.push({ agente: clave, dias: null }); continue; }
    const t = Date.parse(v);
    if (!Number.isFinite(t)) continue;
    const transcurridos = Math.floor((ahora.getTime() - t) / MS_DIA);
    if (transcurridos >= dias) r.push({ agente: clave, dias: transcurridos });
  }
  return r;
}

/** PURA. Una línea legible por flota: «Peajes: nunca · Conductor: 12 días». */
export function lineaSinInsumos(faltan: readonly AgenteSinInsumos[]): string {
  const etiqueta = new Map<string, string>(AGENTES_CON_INSUMO.map((a) => [a.clave, a.etiqueta]));
  return faltan.map((f) => `${etiqueta.get(f.agente) ?? f.agente}: ${f.dias === null ? 'nunca' : `${f.dias} días`}`).join(' · ');
}
