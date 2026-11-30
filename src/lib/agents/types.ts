import type { ModelRole } from '@/lib/llm/models';

export type AgentName = 'liquidacion';

export interface AgentConfig {
  name: AgentName;
  /** Rol de modelo (ver llm/models.ts) — el ruteo elige el slug concreto. */
  role: ModelRole;
  description: string;
  /** Nombres de tools registradas (llm/tool-executor.ts). */
  tools: string[];
  systemPromptKey: string;
}

/** Contexto del tenant (flota) inyectado al prompt del agente. */
export interface TenantContext {
  tenantId: string;
  nombreFlota: string;
  /** Nombre con el que se presenta el agente por WhatsApp (ej. "Likida"). */
  agentName: string;
  timezone: string;
  /** C39 / H20-03: perfil de la flota; el prompt del analista ajusta su conocimiento y sus reglas a lo que la cuenta tiene. */
  perfil?: 'cinco_agentes' | null;
}
