import type { InfoTexto } from '../info-catalogo';
import { V } from './constructores';

// Textos de ⓘ: administración y cuenta. Claves `<pagina>.<recuadro>`; tono de guía (ANEXO C), solo lo que el lector hace de verdad.
export const INFO_ADMIN = {
  // ── arco ──
  'arco.por_responder': V(
    'Por responder', 'Solicitudes ARCO de tus operadores que todavía no se contestan.',
    'Cuenta las solicitudes de tu flota con estado «recibida» o «en proceso». Si la lectura falla muestra «—», no 0.',
    'Tabla de solicitudes ARCO de tu flota, completa (sin corte por fecha), leída al abrir la página.',
    'Abre la lista de abajo y responde cada una.',
  ),
  'arco.vencen_pronto': V(
    'Vencen pronto', 'Solicitudes por responder cuyo plazo vence hoy o en los próximos 5 días.',
    'De las solicitudes por responder, cuenta las que tienen fecha de vencimiento entre hoy y 5 días después, ambos incluidos. Las ya vencidas no entran aquí.',
    'Fecha de vencimiento guardada en cada solicitud; «hoy» es la fecha de México al abrir la página. Si la lectura falla muestra «—».',
    'Responde primero las de fecha más cercana.',
  ),
  'arco.vencidas': V(
    'Vencidas sin responder', 'Solicitudes por responder cuya fecha de vencimiento ya pasó.',
    'De las solicitudes por responder, cuenta las que vencían antes de hoy. Una que vence hoy todavía no cuenta como vencida.',
    'Fecha de vencimiento guardada en cada solicitud, comparada con la fecha de hoy en México. Si la lectura falla muestra «—», no 0.',
    'Responde estas primero desde la lista.',
  ),
  // ── carta_porte_docs ──
  'carta_porte_docs.tiempo_ahorrado': V(
    'Tiempo ahorrado por embarque', 'Estimación de minutos ahorrados frente a capturar el embarque a mano.',
    'Promedio de max(0, 12 min de captura manual menos los minutos de revisión medidos) por aprobado medido. Los 12 min son un supuesto de diseño, no una medición.',
    'Tiempo de revisión medido desde que se abre el documento hasta que se aprueba, solo en aprobados que lo traen. Sin medidos muestra «—».',
  ),
  'carta_porte_docs.correo': V(
    'Correo de tu flota', 'Buzón propio al que tus clientes pueden mandar documentos.',
    'No se calcula: muestra la dirección del buzón y su estado, y permite guardar la lista de remitentes de tus clientes.',
    'Configuración del buzón de tu flota. Sin buzón activado, la dirección no existe.',
    'Activa el buzón y escribe los remitentes de tus clientes.',
  ),
  'carta_porte_docs.whatsapp': V(
    'WhatsApp', 'Explica cómo reenviar por WhatsApp el documento de un cliente.',
    'No se calcula: es texto de ayuda sobre qué formatos entran solos y qué pie debe llevar una foto.',
    'Texto fijo de la pantalla; el canal funciona en las flotas que activaron el buzón.',
  ),
  'carta_porte_docs.formatos': V(
    'Formatos que Likida ya conoce', 'Perfiles de formato aprendidos de los documentos que has aprobado.',
    'No se calcula: lista cada perfil con su formato, versión activa y número de campos reconocidos, y permite volver a una versión anterior.',
    'Perfiles guardados de tu flota. Sin ninguno, aún no se ha aprobado un documento que cree el primero.',
    'Abre un perfil y usa «Volver a esta» si una versión nueva lee peor.',
  ),
  'carta_porte_docs.exportar': V(
    'Exportar lo aprobado', 'Descargas de los documentos aprobados y formatos de salida a medida.',
    'No se calcula: genera el archivo al descargarlo, solo con documentos aprobados, en el formato estándar o en uno que declares.',
    'Documentos aprobados de tu flota y los formatos destino que hayas guardado.',
    'Descarga el estándar o declara un formato destino.',
  ),
  // ── configuracion ──
  'configuracion.empresa': V(
    'La empresa', 'RFC de tu flota contra el que se valida cada CFDI de gasto.',
    'No se calcula: muestra el RFC guardado. Si no coincide con el receptor del comprobante, el motor marca el CFDI como no verificable.',
    'Configuración de tu flota. El RFC principal no se edita aquí.',
  ),
  'configuracion.ajustes': V(
    'Ajustes de tu operación', 'Parámetros que el motor usa para cuadrar tus viajes.',
    'No se calcula: es un formulario con rendimiento, factor de carga, precio del diésel, umbral de desviación y catálogo de cuentas. El servidor valida los valores al guardar.',
    'Configuración de tu flota. El ejemplo de kilómetros sale del viaje más reciente que tenga kilómetros recorridos.',
    'Ajusta los valores y guarda.',
  ),
  'configuracion.unidades': V(
    'Unidades calibradas', 'Placas con rendimiento y tanque propios, que ganan al valor por defecto.',
    'No se calcula: lista cada placa con su rendimiento base y su capacidad de tanque tal como están guardados.',
    'Configuración de tu flota. Sin placas calibradas, todas usan el rendimiento por defecto de arriba.',
  ),
  // ── conocimiento ──
  'conocimiento.ficha': V(
    'Ficha normativa', 'Una norma de la que depende una cifra de tu liquidación, con su estado de verificación.',
    'No se calcula: cada ficha muestra su instrumento, artículo o regla, su estado de verificación y dónde se aplica en el cálculo. Con una ficha sin verificar o contradicha, Likida no afirma nada.',
    'Corpus de normas incluido en la aplicación; es el mismo para todas las flotas. «Revisada el» es la fecha de verificación de la ficha.',
    'Abre «Leer la fuente» y confirma con tu contador antes de decidir con una ficha corroborada.',
  ),
  // ── conversaciones ──
  'conversaciones.mensajes': V(
    'Mensajes en los hilos listados', 'Mensajes guardados en los hilos que se listan abajo.',
    'Suma los mensajes de los hilos listados, que son como máximo los 30 más recientes. Si hay más hilos, la cifra no los incluye.',
    'Ventana reciente de cada conversación: se guardan los últimos turnos, no el historial completo.',
  ),
  // ── descarga_sat ──
  'descarga_sat.intro': V(
    'Descarga del buzón del SAT', 'Explica qué baja esta pantalla del buzón del SAT y qué se necesita para usarla.',
    'No se calcula: es texto de contexto. Dice que la e.firma no se guarda en Likida y muestra si hay un proveedor conectado o el motivo por el que no.',
    'Estado de la configuración del proveedor de descarga al abrir la página.',
  ),
  'descarga_sat.bajados': V(
    'CFDI bajados del buzón', 'Total de CFDI únicos que se han descargado del buzón del SAT de tu flota.',
    'Cuenta todas las filas de comprobantes descargados de tu flota. Un mismo folio fiscal no entra dos veces. Es el total del que se reparten las otras cuatro cifras.',
    'Comprobantes descargados de tu flota, contados en la base, sin ventana de fechas. Si la lectura falla muestra «no se pudo leer», no 0.',
  ),
  'descarga_sat.casados': V(
    'Casaron solos con un gasto', 'CFDI descargados que quedaron ligados a un gasto sin intervención.',
    'Cuenta los comprobantes descargados con estatus «casado».',
    'Comprobantes descargados de tu flota, contados en la base, sin ventana de fechas.',
    'Abre «los que ya cuadraron» para ver la lista.',
  ),
  'descarga_sat.ambiguos': V(
    'Esperan que tú decidas', 'CFDI descargados con varios gastos posibles, sin uno elegido.',
    'Cuenta los comprobantes descargados con estatus «ambiguo». Likida no adivina cuál gasto corresponde.',
    'Comprobantes descargados de tu flota, contados en la base, sin ventana de fechas.',
    'Abre «los que esperan tu decisión» y elige el gasto.',
  ),
  'descarga_sat.disponibles': V(
    'Sin gasto que les corresponda', 'CFDI descargados que ningún gasto de tu flota reclama.',
    'Cuenta los comprobantes descargados con estatus «disponible».',
    'Comprobantes descargados de tu flota, contados en la base, sin ventana de fechas.',
    'Abre «los que ningún gasto reclama» y revisa si falta capturar un gasto.',
  ),
  // ── importador ──
  'importador.carga': V(
    'Carga desde Excel o CSV', 'Carga masiva en tres pasos: plantilla, revisión del archivo y confirmación.',
    'No se calcula: al revisar el archivo no se escribe nada y se cuentan las filas que entrarían, las que ya estaban y las que traen problema. Escribe solo si confirmas; el servidor vuelve a validar todo.',
    'El archivo que subes (CSV o Excel, con máximo de MB y de filas que dice la pantalla) y los datos ya existentes de tu flota.',
    'Descarga la plantilla, sube tu archivo, revisa los problemas y confirma.',
  ),
  'importador.nuevas': V(
    'Filas que entrarían', 'Filas del archivo que se darían de alta o se ligarían al confirmar.',
    'Antes de confirmar es una previsión: cuenta las filas leídas que cumplen las reglas. Tras confirmar, el rótulo cambia y es el número de filas que se escribieron.',
    'El archivo revisado, comparado con los datos de tu flota.',
    'Confirma solo si el número y la muestra coinciden con lo que esperabas.',
  ),
  'importador.ya_estaban': V(
    'Ya estaban', 'Filas del archivo que ya existen en tu flota y no se tocan.',
    'Cuenta las filas leídas que ya están en tu flota. No se modifican ni se duplican.',
    'El archivo revisado, comparado con los datos de tu flota.',
  ),
  'importador.con_problema': V(
    'Con problema', 'Filas del archivo que no entran, cada una con su motivo.',
    'Cuenta las filas que no pasan la validación (archivo, patio, otra flota o baja). La lista muestra hasta 300 problemas; esta cifra es el total.',
    'El archivo revisado, comparado con los datos de tu flota.',
    'Descarga el CSV de errores, corrige el archivo y revísalo de nuevo.',
  ),
  // ── soporte ──
  'soporte.abiertos': V(
    'Abiertos', 'Tickets de soporte de tu flota que no están resueltos ni cerrados.',
    'Cuenta los tickets con estado distinto de «resuelto» y «cerrado».',
    'Todos los tickets de soporte de tu flota, sin ventana de fechas, leídos al abrir la página.',
    'Abre el asunto de un ticket para ver la conversación con Likida.',
  ),
  // ── suscripcion ──
  'suscripcion.plan': V(
    'Tu plan', 'Plan contratado, mensualidad, fecha de inicio y próximo corte.',
    'No se calcula: son los datos guardados de tu suscripción. Sin precio configurado o sin fecha de corte, lo dice en lugar de mostrar 0.',
    'Suscripción de tu flota leída al abrir la página. Si la lectura falla, la página lo dice y no afirma que no tengas una.',
  ),
} as const satisfies Record<string, InfoTexto>;
