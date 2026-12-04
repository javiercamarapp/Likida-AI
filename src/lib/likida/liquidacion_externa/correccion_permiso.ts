import { puedeAdministrar } from '@/lib/auth/permisos';

/**
 * F37 (escaneo 2-dic-2026): `correccion` es una DECISIÓN de quien administra. Sustituye por `<clave>-R<n>` una bitácora ya recibida y
 * hace que el operador y RH reciban un aviso «CORRECCIÓN» que invalida el anterior. `abrir(req, 'administracion')` también deja pasar
 * a la llave de solo ingesta (`ingesta_liquidaciones`, la del TMS: su rol sintético es `llave:ingesta_liquidaciones`) porque esa área
 * abre esta ruta para CREAR desgloses; con una llave filtrada, quien la tuviera podía reescribir lo ya entregado.
 * Lista POSITIVA, no negativa: corrige la llave de área `administracion` y la sesión de quien administra (`puedeAdministrar`); un
 * rol que no se reconoce no corrige (falla cerrado). La llave de ingesta no pierde nada del flujo normal: reenviar la misma bitácora
 * con otro contenido sigue dejando la excepción `correccion_pendiente`, que una persona decide.
 */
export function puedeMandarCorreccion(rol: string): boolean {
  return rol === 'llave:administracion' || puedeAdministrar(rol);
}

/** F37: el cuerpo del 403 `sin_permiso`. Vive aquí y no en la ruta: la deuda de texto suelto de `src/app` solo baja (i18n_deuda). */
export const MENSAJE_CORRECCION_SIN_PERMISO =
  'Esta llave no puede mandar una corrección: la corrección de un desglose ya recibido la decide quien administra. Manda el desglose sin `correccion` (si ya existía con otro contenido queda como `correccion_pendiente` para que una persona decida) o usa una llave de área administración.';
