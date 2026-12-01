import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Alias '@' → src/ para que los tests puedan importar módulos que usan '@/...'
// en tiempo de ejecución (antes solo los type-only resolvían).

// LA INSTRUMENTACIÓN DE COBERTURA FALSEA EL RELOJ. Tres pruebas de la suite
// afirman TIEMPO (un ReDoS, un cociente de escalado, un costo por llamada) y
// bajo `--coverage` la misma suite pasa de 9 s a 34 s: sus umbrales dejan de
// medir el algoritmo y miden la instrumentación. Se les avisa con esta bandera
// para que se salten SOLO en la corrida instrumentada y sigan a plena fuerza en
// `npm test` — relajar el umbral sería mentir sobre lo que miden.
const CON_COBERTURA = process.argv.includes('--coverage');

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    setupFiles: ['./src/test/salidas_flota_permisiva.ts', './src/test/canal_envio_plataforma.ts'],
    // `.claude/worktrees/` no está en .gitignore, y sin este exclude vitest
    // escanea DENTRO de un worktree activo al correr desde la raíz del repo —
    // una segunda copia de cada archivo de prueba corriendo en paralelo con
    // la real. Medido el 2-ago-2026 con el worktree de auth-panel vivo: 17
    // fallos que desaparecían al filtrar por la copia de `src/` a secas,
    // mismos archivos, mismo resultado real. Se preservan los excludes por
    // defecto de vitest (node_modules, dist, .git, etc.) y se agrega el propio.
    exclude: [
      '**/node_modules/**', '**/dist/**', '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build}.config.*',
      '**/.claude/**',
    ],
    // LIKIDA_COBERTURA es el nombre que leen los `skipIf` de las pruebas de
    // tiempo y la red `pruebas_en_ci.test.ts`. El rename de marca del 12-ago
    // (b79f8e5) renombró a los lectores y dejó aquí el nombre viejo: el skip
    // murió en silencio y los umbrales de tiempo corrieron INSTRUMENTADOS en
    // el paso de cobertura de CI. La red ahora exige que este nombre y el de
    // los skipIf sean el mismo.
    env: { LIKIDA_COBERTURA: CON_COBERTURA ? '1' : '' },
    // ═════════════════════════════════════════════════════════════════════════
    // MEDICIÓN DE COBERTURA — auditoría 5, MEDIO.
    //
    // Sin esto, "989 pruebas" mide ESFUERZO y no PROTECCIÓN: el número sube
    // igual cuando se prueban más casos de una función ya probada que cuando se
    // cubre una zona nueva. La ronda 5 tuvo que descubrir A MANO —mutando 21
    // puntos— que `tools.ts`, `export.ts` y todo `src/app/` tenían 0% de líneas
    // ejecutadas. Eso tiene que salir de un comando.
    //
    // OJO CON LO QUE ESTA MÉTRICA NO PRUEBA. Las 12 mutaciones que sobrevivían
    // vivían en líneas que la suite SÍ ejecutaba: el PDF se generaba y el
    // mensaje se armaba, sin una sola assertion sobre su valor. 100% de líneas
    // con cero `expect` sigue siendo cero protección. Esto sirve para el caso
    // contrario —zonas que nadie ejecuta— y sólo para ese. La otra mitad la da
    // la mutación dirigida, que es trabajo de auditoría y no de CI.
    // ═════════════════════════════════════════════════════════════════════════
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary', 'html'],
      // EN LA CACHÉ, no en `./coverage`. El reporte HTML son cientos de archivos
      // generados: en la raíz aparecen sin trackear en `git status` —la forma más
      // fácil de commitearlos sin querer— y ESLint los recorre y saca warnings
      // sobre JS que no es nuestro. `node_modules/**` ya está ignorado por las
      // dos herramientas, y `npm ci` lo borra en cada corrida de CI.
      // Se abre con `open node_modules/.cache/coverage/index.html`.
      reportsDirectory: './node_modules/.cache/coverage',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        '**/*.test.ts',
        '**/*.test.tsx',
        '**/*.d.ts',
        // Solo tipos: no hay líneas que ejecutar.
        'src/types/**',
        // GENERADO, puro dato (los 32 estados como paths SVG horneados el
        // 17-ago): cero lógica que ejecutar — mismo criterio que src/types.
        'src/app/admin/mapa-prospectos/mexico-estados-geo.ts',
        // VISTAS de React. No hay una sola prueba de nodo sobre ellas y no la
        // va a haber: el rubro de frontend las cubre por otro camino (mirar el
        // render). Contarlas aquí ahoga la señal de la lógica que mueve dinero,
        // que es lo que esta puerta protege. Las RUTAS de API sí cuentan
        // (`route.ts`, no `.tsx`): llevan HMAC, filtro por tenant y dinero.
        //
        // 14-ago-2026 — LA LISTA DECÍA UNA COSA Y HACÍA OTRA. Nombraba solo los
        // archivos especiales del router (page/layout/loading/error), pero las
        // 8 fases del plan de agentes metieron el grueso de la pantalla en HERMANOS
        // de esos archivos: `vista.tsx`, `estrategia.tsx`, `controles.tsx`,
        // `chat.tsx`, `inicio-contenido.tsx` (retirado el 11-nov-2026). Esos SÍ se contaban.
        //
        // Medido ese día, con la lista vieja:
        //     70 vistas .tsx en src/app  →    225/6,269 líneas =  3.59%
        //     todo lo demás              → 13,895/17,475       = 79.51%
        //     mezclado (lo que veía CI)  →                       59.46%  ← rojo
        //
        // O sea: el número no medía protección, medía cuánta pantalla se había
        // escrito esa semana. Escribir un `vista.tsx` bueno tiraba la puerta.
        // Se excluye la CATEGORÍA — que es lo que el párrafo de arriba siempre
        // dijo — y el umbral sube de 67 a 78 para que la puerta quede MÁS dura
        // sobre lo que sí se puede probar en nodo, no más blanda.
        //
        // Excluir de la MEDICIÓN no apaga pruebas: las pruebas de las vistas
        // (`vista.test.tsx`, etc.) siguen corriendo y siguen fallando si se
        // rompen. Solo dejan de contar en el porcentaje.
        'src/app/**/*.tsx',
      ],
      // UN TRINQUETE, NO UNA ASPIRACIÓN. Historia: 5-ago-2026, líneas 68.07 ·
      // ramas 84.74 · funciones 79.58 (Vitest 2, ronda 16). 24-ago-2026,
      // reanclado tras el cambio de instrumentación de ramas de Vitest/V8 4:
      // el mismo código pasó a medir 69.76% branches / 82.64% functions,
      // mientras líneas/statements seguían arriba de 78 — no es una
      // afirmación de equivalencia entre métricas de motores distintos, es
      // evitar fingir que un porcentaje viejo sigue midiendo el mismo
      // denominador. El umbral de 78 que se citaba como «objetivo» ya se
      // cruzó en líneas y en sentencias: el trinquete nunca fue una meta a
      // alcanzar, es un piso que solo sube, cada vez que se vuelve a medir.
      //
      // Reanclado el 7-sep-2026 (auditoría 28, PRU-M4) sobre
      // `42bfa2b94ee7bdec4536c51df4abf0c44853b55a` (origin/master con T4-01 y
      // T4-02 fusionados), `npm run test:coverage`: 935 archivos · 12,539
      // pruebas verdes · 3 saltadas · 0 fallos · exit 0. Medido:
      // statements 84.10% (34,883/41,474) · branches 74.05% (26,671/36,014) ·
      // functions 87.11% (5,593/6,420) · lines 86.86% (30,557/35,179).
      // Fórmula del margen (la que este comentario prometía y no cumplía):
      // umbral = floor(medido − 0.5), un solo punto de holgura por redondeo,
      // nunca un margen inventado a mano. Aplicada: 86.86→86, 84.10→83,
      // 74.05→73, 87.11→86. Baja de aquí falla; subir exige volver a medir
      // en real (`npm run test:coverage`), nunca copiar un número de un PR
      // anterior — cada lote mueve la cobertura en ambas direcciones.
      //
      // Reanclado el 30-nov-2026 (auditoría 30-nov, C38/H18-10): el último reanclaje era del 7-sep y los umbrales quedaron 5 a 7
      // puntos bajo lo medido. Medido en master `c7a08be6a9f7209a969b8bada33c3cb238be7527` (corrida 46513645200, paso «Tests (con
      // umbral de cobertura)»): statements 88.58% (106865/120631) · branches 80.26% (84630/105436) · functions 89.37%
      // (17620/19714) · lines 91.33% (86497/94703). Margen de ESTE reanclaje: floor(medido − 1.5) y no − 0.5, porque se mide
      // sobre master y no sobre la rama, y el mismo lote saca de la corrida con cobertura las dos pruebas de CPU de
      // peajes/escala (corren sin instrumentar): 91.33→89, 88.58→87, 80.26→78, 89.37→87. El siguiente reanclaje vuelve a la
      // fórmula − 0.5 medido sobre la rama que lo cambia.
      thresholds: {
        lines: 89,
        statements: 87,
        branches: 78,
        functions: 87,
        // F8 / CT-CAL-08 · UMBRALES POR ARCHIVO DE DINERO Y FISCAL. El global (hoy 89/87/78/87) deja que un módulo que mueve dinero baje sin
        // que nadie lo vea mientras el promedio aguanta. Medido el 4-nov-2026 con SOLO las pruebas de cada carpeta (el piso real de
        // la suite completa es igual o más alto, nunca menor): fiscal.ts 94.9/93.2/86.0/96.5, carta_porte_cfdi.ts 99.0/96.8/91.3/100,
        // liquidacion/{acreditable,deducibilidad,estadias_papel,omitidos,id}.ts 100/100/88-100/100, formato.ts 80.8/78.0/83.6/73.5
        // (líneas/sentencias/ramas/funciones). Cada umbral va ~2 puntos bajo lo medido. Vitest cuenta estos archivos también en el global.
        // Subirlos al mejorar la cobertura; bajarlos exige explicar por qué en el PR.
        'src/lib/likida/fiscal.ts': { lines: 92, statements: 90, branches: 83, functions: 94 },
        'src/lib/likida/carta_porte_cfdi.ts': { lines: 97, statements: 94, branches: 88, functions: 98 },
        'src/lib/likida/liquidacion/{acreditable,deducibilidad,estadias_papel,omitidos,id}.ts': { lines: 98, statements: 98, branches: 85, functions: 98 },
        'src/lib/formato.ts': { lines: 78, statements: 75, branches: 80, functions: 70 },
        // 30-nov-2026 (C38/H18-10): el camino de nómina del agente 1 (lote de RH, cola de correo, recepción del desglose) no tenía
        // umbral propio. Medido ese día con SOLO sus pruebas (`npx vitest run …/entrega_correo …/repo_correo …/desglose_recibir
        // --coverage`, 9 archivos, 262 pruebas), sentencias/ramas/funciones/líneas: entrega_correo.ts 80.32/72.51/79.03/82.63,
        // repo_correo.ts 76.34/67.24/66.35/77.87, desglose_recibir.ts 81.85/74.90/69.23/83.93. Cada umbral ~2 puntos bajo lo medido.
        'src/lib/likida/liquidacion_externa/entrega_correo.ts': { lines: 80, statements: 78, branches: 70, functions: 77 },
        'src/lib/likida/liquidacion_externa/repo_correo.ts': { lines: 75, statements: 74, branches: 65, functions: 64 },
        'src/lib/likida/liquidacion_externa/desglose_recibir.ts': { lines: 81, statements: 79, branches: 72, functions: 67 },
      },
    },
  },
});
