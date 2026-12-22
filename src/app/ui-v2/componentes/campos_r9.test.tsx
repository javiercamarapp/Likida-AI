/* eslint-disable security/detect-non-literal-fs-filename -- rutas fijas del propio módulo */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AvisoCompacto } from './aviso';
import { CampoArchivo, CampoFecha, CampoSelect, CampoTexto, CampoTextarea } from './campos';

const fuente = (f: string) => readFileSync(join(__dirname, f), 'utf8');
const css = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');

describe('R9 · campos con estilo del sistema', () => {
  it('CampoTexto/Fecha/Select/Textarea: etiqueta enlazada, name y atributos intactos, obligatorio con asterisco discreto', () => {
    const h = renderToStaticMarkup(
      <form>
        <CampoTexto etiqueta="Folio" name="folio" maxLength={40} obligatorio ayuda="Como en la carta porte" />
        <CampoFecha etiqueta="Inicio" name="fecha" error="Falta la fecha" />
        <CampoSelect etiqueta="Tipo" name="tipo"><option value="a">A</option></CampoSelect>
        <CampoTextarea etiqueta="Notas" name="notas" rows={3} />
      </form>,
    );
    for (const n of ['folio', 'fecha', 'tipo', 'notas']) expect(h, n).toContain(`name="${n}"`);
    expect(h).toContain('type="date"');
    expect(h).toContain('rv-ctl--fecha');
    expect(h).toContain('maxLength="40"');
    // asterisco: discreto, aria-hidden, sin la palabra «(obligatorio)» y sin rojo; la semántica la lleva `required`
    expect(h).toContain('<span class="rv-campo__obl" aria-hidden="true"> *</span>');
    expect(h).toContain('required');
    expect(h).not.toContain('(obligatorio)');
    // error anunciado, control marcado inválido
    expect(h).toContain('role="alert"');
    expect(h).toContain('aria-invalid="true"');
    // cada etiqueta apunta a un id presente
    for (const m of h.matchAll(/for="([^"]+)"/g)) expect(h).toContain(`id="${m[1]}"`);
  });
  it('CampoArchivo: input file real dentro del formulario, oculto con clase accesible, botón y nombre vacío honesto', () => {
    const h = renderToStaticMarkup(<form><CampoArchivo etiqueta="Documento" name="archivo" accept=".pdf" obligatorio /></form>);
    expect(h).toContain('type="file"');
    expect(h).toContain('name="archivo"');
    expect(h).toContain('accept=".pdf"');
    expect(h).toContain('rv-archivo__input');
    expect(h).toContain('rv-archivo__boton');
    expect(h).toContain('Seleccionar archivo');
    expect(h).toContain('Sin archivo seleccionado');
    expect(h).toMatch(/aria-describedby="[^"]*-nombre"/);
    expect(h).not.toContain('style=');
  });
  it('CSS: el input de archivo se oculta SIN display:none (sigue en el tab) y el nombre se trunca con elipsis', () => {
    const c = css('piezas.css');
    const oculto = c.match(/\.rv-archivo__input \{([^}]*)\}/)![1];
    expect(oculto).toContain('clip-path');
    expect(oculto).not.toContain('display: none');
    expect(oculto).not.toContain('visibility');
    const nombre = c.match(/\.rv-archivo__nombre \{([^}]*)\}/)![1];
    for (const t of ['text-overflow: ellipsis', 'overflow: hidden', 'white-space: nowrap', 'min-width: 0']) expect(nombre, t).toContain(t);
    expect(c.match(/\.rv-archivo__boton \{([^}]*)\}/)![1]).toContain('min-height: 32px');
  });
});

describe('R9 · AvisoCompacto', () => {
  it('AvisoCompacto: resumen recortado a 2 líneas por CSS y «Ver más» en <details> solo si hay detalle', () => {
    const h = renderToStaticMarkup(<AvisoCompacto tono="warn" resumen="Resumen corto" mas={<p>Detalle legal completo</p>} />);
    expect(h).toContain('rv-aviso--compacto');
    expect(h).toContain('<details class="rv-aviso__mas">');
    expect(h).toContain('Ver más');
    expect(h).toContain('Detalle legal completo');
    expect(renderToStaticMarkup(<AvisoCompacto resumen="Solo resumen" />)).not.toContain('<details');
    expect(css('piezas.css').match(/\.rv-aviso__resumen \{([^}]*)\}/)![1]).toContain('-webkit-line-clamp: 2');
  });
});

describe('R9 · las piezas nuevas no cruzan funciones servidor → cliente', () => {
  // Una función (o un componente) como prop de un componente de servidor hacia uno 'use client' tumbó producción una vez. Los
  // campos de cliente solo declaran props serializables.
  it('los campos de cliente nuevos no piden funciones ni componentes por props (solo onChange del propio input, que ya existía)', () => {
    const src = fuente('campos.tsx');
    const bloque = src.slice(src.indexOf('interface PropsCampoBase'));
    const tipos = [...bloque.matchAll(/^\s+(\w+)\??: ([^;]+);/gm)].map((m) => [m[1], m[2]] as const);
    for (const [nombre, tipo] of tipos) {
      expect(tipo, `${nombre}: ${tipo}`).not.toMatch(/=>|ComponentType|ElementType|LucideIcon|Function/);
    }
    expect(src).not.toMatch(/icono\??: LucideIcon/);
  });
});
