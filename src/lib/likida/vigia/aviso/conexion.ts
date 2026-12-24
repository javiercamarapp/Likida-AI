// ═══════════════════════════════════════════════════════════════════════════
// ¿EL AVISO DE VIAJE SE ARMA SOLO? (CT-A345-03)
//
// `true` = el cron `/api/cron/vigia` pasa el puerto real (`puerto_cron.ts`) a `crearDepsVigia`, así que la pasada de avisos corre.
// `conexion.test.ts` ata esta bandera a la ruta: si alguien quita el puerto, esa prueba se pone roja hasta que la bandera baje.
//
// CONECTADO NO ES ENCENDIDO: en cada flota no se arma ni sale nada hasta que quien administra enciende sus llaves (`llaves.ts`).
// ═══════════════════════════════════════════════════════════════════════════

export const AVISO_AUTOMATICO_CONECTADO: boolean = true;
