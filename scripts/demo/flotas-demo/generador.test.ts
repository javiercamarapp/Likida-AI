import { describe, it, expect } from 'vitest';
import { crearAzar, uuidDe, literal, T, D, DT, J, A } from './azar.mjs';
import { generarFlota } from './generador.mjs';
import { FLOTA_A, FLOTA_B as FLOTA_B_SIN_ID, conTenantId } from './flotas.mjs';

// Id sintético: el real de la flota B no vive en el repo (se da con FLOTA_B_TENANT_ID al sembrar).
const ID_B = 'c0ffee00-0000-4000-8000-00000000b002';
const FLOTA_B = conTenantId(FLOTA_B_SIN_ID, ID_B);
import { sqlSiembra, sqlRespaldo, sqlReversa, validarPlan, ORDEN } from './sql.mjs';
import { resolverCiudad } from '@/lib/likida/geo/ciudades';
import { rfcChecksumOk } from '@/lib/likida/intake/cfdi';
import { validarExtraccion, type ResultadoValidacion } from '@/lib/likida/carta_porte_docs/validacion';
import type { Extraccion } from '@/lib/likida/carta_porte_docs/campos';
import { CATEGORIAS_COBRO } from '@/lib/likida/peajes/reglas_cobro';
import { normalizarNombre } from '@/lib/likida/peajes/formatos';

type Fila = Record<string, unknown>;
type Plan = Map<string, Fila[]>;
const genA = generarFlota(FLOTA_A);
const genB = generarFlota(FLOTA_B);
const filas = (gen: { plan: Plan }, tabla: string): Fila[] => gen.plan.get(tabla) ?? [];
const seg = (v: unknown) => (v as { $t: number }).$t;

describe('azar determinista', () => {
  it('el mismo lote da la misma secuencia y otro lote otra', () => {
    const a = crearAzar('x'), b = crearAzar('x'), c = crearAzar('y');
    const sa = Array.from({ length: 5 }, () => a.u());
    expect(Array.from({ length: 5 }, () => b.u())).toEqual(sa);
    expect(Array.from({ length: 5 }, () => c.u())).not.toEqual(sa);
  });
  it('uuidDe es estable y es un UUID v4 válido', () => {
    const u = uuidDe('lote', 'viaje:1');
    expect(u).toBe(uuidDe('lote', 'viaje:1'));
    expect(u).not.toBe(uuidDe('lote', 'viaje:2'));
    expect(u).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('literales SQL', () => {
  it('escapa texto y resuelve horas relativas al aplicar', () => {
    expect(literal("O'Higgins")).toBe("'O''Higgins'");
    expect(literal(T(-3600))).toBe('pg_temp.t(-3600)');
    expect(literal(D(2))).toBe('pg_temp.d(2)');
    expect(literal(DT(-90))).toBe('pg_temp.dt(-90)');
    expect(literal(J({ a: 1 }))).toBe(`'{"a":1}'::jsonb`);
    expect(literal(A([], 'uuid'))).toBe(`'{}'::uuid[]`);
    expect(literal(null)).toBe('null');
    expect(() => literal(Number.NaN)).toThrow();
  });
});

describe('generarFlota', () => {
  it('es idempotente: dos corridas dan el mismo plan', () => {
    const otra = generarFlota(FLOTA_A);
    expect(JSON.stringify([...otra.plan])).toBe(JSON.stringify([...genA.plan]));
  });

  it('solo usa tablas conocidas y todas las filas llevan su flota', () => {
    for (const gen of [genA, genB]) {
      expect(() => validarPlan(gen.plan)).not.toThrow();
      for (const [tabla, fs] of gen.plan as Plan) {
        expect(ORDEN).toContain(tabla);
        for (const f of fs) expect(f.tenant_id).toBe(gen.flota.tenantId);
      }
    }
  });

  it('tiene viajes en ruta HOY con posición GPS de menos de 24 h', () => {
    for (const gen of [genA, genB]) {
      const enRuta = filas(gen, 'viaje').filter((v) => v.transito_estado === 'en_ruta');
      expect(enRuta).toHaveLength(gen.flota.enRutaHoy);
      for (const v of enRuta) {
        expect(v.estatus).toBe('abierto');
        expect(v.aceptado_en).toBeTruthy();
        const pos = filas(gen, 'posicion').filter((p) => p.unidad_id === v.unidad_id).map((p) => seg(p.medida_en));
        expect(Math.max(...pos)).toBeGreaterThan(-30 * 60);
        expect(Math.max(...pos)).toBeLessThan(0);
      }
    }
  });

  it('cubre 90 días con viajes en todas las etapas', () => {
    for (const gen of [genA, genB]) {
      const vs = filas(gen, 'viaje');
      const estatus = new Set(vs.map((v) => v.estatus));
      expect([...estatus].sort()).toEqual(['abierto', 'en_cuadre', 'liquidado']);
      const inicios = vs.filter((v) => v.avisado_en).map((v) => seg(v.avisado_en));
      expect(Math.min(...inicios)).toBeLessThan(-85 * 86400);
    }
  });

  it('respeta los índices únicos: un viaje abierto o en cuadre por operador y por unidad', () => {
    for (const gen of [genA, genB]) {
      const vivos = filas(gen, 'viaje').filter((v) => v.estatus !== 'liquidado');
      expect(new Set(vivos.map((v) => v.operador_id)).size).toBe(vivos.length);
      const conUnidad = vivos.filter((v) => v.unidad_id); // el índice por unidad ignora la unidad nula (programados)
      expect(new Set(conUnidad.map((v) => v.unidad_id)).size).toBe(conUnidad.length);
      const folios = filas(gen, 'viaje').map((v) => v.folio);
      expect(new Set(folios).size).toBe(folios.length);
    }
  });

  it('origen y destino son ciudades que el mapa sabe ubicar', () => {
    for (const gen of [genA, genB]) {
      for (const v of filas(gen, 'viaje')) {
        expect(resolverCiudad(String(v.origen))).not.toBeNull();
        expect(resolverCiudad(String(v.destino))).not.toBeNull();
      }
    }
  });

  it('los montos cuadran: factura = subtotal + IVA - retención; liquidación = anticipo - comprobado', () => {
    for (const gen of [genA, genB]) {
      for (const f of filas(gen, 'factura_emitida')) {
        expect(Math.abs(Number(f.total) - (Number(f.subtotal) + Number(f.iva) - Number(f.retencion_iva)))).toBeLessThanOrEqual(0.01);
      }
      const gastoPorViaje = new Map<unknown, number>();
      for (const g of filas(gen, 'gasto')) gastoPorViaje.set(g.viaje_id, (gastoPorViaje.get(g.viaje_id) ?? 0) + Number(g.monto));
      for (const l of filas(gen, 'liquidacion')) {
        expect(Math.abs(Number(l.total_comprobado) - (gastoPorViaje.get(l.viaje_id) ?? 0))).toBeLessThanOrEqual(0.01);
        expect(Math.abs(Number(l.diferencia) - (Number(l.total_anticipo) - Number(l.total_comprobado)))).toBeLessThanOrEqual(0.01);
      }
    }
  });

  it('cero canales reales: teléfonos 28999 únicos entre flotas, correos @likida.test', () => {
    const telefonos: unknown[] = [];
    for (const gen of [genA, genB]) {
      for (const tabla of ['operador', 'cliente', 'vigia_contacto', 'conductor_contacto_trafico']) {
        for (const f of filas(gen, tabla)) {
          expect(String(f.telefono)).toMatch(/^28999\d{8}$/);
          telefonos.push(f.telefono);
        }
      }
      for (const tabla of ['operador', 'cliente', 'liquidacion_coordinador', 'liquidacion_entrega_correo']) {
        for (const f of filas(gen, tabla)) expect(String(f.correo)).toMatch(/@likida\.test$/);
      }
      for (const u of gen.usuarios) expect(u.email).toMatch(/@likida\.test$/);
    }
    expect(new Set(telefonos).size).toBe(telefonos.length);
  });

  it('ninguna fila queda en un estado que un cron tome para enviar', () => {
    for (const gen of [genA, genB]) {
      for (const l of filas(gen, 'liquidacion_externa')) {
        expect(['enviada', 'acusada', 'pendiente']).toContain(l.estado);
        if (l.estado === 'pendiente') expect(seg(l.proximo_intento_en)).toBeGreaterThan(365 * 86400);
      }
      for (const e of filas(gen, 'liquidacion_entrega_correo')) expect(['enviada', 'entregada']).toContain(e.estado);
      for (const d of filas(gen, 'cp_documento')) expect(['aprobado', 'por_revisar', 'rechazado']).toContain(d.estado);
      for (const t of filas(gen, 'ccp_timbre')) expect(t.modo).toBe('sandbox');
      for (const m of filas(gen, 'vigia_mensaje')) expect(m.estado).not.toBe('aprobado');
      for (const a of filas(gen, 'peaje_atipico')) expect(a.estado).not.toBe('nuevo');
      for (const i of filas(gen, 'incidencia')) if (i.estado !== 'resuelta') expect(i.reconocida_en).toBeTruthy();
      expect(filas(gen, 'vigia_config')[0].habilitado).toBe(false);
      expect(filas(gen, 'agente_conductor_config')[0].activo).toBe(false);
      expect(filas(gen, 'agente_cobranza_config')[0].activo).toBe(false);
      expect(filas(gen, 'liquidacion_correo_config')[0].activa).toBe(false);
      for (const o of filas(gen, 'operador')) expect(o.agente_voluntario).toBe(false);
      expect(gen.plan.has('wa_outbox')).toBe(false);
    }
  });

  it('nada ocurrió en el futuro: solo citas, ETA, próximos intentos y retención van después de ahora', () => {
    const futuras = new Set(['proximo_intento_en', 'retener_hasta', 'cita_destino_en', 'eta_destino_en', 'cita_origen_en']);
    for (const gen of [genA, genB]) {
      for (const [tabla, fs] of gen.plan as Plan) {
        for (const f of fs) {
          for (const [col, v] of Object.entries(f)) {
            if (v && typeof v === 'object' && '$t' in v && !futuras.has(col)) expect(seg(v), `${tabla}.${col}`).toBeLessThanOrEqual(0);
          }
        }
      }
    }
  });

  it('todo RFC sembrado pasa el dígito verificador (la flota con RFC inválido apaga la validación de CFDI)', () => {
    for (const gen of [genA, genB]) {
      expect(rfcChecksumOk(gen.flota.rfc)).toBe(true);
      const rfcs = [...filas(gen, 'cliente').map((c) => c.rfc), ...filas(gen, 'operador').map((o) => o.rfc),
        ...filas(gen, 'gasto').map((g) => g.rfc_emisor).filter(Boolean), ...filas(gen, 'factura_proveedor').map((f) => f.emisor_rfc)];
      for (const r of rfcs) expect(rfcChecksumOk(String(r)), String(r)).toBe(true);
    }
  });

  it('la flota B exige su tenant_id al correr y nunca lo lleva escrito', () => {
    expect(FLOTA_B_SIN_ID.tenantId).toBeNull();
    expect(() => conTenantId(FLOTA_B_SIN_ID, undefined)).toThrow(/FLOTA_B_TENANT_ID/);
    expect(() => conTenantId(FLOTA_B_SIN_ID, 'no-es-uuid')).toThrow();
    expect(conTenantId(FLOTA_B_SIN_ID, ID_B.toUpperCase()).tenantId).toBe(ID_B);
  });

  it('la lectura de Carta Porte tiene la forma que guarda el producto y su validación es la que daría el validador real', () => {
    for (const gen of [genA, genB]) {
      const docs = filas(gen, 'cp_documento');
      expect(docs.some((d) => d.estado === 'por_revisar')).toBe(true);
      for (const d of docs) {
        const e = (d.extraccion as { $j: Extraccion }).$j;
        const v = (d.validacion as { $j: ResultadoValidacion }).$j;
        const real = validarExtraccion(e, { ahora: new Date('2026-12-21T12:00:00Z') });
        const clave = (r: ResultadoValidacion) => r.hallazgos.filter((h) => h.severidad !== 'aviso').map((h) => `${h.campo}:${h.codigo}:${h.mensaje}`).sort();
        expect(clave(v)).toEqual(clave(real));
        expect([v.bloqueos, v.porConfirmar, v.listoParaAprobar]).toEqual([real.bloqueos, real.porConfirmar, real.listoParaAprobar]);
      }
    }
  });

  it('peajes: cada caseta tiene tarifa declarada y los reclamos usan categorías que el producto conoce', () => {
    for (const gen of [genA, genB]) {
      expect(filas(gen, 'peaje_tarifa').map((x) => x.caseta_norm)).toEqual(filas(gen, 'peaje_caseta').map((x) => normalizarNombre(String(x.nombre))));
      for (const r of filas(gen, 'peaje_reclamo')) expect(CATEGORIAS_COBRO).toContain(r.categoria);
    }
  });

  it('hay corridas de los agentes HOY y candidatos a reclamo de peaje', () => {
    for (const gen of [genA, genB]) {
      const hoy = filas(gen, 'agente_corrida').filter((c) => seg(c.inicio) > -2 * 3600);
      expect(new Set(hoy.map((c) => c.agente))).toEqual(new Set(['liquidacion', 'peajes', 'carta_porte', 'conductores']));
      expect(filas(gen, 'peaje_cruce_viaje').filter((c) => c.estado === 'sin_viaje').length).toBeGreaterThan(5);
      expect(filas(gen, 'liquidacion_desglose').filter((d) => d.retenida_motivo).length).toBeGreaterThan(0);
    }
  });
});

describe('SQL', () => {
  it('la siembra se detiene al primer error, corre en una transacción y prueba cero envíos', () => {
    const sql = sqlSiembra(genB, { config: {} });
    expect(sql).toContain('\\set ON_ERROR_STOP on');
    expect(sql.indexOf('begin;')).toBeLessThan(sql.indexOf('vaciar_flota('));
    expect(sql.trimEnd().endsWith('commit;')).toBe(true);
    expect(sql).toContain("n not like 'DEMO %'");
    expect(sql).toContain('SIN ENVÍOS');
    expect(sql).toContain("estado = 'pausada'");
    expect(sql).toContain(`perfil) values ('${ID_B}', 'cinco_agentes')`);
  });
  it('la flota completa no lleva perfil de cinco agentes', () => {
    expect(sqlSiembra(genA, { config: {} })).toContain("delete from public.tenant_perfil where tenant_id = 'd0e0d0e0-0a0a-4a0a-8a0a-00000000a001'");
  });
  it('respaldo y reversa usan el mismo esquema', () => {
    expect(sqlRespaldo(FLOTA_B.tenantId, 'respaldo_x')).toContain('create schema respaldo_x;');
    const rev = sqlReversa(FLOTA_B.tenantId, 'respaldo_x');
    expect(rev).toContain('respaldo_x._tablas');
    expect(rev).toContain('session_replication_role = replica');
  });
});
