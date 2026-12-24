import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { crearDbFalsa, type DbFalsa } from '@/lib/likida/peajes/db_falsa.test.util';
import { SUPERFICIE_PEAJES_RESTRINGIDA } from '@/lib/likida/peajes/superficie_perfil';
import { PESTANAS_PEAJES, VistaAgentePeajes, type PestanaPeajes } from './vista';

let db: DbFalsa;
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db.cliente }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
const { contarArchivosPorRevisar, listarArchivosIngesta } = await import('@/lib/likida/peajes/repo');

const accion = async () => null;
const pintar = (porRevisarCorreo?: number | null, pestanas: readonly PestanaPeajes[] = PESTANAS_PEAJES) => renderToStaticMarkup(
  <VistaAgentePeajes tab="conciliacion" pestanas={pestanas as never} sufijo="" desgloseId={null} archivos={0} porRevisarCorreo={porRevisarCorreo}
    cifras={{ importe: null, periodo: null, conciliadoPct: null, cobros: null, porRevisar: 0, reclamosAbiertos: 0, reclamosPorVencer: 0 }}
    conteos={{}} superficie={SUPERFICIE_PEAJES_RESTRINGIDA} colaTickets={0} subirDesglose={accion} ejecutarAhora={accion} importarDesglose={accion}>x</VistaAgentePeajes>,
);

describe('archivos de peajes llegados por correo y por revisar', () => {
  it('se ven en la pantalla principal con su enlace; en cero no estorban y sin lectura se dice', () => {
    expect(pintar(2)).toMatch(/2 archivos de peajes llegaron por correo[\s\S]*tab=catalogo&amp;sec=conexion/);
    expect(pintar(0)).not.toContain('llegaron por correo');
    expect(pintar(null)).toContain('No se pudo leer si hay archivos');
    // Quien no abre el catálogo ve el aviso, sin un enlace que lo rebote.
    expect(pintar(1, ['conciliacion'])).not.toContain('sec=conexion');
  });

  it('los que esperan revisión siempre están en la lista, aunque haya muchos más recientes', async () => {
    const fila = (i: number, estado: string) => ({ id: `a${i}`, tenant_id: 'T', nombre: `a${i}.csv`, estado, intentos: 0, bytes: 1, recibida_en: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() });
    db = crearDbFalsa({ peaje_ingesta_archivo: [fila(0, 'en_revision'), ...Array.from({ length: 40 }, (_, i) => fila(i + 1, 'procesada')), { ...fila(99, 'en_revision'), tenant_id: 'OTRA' }] });
    const l = await listarArchivosIngesta('T', 20);
    expect(l[0]).toMatchObject({ id: 'a0', estado: 'en_revision' });
    expect(l).toHaveLength(21);
    expect(await contarArchivosPorRevisar('T')).toBe(1);
    db.fallar('peaje_ingesta_archivo.select', 'caída');
    await expect(contarArchivosPorRevisar('T')).rejects.toThrow();
  });
});
