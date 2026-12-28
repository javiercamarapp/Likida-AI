import { MarcaIntegracion, type MarcaId } from '@/app/ui-v2/componentes/marca-integracion';

// ═══════════════════════════════════════════════════════════════════════════
// LOGOS OFICIALES. `LogoMarca` es la placa: el original de la marca en un recuadro blanco con la curva de las placas de Likida. `marcaDe` reconoce la
// marca por su nombre escrito; si no la conoce devuelve null y quien pinta decide (nunca se inventa un logo). Siempre decorativo: el nombre va al lado.
// ═══════════════════════════════════════════════════════════════════════════

/** De lo específico a lo general: «OXXO Gas» antes que «OXXO», «CONTPAQi» antes que cualquier otra. */
const RECONOCER: ReadonlyArray<readonly [RegExp, MarcaId]> = [
  [/whats ?app/i, 'whatsapp'], [/outlook|microsoft 365/i, 'outlook'], [/gmail/i, 'gmail'], [/excel|\bxlsx\b/i, 'excel'],
  [/google calendar/i, 'googlecalendar'], [/google maps/i, 'googlemaps'], [/gemini/i, 'gemini'], [/claude|anthropic/i, 'claude'],
  [/openrouter/i, 'openrouter'], [/chatgpt|openai|\bgpt-/i, 'openai'], [/deepseek/i, 'deepseek'],
  [/wialon/i, 'wialon'], [/samsara/i, 'samsara'], [/geotab/i, 'geotab'], [/navixy/i, 'navixy'], [/omnitracs/i, 'omnitracs'],
  [/\biave\b|capufe/i, 'iave'], [/tag pase|^pase$/i, 'pase'], [/telev[ií]a/i, 'televia'], [/edenred|ticket ?car/i, 'edenred'], [/efectivale/i, 'efectivale'],
  [/s[ií] ?vale/i, 'sivale'], [/pluxee/i, 'pluxee'], [/powergas/i, 'powergas'],
  [/contpaq/i, 'contpaqi'], [/aspel/i, 'aspel'], [/\bsap\b/i, 'sap'], [/odoo/i, 'odoo'], [/oracle/i, 'oracle'],
  [/facturapi/i, 'facturapi'], [/^sw$|sw sapien/i, 'sw'], [/\bsat\b/i, 'sat'], [/stripe/i, 'stripe'], [/cal\.com/i, 'calcom'],
  [/supabase/i, 'supabase'], [/resend/i, 'resend'], [/sentry/i, 'sentry'], [/vercel/i, 'vercel'], [/upstash/i, 'upstash'], [/cloudflare|turnstile/i, 'cloudflare'], [/\bmeta\b(?! \/)/i, 'meta'],
  [/controlnet|facturagas|facturaci[oó]nestacion|zetus|mefacturo|libramientos/i, 'generico'],
  [/oxxo gas/i, 'oxxogas'], [/oxxo/i, 'oxxo'], [/walmart/i, 'walmart'], [/costco/i, 'costco'], [/home depot/i, 'homedepot'], [/office depot/i, 'officedepot'],
  [/g500/i, 'g500'], [/petro[ -]?(7|seven)/i, 'petro7'], [/\bbp\b/i, 'bp'], [/mobil\b/i, 'mobil'], [/shell/i, 'shell'], [/hidrosina/i, 'hidrosina'], [/circle ?k/i, 'circlek'],
  [/pemex/i, 'pemex'], [/^ado\b/i, 'ado'], [/primera plus/i, 'primeraplus'], [/autozone/i, 'autozone'], [/paquete? ?xpress/i, 'paquetexpress'],
  [/farmacias guadalajara/i, 'farmaciasgdl'], [/tim hortons/i, 'timhortons'], [/mcdonald/i, 'mcdonalds'], [/^parrot\b/i, 'parrot'], [/fullgas/i, 'fullgas'],
  [/^la gas\b/i, 'lagas'], [/bisquets/i, 'lbbo'], [/^el globo\b/i, 'elglobo'], [/aleatica/i, 'aleatica'], [/google/i, 'google'],
];

/** La marca que nombra ese texto, o `null` si no la conocemos. */
export function marcaDe(texto: string | null | undefined): MarcaId | null {
  const m = texto ? RECONOCER.find(([re]) => re.test(texto))?.[1] ?? null : null;
  return m === 'generico' ? null : m;
}

/** `s` 24 (renglón de tabla) · `m` 34 (lista, igual que `.li .ico`) · `g` 42 (cabeza de tarjeta). */
export type TamLogo = 's' | 'm' | 'g';
const LADO: Record<TamLogo, number> = { s: 24, m: 34, g: 42 };

export function LogoMarca({ id, tam = 's' }: { id: MarcaId; tam?: TamLogo }) {
  return <span className="logo-m" data-tam={tam} aria-hidden="true"><MarcaIntegracion id={id} tam={LADO[tam]} /></span>;
}

/** Varias marcas en una sola placa (hasta cuatro, en cuadrícula): con qué se conecta una fuente que admite más de un sistema. */
export function LogosMarca({ ids, tam = 'g' }: { ids: readonly MarcaId[]; tam?: TamLogo }) {
  if (ids.length === 1) return <LogoMarca id={ids[0]!} tam={tam} />;
  return <span className="logo-m logo-m--varios" data-tam={tam} data-n={ids.length} aria-hidden="true">{ids.slice(0, 4).map((id) => <MarcaIntegracion key={id} id={id} tam={LADO[tam] / 2 - 5} />)}</span>;
}

/** El nombre de un servicio con su logo delante; sin marca conocida, solo el nombre. */
export function ConLogo({ nombre, children, tam }: { nombre: string; children?: React.ReactNode; tam?: TamLogo }) {
  const id = marcaDe(nombre);
  return id ? <span className="con-logo"><LogoMarca id={id} tam={tam} /><span>{children ?? nombre}</span></span> : <>{children ?? nombre}</>;
}
