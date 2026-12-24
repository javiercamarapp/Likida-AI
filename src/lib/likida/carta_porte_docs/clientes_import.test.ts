import { describe, expect, it, vi } from 'vitest';
import { importarClientes, planificarClientes, type ClienteActual, type PuertoClientes } from './clientes_import';
import { plantillaClientesCsv } from './plantillas_extra';

const T = 'tenant-a';
const RFC_1 = 'XAXX010101000'; // grep-limpio:ok
const uno: ClienteActual = { id: 'c1', nombre: 'Cliente Uno', rfc: RFC_1, correo: 'uno@cliente.example', numeroInterno: '100' };
const dos: ClienteActual = { id: 'c2', nombre: 'Cliente Dos', rfc: null, correo: null, numeroInterno: null };
const filas = (...f: string[]): string[][] => [['nombre', 'rfc', 'correo', 'numero_interno'], ...f.map((x) => x.split(','))];
const bytes = (t: string): Uint8Array => new TextEncoder().encode(t);
const puerto = (actuales: ClienteActual[] = [uno, dos]) => ({ actuales: vi.fn(async () => actuales), crear: vi.fn(async () => {}), cambiar: vi.fn(async () => {}) }) satisfies PuertoClientes;

describe('planificarClientes', () => {
  it('reconoce al que ya existe por RFC o por nombre, y solo marca lo que de verdad cambia', () => {
    const p = planificarClientes(filas(`Cliente Uno Renombrado,${RFC_1},,`, 'cliente dos,,dos@cliente.example,200', 'Cliente Tres,,,300'), [uno, dos]);
    expect(p).toMatchObject({ ok: true, errores: [], sinCambio: 0 });
    if (!p.ok) return;
    expect(p.cambios).toEqual([
      { id: 'c1', datos: { nombre: 'Cliente Uno Renombrado' } },
      { id: 'c2', datos: { nombre: 'cliente dos', correo: 'dos@cliente.example' }, numeroInterno: '200' },
    ]);
    expect(p.altas).toEqual([{ datos: { nombre: 'Cliente Tres', rfc: null, correo: null }, numeroInterno: '300' }]);
  });

  it('una celda vacía no borra el dato guardado', () => {
    expect(planificarClientes(filas('Cliente Uno,,,'), [uno])).toMatchObject({ ok: true, sinCambio: 1, cambios: [], altas: [] });
  });

  it('dice el error de cada renglón: nombre corto, RFC y correo inválidos, fórmula, repetido, homónimos y la fila de ejemplo', () => {
    const p = planificarClientes(
      filas('AB,,,', 'Cliente Rfc,MALO,,', 'Cliente Correo,,sin-arroba,', '=cmd,,,', 'Cliente Nuevo,,,', 'cliente nuevo,,,', 'Cliente Doble,,,', 'Cliente de ejemplo,,,', `Cliente Dos,${RFC_1},,`),
      [uno, dos, { ...dos, id: 'c3', nombre: 'Cliente Doble' }, { ...dos, id: 'c4', nombre: 'CLIENTE DOBLE' }],
    );
    if (!p.ok) throw new Error(p.mensaje);
    expect(p.altas).toHaveLength(1);
    expect(p.errores.map((e) => e.fila)).toEqual([2, 3, 4, 5, 7, 8, 9, 10]);
    expect(p.errores.find((e) => e.fila === 7)!.mensaje).toContain('Repite el cliente de la fila 6');
    expect(p.errores.find((e) => e.fila === 8)!.mensaje).toContain('agrega su RFC');
    expect(p.errores.find((e) => e.fila === 10)!.mensaje).toContain('ya hay otro cliente');
  });

  it('columnas desconocidas, sin nombre o sin filas: se niega con una frase', () => {
    expect(planificarClientes([['nombre', 'telefono'], ['a', 'b']], [])).toMatchObject({ ok: false, mensaje: expect.stringContaining('«telefono»') });
    expect(planificarClientes([['rfc'], ['x']], [])).toMatchObject({ ok: false, mensaje: expect.stringContaining('«nombre»') });
    expect(planificarClientes([['nombre']], [])).toMatchObject({ ok: false });
  });
});

describe('importarClientes', () => {
  const entrada = (t: string, confirmar: boolean) => ({ tenantId: T, actorId: 'u1', bytes: bytes(t), confirmar });

  it('la vista previa no escribe; confirmar escribe con el tenant y el usuario que recibió', async () => {
    const csv = 'nombre;correo\r\nCliente Tres;tres@cliente.example\r\nCliente Dos;dos@cliente.example\r\n';
    const p = puerto();
    expect(await importarClientes(entrada(csv, false), p)).toMatchObject({ ok: true, aplicado: false, nuevas: 1, cambian: 1 });
    expect(p.crear).not.toHaveBeenCalled();
    expect(await importarClientes(entrada(csv, true), p)).toMatchObject({ ok: true, aplicado: true });
    expect(p.crear).toHaveBeenCalledWith(T, [{ datos: { nombre: 'Cliente Tres', rfc: null, correo: 'tres@cliente.example' }, numeroInterno: null }], 'u1');
    expect(p.cambiar).toHaveBeenCalledWith(T, [{ id: 'c2', datos: { correo: 'dos@cliente.example' } }], 'u1');
  });

  it('con una fila mala no se aplica ninguna, y un fallo a medias no se da por hecho', async () => {
    const p = puerto();
    expect(await importarClientes(entrada('nombre\nCliente Tres\nAB\n', true), p)).toMatchObject({ ok: false, aplicado: false, conError: 1 });
    expect(p.crear).not.toHaveBeenCalled();
    p.crear.mockRejectedValueOnce(new Error('caída'));
    expect(await importarClientes(entrada('nombre\nCliente Tres\n', true), p)).toMatchObject({ ok: false, aplicado: false, mensaje: expect.stringContaining('a medias') });
  });

  it('la plantilla tal cual no crea al cliente de ejemplo', async () => {
    const p = puerto();
    expect(await importarClientes(entrada(plantillaClientesCsv(), true), p)).toMatchObject({ ok: false, conError: 1 });
    expect(p.crear).not.toHaveBeenCalled();
  });
});
