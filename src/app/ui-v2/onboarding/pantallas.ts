import type { Ilu, Pantalla, Permiso } from './tipos';

// Evita el literal «/dashboard/carta-porte/borrador» (la pantalla real es dinámica) en el barrido de enlaces vivos.

// ═══════════════════════════════════════════════════════════════════════════
// CONTENIDO DEL RECORRIDO POR PANTALLA. NO es una lista de pasos por rol: qué pantallas recorre cada rol lo decide `tour.ts`
// desde el menú real. Aquí solo vive lo que no depende del rol: qué es la pantalla, a qué elemento apuntar y, si hay una
// acción propia, qué permiso la habilita. Voz: tuteo, frases cortas, sin emojis, sin cifras escritas a mano (guía de estilo, ANEXO C).
//
// Anclas: `pantalla.titulo` (el encabezado de toda pantalla) y `pantalla.primer-bloque` (lo primero que sigue al encabezado) son
// universales (ver `anclas.ts`); `nav-<ruta>` es el ítem del menú. Las demás son `data-onboarding` de cada pantalla.
// Tope: título ≤ 48 y texto ≤ 180 caracteres (`validarRecorrido`).
// ═══════════════════════════════════════════════════════════════════════════

export const ANCLA_TITULO = 'pantalla.titulo';
export const ANCLA_BLOQUE = 'pantalla.primer-bloque';

const c = (titulo: string, texto: string, ancla = ANCLA_BLOQUE) => ({ ancla, titulo, texto });
const a = (permiso: Permiso, verbo: string, objetivo: string, titulo: string, texto: string, ancla = ANCLA_BLOQUE) =>
  ({ ancla, titulo, texto, permiso, verbo, objetivo });
const p = (ilu: Ilu, que: string, clave: ReturnType<typeof c>, extra: Partial<Pantalla> = {}): Pantalla => ({ ilu, que, clave, ...extra });

export const PANTALLAS: Readonly<Record<string, Pantalla>> = {
  '/dashboard': p('barras',
    'Tu flota de un vistazo. Cada dato dice de qué periodo es; si algo no se pudo medir, lo dice en vez de poner un cero.',
    c('Empieza por lo que pide tu atención', 'Lo pendiente y lo que falló van primero. Abre el bloque que te toque y resuélvelo en su pantalla.'),
    { variantes: {
      cinco_agentes: { que: 'Tus cinco agentes de un vistazo: qué hizo cada uno y qué espera a una persona.', claveTitulo: 'Una ficha por agente', claveTexto: 'Cada ficha lleva a la pantalla de su agente. Ahí decides lo que el agente no puede decidir solo.' },
      encargado: { que: 'Lo que hay que despachar y perseguir hoy. Tu rol ve la operación, sin dinero.', claveTitulo: 'Sin asignar y carga por operador', claveTexto: 'Abajo ves los viajes sin asignar, la carga por operador y los viajes recientes. El botón Despacho crea un viaje.' },
    } }),
  '/dashboard/agentes': p('nodos',
    'Tus agentes: cuáles están activos, qué han hecho y qué espera tu decisión.',
    c('Cada agente, con su trabajo real', 'Abre uno para ver su bandeja y su configuración. Los que dicen «Próximamente» todavía no trabajan en tu cuenta.')),
  '/dashboard/chat': p('chat',
    'Pregunta en español sobre tus viajes y liquidaciones. Responde con los datos de tu flota.',
    c('Escribe como le preguntarías a un compañero', 'Si el dato no existe, la respuesta lo dice. Úsalo para cruzar una cifra antes de firmarla.')),

  // ── Operación ──
  '/dashboard/puesta-en-marcha': p('lista',
    'Deja lista tu operación para que tus agentes trabajen con tus datos reales. Aquí ves qué falta y de quién es.',
    c('Tu avance, sin adornos', 'Solo cuenta lo que está listo de verdad. Si algo no se pudo comprobar, te lo dice en vez de marcarlo.', 'asistente.lista'),
    { accion: a('administrar', 'Abre', 'un paso', 'Abre el paso que sigue', 'Cada paso explica qué se necesita, quién lo tiene y cómo pedirlo.', 'asistente.lista') }),
  '/dashboard/despacho': p('tarjetas',
    'Aquí se actúa: creas el viaje con su operador, avisas e insistes al chofer y das de alta operadores.',
    c('Un viaje nuevo empieza aquí', 'El operador es obligatorio. Al crear el viaje, el aviso sale por WhatsApp al operador; si el aviso falla, el viaje queda y puedes reavisar.'),
    { accion: a('asignar', 'Crea', 'un viaje', 'Crea el viaje con su operador', 'Captura el viaje y elige operador: sin él no se crea. Al crearlo, el aviso sale por WhatsApp.') }),
  '/dashboard/viajes': p('linea',
    'El registro de viajes de tu flota, navegable y filtrable. Crear, asignar y avisar se hace en Despacho.',
    c('El registro, no la operación', 'Filtra y abre un viaje para ver su cuadre. Si necesitas cambiarlo, hazlo en Despacho.')),
  '/dashboard/operadores': p('equipo',
    'Tu padrón de operadores con teléfono y vigencia de licencia. Sin teléfono capturado, los agentes no pueden escribirles.',
    c('El teléfono es lo primero', 'Un operador sin teléfono no recibe avisos. Revisa también la licencia por vencer.'),
    { accion: a('catalogo', 'Da de alta', 'un operador', 'Da de alta a un operador', 'Con nombre y teléfono basta para empezar. Después completas la licencia.') }),
  '/dashboard/unidades': p('tarjetas',
    'Tus unidades con las vigencias que pide la ley. Lo vencido o por vencer aparece primero.',
    c('Lo vencido va arriba', 'Una unidad con documento vencido no debería salir. Revisa estas filas antes de despachar.'),
    { accion: a('catalogo', 'Da de alta', 'una unidad', 'Da de alta una unidad', 'Captura placas y vigencias. Las alertas de vencimiento salen de esas fechas.') }),
  '/dashboard/patios': p('mapa',
    'Un patio es el lugar de donde salen tus unidades. Con ellos, cada jefe de tráfico ve y corrige lo suyo.',
    c('Un patio por jefe de tráfico', 'Asigna operadores y unidades a su patio. Quien tiene patio solo corrige lo de su patio.')),
  '/dashboard/viajes-en-vivo': p('linea',
    'Los viajes en curso con su último hito y la posición del tractor, con qué tan vieja es.',
    c('Fíjate en la edad de la posición', 'Una posición vieja se dice como vieja. Las excepciones aparecen para que una persona las atienda.')),
  '/dashboard/carta-porte': p('lista',
    'Por cada viaje en curso: si necesita el complemento Carta Porte y qué dato falta, separado por responsable.',
    c('Qué falta y de quién es', 'Cada viaje separa lo que declara tu flota de lo que debe darte el cliente. Pídele al cliente lo suyo antes del viaje.'),
    { accion: a('asignar', 'Declara', 'lo que falta', 'Declara lo que falta del viaje', 'Aquí se captura la declaración del viaje, como la ruta. Que la haga quien conoce la ruta; Likida no la adivina.') }),
  '/dashboard/carta-porte/documentos': p('tarjetas',
    'Los documentos que mandan tus clientes: el agente los lee y una persona los revisa y aprueba lado a lado.',
    c('Revisa lado a lado', 'A la izquierda el documento; a la derecha lo que el agente leyó. Nada se usa sin que lo apruebes.')),
  '/dashboard/asistencia': p('campana',
    'Las incidencias vivas con su línea de tiempo y los botones de intervención. Una persona siempre puede tomar el control.',
    c('Toma el control cuando haga falta', 'El agente ayuda al chofer en ruta; tú ves cada paso y puedes intervenir.')),
  '/dashboard/whatsapp': p('chat',
    'A qué número escribe cada operador y qué pasa después: avisos de viaje, fotos de tickets y liquidación.',
    c('Dáselo a tus operadores una vez', 'Comparte el enlace o el código QR. A partir de ahí todo ocurre en su WhatsApp.')),

  // ── Dinero y fiscal ──
  '/dashboard/huerfanos': p('importar',
    'Las fotos y comprobantes que llegaron sin viaje se guardan aquí hasta que alguien los acomode. Nada se rechaza.',
    c('Acomódalos a su viaje', 'Mientras no tengan viaje se guardan aquí y nada se rechaza. Acomoda cada comprobante al viaje que le corresponde.')),
  '/dashboard/timbrado': p('escudo',
    'Aquí se emite el CFDI con complemento Carta Porte. Es un acto fiscal: cancelarlo tiene ventana y motivo.',
    c('Revisa antes de timbrar', 'Confirma los datos fiscales y el flete. Solo el dueño y el contador pueden timbrar.'),
    { accion: a('timbrar', 'Timbra', 'el CFDI', 'Timbra solo con todo revisado', 'El timbre fija el ingreso del viaje. Si dudas de un dato, no lo emitas.') }),
  '/dashboard/reglas': p('campana',
    'Escribe de qué quieres que te avise y se traduce a una vigilancia concreta. Se revisa cada hora y cada caso avisa una vez.',
    c('Escríbela en español', 'Una regla por frase. Likida muestra cómo la entendió antes de activarla.')),
  '/dashboard/descarga-sat': p('importar',
    'Los CFDI que tus proveedores ya timbraron a tu RFC, bajados del buzón del SAT y cruzados contra el ticket.',
    c('Declara tu RFC una vez', 'La descarga consume el tope diario del SAT para ese contribuyente. Por eso se declara y se vigila.')),
  '/dashboard/descarga-sat/bandeja': p('lista',
    'Lo que bajó del SAT y no cuadró solo: aquí el contralor decide cada caso.',
    c('Decide caso por caso', 'Cada renglón dice por qué no cuadró. Lo que resuelvas deja gastos facturados.')),

  // ── Agentes ──
  '/dashboard/agentes/liquidacion': p('corte',
    'El agente arma la liquidación de cada viaje: lo que espera tu firma, lo que hizo solo y el criterio con el que juzga.',
    c('Indicadores y cola de revisión', 'Arriba, los indicadores del agente y la cola de lo que espera revisión. Más abajo, lo que hizo solo y las reglas con que juzga.'),
    { variantes: {
      nomina: { que: 'Aquí ves solo conteos: desgloses recibidos, enviados, retenidos, rebotados y sin póliza. Ningún peso ni nombre con monto.', claveTitulo: 'Solo conteos', claveTexto: 'Tu rol no ve importes ni netos por persona. Los números cuentan documentos, no dinero.' },
    },
    accion: a('firmar', 'Abre', 'una liquidación', 'Abre una de la cola y revísala', 'Dentro ves anticipo, comprobado y diferencia. Firmar autoriza un pago al chofer y cierra el expediente fiscal del viaje.') }),
  '/dashboard/agentes/facturas': p('importar',
    'Tickets sin CFDI: lo que te toca a ti, lo que la máquina resuelve sola y lo que está incompleto o vencido.',
    c('Tres montones', 'Atiende primero lo incompleto o vencido; lo que resuelve la máquina solo se audita después.')),
  '/dashboard/agentes/cobranza': p('campana',
    'A quién insistirá el agente por comprobantes y a quién no puede, con el porqué. Cobra comprobantes, no dinero.',
    c('El porqué de cada caso', 'Si el agente no puede insistir a alguien, lo dice y explica la razón.')),
  '/dashboard/agentes/conductores': p('chat',
    'La cola de aceptación por WhatsApp, lo que el agente selló y lo que entiende de lo que escriben tus operadores.',
    c('La cola de aceptación', 'Cada viaje espera que el operador lo acepte. Si no contesta, el agente insiste y escala.')),
  '/dashboard/agentes/vigia': p('chat',
    'Atiende a los clientes de tu flota: clasifica, responde con datos reales y escala a una persona lo que lo requiere.',
    c('Aprueba con un toque', 'Lo molesto o sin respuesta sube a una persona. Responde tú lo que el agente no debe contestar.')),
  '/dashboard/agentes/peajes': p('corte',
    'El estado de cuenta del TAG o monedero contra los gastos que comprobaron los viajes, y el estado del estímulo de peaje.',
    c('Sube el estado de cuenta', 'El agente lo cruza contra los viajes. Lo que no cuadra queda a tu vista, con su cruce.'),
    { accion: a('dinero', 'Sube', 'el estado de cuenta', 'Sube el archivo del mes', 'Con el archivo cargado, el agente hace el cruce. Mientras no lo subas, no hay nada que conciliar.') }),
  '/dashboard/agentes/proveedores': p('importar',
    'La bandeja donde el XML del taller espera tu decisión, y la salida que evita capturarlo a mano en el ERP.',
    c('Decide sobre cada XML', 'Revisa el XML del taller y apruébalo o recházalo. La salida evita la captura manual.')),
  '/dashboard/agentes/carta-porte': p('lista',
    'Al despachar corre el árbol legal y pregunta por WhatsApp lo que falta declarar. Prepara y valida; nunca timbra.',
    c('Lo que falta, preguntado al chofer', 'El agente arma el borrador y pide lo que falta. Una persona lo revisa antes de que salga.')),

  // ── Sistema ──
  '/dashboard/conocimiento': p('escudo',
    'Las fichas normativas de las que depende una cifra de tu liquidación, con su estado de verificación en la fuente.',
    c('De dónde sale cada cifra fiscal', 'Cada ficha dice si ya se verificó contra la fuente original. Una sin verificar se marca como tal.')),
  '/dashboard/conexiones': p('nodos',
    'Lo que tu flota tiene conectado y lo que le falta; cada estado sale de una medición, no de un semáforo de adorno.',
    c('Lo conectado, medido', 'Cada renglón sale de una comprobación. Aquí ves qué falta, no un semáforo de adorno.', 'conexiones.estado'),
    { accion: a('administrar', 'Aprieta', 'Probar', 'Aquí se guarda el acceso', 'Cuando tu área de sistemas te dé el acceso, se captura una vez y queda cifrado. Luego aprietas «Probar».', 'conexiones.credenciales') }),
  '/dashboard/llaves-api': p('escudo',
    'Con una llave, un sistema tuyo consume la API de Likida sin navegador ni sesión. Aquí las emites y las revocas.',
    c('La llave se ve una sola vez', 'Cópiala al emitirla. Si se pierde, se revoca y se emite otra. Nunca la mandes por correo.'),
    { accion: a('administrar', 'Emite', 'una llave', 'Emite una llave por sistema', 'Una llave por sistema permite revocar una sin afectar a las demás.') }),
  '/dashboard/sesiones-mcp': p('nodos',
    'Quién de tu equipo tiene Claude o ChatGPT conectado a Likida, con qué rol y desde cuándo. Solo lectura.',
    c('Revisa quién lee tus datos', 'Es la misma pregunta que las llaves de API, con otra credencial. Aquí solo miras.')),
  '/dashboard/usuarios': p('equipo',
    'Quién entra a este panel y qué puede ver.',
    c('Un rol por persona', 'Cada rol ve solo lo suyo. Da el rol mínimo que necesite la persona.'),
    { accion: a('administrar', 'Invita', 'a una persona', 'Invita a tu equipo', 'Capturas su correo y su rol. Entra con un enlace mágico a ese correo; no hay contraseña. El rol define lo que ve.') }),
  '/dashboard/onboarding': p('lista',
    'El perfil de la flota: lo que Likida necesita saber de tu operación para cuadrar tus viajes.',
    c('Responde con lo que sabes', 'Lo que no sepas, déjalo vacío. Likida no rellena por ti.')),
  '/dashboard/politicas': p('escudo',
    'Los topes contra los que el motor cuadra cada viaje de tu flota.',
    c('Topes, reglas por ruta y topes fiscales', 'Tres bloques: topes por concepto, reglas por ruta y los topes fiscales que aplica el motor. Revisa cada uno antes de guardar.')),
  '/dashboard/arco': p('escudo',
    'Solicitudes de tus operadores sobre sus datos y cómo responderlas a tiempo. La ley da veinte días hábiles.',
    c('Cada solicitud tiene plazo', 'Atiende primero la más próxima a vencer. Responder tarde es incumplir.')),
  '/dashboard/legal': p('escudo',
    'Aceptación de Términos y Aviso de privacidad y mandato de autofacturación, con su evidencia.',
    c('Aceptar deja evidencia', 'Quedan fecha, persona y versión del documento. Lee antes de aceptar.')),
  '/dashboard/conversaciones': p('chat',
    'Lo que tu bot habló con tus operadores, tal cual quedó guardado. Sirve para verificar qué se le dijo a un chofer.',
    c('El registro, sin editar', 'Es el hilo original. Úsalo cuando un chofer diga que nadie le avisó.')),

  // ── Cuenta ──
  '/dashboard/notificaciones': p('campana',
    'Lo que hoy necesita a una persona. Cada renglón lleva a la pantalla donde se resuelve.',
    c('Un aviso, una pantalla', 'Abre el renglón y llegas a donde se resuelve. Solo ves avisos de pantallas que tu rol puede abrir.')),
  '/dashboard/mi-perfil': p('equipo',
    'Tu foto, nombre y correo, y la seguridad de tu cuenta: segundo factor, sesiones activas y clientes MCP conectados.',
    c('Activa el segundo factor', 'Protege tu cuenta aunque alguien conozca tu correo. Cierra aquí las sesiones que no reconozcas.')),
  '/dashboard/soporte': p('chat',
    'Tickets con prioridad, reloj de atención y la conversación con Likida.',
    c('Escribe con el contexto completo', 'Di qué pantalla, qué esperabas y qué pasó. Un ticket claro se atiende más rápido.')),
  '/dashboard/configuracion': p('panel',
    'Lo que el motor usa para cuadrar tus viajes.',
    c('La empresa, los ajustes y las unidades', 'Aquí viven los datos de la empresa, los ajustes de tu operación y las unidades calibradas. Lo que cambies lo usa el motor al cuadrar.')),
};
