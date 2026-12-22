/**
 * Registro de las redirecciones PERMANENTES (308) de /admin: dirección vieja -> dirección nueva. Cada entrada debe tener su stub
 * (`page.tsx` en la dirección vieja que llame `redirigirPermanente(<nueva>, searchParams)`), y la guarda `redirecciones_308.test.ts`
 * lo comprueba en las dos direcciones. El stub se retira cuando no queden enlaces entrantes en código ni runbooks y los registros de
 * acceso de Vercel no muestren visitas (plan maestro 3.3 regla 7). Los seis de las Fases 1 y 2 se retiraron el 21-dic-2026: nada los enlazaba.
 */
export const REDIRECCIONES_308: Readonly<Record<string, string>> = {
  '/admin/usuarios/nuevo': '/admin/equipo',
  // 21-dic-2026: Consumo de IA une las vistas de gasto de IA; Observabilidad se repartió (interruptores en Agentes, latencias en Salud).
  '/admin/techo-ia': '/admin/consumo',
  '/admin/model-ops': '/admin/consumo',
  '/admin/agente-ocr': '/admin/consumo',
  '/admin/agente-cuadre': '/admin/consumo',
  '/admin/agente-whatsapp': '/admin/soporte?conversaciones=1',
  '/admin/observabilidad': '/admin/agentes',
  // Fase 6b (21-dic-2026): fuera del menú según 02-superadmin.md. El Resumen de calidad repetía Corridas; Capacidad era una estimación.
  '/admin/calidad-evals': '/admin/consumo',
  '/admin/capacidad-forecast': '/admin/salud-sistema',
  // Prototipo idéntico (21-dic-2026): los eventos de seguridad y las apps por aprobar son vistas de Cumplimiento.
  '/admin/trust-safety': '/admin/compliance?vista=seguridad',
  '/admin/mcp-clientes': '/admin/compliance?vista=apps',
  '/admin/conversaciones': '/admin/soporte?conversaciones=1',
  '/admin/back-office/contratos': '/admin/back-office/gastos',
  '/admin/evals': '/admin/consumo',
  '/admin/qa': '/admin/consumo',
  // Prototipo idéntico (21-dic-2026): el estudio de marketing sale de la consola; sus piezas se aprueban en Aprobaciones.
  '/admin/marketing': '/admin/vendedores',
};
