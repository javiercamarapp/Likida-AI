import { describe, it, expect } from 'vitest';
import { pestanasPerfil } from './pestanas';
import type { TResto } from '@/lib/i18n/resto_tr';

const t = ((k: string) => k) as unknown as TResto;
const rutas = (rol: string, perfil: 'cinco_agentes' | null) => pestanasPerfil(t, rol, '', '/dashboard/mi-perfil', perfil).map((p) => p.href);

describe('pestanasPerfil', () => {
  it('sin perfil, el dueño ve las cuatro', () => {
    expect(rutas('flota_admin', null)).toEqual(['/dashboard/mi-perfil', '/dashboard/notificaciones', '/dashboard/reglas', '/dashboard/arco']);
  });
  it('con el perfil restringido no se ofrece «Mis reglas»: esa pantalla rebota a Inicio', () => {
    expect(rutas('flota_admin', 'cinco_agentes')).toEqual(['/dashboard/mi-perfil', '/dashboard/notificaciones', '/dashboard/arco']);
  });
});
