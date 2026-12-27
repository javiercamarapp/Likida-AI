import type { InfoTexto } from '../info-catalogo';
import { V } from './constructores';

// Textos de ⓘ: operación diaria. Claves `<pagina>.<recuadro>`; tono de guía (ANEXO C), solo lo que el lector hace de verdad.
export const INFO_OPERACION = {
  // ── viajes ──
  'resumen.liquidado_semana': V(
    'Liquidado', 'Lo que sumaron las liquidaciones enviadas a los operadores en el periodo que se muestra.',
    'Suma el total en pesos de las liquidaciones enviadas en ese periodo, por su fecha de envío. Las semanas van de lunes a domingo. Las de otra moneda se cuentan aparte.',
    'Liquidaciones enviadas de tu flota, hora de México.',
  ),
  'resumen.casetas_sin_conciliar': V(
    'Casetas sin conciliar', 'Cruces del mes que todavía no cuadran con un gasto.',
    'Cuenta los cruces sin respaldo y por verificar, con la misma regla de la bitácora conciliada de Peajes.',
    'Estados de cuenta de TAG vigentes, cruces del mes en curso.',
    'Abre Peajes para revisarlos o reclamarlos.',
  ),
  'resumen.viajes_escalados': V(
    'Viajes escalados', 'Viajes en curso cuyo operador no respondió a los avisos.',
    'Cuenta los viajes abiertos o en cuadre con sello de escalado y sin aceptación.',
    'Viajes de tu flota, ahora.',
  ),
  'viajes.abiertos': V(
    'Abiertos',
    'Viajes de tu flota con estatus abierto.',
    'Cuenta los viajes cuyo estatus es «abierto». No incluye los que ya están en cuadre ni los liquidados.',
    'Tabla de viajes de tu flota, leída al abrir la pantalla; sin filtro de fecha. Sin dato se muestra «—», no cero.',
    'Usa el filtro «Abiertos» del registro para ver cuáles son.',
  ),
  'viajes.sin_liquidar': V(
    'Abiertos sin liquidar',
    'Viajes de tu flota que todavía no están liquidados.',
    'Suma los viajes con estatus «abierto» y los que están «en cuadre», sin filtro de fecha.',
    'Tabla de viajes de tu flota, leída al abrir la pantalla. Si no se pudo leer dice «sin dato», no cero.',
  ),
  'viajes.liquidados': V(
    'Liquidados',
    'Viajes de tu flota con estatus liquidado.',
    'Cuenta los viajes cuyo estatus es «liquidado», sin filtro de fecha.',
    'Tabla de viajes de tu flota, leída al abrir la pantalla. Si no se pudo leer dice «sin dato», no cero.',
  ),
  'viajes.por_revisar': V(
    'Por revisar',
    'Comprobantes que llegaron y no se pudieron ligar a ningún viaje.',
    'Cuenta los comprobantes sin viaje que nadie ha resuelto todavía.',
    'Comprobantes recibidos de tu flota, leídos al abrir la pantalla. Si no se pudo leer dice «sin dato», no cero.',
    'Ábrelos y elige a qué viaje pertenece cada uno.',
  ),
  'viajes.escalados': V(
    'Escalados sin aceptar',
    'Viajes abiertos o en cuadre que se escalaron y el operador aún no acepta.',
    'Cuenta los viajes con estatus abierto o en cuadre que tienen fecha de escalamiento y no tienen fecha de aceptación.',
    'Tabla de viajes de tu flota, leída al abrir la pantalla; sin filtro de fecha. Sin dato se muestra «—», no cero.',
    'Usa el filtro «Escalados» del registro para ver cuáles son; el seguimiento y el aviso al chofer se hacen en Despacho.',
  ),
  // ── operadores ──
  'operadores.licencias_por_vencer': V(
    'Licencias por vencer',
    'Operadores activos cuya licencia vence dentro del plazo de aviso.',
    'Cuenta los operadores activos con fecha de vencimiento entre hoy y los días que indica la etiqueta de la cifra. Un operador sin fecha capturada no se cuenta.',
    'Padrón de operadores de tu flota, comparado contra el día de hoy en México al abrir la pantalla. Sin dato se muestra «—», no cero.',
    'Avisa al operador y actualiza su fecha de licencia en El registro cuando la renueve.',
  ),
  // ── patios ──
  'patios.lista': V(
    'Tus patios',
    'Los patios de tu flota con cuántos operadores, unidades y jefes de tráfico tiene cada uno.',
    'Por patio, cuenta los operadores y las unidades activos asignados a él y los jefes de tráfico asignados. Los dados de baja no cuentan.',
    'Patios, operadores, unidades y jefes de tráfico de tu flota, leídos al abrir la pantalla. Si no se pudieron leer, la pantalla lo dice en vez de mostrar una lista a medias.',
    'Asigna personas y camiones a un patio desde su ficha en Operadores y Unidades, o con la columna «patio» de la carga masiva.',
  ),
  'patios.jefes': V(
    'Jefes de tráfico por patio',
    'Los usuarios con rol de encargado de tu flota y el patio que tiene asignado cada uno.',
    'No se calcula: es la lista de usuarios encargados con el patio que les asignaste. Con patio, el jefe solo corrige operadores, unidades y jornadas de ese patio; sin patio ve y corrige toda la flota.',
    'Usuarios de tu flota con rol de encargado, leídos al abrir la pantalla. Solo lo ven los roles que administran la flota.',
    'Asigna o cambia el patio de cada jefe aquí; para sumar jefes, invítalos desde Usuarios.',
  ),
  // ── mesa de control (asistencia) ──
  'asistencia.abiertas': V(
    'Abiertas',
    'Incidencias de asistencia en ruta que siguen vivas.',
    'Cuenta las incidencias de asistencia que no se han cerrado, de cualquier prioridad.',
    'Expedientes de asistencia de tu flota (reportes por WhatsApp o eventos de cámara), leídos al abrir la pantalla. Cero significa que no hay ninguna abierta, no que la lectura falló: si falla se dice.',
    'Atiende primero las críticas y las que nadie ha tomado.',
  ),
  'asistencia.criticas': V(
    'Críticas',
    'Incidencias abiertas con prioridad crítica.',
    'Cuenta las incidencias abiertas cuya prioridad quedó en crítica al registrarse.',
    'Expedientes de asistencia de tu flota, leídos al abrir la pantalla.',
    'Toma el control de cada una para detener el escalamiento automático y decide.',
  ),
  'asistencia.sin_tomar': V(
    'Sin tomar',
    'Incidencias abiertas que nadie ha reconocido desde la mesa.',
    'Cuenta las incidencias abiertas sin reconocimiento: el escalamiento automático sigue corriendo en ellas.',
    'Expedientes de asistencia de tu flota, leídos al abrir la pantalla.',
    'Pulsa «Tomar el control» para que quede a tu nombre.',
  ),
  // ── emergencias ──
  'emergencias.poliza': V(
    'Póliza',
    'Si la flota tiene capturada la póliza que usa el escalamiento de emergencia, y si sigue vigente.',
    'Lee la póliza vigente capturada: «Vigente» si su fecha de vigencia es de hoy en adelante o no se capturó fecha, «Vencida» si ya pasó, «Sin póliza» si no hay ninguna.',
    'Pólizas de tu flota capturadas en esta pantalla, leídas al abrirla. No se consulta a la aseguradora.',
    'Captura o reemplaza la póliza en esta misma tarjeta; sin el 800 de siniestros el escalamiento solo puede decir que falta.',
  ),
  'emergencias.proveedores': V(
    'Proveedores',
    'Grúas, llanteras y mecánicos de carretera capturados por tu flota.',
    'Cuenta los proveedores del directorio de la flota, verificados o no.',
    'Directorio de emergencia de tu flota, capturado a mano y leído al abrir la pantalla. El agente solo usa teléfonos de aquí.',
    'Agrega los proveedores de tus rutas y márcalos «Verificado» solo cuando alguien haya marcado y le hayan contestado.',
  ),
  'emergencias.contactos': V(
    'Contactos',
    'Contactos de emergencia capturados para los operadores de tu flota.',
    'Cuenta los contactos (familiares u otras personas) registrados; no distingue si aceptaron avisos.',
    'Contactos de emergencia capturados en esta pantalla, leídos al abrirla. «Avisar si hay lesionados» nace apagado.',
    'Activa el aviso solo en los contactos que aceptaron recibirlo.',
  ),
  // ── unidades ──
  'unidades.vencidas': V(
    'Vencidos',
    'Unidades activas cuyo papel más próximo a vencer ya venció.',
    'Cuenta las unidades activas cuyo papel más próximo a vencer (póliza, permiso SICT o verificación) tiene fecha anterior a hoy.',
    'Parque activo de tu flota, leído al abrir la pantalla; las dadas de baja no cuentan. Sin dato se muestra «—», no cero.',
    'Abre «Editar unidad» en la ficha para capturar la renovación.',
  ),
  'unidades.por_vencer': V(
    'Vencen en',
    'Unidades activas con un papel que vence dentro del plazo de aviso.',
    'Cuenta las unidades activas cuyo papel más próximo a vencer cae entre hoy y los días que dice la etiqueta de la cifra.',
    'Parque activo de tu flota, leído al abrir la pantalla; las dadas de baja no cuentan. Sin dato se muestra «—», no cero.',
    'Programa la renovación antes de la fecha.',
  ),
  'unidades.en_regla': V(
    'En regla',
    'Unidades activas con sus papeles capturados y vigentes.',
    'Cuenta las unidades activas cuyos tres papeles tienen fecha y ninguno vence dentro del plazo de aviso.',
    'Parque activo de tu flota, leído al abrir la pantalla. Una unidad sin fecha capturada no cuenta aquí: sale como «sin papeles».',
    'Nada que hacer; revisa que la lista de abajo coincida con tus expedientes.',
  ),
  'unidades.sin_papeles': V(
    'Sin papeles',
    'Unidades activas a las que nadie les capturó alguna fecha de vigencia.',
    'Cuenta las unidades activas sin fecha en alguno de los tres papeles. No se sabe si están en regla; por eso no cuentan como vigentes.',
    'Parque activo de tu flota, leído al abrir la pantalla. Sin dato se muestra «—», no cero.',
    'Captura las fechas en «Editar unidad» o carga la flota desde Excel con las columnas de vencimiento.',
  ),
  // ── inicio (tira de gasto y ahorro del Inicio del dueño) ──
  'despacho.viajes_activos': V(
    'Viajes activos',
    'Viajes de tu flota que siguen en curso hoy.',
    'Cuenta los viajes con estatus abierto o en cuadre. Los liquidados no cuentan.',
    'Tabla de viajes de tu flota, leída al abrir la pantalla; es la foto de este momento, sin histórico.',
    'Abre «En curso» en Despacho para ver cuáles son y a quién falta avisar.',
  ),
  'despacho.sin_unidad': V(
    'Sin unidad',
    'Viajes en curso que todavía no tienen una unidad asignada.',
    'Cuenta, entre los viajes abiertos o en cuadre, los que no tienen unidad asignada.',
    'Tabla de viajes de tu flota, leída al abrir la pantalla; es la foto de este momento.',
    'Asigna la unidad desde la columna Unidad de «En curso» en Despacho.',
  ),
  'despacho.unidades_libres': V(
    'Unidades disponibles',
    'Unidades activas de tu flota con estado disponible.',
    'Cuenta las unidades activas cuyo estado es «disponible». Las dadas de baja no cuentan.',
    'Tabla de unidades de tu flota, leída al abrir la pantalla. El estado es el que está capturado, no se deduce de los viajes.',
  ),
  'despacho.incidencias': V(
    'Incidencias abiertas',
    'Incidencias de tu flota que todavía no están resueltas.',
    'Cuenta las incidencias cuyo estado es distinto de «resuelta», sin límite de fecha.',
    'Tabla de incidencias de tu flota, leída al abrir la pantalla.',
  ),
  'viajes_en_vivo.tareas': V(
    'Tareas del asistente',
    'Tareas que el asistente derivó a una persona y siguen abiertas.',
    'No se calcula: es la lista de tareas abiertas con su destinatario, su fecha y su resumen. Si no se pudo leer, la pantalla lo dice y no pone «sin pendientes».',
    'Tareas que el asistente escaló en tu flota, leídas al abrir la pantalla. El botón «Marcar atendida» aparece solo si tu rol puede atenderlas.',
    'Marca la tarea como atendida cuando la hayas resuelto.',
  ),
  'agentes.activos': V(
    'Agentes activos', 'Agentes que tu flota ya puede usar.',
    'Cuenta los agentes que tu rol abre, que no están en «Próximamente» y que están encendidos para tu flota.',
    'La configuración de tu flota, leída al abrir la pantalla.',
  ),
  'agentes.sin_responder': V(
    'Conversaciones sin responder', 'Conversaciones abiertas donde un cliente espera respuesta.',
    'Cuenta los hilos activos cuyo último mensaje del cliente sigue sin contestarse, con o sin plazo vencido.',
    'La bandeja de Servicio al cliente, leída al abrir la pantalla.',
  ),
} as const satisfies Record<string, InfoTexto>;
