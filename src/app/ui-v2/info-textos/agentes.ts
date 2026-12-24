import type { InfoTexto } from '../info-catalogo';
import { V } from './constructores';

// Textos de ⓘ: agentes de vigía, carta porte, conductores y peajes. Claves `<pagina>.<recuadro>`; tono de guía (ANEXO C), solo lo que el lector hace de verdad.
export const INFO_AGENTES = {

  // ═══ Carta Porte · catálogo del cliente ═════════════════════════════════
  'carta_porte_catalogo.numero_interno': V(
    'Número interno del cliente', 'El número con el que el sistema de la empresa conoce al cliente que paga.',
    'No calcula nada: muestra el número guardado y permite capturarlo o corregirlo. Si falta, el documento no se liga y el agente no lo inventa.',
    'Catálogo de tu flota para el cliente elegido. Lo editan los roles con permiso en esta pantalla.',
  ),
  'carta_porte_catalogo.cliente': V(
    'Datos del cliente', 'Nombre, RFC y correo del cliente elegido.',
    'No calcula nada: muestra lo guardado y permite corregirlo. El correo es con lo que el agente reconoce de quién es un documento que llega solo.',
    'Clientes de tu flota. No cambia su crédito, contacto ni teléfono.',
  ),
  'carta_porte_catalogo.distancias': V(
    'Distancias por ruta', 'Kilómetros de cada ruta del cliente, por código postal o por municipio.',
    'Lista las rutas guardadas del cliente elegido. Una ruta es de ida: el regreso es otra fila. Se dibujan hasta 200 filas a la vez.',
    'Catálogo de tu flota para ese cliente. Se carga con un CSV.',
  ),
  'carta_porte_catalogo.tramo': V(
    'Tramo mexicano', 'Dónde termina una exportación y dónde empieza una importación de este cliente.',
    'Con una regla capturada, el agente usa ese extremo antes de revisar el documento. Sin regla deja el origen y el destino como vienen.',
    'Regla y domicilios de tu flota para ese cliente.',
  ),
  'carta_porte_catalogo.productos': V(
    'Productos del cliente', 'Productos del cliente con su clave SAT, unidad, embalaje y fracción.',
    'Lista las filas guardadas del cliente elegido y las ordena por SKU. El filtro busca en SKU, descripción, clave, unidad y fracción; se dibujan hasta 200 filas a la vez.',
    'Catálogo de tu flota para ese cliente. Si es tan grande que solo se leyó una parte, la pantalla lo avisa.',
    'Edita una fila abriéndola o agrega una con «Agregar una fila».',
  ),
  'carta_porte_catalogo.partes': V(
    'Remitentes y destinatarios', 'Remitentes y destinatarios del cliente con su RFC y domicilio.',
    'Lista las filas guardadas del cliente elegido, ordenadas por rol y alias. El filtro busca en rol, alias, razón social, RFC, código postal, municipio y estado; se dibujan hasta 200 filas a la vez.',
    'Catálogo de tu flota para ese cliente. Si es tan grande que solo se leyó una parte, la pantalla lo avisa.',
    'Edita una fila abriéndola o agrega una con «Agregar una fila».',
  ),


  // ═══ Conductores · tablero (cifras y recuadros) ═════════════════════════
  'conductores.viajes_en_curso': V(
    'Viajes en curso', 'Viajes de tu flota que siguen abiertos o en cuadre.',
    'Conteo exacto en la base de los viajes con estatus abierto o en cuadre. Si no se pudo contar, muestra «—», no 0.',
    'Todos los viajes en curso de tu flota, no una muestra. Se lee al abrir la página.',
  ),
  'conductores.aceptados': V(
    'Aceptados', 'Viajes en curso que el chofer aceptó diciendo que sí.',
    'Cuenta los viajes abiertos o en cuadre con hora de aceptación, sin contar los que entraron por importación de archivo. Si no se pudo contar, muestra «—».',
    'Viajes en curso de tu flota, conteo exacto al abrir la página.',
  ),
  'conductores.importados': V(
    'En seguimiento por importación', 'Viajes en curso que entraron por archivo, sin que el chofer los aceptara.',
    'Cuenta los viajes abiertos o en cuadre con hora de aceptación cuyo origen es la importación. No se suman a «Aceptados».',
    'Viajes en curso de tu flota, conteo exacto al abrir la página.',
  ),
  'conductores.esperan': V(
    'Esperan aceptar', 'Viajes en curso avisados al chofer que aún no responde y no se han escalado.',
    'Cuenta los viajes abiertos o en cuadre con aviso, sin aceptación y sin escalamiento. Si no se pudo contar, muestra «—».',
    'Viajes en curso de tu flota, conteo exacto al abrir la página.',
    'Revisa en la tabla los viajes que siguen sin aceptar.',
  ),
  'conductores.escalados': V(
    'Sin aceptar a tiempo', 'Viajes en curso que el chofer no aceptó en el plazo y ya se avisaron al jefe.',
    'Cuenta los viajes abiertos o en cuadre con hora de aviso al jefe y sin aceptación. No cuenta los hitos escalados de viajes ya aceptados: esos salen en la tabla.',
    'Viajes en curso de tu flota, conteo exacto al abrir la página.',
  ),
  'conductores.cola': V(
    'Esperan aceptar', 'Lista de viajes avisados sin respuesta, el más urgente primero.',
    'Lista los viajes con aviso, sin aceptación y sin escalamiento, ordenados por antigüedad del aviso, con las horas transcurridas y cuántos avisos se mandaron. Al plazo que indica la pantalla el agente escala solo.',
    'Viajes de tu flota. Se listan hasta 20; el total exacto se cuenta aparte y la pantalla dice cuántos faltan por listar.',
    'Si hay viajes sin aviso, el botón Avisar está en Despacho.',
  ),
  'conductores.bitacora': V(
    'Bitácora', 'Los últimos sellos de aviso, aceptación, escalamiento y llegada de los viajes recientes.',
    'Aplana los sellos de cada viaje (avisado, aceptó, rechazó, escaló, llegó, descargando, de regreso), distingue los que entraron por importación y muestra los 15 más recientes.',
    'Los 60 viajes más recientes de tu flota, según lo que dice la pantalla; no es un historial completo.',
  ),
  'conductores.insights': V(
    'Insights del periodo', 'Resumen de qué pasó, qué significa y qué hacer con los hitos del periodo.',
    'Cuenta hitos registrados y cuántos nadie capturó, los corregidos por la oficina, los retrasos medidos del GPS y del chofer y las excepciones. Las llamadas evitadas son una estimación y solo se calculan si capturaste tu línea base.',
    'Hitos de los viajes de tu flota en los últimos días que eliges en el filtro de indicadores, con sus mismos filtros de patio, cliente y chofer. Si la lectura llega a su tope, la pantalla lo avisa.',
    'Atiende las acciones de «Qué hacer»; captura tu línea base en Configuración si quieres ver llamadas evitadas.',
  ),

  // ═══ Conductores · tablero de hitos ═════════════════════════════════════
  'conductores_tablero.viajes_en_curso': V(
    'Viajes en seguimiento', 'Los viajes abiertos y aceptados, lo más urgente arriba.',
    'Cada fila es un viaje con su hito actual, desde cuándo toca, su estado y el motivo principal si pide atención. Se ordena por la gravedad del motivo, luego por el estado y luego por lo que lleva vencido.',
    'Viajes de tu flota con los filtros de patio, cliente y chofer. Hay un tope de viajes por lectura: si se rebasa, la pantalla avisa que faltan viajes y pide filtrar.',
    'Usa los filtros para ver el resto cuando aparezca el aviso de tope.',
  ),
  'conductores_tablero.excepciones': V(
    'Qué atender', 'Lo que pide una decisión tuya en este viaje, lo más urgente primero.',
    'Reúne las excepciones de este viaje (por ejemplo escalado sin atender, sin reporte, atrasado, ubicación sin coincidencia) y las ordena por gravedad.',
    'Viajes del tablero con sus filtros. Los botones de acción solo aparecen si tu rol puede asignar.',
    'Abre cada excepción y usa su botón para capturar, atender o validar el hito.',
  ),
  'conductores_tablero.reubicaciones': V(
    'Reubicaciones por cliente', 'Veces y minutos que cada cliente reubicó a los choferes.',
    'Por cliente suma reubicaciones y minutos, del primer al último cambio registrado, y en cuántos viajes con dato ocurrieron. Un cliente sin respuestas del chofer muestra «Sin dato», no 0.',
    'Llegadas con reporte del chofer en los viajes del tablero. Solo aparece si tu flota encendió el reporte de llegada. El CSV sirve como evidencia.',
    'Descarga el CSV cuando necesites disputar un «no se presentó».',
  ),

  // ═══ Conductores · estadías ═════════════════════════════════════════════
  'conductores_estadias.paradas': V(
    'Paradas del periodo', 'Paradas de carga y descarga con llegada registrada en el periodo.',
    'Cuenta cada parada con hora de llegada, de cualquier estado (cerrada, en curso, sin salida, horas incoherentes). La nota separa cerradas y en curso.',
    'Viajes de tu flota cuyo aviso de llegada cae en el periodo, en días de México y ambos inclusive, con tus filtros de patio, cliente y chofer. La lectura tiene un tope y la pantalla avisa si lo rebasa.',
  ),
  'conductores_estadias.medio_carga': V(
    'Tiempo medio en carga', 'Minutos promedio de las paradas de carga ya cerradas.',
    'Promedia los minutos entre llegada y salida de las cargas cerradas con minutos válidos. Sin ninguna cerrada, muestra «—», no 0.',
    'Las paradas que ves en la tabla, con sus filtros. La nota dice sobre cuántas se calculó.',
  ),
  'conductores_estadias.medio_descarga': V(
    'Tiempo medio en descarga', 'Minutos promedio de las paradas de descarga ya cerradas.',
    'Promedia los minutos entre llegada y salida de las descargas cerradas con minutos válidos. Sin ninguna cerrada, muestra «—», no 0.',
    'Las paradas que ves en la tabla, con sus filtros. La nota dice sobre cuántas se calculó.',
  ),
  'conductores_estadias.en_anden': V(
    'En el andén ahora', 'Paradas con llegada registrada y sin aviso de salida.',
    'Cuenta las paradas en curso: llegaron y aún no avisan su salida. Su tiempo corre hasta este momento y no cuenta como cerrado.',
    'Las paradas del periodo y filtros elegidos, calculadas al abrir la página.',
  ),

  // ═══ Conductores · catálogo de sitios ═══════════════════════════════════
  'conductores_sitios.registrados': V(
    'Sitios registrados', 'Clientes, plantas, andenes y patios con su centro y su radio.',
    'No calcula nada: lista los sitios con tipo, código, coordenadas, radio, cliente y origen del dato (captura manual o CSV). El buscador filtra por nombre o código.',
    'Catálogo de sitios de tu flota. Si hay más de los que se listan, la pantalla pide afinar la búsqueda. Contra estos sitios se valida cada llegada; Editar y Archivar solo los ve el dueño o el jefe de tráfico.',
  ),
  'conductores_sitios.textos_sin_sitio': V(
    'Textos sin sitio', 'Textos de origen y destino frecuentes que aún no se ligan a ningún sitio.',
    'Cuenta, entre los viajes abiertos de los últimos días que muestra la pantalla, los textos de origen y destino que más se repiten y que no están ligados a un sitio. Ante la duda no se asigna nada.',
    'Viajes abiertos de tu flota. Si hay más viajes de los que se leyeron, la pantalla avisa que la cuenta es de una muestra. Asignar y subir equivalencias solo está disponible para el dueño o el jefe de tráfico.',
    'Dile al sistema qué es cada texto: un sitio de tu catálogo, una instrucción o algo que se ignora.',
  ),

  // ═══ Conductores · configuración ════════════════════════════════════════
  'conductores_config.rutas': V(
    'Rutas autorizadas de Google Maps', 'Base de rutas hechas con anticipación, por corredor y opcionalmente por sitio.',
    'Importas un CSV de rutas. El agente nunca arma ni corrige un link: solo se aceptan links de maps.app.goo.gl o google.com/maps, y una ruta vencida se trata como si no existiera. Cada fila se aprueba o rechaza sola y volver a subir el mismo archivo no cambia nada.',
    'El archivo que subes. Este recuadro solo aparece si tu rol puede asignar.',
  ),
  'conductores_config.documentos_cliente': V(
    'Documentos que pide cada cliente', 'Qué papeles pide cada cliente al cerrar el viaje y cuáles son indispensables.',
    'Registras documentos por cliente (por ejemplo carta porte firmada, pedimento, fitosanitario) y marcas los indispensables. Un cliente sin documentos propios sigue como hoy: solo se le pide el comprobante de entrega.',
    'Clientes activos de tu flota y los documentos que guardes. Este recuadro solo aparece si tu rol puede asignar.',
  ),


  // ═══ Peajes · recuadros ═════════════════════════════════════════════════
  'peajes.desglose_proveedor': V(
    'Desglose del proveedor de peaje', 'Cruce del Excel, CSV o PDF del proveedor contra los gastos de caseta de los viajes.',
    'Cruza cada línea contra los gastos de caseta por fecha (más o menos un día) y monto, usando el TAG de cada unidad para desempatar. Cada línea queda «cuadra», «no cuadra» o «sin contraparte». Lo que el dato no alcanza a afirmar no se acusa.',
    'El archivo que subes. Muestra los 8 desgloses más recientes no anulados; el que abres lo eliges de la lista.',
    'Sube el archivo, pulsa «Conciliar» y revisa las cubetas.',
  ),


  // ═══ Peajes · configuración ═════════════════════════════════════════════
  'peajes_config.buzon': V(
    'Buzón automático del proveedor', 'Buzón firmado por donde el proveedor o un script manda el archivo de cada corte.',
    'Activa o desactiva el buzón y muestra su URL, la cabecera de flota y la llave de firma. Los envíos se validan con la firma; sin el secreto del servidor el buzón rechaza todo envío.',
    'Estado del buzón de tu flota. La llave de firma, rotar y desactivar solo los ve quien administra la flota.',
    'Rota la llave si sospechas que se expuso: la anterior deja de servir al instante.',
  ),
  'peajes_config.mapeo': V(
    'Mapeo de columnas por proveedor', 'Qué columna del archivo de cada proveedor es fecha, caseta, importe y demás.',
    'Declaras por proveedor las columnas por su encabezado exacto o por su letra. Fecha, caseta e importe son obligatorios; hora, TAG, unidad y clase son opcionales. Sin mapeo, las columnas se detectan por nombre. Guardar el mismo proveedor reemplaza su mapeo.',
    'Mapeos guardados de tu flota.',
  ),
  'peajes_config.tags': V(
    'TAGs de telepeaje por unidad', 'Qué TAG pertenece a qué unidad.',
    'Con el TAG dado de alta, el cruce sabe qué unidad pasó, desempata entre dos gastos iguales y avisa si el TAG es de otra unidad que la del viaje. Dar de baja un TAG marca para revisar los cruces posteriores a esa fecha.',
    'TAGs de tu flota; se muestran los primeros 300. La carga masiva acepta un CSV con tag, unidad y proveedor.',
  ),
  'peajes_config.casetas': V(
    'Catálogo de casetas', 'Casetas por nombre, con carretera, si cobra por pasada y coordenadas opcionales.',
    'Solo el nombre es obligatorio. Con coordenadas se puede validar con el GPS que la unidad estuvo ahí. Nace vacío a propósito: Likida no inventa coordenadas. Volver a cargar el mismo nombre actualiza sus datos.',
    'Catálogo de casetas de tu flota; se muestran las primeras 300. Sin catálogo, el cruce por caseta queda «sin datos», nunca una acusación.',
  ),
  'peajes_config.geocercas': V(
    'Geocercas', 'Círculos con centro y radio para patios, orígenes, destinos y puntos de interés.',
    'Guardas nombre, tipo, latitud, longitud y radio. Mismo nombre actualiza la geocerca. Las usan estadías, el briefing y la facturación.',
    'Geocercas de tu flota. No se muestra si tu flota está en el perfil de cinco agentes.',
  ),
  'peajes_config.cursos': V(
    'Cursos (rutas autorizadas)', 'Casetas que cada unidad o convenio puede cruzar.',
    'Un pase en una caseta fuera del curso aparece en el reporte de reclamación como «Cruce fuera de curso». Sin curso declarado no se reclama nada por este motivo. Cargas CSV o Excel con código, nombre, unidad, convenio y casetas.',
    'Cursos de tu flota; se muestran los primeros 300. El corredor en polilínea se acepta, pero el formato real de tus rutas sigue pendiente. No se muestra en el perfil de cinco agentes.',
  ),

  // ═══ Peajes · reclamación ═══════════════════════════════════════════════
  'peajes_reclamacion.cruces': V(
    'Cruces para pedir revisión', 'Cruces del desglose con evidencia para pedir una revisión al proveedor.',
    'Entran solo las líneas con evidencia en contra del cobro, cada una con un solo motivo (el más fuerte) y su confianza. «Sin datos» no cuenta como evidencia. El monto reclamable es la suma de esos cruces; no significa que el cobro sea indebido.',
    'El desglose del proveedor que abriste, con el GPS y los cursos de tu flota. Con el perfil de cinco agentes, los cruces se llaman candidatos y no hay descargas.',
    'Revisa cada cruce y decide tú si pides la revisión.',
  ),
  'peajes_reclamacion.leyendas': V(
    'Qué significa y qué no afirma', 'Leyendas del reporte sobre sus límites.',
    'No calcula nada: muestra las leyendas que acompañan al reporte para que se lea sin exagerar lo que afirma.',
    'Texto del propio reporte de reclamación.',
  ),


  // ═══ Vigía · recuadros del tablero ══════════════════════════════════════
  'vigia.cola_aprobacion': V(
    'Cola de aprobación', 'Respuestas redactadas por el agente que esperan que las apruebes.',
    'Lista cada borrador con el mensaje del cliente, la intención detectada, el riesgo y las señales. Las respuestas también te llegan por WhatsApp con botones.',
    'Mensajes salientes pendientes de aprobación de tu flota, los 50 más antiguos. Decide el dueño o el encargado; los demás roles solo ven el texto.',
    'Edita el borrador si hace falta y apruébalo o descártalo.',
  ),
  'vigia.configuracion': V(
    'Configuración y SLA', 'Si el agente está encendido, su modo de aprobación, sus tiempos y la retención.',
    'No calcula nada: muestra los valores guardados. El dueño los edita en el formulario; el resto los ve en lista.',
    'Configuración del agente de tu flota. Solo el dueño de la flota cambia estos valores.',
  ),
  'vigia.bitacora': V(
    'Bitácora', 'Lo último que hizo el agente y quienes lo atienden, sin texto de clientes.',
    'Lista los eventos más recientes con su nombre en lenguaje llano, el nivel si aplica y la hora. No guarda el texto de los clientes ni sus teléfonos.',
    'Los 40 eventos más recientes de tu flota.',
  ),
  'vigia.clientes_autorizados': V(
    'Clientes autorizados', 'Números de clientes a los que el agente puede atender, con su consentimiento.',
    'Lista los contactos de tu flota con cliente, nombre, últimas 4 cifras del teléfono, estado y fecha de consentimiento. Solo estos números reciben atención del agente.',
    'Contactos de tu flota que no han sido suprimidos, hasta 200. El dueño autoriza, da de baja o suprime; los demás roles solo ven.',
  ),
  'vigia.directores': V(
    'A quién avisa el agente', 'Lista de personas a quienes avisa cuando un cliente espera de más o se molesta.',
    'Avisa al nivel 1 y, si nadie atiende, al nivel 2, por WhatsApp, correo o ambos. Sin lista, se avisa como siempre: al responsable del cliente o al jefe de la flota (nivel 1) y al dueño (nivel 2). Si alguien solo tiene correo y el respaldo está apagado, la pantalla lo señala.',
    'Lista de directores de tu flota, hasta 40. Solo el dueño la edita.',
  ),
  'vigia.servicio': V(
    'A quién avisa cuando no hay dato', 'Personas de servicio al cliente a quienes el agente avisa si no tiene el dato.',
    'Cuando un cliente pregunta algo que el sistema no tiene, el agente avisa en privado a estas personas. Sin lista, se avisa como siempre: al responsable del cliente o al jefe de la flota. Admite hasta 10 personas.',
    'Lista de servicio al cliente de tu flota. Solo el dueño la edita; quien solo mira ve el teléfono enmascarado y ningún correo.',
  ),
  'vigia.correos': V(
    'Avisos por correo', 'Últimos avisos intentados por correo porque el WhatsApp no salió.',
    'Lista cada intento con su estado (en curso, enviado, rechazado, falta configuración o falla de red), su nivel y la hora.',
    'Los 15 avisos más recientes de tu flota. Si dice «falta configuración», el correo de Likida aún no está encendido para tu flota.',
  ),


  // ═══ Vigía · conversaciones sin atender ═════════════════════════════════
  'vigia_sin_atender.lista': V(
    'Conversaciones sin atender', 'Mensajes de clientes en los chats exportados que el equipo no ha contestado.',
    'Sin modelo de IA: junta los mensajes seguidos del cliente que ningún mensaje del equipo siguió y los compara con el plazo de la flota (más corto para clientes críticos y para lo urgente). Pone prioridad alta si hay urgencia, un tema importante o una pregunta con el plazo vencido. Los tiempos se miden contra la hora de la exportación, no contra hoy.',
    'Chats exportados que subiste a los grupos de tu flota (los mensajes más recientes de cada uno). No es en tiempo real: llega tan tarde como subas el chat.',
    'Contesta primero las de prioridad alta y sube un chat nuevo para refrescar la lista.',
  ),
  'vigia_sin_atender.correo': V(
    'Resumen por correo', 'Correo con las conversaciones sin atender para la gente que corresponde al turno.',
    'Arma un correo con el grupo, la prioridad, el tiempo sin respuesta y el motivo; no lleva el texto de los mensajes. Va a servicio al cliente y a los directores del turno actual; el dueño solo si hay una alerta alta en un grupo crítico. Mandarlo dos veces seguidas en el mismo turno normalmente no lo duplica, pero no está garantizado: pulsa el botón una sola vez.',
    'Correos de servicio al cliente y de la lista de directores del agente, con su turno y los festivos de tu flota. Solo sale cuando quien administra pulsa el botón y el envío está encendido en la plataforma y para tu flota.',
  ),

  // ═══ Vigía · grupos e histórico ═════════════════════════════════════════
  'vigia_historial.grupos': V(
    'Grupos', 'Grupos de WhatsApp de tus clientes, con su marca de crítico y su histórico.',
    'No calcula nada: lista cada grupo con su cliente, si es crítico y cuántos mensajes tiene subidos. El agente no lee los grupos en vivo.',
    'Grupos que registraste en tu flota. Marcar crítico y borrar los hace solo el dueño de la flota.',
  ),
  'vigia_historial.rapidas': V(
    'Respuestas rápidas aprobadas', 'Respuestas que aprobaste para preguntas parecidas a las que ya hicieron tus clientes.',
    'Cuando un cliente escribe algo que el agente no entiende y se parece a una de estas preguntas, el borrador sale con la respuesta que aprobaste. Siempre te llega para aprobar antes de enviarse.',
    'Respuestas rápidas de tu flota. Dueño o encargado aprueban y retiran. Con el perfil de cinco agentes no se muestra.',
    'Apruébalas desde las preguntas frecuentes del reporte.',
  ),
  'vigia_historial.reporte': V(
    'Reporte del histórico', 'Análisis de los chats que subiste: preguntas frecuentes, temas y tiempos.',
    'Analiza los mensajes importados sin modelo de IA: los temas salen de reglas de palabras clave y lo que no encaja queda en «Otros». Se puede descargar en Excel o PDF.',
    'Chats que subiste, del grupo elegido o de todos. Usa hasta los 50,000 mensajes más recientes y avisa si hay más.',
  ),
  'vigia_historial.pendientes': V(
    'Pendientes en el chat subido', 'Mensajes de clientes que el equipo no contestó en el chat exportado.',
    'Detecta los mensajes del cliente sin respuesta del equipo dentro de una hora, con nivel alta o normal. Oculta los «gracias», los avisos de monitoreo y lo que ya contestaron. La antigüedad se mide contra el último mensaje del archivo, no contra hoy.',
    'Es una foto del momento de la exportación, no un tablero en vivo.',
  ),
  'vigia_historial.tiempos': V(
    'Tiempo de respuesta del equipo', 'Mediana y percentil 90 de lo que tarda tu equipo en contestar.',
    'Mide, por cada mensaje del cliente que pide algo, los minutos hasta la siguiente respuesta del equipo. Muestra la mediana, el percentil 90 y cuántas esperas pasaron del umbral, e incluye los mensajes que nadie contestó.',
    'Chats subidos del grupo elegido o de todos. Los saludos y agradecimientos no cuentan como esperas.',
  ),
  'vigia_historial.faqs': V(
    'Preguntas frecuentes', 'Preguntas parecidas de tus clientes que se repiten, con la respuesta que suele dar tu equipo.',
    'Agrupa preguntas con palabras en común y muestra las que se repiten al menos 2 veces, con cuántas veces y en cuántos días. Deja fuera quejas y peticiones de hablar con una persona. La respuesta típica es la que más veces dio el equipo dentro de la hora siguiente.',
    'Chats subidos del grupo elegido o de todos.',
    'Si tu rol aprueba, conviértela en respuesta rápida desde aquí.',
  ),
  'vigia_historial.temas': V(
    'Temas y tendencia', 'Cuántos mensajes de clientes hay por tema y si suben o bajan.',
    'Cuenta los mensajes de cliente por tema y compara las últimas 4 semanas contra las 4 anteriores. Con menos de 8 semanas de chat dice «Histórico corto», no un cambio.',
    'Chats subidos del grupo elegido o de todos. Los temas salen de palabras clave.',
  ),

  // ═══ Vigía · estatus de importación ═════════════════════════════════════
  'vigia_importacion.subir': V(
    'Subir el programa del día', 'Carga del CSV del programa para calcular el estatus de cada caja.',
    'Eliges la terminal y subes el archivo; el estatus se deriva de sus columnas TRANSITO y CCP. Solo se lee el archivo: no se guarda ni se escribe en ningún otro sistema.',
    'El archivo que subes, de hasta 12 MB. El Excel con colores (.xlsx) todavía no se lee: guárdalo como CSV.',
  ),
  'vigia_importacion.estatus_dia': V(
    'Estatus por día', 'Cajas de importación por día, con su estatus derivado del programa.',
    'Cuenta cajas distintas por día en la sección de importación y las reparte entre en patio, pendiente de cruce, en ruta, documentos listos, pendiente de requisito y sin estatus. Las filas sin fecha de sección no se cuentan.',
    'El archivo que acabas de subir. Es derivado del programa y no está verificado contra Track & Trace.',
    'Descarga el CSV para pegarlo en tu programa.',
  ),
  'vigia_importacion.incoherencias': V(
    'Filas que no cuadran', 'Filas del programa donde TRANSITO y CCP se contradicen.',
    'Señala dos casos: documentos en «LISTO» con la columna TRANSITO vacía, y caja «EN RUTA» con documentos aún pendientes de requisito.',
    'El archivo que acabas de subir; se listan las primeras y el resto está en el CSV.',
    'Corrige esas filas en tu programa.',
  ),
  'vigia_importacion.track_trace': V(
    'Comparación con Track & Trace', 'Cajas donde el programa y Track & Trace no coinciden.',
    'Si Track & Trace estuviera conectado, compara el estatus del programa con el suyo. Hoy dice que no está conectado y no hay con qué comparar.',
    'Track & Trace no está conectado en esta pantalla, así que no se muestra ninguna comparación.',
  ),

  // ═══ Vigía · programa de despacho ═══════════════════════════════════════
  'vigia_programa.subir': V(
    'Subir el programa del día', 'Carga del CSV del programa de despacho para que el agente avise a tus clientes.',
    'Eliges la terminal y subes el archivo completo del día. Si ya estaba cargado no se duplica nada; si cambió, se guarda qué cambió.',
    'El archivo que subes, hasta el tope que dice la pantalla, sin contar las columnas vacías. Solo el dueño o el encargado de la flota sube; el resto ve la pantalla sin cargar. Con el agente apagado se guarda, pero no se avisa a clientes.',
  ),
  'vigia_programa.entendi': V(
    'Qué entendí', 'Resumen de lo que se leyó y se guardó del archivo.',
    'Dice cuántas filas leyó, de cuántos días y cuántas no se pudieron leer, y qué guardó: filas nuevas, con cambios y sin cambios. Las filas que ya no vienen se dejan ocultas, no se borran.',
    'El archivo que acabas de subir.',
  ),
  'vigia_programa.descarte': V(
    'Lo que descarté', 'Filas del archivo que no se pudieron leer, con su motivo.',
    'Lista las primeras filas descartadas con su línea del archivo y el motivo, por ejemplo que no traía caja, unidad ni cliente, y cuántas más hay.',
    'El archivo que acabas de subir.',
  ),
  'vigia_programa.por_dia': V(
    'Por día', 'Filas del programa por día, con cuántas no traen caja y cuántas llevan aviso.',
    'Agrupa las filas leídas por su fecha de sección y cuenta, por día, filas, filas sin caja y filas con aviso.',
    'El archivo que acabas de subir.',
  ),
  'vigia_programa.revisar': V(
    'Filas que conviene revisar', 'Filas del programa con avisos que una persona debe mirar.',
    'Lista las primeras filas que traen avisos, con su línea del archivo, su fecha y el texto de cada aviso, y cuántas más hay.',
    'El archivo que acabas de subir.',
    'Corrige esas filas en tu programa y vuelve a subirlo.',
  ),
} as const satisfies Record<string, InfoTexto>;
