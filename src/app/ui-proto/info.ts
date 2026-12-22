// El catálogo de explicaciones de cifras (qué es, cómo se calcula, de dónde sale). Los textos siguen en `ui-v2/info-*` mientras se terminan de
// portar las pantallas; quien use ui-proto entra por aquí para que mudarlos sea cambiar solo este archivo.
export { infoDe, type InfoClave, type InfoTexto } from '@/app/ui-v2/info-catalogo';
/** El texto en el idioma activo (inglés con carga perezosa). Solo en componentes de cliente. */
export { useInfoTexto } from '@/app/ui-v2/componentes/use-info-texto';
