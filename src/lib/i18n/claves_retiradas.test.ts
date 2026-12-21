import { describe, it, expect } from 'vitest';
import { CARGADORES, NAMESPACES } from './catalogo';

// Fase 6b (21-dic-2026): las páginas de /admin que se retiraron dejaron cientos de claves sin uso en los diccionarios. Se borraron y
// esta guarda impide que vuelvan: ningún namespace trae claves con el prefijo de una pantalla que ya no existe.
const PREFIJOS_RETIRADOS = [
  'agente_ocr', 'model_ops', 'agente_cuadre', 'agente_whatsapp', 'agente_fase',
  'calidad_evals', 'capacidad_forecast', 'dev_mapa_actividad', 'actividad_codigo', 'saberes',
] as const;

describe('claves de pantallas retiradas de /admin', () => {
  it('ningún diccionario conserva claves de una pantalla que ya no existe', async () => {
    const sobrantes: string[] = [];
    for (const ns of NAMESPACES) {
      const es = (await CARGADORES.es[ns]()) as Record<string, string>;
      for (const clave of Object.keys(es)) {
        if (PREFIJOS_RETIRADOS.some((p) => clave.startsWith(`${p}.`))) sobrantes.push(`${ns}.${clave}`);
      }
    }
    expect(sobrantes).toEqual([]);
  });
});
