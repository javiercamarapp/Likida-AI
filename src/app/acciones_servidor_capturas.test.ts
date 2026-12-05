/* eslint-disable security/detect-non-literal-fs-filename -- recorre rutas fijas del repo */
// Una acción de servidor declarada DENTRO de una página serializa lo que captura de ella. Si captura una función local, el render
// entero falla en producción («Functions cannot be passed directly to Client Components»), y las pruebas que montan la vista no lo ven.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const archivos = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const ruta = join(dir, e.name);
  if (e.isDirectory()) return archivos(ruta);
  return /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [ruta] : [];
});

const esAccion = (n: ts.Node): boolean => {
  if (!ts.isFunctionLike(n)) return false;
  const cuerpo = (n as ts.FunctionLikeDeclaration).body;
  if (!cuerpo || !ts.isBlock(cuerpo)) return false;
  const s = cuerpo.statements[0];
  return !!s && ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && s.expression.text === 'use server';
};

function capturas(ruta: string, texto: string): string[] {
  const sf = ts.createSourceFile(ruta, texto, ts.ScriptTarget.Latest, true);
  const malas: string[] = [];
  const visitar = (n: ts.Node) => {
    if (esAccion(n)) {
      const locales = new Set<string>();
      for (let p = n.parent; p; p = p.parent) {
        const cuerpo = ts.isFunctionLike(p) ? (p as ts.FunctionLikeDeclaration).body : undefined;
        if (!cuerpo || !ts.isBlock(cuerpo)) continue;
        for (const s of cuerpo.statements) {
          if (ts.isFunctionDeclaration(s) && s.name && !esAccion(s)) locales.add(s.name.text);
          if (!ts.isVariableStatement(s)) continue;
          for (const d of s.declarationList.declarations) {
            const v = d.initializer;
            if (v && (ts.isArrowFunction(v) || ts.isFunctionExpression(v)) && !esAccion(v) && ts.isIdentifier(d.name)) locales.add(d.name.text);
          }
        }
      }
      const buscar = (m: ts.Node) => {
        const esPropiedad = ts.isPropertyAccessExpression(m.parent) && m.parent.name === m;
        if (ts.isIdentifier(m) && locales.has(m.text) && !esPropiedad) malas.push(`${ruta}: captura ${m.text}`);
        ts.forEachChild(m, buscar);
      };
      buscar((n as ts.FunctionLikeDeclaration).body!);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return malas;
}

describe('acciones de servidor dentro de páginas', () => {
  it('el detector reconoce una captura', () => {
    expect(capturas('x.tsx', "function P(){const qs=()=>'';async function a(){'use server';qs();}return a}")).toEqual(['x.tsx: captura qs']);
  });

  it('ninguna captura una función local', () => {
    const malas = archivos('src').flatMap((ruta) => {
      const texto = readFileSync(ruta, 'utf8');
      return texto.includes("'use server'") ? capturas(ruta, texto) : [];
    });
    expect(malas).toEqual([]);
  });
});
