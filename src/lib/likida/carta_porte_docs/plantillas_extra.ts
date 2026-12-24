// Las plantillas CSV de clientes y de distancias. Aparte y sin dependencias de base: la pantalla del catálogo (cliente) las arma para descargar.
import { filaCsvSegura } from '@/lib/csv_seguro';

/** El nombre de la fila de ejemplo: si alguien la deja en el archivo, no debe crear un cliente. */
export const CLIENTE_DE_EJEMPLO = 'Cliente de ejemplo';

const csv = (columnas: readonly string[], ejemplo: readonly string[]): string => `\uFEFF${filaCsvSegura(columnas)}\r\n${filaCsvSegura(ejemplo)}\r\n`;

export const COLUMNAS_CLIENTE = ['nombre', 'rfc', 'correo', 'numero_interno'] as const;
export const plantillaClientesCsv = (): string => csv(COLUMNAS_CLIENTE, [CLIENTE_DE_EJEMPLO, 'XAXX010101000', 'embarques@cliente.example', '10001']); // grep-limpio:ok

export const COLUMNAS_DISTANCIA = ['cliente', 'tipo', 'origen', 'destino', 'km'] as const;
/** El CSV vacío: encabezado + UNA fila sintética (su cliente no existe: hay que cambiarla). */
export const plantillaDistanciasCsv = (): string => csv(COLUMNAS_DISTANCIA, [CLIENTE_DE_EJEMPLO, 'cp', '00000', '00001', '100']);
