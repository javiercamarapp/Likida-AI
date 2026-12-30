import type { Ilu, PistaContextual } from './tipos';

// Las pistas contextuales viven APARTE del catálogo de pantallas: el proveedor del recorrido corre en el navegador y no debe arrastrar
// el catálogo completo (cientos de textos de todas las pantallas). Una prueba vigila que el cliente no importe `pantallas.ts`.
// Evita el literal «/dashboard/carta-porte/borrador» (la pantalla real es dinámica) en el barrido de enlaces vivos.
const RUTA_CARTA_PORTE = '/dashboard/carta-porte';

// ───────────────────────────────────────────────────────────────────────────
// PISTAS CONTEXTUALES: pantallas que no están en el menú (subpantallas y detalles). No suman pasos al recorrido; aparecen
// una vez, al abrir la pantalla, y se descartan con «Entendido». `desde` = la pantalla de la que se llega.
// ───────────────────────────────────────────────────────────────────────────
const pista = (ilu: Ilu, desde: string, titulo: string, texto: string): PistaContextual => ({ ilu, desde, titulo, texto });

export const PISTAS_CONTEXTUALES: Readonly<Record<string, PistaContextual>> = {
  '/dashboard/[id]': pista('corte', '/dashboard/agentes/liquidacion', 'El detalle de una liquidación', 'Anticipo, comprobado y diferencia, con el fundamento de cada cifra. Revisa, ajusta o rechaza antes de firmar.'),
  '/dashboard/conexiones/whatsapp': pista('chat', '/dashboard/conexiones', 'Conecta el WhatsApp de tu empresa', 'Entra con el Facebook que administra tu empresa. Mientras lo preparas, tu flota sigue con el número de Likida; tú decides cuándo empezar a usar el tuyo.'),
  '/dashboard/integraciones': pista('nodos', '/dashboard/conexiones', 'Esta pantalla se fusionó con Conexiones', 'Lo que buscas vive ahora en Conexiones. Esta dirección sigue abriendo para no romper enlaces guardados.'),
  [`${RUTA_CARTA_PORTE}/borrador/[id]`]: pista('lista', '/dashboard/agentes/carta-porte', 'El borrador de Carta Porte', 'Revisa lo que falta y quién lo declara. El borrador se valida antes de timbrar; aquí no se emite nada.'),
  '/dashboard/agentes/liquidacion/formato': pista('corte', '/dashboard/agentes/liquidacion', 'Tu formato de liquidación', 'Likida toma el dato del pago y lo manda al operador con el formato que ya usas.'),
  '/dashboard/agentes/liquidacion/atencion': pista('lista', '/dashboard/agentes/liquidacion', 'Lo que necesita atención', 'Bitácoras retenidas, extraordinarias o que no se guardaron. Abre cada una y decide: liberar y enviar, dejar pendiente o descartar.'),
  '/dashboard/agentes/liquidacion/analisis': pista('corte', '/dashboard/agentes/liquidacion', 'Análisis de liquidaciones', 'Cuánto se liquidó, a quién y por qué conceptos. Elige las fechas y el tipo de operador.'),
  '/dashboard/agentes/liquidacion/configuracion': pista('panel', '/dashboard/agentes/liquidacion', 'Cómo se entrega el desglose', 'Quién lo recibe, cómo se ve y qué conceptos retienen el envío.'),
  '/dashboard/agentes/carta-porte/catalogo': pista('lista', '/dashboard/agentes/carta-porte', 'Catálogo del cliente', 'Lo que el agente aprende una vez de cada cliente: productos, remitentes, destinatarios, número interno y si exige su referencia.'),
  '/dashboard/agentes/carta-porte/configuracion': pista('panel', '/dashboard/agentes/carta-porte', 'Configuración de la salida', 'Cómo sale la plantilla hacia el sistema del cliente y qué hace el agente cuando falta algo.'),
  '/dashboard/agentes/vigia/historial': pista('chat', '/dashboard/agentes/vigia', 'Grupos de clientes e histórico', 'Marca los grupos de WhatsApp de tus clientes críticos y sube el chat exportado para ver qué preguntan más.'),
  '/dashboard/agentes/vigia/programa': pista('importar', '/dashboard/agentes/vigia', 'Programa de despacho', 'Sube el archivo del programa para que el agente avise a tus clientes.'),
  '/dashboard/agentes/vigia/bandeja': pista('chat', '/dashboard/agentes/vigia', 'Bandeja de atención', 'Los chats de tus clientes por prioridad, con su hilo completo. También lo que nadie contestó en los chats exportados que subiste.'),
  '/dashboard/agentes/vigia/avisos': pista('campana', '/dashboard/agentes/vigia', 'Avisos de viaje', 'El agente arma los avisos para tus clientes. Confírmalos, edítalos o descártalos antes de que salgan.'),
  '/dashboard/agentes/conductores/sitios': pista('mapa', '/dashboard/agentes/conductores', 'Catálogo de sitios', 'Clientes, plantas y andenes con su centro y su radio. Ninguna coordenada se calcula ni se inventa.'),
  '/dashboard/agentes/conductores/conversaciones': pista('chat', '/dashboard/agentes/conductores', 'Conversaciones con operadores', 'El chat con cada operador: aviso del viaje, respuestas con su hora, cómo se validó cada reporte contra la ubicación y quién atiende las escalaciones.'),
  '/dashboard/agentes/conductores/estadias': pista('linea', '/dashboard/agentes/conductores', 'Estadías en andén', 'El tiempo entre llegada y salida de cada carga o descarga, con la hora exacta del mensaje del chofer.'),
  '/dashboard/agentes/conductores/configuracion': pista('panel', '/dashboard/agentes/conductores', 'Configuración del agente', 'Cuándo y cuánto insiste el agente con tus choferes, en qué horario y a quién avisa si nadie contesta.'),
};
