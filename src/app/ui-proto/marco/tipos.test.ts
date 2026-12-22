import { describe, expect, it } from 'vitest';
import { nombreCorto } from './tipos';

describe('nombreCorto · el dock nombra el destino, no su posesivo', () => {
  it.each([
    ['Mis prospectos', 'Prospectos'], ['Mi cuenta', 'Cuenta'], ['My prospects', 'Prospects'],
    ['Tu turno', 'Turno'], ['Costo de IA', 'Costo'], ['Back-office', 'Back-office'], ['Mis', 'Mis'],
  ])('%s → %s', (largo, corto) => expect(nombreCorto(largo)).toBe(corto));
});
