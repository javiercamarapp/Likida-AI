import { AsyncLocalStorage } from 'node:async_hooks';

// La flota por cuya cuenta sale un mensaje. El freno por plan (`salidas_flota.ts`) decide con ELLA y no con todas las flotas donde
// aparece el teléfono: que un chofer haya trabajado en otra flota, hoy pausada o cancelada, no calla a la que le escribe.
const contexto = new AsyncLocalStorage<string>();

/** Corre `f` sabiendo qué flota envía. Sin flota conocida, corre tal cual (el freno decide por el teléfono). */
export const conFlotaQueEnvia = <T>(tenantId: string | null | undefined, f: () => Promise<T>): Promise<T> =>
  (tenantId ? contexto.run(tenantId, f) : f());

export const flotaQueEnvia = (): string | null => contexto.getStore() ?? null;
