'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Icono } from '../ui-proto/iconos';
import { useT } from '@/lib/i18n/proveedor';
import { admin_inicio as admin_inicioEs } from '@/lib/i18n/es/admin_inicio';
import AgenteConversacion from '../dashboard/chat/agente-conversacion';
// El chrome de /admin no trae el CSS del chat (solo /dashboard lo importa en su layout); el panel vive en TODAS las pantallas de /admin.
import '../ui-proto/chat.css';

// ═══════════════════════════════════════════════════════════════════════════
// EL PANEL LATERAL PERSISTENTE DEL COPILOTO — diseño §6: "las dos, y no es indecisión". La página (/admin/copiloto) es para sesiones
// largas; este panel es para preguntar «¿por qué subió esto?» SIN perder la pantalla que lo muestra. ⌘J lo abre y lo cierra sobre
// cualquier pantalla de /admin (⌘K → "Abrir el copiloto" hace lo mismo, vía el evento `likida:abrir-copiloto`).
//
// Envuelve el MISMO componente que «Pregúntale» (`AgenteConversacion`, modo superadmin, variante panel). VIVE EN EL CHROME y no
// en una página: el layout de /admin persiste entre navegaciones del cliente, así que la conversación SOBREVIVE al cambiar de pantalla —
// cerrado es ancho 0, no desmonte. Es puro dibujo: la puerta real es /api/admin/copiloto, que re-chequea superadmin en cada llamada (y el
// panel no pide nada a la red hasta que se usa: la lista del historial se carga al abrirlo).
// ═══════════════════════════════════════════════════════════════════════════

export default function CopilotoPanel() {
  const { t } = useT('admin_inicio', admin_inicioEs);
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // ⌘J / ⌃J — el patrón de atajos del palette (command-palette.tsx).
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAbierto((a) => !a);
      }
    }
    function onAbrir() { setAbierto(true); }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('likida:abrir-copiloto', onAbrir);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('likida:abrir-copiloto', onAbrir);
    };
  }, []);

  return (
    // `sk-capa`: los tokens del prototipo, aunque el marco monte este panel dentro de una envoltura de la interfaz anterior.
    <aside aria-label={t('raiz7.copiloto_aria')} className="sk-capa rv-copiloto-panel" data-abierto={abierto} inert={!abierto}>
      <div className="rv-copiloto-panel__caja">
        <div className="rv-copiloto-panel__cab">
          <strong>{t('raiz7.copiloto_titulo')}</strong>
          <kbd>⌘J</kbd>
          <span className="rv-copiloto-panel__esp" />
          <Link href="/admin/copiloto" title={t('raiz7.copiloto_abrir_completa')} aria-label={t('raiz7.copiloto_abrir_completa')} className="icon-btn rv-copiloto-panel__btn">
            <Icono nombre="arrow" />
          </Link>
          <button type="button" onClick={() => setAbierto(false)} title={t('raiz7.copiloto_cerrar')} aria-label={t('raiz7.copiloto_cerrar_aria')} className="icon-btn rv-copiloto-panel__btn">
            <Icono nombre="x" />
          </button>
        </div>
        <div className="rv-copiloto-panel__cuerpo">
          <AgenteConversacion modo="superadmin" variante="panel" marca="simbolo" />
        </div>
      </div>
    </aside>
  );
}
