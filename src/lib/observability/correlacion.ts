import { AsyncLocalStorage } from 'node:async_hooks';

// ═══════════════════════════════════════════════════════════════════════════
// ID DE CORRELACIÓN (auditoría 30-nov, C28, H16-06).
//
// Una corrida de cron (o cualquier trabajo de fondo) corre dentro de
// `conCorrelacion(nuevaCorrelacion(), fn)` y cada línea del logger emitida en
// ese contexto lleva `rid`. Así se agrupan las líneas de una misma corrida sin
// depender de la hora aproximada.
//
// Solo servidor (`node:async_hooks`). El logger NO importa este módulo —también
// corre en el navegador—: lo lee por un gancho en `globalThis` que este módulo
// registra al cargarse. Sin este módulo cargado, el logger no emite `rid`.
//
// Forma del ID: `rid_` + 12 hex. No coincide con ninguna regla del redactor
// (ni teléfono, ni UUID, ni RFC), así que sobrevive igual en log y en Sentry.
// ═══════════════════════════════════════════════════════════════════════════

const almacen = new AsyncLocalStorage<string>();
const GANCHO = Symbol.for('likida.correlacion');
(globalThis as unknown as Record<symbol, unknown>)[GANCHO] = () => almacen.getStore();

/** ID nuevo para una corrida. */
export function nuevaCorrelacion(): string {
  return `rid_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/** Corre `fn` con `id` como correlación de todo lo que se emita dentro (también tras `await`). */
export function conCorrelacion<T>(id: string, fn: () => T): T {
  return almacen.run(id, fn);
}

/** La correlación vigente, o `undefined` fuera de una corrida. */
export function idCorrelacionActual(): string | undefined {
  return almacen.getStore();
}
