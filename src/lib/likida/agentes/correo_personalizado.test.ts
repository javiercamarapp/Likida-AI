import { describe, it, expect } from 'vitest';
import { AREAS, CASO, HALLAZGOS, alcanzaParaPersonalizar, armarCorreo, hechosDeNotas, rematePropio, revisarTexto, type SalidaCorreo } from './correo_personalizado';
import { NOMBRES_TRACCION_CAZADOS } from '../traccion';

const NOTAS = `CANACAR (directorio de socios) 17-ago-2026: Autotransporte de Carga General · 11 a 50 personas · Calle Falsa 1 · 31 sucursales registradas en CANACAR (Ahome, Sinaloa)
=== INVESTIGACIÓN ===
DIRECTOR: Persona Inventada
LINKEDIN DIRECTOR: https://linkedin.com/in/persona
HISTORIA: Arrastre de contenedores entre el puerto y Mexicali.
FLOTA: no encontrado
TODOS LOS CORREOS: persona@ejemplo.mx
OTROS CONTACTOS: 6641234567`;

const BUENO: SalidaCorreo = {
  asunto: 'Contenedores entre el puerto y Mexicali',
  apertura: 'Fletes Ejemplo arrastra contenedores entre el puerto y Mexicali. En ese servicio el cliente pregunta por la caja hasta que entra al patio.',
  necesidad: 'Para quien lleva los viajes, sirve saber dónde va cada contenedor sin llamarle a nadie.',
  entrada_areas: 'En Fletes Ejemplo lo vería así:',
  areas: [{ clave: 'servicio_cliente', detalle: 'por contenedor' }, { clave: 'liquidaciones', detalle: null }],
  datos_usados: 'historia',
};
const revisa = (cambio: Partial<SalidaCorreo>) => revisarTexto({ ...BUENO, ...cambio }, 'Red: 31 sucursales', 'Fletes Ejemplo, S.A.', 'Mexicali, Baja California');

describe('hechosDeNotas', () => {
  it('toma los datos de operación y nunca los de personas', () => {
    const h = hechosDeNotas(NOTAS);
    expect(h).toContain('Giro (padrón CANACAR): Autotransporte de Carga General');
    expect(h).toContain('Red: 31 sucursales');
    expect(h).toContain('Historia: Arrastre de contenedores entre el puerto y Mexicali');
    expect(h.join('\n')).not.toMatch(/Persona Inventada|linkedin|@|664|no encontrado/);
  });
  it('sin notas no hay hechos', () => expect(hechosDeNotas(null)).toEqual([]));
});

describe('alcanzaParaPersonalizar', () => {
  it('giro y tamaño del padrón no alcanzan; un hecho de operación, sí', () => {
    expect(alcanzaParaPersonalizar([])).toBe(false);
    expect(alcanzaParaPersonalizar(['Giro (padrón CANACAR): Carga', 'Tamaño (padrón CANACAR): 0 a 10 personas'])).toBe(false);
    expect(alcanzaParaPersonalizar(['Historia: algo'])).toBe(true);
  });
  it('lo que la investigación descartó no deja hechos', () => {
    expect(hechosDeNotas('HISTORIA: No es empresa de transporte, solo un registro fiscal')).toEqual([]);
    expect(hechosDeNotas('ENCAJE LIKIDA: NO\nHISTORIA: Escuela de manejo')).toEqual([]);
    expect(hechosDeNotas('ENCAJE LIKIDA: no evaluado\nHISTORIA: Fletes a Sonora')).toEqual(['Historia: Fletes a Sonora']);
  });
  it('el nombre del fundador se queda fuera', () => {
    expect(hechosDeNotas('HISTORIA: Empresa familiar fundada por el Mtro. Fulano de Tal, con distribución urbana')[0])
      .toBe('Historia: Empresa familiar, con distribución urbana');
  });
});

describe('rematePropio', () => {
  it('quita el remate que repite la frase base y deja el que agrega algo', () => {
    expect(rematePropio('casetas', 'comparar cobros con unidad, ejes y viaje')).toBeNull();
    expect(rematePropio('casetas', ', en cada tramo hacia la frontera.')).toBe('en cada tramo hacia la frontera');
    expect(rematePropio('casetas', null)).toBeNull();
  });
});

describe('revisarTexto', () => {
  it('deja pasar un texto fiel a la ficha', () => expect(revisa({})).toBeNull());
  it('acepta una cifra que sí está en la ficha y rechaza la que no', () => {
    expect(revisa({ asunto: 'Liquidar en 31 sucursales a la vez' })).toBeNull();
    expect(revisa({ asunto: 'Liquidar en 45 sucursales a la vez' })).toMatch(/45/);
  });
  it.each([
    ['precio', { apertura: `${BUENO.apertura} Cuesta $35.` }],
    ['liga', { apertura: `${BUENO.apertura} Vea https://x.mx` }],
    ['promesa', { apertura: `${BUENO.apertura} Le garantizamos el resultado.` }],
    ['clientes', { apertura: `${BUENO.apertura} Lo usan nuestros clientes.` }],
    ['temperatura', { areas: [{ clave: 'servicio_cliente', detalle: 'con la temperatura a la mano' }, BUENO.areas[1]] }],
    ['folleto', { asunto: 'Gestión integral en Mexicali para todos' }],
    ['le dice su puesto', { necesidad: 'Usted, como director de la empresa, necesita ver los viajes que no cuadran.' }],
    ['supone un puesto', { necesidad: 'Desde la dirección sirve ver qué viajes no cuadran sin pedir el reporte.' }],
    ['necesidad vacía', { necesidad: 'Le sirve.' }],
    ['marcador', { apertura: `${BUENO.apertura} {{NOMBRE}} ya lo sabe.` }],
    ['un área', { areas: [BUENO.areas[0]] }],
    ['área repetida', { areas: [BUENO.areas[0], BUENO.areas[0]] }],
    ['genérico', { asunto: 'La liquidación de sus viajes', apertura: 'Su empresa hace transporte de carga y seguramente alguien junta los comprobantes al final de cada viaje a mano.', entrada_areas: 'Empezaría por esto:' }],
  ])('rechaza: %s', (_n, cambio) => expect(revisa(cambio as Partial<SalidaCorreo>)).not.toBeNull());
});

describe('armarCorreo', () => {
  it('cuenta lo de la flota sin identificarla y cabe en la plantilla', () => {
    const { cuerpo } = armarCorreo({ ...BUENO, areas: [...BUENO.areas, { clave: 'casetas', detalle: ', en cada tramo.' }] }, 'Javier Cámara', 'Paul');
    expect(cuerpo.split('\n\n').length).toBeLessThanOrEqual(12);
    expect(cuerpo).toContain('Buen día, Paul:');
    expect(cuerpo).toContain('Soy Javier Cámara, de Likida.');
    expect(cuerpo).toContain('reclamar, en cada tramo.');
    expect(cuerpo).not.toContain('{{');
  });
  it('solo cuenta lo que vimos en las áreas que se le proponen', () => {
    const { cuerpo } = armarCorreo(BUENO, 'Javier Cámara', null);
    expect(cuerpo).toContain(HALLAZGOS.servicio_cliente);
    expect(cuerpo).not.toContain(HALLAZGOS.casetas);
    expect(cuerpo).toContain(BUENO.necesidad);
  });
  it('con el área de la persona en la ficha, sí puede hablarle desde ahí', () => {
    const d = { ...BUENO, necesidad: 'Desde la dirección sirve ver qué viajes no cuadran sin pedir el reporte.' };
    expect(revisarTexto(d, '', 'Fletes Ejemplo', null, 'dirección general o dueño de la empresa')).toBeNull();
  });
  it('el texto fijo no trae nombres, cifras ni guion largo', () => {
    const fijo = [...CASO, ...Object.values(HALLAZGOS), ...Object.values(AREAS)].join('\n');
    for (const n of NOMBRES_TRACCION_CAZADOS) expect(fijo.toLowerCase()).not.toContain(n.toLowerCase());
    expect(fijo).not.toMatch(/\d|—|%|\$/);
  });
});
