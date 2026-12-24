// El aviso de una emergencia al jefe o al dueño, con respaldo de PLANTILLA.
//
// Los botones y el texto son mensajes libres: si quien debe enterarse lleva más de 24 h sin escribir, Meta no los entrega. Las dos
// plantillas de siniestro existían en el catálogo y nadie las mandaba, así que en ese caso la alerta simplemente no llegaba.
// `esRespuesta`: sin dato de la ventana el mensaje COMPLETO va primero (trae el botón «Ya lo atiendo» y la lista de proveedores, que
// la plantilla no tiene); si Meta lo rechaza por ventana, o lo reporta después como no entregado, sale la plantilla.
import type { BotonAcuse } from '@/lib/meta/client';
import { enviarConFallback, type ResultadoEnvioConFallback } from '@/lib/meta/enviar_con_fallback';
import { opcionesDeEnvio } from '@/lib/meta/plantillas_catalogo';

export type PlantillaEmergencia = 'siniestro_reportado_v1' | 'siniestro_sin_atender_v1';

const TIPO_LEGIBLE: Readonly<Record<string, string>> = {
  siniestro: 'siniestro',
  robo: 'robo o violencia (no le marques al operador)',
  emergencia_medica: 'emergencia médica',
  varado: 'unidad varada',
  bloqueo: 'bloqueo en la vía',
};

/** El tipo de incidencia como se lee en la plantilla. El robo lleva su advertencia: la plantilla no tiene dónde más decirla. */
export function tipoParaPlantilla(tipo: string, hayLesionados: boolean): string {
  return `${TIPO_LEGIBLE[tipo] ?? tipo.replace(/_/g, ' ')}${hayLesionados ? ', con LESIONADOS' : ''}`;
}

export async function enviarAvisoEmergencia(telefono: string, a: {
  tenantId: string; contexto: string; texto: string; botones: BotonAcuse[];
  plantilla: PlantillaEmergencia; parametros: [string, string, string]; ahora?: Date;
}): Promise<ResultadoEnvioConFallback> {
  return enviarConFallback(telefono, {
    texto: a.texto, botones: a.botones, contexto: a.contexto, tenantId: a.tenantId, ahora: a.ahora, esRespuesta: true,
    plantilla: { nombre: a.plantilla, ...opcionesDeEnvio(a.plantilla, { cuerpo: a.parametros }) },
  });
}
