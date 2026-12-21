import {
  LayoutGrid, MessageCircle, Route, ReceiptText, LifeBuoy, Settings, CreditCard, ClipboardList,
  BellRing, Truck, Users, FileQuestion, Map, MessagesSquare, Scale, Fuel, Building2, Plug,
  // `Blocks` se fue con la entrada de «Integraciones», fusionada en Conexiones.
  ChartNoAxesCombined, UserRound, BookOpen, Container, Handshake, FileText, KeyRound,
  ScrollText,
  FileInput,
  UsersRound,
  ShieldCheck,
  Siren,
  RadioTower,
  Calculator,
  Stamp,
  ScanEye,
  CloudDownload,
  CalendarClock,
  Scale3d,
  PlugZap,
  MapPin,
  QrCode,
  ListChecks,
  Activity,
  Headset,
  UserCog,
  FileCheck,
  Landmark,
} from 'lucide-react';

/**
 * El mapa de navegación de /dashboard — REESCRITO desde cero el
 * 13-ago-2026 con la estructura que fijó
 * Javier: categorías (AGENTES / OPERACIÓN / DINERO Y FISCAL / SISTEMA) y
 * un bloque inferior fijo con su propio fondo (Soporte y Configuración).
 *
 * Las listas de las páginas viejas (SIDEBAR_PRINCIPAL, NEGOCIO, FISCAL,
 * GESTION) se fueron con este rewrite — "las páginas borradas ya no
 * sirven, empezaremos desde cero". Cada categoría se llena conforme sus
 * páginas se construyen; una categoría vacía no se pinta (un encabezado
 * sin items le anuncia al usuario lo que no existe).
 */
/** Una pestaña de contexto: pantallas hermanas de un mismo ítem del menú que `PestanasHub` pinta bajo el encabezado. */
export type Pestana = {
  href: string; nombre: string; conteo?: number | null; atencion?: boolean;
  /** Solo existe para una flota CON perfil (`cinco_agentes`): sin perfil esa pantalla no es para ella y el menú no la ofrece. */
  soloConPerfil?: boolean;
  /**
   * Pantallas que CUELGAN de esta pestaña sin ser pestaña (máximo 5 por entrada): al abrirlas se enciende esta pestaña y su entrada,
   * y ⌘K las ofrece como «Entrada · nombre». Así «Sin atender» vive dentro de Bandeja y el directorio de emergencias dentro de Ayuda en ruta.
   */
  incluye?: readonly SubRuta[];
};
/** Una pantalla que cuelga de una pestaña (ver `Pestana.incluye`). */
export type SubRuta = { href: string; nombre: string };
export type Item = {
  href: string; nombre: string; Icono: typeof LayoutGrid; pestanas?: readonly Pestana[];
  /** El agente en «Próximamente» para la flota (1038): el menú lo enseña con la etiqueta y SIN enlace. Ausente = opera. */
  proximamente?: string;
};

/** Las automatizaciones de Likida — nombradas por la TAREA que le quitan al
 *  cliente, no por la tecnología (auditoría 5, 17-ago-2026: el jefe de
 *  tráfico no compra seis agentes; compra liquidar viajes). "Agentes" como
 *  concepto vive en /admin: es arquitectura nuestra, no modelo mental del
 *  cliente. Las RUTAS no cambian — solo el lenguaje. */
export const AUTOMATIZACIONES: Item[] = [
  { href: '/dashboard/agentes/liquidacion', nombre: 'Liquidación automática', Icono: Route },
  { href: '/dashboard/agentes/facturas', nombre: 'Facturas en automático', Icono: ReceiptText },
  // Fase 1 del plan (14-ago-2026): cobra COMPROBANTES, no dinero.
  { href: '/dashboard/agentes/cobranza', nombre: 'Seguimiento de comprobantes', Icono: BellRing },
  // F4: habla con los choferes — avisos, hitos, despacho por WA.
  { href: '/dashboard/agentes/conductores', nombre: 'Comunicación con operadores', Icono: MessagesSquare },
  // Agente 4 (0400): atiende a los CLIENTES de la flota — clasifica, responde con datos reales,
  // el gerente aprueba con un toque y lo molesto o sin respuesta escala.
  { href: '/dashboard/agentes/vigia', nombre: 'Servicio al cliente', Icono: UsersRound },
  // F5: el conciliador del "martirio" — estado de cuenta del TAG/monedero
  // contra los gastos reales de los viajes.
  { href: '/dashboard/agentes/peajes', nombre: 'Conciliación de peajes', Icono: Scale },
  // F6: la factura del taller que hoy se captura a mano en el ERP.
  { href: '/dashboard/agentes/proveedores', nombre: 'Facturas de proveedores', Icono: Building2 },
  // Fases B-C del blueprint de Carta Porte (25-ago-2026): al despachar,
  // pregunta por WhatsApp lo que falta declarar y arma el borrador validado.
  { href: '/dashboard/agentes/carta-porte', nombre: 'Carta Porte en automático', Icono: ScrollText },
];

export const OPERACION: Item[] = [
  // La puesta en marcha (W2): el checklist guiado de una flota nueva, con estado
  // real de cada paso. Va primero: es lo que se abre el día uno.
  { href: '/dashboard/arranque', nombre: 'Puesta en marcha', Icono: ListChecks },
  { href: '/dashboard/despacho', nombre: 'Despacho', Icono: ClipboardList },
  // 0580: el perfil del cliente — de aquí salen las instrucciones (puerta, con quién reportarse, documentos) que el operador recibe.
  { href: '/dashboard/convenios', nombre: 'Convenios de clientes', Icono: BookOpen },
  // El Registro (F2): la fuente de verdad navegable. Acción en Despacho;
  // aquí se consulta y se cruza.
  { href: '/dashboard/viajes', nombre: 'Viajes', Icono: Truck },
  { href: '/dashboard/operadores', nombre: 'Operadores', Icono: Users },
  // El registro que la LFT 132 fr. XXXIV obliga a llevar desde el decreto del
  // 01-may-2026 (mig. 0241). Se llama «Jornada» y no «Cumplimiento laboral» a
  // propósito: Likida registra y avisa, no certifica que la flota cumpla.
  { href: '/dashboard/jornada', nombre: 'Jornada', Icono: CalendarClock },
  // El activo que produce el dinero, con sus vigencias de ley (14-ago-2026).
  { href: '/dashboard/unidades', nombre: 'Unidades', Icono: Container },
  // Los patios (W2): de dónde salen las unidades; con ellos cada jefe de tráfico
  // ve y corrige lo suyo.
  { href: '/dashboard/patios', nombre: 'Patios', Icono: MapPin },
  // F3: los viajes vivos sobre México — trayecto ilustrativo, sin GPS, y la
  // página lo declara. La /dashboard/mapa vieja (borrada el 10-ago) no
  // dibujaba nada; esta dibuja lo que SÍ es verdad.
  { href: '/dashboard/mapa', nombre: 'Mapa', Icono: Map },
  // Ola 3b: el tablero de todos los viajes en curso con hito, posición y excepciones (y las tareas del asistente).
  { href: '/dashboard/viajes-en-vivo', nombre: 'Viajes en vivo', Icono: Activity },
  // A3 (auditoría 4, 14-ago-2026): por viaje en curso, si necesita el
  // complemento y qué dato falta — partido 19 del cliente / 18 del
  // transportista, que es como la ley parte la responsabilidad.
  { href: '/dashboard/carta-porte', nombre: 'Carta Porte', Icono: ScrollText },
  // Agente 3 (0420): los documentos que mandan los clientes grandes, para revisar y aprobar lado a lado.
  { href: '/dashboard/carta-porte/documentos', nombre: 'Documentos de clientes', Icono: FileInput },
  // Fase 5: el directorio que el escalamiento de emergencias consulta — la
  // grúa, la póliza con su 800 de siniestros y los contactos del operador.
  { href: '/dashboard/emergencias', nombre: 'Emergencias', Icono: Siren },
  // Capa F del agente de ayuda en ruta: las incidencias vivas con su timeline
  // y los botones de intervención — el humano siempre puede tomar el control.
  { href: '/dashboard/asistencia', nombre: 'Mesa de control', Icono: RadioTower },
  // La guía de arranque del chofer (W2): a qué número de WhatsApp escribe, el
  // enlace, el QR y qué pasa después. Al final de OPERACIÓN: es lo que se abre
  // una vez, el día que se da de alta a la gente.
  { href: '/dashboard/whatsapp', nombre: 'WhatsApp del operador', Icono: QrCode },
];

export const DINERO_FISCAL: Item[] = [
  // La bandeja de la oficina (F2): montos a la vista, o sea `dinero`.
  { href: '/dashboard/huerfanos', nombre: 'Comprobantes sin viaje', Icono: FileQuestion },
  // La MESA de conciliación línea a línea. Existía desde antes del rewrite
  // del sidebar y quedó alcanzable solo por URL — F5 la devuelve al menú
  // porque el Agente de Peajes manda gente a resolver aquí.
  { href: '/dashboard/combustible-casetas', nombre: 'Combustible y casetas', Icono: Fuel },
  // F7: margen real y cartera de clientes. La pantalla dice qué la enciende
  // mientras `ingreso_flete` y `factura_emitida` sigan vacías.
  { href: '/dashboard/rentabilidad', nombre: 'Rentabilidad y cobranza', Icono: ChartNoAxesCombined },
  // El lado del ingreso: quién paga el flete y cuánto debe.
  { href: '/dashboard/clientes', nombre: 'Clientes y tarifas', Icono: Handshake },
  // A8 (27-ago-2026): la ganancia real ANTES de aceptar el viaje — costos
  // declarados + casetas MEDIDAS en los viajes liquidados de la ruta.
  { href: '/dashboard/cotizaciones', nombre: 'Cotizador', Icono: Calculator },
  { href: '/dashboard/facturacion', nombre: 'Facturación a clientes', Icono: FileText },
  // 0227 (auditoría Fable c6-3): el botón que EMITE el CFDI con complemento
  // Carta Porte. Estaba dentro del borrador, que es `operacion` — así que el
  // jefe de tráfico podía timbrar y el contador ni siquiera llegaba. Aquí es
  // donde le toca vivir: es papel fiscal con el flete adentro.
  { href: '/dashboard/timbrado', nombre: 'Timbrado (Carta Porte)', Icono: Stamp },
  // A19 (27-ago-2026): las vigilancias que el dueño o el contador declaran
  // escribiéndolas en español. Va en DINERO porque ahí es donde se declaran
  // los topes de gasto y la cartera vencida; el canal de cada aviso lo decide
  // la plantilla, no el menú.
  { href: '/dashboard/reglas', nombre: 'Mis reglas', Icono: ScanEye },
  // 0231: los CFDI que el comercio YA timbró al RFC de la flota, bajados del
  // buzón del SAT y cruzados solos contra el ticket. Va en DINERO porque
  // declara un RFC, consume el tope diario de ese contribuyente ante el SAT y
  // deja gastos facturados.
  { href: '/dashboard/descarga-sat', nombre: 'Descarga del SAT', Icono: CloudDownload },
  // 0243: la bandeja donde el contralor DECIDE sobre lo que bajó y no cuadró
  // solo. Entrada propia y no un enlace dentro de la de arriba porque son dos
  // trabajos distintos: aquélla se declara una vez, ésta se abre a diario.
  { href: '/dashboard/descarga-sat/bandeja', nombre: 'Conciliación del SAT', Icono: Scale3d },
];

export const SISTEMA: Item[] = [
  // El corpus de `normas/` consultable: de dónde sale el fundamento de cada
  // cifra fiscal, con su estado de verificación a la vista.
  { href: '/dashboard/conocimiento', nombre: 'Conocimiento normativo', Icono: BookOpen },
  // F7 (chasis de agentes): la salud MEDIDA de cada conector de la flota, el
  // catálogo de sistemas y la captura de accesos — las tres en una pantalla.
  //
  // «Integraciones» ERA una entrada aparte y se quitó del menú en agosto-2026:
  // contestaba la misma pregunta que ésta con otra consulta y otro texto, y dos
  // renglones del sidebar para un solo trabajo obligan a adivinar cuál abrir.
  // La ruta sigue viva como redirect (los enlaces guardados no se rompen), pero
  // no se ofrece dos veces.
  { href: '/dashboard/conexiones', nombre: 'Conexiones', Icono: Plug },
  // A6 (auditoría 4, 14-ago-2026): la emisión y revocación de las llaves de
  // /v1. El openapi prometía "se emite desde el panel" sin que el panel
  // existiera — `tenant_api_key` no tenía un solo INSERT en src/.
  { href: '/dashboard/llaves-api', nombre: 'Llaves de API', Icono: KeyRound },
  // H3 (auditoría de dashboards, 29-ago-2026): los accesos que Claude o
  // ChatGPT tienen a los datos de la flota por MCP (0260). Va JUNTO a Llaves
  // de API a propósito — son la misma pregunta ("¿quién lee mis datos desde
  // fuera del panel?") sobre dos credenciales distintas, y quien viene a
  // revocar una tiene que tropezarse con la otra.
  { href: '/dashboard/sesiones-mcp', nombre: 'Sesiones MCP', Icono: PlugZap },
  // Las tres huérfanas del sidebar (16-ago-2026): existían en AREA_POR_RUTA
  // pero no aquí — el dueño no llegaba a ellas navegando, solo tecleando la
  // URL. `puedeVerRuta` sigue decidiendo quién las ve (usuarios/políticas
  // son administracion: solo el dueño; ARCO es operacion).
  { href: '/dashboard/usuarios', nombre: 'Usuarios del equipo', Icono: UsersRound },
  { href: '/dashboard/onboarding', nombre: 'Perfil de la flota', Icono: ClipboardList },
  { href: '/dashboard/politicas', nombre: 'Políticas de gasto', Icono: Scale },
  { href: '/dashboard/arco', nombre: 'Solicitudes ARCO', Icono: ShieldCheck },
  // 0443: aceptación de Términos/Aviso y mandato de autofacturación, con evidencia.
  { href: '/dashboard/legal', nombre: 'Términos y mandato', Icono: Scale3d },
  // AUDITORÍA 20 (H6, 29-ago-2026): los hilos bot↔chofer de ESTA flota. Se
  // leían solo desde /admin —el proveedor veía la conversación de cualquier
  // flota y el dueño no veía la de su propio chofer—. Va en SISTEMA y no en
  // AUTOMATIZACIONES porque no es un agente que se configure: es el registro
  // de lo que se dijo, del mismo talante que ARCO y Usuarios. `administracion`
  // en visibilidad.ts: solo el dueño (ver el comentario de esa línea).
  { href: '/dashboard/conversaciones', nombre: 'Conversaciones de WhatsApp', Icono: MessagesSquare },
];

/** El bloque INFERIOR fijo (Soporte / Configuración),
 *  con fondo propio — las dos páginas existen desde antes del rediseño. */
export const ABAJO: Item[] = [
  // El "alertas primero" con página propia (14-ago-2026). Vive
  // abajo y no en una categoría porque no es un área del negocio: es la
  // bandeja de lo que hoy te toca, cruzada de todas las áreas que tu rol ve.
  { href: '/dashboard/notificaciones', nombre: 'Notificaciones', Icono: BellRing },
  { href: '/dashboard/mi-perfil', nombre: 'Mi perfil', Icono: UserRound },
  { href: '/dashboard/soporte', nombre: 'Centro de ayuda', Icono: LifeBuoy },
  // Suscripción vive aquí y no en una categoría: es el plan de la cuenta, no
  // un área del negocio, y nada debe ser alcanzable solo tecleando URL. Fue
  // el aterrizaje del contador mientras su panel estuvo borrado (10→14-ago-
  // 2026); hoy `inicioDe` lo manda a /dashboard/contador, cuyo link de
  // Resumen lo pinta el sidebar directamente (sidebar-nav.tsx).
  { href: '/dashboard/suscripcion', nombre: 'Plan y facturación', Icono: CreditCard },
  { href: '/dashboard/configuracion', nombre: 'Configuración', Icono: Settings },
];

/** El asistente de puesta en marcha (rediseño, Fase 1). NO está en `OPERACION`: el menú de siempre (v1) no cambia ni un enlace;
 *  solo el shell v2 (`shell/menu-por-perfil.ts`) lo ofrece, y el ⌘K y el pulso de producto lo conocen por `TODAS_LAS_RUTAS`.
 *  El nombre ya no choca con `/dashboard/arranque` porque esa ruta es otra pantalla (lista de arranque de una flota nueva). */
export const PUESTA_EN_MARCHA: Item = { href: '/dashboard/puesta-en-marcha', nombre: 'Puesta en marcha', Icono: ListChecks };

// ═══════════════════════════════════════════════════════════════════════════
// EL MENÚ DE 26 ENTRADAS (Fase 8, P-DAS-NAV; PLAN-MAESTRO §2.2 y §3.2).
//
// Cada ENTRADA del menú agrupa pantallas hermanas como PESTAÑAS (`PestanasHub`, bajo el encabezado). La regla del árbol: cada
// ruta de arriba SIGUE SIENDO una página (nada se renombra en la URL, ningún literal `/dashboard/<ruta>` se rompe); lo que cambia
// es que el menú ofrece una entrada por TAREA y las pantallas hermanas cuelgan de ella.
//
// Los datos de abajo son el catálogo COMPLETO (todas las pestañas). Lo que ve cada quien lo recorta `menu-por-perfil.ts`:
// una pestaña solo existe para un rol y perfil si `puedeVerRuta(rol, href, perfil)` la abre, y el `href` de la entrada es la
// PRIMERA pestaña visible —así el clic en la entrada nunca rebota—. Este módulo es plano (sin 'use client' ni auth): lo importan
// Client y Server Components.
// ═══════════════════════════════════════════════════════════════════════════

export type GrupoEntrada = 'inicio' | 'operacion' | 'dinero' | 'automatizacion' | 'cuenta' | 'pie' | 'contador';

/** Una entrada del menú con TODAS sus pestañas (sin recortar por rol). `href` = la primera pestaña. */
export type Entrada = Item & {
  /** Estable (para los perfiles y las pruebas): no cambia si se renombra la entrada. */
  clave: string;
  grupo: GrupoEntrada;
  pestanas: readonly Pestana[];
  /** Palabras con que ⌘K encuentra la entrada además de su nombre. */
  alias?: readonly string[];
};

function entrada(clave: string, grupo: GrupoEntrada, nombre: string, Icono: Item['Icono'], pestanas: readonly Pestana[], alias?: readonly string[]): Entrada {
  return { clave, grupo, nombre, Icono, pestanas, href: pestanas[0].href, ...(alias ? { alias } : {}) };
}
const p = (href: string, nombre: string, incluye?: readonly SubRuta[]): Pestana => ({ href, nombre, ...(incluye ? { incluye } : {}) });

export const ENTRADAS_DASHBOARD: readonly Entrada[] = [
  // Inicio (2): los dos van arriba, sin título de grupo.
  entrada('resumen', 'inicio', 'Resumen', LayoutGrid, [p('/dashboard', 'Resumen')], ['inicio', 'tablero']),
  entrada('chat', 'inicio', 'Pregunta a tus datos', MessageCircle, [p('/dashboard/chat', 'Pregunta a tus datos')], ['chat', 'asistente', 'preguntar']),

  // Operación (3): Viajes, Equipo y Clientes. Emergencias y la guía de WhatsApp del chofer viven dentro de «Apoyo a conductores».
  entrada('viajes', 'operacion', 'Viajes', Truck, [
    p('/dashboard/despacho', 'Despacho'), p('/dashboard/viajes-en-vivo', 'En vivo'), p('/dashboard/mapa', 'Mapa'),
    p('/dashboard/viajes', 'Registro'), p('/dashboard/huerfanos', 'Sin viaje'),
  ], ['nuevo viaje', 'asignar', 'anticipo', 'comprobantes sin viaje', 'huérfanos']),
  entrada('equipo', 'operacion', 'Equipo', Users, [
    p('/dashboard/operadores', 'Operadores'), p('/dashboard/unidades', 'Unidades'), p('/dashboard/patios', 'Patios'),
    p('/dashboard/jornada', 'Jornada'),
  ], ['choferes', 'tractores', 'jornada laboral', 'lft']),
  entrada('clientes', 'operacion', 'Clientes', Handshake, [
    p('/dashboard/clientes', 'Clientes y tarifas'), p('/dashboard/convenios', 'Convenios'),
  ], ['tarifas', 'convenios de clientes']),

  // Dinero y fiscal (3): Carta Porte ya no se repite aquí: es UNA sola entrada (con Timbrado y Documentos como pestañas) bajo Agentes.
  entrada('facturacion', 'dinero', 'Facturación', FileText, [p('/dashboard/facturacion', 'Facturación')], ['cartera', 'cobranza', 'por facturar', 'estadías', 'pago en línea']),
  entrada('margen', 'dinero', 'Margen y costos', ChartNoAxesCombined, [
    p('/dashboard/rentabilidad', 'Rentabilidad'), p('/dashboard/cotizaciones', 'Cotizador'), p('/dashboard/combustible-casetas', 'Combustible y casetas'),
  ], ['rentabilidad', 'cotizar', 'diésel', 'diesel', 'casetas', 'peajes']),
  entrada('sat', 'dinero', 'SAT', Landmark, [
    p('/dashboard/descarga-sat', 'Descarga'), p('/dashboard/descarga-sat/bandeja', 'Conciliación'),
  ], ['descarga del sat', 'cfdi recibidos', 'buzón']),

  // Agentes (6) — nombrados por la tarea que le quitan al cliente
  entrada('liquidacion', 'automatizacion', 'Liquidación automática', Route, [
    p('/dashboard/agentes/liquidacion', 'Panel'), p('/dashboard/agentes/liquidacion/atencion', 'Atención'),
    p('/dashboard/agentes/liquidacion/configuracion', 'Entrega'), p('/dashboard/agentes/liquidacion/formato', 'Formato'),
  ], ['liquidar', 'desglose', 'nómina']),
  entrada('peajes', 'automatizacion', 'Conciliación de peajes', Scale, [
    p('/dashboard/agentes/peajes', 'Conciliación'), p('/dashboard/agentes/peajes/reclamacion', 'Reclamación'), p('/dashboard/agentes/peajes/configuracion', 'Configuración'),
  ], ['tag', 'telepeaje', 'casetas']),
  // Carta Porte: UNA entrada (antes dos: «Carta Porte» en Dinero y «Carta Porte automática» en Automatización). El borrador y el catálogo
  // son del agente; el timbrado y los documentos de clientes son del viaje. `Referencia` y `Salida` (configuración de la salida al TMS)
  // cuelgan de «Panel» por prefijo de ruta y por un enlace en el Panel: cinco pestañas como máximo (rediseño, Fase 4a).
  entrada('carta-porte', 'automatizacion', 'Carta Porte', ScrollText, [
    p('/dashboard/agentes/carta-porte', 'Panel'), p('/dashboard/carta-porte', 'Viajes'), p('/dashboard/carta-porte/documentos', 'Documentos'),
    p('/dashboard/timbrado', 'Timbrado'), p('/dashboard/agentes/carta-porte/catalogo', 'Catálogo'),
  ], ['cfdi', 'timbrar', 'complemento', 'borrador', 'documentos de clientes', 'carta porte automática']),
  // Servicio al cliente (Vigía): siete pestañas a cuatro. «Sin atender» cuelga de Bandeja y «Programa» de Avisos (se encienden con ellas y
  // ⌘K las ofrece); la importación se retiró del cliente (`RETIRADAS_DEL_CLIENTE`).
  entrada('servicio-cliente', 'automatizacion', 'Servicio al cliente', Headset, [
    p('/dashboard/agentes/vigia', 'Panel'),
    p('/dashboard/agentes/vigia/bandeja', 'Bandeja', [{ href: '/dashboard/agentes/vigia/sin-atender', nombre: 'Sin atender' }]),
    p('/dashboard/agentes/vigia/avisos', 'Avisos', [{ href: '/dashboard/agentes/vigia/programa', nombre: 'Programa' }]),
    p('/dashboard/agentes/vigia/historial', 'Histórico'),
  ], ['vigía', 'vigia', 'atención a clientes', 'sin atender', 'programa de despacho']),
  // Apoyo a conductores: junta Conductor y Comunicación con operadores en cinco pestañas. Panel = hitos, escalación del viaje no aceptado y
  // accesos a Jornada y Convenios; Conversaciones = órdenes por WhatsApp; «Ayuda en ruta» = mesa de control con el directorio de emergencias dentro.
  entrada('comunicacion', 'automatizacion', 'Apoyo a conductores', MessagesSquare, [
    p('/dashboard/agentes/conductores', 'Panel'), p('/dashboard/agentes/conductores/conversaciones', 'Conversaciones'), p('/dashboard/agentes/conductores/estadias', 'Estadías'),
    p('/dashboard/asistencia', 'Ayuda en ruta', [{ href: '/dashboard/emergencias', nombre: 'Directorio' }]),
    p('/dashboard/agentes/conductores/configuracion', 'Configuración'),
  ], ['conductores', 'comunicación con operadores', 'comunicacion con operadores', 'hitos', 'avisos a choferes', 'emergencias', 'grúa', 'siniestro', 'incidencias', 'whatsapp del operador']),
  entrada('comprobantes', 'automatizacion', 'Comprobantes y facturas', ReceiptText, [
    p('/dashboard/agentes/facturas', 'Facturas'), p('/dashboard/agentes/cobranza', 'Seguimiento'), p('/dashboard/agentes/proveedores', 'Proveedores'),
  ], ['facturas de proveedores', 'seguimiento de comprobantes', 'cobranza']),

  // Cuenta (5)
  entrada('puesta-en-marcha', 'cuenta', 'Puesta en marcha', ListChecks, [
    // UNA sola entrada para el asistente (antes Puesta en marcha, Arranque y Onboarding). «Pasos» es el de las flotas con los cinco agentes;
    // las demás usan el «Checklist» (Arranque). Cada flota ve UNO de los dos y, al final, el perfil de la flota.
    { ...p('/dashboard/puesta-en-marcha', 'Pasos'), soloConPerfil: true }, p('/dashboard/arranque', 'Checklist'), p('/dashboard/onboarding', 'Perfil de la flota'),
  ], ['arranque', 'onboarding', 'perfil de la flota']),
  entrada('configuracion', 'cuenta', 'Configuración', Settings, [
    p('/dashboard/configuracion', 'Configuración'), p('/dashboard/politicas', 'Topes de gasto'),
  ], ['políticas', 'politicas', 'empresa', 'rfc']),
  // Conexiones: sin Llaves de API ni Sesiones MCP a la vista (se retiran del cliente; las rutas siguen vivas para quien ya las usa por URL).
  entrada('conexiones', 'cuenta', 'Conexiones', Plug, [p('/dashboard/conexiones', 'Estado')], ['integraciones', 'gps']),
  entrada('usuarios', 'cuenta', 'Usuarios del equipo', UserCog, [p('/dashboard/usuarios', 'Usuarios del equipo')], ['invitar', 'accesos', 'roles']),
  // Legal y privacidad: sin «Normas» (Conocimiento normativo se retira del cliente).
  entrada('legal', 'cuenta', 'Legal y privacidad', Scale3d, [
    p('/dashboard/legal', 'Términos y mandato'), p('/dashboard/arco', 'ARCO'),
  ], ['arco', 'privacidad', 'términos', 'mandato']),

  // Pie (4)
  entrada('notificaciones', 'pie', 'Notificaciones', BellRing, [p('/dashboard/notificaciones', 'Avisos'), p('/dashboard/reglas', 'Mis reglas')], ['alertas', 'avisos', 'reglas']),
  entrada('mi-perfil', 'pie', 'Mi perfil', UserRound, [p('/dashboard/mi-perfil', 'Mi perfil')], ['cuenta', 'foto']),
  entrada('plan', 'pie', 'Plan y facturación', CreditCard, [p('/dashboard/suscripcion', 'Plan y facturación')], ['suscripción', 'suscripcion', 'plan']),
  entrada('ayuda', 'pie', 'Centro de ayuda', LifeBuoy, [p('/dashboard/soporte', 'Centro de ayuda')], ['soporte', 'tickets']),

  // Rol contador (1): es el Resumen de quien solo ve dinero (ver `menuPorPerfil`).
  entrada('contador', 'contador', 'Contador', Calculator, [p('/dashboard/contador', 'Contador')], ['resumen del contador']),
];

/** Lista plana — punto de extensión del ⌘K de este panel. */
export const TODAS_LAS_RUTAS: Item[] = [
  { href: '/dashboard', nombre: 'Resumen', Icono: LayoutGrid },
  // El chat vive a PRIMER NIVEL del sidebar (no en una categoría) desde el
  // 17-ago-2026 — pero el ⌘K lo sigue necesitando aquí.
  { href: '/dashboard/chat', nombre: 'Pregunta a tus datos', Icono: MessageCircle },
  ...OPERACION, ...DINERO_FISCAL, ...AUTOMATIZACIONES, ...SISTEMA, ...ABAJO, PUESTA_EN_MARCHA,
];
