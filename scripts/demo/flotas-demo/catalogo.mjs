// ═══════════════════════════════════════════════════════════════════════════
// Catálogo SINTÉTICO de las flotas demo: ciudades reales (para que el mapa
// las ubique), empresas y personas INVENTADAS. Ningún nombre es de un cliente
// real ni sale de la flota real; las razones sociales llevan la marca de
// demostración en el RFC genérico XAXX010101000 cuando no es la flota.
//
// Las ciudades usan EXACTAMENTE el nombre de src/lib/likida/geo/ciudades.ts:
// el mapa geocodifica `viaje.origen/destino` por el texto antes de la coma.
// ═══════════════════════════════════════════════════════════════════════════

/** Ciudades con su centro (mismas coordenadas que ciudades.ts), estado y CP. */
export const CIUDADES = {
  MTY: { nombre: 'Monterrey', estado: 'N.L.', lat: 25.67, lng: -100.31, cp: '64000' },
  NLD: { nombre: 'Nuevo Laredo', estado: 'Tamps.', lat: 27.48, lng: -99.51, cp: '88000' },
  SAL: { nombre: 'Saltillo', estado: 'Coah.', lat: 25.42, lng: -101.0, cp: '25000' },
  SLP: { nombre: 'San Luis Potosí', estado: 'S.L.P.', lat: 22.15, lng: -100.98, cp: '78000' },
  QRO: { nombre: 'Querétaro', estado: 'Qro.', lat: 20.59, lng: -100.39, cp: '76000' },
  CEL: { nombre: 'Celaya', estado: 'Gto.', lat: 20.52, lng: -100.81, cp: '38000' },
  IRA: { nombre: 'Irapuato', estado: 'Gto.', lat: 20.67, lng: -101.35, cp: '36500' },
  LEO: { nombre: 'León', estado: 'Gto.', lat: 21.12, lng: -101.68, cp: '37000' },
  AGS: { nombre: 'Aguascalientes', estado: 'Ags.', lat: 21.88, lng: -102.29, cp: '20000' },
  GDL: { nombre: 'Guadalajara', estado: 'Jal.', lat: 20.67, lng: -103.35, cp: '44100' },
  MZO: { nombre: 'Manzanillo', estado: 'Col.', lat: 19.05, lng: -104.32, cp: '28200' },
  CDMX: { nombre: 'Ciudad de México', estado: 'CDMX', lat: 19.43, lng: -99.13, cp: '06000' },
  TOL: { nombre: 'Toluca', estado: 'Edomex', lat: 19.29, lng: -99.66, cp: '50000' },
  PUE: { nombre: 'Puebla', estado: 'Pue.', lat: 19.04, lng: -98.2, cp: '72000' },
  VER: { nombre: 'Veracruz', estado: 'Ver.', lat: 19.19, lng: -96.14, cp: '91700' },
  ALT: { nombre: 'Altamira', estado: 'Tamps.', lat: 22.39, lng: -97.94, cp: '89600' },
  TRC: { nombre: 'Torreón', estado: 'Coah.', lat: 25.54, lng: -103.41, cp: '27000' },
  REY: { nombre: 'Reynosa', estado: 'Tamps.', lat: 26.09, lng: -98.28, cp: '88500' },
  MOR: { nombre: 'Morelia', estado: 'Mich.', lat: 19.7, lng: -101.19, cp: '58000' },
  LZC: { nombre: 'Lázaro Cárdenas', estado: 'Mich.', lat: 17.96, lng: -102.2, cp: '60950' },
};

/** Distancia por carretera aproximada (km): gran círculo × 1.22. */
export function kmEntre(a, b) {
  const R = 6371;
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(s)) * 1.22);
}

/** Punto a una fracción f del trayecto a→b, con una curva suave (no línea recta). */
export function puntoEnRuta(a, b, f, curva = 0.06) {
  const lat = a.lat + (b.lat - a.lat) * f;
  const lng = a.lng + (b.lng - a.lng) * f;
  // Desplazamiento perpendicular máximo a la mitad del camino.
  const k = Math.sin(Math.PI * f) * curva;
  return { lat: +(lat + (b.lng - a.lng) * k).toFixed(5), lng: +(lng - (b.lat - a.lat) * k).toFixed(5) };
}

/** Rumbo en grados de a hacia b. */
export function rumbo(a, b) {
  const g = (Math.atan2(b.lng - a.lng, b.lat - a.lat) * 180) / Math.PI;
  return Math.round((g + 360) % 360);
}

// Casetas reales de cuota (nombres públicos de la red federal) con su posición aproximada.
export const CASETAS = [
  { clave: 'PALMILLAS', nombre: 'Palmillas', lat: 20.35, lng: -99.98, tarifa: 742, carretera: 'México-Querétaro' },
  { clave: 'TEPOTZOTLAN', nombre: 'Tepotzotlán', lat: 19.71, lng: -99.21, tarifa: 498, carretera: 'México-Querétaro' },
  { clave: 'QRO_IRA', nombre: 'Salamanca', lat: 20.58, lng: -101.15, tarifa: 356, carretera: 'Querétaro-Irapuato' },
  { clave: 'LAGOS', nombre: 'Lagos de Moreno', lat: 21.35, lng: -101.93, tarifa: 489, carretera: 'León-Aguascalientes' },
  { clave: 'ZAPOTLANEJO', nombre: 'Zapotlanejo', lat: 20.62, lng: -103.07, tarifa: 612, carretera: 'Guadalajara-Zapotlanejo' },
  { clave: 'COLIMA', nombre: 'Cuyutlán', lat: 19.2, lng: -104.0, tarifa: 538, carretera: 'Colima-Manzanillo' },
  { clave: 'SLP_NORTE', nombre: 'Los Pocitos', lat: 22.45, lng: -100.92, tarifa: 403, carretera: 'San Luis Potosí-Matehuala' },
  { clave: 'SALTILLO', nombre: 'Los Chorros', lat: 25.3, lng: -100.9, tarifa: 377, carretera: 'Saltillo-Matehuala' },
  { clave: 'SABINAS', nombre: 'Sabinas Hidalgo', lat: 26.5, lng: -100.17, tarifa: 451, carretera: 'Monterrey-Nuevo Laredo' },
  { clave: 'PUEBLA', nombre: 'San Martín Texmelucan', lat: 19.28, lng: -98.43, tarifa: 566, carretera: 'México-Puebla' },
  { clave: 'ESPERANZA', nombre: 'Esperanza', lat: 18.86, lng: -97.37, tarifa: 497, carretera: 'Puebla-Córdoba' },
  { clave: 'LA_PIEDAD', nombre: 'Ecuandureo', lat: 20.16, lng: -102.19, tarifa: 588, carretera: 'Maravatío-Zapotlanejo' },
];

/** Rutas frecuentes por flota (código origen, código destino, casetas en orden). */
export const RUTAS = {
  nacional: [
    ['MTY', 'NLD', ['SABINAS']],
    ['MTY', 'CDMX', ['SALTILLO', 'SLP_NORTE', 'PALMILLAS', 'TEPOTZOTLAN']],
    ['QRO', 'MTY', ['PALMILLAS', 'SLP_NORTE', 'SALTILLO']],
    ['GDL', 'CDMX', ['ZAPOTLANEJO', 'LA_PIEDAD', 'TEPOTZOTLAN']],
    ['MZO', 'GDL', ['COLIMA', 'ZAPOTLANEJO']],
    ['VER', 'CDMX', ['ESPERANZA', 'PUEBLA']],
    ['PUE', 'QRO', ['PUEBLA', 'TEPOTZOTLAN', 'PALMILLAS']],
    ['LEO', 'SLP', []],
    ['ALT', 'SLP', []],
    ['SAL', 'QRO', ['SALTILLO', 'SLP_NORTE']],
    ['TOL', 'GDL', ['LA_PIEDAD', 'ZAPOTLANEJO']],
    ['CEL', 'MTY', ['SLP_NORTE', 'SALTILLO']],
    ['LZC', 'MOR', []],
    ['AGS', 'MTY', ['LAGOS', 'SLP_NORTE', 'SALTILLO']],
  ],
  regional: [
    ['LEO', 'SLP', []],
    ['QRO', 'SLP', []],
    ['CEL', 'AGS', ['QRO_IRA', 'LAGOS']],
    ['IRA', 'GDL', ['ZAPOTLANEJO']],
    ['SLP', 'MTY', ['SLP_NORTE', 'SALTILLO']],
    ['AGS', 'SAL', ['SLP_NORTE', 'SALTILLO']],
    ['QRO', 'CDMX', ['PALMILLAS', 'TEPOTZOTLAN']],
    ['LEO', 'GDL', ['LAGOS', 'ZAPOTLANEJO']],
    ['SAL', 'MTY', []],
    ['QRO', 'LEO', ['QRO_IRA']],
  ],
};

export const NOMBRES = [
  'José Luis', 'Juan Carlos', 'Miguel Ángel', 'Francisco', 'Jesús', 'Alejandro', 'Ricardo', 'Fernando', 'Roberto',
  'Eduardo', 'Arturo', 'Sergio', 'Héctor', 'Raúl', 'Martín', 'Javier', 'Óscar', 'Gerardo', 'Rubén', 'Ramón',
  'Víctor Manuel', 'Daniel', 'Salvador', 'Alfredo', 'Hugo', 'Ernesto', 'Mario', 'Pedro', 'Guillermo', 'Rafael',
  'Enrique', 'Armando', 'Ignacio', 'Gilberto', 'Adrián', 'Marco Antonio', 'Jorge', 'Pablo', 'Rogelio', 'Saúl',
];
export const APELLIDOS = [
  'Hernández', 'García', 'Martínez', 'López', 'González', 'Rodríguez', 'Pérez', 'Sánchez', 'Ramírez', 'Cruz',
  'Flores', 'Gómez', 'Morales', 'Vázquez', 'Reyes', 'Jiménez', 'Torres', 'Díaz', 'Gutiérrez', 'Ruiz',
  'Mendoza', 'Aguilar', 'Ortiz', 'Moreno', 'Castillo', 'Romero', 'Álvarez', 'Méndez', 'Chávez', 'Rivera',
  'Juárez', 'Ramos', 'Domínguez', 'Herrera', 'Medina', 'Castro', 'Vargas', 'Guzmán', 'Velázquez', 'Salazar',
];

/** Clientes inventados (embarcadores) por giro, con su ciudad de planta. */
export const CLIENTES = {
  nacional: [
    ['Aceros del Bravo Industrial', 'MTY'], ['Alimentos Sierra Alta', 'QRO'], ['Empaques Cartoneros del Norte', 'SAL'],
    ['Distribuidora Ferretera Peninsular', 'CDMX'], ['Agroexportadora Valle Verde', 'GDL'], ['Cementos Cuenca Central', 'PUE'],
    ['Autopartes Bajío Precisión', 'CEL'], ['Química Industrial del Golfo', 'ALT'], ['Bebidas Manantial Azul', 'LEO'],
    ['Logística Portuaria Pacífico', 'MZO'], ['Electrodomésticos Fénix', 'AGS'], ['Plásticos Técnicos de Oriente', 'VER'],
  ],
  regional: [
    ['Lácteos La Campiña del Bajío', 'LEO'], ['Calzado Sendero Fino', 'LEO'], ['Ensambles Automotrices Querétaro Sur', 'QRO'],
    ['Granos y Semillas El Tejocote', 'CEL'], ['Envases Metálicos Potosinos', 'SLP'], ['Muebles Hacienda Real', 'AGS'],
    ['Textiles Río Lerma', 'IRA'], ['Refrescos Cumbre Norte', 'MTY'],
  ],
};

export const MARCAS = [
  ['Freightliner', 'Cascadia'], ['Kenworth', 'T680'], ['International', 'LT'], ['Volvo', 'VNL 760'], ['Kenworth', 'T880'],
];

/** Nombres de las personas de oficina de cada flota demo (usuarios del panel). */
export const PERSONAS_OFICINA = [
  'Laura Medina Ochoa', 'Andrés Solís Rangel', 'Patricia Luna Ibarra', 'Gabriel Treviño Cantú', 'Mónica Esquivel Lara',
  'Rodrigo Báez Montes', 'Verónica Nava Quiroga', 'Ulises Garza Zamora', 'Claudia Serrano Robles',
];
