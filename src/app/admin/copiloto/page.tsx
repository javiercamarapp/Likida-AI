import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import AgenteConversacion from '../../dashboard/chat/agente-conversacion';
import { getT } from '@/lib/i18n/servidor';
// El chrome de /admin no trae el CSS del chat (solo /dashboard lo importa en su layout).
import '../../ui-v2/graficas.css';
import '../../ui-v2/movimiento.css';
import '../../ui-v2/chat.css';

export const dynamic = 'force-dynamic';

/**
 * /admin/copiloto — la página del Copiloto del fundador (Fase 2 del blueprint). La puerta es doble a propósito: aquí `requireSuperadmin`
 * (esta página redirige) y otra vez en /api/admin/copiloto (una ruta /api no pasa por el layout y es su propia puerta). El componente es
 * el MISMO de «Pregúntale» en modo superadmin, cliente puro sin datos precargados: TODO dato llega por tools del endpoint — no
 * hay cifra que servir desde aquí que el copiloto no deba citar con fuente. Solo cruzan props serializables (modo y variante).
 */
export default async function PaginaCopiloto() {
  await requireSuperadmin();
  return (
    <main data-ui="v2" className="tema-neutro sk-legado rv-chat-pagina">
      <AgenteConversacion modo="superadmin" variante="pagina" />
    </main>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_agentes');
  return { title: t('copiloto.titulo') };
}
