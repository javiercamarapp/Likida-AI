import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VistaAgentePeajes } from './vista';
import { SUPERFICIE_PEAJES_COMPLETA } from '@/lib/likida/peajes/superficie_perfil';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

// FE-10 (auditoría 24): la cola del estado de cuenta se rotulaba con el tope de la lectura (200) como si fuera el total. La cifra sale del
// `.total` MEDIDO, y sin lectura nunca es un 0.
const accion = async () => null;
const pintar = (o: Partial<Parameters<typeof VistaAgentePeajes>[0]> = {}) => renderToStaticMarkup(
  <VistaAgentePeajes tab="conciliacion" pestanas={['conciliacion', 'excepciones']} sufijo="" desgloseId="d1" archivos={1}
    cifras={{ importe: 1500, periodo: null, conciliadoPct: 60, cobros: 10, porRevisar: 3, reclamosAbiertos: 2, reclamosPorVencer: 0 }}
    conteos={{ conciliacion: 4, excepciones: 3 }} superficie={SUPERFICIE_PEAJES_COMPLETA} colaTickets={1340}
    subirDesglose={accion} ejecutarAhora={accion} importarDesglose={accion} {...o}>contenido</VistaAgentePeajes>,
);

describe('Peajes: cifras medidas del encabezado', () => {
  it('la página pasa el total medido de la cola, no el largo de la muestra', () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- fuente del propio repo
    const src = readFileSync(join(process.cwd(), 'src/app/dashboard/agentes/peajes/page.tsx'), 'utf8');
    expect(src).toMatch(/colaTickets=\{[^}]*cola\??\.total/);
    expect(src).not.toMatch(/colaTickets=\{[^}]*\.length/);
  });
  it('sin lectura dice «sin dato»: ni 0 ni $0.00', () => {
    const html = pintar({ cifras: { importe: null, periodo: null, conciliadoPct: null, cobros: null, porRevisar: null, reclamosAbiertos: null, reclamosPorVencer: null } });
    expect(html.match(/sin dato/g)?.length).toBeGreaterThanOrEqual(4);
    expect(html).not.toContain('$0');
    expect(html).toContain('No se pudo leer qué cobros esperan revisión.');
  });
  it('las pestañas conservan archivo y tenant', () => {
    expect(pintar({ sufijo: '?tenant=t-9' })).toContain('/dashboard/agentes/peajes?tenant=t-9&amp;tab=excepciones&amp;desglose=d1');
  });
});
