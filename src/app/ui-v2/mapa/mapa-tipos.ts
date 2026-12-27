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
  /** El equipo no puede dibujar mapas (sin WebGL2): se dice y se listan las unidades. */
  sinMapa: string;
}

export interface PropsMapaSeguimiento {
  camiones: readonly CamionEnMapa[];
  rutas: readonly RutaEnMapa[];
  /** La píldora sobre el mapa, ya formateada en el servidor (p. ej. «4 con GPS»: cuenta solo los camiones con posición medida, no todos los viajes en ruta). */
  nota: string;
  /** Nombre accesible del mapa. */
  etiqueta: string;
  textos: TextosMapa;
  /** El camión elegido fuera del mapa (la lista de al lado): el mapa lo acerca y lo marca. `null`/ausente = encuadre de todos. */
  elegido?: string | null;
  /** Se pulsó un camión del mapa: quien lo usa marca su fila en la lista. */
  alElegir?: (id: string) => void;
  /** El mapa va dentro de una página que se desplaza: la rueda (o un dedo) mueve la página y el mapa pide ⌘/Ctrl o dos dedos, con estos avisos. */
  gestos?: { windows: string; mac: string; tactil: string };
  /** Idioma de la interfaz: el de las etiquetas del mapa base (ciudades, estados, mares). Por omisión, español. */
  idioma?: 'es' | 'en';
}
