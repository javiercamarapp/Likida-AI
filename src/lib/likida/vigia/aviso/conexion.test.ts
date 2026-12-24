import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AVISO_AUTOMATICO_CONECTADO } from './conexion';
import { crearDepsVigia } from '../deps';

// CT-A345-03: la bandera de las pantallas debe decir lo mismo que el cableado real.
describe('el aviso automático de viaje: la bandera dice lo que el cableado hace', () => {
  it('la ruta real del cron pasa el puerto de avisos a crearDepsVigia, y la bandera lo dice', () => {
    const ruta = readFileSync(join(process.cwd(), 'src/app/api/cron/vigia/route.ts'), 'utf8');
    expect(AVISO_AUTOMATICO_CONECTADO).toBe(/crearDepsVigia\(\{\s*avisos:\s*crearPuertoAvisosCron\(/.test(ruta));
  });

  it('fuera del cron nadie lo recibe: crearDepsVigia() a secas (webhook, panel) no corre la pasada de avisos', () => {
    expect(crearDepsVigia().avisos).toBeNull();
  });
});
