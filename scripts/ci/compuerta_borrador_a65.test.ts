import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decidir, prefijosBorrador, prefijosAplicables, prefijosMigraciones } from './compuerta-deploy.mjs';

// ═══════════════════════════════════════════════════════════════════════════
// A65-OP-01 (CRÍTICO, auditoría 65) — LA COMPUERTA SE BLOQUEABA PARA SIEMPRE.
//
// `decidir()` coteja el CONJUNTO de prefijos del repo contra `migracion.aplicados`
// del health y bloquea si falta UNO. No tenía forma de saber que una migración
// del repo está escrita A PROPÓSITO para no aplicarse:
//
//   supabase/migrations/1030_r1_superadmin_exige_aal2.sql  — existe en el repo
//   supabase/APLICAR-EN-PRODUCCION.md:304  «BORRADOR, NO APLICAR SIN LA LISTA»
//   supabase/APLICAR-EN-PRODUCCION.md:318  «La 1030 es un borrador aparte y NO
//                                           forma parte de esta tanda»
//
// Es decir: en cuanto se apliquen 1016-1029 y 1031-1033, `faltantes` queda en
// `['1030']` y NO se vacía nunca, porque el documento ordena no aplicarla. Todo
// `[deploy]` queda bloqueado de forma PERMANENTE, y `salud-produccion.yml` pinta
// el mismo veredicto en rojo cada vez. La única salida a la vista,
// `[deploy:forzar]`, anula el cotejo ENTERO —1016 incluida—, así que el remedio
// documentado destruye justo la propiedad que la compuerta existe para sostener.
//
// La regla ahora: un borrador se declara EN SU PROPIO ARCHIVO con
// `-- COMPUERTA: BORRADOR`, se excluye del cotejo, y la compuerta lo DICE en voz
// alta al construir. Un borrador silencioso sería peor que el bloqueo.
// ═══════════════════════════════════════════════════════════════════════════

/** Health con el CONJUNTO completo, que es el camino fuerte de `decidir()`. */
const conAplicados = (aplicados: string[]) => ({
  ok: true,
  status: 'ok',
  migracion: { base: aplicados[aplicados.length - 1], codigo: aplicados[aplicados.length - 1], atras: 0, aplicados },
});

const REPO = ['1028', '1029', '1030', '1031'];
const BASE_SIN_1030 = ['1028', '1029', '1031'];

describe('A65-OP-01: un borrador declarado no bloquea el deploy para siempre', () => {
  it('REPRODUCE EL BUG: sin declarar borradores, la 1030 bloquea aunque todo lo demás esté aplicado', () => {
    const v = decidir({
      asunto: 'feat: algo [deploy]', codigo: '1031', prefijosCodigo: REPO, health: conAplicados(BASE_SIN_1030),
    });
    expect(v.construir).toBe(false);
    expect(v.nivel).toBe('error');
    expect(v.motivo).toContain('1030');
  });

  it('con la 1030 declarada borrador: construye, y lo DICE en el motivo', () => {
    const v = decidir({
      asunto: 'feat: algo [deploy]', codigo: '1031', prefijosCodigo: REPO, borradores: ['1030'], health: conAplicados(BASE_SIN_1030),
    });
    expect(v.construir).toBe(true);
    expect(v.nivel).toBe('ok');
    // No basta con dejar pasar: un borrador excluido en silencio es el siguiente hallazgo.
    expect(v.motivo).toContain('1030');
    expect(v.motivo.toLowerCase()).toContain('borrador');
  });

  it('NO abre un hueco: una migración que falta y NO es borrador sigue bloqueando', () => {
    const v = decidir({
      asunto: 'feat: algo [deploy]', codigo: '1031', prefijosCodigo: REPO, borradores: ['1030'],
      health: conAplicados(['1028', '1030']), // faltan 1029 y 1031, ninguna es borrador
    });
    expect(v.construir).toBe(false);
    expect(v.nivel).toBe('error');
    expect(v.motivo).toContain('1029');
    expect(v.motivo).toContain('1031');
  });

  it('un borrador que SÍ se aplicó no estorba: sigue construyendo', () => {
    const v = decidir({
      asunto: 'feat: algo [deploy]', codigo: '1031', prefijosCodigo: REPO, borradores: ['1030'], health: conAplicados(REPO),
    });
    expect(v.construir).toBe(true);
    expect(v.nivel).toBe('ok');
  });

  it('declarar borrador NO exime del cotejo débil cuando el health es viejo (sin `aplicados`)', () => {
    // Sin `aplicados` el cotejo es máximo contra máximo. `codigo` lo calcula el llamador
    // ya sin borradores (ver `prefijosAplicables`), así que aquí llega '1031' y la base en
    // '1029' sigue bloqueando: el borrador no puede volverse una puerta de escape.
    const v = decidir({
      asunto: 'feat: algo [deploy]', codigo: '1031', prefijosCodigo: REPO, borradores: ['1030'],
      health: { ok: true, status: 'ok', migracion: { base: '1029', codigo: '1031', atras: 2 } },
    });
    expect(v.construir).toBe(false);
    expect(v.nivel).toBe('error');
  });
});

describe('A65-OP-01: el borrador se declara en su propio archivo', () => {
  const conDir = (archivos: Record<string, string>, f: (dir: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), 'compuerta-borrador-'));
    try {
      for (const [nombre, texto] of Object.entries(archivos)) writeFileSync(join(dir, nombre), texto);
      f(dir);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  it('lee la marca `-- COMPUERTA: BORRADOR` de la cabecera', () => {
    conDir({
      '0900_normal.sql': '-- 0900 algo\nselect 1;\n',
      '0901_borrador.sql': '-- 0901 — lo que sea\n-- COMPUERTA: BORRADOR (ver APLICAR-EN-PRODUCCION.md)\nselect 1;\n',
    }, (dir) => {
      expect(prefijosBorrador(dir)).toEqual(['0901']);
      expect(prefijosAplicables(dir)).toEqual(['0900']);
      // `prefijosMigraciones` sigue devolviendo TODO: otros llamadores dependen de eso
      // (`verificar-migraciones-aplicadas.mjs` verifica el repo entero).
      expect(prefijosMigraciones(dir)).toEqual(['0900', '0901']);
    });
  });

  it('la marca tiene que ser deliberada: mencionar la palabra en prosa no cuenta', () => {
    conDir({
      '0900_habla_de_borradores.sql': '-- 0900 — esta migración salió de un BORRADOR anterior y NO APLICAR era el plan viejo\nselect 1;\n',
    }, (dir) => {
      expect(prefijosBorrador(dir)).toEqual([]);
      expect(prefijosAplicables(dir)).toEqual(['0900']);
    });
  });

  it('el repo REAL declara la 1030 como borrador, y es la única', () => {
    // Si alguien aplica la 1030 y le quita la marca, esto cambia a `[]` y hay que
    // actualizar la lista aquí: es el punto, que el cambio se vea.
    expect(prefijosBorrador()).toEqual(['1030']);
    expect(prefijosAplicables()).not.toContain('1030');
  });
});
