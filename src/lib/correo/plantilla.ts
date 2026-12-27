// ═══════════════════════════════════════════════════════════════════════════
// LA PLANTILLA DE CORREO — el design system de Likida, en HTML de 1999.
//
// Un correo no es una página web. Gmail borra el <style> del <head>, Outlook
// renderiza con el motor de Word (sin flexbox, sin grid, sin border-radius
// fiable), y casi todos los clientes bloquean las imágenes hasta que el lector
// las autoriza. Por eso aquí NO se reusan los componentes de la app:
//
//   · todo el CSS va EN LÍNEA, atributo por atributo;
//   · la estructura son <table> anidadas, no <div>;
//   · el ancho es fijo (600px), el estándar que todos los clientes respetan;
//   · nada de var(--marca): los custom properties no existen en Outlook, así
//     que los colores van copiados como literales y con su token anotado al
//     lado, para que un cambio de marca se pueda rastrear hasta aquí.
//
// ── EL LOGO VA INCRUSTADO, NO ENLAZADO. Es la decisión más importante de este
// archivo.
//
// La primera versión servía `/images/logo.png` desde producción. El archivo
// estaba ahí y respondía HTTP 200 incluso sin user-agent — o sea, el proxy de
// Gmail SÍ podía bajarlo. Aun así el correo llegó con un ícono de imagen rota:
// el cliente tenía bloqueadas las imágenes externas, que es el default para un
// remitente nuevo. Un logo enlazado depende de un permiso que no controlamos.
//
// Ahora viaja DENTRO del correo como adjunto en línea (`cid:`). Son 4.5 KB por
// envío y no hay red que fallar.
//
// Y el texto alterno LLEVA ESTILO, que es la mitad que faltaba: cuando un
// cliente no pinta una imagen, la mayoría aplica los estilos del `<img>` a su
// alt. Así el peor caso no es un ícono roto — es "LIKIDA" en versalitas
// espaciadas, que es el wordmark de la marca de todos modos. No queda un
// estado feo posible.
//
// ── LA PALETA ES NEUTRA, NO NARANJA. Las dos consolas de la app corren bajo la
// clase `.tema-neutro` de globals.css, que pivota `--marca` a #18181b: el
// naranja #c2410c vive en los tokens pero no es lo que el usuario ve. Un correo
// naranja con botón rojo no se parecía en nada al producto.
//
// PIE OBLIGATORIO. Todo correo transaccional lleva por qué le llegó y cómo
// dejar de recibirlo. No es cortesía: es lo que separa un correo transaccional
// de uno que los filtros tratan como marketing.
// ═══════════════════════════════════════════════════════════════════════════

import { trCorreo } from './tr';
import { LANG_HTML, type Idioma } from '@/lib/i18n/idioma';

import { appUrl } from '@/lib/env';
import { LOGO_CID, LOGO_CLIENTE_CID } from './logo';

/**
 * La URL pública de la app, para los enlaces y para el logo enlazado.
 *
 * SE LEE AL ARMAR, no al importar. La diferencia se vio mirando el render: el
 * generador de plantillas corre en la máquina de desarrollo, donde
 * `NEXT_PUBLIC_APP_URL` vale `http://localhost:3000`, y con la constante
 * capturada en el import no había forma de pisarla — las plantillas salieron
 * con el logo apuntando a localhost y el pie diciendo «localhost:3000». En
 * producción daba igual; en el archivo que se pega en el panel de Supabase,
 * no.
 */
function base(): string {
  return appUrl();
}

/**
 * Los tokens de `globals.css` bajo `.tema-neutro`, copiados como literales
 * porque un correo no entiende `var()`. Si la paleta cambia, se cambia AQUÍ
 * además de allá.
 */
const C = {
  marca: '#0e0e10',   // el negro del login y de los botones primarios (DESIGN.md §5, alto contraste)
  tinta: '#0e0e10',   // titulares: el mismo negro que en pantalla
  muted: '#6b7280',   // --color-muted
  faint: '#73737c',   // --faint
  linea: '#ececef',   // --color-line
  lienzo: '#f9f9fa',  // --canvas
  papel: '#ffffff',   // --color-surface
  g1: '#f4f4f5',      // --g1 neutro, para zonas de reposo
  bad: '#b91c1c',
  warn: '#b45309',
} as const;

/**
 * Las dos familias de la app. En correo los webfonts casi nunca cargan (solo
 * Apple Mail y algún cliente), así que se NOMBRAN primero y el sistema resuelve
 * el resto: quien las tenga instaladas ve el tipo del producto, y quien no, una
 * pila neutra que se le parece. Nunca se cae a Times.
 */
const DISPLAY = `Urbanist,'Inter Tight',Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`;
const SANS = `Urbanist,Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif`;
/** La mono de los micro-rótulos de la app. Un código en proporcional se
 *  transcribe mal: el 1 y la l, el 0 y la O. */
const MONO = `'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,'Courier New',monospace`;

export type TonoCorreo = 'neutral' | 'atencion' | 'urgente';

/**
 * El tono NO pinta bandas de color.
 *
 * La versión anterior ponía un filo rojo de 3px y un botón rojo, y el correo
 * gritaba. Un aviso premium se distingue por su MICRO-RÓTULO, no por el
 * volumen: el color queda para una sola palabra y el resto del correo se
 * mantiene neutro. Así, además, el día que lleguen tres avisos seguidos no
 * parecen tres alarmas.
 */
const TONO: Record<TonoCorreo, { rotulo: 'pl.tono.atencion' | 'pl.tono.urgente' | null; color: string }> = {
  neutral: { rotulo: null, color: C.muted },
  atencion: { rotulo: 'pl.tono.atencion', color: C.warn },
  urgente: { rotulo: 'pl.tono.urgente', color: C.bad },
};

/** El texto del diccionario, escapado y con los acentos como entidades (el correo viaja igual en cualquier cliente). */
const ENTIDADES: Record<string, string> = { 'á': 'aacute', 'é': 'eacute', 'í': 'iacute', 'ó': 'oacute', 'ú': 'uacute', 'ñ': 'ntilde', 'ü': 'uuml', '¿': 'iquest', '¡': 'iexcl' };
function escEntidades(texto: string): string {
  return esc(texto).replace(/[áéíóúñü¿¡]/g, (c) => `&${ENTIDADES[c]};`);
}

/**
 * La portada del correo: un render por FAMILIA (`public/images/correo/<nombre>.jpg`, 1200×514, sin texto ni personas).
 *
 * Va ENLAZADA, no incrustada como el logo: es un adorno. Si el cliente bloquea imágenes queda una franja negra lisa del
 * mismo alto —que combina con el resto— y no se pierde ningún dato. Por eso su `alt` va vacío y ningún texto vive en ella.
 * La prospección en frío nunca la lleva (ver `armarHtml`): un correo a un desconocido con portada parece publicidad.
 */
export type ImagenCorreo = 'acceso' | 'seguridad' | 'aviso' | 'dinero' | 'documento' | 'viaje' | 'reporte';

export interface Boton { texto: string; href: string }

export interface Correo {
  asunto: string;
  /** El renglón bajo el asunto en la bandeja (preheader). Si no se pone, Gmail
   *  toma la primera línea del cuerpo, que sería el wordmark. */
  avance: string;
  titulo: string;
  /** Párrafos del cuerpo. Se escapan: pueden traer nombres de operador o folios
   *  que vienen de la base. */
  parrafos: string[];
  /** Renglones de datos (etiqueta → valor). */
  datos?: Array<[string, string]>;
  /**
   * Una gráfica de barras cuando el correo trae cifras comparables (cuántas por motivo, días por bitácora). `texto` es el valor ya
   * formateado: se lee aunque el cliente de correo no pinte la barra. Sin positivos no se dibuja.
   */
  barras?: { titulo: string; filas: Array<{ etiqueta: string; valor: number; texto: string }> };
  boton?: Boton;
  /**
   * El código de un solo uso, cuando el correo lleva uno. Se pinta en mono,
   * grande y espaciado: un código que hay que TECLEAR se lee dígito por
   * dígito, y agrupado apretado se teclea mal.
   */
  codigo?: string;
  /**
   * Imprime la URL del botón también como texto seleccionable.
   *
   * NO es adorno y no es opcional en un correo de acceso: los escaneadores de
   * correo corporativo (Defender, Proofpoint) reescriben el href y a veces lo
   * VISITAN antes que la persona — y un enlace de un solo uso visitado por un
   * robot ya no sirve cuando el humano hace clic. Con la liga literal a la
   * vista, el peor caso es copiar y pegar; sin ella, es no poder entrar.
   */
  enlaceLiteral?: boolean;
  /** Nota al pie DE LA TARJETA (no del correo): qué hacer si no lo pediste.
   *  Va en un bloque aparte para que no se lea como parte del cuerpo. */
  nota?: string;
  tono?: TonoCorreo;
  /** La portada de la familia. Sin ella, el correo sale sin imagen. */
  imagen?: ImagenCorreo;
  /** Micro-rótulo sobre el título (solo plantilla corporativa): «DESGLOSE DE PAGO». */
  rotulo?: string;
  /** El archivo que va adjunto, destacado en su propio bloque (solo plantilla corporativa). */
  archivo?: { nombre: string; detalle?: string };
  /** Por qué le llegó este correo. Va al pie. */
  porQueLoRecibes: string;
  /** El idioma del DESTINATARIO (marco del correo: rótulos, pie, `<html lang>`). Sin él, español. */
  idioma?: Idioma;
  /**
   * La liga de baja de UN CLIC (`baja.ts`), cuando el correo la lleva. Solo
   * la usa la campaña de prospección (`cola.ts`): un correo transaccional no
   * necesita darse de baja de la cuenta que ya tiene. Se pinta como enlace
   * real en el pie, aparte del texto de `porQueLoRecibes` — esa promesa
   * ("responde BAJA") sigue viva, esta es la vía de un clic que exigen los
   * filtros de remitente masivo (Gmail/Yahoo) y el art. 16 fr. II LFPDPPP.
   */
  bajaHref?: string;
}

/**
 * Escapa para HTML. Los folios, nombres y descripciones vienen de la base y de
 * mensajes de WhatsApp: son DATOS, nunca marcado. Un operador que se registre
 * con un nombre que traiga `<img onerror=...>` no puede inyectar nada en el
 * correo que le llega al dueño de la flota.
 */
export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Un href seguro para el correo. Solo se dejan pasar http(s): un `javascript:`
 * o un `data:` en el botón sería una inyección con nuestro remitente como aval.
 */
export function hrefSeguro(url: string): string {
  const limpio = url.trim();
  if (!/^https?:\/\//i.test(limpio)) return base();
  return esc(limpio);
}

/** El texto plano que acompaña al HTML. No es opcional: un correo sin parte de
 *  texto puntúa peor en los filtros de spam, y hay clientes que solo la leen. */
export function aTextoPlano(c: Correo): string {
  const lineas = ['LIKIDA', '', c.titulo, '', ...c.parrafos];
  if (c.datos?.length) {
    lineas.push('');
    for (const [k, v] of c.datos) lineas.push(`${k}: ${v}`);
  }
  if (c.barras?.filas.length) lineas.push('', c.barras.titulo, ...c.barras.filas.map((f) => `${f.etiqueta}: ${f.texto}`));
  if (c.codigo) lineas.push('', `${trCorreo(c.idioma).t('pl.codigo')}: ${c.codigo}`);
  if (c.boton) lineas.push('', `${c.boton.texto}: ${c.boton.href}`);
  if (c.nota) lineas.push('', c.nota);
  lineas.push('', '—', c.porQueLoRecibes, `Likida · ${base()}`);
  if (c.bajaHref) lineas.push('', `${trCorreo(c.idioma).t('pl.baja.texto')}: ${c.bajaHref}`);
  return lineas.join('\n');
}

/** Barras hechas con celdas y `bgcolor`: lo único que Outlook, Gmail y el modo sin imágenes pintan igual. */
function tablaBarras(b: Correo['barras']): string {
  const filas = (b?.filas ?? []).filter((f) => Number.isFinite(f.valor) && f.valor > 0).slice(0, 8);
  if (!b || filas.length === 0) return '';
  const mx = Math.max(...filas.map((f) => f.valor));
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:26px 0 4px 0;">
        <tr><td colspan="2" style="padding:0 0 10px 0;font-family:${SANS};font-size:13px;line-height:18px;font-weight:600;color:${C.tinta};">${esc(b.titulo)}</td></tr>
${filas.map((f, n) => {
    const pct = Math.max(3, Math.round((f.valor / mx) * 100));
    const barra = `<td width="${pct}%" height="10" bgcolor="${n === 0 ? C.marca : '#85858d'}" style="height:10px;border-radius:5px;font-size:0;line-height:0;">&nbsp;</td>`;
    return `        <tr>
          <td style="padding:6px 0 4px 0;font-family:${SANS};font-size:13px;line-height:18px;color:${C.muted};">${esc(f.etiqueta)}</td>
          <td align="right" style="padding:6px 0 4px 12px;font-family:${SANS};font-size:13px;line-height:18px;font-weight:600;color:${C.tinta};white-space:nowrap;">${esc(f.texto)}</td>
        </tr>
        <tr><td colspan="2" style="padding:0 0 6px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>${barra}${pct < 100 ? `<td width="${100 - pct}%" height="10" bgcolor="${C.linea}" style="height:10px;font-size:0;line-height:0;">&nbsp;</td>` : ''}</tr></table></td></tr>`;
  }).join('\n')}
      </table>`;
}

/** Cómo viaja el logo. Son dos mundos distintos y no hay uno que sirva para
 *  los dos, así que se elige al armar. */
export interface OpcionesHtml {
  /**
   * `'cid'` (el default) incrusta el logo como adjunto en línea: es lo que
   * manda `enviar.ts` por Resend y no depende de que el cliente autorice
   * imágenes externas.
   *
   * `'url'` lo enlaza a producción. Se usa SOLO para las plantillas que se
   * pegan en el panel de Supabase: ese correo sale por SMTP desde su
   * infraestructura y no hay forma de adjuntarle nada. Peor caso allá: el
   * cliente bloquea la imagen y el alt con estilo pinta el wordmark, que es
   * exactamente el mismo peor caso de siempre.
   */
  logo?: 'cid' | 'url';
}

export function armarHtml(c: Correo, op: OpcionesHtml = {}): string {
  const tr = trCorreo(c.idioma);
  const tono = TONO[c.tono ?? 'neutral'];
  const logoSrc = op.logo === 'url' ? `${base()}/images/logo.png` : `cid:${LOGO_CID}`;

  // Micro-rótulo con su punto de color: el mismo recurso `etiqueta-mono` de
  // las tarjetas de la app — el tono se dice en UNA palabra, no en bandas.
  const rotulo = tono.rotulo
    ? `<p style="margin:0 0 14px 0;font-family:${SANS};font-size:10px;line-height:14px;font-weight:600;letter-spacing:0.11em;text-transform:uppercase;color:${tono.color};"><span style="color:${tono.color};">&#9679;</span>&nbsp;&nbsp;${esc(tr.t(tono.rotulo))}</p>`
    : '';

  // Los datos, en un bloque de reposo: etiqueta a la izquierda, valor en seminegrita a la derecha, un pelo de línea por fila.
  // `width="42%"` en la etiqueta: sin él, un valor largo (un UUID, un motivo) aplasta la etiqueta en el teléfono.
  const datos = c.datos?.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:26px 0 4px 0;border-collapse:separate;border:1px solid ${C.linea};border-radius:14px;background-color:${C.lienzo};">
${c.datos.map(([k, v], n) => {
    const raya = n > 0 ? `border-top:1px solid ${C.linea};` : '';
    return `        <tr>
          <td width="42%" valign="top" style="padding:13px 8px 13px 18px;${raya}font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};">${esc(k)}</td>
          <td align="right" valign="top" style="padding:13px 18px 13px 8px;${raya}font-family:${SANS};font-size:14px;line-height:20px;color:${C.tinta};font-weight:600;word-break:break-word;">${esc(v)}</td>
        </tr>`;
  }).join('\n')}
      </table>`
    : '';

  // Botón NEGRO en píldora — el primario de la app bajo .tema-neutro.
  const boton = c.boton
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:30px 0 4px 0;">
        <tr><td bgcolor="${C.marca}" style="border-radius:999px;">
          <a href="${hrefSeguro(c.boton.href)}" style="display:inline-block;padding:15px 32px;font-family:${SANS};font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;">${esc(c.boton.texto)}</a>
        </td></tr>
      </table>`
    : '';

  // EL CÓDIGO DE UN SOLO USO. Mono, 27px y bien espaciado, sobre un bloque de
  // reposo: se teclea mirando el correo en el teléfono y tecleando en la
  // computadora, así que lo que importa es que NO se confundan 1/l ni 0/O.
  const codigo = c.codigo
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 4px 0;">
        <tr><td style="padding:0 0 9px 0;font-family:${SANS};font-size:10px;line-height:14px;font-weight:600;letter-spacing:0.11em;text-transform:uppercase;color:${C.faint};">${escEntidades(tr.t('pl.codigo.rotulo'))}</td></tr>
        <tr><td bgcolor="${C.g1}" align="center" style="padding:17px 30px;border:1px solid ${C.linea};border-radius:12px;font-family:${MONO};font-size:27px;line-height:33px;font-weight:600;letter-spacing:0.2em;color:${C.tinta};white-space:nowrap;">${esc(c.codigo)}</td></tr>
      </table>`
    : '';

  // LA LIGA LITERAL. `word-break:break-all` no es cosmético: una URL de
  // verificación pasa de los 200 caracteres y sin él desborda los 600px y
  // rompe la tarjeta en Outlook.
  const ligaLiteral = c.boton && c.enlaceLiteral
    ? `<p style="margin:24px 0 0 0;font-family:${SANS};font-size:11.5px;line-height:18px;color:${C.faint};">${escEntidades(tr.t('pl.liga'))}<br>
        <span style="word-break:break-all;overflow-wrap:anywhere;">${esc(c.boton.href)}</span></p>`
    : '';

  // LA NOTA DE SEGURIDAD, en su propio bloque. Dentro del cuerpo se leería
  // como un párrafo más y es justo lo que no puede pasar: es la línea que le
  // dice a alguien que no pidió esto que no tiene que hacer nada.
  const nota = c.nota
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:26px 0 0 0;border-collapse:separate;">
        <tr><td bgcolor="${C.lienzo}" style="padding:15px 18px;border:1px solid ${C.linea};border-radius:10px;font-family:${SANS};font-size:12px;line-height:19px;color:${C.muted};">${esc(c.nota)}</td></tr>
      </table>`
    : '';

  // LA LIGA DE BAJA DE UN CLIC — un `<a>` real, no una instrucción de texto:
  // es lo que separa "responde BAJA" (válido pero no lo que el filtro de un
  // remitente masivo ni un destinatario apurado esperan) de un enlace que
  // funciona con un clic. `hrefSeguro` la protege igual que a un botón.
  const baja = c.bajaHref
    ? `<p style="margin:6px 0 0 0;font-family:${SANS};font-size:11px;line-height:18px;color:${C.faint};">
          <a href="${hrefSeguro(c.bajaHref)}" style="color:${C.faint};text-decoration:underline;text-decoration-color:${C.linea};">${escEntidades(tr.t('pl.baja.enlace'))}</a>
        </p>`
    : '';

  const parrafos = c.parrafos
    .map((p) => `<p style="margin:0 0 16px 0;font-family:${SANS};font-size:15px;line-height:24px;color:#52525b;">${esc(p)}</p>`)
    .join('\n      ');

  // LA PORTADA. Alto y ancho en atributos para que el hueco exista aunque la imagen no cargue, y `bgcolor` para que ese
  // hueco sea una franja negra y no un cuadro blanco. Nunca en prospección (`bajaHref`) ni con una base que no sea https
  // (en local apuntaría a la máquina de quien prueba).
  const portada = c.imagen && !c.bajaHref && base().startsWith('https://')
    ? `<tr><td bgcolor="${C.marca}" style="background-color:${C.marca};border-radius:19px 19px 0 0;font-size:0;line-height:0;">
        <img src="${base()}/images/correo/${c.imagen}.jpg" alt="" width="598" height="256" style="display:block;border:0;outline:none;width:100%;height:auto;border-radius:19px 19px 0 0;">
      </td></tr>`
    : '';

  // El relleno del avance: sin él, Gmail completa el preheader con el cuerpo
  // (y arrancaría con el alt del logo). Espacios de ancho cero, el estándar.
  const rellenoAvance = '&nbsp;&zwnj;'.repeat(90);

  return `<!doctype html>
<html lang="${LANG_HTML[c.idioma ?? 'es']}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${esc(c.asunto)}</title>
</head>
<body style="margin:0;padding:0;background-color:${C.lienzo};">
<!-- El avance: lo que se lee en la bandeja bajo el asunto. Se esconde del
     cuerpo con el truco estándar de altura cero y color transparente. -->
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;height:0;width:0;">${esc(c.avance)}${rellenoAvance}</div>

<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:${C.lienzo};">
  <tr><td align="center" style="padding:44px 16px 36px 16px;">

    <!-- 600px de TOPE, no de ancho: el <div> deja que la tarjeta se encoja al teléfono (una tabla de ancho fijo no lo hace
         aunque lleve max-width) y la tabla condicional le da el ancho a Outlook, que no entiende max-width. -->
    <!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center"><tr><td><![endif]-->
    <div style="max-width:600px;margin:0 auto;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;">

      <!-- EL LOGO REAL, arriba a la izquierda, INCRUSTADO (cid:) y no enlazado.
           Un <img src="https://…"> depende de que el cliente autorice imágenes
           externas, y Gmail las bloquea por defecto: así llegó roto la primera
           vez, aunque el archivo respondía 200. Incrustado viaja con el correo.

           Y EL TEXTO ALTERNO LLEVA ESTILO: cuando un cliente no pinta la
           imagen, la mayoría aplica los estilos del <img> a su alt. El peor
           caso no es un ícono roto — es LIKIDA en versalitas espaciadas, el
           wordmark de todos modos. Nunca hay un estado feo. -->
      <tr><td align="left" style="padding:0 0 26px 2px;">
        <img src="${logoSrc}" alt="LIKIDA" width="112" height="23"
          style="display:block;border:0;outline:none;text-decoration:none;height:23px;width:112px;font-family:${DISPLAY};font-size:15px;font-weight:600;letter-spacing:0.34em;color:${C.marca};">
      </td></tr>

      <tr><td bgcolor="${C.papel}" style="border:1px solid ${C.linea};border-radius:20px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:separate;">
      ${portada}
      <tr><td style="padding:36px 32px 34px 32px;">
        ${rotulo}
        <h1 style="margin:0 0 16px 0;font-family:${DISPLAY};font-size:28px;line-height:35px;font-weight:600;letter-spacing:-0.02em;color:${C.tinta};">${esc(c.titulo)}</h1>
      ${parrafos}
      ${codigo}
      ${datos}
      ${tablaBarras(c.barras)}
      ${boton}
      ${ligaLiteral}
      ${nota}
      </td></tr>
      </table>
      </td></tr>

      <!-- El pie: la casa editorial del correo. Primera línea, quiénes somos;
           segunda, por qué te llegó; tercera, a dónde volver. Sin gritos. -->
      <tr><td align="left" style="padding:26px 6px 0 6px;">
        <p style="margin:0 0 7px 0;font-family:${SANS};font-size:11px;line-height:17px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${C.muted};">Likida&nbsp;&nbsp;&#183;&nbsp;&nbsp;${escEntidades(tr.t('pl.pie.marca'))}</p>
        <p style="margin:0 0 5px 0;font-family:${SANS};font-size:11px;line-height:18px;color:${C.faint};">${esc(c.porQueLoRecibes)}</p>
        <p style="margin:0;font-family:${SANS};font-size:11px;line-height:18px;color:${C.faint};">
          <a href="${base()}" style="color:${C.faint};text-decoration:underline;text-decoration-color:${C.linea};">${esc(base().replace(/^https?:\/\//, ''))}</a>
          &nbsp;&#183;&nbsp; <a href="${base()}/privacidad" style="color:${C.faint};text-decoration:underline;text-decoration-color:${C.linea};">${escEntidades(tr.t('pl.pie.privacidad'))}</a>
          &nbsp;&#183;&nbsp; <a href="${base()}/terminos" style="color:${C.faint};text-decoration:underline;text-decoration-color:${C.linea};">${escEntidades(tr.t('pl.pie.terminos'))}</a>
        </p>
        ${baja}
      </td></tr>

    </table>
    </div>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
</table>
</body>
</html>`;
}

/**
 * Texto plano del correo SOBRIO: sin wordmark ni pie de marca. Solo el contenido
 * y la línea neutra de por qué llega (T-A1-12).
 */
export function aTextoPlanoSobrio(c: Correo): string {
  const lineas = [c.titulo, '', ...c.parrafos];
  if (c.datos?.length) {
    lineas.push('');
    for (const [k, v] of c.datos) lineas.push(`${k}: ${v}`);
  }
  if (c.boton) lineas.push('', `${c.boton.texto}: ${c.boton.href}`);
  if (c.nota) lineas.push('', c.nota);
  lineas.push('', '—', c.porQueLoRecibes);
  return lineas.join('\n');
}

/**
 * Variante SOBRIA (T-A1-12): correo transaccional operativo (p. ej. el desglose
 * de liquidación) sin logo (`cid:` ni URL), sin wordmark, sin pie de marca y sin
 * liga de baja de campaña. Solo título, párrafos, datos, botón/nota opcionales y
 * UNA línea neutra de por qué llega. Estilos en línea y tablas, como `armarHtml`.
 */
export function armarHtmlSobrio(c: Correo): string {
  const datos = c.datos?.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:20px 0 4px 0;border-collapse:collapse;">
${c.datos.map(([k, v]) => `        <tr>
          <td style="padding:8px 0;border-top:1px solid ${C.linea};font-family:${SANS};font-size:13px;line-height:18px;color:${C.faint};">${esc(k)}</td>
          <td align="right" style="padding:8px 0;border-top:1px solid ${C.linea};font-family:${SANS};font-size:14px;line-height:20px;color:${C.tinta};font-weight:600;">${esc(v)}</td>
        </tr>`).join('\n')}
      </table>`
    : '';
  const boton = c.boton
    ? `<p style="margin:20px 0 0 0;font-family:${SANS};font-size:14px;line-height:22px;"><a href="${hrefSeguro(c.boton.href)}" style="color:${C.tinta};text-decoration:underline;">${esc(c.boton.texto)}</a></p>`
    : '';
  const nota = c.nota
    ? `<p style="margin:20px 0 0 0;font-family:${SANS};font-size:12px;line-height:19px;color:${C.muted};">${esc(c.nota)}</p>`
    : '';
  const parrafos = c.parrafos
    .map((p) => `<p style="margin:0 0 14px 0;font-family:${SANS};font-size:15px;line-height:24px;color:#3f3f46;">${esc(p)}</p>`)
    .join('\n    ');
  return `<!doctype html>
<html lang="${LANG_HTML[c.idioma ?? 'es']}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(c.asunto)}</title>
</head>
<body style="margin:0;padding:0;background-color:${C.papel};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;height:0;width:0;">${esc(c.avance)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:${C.papel};">
  <tr><td align="left" style="padding:24px 16px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:600px;max-width:100%;border-collapse:collapse;">
      <tr><td style="padding:0;">
    <h1 style="margin:0 0 16px 0;font-family:${SANS};font-size:20px;line-height:28px;font-weight:600;color:${C.tinta};">${esc(c.titulo)}</h1>
    ${parrafos}
    ${datos}
    ${boton}
    ${nota}
    <p style="margin:28px 0 0 0;font-family:${SANS};font-size:11px;line-height:18px;color:${C.faint};">${esc(c.porQueLoRecibes)}</p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}


// ── PLANTILLA CORPORATIVA (correo operativo con la marca de la flota) ────────
//
// Para lo que la flota le manda a su gente (el desglose de pago del operador): cabecera con el logo de Likida a la
// izquierda y el de la flota a la derecha, un solo título, una tarjeta de datos y el archivo adjunto destacado.
//
//   · SIN `List-Unsubscribe`, sin botón de campaña ni liga de baja: es un correo operativo, no marketing.
//   · Los logos viajan INCRUSTADOS (`cid:`), nunca enlazados: un cliente que bloquea imágenes externas no los rompe.
//   · El logo de la flota es opcional. Sin él, la cabecera lleva solo el de Likida (no queda un hueco ni una imagen rota).
//   · `color-scheme: light`: el modo oscuro de algunos clientes invierte fondos y deja un logo negro sobre negro.
//   · Los textos son DATOS (folios, periodos, nombre del archivo, razón social): todo pasa por `esc`.

export interface MarcaCorreo {
  /** ¿Viaja el logo de la flota como adjunto en línea (`cid:LOGO_CLIENTE_CID`)? */
  logoCliente: boolean;
  /** Razón social de la flota: texto alterno del logo (si el cliente no pinta imágenes, se lee el nombre). */
  nombreCliente?: string;
}

const AZUL_ARCHIVO = { fondo: '#e9f3ec', tinta: '#1d6f42' } as const; // el verde de «Excel», para reconocer el adjunto de un vistazo

export function armarHtmlCorporativo(c: Correo, marca: MarcaCorreo): string {
  const nombreCliente = (marca.nombreCliente ?? '').trim();
  const logoLikida = `<img src="cid:${LOGO_CID}" alt="LIKIDA" height="22" style="display:block;height:22px;width:auto;border:0;outline:none;text-decoration:none;font-family:${DISPLAY};font-size:15px;line-height:22px;letter-spacing:0.28em;font-weight:600;color:${C.tinta};">`;
  const logoCliente = marca.logoCliente
    ? `<img src="cid:${LOGO_CLIENTE_CID}" alt="${esc(nombreCliente)}" height="26" style="display:block;height:26px;width:auto;border:0;outline:none;text-decoration:none;font-family:${DISPLAY};font-size:14px;line-height:26px;font-weight:600;color:${C.tinta};">`
    : '';
  const rotulo = c.rotulo
    ? `<p style="margin:0 0 10px 0;font-family:${SANS};font-size:11px;line-height:16px;letter-spacing:0.12em;text-transform:uppercase;font-weight:600;color:${C.faint};">${esc(c.rotulo)}</p>`
    : '';
  const parrafos = c.parrafos
    .map((p) => `<p style="margin:0 0 14px 0;font-family:${SANS};font-size:15px;line-height:24px;color:#3f3f46;">${esc(p)}</p>`)
    .join('\n        ');
  const datos = c.datos?.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:6px 0 20px 0;border-collapse:separate;border:1px solid ${C.linea};border-radius:10px;background-color:${C.lienzo};">
${c.datos.map(([k, v], i) => `          <tr>
            <td style="padding:12px 16px;${i > 0 ? `border-top:1px solid ${C.linea};` : ''}font-family:${SANS};font-size:13px;line-height:18px;color:${C.faint};">${esc(k)}</td>
            <td align="right" style="padding:12px 16px;${i > 0 ? `border-top:1px solid ${C.linea};` : ''}font-family:${SANS};font-size:14px;line-height:20px;font-weight:600;color:${C.tinta};">${esc(v)}</td>
          </tr>`).join('\n')}
        </table>`
    : '';
  const archivo = c.archivo
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 20px 0;border-collapse:separate;border:1px solid ${C.linea};border-radius:10px;background-color:${C.papel};">
          <tr>
            <td width="56" style="padding:14px 0 14px 16px;" valign="middle"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" width="40" height="40" style="width:40px;height:40px;border-radius:8px;background-color:${AZUL_ARCHIVO.fondo};font-family:${SANS};font-size:10px;line-height:40px;letter-spacing:0.08em;font-weight:700;color:${AZUL_ARCHIVO.tinta};">XLSX</td></tr></table></td>
            <td style="padding:14px 16px 14px 12px;" valign="middle">
              <p style="margin:0;font-family:${SANS};font-size:14px;line-height:20px;font-weight:600;color:${C.tinta};word-break:break-all;">${esc(c.archivo.nombre)}</p>
              ${c.archivo.detalle ? `<p style="margin:2px 0 0 0;font-family:${SANS};font-size:12px;line-height:18px;color:${C.faint};">${esc(c.archivo.detalle)}</p>` : ''}
            </td>
          </tr>
        </table>`
    : '';
  const nota = c.nota
    ? `<p style="margin:0 0 4px 0;padding:2px 0 2px 12px;border-left:3px solid ${C.linea};font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};">${esc(c.nota)}</p>`
    : '';
  return `<!doctype html>
<html lang="${LANG_HTML[c.idioma ?? 'es']}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(c.asunto)}</title>
</head>
<body style="margin:0;padding:0;background-color:${C.g1};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;height:0;width:0;">${esc(c.avance)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:${C.g1};">
  <tr><td align="center" style="padding:32px 16px;">
    <!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center"><tr><td><![endif]-->
    <div style="max-width:600px;margin:0 auto;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;background-color:${C.papel};border:1px solid ${C.linea};border-radius:14px;">
      <tr><td style="padding:24px 32px;border-bottom:1px solid ${C.linea};">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
          <td align="left" valign="middle">${logoLikida}</td>
          <td align="right" valign="middle">${logoCliente}</td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:32px 32px 8px 32px;">
        ${rotulo}
        <h1 style="margin:0 0 16px 0;font-family:${DISPLAY};font-size:22px;line-height:30px;font-weight:600;color:${C.tinta};">${esc(c.titulo)}</h1>
        ${parrafos}
        ${datos}
        ${archivo}
        ${nota}
      </td></tr>
      <tr><td style="padding:20px 32px 28px 32px;">
        <p style="margin:0;padding-top:16px;border-top:1px solid ${C.linea};font-family:${SANS};font-size:11px;line-height:18px;color:${C.faint};">${esc(c.porQueLoRecibes)}</p>
        <p style="margin:6px 0 0 0;font-family:${SANS};font-size:11px;line-height:18px;color:${C.faint};">Enviado con Likida &middot; Liquidaci&oacute;n de viajes para flotas de carga</p>
      </td></tr>
    </table>
    </div>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
</table>
</body>
</html>`;
}

export function aTextoPlanoCorporativo(c: Correo, marca: MarcaCorreo): string {
  const cliente = (marca.nombreCliente ?? '').trim();
  const lineas = [cliente ? `LIKIDA  ·  ${cliente}` : 'LIKIDA', ''];
  if (c.rotulo) lineas.push(c.rotulo.toUpperCase(), '');
  lineas.push(c.titulo, '', ...c.parrafos);
  if (c.datos?.length) {
    lineas.push('');
    for (const [k, v] of c.datos) lineas.push(`${k}: ${v}`);
  }
  if (c.archivo) lineas.push('', `Adjunto: ${c.archivo.nombre}${c.archivo.detalle ? ` (${c.archivo.detalle})` : ''}`);
  if (c.nota) lineas.push('', c.nota);
  lineas.push('', '—', c.porQueLoRecibes);
  return lineas.join('\n');
}
