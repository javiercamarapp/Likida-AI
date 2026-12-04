import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EVENTOS_CLIENTE, EVENTO_CLIENTE_NO_RECONOCIDO, EVENTO_CLIENTE_SIN_NOMBRE, nombreDeEventoCliente,
} from './eventos_cliente';

// F21 (escaneo Claude Security, 2-dic-2026): la lista de nombres de /api/client-error es CERRADA. Esta prueba
// tiene dos mitades: la función (qué sale de cada entrada) y la guarda de deriva — si alguien crea un error
// boundary nuevo (o un `logger.error` en un componente de cliente) con un nombre que no está en la lista, el
// servidor lo registraría como `evento_no_reconocido` y el fallo legítimo se perdería en silencio.

describe('nombreDeEventoCliente', () => {
  it('un nombre de la lista sale idéntico', () => {
    for (const n of EVENTOS_CLIENTE) expect(nombreDeEventoCliente(n)).toBe(n);
  });
  it('vacío = sin_evento; cualquier otra cosa = un único nombre fijo', () => {
    expect(nombreDeEventoCliente('')).toBe(EVENTO_CLIENTE_SIN_NOMBRE);
    for (const n of ['x', 'app.global_error2', 'a.b.c.d', 'app.global_error.', 'Error: usuario 12345', 'APP.GLOBAL_ERROR']) {
      expect(nombreDeEventoCliente(n)).toBe(EVENTO_CLIENTE_NO_RECONOCIDO);
    }
  });
  it('la salida está acotada: nunca hay más de |lista| + 2 valores posibles, sea cual sea la entrada', () => {
    const salidas = new Set<string>();
    for (let i = 0; i < 500; i++) salidas.add(nombreDeEventoCliente(`evento.numero_${i}`));
    for (const n of EVENTOS_CLIENTE) salidas.add(nombreDeEventoCliente(n));
    salidas.add(nombreDeEventoCliente(''));
    expect(salidas.size).toBe(EVENTOS_CLIENTE.length + 2);
  });
});

// ── Guarda de deriva ───────────────────────────────────────────────────────
const RAIZ_APP = join(process.cwd(), 'src', 'app');

function fuentesDeCliente(dir: string, acc: string[] = []): string[] {
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules') continue;
      fuentesDeCliente(ruta, acc);
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
      acc.push(ruta);
    }
  }
  return acc;
}

describe('guarda de deriva: todo nombre que el navegador manda a /api/client-error está en la lista', () => {
  const lista = new Set<string>(EVENTOS_CLIENTE);
  const hallados: Array<{ archivo: string; nombre: string }> = [];

  for (const archivo of fuentesDeCliente(RAIZ_APP)) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename
    const texto = readFileSync(archivo, 'utf8');
    if (!/^\s*['"]use client['"]/m.test(texto)) continue; // solo código que corre en el navegador
    // (a) los segmentos pasan su nombre a ErrorPanel: evento="admin.boundary"
    for (const m of texto.matchAll(/\bevento=["']([^"']+)["']/g)) hallados.push({ archivo, nombre: m[1] });
    // (b) cualquier logger.error/warn de un componente de cliente se replica a /api/client-error
    for (const m of texto.matchAll(/logger\.(?:error|warn)\(\s*['"]([^'"]+)['"]/g)) hallados.push({ archivo, nombre: m[1] });
  }

  it('encuentra los boundaries conocidos (si no, la guarda estaría ciega)', () => {
    const nombres = new Set(hallados.map((h) => h.nombre));
    for (const n of EVENTOS_CLIENTE) expect(nombres.has(n), `ningún componente de cliente manda ${n}`).toBe(true);
  });

  it('ningún componente de cliente manda un nombre fuera de la lista', () => {
    const fuera = hallados.filter((h) => !lista.has(h.nombre)).map((h) => `${h.archivo.replace(RAIZ_APP, 'src/app')}: ${h.nombre}`);
    expect(fuera, `agrega el nombre a EVENTOS_CLIENTE (eventos_cliente.ts) o el servidor lo registrará como evento_no_reconocido:\n${fuera.join('\n')}`).toEqual([]);
  });
});
