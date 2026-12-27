import { describe, expect, it } from 'vitest';
import { plantillaDeCatalogo } from '@/lib/meta/plantillas_catalogo';
import { CONFIG_CONDUCTOR_DEFAULT } from './config';
import { FUNCIONES_FASE2 } from './config_forma';
import { PLANTILLAS_FASE2, requisitosFase2 } from './fase2_requisitos';

const config = { ...CONFIG_CONDUCTOR_DEFAULT };
const TODAS = Object.values(PLANTILLAS_FASE2).flat();

describe('requisitosFase2', () => {
  it('solo nombra plantillas del catálogo', () => {
    for (const n of TODAS) expect(plantillaDeCatalogo(n), n).toBeDefined();
  });
  it('hoy: ninguna función espera una plantilla; si a una le falta la suya, la nombra', () => {
    const conPlantillaPendiente = (aprobadas?: readonly string[]) => {
      const r = requisitosFase2({ config, patios: 2, documentos: 2, aprobadas });
      return FUNCIONES_FASE2.filter((f) => r[f]?.includes('plantilla'));
    };
    expect(conPlantillaPendiente()).toEqual([]);
    expect(conPlantillaPendiente(TODAS.filter((n) => n !== 'conductor_rampa_descarga_v1'))).toEqual(['reporteLlegadaActivo']);
  });
  it('dice qué falta: patios, documentos y umbral; con todo cargado no queda nada', () => {
    expect(requisitosFase2({ config, patios: 0, documentos: 0, aprobadas: TODAS })).toEqual({
      patioEntregaActivo: ['patios'], pedirDocumentosCierreActivo: ['documentos'], estadiaDescargaInteractiva: ['umbral_descarga'],
    });
    expect(requisitosFase2({ config: { ...config, estadiaDescargaMinPorCliente: { a: 240 } }, patios: 1, documentos: 1, aprobadas: TODAS })).toEqual({});
  });
  it('lo que no se pudo leer (null) no se afirma como faltante', () => {
    const r = requisitosFase2({ config, patios: null, documentos: null, aprobadas: TODAS });
    expect(r.patioEntregaActivo).toBeUndefined();
    expect(r.pedirDocumentosCierreActivo).toBeUndefined();
  });
});
