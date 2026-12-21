import { describe, expect, it } from 'vitest';
import { fraseDocumentos } from './frase';
import { dinero as dineroEn } from '@/lib/i18n/en/dinero';
import { dinero as dineroEs } from '@/lib/i18n/es/dinero';
import { crearTraductor } from '@/lib/i18n/traducir';

const tEn = crearTraductor('en', dineroEn as never, dineroEs as never).t as never;

describe('fraseDocumentos', () => {
  it('con pendientes: por revisar y fallidos sobre lo recibido en la ventana', () => {
    expect(fraseDocumentos({ recibidos: 40, porRevisar: 3, fallidos: 2 })).toBe('Hay 3 documentos por revisar y 2 documentos que no se pudieron leer de 40 recibidos en 90 días.');
    expect(fraseDocumentos({ recibidos: 1, porRevisar: 1, fallidos: 0 })).toBe('Hay 1 documento por revisar de 1 recibido en 90 días.');
  });

  it('nada pendiente: «nada por revisar» (se midió)', () => {
    expect(fraseDocumentos({ recibidos: 12, porRevisar: 0, fallidos: 0 })).toBe('Nada por revisar de 12 recibidos en 90 días.');
  });

  it('sin documentos lo dice; sin lectura no escribe 0', () => {
    expect(fraseDocumentos({ recibidos: 0, porRevisar: 0, fallidos: 0 })).toBe('No llegó ningún documento en los últimos 90 días.');
    expect(fraseDocumentos(null)).toBe('No se pudieron leer los documentos de tus clientes.');
  });

  it('en inglés', () => {
    expect(fraseDocumentos({ recibidos: 10, porRevisar: 2, fallidos: 0 }, 'en', tEn)).toBe('There are 2 documents to review out of 10 received in 90 days.');
  });
});
