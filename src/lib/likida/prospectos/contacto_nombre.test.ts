import { describe, expect, it } from 'vitest';
import { areaDelCargo, empresaEsElContacto, nombreDePila } from './seudonimo';
import { correoPrincipal } from '../agentes/correo_libre';

// 27-dic-2026: había correos en cola con «Buen día, Familia:» y «Buen día, No:». Nombres inventados, formas reales del censo.
describe('nombreDePila — a quién se saluda', () => {
  it.each([
    ['Ricardo Ejemplo (Director General)', 'Ricardo'],
    ['Ing. Ramón Ejemplo', 'Ramón'],
    ['C.P. Laura Ejemplo', 'Laura'],
    ['Don Pedro Ejemplo', 'Pedro'],
    ['DIRECTOR GENERAL: JUAN EJEMPLO PEREZ', 'Juan'],
    ['GERENTE DE OPERACIONES: Ing. Marta Ejemplo', 'Marta'],
    ['MARÍA-JOSÉ EJEMPLO', 'María-José'],
    ['rodrigo ejemplo', 'Rodrigo'],
    ['Raúl Ejemplo — Director General', 'Raúl'],
  ])('«%s» → «%s»', (entrada, esperado) => expect(nombreDePila(entrada)).toBe(esperado));

  it.each([
    'Familia Ejemplo (Dirección General) / J. Ejemplo (Operaciones)', 'No identificado', 'no buscado', 'No disponible',
    'No identificado (Gerente: Eduardo Ejemplo)', 'sin decisor público', 'descartado por criterio de tamaño', 'N/A',
    'Dirección General', 'Director General', 'J. Ejemplo', 'Ma. Ejemplo', 'Transportes Ejemplo', 'DIRECTOR: No encontrado', '',
  ])('sin persona a quien saludar: «%s»', (entrada) => expect(nombreDePila(entrada)).toBe(''));
});

describe('areaDelCargo — una etiqueta fija, nunca el texto capturado', () => {
  it.each([
    ['Ana Ejemplo (Directora General (contacto operativo CANACAR: Luis Ejemplo))', 'dirección general o dueño de la empresa'],
    ['Ana Ejemplo (Titular / Propietaria)', 'dirección general o dueño de la empresa'],
    ['Ana Ejemplo (Directora de Operaciones (Grupo Ejemplo))', 'operaciones'],
    ['GERENTE DE TRÁFICO: Ana Ejemplo', 'tráfico y logística'],
    ['Ana Ejemplo — Contadora, finanzas', 'administración y finanzas'],
    ['Ana Ejemplo (Presidenta del Consejo de Administración)', 'dirección general o dueño de la empresa'],
  ])('«%s» → «%s»', (entrada, esperado) => expect(areaDelCargo(entrada)).toBe(esperado));
  it.each([null, 'Ana Ejemplo', 'No identificado (Gerente General: Eduardo Ejemplo)', 'Ana Ejemplo (contacto)'])(
    'sin puesto: «%s»', (entrada) => expect(areaDelCargo(entrada)).toBeNull());
});

describe('correoPrincipal', () => {
  it.each([
    ['A@x.mx', 'a@x.mx'], ['uno@x.com / rh@x.com', 'uno@x.com'], ['uno@x.com.mx (contacto en padrón; dominio x.com)', 'uno@x.com.mx'],
    ['no tiene', ''], [null, ''],
  ])('«%s» → «%s»', (entrada, esperado) => expect(correoPrincipal(entrada)).toBe(esperado));
});

describe('empresaEsElContacto — la persona física no se menciona a sí misma en tercera persona', () => {
  it.each([
    ['Ana Lopez Ejemplo', 'Ana López Ejemplo (Titular / Propietaria)', true], ['ANA LOPEZ EJEMPLO', 'Lic. Ana López Ejemplo', true],
    ['Transportes Ana López', 'Ana López', false], ['Ana', 'Ana', false], ['Fletes Ejemplo', null, false],
  ])('«%s» con «%s» → %s', (empresa, contacto, esperado) => expect(empresaEsElContacto(empresa, contacto)).toBe(esperado));
});
