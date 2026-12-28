/* eslint-disable security/detect-non-literal-fs-filename -- lee fuentes del propio repo con rutas fijas */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { resto } from '@/lib/i18n/es/resto';

// El texto de pantalla vive en el diccionario es: se busca la clave cuyo valor es el rótulo.
const claveDe = (texto: string): string => Object.entries(resto).find(([, v]) => v === texto)?.[0] ?? '';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 24 · H12 (resuelto en L3 con el Drawer del motor único; reubicado en L5 al partir `chat.tsx` en `chat/*`) — el cajón
// de «Historial» del chat medía 352 px FIJOS también en un teléfono: con el panel abierto, en una pantalla de 375 px esos 352 px se
// comían casi todo el ancho y dejaban el chat comprimido a unos pocos píxeles.
//
// Los componentes son client components con hooks de Next y efectos con `fetch`: montarlos de verdad en esta suite exige simular todo ese
// entorno para probar una sola clase CSS. Se prueba la FUENTE directamente (como hace el informe de auditoría para FE-1): desde el
// 28-dic-2026 el historial es el Drawer del motor único en todos los anchos (como en Atiende), sin columna propia.
// ═══════════════════════════════════════════════════════════════════════════

const leer = (rel: string) => readFileSync(path.join(__dirname, rel), 'utf8');
const historial = leer('chat/historial.tsx');
const css = readFileSync(path.join(__dirname, '../ui-proto/chat.css'), 'utf8');

describe('chat: el historial es el Drawer del motor único (L3)', () => {
  it('en todos los anchos monta el cajón (que usa el Drawer del motor) con su estado y su cierre; ninguna cortina fixed ni columna a mano', () => {
    expect(historial).toMatch(new RegExp(`<Cajon abierto=\\{abierto\\} alCerrar=\\{onCerrar\\} titulo=\\{t\\('${claveDe('Historial')}'\\)\\}>`));
    expect(historial).not.toMatch(/max-lg:!fixed|max-lg:z-40|fixed inset-0/);
    expect(historial.match(/function CuerpoHistorial/g)?.length).toBe(1);
    expect(css).not.toMatch(/\.rv-chat__hist(?:\[|\s*\{)/);
  });

  it('el ancho flotante de escritorio no llega al teléfono: ahí el cajón llena la pantalla', () => {
    expect(css).toMatch(/@media \(min-width: 768px\) \{\s*\.sk-app \.rv-ov\.rv-ov--drawer:has\(\.rv-historial\) \{[^}]*width: min\(400px/);
  });
});

describe('chat: CSP — cero `style=` en los componentes del chat', () => {
  it.each(['chat-flota', 'agente-conversacion', 'tarjeta-accion', 'composer', 'historial', 'mensajes', 'bloques', 'traza', 'trazo', 'sugerencias', 'marca'])('%s.tsx no usa style=', (n) => {
    expect(leer(`chat/${n}.tsx`)).not.toMatch(/\bstyle=\{/);
  });
});
