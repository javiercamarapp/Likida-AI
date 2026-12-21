import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('./acciones-control', () => ({
  accionEncenderEmision: vi.fn(), accionApagarEmision: vi.fn(), accionCambiarLimites: vi.fn(),
  accionDecidirLote: vi.fn(), accionPromoverPortal: vi.fn(), accionDevolverPortal: vi.fn(),
}));
vi.mock('./acciones-vinculacion', () => ({}));
vi.mock('../../../admin/ui/notificaciones', () => ({ useNotificar: () => ({ notificar: vi.fn() }) }));

const { VistaAgenteFacturas } = await import('./vista');

const noop = vi.fn();
const pintar = (o: { emite?: boolean; conCfdi?: number | null; disponible?: boolean } = {}) => renderToStaticMarkup(
  <VistaAgenteFacturas
    tickets={[]}
    extra={{ conCfdi: o.conCfdi === undefined ? 0 : o.conCfdi, emite: o.emite ?? false, emisionDisponible: o.disponible }}
    marcarFacturada={noop as never}
    portalesConAdaptador={[]}
    portales={[]}
    vinculosLeidos
    autorizarRelogin={noop as never}
    revocarRelogin={noop as never}
    control={{ control: { emisionReal: false, maxMontoTicket: 1500, maxTicketsLote: 5, maxTicketsDia: 20, maxMontoDia: 20000 }, lotes: [], portales: [], minimoParaAutonoma: 3, esDueno: true, flotaPintada: 'fp1.t-1.9999999999999.firma' }}
  />,
);

describe('VistaAgenteFacturas (v2)', () => {
  it('la emisión real se oculta hasta que Likida la activa para la flota; sin aviso ni rótulo de ensayo (Fase 4b)', () => {
    const oculta = pintar({ emite: false });
    expect(oculta).not.toContain('Encender la emisión real');
    expect(oculta).not.toContain('está en ensayo');
    expect(pintar({ emite: false, disponible: true })).toContain('Encender la emisión real');
    expect(pintar({ emite: true })).not.toContain('está en ensayo');
  });

  it('sin tickets: ningún monto inventado, sin tira de ceros ni tarjetas vacías de monitoreo', () => {
    const h = pintar();
    // Una tarjeta vacía no se pinta: la frase de arriba ya dice que no hay tickets.
    for (const vacia of ['Te toca a ti', 'La máquina se encarga', 'Incompletos', 'Lo que hizo solo']) expect(h).not.toContain(vacia);
    expect(h).toContain('Hoy no hay tickets sin CFDI');
    expect(h).not.toContain('rv-kpi__valor');
    expect(h).not.toContain('Ningún gasto sin factura');
  });

  it('el acumulado ilegible se dice, no se pinta como cero', () => {
    const h = pintar({ conCfdi: null });
    expect(h).toContain('No se pudo leer el acumulado');
  });
});
