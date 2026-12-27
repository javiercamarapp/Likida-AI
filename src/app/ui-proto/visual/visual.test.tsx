import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup as pintar } from 'react-dom/server';
import { Kpi, Vacio } from '../piezas';
import { Ilustracion, RENDERS } from './ilustracion';
import { Anillo, Calendario, Cascada, Comparacion, Franja, Puntos } from './graficas-visual';

describe('renders', () => {
  it('cada uno existe en sus dos tamaños y pesa lo acordado', () => {
    const archivos = readdirSync('public/images/visual');
    for (const r of RENDERS) for (const lado of [288, 640]) expect(archivos).toContain(`${r}-${lado}.webp`);
    // Los que se pasan de peso: 16 KB el de 288 y 60 KB el de 640.
    const pesados = (args: string[]) => execFileSync('find', args, { encoding: 'utf8' }).trim();
    expect(pesados(['public/images/visual', '-name', '*-288.webp', '-size', '+16000c'])).toBe('');
    expect(pesados(['public/images/visual', '-name', '*-640.webp', '-size', '+60000c'])).toBe('');
  });
  it('son decorativos y reservan su hueco', () => {
    const h = pintar(<Ilustracion nombre="caseta" lado={96} />);
    expect(h).toContain('alt=""');
    expect(h).toContain('width="96"');
    expect(h).toContain('height="96"');
  });
  it('un vacío lleva render; un error de lectura y lo resuelto llevan placa', () => {
    expect(pintar(<Vacio titulo="x" icono="toll" />)).toContain('/images/visual/caseta-288.webp');
    expect(pintar(<Vacio titulo="x" icono="alert" />)).not.toContain('<img');
    expect(pintar(<Vacio titulo="x" icono="checkc" />)).not.toContain('<img');
    expect(pintar(<Vacio titulo="x" icono="toll" render={null} />)).not.toContain('<img');
  });
  it('el inicio de sesión no los usa', () => {
    expect(readFileSync(join(process.cwd(), 'src/app/login/page.tsx'), 'utf8')).not.toContain('images/visual');
  });
});

describe('gráficas: lo que no cuadra no se dibuja', () => {
  const partes = [{ etiqueta: 'a', valor: 60, tono: 'tinta' }, { etiqueta: 'b', valor: 40, tono: 'claro' }] as const;
  it('Franja exige que las partes den el total', () => {
    expect(pintar(<Franja partes={partes} total={100} aria="t" />)).toContain('flex-grow:60');
    expect(pintar(<Franja partes={partes} total={101} aria="t" />)).toBe('');
    expect(pintar(<Franja partes={[]} aria="t" />)).toBe('');
  });
  it('Cascada exige que inicio y pasos den el final, y ubica cada resta donde quedó la anterior', () => {
    const inicio = { etiqueta: 'Bruto', valor: 100 };
    const pasos = [{ etiqueta: 'Anticipo', valor: -30 }, { etiqueta: 'Reembolso', valor: 10 }];
    const h = pintar(<Cascada inicio={inicio} pasos={pasos} fin={{ etiqueta: 'Neto', valor: 80 }} aria="t" />);
    expect(h).toContain('left:70%;width:30%');
    expect(pintar(<Cascada inicio={inicio} pasos={pasos} fin={{ etiqueta: 'Neto', valor: 81 }} aria="t" />)).toBe('');
  });
  it('Anillo no acepta más hecho que total, ni un total de cero', () => {
    expect(pintar(<Anillo hecho={5} total={4} aria="t" />)).toBe('');
    expect(pintar(<Anillo hecho={0} total={0} aria="t" />)).toBe('');
    expect(pintar(<Anillo hecho={1} total={4} aria="t" />)).toContain('25%');
  });
  it('Calendario distingue sin dato de cero y empieza en su día de la semana', () => {
    const h = pintar(<Calendario aria="t" iniciales={['L', 'M', 'M', 'J', 'V', 'S', 'D']} dias={[
      { dia: '2026-12-01', valor: 0, texto: '1 dic: 0' }, { dia: '2026-12-02', valor: null, texto: '2 dic: sin dato' }, { dia: '2026-12-03', valor: 8, texto: '3 dic: 8' }]} />);
    expect(h).toContain('vz-cal-c n0');
    expect(h).toContain('vz-cal-c nnd');
    expect(h).toContain('vz-cal-c n4');
    expect(h.match(/<span><\/span>/g)).toHaveLength(1);
  });
  it('Puntos y Comparacion callan sin datos', () => {
    expect(pintar(<Puntos partes={partes.map((p) => ({ ...p, valor: 0 }))} aria="t" />)).toBe('');
    expect(pintar(<Comparacion actual={{ etiqueta: 'a', valor: 0 }} anterior={{ etiqueta: 'b', valor: 0 }} />)).toBe('');
  });
});

it('Kpi con ícono conserva etiqueta y valor', () => {
  const h = pintar(<Kpi etiqueta="Por decidir" valor="3" icono="receipt" />);
  expect(h).toContain('kpi-c');
  expect(h).toContain('Por decidir');
});
