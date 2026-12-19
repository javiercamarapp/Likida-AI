import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { AGENTES_VIGILADOS } from './salud_agentes';

// A77-AGE-01: la fila de Cobranza vigilaba el latido del cron `runner`, que NO la
// despacha (`runner_habilitado` nace `false`, 0123:36, y `cobranza` no está en
// `AGENTES_DESPACHABLES`). Quien la corre es `escalar`. Con el par torcido la
// vigilancia falla en las dos direcciones: `escalar` muerto deja a Cobranza sin
// contactar choferes mientras la fila dice `al_dia` (dejar de correr no deja una
// corrida `fallo`, deja AUSENCIA de corridas), y `runner` muerto abre una tarea
// `falla_de_agente` sobre un agente sano.
//
// La prueba DERIVA el par del fuente en vez de escribirlo a mano: así un cambio de
// cron, o un agente que se mude de ruta, la pone roja sola. Escribirlo a mano es
// la clase de guarda que la ronda 76 documentó cuatro veces (A76-PRU-01..04): deja
// de EJECUTAR el código y pasa a enumerarlo.

const DIR_CRONS = 'src/app/api/cron';

/** El cron cuyo `route.ts` llama de verdad al motor global del agente. */
function cronQueLlama(simbolo: string): string[] {
  return readdirSync(DIR_CRONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => {
      const encontrados: string[] = [];
      for (const ruta of [`${DIR_CRONS}/${d.name}/route.ts`, `${DIR_CRONS}/${d.name}/cola/route.ts`]) {
        let src: string;
        try { src = readFileSync(ruta, 'utf8'); } catch { continue; }
        // la llamada, no el `import` ni un comentario
        const sinComentarios = src.split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
        if (new RegExp(`(?<!import\\s*\\{[^}]*)\\b${simbolo}\\s*\\(`).test(sinComentarios)) encontrados.push(d.name);
      }
      return encontrados;
    });
}

describe('AGENTES_VIGILADOS — el cron vigilado es el que de verdad despacha (A77-AGE-01)', () => {
  it('Cobranza se vigila contra el cron que ejecuta su motor global', () => {
    const quienes = cronQueLlama('ejecutarCobranzaGlobal');
    // Si esto cambia, el par de abajo hay que recalcularlo, no parchearlo.
    expect(quienes, 'se esperaba exactamente un cron llamando a ejecutarCobranzaGlobal').toHaveLength(1);

    const fila = AGENTES_VIGILADOS.find((a) => a.id === 'cobranza');
    expect(fila, 'la fila de Cobranza desapareció de AGENTES_VIGILADOS').toBeDefined();
    expect(
      fila!.cron,
      `Cobranza la corre el cron \`${quienes[0]}\`, pero su salud se mide contra el latido de \`${fila!.cron}\`: ` +
      'un latido sano de otro cron no dice nada de este agente',
    ).toBe(quienes[0]);
  });

  it('el cron vigilado de cada fila existe en el inventario de crons', async () => {
    const { CRONS } = await import('@/lib/admin/salud');
    for (const a of AGENTES_VIGILADOS) {
      if (!a.cron) continue;
      expect(CRONS as readonly string[], `${a.id} vigila un cron que no existe: ${a.cron}`).toContain(a.cron);
    }
  });
});
