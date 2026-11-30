import { describe, expect, it, vi } from 'vitest';

// C39 / H20-03 (auditoría 30-nov): el hash del examen del analista cubre TAMBIÉN el prompt de la flota con perfil
// `cinco_agentes`. Si solo cambia ese texto, el hash cambia y el panel acusa drift (re-examinar antes de desplegar).

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
let textoPerfil = 'perfil v1';
vi.mock('@/lib/agents/prompts', () => ({
  getSystemPrompt: (_k: string, ctx: { perfil?: string | null }) => (ctx.perfil === 'cinco_agentes' ? textoPerfil : 'general'),
}));

const { promptHashActual } = await import('./evals');

describe('promptHashActual del analista y el perfil', () => {
  it('cambiar solo el prompt con perfil cambia el hash', () => {
    const antes = promptHashActual('analista');
    textoPerfil = 'perfil v2';
    expect(promptHashActual('analista')).not.toBe(antes);
  });
});
