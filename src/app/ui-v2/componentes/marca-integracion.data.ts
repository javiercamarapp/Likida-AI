/**
 * Logos de integraciones para `MarcaIntegracion` / `ChipFuente`.
 *
 * Los trazados (un solo `<path>`, viewBox 0 0 24 24) se copiaron TAL CUAL del paquete público `simple-icons` (licencia CC0 1.0, dominio público;
 * https://github.com/simple-icons/simple-icons), en la versión que declara cada entrada en `fuente`:
 *  - v16.35.0: HubSpot, Zendesk, SAP, Resend, Supabase, Odoo, OpenRouter, Upstash, Cloudflare. Vercel y Meta (R9c) salen de la misma versión.
 *  - v11.14.0 (la última que incluía las marcas de Microsoft): Microsoft y Oracle.
 * El paquete NO es dependencia del repositorio: solo se copian los trazados necesarios. Los colores son el `hex` oficial de simple-icons.
 * Las marcas pertenecen a sus dueños y se usan solo para identificar la integración; no implican respaldo ni alianza.
 * CSV no tiene marca: usa un icono genérico de lucide (`FileSpreadsheet`). NO se inventa ningún trazado de marca; un id desconocido
 * cae al icono genérico `Plug`.
 *
 * Este archivo es el ÚNICO lugar con colores de marca de terceros (algunos son azules): la guarda `sin_azul_cromo.test.ts` solo revisa .tsx y
 * .css, y una prueba de `marca_integracion.test.tsx` vigila que el .tsx y el .css no repitan esos colores.
 */
export interface LogoIntegracion {
  tipo: 'logo';
  nombre: string;
  /** Color oficial de la marca (#rrggbb). */
  color: string;
  /** Origen del trazado (paquete y versión). */
  fuente: string;
  /** En tema oscuro el color de marca no contrasta 3:1 con la superficie (#17171a): el logo pasa a la tinta del tema. */
  monoEnOscuro: boolean;
  path: string;
}
export interface GenericoIntegracion { tipo: 'generico'; nombre: string; icono: 'archivo' }
/** Original a color en `public/images/marcas/<id>.webp` (128 px): el ícono que la propia marca publica en su sitio o en la App Store. */
export interface ImagenIntegracion { tipo: 'imagen'; nombre: string }
export type DefIntegracion = LogoIntegracion | ImagenIntegracion | GenericoIntegracion;

export const INTEGRACIONES = {
 hubspot: { tipo: 'logo', nombre: 'HubSpot', color: '#FF7A59', fuente: 'simple-icons v16.35.0', monoEnOscuro: false, path: 'M18.164 7.93V5.084a2.198 2.198 0 001.267-1.978v-.067A2.2 2.2 0 0017.238.845h-.067a2.2 2.2 0 00-2.193 2.193v.067a2.196 2.196 0 001.252 1.973l.013.006v2.852a6.22 6.22 0 00-2.969 1.31l.012-.01-7.828-6.095A2.497 2.497 0 104.3 4.656l-.012.006 7.697 5.991a6.176 6.176 0 00-1.038 3.446c0 1.343.425 2.588 1.147 3.607l-.013-.02-2.342 2.343a1.968 1.968 0 00-.58-.095h-.002a2.033 2.033 0 102.033 2.033 1.978 1.978 0 00-.1-.595l.005.014 2.317-2.317a6.247 6.247 0 104.782-11.134l-.036-.005zm-.964 9.378a3.206 3.206 0 113.215-3.207v.002a3.206 3.206 0 01-3.207 3.207z' },
 zendesk: { tipo: 'logo', nombre: 'Zendesk', color: '#03363D', fuente: 'simple-icons v16.35.0', monoEnOscuro: true, path: 'M12.914 2.904V16.29L24 2.905H12.914zM0 2.906C0 5.966 2.483 8.45 5.543 8.45s5.542-2.484 5.543-5.544H0zm11.086 4.807L0 21.096h11.086V7.713zm7.37 7.84c-3.063 0-5.542 2.48-5.542 5.543H24c0-3.06-2.48-5.543-5.543-5.543z' },
 sap: { tipo: 'logo', nombre: 'SAP', color: '#0FAAFF', fuente: 'simple-icons v16.35.0', monoEnOscuro: false, path: 'M0 6.064v11.872h12.13L24 6.064zm3.264 2.208h.005c.863.001 1.915.245 2.676.633l-.82 1.43c-.835-.404-1.255-.442-1.73-.467-.708-.038-1.064.215-1.069.488-.007.332.669.633 1.305.838.964.306 2.19.715 2.377 1.9L7.77 8.437h2.046l2.064 5.576-.007-5.575h2.37c2.257 0 3.318.764 3.318 2.519 0 1.575-1.09 2.514-2.936 2.514h-.763l-.01 2.094-3.588-.003-.25-.908c-.37.122-.787.189-1.23.189-.456 0-.885-.071-1.263-.2l-.358.919-2 .006.09-.462c-.029.025-.057.05-.087.074-.535.43-1.208.629-2.037.644l-.213.002a5.075 5.075 0 0 1-2.581-.675l.73-1.448c.79.467 1.286.572 1.956.558.347-.007.598-.07.761-.239a.557.557 0 0 0 .156-.369c.007-.376-.53-.553-1.185-.756-.531-.164-1.135-.389-1.606-.735-.559-.41-.825-.924-.812-1.65a1.99 1.99 0 0 1 .566-1.377c.519-.537 1.357-.863 2.363-.863zm10.597 1.67v1.904h.521c.694 0 1.247-.23 1.248-.964 0-.709-.554-.94-1.248-.94zm-5.087.767l-.748 2.362c.223.085.481.133.757.133.268 0 .52-.047.742-.126l-.736-2.37z' },
 resend: { tipo: 'logo', nombre: 'Resend', color: '#000000', fuente: 'simple-icons v16.35.0', monoEnOscuro: true, path: 'M14.679 0c4.648 0 7.413 2.765 7.413 6.434s-2.765 6.434-7.413 6.434H12.33L24 24h-8.245l-8.88-8.44c-.636-.588-.93-1.273-.93-1.86 0-.831.587-1.565 1.713-1.883l4.574-1.224c1.737-.465 2.936-1.81 2.936-3.572 0-2.153-1.761-3.4-3.939-3.4H0V0z' },
 microsoft: { tipo: 'logo', nombre: 'Microsoft', color: '#5E5E5E', fuente: 'simple-icons v11.14.0', monoEnOscuro: true, path: 'M0 0v11.408h11.408V0zm12.594 0v11.408H24V0zM0 12.594V24h11.408V12.594zm12.594 0V24H24V12.594z' },
 supabase: { tipo: 'logo', nombre: 'Supabase', color: '#3FCF8E', fuente: 'simple-icons v16.35.0', monoEnOscuro: false, path: 'M11.9 1.036c-.015-.986-1.26-1.41-1.874-.637L.764 12.05C-.33 13.427.65 15.455 2.409 15.455h9.579l.113 7.51c.014.985 1.259 1.408 1.873.636l9.262-11.653c1.093-1.375.113-3.403-1.645-3.403h-9.642z' },
 vercel: { tipo: 'logo', nombre: 'Vercel', color: '#000000', fuente: 'simple-icons v16.35.0', monoEnOscuro: true, path: 'm12 1.608 12 20.784H0Z' },
 meta: { tipo: 'logo', nombre: 'Meta', color: '#0467DF', fuente: 'simple-icons v16.35.0', monoEnOscuro: false, path: 'M6.915 4.03c-1.968 0-3.683 1.28-4.871 3.113C.704 9.208 0 11.883 0 14.449c0 .706.07 1.369.21 1.973a6.624 6.624 0 0 0 .265.86 5.297 5.297 0 0 0 .371.761c.696 1.159 1.818 1.927 3.593 1.927 1.497 0 2.633-.671 3.965-2.444.76-1.012 1.144-1.626 2.663-4.32l.756-1.339.186-.325c.061.1.121.196.183.3l2.152 3.595c.724 1.21 1.665 2.556 2.47 3.314 1.046.987 1.992 1.22 3.06 1.22 1.075 0 1.876-.355 2.455-.843a3.743 3.743 0 0 0 .81-.973c.542-.939.861-2.127.861-3.745 0-2.72-.681-5.357-2.084-7.45-1.282-1.912-2.957-2.93-4.716-2.93-1.047 0-2.088.467-3.053 1.308-.652.57-1.257 1.29-1.82 2.05-.69-.875-1.335-1.547-1.958-2.056-1.182-.966-2.315-1.303-3.454-1.303zm10.16 2.053c1.147 0 2.188.758 2.992 1.999 1.132 1.748 1.647 4.195 1.647 6.4 0 1.548-.368 2.9-1.839 2.9-.58 0-1.027-.23-1.664-1.004-.496-.601-1.343-1.878-2.832-4.358l-.617-1.028a44.908 44.908 0 0 0-1.255-1.98c.07-.109.141-.224.211-.327 1.12-1.667 2.118-2.602 3.358-2.602zm-10.201.553c1.265 0 2.058.791 2.675 1.446.307.327.737.871 1.234 1.579l-1.02 1.566c-.757 1.163-1.882 3.017-2.837 4.338-1.191 1.649-1.81 1.817-2.486 1.817-.524 0-1.038-.237-1.383-.794-.263-.426-.464-1.13-.464-2.046 0-2.221.63-4.535 1.66-6.088.454-.687.964-1.226 1.533-1.533a2.264 2.264 0 0 1 1.088-.285z' },
 odoo: { tipo: 'logo', nombre: 'Odoo', color: '#714B67', fuente: 'simple-icons v16.35.0', monoEnOscuro: false, path: 'M21.1002 15.7957c-1.6015 0-2.8997-1.2983-2.8997-2.8998s1.2983-2.8997 2.8997-2.8997c1.6015 0 2.8998 1.2982 2.8998 2.8997 0 1.5999-1.2979 2.8998-2.8998 2.8998zm0-1.2c.9388.0006 1.7003-.7601 1.7008-1.6989.0004-.9388-.7602-1.7003-1.699-1.7007h-.0018c-.9388.0004-1.6994.7619-1.699 1.7007.0005.9381.761 1.6985 1.699 1.699zm-6.0655 1.2c-1.6014 0-2.8997-1.2983-2.8997-2.8998s1.2983-2.8997 2.8997-2.8997c1.6015 0 2.8998 1.2982 2.8998 2.8997 0 1.5999-1.2999 2.8998-2.8998 2.8998zm0-1.2c.9389.0006 1.7003-.7601 1.7008-1.6989.0005-.9388-.7602-1.7003-1.699-1.7007h-.0018c-.9388.0004-1.6994.7619-1.699 1.7007.0005.9381.761 1.6985 1.699 1.699zM11.865 12.858c0 1.6199-1.2979 2.9378-2.8977 2.9378s-2.8998-1.314-2.8998-2.9358 1.1799-2.8597 2.8998-2.8597c.6359 0 1.2239.134 1.6998.484v-1.68a.6.6 0 0 1 1.2 0v4.0537h-.002zm-2.8977 1.7399c.9388.0005 1.7002-.7602 1.7007-1.699.0005-.9388-.7602-1.7003-1.699-1.7007h-.0017c-.9389.0004-1.6995.7619-1.699 1.7007.0004.9381.7608 1.6985 1.699 1.699zm-6.0675 1.1979C1.2983 15.7957 0 14.4974 0 12.8959s1.2983-2.8997 2.8998-2.8997 2.8997 1.2982 2.8997 2.8997c0 1.5999-1.2999 2.8998-2.8997 2.8998zm0-1.2c.9388.0006 1.7002-.7601 1.7007-1.699.0005-.9387-.7602-1.7002-1.699-1.7006h-.0017c-.9388.0004-1.6995.7619-1.699 1.7007.0004.9381.7608 1.6985 1.699 1.699z' },
 oracle: { tipo: 'logo', nombre: 'Oracle', color: '#F80000', fuente: 'simple-icons v11.14.0', monoEnOscuro: false, path: 'M16.412 4.412h-8.82a7.588 7.588 0 0 0-.008 15.176h8.828a7.588 7.588 0 0 0 0-15.176zm-.193 12.502H7.786a4.915 4.915 0 0 1 0-9.828h8.433a4.914 4.914 0 1 1 0 9.828z' },
 openrouter: { tipo: 'logo', nombre: 'OpenRouter', color: '#94A3B8', fuente: 'simple-icons v16.35.0', monoEnOscuro: false, path: 'M16.778 1.844v1.919q-.569-.026-1.138-.032-.708-.008-1.415.037c-1.93.126-4.023.728-6.149 2.237-2.911 2.066-2.731 1.95-4.14 2.75-.396.223-1.342.574-2.185.798-.841.225-1.753.333-1.751.333v4.229s.768.108 1.61.333c.842.224 1.789.575 2.185.799 1.41.798 1.228.683 4.14 2.75 2.126 1.509 4.22 2.11 6.148 2.236.88.058 1.716.041 2.555.005v1.918l7.222-4.168-7.222-4.17v2.176c-.86.038-1.611.065-2.278.021-1.364-.09-2.417-.357-3.979-1.465-2.244-1.593-2.866-2.027-3.68-2.508.889-.518 1.449-.906 3.822-2.59 1.56-1.109 2.614-1.377 3.978-1.466.667-.044 1.418-.017 2.278.02v2.176L24 6.014Z' },
 upstash: { tipo: 'logo', nombre: 'Upstash', color: '#00E9A3', fuente: 'simple-icons v16.35.0', monoEnOscuro: false, path: 'M13.8027 0C11.193 0 8.583.9952 6.5918 2.9863c-3.9823 3.9823-3.9823 10.4396 0 14.4219 1.9911 1.9911 5.2198 1.9911 7.211 0 1.991-1.9911 1.991-5.2198 0-7.211L12 12c.9956.9956.9956 2.6098 0 3.6055-.9956.9955-2.6099.9955-3.6055 0-2.9866-2.9868-2.9866-7.8297 0-10.8164 2.9868-2.9868 7.8297-2.9868 10.8164 0l1.8028-1.8028C19.0225.9952 16.4125 0 13.8027 0zM12 12c-.9956-.9956-.9956-2.6098 0-3.6055.9956-.9955 2.6098-.9955 3.6055 0 2.9867 2.9868 2.9867 7.8297 0 10.8164-2.9867 2.9868-7.8297 2.9868-10.8164 0l-1.8028 1.8028c3.9823 3.9822 10.4396 3.9822 14.4219 0 3.9823-3.9824 3.9823-10.4396 0-14.4219-.9956-.9956-2.3006-1.4922-3.6055-1.4922-1.3048 0-2.6099.4966-3.6054 1.4922-1.9912 1.9912-1.9912 5.2198 0 7.211z' },
 cloudflare: { tipo: 'logo', nombre: 'Cloudflare', color: '#F38020', fuente: 'simple-icons v16.35.0', monoEnOscuro: false, path: 'M16.5088 16.8447c.1475-.5068.0908-.9707-.1553-1.3154-.2246-.3164-.6045-.499-1.0615-.5205l-8.6592-.1123a.1559.1559 0 0 1-.1333-.0713c-.0283-.042-.0351-.0986-.021-.1553.0278-.084.1123-.1484.2036-.1562l8.7359-.1123c1.0351-.0489 2.1601-.8868 2.5537-1.9136l.499-1.3013c.0215-.0561.0293-.1128.0147-.168-.5625-2.5463-2.835-4.4453-5.5499-4.4453-2.5039 0-4.6284 1.6177-5.3876 3.8614-.4927-.3658-1.1187-.5625-1.794-.499-1.2026.119-2.1665 1.083-2.2861 2.2856-.0283.31-.0069.6128.0635.894C1.5683 13.171 0 14.7754 0 16.752c0 .1748.0142.3515.0352.5273.0141.083.0844.1475.1689.1475h15.9814c.0909 0 .1758-.0645.2032-.1553l.12-.4268zm2.7568-5.5634c-.0771 0-.1611 0-.2383.0112-.0566 0-.1054.0415-.127.0976l-.3378 1.1744c-.1475.5068-.0918.9707.1543 1.3164.2256.3164.6055.498 1.0625.5195l1.8437.1133c.0557 0 .1055.0263.1329.0703.0283.043.0351.1074.0214.1562-.0283.084-.1132.1485-.204.1553l-1.921.1123c-1.041.0488-2.1582.8867-2.5527 1.914l-.1406.3585c-.0283.0713.0215.1416.0986.1416h6.5977c.0771 0 .1474-.0489.169-.126.1122-.4082.1757-.837.1757-1.2803 0-2.6025-2.125-4.727-4.7344-4.727' },
 whatsapp: { tipo: 'imagen', nombre: 'WhatsApp' },
 gmail: { tipo: 'imagen', nombre: 'Gmail' },
 outlook: { tipo: 'imagen', nombre: 'Microsoft Outlook' },
 excel: { tipo: 'imagen', nombre: 'Microsoft Excel' },
 google: { tipo: 'imagen', nombre: 'Google' },
 googlecalendar: { tipo: 'imagen', nombre: 'Google Calendar' },
 googlemaps: { tipo: 'imagen', nombre: 'Google Maps' },
 claude: { tipo: 'imagen', nombre: 'Claude' },
 openai: { tipo: 'imagen', nombre: 'OpenAI' },
 gemini: { tipo: 'imagen', nombre: 'Google Gemini' },
 deepseek: { tipo: 'imagen', nombre: 'DeepSeek' },
 wialon: { tipo: 'imagen', nombre: 'Wialon' },
 samsara: { tipo: 'imagen', nombre: 'Samsara' },
 geotab: { tipo: 'imagen', nombre: 'Geotab' },
 navixy: { tipo: 'imagen', nombre: 'Navixy' },
 omnitracs: { tipo: 'imagen', nombre: 'Omnitracs' },
 pase: { tipo: 'imagen', nombre: 'PASE' },
 iave: { tipo: 'imagen', nombre: 'IAVE' },
 televia: { tipo: 'imagen', nombre: 'TeleVía' },
 edenred: { tipo: 'imagen', nombre: 'Edenred' },
 efectivale: { tipo: 'imagen', nombre: 'Efectivale' },
 sivale: { tipo: 'imagen', nombre: 'Up Sí Vale' },
 pluxee: { tipo: 'imagen', nombre: 'Pluxee' },
 powergas: { tipo: 'imagen', nombre: 'PowerGAS' },
 contpaqi: { tipo: 'imagen', nombre: 'CONTPAQi' },
 aspel: { tipo: 'imagen', nombre: 'Aspel' },
 facturapi: { tipo: 'imagen', nombre: 'Facturapi' },
 calcom: { tipo: 'imagen', nombre: 'Cal.com' },
 sat: { tipo: 'imagen', nombre: 'SAT' },
 sw: { tipo: 'imagen', nombre: 'SW Sapien' },
 stripe: { tipo: 'imagen', nombre: 'Stripe' },
 sentry: { tipo: 'imagen', nombre: 'Sentry' },
 oxxo: { tipo: 'imagen', nombre: 'OXXO' },
 oxxogas: { tipo: 'imagen', nombre: 'OXXO Gas' },
 walmart: { tipo: 'imagen', nombre: 'Walmart' },
 costco: { tipo: 'imagen', nombre: 'Costco' },
 homedepot: { tipo: 'imagen', nombre: 'The Home Depot' },
 officedepot: { tipo: 'imagen', nombre: 'Office Depot' },
 g500: { tipo: 'imagen', nombre: 'G500' },
 petro7: { tipo: 'imagen', nombre: 'Petro Seven' },
 bp: { tipo: 'imagen', nombre: 'BP' },
 mobil: { tipo: 'imagen', nombre: 'Mobil' },
 shell: { tipo: 'imagen', nombre: 'Shell' },
 hidrosina: { tipo: 'imagen', nombre: 'Hidrosina' },
 circlek: { tipo: 'imagen', nombre: 'Circle K' },
 pemex: { tipo: 'imagen', nombre: 'Pemex' },
 ado: { tipo: 'imagen', nombre: 'ADO' },
 primeraplus: { tipo: 'imagen', nombre: 'Primera Plus' },
 autozone: { tipo: 'imagen', nombre: 'AutoZone' },
 paquetexpress: { tipo: 'imagen', nombre: 'Paquetexpress' },
 farmaciasgdl: { tipo: 'imagen', nombre: 'Farmacias Guadalajara' },
 timhortons: { tipo: 'imagen', nombre: 'Tim Hortons' },
 mcdonalds: { tipo: 'imagen', nombre: 'McDonald’s' },
 parrot: { tipo: 'imagen', nombre: 'Parrot' },
 fullgas: { tipo: 'imagen', nombre: 'FullGas' },
 lagas: { tipo: 'imagen', nombre: 'La Gas' },
 lbbo: { tipo: 'imagen', nombre: 'Los Bisquets Obregón' },
 elglobo: { tipo: 'imagen', nombre: 'El Globo' },
 aleatica: { tipo: 'imagen', nombre: 'Aleatica' },
 csv: { tipo: 'generico', nombre: 'CSV', icono: 'archivo' },
} as const satisfies Record<string, DefIntegracion>;

/** Ids con marca (o icono genérico propio) disponibles. */
export type IdIntegracion = keyof typeof INTEGRACIONES;
