/** Un camión dibujado: SOLO con posición medida (lat/lng del GPS o del pin del chofer), nunca estimada. */
export interface CamionEnMapa {
  id: string;
  /** Número económico, placas o folio: lo que la operación reconoce. */
  etiqueta: string;
  /** Una línea de texto plano para el popup (p. ej. «V-100 · hace 12 min»). */
  detalle?: string | null;
  lat: number;
  lng: number;
}

/** Una ruta dibujada como línea: puntos [lng, lat] en orden. */
export interface RutaEnMapa {
  id: string;
  puntos: ReadonlyArray<readonly [number, number]>;
}

/** Los textos del mapa, ya traducidos por quien lo usa (el componente no trae texto propio). */
export interface TextosMapa {
  estilos: Record<'claro' | 'mapa' | 'oscuro' | 'satelite', string>;
  grupoEstilos: string;
  grupoControles: string;
  acercar: string;
  alejar: string;
  norte: string;
  sinFondo: string;
}

export interface PropsMapaSeguimiento {
  camiones: readonly CamionEnMapa[];
  rutas: readonly RutaEnMapa[];
  /** La píldora sobre el mapa, ya formateada en el servidor (p. ej. «4 con GPS»: cuenta solo los camiones con posición medida, no todos los viajes en ruta). */
  nota: string;
  /** Nombre accesible del mapa. */
  etiqueta: string;
  textos: TextosMapa;
  /** Idioma de la interfaz: el de las etiquetas del mapa base (ciudades, estados, mares). Por omisión, español. */
  idioma?: 'es' | 'en';
}
