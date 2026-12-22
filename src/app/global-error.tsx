'use client';

import { useEffect } from 'react';
import { errores as t } from '@/lib/i18n/es/errores';
import { useRecuperacionChunk } from './ui-v2/componentes/recuperar-chunk';

// ═══════════════════════════════════════════════════════════════════════════
// LA ÚLTIMA RED: un fallo en el layout raíz.
//
// `dashboard/error.tsx` solo atrapa lo que pasa DENTRO del segmento. Si truena el layout raíz —o cualquier superficie fuera del
// panel— no hay boundary y Next serviría su pantalla por defecto: fondo blanco, en inglés y sin salida (auditoría 5, operabilidad).
//
// Este archivo REEMPLAZA el <html> entero, así que va con sus propias etiquetas y sin depender de nada del layout que acaba de fallar:
// ni `globals.css` ni las fuentes tienen por qué haber llegado. Por eso los estilos van en línea y los colores son literales: los mismos
// del prototipo (`ui-proto/proto.css`: fondo gris claro, una tarjeta blanca, botones de píldora) y Urbanist con su propio `@font-face`
// apuntando al asset estático (si no llega, cae a la fuente del sistema). El logo va como <img>. Reusa la recuperación de
// ChunkLoadError del resto de las pantallas de error.
//
// Lo que sí conserva es lo único que importa a las 3 a.m.: el `digest` en pantalla (seleccionable) y una línea en el log con ese
// mismo digest. Nunca pinta `error.message`.
// ═══════════════════════════════════════════════════════════════════════════
const BG = '#f6f6f7', SUPERFICIE = '#ffffff', TINTA = '#0e0e10', GRIS = '#5a5a61', LINEA = '#e6e6e8';
const SANS = 'Urbanist, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif';
const FUENTE = "@font-face{font-family:'Urbanist';src:url('/fonts/urbanist-var.woff2') format('woff2');font-weight:100 900;font-display:swap}";
const BOTON: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 99, minHeight: 44,
  padding: '0 18px', fontFamily: SANS, fontSize: 14, fontWeight: 650, border: '1px solid transparent', cursor: 'pointer', textDecoration: 'none',
};

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { chunk, reintentar } = useRecuperacionChunk(error, reset);

  useEffect(() => {
    void import('@/lib/logger').then(({ logger }) => logger.error('app.global_error', { digest: error.digest ?? 'sin-digest', err: error.name }));
  }, [error]);

  return (
    <html lang="es">
      <body style={{ margin: 0, minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 24, padding: '28px 16px', boxSizing: 'border-box', background: BG, color: TINTA, colorScheme: 'light', fontFamily: SANS, fontSize: 14, lineHeight: 1.45 }}>
        <style>{FUENTE}</style>
        <header style={{ width: '100%', maxWidth: 720 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/likida-logo-horizontal-positivo.svg" alt="Likida" style={{ height: 26, width: 'auto', display: 'block' }} />
        </header>

        <main style={{ flex: 1, display: 'flex', alignItems: 'center', width: '100%', maxWidth: 480 }}>
          <div role="alert" style={{ boxSizing: 'border-box', width: '100%', padding: 28, border: `1px solid ${LINEA}`, borderRadius: 20, background: SUPERFICIE }}>
            <p style={{ margin: 0, fontSize: 12.5, color: GRIS }}>{t['raiz.rotulo']}</p>
            <h1 style={{ margin: '6px 0 0', fontSize: 26, fontWeight: 600, lineHeight: 1.2, letterSpacing: '-0.4px' }}>
              {chunk ? t['chunk.titulo'] : t['raiz.titulo']}
            </h1>
            <p style={{ margin: '10px 0 0', color: GRIS }}>
              {chunk ? t['chunk.apoyo'] : t['raiz.apoyo']}
            </p>
            <div style={{ marginTop: 22, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <button type="button" onClick={reintentar} style={{ ...BOTON, background: TINTA, color: SUPERFICIE }}>
                {chunk ? t['accion.recargar'] : t['accion.reintentar']}
              </button>
              {/* `<a>` y no `<Link>` a propósito: lo que falló es el layout raíz, así que una navegación suave vuelve a entrar al mismo
                  árbol roto. Aquí hace falta una recarga completa del documento. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/" style={{ ...BOTON, background: SUPERFICIE, borderColor: LINEA, color: TINTA }}>{t['accion.inicio']}</a>
            </div>
            {error.digest && (
              <p style={{ margin: '20px 0 0', fontSize: 12.5, color: GRIS, userSelect: 'all' }}>
                {t['codigo.rotulo']}: <span style={{ fontVariantNumeric: 'tabular-nums' }}>{error.digest}</span>
              </p>
            )}
          </div>
        </main>

        <footer style={{ fontSize: 12.5, color: GRIS, textAlign: 'center' }}>
          <p style={{ margin: 0 }}>{t['raiz.pie']}</p>
        </footer>
      </body>
    </html>
  );
}
