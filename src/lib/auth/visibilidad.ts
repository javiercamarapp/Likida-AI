// ═══════════════════════════════════════════════════════════════════════════
// QUÉ PANTALLAS EXISTEN PARA CADA ROL — una sola fuente, y no es el sidebar.
//
// `permisos.ts` decide qué ACCIÓN se ofrece encima de un dato que el rol ya
// puede ver (exportar, asignar, administrar). Esto decide algo distinto y
// anterior: si la PANTALLA existe siquiera para ese rol.
//
// Hacía falta porque `encargado` y `contador` entraban al mismo /dashboard
// que el dueño y veían TODO: rentabilidad, cobranza, facturación, clientes.
// El encargado es el jefe de tráfico — despacha, no factura — y enseñarle el
// margen de la flota no es un detalle de UI, es exponerle a un puesto medio
// las finanzas completas de la empresa.
//
// SE APLICA EN DOS SITIOS, Y LOS DOS HACEN FALTA:
//   1. el sidebar, para no pintar el link;
//   2. la PÁGINA, con `exigirVer()`, porque un link que no se pinta se
//      escribe a mano en la barra de direcciones. Esconder sin gatear es el
//      patrón que la 0045 ya tuvo que cerrar para el chofer: la UI lo
//      escondía, la consulta no.
//
// RLS no puede resolver esto: `tenant_data` es por TENANT, no por rol, y los
// tres roles de oficina comparten exactamente las mismas filas. Lo que
// cambia es qué se le enseña a cada quien, y eso se decide aquí.
// ═══════════════════════════════════════════════════════════════════════════

import { ROL_NOMINA, esRolNomina, agenteDeRol, esRolDeAgente, AGENTE_DE_ROL, AGENTES_CLIENTE, type AgenteCliente } from './roles';

/** Las secciones en que se parte el panel, por naturaleza del dato. */
export type Area = 'operacion' | 'dinero' | 'administracion';

/**
 * Qué áreas ve cada rol del dominio de `app_user.rol` (0044).
 *
 * `operador` NO aparece: no tiene login (retirado el 7-ago-2026, solo
 * WhatsApp). Un rol desconocido cae al `??` de `areasDe` y no ve nada: fail
 * closed, igual que `permisos.ts`.
 */
const AREAS_POR_ROL: Record<string, readonly Area[]> = {
  superadmin: ['operacion', 'dinero', 'administracion'],
  flota_admin: ['operacion', 'dinero', 'administracion'],
  // El jefe de tráfico: despacha y da seguimiento. No ve finanzas ni toca la
  // configuración de la cuenta. Es el rol para el que existe este archivo.
  encargado: ['operacion'],
  // El contador vive del dinero y del papel. No despacha: asignarle un viaje
  // a un chofer no es su trabajo y la matriz de permisos ya se lo niega.
  contador: ['dinero'],
};

export function areasDe(rol: string): readonly Area[] {
  return AREAS_POR_ROL[rol] ?? [];
}

export function puedeVerArea(rol: string, area: Area): boolean {
  return areasDe(rol).includes(area);
}

// ═══════════════════════════════════════════════════════════════════════════
// UN ROL POR AGENTE (`nomina` 0949; `finanzas`, `captura_cp`, `servicio_cliente`, `monitoreo` y `comprobantes` 1037) — DENY-BY-DEFAULT.
//
// NO son áreas: no aparecen en `AREAS_POR_ROL` (`areasDe` es `[]`), así que NINGUNA ruta clasificada por área les abre. Cada
// uno ve SOLO la lista cerrada de SU agente (todas sus pestañas) más lo de la persona (notificaciones y perfil), y esa lista se
// evalúa en `puedeVerRuta` ANTES que las áreas. Una pantalla nueva que nadie agregue aquí está prohibida para estos roles.
//
// Quedan FUERA a propósito: `/dashboard/soporte` (sus tickets se filtran por flota, no por usuario), `/dashboard/[id]` (el
// detalle de una liquidación trae acciones del dueño), todo `/api/*` de sesión (`resolverTenantApi` lo niega por rol: sus
// vistas se arman en el servidor) y cualquier otra pantalla de otro agente.
//
// VER NO ES OPERAR: lo que un rol puede HACER encima de lo que ve lo decide `puedeOperarAgente` (abajo) y, en cada acción, las
// puertas de `permisos.ts` (configurar sigue siendo del dueño).
//
// CON O SIN PERFIL: el perfil `cinco_agentes` (0770) sigue solo quitando: bajo él, un rol cuyo agente queda en stand-by
// (Comprobantes y facturas) no ve más que lo de la persona.
// ═══════════════════════════════════════════════════════════════════════════

/** Las rutas de cada agente: todas sus pestañas. Explícito y exacto, no por prefijo (las dinámicas gatean con su padre). */
export const RUTAS_POR_AGENTE: Readonly<Record<AgenteCliente, readonly string[]>> = {
  liquidacion: [
    '/dashboard/agentes/liquidacion', '/dashboard/agentes/liquidacion/atencion',
    '/dashboard/agentes/liquidacion/configuracion', '/dashboard/agentes/liquidacion/formato',
  ],
  peajes: ['/dashboard/agentes/peajes', '/dashboard/agentes/peajes/reclamacion', '/dashboard/agentes/peajes/configuracion'],
  carta_porte: [
    '/dashboard/agentes/carta-porte', '/dashboard/carta-porte', '/dashboard/carta-porte/documentos', '/dashboard/timbrado',
    '/dashboard/agentes/carta-porte/catalogo', '/dashboard/agentes/carta-porte/referencia', '/dashboard/agentes/carta-porte/configuracion',
  ],
  vigia: [
    '/dashboard/agentes/vigia', '/dashboard/agentes/vigia/bandeja', '/dashboard/agentes/vigia/sin-atender', '/dashboard/agentes/vigia/avisos',
    '/dashboard/agentes/vigia/programa', '/dashboard/agentes/vigia/importacion', '/dashboard/agentes/vigia/historial',
  ],
  conductor: [
    '/dashboard/agentes/conductores', '/dashboard/agentes/conductores/conversaciones', '/dashboard/agentes/conductores/estadias',
    '/dashboard/agentes/conductores/sitios', '/dashboard/agentes/conductores/configuracion',
    '/dashboard/asistencia', '/dashboard/emergencias', '/dashboard/viajes-en-vivo', '/dashboard/mapa',
  ],
  comprobantes: [
    '/dashboard/agentes/facturas', '/dashboard/agentes/cobranza', '/dashboard/agentes/proveedores',
    '/dashboard/descarga-sat', '/dashboard/descarga-sat/bandeja',
  ],
};

/** Lo de la persona: lo abre todo rol de agente. */
const RUTAS_PERSONALES_ROL_AGENTE = ['/dashboard/notificaciones', '/dashboard/mi-perfil'] as const;

/** La lista cerrada de cada ROL de agente: su agente + lo de la persona. */
export const RUTAS_POR_ROL_DE_AGENTE: Readonly<Record<string, ReadonlySet<string>>> = Object.fromEntries(
  Object.entries(AGENTE_DE_ROL).map(([rol, agente]) => [rol, new Set([...RUTAS_POR_AGENTE[agente], ...RUTAS_PERSONALES_ROL_AGENTE])]),
);

/** Donde aterriza cada rol de agente: la primera pestaña de su agente. */
export const INICIO_POR_ROL_DE_AGENTE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(AGENTE_DE_ROL).map(([rol, agente]) => [rol, RUTAS_POR_AGENTE[agente][0]]),
);

/** Compatibilidad: la lista y el aterrizaje de `nomina` salen del mapa general. */
export const RUTAS_NOMINA: ReadonlySet<string> = RUTAS_POR_ROL_DE_AGENTE[ROL_NOMINA];
export const INICIO_NOMINA = INICIO_POR_ROL_DE_AGENTE[ROL_NOMINA];

// `ROL_NOMINA`, `esRolNomina` y el vínculo rol → agente viven en `roles.ts` (módulo sin imports): las páginas y los guardas los
// importan de allá y no de aquí, para que las pruebas que sustituyen este módulo por un doble no tengan que replicarlos.
export { ROL_NOMINA, esRolNomina, agenteDeRol, esRolDeAgente, AGENTES_CLIENTE, type AgenteCliente };

const AGENTE_POR_RUTA: ReadonlyMap<string, AgenteCliente> = new Map(
  (Object.entries(RUTAS_POR_AGENTE) as Array<[AgenteCliente, readonly string[]]>).flatMap(([agente, rutas]) => rutas.map((r) => [r, agente] as const)),
);

/**
 * El agente al que pertenece una ruta (por su llave exacta; las dinámicas no se resuelven aquí, gatean con su padre), o `null`
 * si es de la base, de la persona o de otra cosa. Es la llave del «Próximamente» por flota (1038).
 */
export function agenteDeRuta(href: string): AgenteCliente | null {
  return AGENTE_POR_RUTA.get(claveRutaPerfil(href)) ?? null;
}

/** El área con que un rol de OFICINA opera cada agente (la misma con que ya veía sus pantallas). */
const AREA_DEL_AGENTE: Readonly<Record<AgenteCliente, Area>> = {
  liquidacion: 'dinero', peajes: 'dinero', comprobantes: 'dinero',
  carta_porte: 'operacion', vigia: 'operacion', conductor: 'operacion',
};

/**
 * ¿Este rol puede OPERAR este agente (los botones de acción: reenviar, liberar, aprobar, timbrar, subir, reclamar...)? VER no es
 * OPERAR: la pantalla la abre `puedeVerRuta`; esto decide si se pintan y se aceptan las acciones encima de lo que ve.
 *
 *   · un rol de agente opera SU agente y ningún otro;
 *   · los roles de oficina operan los agentes de su área (dueño y superadmin, todos; contador, los de dinero; jefe de tráfico,
 *     los de operación): exactamente lo que ya podían antes de esta función;
 *   · cualquier otro rol (vendedor, desconocido): ninguno. Fail closed.
 *
 * Configurar un agente sigue siendo del dueño (`puedeAdministrar`), aparte de esta función.
 */
export function puedeOperarAgente(rol: string, agente: AgenteCliente): boolean {
  const propio = agenteDeRol(rol);
  if (propio !== null) return propio === agente;
  return puedeVerArea(rol, AREA_DEL_AGENTE[agente]);
}

/**
 * ¿Es el dueño de la flota (o el superadmin que la administra)? Lo que la base reserva a `flota_admin` (encender la emisión
 * real de facturas, cambiar sus límites, pasar un portal a autónomo) se OFRECE solo a este rol: el contador ve dinero, pero
 * un botón que la base va a rechazar es ruido y deja intentos fallidos en la bitácora (A37-S13-09).
 */
export function esDuenoDeFlota(rol: string): boolean {
  return rol === 'flota_admin' || rol === 'superadmin';
}

/**
 * A qué área pertenece cada ruta de /dashboard.
 *
 * Explícito y no por prefijo a propósito: una ruta nueva que nadie clasifique
 * cae a `undefined`, y `puedeVerRuta` la niega. Es preferible que una pantalla
 * nueva no se vea a que se vea de más — el error caro es el segundo.
 *
 * Las 17 páginas de "dueño de flota" (despacho, viajes, pod, incidencias,
 * unidades, operadores, mapa, documentos, analitica, chat, valor-ahorro,
 * rentabilidad, clientes, cotizador, cuadre, facturacion, cobranza) se
 * borraron el 10-ago-2026 para rehacerse desde cero, y las 6 del panel del
 * CONTADOR (`/dashboard/contador` y sus 5 subrutas) las siguieron el mismo
 * día — sus entradas salieron de este mapa junto con la página.
 * `puedeVerRuta` niega por default (`area !== undefined`), así que una URL
 * vieja simplemente deja de abrir para todos, dueño incluido — el efecto
 * correcto mientras no exista nada que gatear. `/dashboard` se queda: sigue
 * siendo Resumen para todos los roles, incluido el jefe de tráfico
 * (`inicio-operacion.tsx`). La RAÍZ del panel del contador volvió el
 * 14-ago-2026 (`/dashboard/contador`, sin las 5 subrutas viejas) y con ella
 * `inicioDe` (abajo) vuelve a mandarlo ahí — ver esa función.
 */
const AREA_POR_RUTA: Record<string, Area> = {
  '/dashboard': 'operacion',
  // Nuevo viaje — reconstruida el 12-ago-2026 (la segunda). Es `operacion`:
  // crear/asignar es del encargado también; el server action re-gatea con
  // puedeAsignar adentro.
  '/dashboard/despacho': 'operacion',
  // El Registro (F2, 14-ago-2026). Los DOS son `operacion` y por eso sus
  // páginas dejan el dinero en el servidor (la fuga del 4-ago fue
  // exactamente anticipos y % por chofer a la vista del encargado —
  // `dinero_por_area.test.ts` los escanea).
  '/dashboard/viajes': 'operacion',
  '/dashboard/operadores': 'operacion',
  // Los PATIOS (W2, 1-oct-2026): crear/editar/borrar los administra el dueño (se
  // re-comprueba `puedeAdministrar` adentro de cada acción); el jefe de tráfico
  // los VE para saber cuál es el suyo. Cero pesos en pantalla.
  '/dashboard/patios': 'operacion',
  // La puesta en marcha (W2): el checklist guiado con estado real. Cero pesos.
  '/dashboard/arranque': 'operacion',
  // La guía de arranque del chofer (W2): el número de WhatsApp de Likida, el
  // enlace wa.me, el QR y el flujo. No enseña un peso; su lector natural es el
  // jefe de tráfico.
  '/dashboard/whatsapp': 'operacion',
  // El registro de jornada (LFT 132 fr. XXXIV, mig. 0241). Es `operacion` y no
  // `dinero` por dos razones: no enseña un peso, y el usuario natural es el
  // jefe de tráfico —él sabe a qué hora salió cada quien y es el único que
  // puede corregirlo con conocimiento. Corregir, en cambio, exige
  // `puedeAdministrar`: mover la hora registrada de un trabajador es un acto
  // con consecuencia jurídica (LFT 805).
  '/dashboard/jornada': 'operacion',
  // El Registro de Unidades (14-ago-2026): el activo que produce el dinero y
  // sus vigencias de ley. Es `operacion` porque el jefe de tráfico es
  // exactamente quien debe enterarse de que una unidad no puede salir, y la
  // pantalla no enseña un peso.
  '/dashboard/unidades': 'operacion',
  // El mapa (F3): viajes vivos sobre México, sin un peso en pantalla.
  '/dashboard/mapa': 'operacion',
  // Viajes en vivo (Ola 3b, orquestador): todos los viajes en curso con su último hito, la posición del tractor y
  // su antigüedad, y las excepciones. Es del jefe de tráfico y no enseña un peso. Las tareas que el asistente deja
  // para una persona se atienden aquí (la acción exige `puedeAsignar`).
  '/dashboard/viajes-en-vivo': 'operacion',
  // Carta Porte (A3, 14-ago-2026): cero pesos en pantalla, y la declaración
  // de ruta ("¿pisa federal?") es del jefe de tráfico — la regla 2.7.7.2.1
  // exige plena certeza de quien CONOCE la ruta, no del que ve el dinero.
  '/dashboard/carta-porte': 'operacion',
  // Documentos de clientes grandes (Agente 3, mig. 0420): la bandeja donde una persona revisa lo que el agente
  // leyó de un PDF/foto/Excel/XML/correo. Mismo criterio que /dashboard/carta-porte: cero pesos del negocio y su
  // usuario diario es el jefe de tráfico. La revisión (/dashboard/carta-porte/documentos/<uuid>) es dinámica y se
  // gatea con esta llave.
  '/dashboard/carta-porte/documentos': 'operacion',
  // El Agente de Conductores (F4) es agente de operación: no toca un peso y
  // su usuario diario es el jefe de tráfico. Sus hermanos
  // (liquidación/facturas/cobranza) siguen en dinero.
  '/dashboard/agentes/conductores': 'operacion',
  // 0385: el catálogo de sitios y las estadías en andén del Agente 5 — operación, cero pesos en pantalla (el cobro va por el CSV de /v1/estadias).
  // 0580: los convenios de clientes (perfiles con instrucciones de operación). Operación: el jefe de tráfico las carga y
  // las exporta; la tarifa y los requisitos de cobro solo se leen y se pintan con el área de dinero (la página y la base
  // lo comprueban aparte).
  '/dashboard/convenios': 'operacion',
  '/dashboard/agentes/conductores/sitios': 'operacion',
  '/dashboard/agentes/conductores/conversaciones': 'operacion',
  '/dashboard/agentes/conductores/estadias': 'operacion',
  // Ola 3: la configuración de flota del Agente 5 (escalera, ventana, tope, contactos, webhook). La ve la operación; solo el
  // dueño guarda (`puedeAdministrar`, comprobado en la acción de servidor).
  '/dashboard/agentes/conductores/configuracion': 'operacion',
  // El Vigía de servicio al cliente (Agente 4, 0400): su usuario diario es el gerente de
  // servicio (flota_admin y encargado). Cero pesos en pantalla; el contador no atiende
  // clientes y no ve chats de clientes (la 0400 también se lo niega en la base).
  '/dashboard/agentes/vigia': 'operacion',
  // 0484: grupos de clientes críticos, histórico exportado de WhatsApp y su reporte (FAQs, temas, tiempos). Cero pesos; solo el dueño sube/borra.
  '/dashboard/agentes/vigia/historial': 'operacion',
  // T-A4-07: la carga del programa de despacho (CSV del día). Operación, cero pesos; sube el dueño o el encargado (se comprueba en la acción).
  '/dashboard/agentes/vigia/programa': 'operacion',
  // T-A4-37: tablero de estatus de importación derivado del programa. Operación, cero pesos; solo lee el archivo que se sube.
  '/dashboard/agentes/vigia/importacion': 'operacion',
  // T-A4-22: la bandeja de avisos de viaje (confirmación humana antes de avisar al cliente). Operación, cero pesos; decide el dueño o el encargado (se comprueba en la acción).
  '/dashboard/agentes/vigia/avisos': 'operacion',
  // Bandeja de atención: los chats con clientes por prioridad, con su hilo. Operación, cero pesos; decide el dueño o el encargado (se comprueba en la acción).
  '/dashboard/agentes/vigia/bandeja': 'operacion',
  // Ronda 5: conversaciones sin atender a partir de los chats exportados (sin tiempo real). Operación, cero pesos; el resumen por correo lo manda quien administra (se comprueba en la acción).
  '/dashboard/agentes/vigia/sin-atender': 'operacion',
  // El Agente de Carta Porte (Fases B-C, 25-ago-2026): mismo criterio que su
  // pantalla /dashboard/carta-porte — cero pesos, y la declaración de ruta es
  // del jefe de tráfico. La página del borrador
  // (/dashboard/carta-porte/borrador/<uuid>) es dinámica y se gatea con la
  // llave de su padre, como /dashboard/<uuid> gatea su área a mano.
  '/dashboard/agentes/carta-porte': 'operacion',
  // El catálogo del cliente del Agente de Carta Porte (T-A3-22): productos (SKU → clave SAT), remitentes/destinatarios y el
  // número interno del cliente. Misma área que su agente: cero pesos, lo usa el jefe de tráfico.
  '/dashboard/agentes/carta-porte/catalogo': 'operacion',
  // La referencia comercial del cliente (T-A3-65, OLA1-A3): pendientes y captura. Misma área que su agente: cero pesos.
  '/dashboard/agentes/carta-porte/referencia': 'operacion',
  // La configuración de la salida del Agente de Carta Porte (T-A3-32): modo, reintentos, frecuencia, destinatarios y plantilla.
  // Cambia a quién se avisa y cómo sale lo que el agente arma: solo dueño/administrador, como las demás configuraciones.
  '/dashboard/agentes/carta-porte/configuracion': 'administracion',
  '/dashboard/arco': 'operacion',
  '/dashboard/soporte': 'operacion',
  // Notificaciones (14-ago-2026) — el "alertas primero". Su VISIBILIDAD la
  // da RUTAS_TODO_ROL (16-ago: el comentario viejo prometía "todos los
  // roles" pero `operacion` dejaba fuera al contador); esta entrada se
  // conserva porque cada alerta se filtra ADENTRO con `puedeVerRuta` contra
  // la pantalla donde se resuelve — un encargado no recibe el renglón de
  // huérfanos ni su conteo.
  '/dashboard/notificaciones': 'operacion',
  // Mi perfil (14-ago-2026) — visibilidad por RUTAS_TODO_ROL (16-ago: TODO
  // rol edita su nombre y su foto, incluido el contador que `operacion`
  // dejaba fuera); las server actions escriben contra el userId de sesión.
  '/dashboard/mi-perfil': 'operacion',

  // Dinero — lo que el encargado no ve
  // La casa del contador, reconstruida el 14-ago-2026 (la raíz sola; sus 5
  // subrutas viejas no volvieron). Es `dinero` y no un área nueva: es el
  // Resumen de quien vive del dinero y del papel, y el dueño también puede
  // abrirla. Además es el aterrizaje de `inicioDe` para el rol que solo ve
  // dinero — sin esta línea, ese rebote sería el bucle que esa función evita.
  '/dashboard/contador': 'dinero',
  // AGENTES (13-ago-2026): las ventanas de los dos agentes enseñan montos
  // comprobados y colas de facturación — área dinero.
  '/dashboard/agentes/liquidacion': 'dinero',
  // 0564: el formato de la liquidación de la flota (columnas de su Excel de muestra, documento por WhatsApp, copia al jefe y aviso de discrepancia). Dinero a la vista; solo el dueño guarda (`administracion`, comprobado en cada acción).
  '/dashboard/agentes/liquidacion/formato': 'dinero',
  // T-A1-30: configuración de la entrega del desglose por correo (destinatarios, renglón de viaje, guardas). Dinero a la vista; solo el dueño guarda (`administracion`, comprobado en la acción).
  '/dashboard/agentes/liquidacion/configuracion': 'dinero',
  // «Necesitan atención» (30-nov-2026): retenidas, extraordinarias y excepciones con su desglose. Dinero a la vista. Su página gatea con la de su
  // padre (así Nómina y RH, que solo tiene al padre en su lista cerrada, también la abre); decidir lo exige `puedeDecidirAtencion` en la acción.
  '/dashboard/agentes/liquidacion/atencion': 'dinero',
  '/dashboard/agentes/facturas': 'dinero',
  // Cobranza de COMPROBANTES (0089): la página no enseña pesos, pero es la
  // cola del cierre contable — el dolor del contador — y opera al bloque
  // AGENTES completo. Si un día el jefe de tráfico debe perseguir
  // comprobantes, ese cambio lo decide Javier, no un prefijo.
  '/dashboard/agentes/cobranza': 'dinero',
  // El conciliador (F5): montos del estado de cuenta a la vista — dinero.
  '/dashboard/agentes/peajes': 'dinero',
  // La configuración del conciliador (Agente 2, 1-oct-2026): TAGs de telepeaje,
  // catálogo de casetas, geocercas, mapeo de columnas por proveedor y el buzón
  // firmado. Mismo área que la ventana del agente: dinero. La llave del buzón
  // se enseña solo con `administracion` (adentro de la página).
  '/dashboard/agentes/peajes/configuracion': 'dinero',
  // El reporte de reclamación (Agente 2, ola 3b): los cruces que el GPS no respalda, para pedir al proveedor la revisión del cobro. Montos por cruce — dinero. El desglose va en `?desglose=` (se busca CON el tenant de la sesión).
  '/dashboard/agentes/peajes/reclamacion': 'dinero',
  // Proveedores (F6): facturas y totales — dinero, y la decisión es del
  // contador/dueño.
  '/dashboard/agentes/proveedores': 'dinero',
  // La bandeja de huérfanos (F2): enseña montos de comprobantes — dinero.
  '/dashboard/huerfanos': 'dinero',
  '/dashboard/combustible-casetas': 'dinero',
  // Rentabilidad y cobranza a clientes (F7): margen y cartera — dinero puro.
  '/dashboard/rentabilidad': 'dinero',
  // El lado del INGRESO (0048/0049), que existía en la base y estaba dormido.
  // Los dos son `dinero`: quién te paga, cuánto y cuánto debe es exactamente lo
  // que el jefe de tráfico no ve.
  '/dashboard/clientes': 'dinero',
  '/dashboard/facturacion': 'dinero',
  // TIMBRADO (0227, auditoría Fable c6-3). El botón que emite el CFDI vivía
  // dentro del borrador de Carta Porte, que es `operacion`: el ENCARGADO
  // podía timbrar —un acto fiscal irreversible— y para poder hacerlo la
  // pantalla le pintaba flete, IVA, retención y total. Los dos errores son el
  // mismo error: el timbre no es operación, es dinero.
  //
  // Ruta propia y no una excepción dentro de `/dashboard/carta-porte`: el mapa
  // de este archivo asigna UN área por ruta, y una pantalla que hubiera que
  // gatear "para unos sí y para otros no" rompe esa regla justo donde más
  // caro es. El borrador sigue siendo del jefe de tráfico (la declaración de
  // ruta es suya, regla 2.7.7.2.1) y desde ahí solo hay un LINK — el dinero y
  // el botón viven de este lado. `/dashboard/timbrado/<uuid>` es dinámica y
  // gatea a mano contra esta misma llave, como `/dashboard/<uuid>`.
  '/dashboard/timbrado': 'dinero',
  // DESCARGA DEL SAT (0231): se declara el RFC de un contribuyente y cada
  // solicitud consume el tope diario que ese RFC tiene ante el SAT. Es
  // `dinero` por lo mismo que Timbrado: papel fiscal con dinero adentro, y la
  // pantalla enseña qué gasto quedó facturado.
  '/dashboard/descarga-sat': 'dinero',
  // LA BANDEJA DE CONCILIACIÓN (0243). Ruta propia y no una sección de la de
  // arriba porque es OTRO trabajo: aquélla se declara una vez (el RFC, el
  // modo, la e.firma), ésta se abre a diario y se pagina. Y `dinero` por el
  // mismo motivo, subido de tono: aquí no solo se enseña qué gasto quedó
  // facturado — se DECIDE. Ligar un CFDI a un gasto es afirmar una deducción,
  // y el guarda de área es el molde de `export/poliza` tras el hallazgo
  // SEG-19-1: el jefe de tráfico no ve las cifras de dinero de la flota, así
  // que menos todavía las mueve.
  '/dashboard/descarga-sat/bandeja': 'dinero',
  // El cotizador (0225, A8): costos, márgenes y precio sugerido — la
  // definición misma de lo que el encargado no ve. Espejo de la RLS
  // `ve_finanzas()` que la 0051 le puso a `cotizacion`.
  '/dashboard/cotizaciones': 'dinero',
  // MIS REGLAS (A19, 0229): las vigilancias que la flota declara en lenguaje
  // natural. Es `dinero` porque quien las declara tiene que poder declarar las
  // de dinero —topes de gasto, facturas sin cobrar, comprobantes sin CFDI— y
  // la ficha de cada regla enseña sus montos. Que algunas manden su aviso al
  // jefe de tráfico (las de operación: papeles, estadías, incidencias) no
  // cambia quién las DECLARA: el canal del aviso lo decide la plantilla
  // (`canal` en reglas/catalogo.ts), no esta llave.
  '/dashboard/reglas': 'dinero',
  // Preguntar a la IA — reconstruida el 12-ago-2026 (la primera de las 17).
  // Es `dinero` porque responde montos comprobados/IVA/peaje (§12: las
  // cifras se piden DESPUÉS de este gateo).
  '/dashboard/chat': 'dinero',
  // Conocimiento normativo (14-ago-2026) — de dónde sale el fundamento de cada
  // cifra fiscal. Es `dinero` porque su lector es el contador: quien decide con
  // esto es quien firma la declaración. La ley es la misma para todas las
  // flotas, así que la página no recibe tenantId; aquí solo se gatea el acceso.
  '/dashboard/conocimiento': 'dinero',
  // Lo que Likida le cobra a la flota (0052). Es `dinero` y no
  // `administracion` porque el contador necesita las facturas de Likida para su
  // propia contabilidad — es el mismo criterio que la RLS de la 0052, que las
  // abre a `ve_finanzas()`. CONTRATAR sí es del dueño, y eso se gatea adentro.
  '/dashboard/suscripcion': 'dinero',

  // Administración de la cuenta — solo el dueño
  // Conexiones (F7): la configuración de conectores de la cuenta.
  '/dashboard/conexiones': 'administracion',
  // Puesta en marcha (rediseño, Fase 1): el asistente de conexiones del dueño. Ruta NUEVA y delgada; no reutiliza /dashboard/arranque.
  '/dashboard/puesta-en-marcha': 'administracion',
  // Integraciones: fusionada en Conexiones (agosto-2026). La ruta sobrevive
  // como REDIRECT —hay enlaces guardados y correos que apuntan aquí— y por eso
  // sigue declarada: una ruta sin área es una ruta que `puedeVerRuta` no sabe
  // gatear, y aunque el destino vuelva a comprobar, dejarla huérfana rompería
  // la invariante de que toda ruta del panel tiene dueño.
  '/dashboard/integraciones': 'administracion',
  // Llaves de API (A6, 14-ago-2026): una llave es CONTROL, no dato — con
  // ella se lee desde fuera, sin sesión, todo lo que su área permita. Mismo
  // criterio que la RLS de la 0093 (`administra_flota()`): ni el contador ni
  // el encargado la ven, solo el dueño y el superadmin.
  // Directorio de emergencia (Fase 5): grúas, póliza y contactos del
  // operador. Es `operacion` — el jefe de tráfico es quien conoce a los
  // proveedores de carretera y quien captura; el dueño también entra.
  '/dashboard/emergencias': 'operacion',
  // Mesa de control (Capa F): las incidencias de asistencia vivas y los
  // botones de intervención. `operacion` por la misma razón que Emergencias —
  // quien decide sobre una grúa a las 3 a.m. es el jefe de tráfico o el dueño.
  '/dashboard/asistencia': 'operacion',
  '/dashboard/llaves-api': 'administracion',
  // Términos, Aviso y MANDATO de autofacturación de la flota (0443, auditoría ola 1
  // #48): lo acepta y lo otorga quien obliga a la empresa — el dueño.
  '/dashboard/legal': 'administracion',
  // Sesiones MCP (H3, auditoría de dashboards 29-ago-2026): los accesos que
  // Claude/ChatGPT tienen a los datos de la flota vía OAuth (0260). MISMO
  // criterio que las llaves de API, porque es la MISMA clase de cosa: una
  // credencial que lee desde fuera del panel, sin sesión. Aquí se ven y se
  // cortan los de OTRA persona, y eso es del dueño. Las PROPIAS las corta
  // cada quien —contador y encargado incluidos— desde /dashboard/mi-perfil,
  // que es RUTAS_TODO_ROL: por eso son dos rutas y no una con excepciones
  // (este mapa asigna UN área por ruta a propósito).
  '/dashboard/sesiones-mcp': 'administracion',
  // Los hilos de WhatsApp de la flota (auditoría 20, H6). Es `administracion`
  // y NO `operacion`, aunque el interlocutor sea el chofer: en esa
  // conversación el bot dicta montos comprobados y diferencias de
  // liquidación, y el jefe de tráfico no ve el dinero de la flota. Un hilo de
  // WhatsApp es dinero en prosa, y `dinero_por_area.test.ts` no lo atraparía
  // porque no hay un `mxn(` en la página: las cifras vienen en los datos.
  // Tampoco `dinero`: el contador no tiene por qué leer la conversación
  // personal de un trabajador. Queda con el dueño, que es de quien es el dato.
  '/dashboard/conversaciones': 'administracion',
  '/dashboard/usuarios': 'administracion',
  '/dashboard/politicas': 'administracion',
  '/dashboard/configuracion': 'administracion',
  // Perfil operativo de la flota (onboarding del dueño, Fase 3).
  '/dashboard/onboarding': 'administracion',
};

/**
 * Rutas de la CUENTA/PERSONA, no de un área del negocio: las ve todo rol
 * CONOCIDO (16-ago-2026). Antes vivían solo en `AREA_POR_RUTA` como
 * `operacion` con comentarios que prometían "para todos los roles" — y el
 * contador (que solo ve `dinero`) no las veía: la intención declarada y el
 * mecanismo se contradecían. Explícito y no por prefijo, como todo aquí.
 * Su entrada en `AREA_POR_RUTA` se conserva porque Notificaciones filtra
 * cada alerta ADENTRO contra la pantalla donde se resuelve.
 */
const RUTAS_TODO_ROL: ReadonlySet<string> = new Set([
  '/dashboard/notificaciones',
  '/dashboard/mi-perfil',
  '/dashboard/soporte',
]);

// ═══════════════════════════════════════════════════════════════════════════
// PERFIL DE TENANT `cinco_agentes` (mig. 0770) — la LISTA CERRADA.
//
// Un tenant con fila en `tenant_perfil` solo ve y solo puede operar lo que está
// aquí; TODO lo demás (el «stand-by») queda oculto e inoperante, sin borrarse.
// SIN FILA el tenant se comporta como siempre.
//
// ESTA ES LA ÚNICA LISTA QUE SE EDITA para ampliar o recortar el perfil de
// páginas. Las acciones de servidor, la API /v1, los exports, el chat, el MCP
// y los crons tienen sus listas hermanas más abajo (mismo perfil, mismo
// archivo, a propósito: una sola revisión en un solo lugar).
//
// FALLA CERRADO: lo que no está declarado se niega. Una pantalla nueva que
// nadie clasifique NO aparece en el perfil (el error caro es mostrar de más).
// `perfil_tenant.test.ts` exige que toda ruta de `AREA_POR_RUTA` esté o aquí o
// en `RUTAS_STAND_BY_PERFIL_CINCO_AGENTES`, para que "no la clasifiqué" sea una
// prueba roja y no un olvido silencioso.
//
// El perfil SOLO QUITA, nunca da: se aplica encima del rol (`puedeVerRuta`), así
// que el resultado es siempre un subconjunto de lo que el rol ya podía ver.
// ═══════════════════════════════════════════════════════════════════════════

/** Perfiles de tenant que conoce el código (dominio cerrado, igual que el CHECK de la 0770). */
export type PerfilTenant = 'cinco_agentes';

export const PERFILES_TENANT: readonly PerfilTenant[] = ['cinco_agentes'];

/** A qué agente (o a la base mínima) pertenece cada ruta permitida. */
export type ModuloPerfil = 'liquidacion' | 'peajes' | 'carta_porte' | 'vigia' | 'conductor' | 'base';

export const RUTAS_PERFIL_CINCO_AGENTES: Readonly<Record<string, ModuloPerfil>> = {
  // A1 · Liquidación. El detalle de una liquidación (`/dashboard/<uuid>`) es la
  // revisión de lo que el agente cuadró; se normaliza a '/dashboard/[id]'.
  '/dashboard/agentes/liquidacion': 'liquidacion',
  '/dashboard/agentes/liquidacion/formato': 'liquidacion',
  // Integración Liquidación + perfil: la configuración del agente es suya.
  '/dashboard/agentes/liquidacion/configuracion': 'liquidacion',
  // «Necesitan atención» (30-nov-2026): la bandeja de lo retenido/extraordinario es parte del agente.
  '/dashboard/agentes/liquidacion/atencion': 'liquidacion',
  '/dashboard/[id]': 'liquidacion',
  // A2 · Peajes.
  '/dashboard/agentes/peajes': 'peajes',
  '/dashboard/agentes/peajes/configuracion': 'peajes',
  '/dashboard/agentes/peajes/reclamacion': 'peajes',
  // A3 · Carta Porte (el borrador y la revisión de documentos cuelgan de estas
  // dos llaves: sus páginas dinámicas gatean con la de su padre).
  '/dashboard/agentes/carta-porte': 'carta_porte',
  '/dashboard/agentes/carta-porte/catalogo': 'carta_porte',
  '/dashboard/agentes/carta-porte/referencia': 'carta_porte',
  '/dashboard/agentes/carta-porte/configuracion': 'carta_porte',
  '/dashboard/carta-porte': 'carta_porte',
  '/dashboard/carta-porte/documentos': 'carta_porte',
  // A4 · Vigía de servicio al cliente.
  '/dashboard/agentes/vigia': 'vigia',
  '/dashboard/agentes/vigia/historial': 'vigia',
  // Integración Vigía + perfil: las tres pantallas del Vigía (programa de despacho, importación, avisos) son suyas, no de otro frente.
  '/dashboard/agentes/vigia/programa': 'vigia',
  '/dashboard/agentes/vigia/importacion': 'vigia',
  '/dashboard/agentes/vigia/avisos': 'vigia',
  '/dashboard/agentes/vigia/bandeja': 'vigia',
  '/dashboard/agentes/vigia/sin-atender': 'vigia',
  // A5 · Conductor (comunicación con operadores, hitos, estadías y su mapa).
  '/dashboard/agentes/conductores': 'conductor',
  '/dashboard/agentes/conductores/sitios': 'conductor',
  '/dashboard/agentes/conductores/conversaciones': 'conductor',
  '/dashboard/agentes/conductores/estadias': 'conductor',
  '/dashboard/agentes/conductores/configuracion': 'conductor',
  '/dashboard/viajes-en-vivo': 'conductor',
  '/dashboard/mapa': 'conductor',
  // Base mínima: lo que los cinco necesitan para operar (viajes, operadores,
  // unidades, conexiones al sistema del cliente, WhatsApp) y lo de la persona.
  '/dashboard': 'base',
  '/dashboard/despacho': 'base',
  '/dashboard/viajes': 'base',
  '/dashboard/operadores': 'base',
  '/dashboard/unidades': 'base',
  '/dashboard/conexiones': 'base',
  // El asistente de puesta en marcha (rediseño): el dueño ve qué falta para que sus agentes operen.
  '/dashboard/puesta-en-marcha': 'base',
  '/dashboard/integraciones': 'base',
  '/dashboard/whatsapp': 'base',
  '/dashboard/notificaciones': 'base',
  // «Pregunta a tus datos» (decisión del dueño 11-nov, D12): se abre para el perfil, justo debajo de Resumen. Conserva TODAS sus guardas:
  // área `dinero` por rol (el encargado no entra), `rolPuedeConversar`, tenant efectivo y el tope diario de IA, en la página y en la API.
  '/dashboard/chat': 'base',
  '/dashboard/mi-perfil': 'base',
  '/dashboard/soporte': 'base',
  '/dashboard/legal': 'base',
  // Solicitudes ARCO (LFPDPPP art. 31): la flota es la responsable obligada y tiene 20 días hábiles; no es un módulo comercial (A37-TRANSVERSAL-06).
  '/dashboard/arco': 'base',
  // Ola 1 · A1 (trazabilidad A1 #3/#21 y transversal [LIKIDA-CÓDIGO] 7): el dueño de la flota (y el superadmin con `?tenant=`) tiene que
  // poder emitir la llave `administracion` del TMS del cliente, dar de alta a la gente de nómina que reenvía desgloses y manejar
  // los patios SIN quitar el perfil. El rol sigue mandando: llaves-api y usuarios son área `administracion` (solo dueño/superadmin).
  '/dashboard/llaves-api': 'base',
  '/dashboard/usuarios': 'base',
  '/dashboard/patios': 'base',
};

/**
 * El STAND-BY, escrito a propósito: lo que existe en el producto y el perfil
 * oculta e inhabilita (sin borrar). No decide nada en runtime —el runtime es
 * "no está en la lista permitida, se niega"—; existe para que la prueba pueda
 * exigir que CADA ruta conocida esté clasificada en un lado u otro y para que
 * quien lea sepa que lo ausente de arriba es deliberado y no un descuido.
 */
export const RUTAS_STAND_BY_PERFIL_CINCO_AGENTES: readonly string[] = [
  '/dashboard/reglas', '/dashboard/rentabilidad', '/dashboard/clientes',
  '/dashboard/facturacion', '/dashboard/agentes/cobranza', '/dashboard/agentes/facturas',
  '/dashboard/agentes/proveedores', '/dashboard/huerfanos', '/dashboard/combustible-casetas',
  '/dashboard/timbrado', '/dashboard/descarga-sat', '/dashboard/descarga-sat/bandeja',
  '/dashboard/cotizaciones', '/dashboard/contador', '/dashboard/conocimiento',
  '/dashboard/convenios', '/dashboard/jornada', '/dashboard/asistencia',
  '/dashboard/emergencias', '/dashboard/arranque', '/dashboard/onboarding',
  '/dashboard/suscripcion', '/dashboard/sesiones-mcp',
  '/dashboard/politicas', '/dashboard/configuracion',
  '/dashboard/conversaciones',
];

/**
 * La llave con la que una ruta se busca en las listas del perfil: quita query y
 * barra final, y las dinámicas conocidas (`/dashboard/<uuid>`, el detalle de
 * liquidación) se pliegan a su llave `[id]`. Cualquier otra cosa queda tal cual
 * y, si no está en la lista, se niega.
 */
export function claveRutaPerfil(href: string): string {
  const limpio = href.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  if (/^\/dashboard\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(limpio)) {
    return '/dashboard/[id]';
  }
  return limpio;
}

/** ¿Esta ruta está en la lista cerrada del perfil? Fail closed: perfil desconocido o ruta no declarada → no. */
export function rutaPermitidaEnPerfil(perfil: PerfilTenant | string, href: string): boolean {
  if (perfil !== 'cinco_agentes') return false;
  return Object.prototype.hasOwnProperty.call(RUTAS_PERFIL_CINCO_AGENTES, claveRutaPerfil(href));
}

// ═══════════════════════════════════════════════════════════════════════════
// «PRÓXIMAMENTE» DENTRO DEL PERFIL — FASE 1 (decisión del 15-oct-2026).
//
// El perfil `cinco_agentes` conserva su significado (la lista cerrada de arriba).
// Dentro de ella, los módulos de `MODULOS_PROXIMAMENTE_PERFIL` están en FASE 2:
//   · SE VEN en el menú con la etiqueta «Próximamente» (siguen en
//     `RUTAS_PERFIL_CINCO_AGENTES`, así que `rutaPermitidaEnPerfil` y
//     `puedeVerRuta` los dejan ver),
//   · pero NO se operan: su página real no se sirve (`exigirRutaDePerfil` manda a
//     la pantalla «Próximamente», sin datos ni acciones), y sus APIs, crons, chat
//     y MCP siguen apagados (`API_PROXIMAMENTE_PERFIL`, `CRONS_PROXIMAMENTE_PERFIL`).
//
// Encender la fase 2 para un tenant = sacar el módulo de esta lista (el código de
// A4/A5 sigue construyéndose en sus ramas y viaja sin borrar nada).
// ═══════════════════════════════════════════════════════════════════════════

/** Módulos del perfil que se muestran pero no se operan todavía. */
export const MODULOS_PROXIMAMENTE_PERFIL: readonly ModuloPerfil[] = [];

/** El módulo al que pertenece una ruta del perfil, o `null` si no está en la lista cerrada. */
export function moduloDeRutaPerfil(perfil: PerfilTenant | string, href: string): ModuloPerfil | null {
  if (!rutaPermitidaEnPerfil(perfil, href)) return null;
  return RUTAS_PERFIL_CINCO_AGENTES[claveRutaPerfil(href)];
}

/** El módulo «próximamente» de una ruta (`vigia` | `conductor`), o `null` si la ruta es operable, ajena o sin perfil. */
export function moduloProximamenteDeRuta(perfil: PerfilTenant | string, href: string): ModuloPerfil | null {
  const m = moduloDeRutaPerfil(perfil, href);
  return m !== null && MODULOS_PROXIMAMENTE_PERFIL.includes(m) ? m : null;
}

/** ¿Esta ruta se muestra bajo el perfil pero está bloqueada como «Próximamente»? */
export function rutaProximamenteEnPerfil(perfil: PerfilTenant | string, href: string): boolean {
  return moduloProximamenteDeRuta(perfil, href) !== null;
}

/** ¿Esta ruta se puede OPERAR bajo el perfil? (permitida Y no «próximamente»). */
export function rutaOperativaEnPerfil(perfil: PerfilTenant | string, href: string): boolean {
  return rutaPermitidaEnPerfil(perfil, href) && !rutaProximamenteEnPerfil(perfil, href);
}

/** La pantalla única «Próximamente» de un módulo o agente (la sirve `/dashboard/proximamente/[modulo]`). */
export function rutaProximamente(modulo: ModuloPerfil | AgenteCliente): string {
  return `/dashboard/proximamente/${modulo}`;
}

// ── «Próximamente» POR FLOTA (1038) ───────────────────────────────────────
// La lista de arriba es global y vive en código. Desde la 1038 cada flota tiene SU lista (`tenant_agente_proximamente`, la lee
// `agentesProximamenteDeTenant` en perfil_tenant.ts) y vale con o sin perfil. Estas funciones son puras: reciben la lista ya leída.

/** El agente «Próximamente» de una ruta para una flota, dada su lista; `null` si la ruta opera (o no es de ningún agente). */
export function agenteProximamenteDeRuta(href: string, proximos: readonly AgenteCliente[]): AgenteCliente | null {
  const agente = agenteDeRuta(href);
  return agente !== null && proximos.includes(agente) ? agente : null;
}

/** Normaliza la lista leída de la base: solo agentes conocidos, sin repetir, en el orden canónico. */
export function comoAgentesProximamente(valores: readonly unknown[]): AgenteCliente[] {
  const vistos = new Set(valores.map((v) => String(v)));
  return AGENTES_CLIENTE.filter((a) => vistos.has(a));
}

/**
 * Superficies de API que el perfil deja vivas, por PRIMER segmento bajo su raíz.
 * Todo segmento que no esté aquí se niega (falla cerrado) — incluida una ruta
 * nueva que se agregue mañana. Mismo criterio para las tres raíces.
 *
 *  · /api/v1/<recurso>  — los recursos de los cinco agentes y la base.
 *  · /api/export/<x>    — las descargas de los cinco agentes.
 *  · /api/dashboard/<x> — solo lo que no abre una puerta a lo demás: el chat
 *    («Pregunta a tus datos», abierto el 11-nov) y el pageview; la ingesta de comprobantes,
 *    el chat de onboarding y el historial del chat siguen fuera (son del stand-by).
 */
export const API_PERFIL_CINCO_AGENTES: Readonly<Record<'v1' | 'export' | 'dashboard', readonly string[]>> = {
  v1: [
    'liquidaciones', 'liquidaciones-externas', // A1
    'peajes',                                   // A2
    'ccp-timbrado',                             // A3: aviso del TMS con el CCP ya timbrado (T-A3-33)
    'viajes', 'operadores', 'unidades',         // base
    'hitos', 'estadias', 'sitios', 'conductor', 'evidencias', // A5 (encendido 18-oct-2026)
  ],
  export: [
    'liquidaciones', 'liquidaciones-externas', 'pdf', // A1
    'peajes-revision', 'peajes-candidatos', 'peajes-vinculos', // A2 (T-A2-31: bitacora-peaje, bitacora-conciliada y peajes-reclamacion son stand-by: estímulo RMF 9.1.8 y evidencia GPS)
    'carta-porte-docs', 'carta-porte-xml',      // A3
    'vigia-faqs',                                // A4 (encendido 18-oct-2026)
  ],
  dashboard: [
    'evento', // el pageview del panel: cero datos, 204 siempre
    'conversaciones', // el historial del chat: por usuario y tenant, mismas guardas
    'chat',   // «Pregunta a tus datos» (11-nov): la ruta valida sesión, rol, tenant efectivo y tope diario por su cuenta
  ],
};

/**
 * Superficies de API de módulos «próximamente» (ninguno hoy: A4 y A5 se
 * encendieron el 18-oct-2026 y sus rutas ya viven en `API_PERFIL_CINCO_AGENTES`
 * arriba). Queda declarada para el próximo módulo que entre en fase 1.
 */
export const API_PROXIMAMENTE_PERFIL: Readonly<Record<'v1' | 'export' | 'dashboard', readonly string[]>> = {
  v1: [],
  export: [],
  dashboard: [],
};

/**
 * Subrutas de un segmento PERMITIDO que pertenecen a un módulo de stand-by. La lista de arriba decide por el primer
 * segmento, así que `viajes` deja pasar `viajes/<id>/contribucion`, que entrega ingreso, margen y estado de cobro
 * (Rentabilidad y Cobranza). Se niega por patrón de la ruta completa.
 */
const API_PERFIL_SUBRUTAS_NEGADAS: readonly RegExp[] = [
  // A37-S24-04: se evalúa sobre la ruta NORMALIZADA; `.+` cubre un id con `/` decodificado (%2F).
  /^\/api\/v1\/viajes\/.+\/contribucion(?:\/|$)/i,
];

/**
 * A37-S24-04: la lista negra era un regex sobre el pathname CRUDO, y `new URL(...).pathname` no decodifica `%6F`.
 * Aquí se lleva a forma canónica ANTES de evaluar: sin query/hash, `%XX` decodificado (hasta estabilizar), `\` como `/`,
 * sin `;params` por segmento, sin `//`, `.` ni `..`. Un escape malformado o que no se estabiliza → `null` (se niega).
 */
export function normalizarPathnameApi(pathname: string): string | null {
  let ruta = pathname.split(/[?#]/, 1)[0];
  for (let pasada = 0; ; pasada++) {
    let decodificada: string;
    try { decodificada = decodeURIComponent(ruta); } catch { return null; }
    if (decodificada === ruta) break;
    if (pasada >= 3) return null;
    ruta = decodificada;
  }
  const segmentos: string[] = [];
  for (const crudo of ruta.replace(/\\/g, '/').split('/')) {
    const seg = crudo.split(';', 1)[0];
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { segmentos.pop(); continue; }
    segmentos.push(seg);
  }
  return `/${segmentos.join('/')}`;
}

/** ¿Esta ruta de API (`/api/v1/...`, `/api/export/...`, `/api/dashboard/...`) sigue viva bajo el perfil? */
export function apiPermitidaEnPerfil(perfil: PerfilTenant | string, pathname: string): boolean {
  if (perfil !== 'cinco_agentes') return false;
  const ruta = normalizarPathnameApi(pathname);
  if (ruta === null) return false;
  const m = /^\/api\/(v1|export|dashboard)\/([^/]+)/.exec(ruta);
  if (!m) return false;
  if (API_PERFIL_SUBRUTAS_NEGADAS.some((re) => re.test(ruta))) return false;
  return API_PERFIL_CINCO_AGENTES[m[1] as 'v1' | 'export' | 'dashboard'].includes(m[2]);
}

/**
 * CONECTORES que /dashboard/conexiones ofrece a una flota con perfil (lista
 * cerrada, junto a la lista de rutas). Los cinco agentes dependen del sistema
 * del cliente (TMS) y del GPS; el resto del catálogo (SAP B1, Oracle, Odoo,
 * CONTPAQi/Aspel, monederos y peajes, portales de facturación) es stand-by:
 * oculto, NO borrado. Todo conector que no esté aquí se niega (falla cerrado),
 * incluido uno nuevo que se agregue mañana.
 */
export const CONECTORES_PERFIL_CINCO_AGENTES: readonly string[] = [
  'tms_api_lectura', 'tms_generico', 'tabla_propia', // el sistema del cliente
  'wialon', 'samsara', 'geotab', 'navixy', 'gps_generico', // GPS
];

/**
 * Renglones del catálogo de sistemas (`integraciones.ts`) que el perfil deja
 * ver. SAP/CONTPAQi/Aspel, el monedero/TAG y el buzón de facturas de
 * proveedores quedan en stand-by.
 */
export const INTEGRACIONES_PERFIL_CINCO_AGENTES: readonly string[] = ['export_csv', 'gps', 'whatsapp_docs'];

/** ¿Este conector se ofrece (y se acepta) bajo el perfil? Perfil desconocido o conector no declarado → no. */
export function conectorPermitidoEnPerfil(perfil: PerfilTenant | string, conectorId: string): boolean {
  if (perfil !== 'cinco_agentes') return false;
  return CONECTORES_PERFIL_CINCO_AGENTES.includes(conectorId);
}

/** ¿Este renglón del catálogo de sistemas se muestra bajo el perfil? */
export function integracionPermitidaEnPerfil(perfil: PerfilTenant | string, integracionId: string): boolean {
  if (perfil !== 'cinco_agentes') return false;
  return INTEGRACIONES_PERFIL_CINCO_AGENTES.includes(integracionId);
}

/**
 * Crons que SIGUEN corriendo para una flota con perfil (los de los cinco
 * agentes y la plomería compartida). Todo cron que no esté aquí SALTA los
 * tenants con perfil. Por nombre de ruta (`/api/cron/<nombre>`).
 */
export const CRONS_PERFIL_CINCO_AGENTES: readonly string[] = [
  'liquidaciones-externas', // A1: jala liquidaciones del sistema del cliente
  'peajes',                  // A2
  'carta-porte-docs',        // A3
  'gps',                     // sincroniza posiciones/eventos del proveedor del cliente (solo entrada de datos; no manda nada a nadie)
  'vigia',                   // A4 (encendido 18-oct-2026)
  'conductor-hitos',         // A5 (encendido 18-oct-2026)
  // `escalar` es MIXTO: la escalación del conductor (A5), la cobranza, los relojes
  // legales de incidencias y las reglas (stand-by) se saltan flotas con perfil por sección.
  'escalar',
  'tms',                     // el conector al sistema del cliente: solo corre para flotas que lo activaron (credencial probada + mapeo)
  'wa-pendientes', 'wa-outbox', 'purgar', 'guardia', // plomería compartida
];

/**
 * Crons de módulos «próximamente» (ninguno hoy: A4 y A5 se encendieron el
 * 18-oct-2026 y ya viven en `CRONS_PERFIL_CINCO_AGENTES` arriba). Queda
 * declarada para el próximo módulo que entre en fase 1.
 */
export const CRONS_PROXIMAMENTE_PERFIL: readonly string[] = [];

/** Toda ruta que el mapa de áreas conoce — para las pruebas que exigen que cada una esté clasificada en el perfil. */
export function rutasConocidas(): string[] {
  return Object.keys(AREA_POR_RUTA);
}

export function areaDeRuta(href: string): Area | undefined {
  return AREA_POR_RUTA[href];
}

export function puedeVerRuta(rol: string, href: string, perfil?: PerfilTenant | null): boolean {
  // EL PERFIL DE LA FLOTA SOLO QUITA (0770): se evalúa ANTES del rol y, si la
  // ruta no está en la lista cerrada del perfil, se niega aunque el rol la
  // vería. Sin perfil (`undefined`/`null`) esta línea no hace nada y la función
  // se comporta exactamente como antes.
  if (perfil && !rutaPermitidaEnPerfil(perfil, href)) return false;
  // Roles de agente (0949, 1037): lista cerrada propia, ANTES que las áreas y que RUTAS_TODO_ROL (no tienen áreas). Fail closed.
  const propia = RUTAS_POR_ROL_DE_AGENTE[rol];
  if (esRolDeAgente(rol)) return propia !== undefined && propia.has(claveRutaPerfil(href));
  // Un rol desconocido no ve nada, ni siquiera su perfil: fail closed.
  if (RUTAS_TODO_ROL.has(href)) return areasDe(rol).length > 0;
  const area = areaDeRuta(href);
  return area !== undefined && puedeVerArea(rol, area);
}

/**
 * Los roles cuyo panel NO ES ÉSTE, con la dirección del suyo.
 *
 * Está aparte de `AREAS_POR_ROL` a propósito, y la separación es la que
 * impide que arreglar el rebote se convierta en una fuga: darle un área a un
 * rol para que `inicioDe` supiera a dónde mandarlo le abriría de paso TODAS
 * las rutas de esa área en `puedeVerRuta`. Aquí no gana visibilidad de nada:
 * solo se declara la puerta de salida.
 *
 * Estuvo vacío del 7-ago-2026 (salió el chofer con /chofer) al 14-ago-2026,
 * cuando entró `vendedor` (0105): rol de LIKIDA con tenant null cuya casa es
 * /vendedor. NO aparece en `AREAS_POR_ROL` a propósito — esa ausencia es la
 * garantía (vía el `?? []` de `areasDe`) de que un vendedor no abre NINGUNA
 * pantalla de /dashboard: su trabajo son prospectos, no los datos de una
 * flota. Aquí solo se declara su puerta de salida.
 */
const PANEL_PROPIO: Record<string, string> = {
  vendedor: '/vendedor',
};

/**
 * A dónde mandar a un rol que no puede ver donde está parado.
 *
 * No es `/dashboard` fijo: para el contador, `/dashboard` es de operación y
 * lo rebotaría otra vez — un bucle de redirects, que es peor que la fuga que
 * se quería evitar.
 */
/** Los roles que un superadmin puede PREVISUALIZAR con `?rol=`. */
const PREVISUALIZABLES = new Set(['flota_admin', 'encargado', 'contador']);

/**
 * Qué rol manda para decidir visibilidad — el de la sesión, salvo que un
 * superadmin esté mirando el panel "como" otro.
 *
 * Existe porque los tres roles de oficina comparten la MISMA URL: no había
 * forma de comparar qué ve el dueño contra qué ve el jefe de tráfico sin
 * tener la contraseña de los dos. Y las cuentas de prueba nunca recibieron
 * su magic link (el remitente sandbox de Resend rechaza los alias).
 *
 * SOLO PUEDE QUITAR, NUNCA DAR. Se honra únicamente si el rol REAL de la
 * sesión es superadmin —que ya ve las tres áreas—, así que el resultado es
 * siempre un subconjunto de lo que esa sesión podía ver. Para cualquier otro
 * rol el parámetro se ignora en silencio: si se honrara, `?rol=flota_admin`
 * en la barra de direcciones sería una escalada de privilegios de un solo
 * teclazo.
 */
export function rolEfectivo(rolReal: string, rolPedido?: string | null): string {
  if (rolReal !== 'superadmin') return rolReal;
  if (!rolPedido || !PREVISUALIZABLES.has(rolPedido)) return rolReal;
  return rolPedido;
}

/**
 * Bajo el perfil `cinco_agentes`, el aterrizaje de quien solo ve `dinero`: el
 * panel del contador (`/dashboard/contador`) queda en
 * `RUTAS_STAND_BY_PERFIL_CINCO_AGENTES`, así que no sirve de destino — es
 * exactamente el bucle de T-PER-02. La ventana del Agente de Liquidación
 * (A1) SÍ es `dinero` (`AREA_POR_RUTA`) y SÍ está en la lista cerrada del
 * perfil (`RUTAS_PERFIL_CINCO_AGENTES`), así que es una pantalla real que
 * abre para ese rol bajo ese perfil.
 */
const INICIO_DINERO_PERFIL_CINCO_AGENTES = '/dashboard/agentes/liquidacion';

export function inicioDe(rol: string, perfil?: PerfilTenant | null): string {
  // PRIMERO el panel ajeno: un rol que vive fuera de /dashboard no se rebota
  // adentro ni por accidente. Desde el 14-ago-2026 aplica al `vendedor`
  // (0105): sin áreas, su destino es /vendedor. El orden importaría el día
  // que alguien le dé un área a un rol de esta tabla — por eso va primero.
  const propio = PANEL_PROPIO[rol];
  if (propio) return propio;

  // Roles de agente (0949, 1037): sin áreas; su casa es la primera pestaña de su agente. Si el perfil de la flota la deja fuera
  // (Comprobantes y facturas bajo `cinco_agentes`), su casa es lo de la persona, que siempre abre: sin bucle.
  if (esRolDeAgente(rol)) {
    const casa = INICIO_POR_ROL_DE_AGENTE[rol];
    if (perfil && !rutaPermitidaEnPerfil(perfil, casa)) return '/dashboard/notificaciones';
    return casa;
  }

  // CON PERFIL: el aterrizaje tiene que ser una pantalla que el PERFIL
  // también deje ver — si no, este rebote (por ÁREA) y el rebote de
  // `exigirRutaDePerfil` (por LISTA CERRADA) se devuelven el uno al otro sin
  // parar. T-PER-02: el contador bajo `cinco_agentes` rebotaba de /dashboard
  // (que su rol no ve) a /dashboard/contador (que el perfil no ve) y de
  // vuelta — un bucle de redirecciones real, no solo teórico.
  if (perfil) {
    if (puedeVerArea(rol, 'operacion') && rutaPermitidaEnPerfil(perfil, '/dashboard')) return '/dashboard';
    if (puedeVerArea(rol, 'dinero') && rutaPermitidaEnPerfil(perfil, INICIO_DINERO_PERFIL_CINCO_AGENTES)) {
      return INICIO_DINERO_PERFIL_CINCO_AGENTES;
    }
    return '/sin-acceso';
  }

  if (puedeVerArea(rol, 'operacion')) return '/dashboard';
  // El rol que solo ve dinero aterriza en el panel del contador. La raíz se
  // reconstruyó el 14-ago-2026: mientras estuvo borrada (10→14-ago) esta
  // rama mandaba a `/dashboard/suscripcion` — la única pantalla de `dinero`
  // que era suya de verdad — porque rebotar a una ruta sin área declarada
  // habría sido un bucle (`puedeVerRuta` niega lo no clasificado). Hoy
  // `/dashboard/contador` está declarada como `dinero` en AREA_POR_RUTA, así
  // que por construcción el destino sí se puede ver y el bucle no existe.
  // La rama sigue siendo por ÁREA y no por nombre de rol: cualquier rol
  // futuro que solo vea dinero aterriza aquí sin que haya que acordarse de
  // agregarlo.
  if (puedeVerArea(rol, 'dinero')) return '/dashboard/contador';
  return '/sin-acceso';
}

/**
 * LA PUERTA DE ENTRADA: a qué panel aterriza una sesión que llega SIN destino
 * explícito — el `/auth/callback` de un magic link, y desde el 17-ago-2026
 * también la raíz `/`, que dejó de ser landing de marketing (esa vive en
 * likida.ai, otro proyecto) y ahora solo reparte.
 *
 * NO ES `inicioDe`, y la diferencia importa: `inicioDe` responde "a dónde
 * rebote a quien NO puede ver donde está parado" y por eso trabaja por área,
 * mandando al superadmin —que ve las tres— a /dashboard. Aquí la pregunta es
 * otra: cuál es la CASA de ese rol. La del superadmin es /admin, su consola de
 * negocio; /dashboard es el panel de un cliente y, sin flota elegida,
 * `requireSessionTenant` lo mandaría al selector.
 *
 * Solo decide el aterrizaje: quien no deba estar ahí lo rebota la puerta de
 * ese panel (`requireSuperadmin`, `requireSessionTenant` — que resuelve
 * también al `vendedor` y al rol sin fila). Esta función no autoriza nada.
 */
export function puertaDeEntrada(rol: string): string {
  return rol === 'superadmin' ? '/admin' : '/dashboard';
}
