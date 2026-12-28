// Líneas base MEDIDAS de las guardas de /admin (Fase 0, K3). Solo pueden BAJAR: al arreglar un archivo se borra o se reduce su línea.
// Regenerar para bajar: GENERAR_BASE_GUARDAS_ADMIN=1 npx vitest run src/app/admin/guardas/generar_base.test.ts

/** una_barra_de_pestanas: barras de pestañas propias distintas de la pieza Pestanas de ui-proto. */
export const BASE_PESTANAS_PROPIAS: Record<string, number> = {};

/** admin_encabezados_contrato: un MarcoPagina por pantalla, sin BarraPagina, sin h1 propio, apoyo <= 140. */
export const BASE_BARRA_PAGINA: Record<string, number> = {};
export const BASE_H1_PROPIO: Record<string, number> = {};
export const BASE_APOYO_LARGO: Record<string, number> = {};
export const BASE_MARCOS_MULTIPLES: Record<string, number> = {};
/** Pantallas (carpetas con page.tsx) que todavía no usan MarcoPagina. */
export const BASE_SIN_MARCO: string[] = [
  'app/admin/copiloto', // por diseño (28-dic-2026): la conversación flota sin encabezado de página; su único h1 va en la portada del chat
];

/** admin_paginas_en_menu: direcciones estáticas que ninguna entrada ni pestaña de rutas.ts cubre. */
export const BASE_PAGINAS_FUERA_DEL_MENU: string[] = [

];

/** sin_emojis_en_producto: emoji por archivo (src/app y src/lib, sin pruebas). */
export const BASE_EMOJIS: Record<string, number> = {
  'app/api/demo/route.ts': 1,
  'app/api/export/jornada/route.ts': 1,
  'app/api/export/poliza/route.ts': 1,
  'app/api/webhook/whatsapp/route.ts': 4,
  'app/aviso/prospectos/page.tsx': 2,
  'app/privacidad/page.tsx': 4,
  'app/terminos/page.tsx': 8,
  'lib/admin/calidad.ts': 2,
  'lib/admin/qa-motor.ts': 9,
  'lib/admin/qa-tipos.ts': 3,
  'lib/agents/copiloto-acciones.ts': 2,
  'lib/agents/copiloto-tools.ts': 1,
  'lib/agents/copiloto.ts': 2,
  'lib/agents/prompts.ts': 2,
  'lib/correo/logo.ts': 1,
  'lib/likida/acuse_ticket.ts': 8,
  'lib/likida/admin_comandos_wa.ts': 12,
  'lib/likida/agentes/backoffice.ts': 1,
  'lib/likida/agentes/cobranza_gasto_pura.ts': 2,
  'lib/likida/agentes/cobranza_pura.ts': 1,
  'lib/likida/agentes/direccion.ts': 3,
  'lib/likida/agentes/leads.ts': 1,
  'lib/likida/asignar_wa.ts': 4,
  'lib/likida/asistencia_camara.ts': 9,
  'lib/likida/asistencia_coordinacion.ts': 14,
  'lib/likida/asistencia_escalamiento.ts': 8,
  'lib/likida/asistencia_proveedor.ts': 6,
  'lib/likida/asistencia_wa.ts': 36,
  'lib/likida/avisar_cierre.ts': 1,
  'lib/likida/briefing_inicio_wa.ts': 6,
  'lib/likida/carta_porte_docs/avisos_documento_correo.ts': 2,
  'lib/likida/carta_porte_docs/rotulos.ts': 1,
  'lib/likida/carta_porte_docs/whatsapp.ts': 9,
  'lib/likida/carta_porte_docs/worker.ts': 3,
  'lib/likida/carta_porte_wa.ts': 6,
  'lib/likida/cierre_aviso.ts': 1,
  'lib/likida/conductor/alertas_estadia.ts': 5,
  'lib/likida/conductor/asignacion.ts': 9,
  'lib/likida/conductor/atender.ts': 48,
  'lib/likida/conductor/deteccion_parada.ts': 6,
  'lib/likida/conductor/documentos_cierre.ts': 6,
  'lib/likida/conductor/evidencia.ts': 6,
  'lib/likida/conductor/gastos_etc.ts': 8,
  'lib/likida/conductor/guardia_seguridad.ts': 1,
  'lib/likida/conductor/memoria.fixture.ts': 1,
  'lib/likida/conductor/mensajes.ts': 41,
  'lib/likida/conductor/patio_entrega.ts': 10,
  'lib/likida/conductor/repo_validacion.ts': 2,
  'lib/likida/conductor/reporte_llegada.ts': 5,
  'lib/likida/conductor/resultado_descarga.ts': 6,
  'lib/likida/conectores/eventos_seguridad.ts': 2,
  'lib/likida/conectores/sincronizar_eventos.ts': 2,
  'lib/likida/config.ts': 5,
  'lib/likida/consulta_chofer.ts': 1,
  'lib/likida/contabilidad/catalogo.ts': 2,
  'lib/likida/conv.ts': 3,
  'lib/likida/convenios/mensajes.ts': 1,
  'lib/likida/costos.ts': 1,
  'lib/likida/cuadre/estado_afirmado.ts': 4,
  'lib/likida/cuadre/guardia.ts': 2,
  'lib/likida/cuadre/resumen.ts': 3,
  'lib/likida/despacho_wa.ts': 4,
  'lib/likida/direccion/reportes.ts': 9,
  'lib/likida/escalar_viaje.ts': 1,
  'lib/likida/facturacion/adaptadores/guion.ts': 1,
  'lib/likida/facturacion/adaptadores/portales.ts': 16,
  'lib/likida/facturacion/avisar.ts': 2,
  'lib/likida/facturacion/comercios.ts': 40,
  'lib/likida/facturacion/enrutar.ts': 2,
  'lib/likida/gasto_correccion.ts': 1,
  'lib/likida/informes_wa.ts': 5,
  'lib/likida/inicio_viaje.ts': 14,
  'lib/likida/intake/huerfanos.ts': 8,
  'lib/likida/intake/pedir_fecha.ts': 2,
  'lib/likida/intake/rafaga.ts': 16,
  'lib/likida/jornada/wa.ts': 18,
  'lib/likida/liquidacion_externa/acuse.ts': 6,
  'lib/likida/liquidacion_externa/aviso_no_coincide.ts': 1,
  'lib/likida/normas/corpus_texto.ts': 3,
  'lib/likida/normas/corpus.ts': 1,
  'lib/likida/oficina_wa.ts': 3,
  'lib/likida/peajes/aviso_atipicos.ts': 1,
  'lib/likida/peajes/aviso_oficina.ts': 1,
  'lib/likida/peajes/aviso_plazo.ts': 2,
  'lib/likida/peajes/recordatorio_archivo.ts': 1,
  'lib/likida/peajes/reporte_discrepancia.ts': 1,
  'lib/likida/pod_wa.ts': 3,
  'lib/likida/privacidad.ts': 5,
  'lib/likida/processor.ts': 115,
  'lib/likida/reglas/vigilante.ts': 1,
  'lib/likida/relojes_legales.ts': 4,
  'lib/likida/sat_descarga/peaje_cierre.ts': 2,
  'lib/likida/talacha_wa.ts': 22,
  'lib/likida/voz_transcrita.ts': 3,
  'lib/llm/models.ts': 3,
  'lib/llm/openrouter.ts': 1,
  'lib/marca/logo.ts': 1,
  'lib/meta/client.ts': 1,
};
