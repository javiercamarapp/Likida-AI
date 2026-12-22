// ═══════════════════════════════════════════════════════════════════════════
// Del plan (generador.mjs) al SQL. Un solo archivo por flota, en UNA
// transacción, que se puede volver a correr y deja el mismo estado:
//   1. guarda: la flota existe con un nombre esperado (o no existe y se crea);
//   2. vacía TODO lo de la flota (salvo usuarios, perfil y bitácoras);
//   3. inserta el plan con horas relativas a now();
//   4. liga los usuarios (ya creados en Auth) a la flota;
//   5. verifica que ninguna fila quede en un estado que un cron tome para enviar.
//
// También genera el respaldo previo y el SQL de reversa (solo para producción).
// ═══════════════════════════════════════════════════════════════════════════

import { literal } from './azar.mjs';

/** Orden de inserción (dependencias). Una tabla del plan fuera de esta lista es un error. */
export const ORDEN = [
  'terminal', 'cliente', 'geocerca', 'unidad', 'peaje_tag', 'liquidacion_coordinador', 'operador', 'tarifa',
  'viaje', 'viaje_mercancia', 'viaje_hito', 'posicion', 'gasto', 'liquidacion', 'factura_emitida', 'factura_viaje', 'pod', 'pago_recibido',
  'cobranza_contacto', 'comprobante_huerfano', 'sat_cfdi_descargado', 'factura_proveedor',
  'liquidacion_externa', 'liquidacion_desglose', 'liquidacion_entrega_correo', 'liquidacion_excepcion', 'liquidacion_correo_config',
  'peaje_caseta', 'peaje_tarifa', 'desglose_peaje', 'desglose_peaje_linea', 'peaje_cruce_viaje', 'peaje_reclamo', 'peaje_atipico',
  'cp_documento', 'ccp_timbre', 'vigia_config', 'vigia_contacto', 'vigia_conversacion', 'vigia_mensaje',
  'agente_conductor_config', 'agente_cobranza_config', 'conductor_contacto_trafico', 'jornada_dia', 'jornada_asiento', 'jornada_alerta',
  'incidencia', 'orquestador_escalacion', 'cliente_convenio', 'convenio_instruccion', 'convenio_comercial', 'cotizacion',
  'agente_corrida',
];

/** Tablas con tenant_id que la siembra NO vacía (usuarios, perfil, bitácoras de solo agregar). */
export const CONSERVAR = ['app_user', 'tenant_perfil', 'tenant_ui', 'suscripcion', 'bitacora_auditoria', 'superadmin_acceso'];

/** Tablas que se pueden llenar por disparadores al insertar viajes/posiciones (se insertan con ON CONFLICT DO NOTHING). */
const CONFLICTOS = {
  // Los disparadores de jornada (journal de viajes y posiciones) ya pudieron abrir el día: se completa, no se duplica.
  jornada_dia: 'on conflict (tenant_id, operador_id, dia) do update set estado = excluded.estado, cerrado_en = excluded.cerrado_en, cerrado_por_email = excluded.cerrado_por_email',
  jornada_asiento: 'on conflict do nothing',
};

const LOTE_FILAS = 400;

/** Valida el plan: tablas conocidas y columnas sin claves internas. */
export function validarPlan(plan) {
  for (const [tabla, filas] of plan) {
    if (!ORDEN.includes(tabla)) throw new Error(`tabla fuera de ORDEN: ${tabla}`);
    for (const f of filas) {
      for (const k of Object.keys(f)) if (k.startsWith('__')) throw new Error(`columna interna en ${tabla}: ${k}`);
      if (!f.tenant_id) throw new Error(`fila sin tenant_id en ${tabla}`);
    }
  }
}

/** INSERTs multi-fila de una tabla; las columnas que faltan en una fila van como DEFAULT. */
export function insertsDeTabla(tabla, filas) {
  if (!filas.length) return '';
  const cols = [...new Set(filas.flatMap((f) => Object.keys(f)))];
  const partes = [];
  for (let i = 0; i < filas.length; i += LOTE_FILAS) {
    const lote = filas.slice(i, i + LOTE_FILAS);
    const valores = lote.map((f) => `(${cols.map((c) => (c in f ? literal(f[c]) : 'default')).join(',')})`).join(',\n');
    partes.push(`insert into public.${tabla} (${cols.join(',')}) values\n${valores}${CONFLICTOS[tabla] ? `\n${CONFLICTOS[tabla]}` : ''};`);
  }
  return partes.join('\n');
}

const AYUDAS = `
-- Ayudas temporales (viven solo en esta sesión).
create or replace function pg_temp.t(s integer) returns timestamptz language sql stable as
  $$ select current_setting('demo.ahora')::timestamptz + make_interval(secs => s) $$;
create or replace function pg_temp.d(n integer) returns date language sql stable as
  $$ select ((current_setting('demo.ahora')::timestamptz at time zone 'America/Mexico_City')::date + n) $$;
create or replace function pg_temp.dt(s integer) returns date language sql stable as
  $$ select ((current_setting('demo.ahora')::timestamptz + make_interval(secs => s)) at time zone 'America/Mexico_City')::date $$;

-- Vacía todas las tablas con tenant_id de la flota, salvo las conservadas. Reintenta por orden de llaves foráneas.
create or replace function pg_temp.vaciar_flota(p uuid, conservar text[]) returns integer language plpgsql as $f$
declare
  pendientes text[];
  siguiente text[];
  tbl text;
  ronda int := 0;
  errores text := '';
  n bigint;
  total bigint := 0;
begin
  -- Primero las liquidaciones: mientras exista una, un disparador impide tocar su viaje (y borrar un cliente o una
  -- geocerca pone en NULL la llave del viaje). Después, el resto; lo que choque por orden se reintenta en otra ronda.
  select array_agg(c.relname order by (c.relname <> 'liquidacion'), c.relname) into pendientes
  from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
    and c.relname <> all(conservar) and c.relname not like 'bo\\_%';
  while coalesce(array_length(pendientes, 1), 0) > 0 loop
    ronda := ronda + 1;
    if ronda > 12 then
      raise exception 'vaciar_flota: no se pudieron vaciar % (%)', pendientes, errores;
    end if;
    siguiente := '{}';
    errores := '';
    foreach tbl in array pendientes loop
      begin
        execute format('delete from public.%I where tenant_id = $1', tbl) using p;
        get diagnostics n = row_count;
        total := total + n;
      exception when others then
        -- Llave foránea o disparador de orden: se reintenta en la siguiente ronda.
        siguiente := siguiente || tbl;
        errores := left(tbl || ': ' || sqlerrm || '; ' || errores, 2000);
      end;
    end loop;
    pendientes := siguiente;
  end loop;
  return total;
end $f$;
`;

/** SQL de siembra completo de una flota. */
export function sqlSiembra(gen, { config }) {
  const { flota, plan, post, usuarios } = gen;
  validarPlan(plan);
  const t = flota.tenantId;
  const previo = flota.prefijoPrevio ? ` and n not like ${literal(`${flota.prefijoPrevio}%`)}` : '';
  const s = [];
  s.push(`-- Siembra de la flota demo «${flota.nombre}» (${t}), lote ${flota.lote}. Generado por scripts/demo/flotas-demo.`);
  s.push(`\\set ON_ERROR_STOP on`);
  s.push(`begin;`);
  s.push(`select set_config('demo.ahora', now()::text, true);`);
  s.push(AYUDAS);
  s.push(`
do $$
declare n text;
begin
  select nombre into n from public.tenant where id = '${t}';
  if n is not null and n <> ${literal(flota.nombre)}${previo} then
    raise exception 'la flota ${t} existe y se llama «%»: no es la demo esperada; no se toca', n;
  end if;
end $$;`);
  // Flota (se crea si falta; si existe, se renombra y se completa sin tocar su config).
  const perfilFiscal = JSON.stringify({
    ingresosAnualesMxn: { valor: flota.clave === 'A' ? 96000000 : 54000000, procedencia: 'declarado' },
    parteRelacionada: { valor: false, procedencia: 'declarado' },
  });
  s.push(`
insert into public.tenant (id, nombre, rfc, ciudad, plan, razon_social, regimen_fiscal, codigo_postal_fiscal, uso_cfdi, zona_horaria, perfil, config)
values ('${t}', ${literal(flota.nombre)}, ${literal(flota.rfc)}, ${literal(flota.ciudad)}, 'demo', ${literal(flota.razonSocial)}, '601',
        ${literal(flota.cpFiscal)}, 'G03', 'America/Mexico_City', ${literal(perfilFiscal)}::jsonb, ${literal(JSON.stringify(config))}::jsonb)
on conflict (id) do update set
  nombre = excluded.nombre, razon_social = excluded.razon_social, rfc = excluded.rfc, ciudad = excluded.ciudad,
  regimen_fiscal = excluded.regimen_fiscal, codigo_postal_fiscal = excluded.codigo_postal_fiscal, uso_cfdi = excluded.uso_cfdi,
  perfil = coalesce(public.tenant.perfil, '{}'::jsonb) || excluded.perfil;`);
  // Perfil del menú.
  if (flota.perfil) {
    s.push(`insert into public.tenant_perfil (tenant_id, perfil) values ('${t}', ${literal(flota.perfil)})
on conflict (tenant_id) do update set perfil = excluded.perfil where public.tenant_perfil.perfil is distinct from excluded.perfil;`);
  } else {
    s.push(`delete from public.tenant_perfil where tenant_id = '${t}';`);
  }
  // Plan PAUSADO: es el único freno por flota de los correos a sus usuarios (salidas_flota.ts) y de los WhatsApp.
  s.push(`update public.suscripcion set estado = 'pausada', cancelada_en = null where tenant_id = '${t}' and estado <> 'pausada';
insert into public.suscripcion (tenant_id, plan_clave, estado)
select '${t}', 'demo', 'pausada' where not exists (select 1 from public.suscripcion where tenant_id = '${t}');`);
  // Ningún agente en «Próximamente» en las demos.
  s.push(`delete from public.tenant_agente_proximamente where tenant_id = '${t}';`);
  // Vaciar y sembrar.
  s.push(`select pg_temp.vaciar_flota('${t}', array[${CONSERVAR.map(literal).join(',')}]) as filas_borradas;`);
  for (const tabla of ORDEN) {
    if (!plan.has(tabla)) continue;
    // Las liquidaciones históricas ya están revisadas: se siembran como lo deja revisar_liquidacion() (su bandera de sesión).
    if (tabla === 'liquidacion') s.push(`select set_config('likida.revision_en_curso', '1', true);`);
    s.push(insertsDeTabla(tabla, plan.get(tabla)));
    if (tabla === 'liquidacion') s.push(`select set_config('likida.revision_en_curso', '', true);`);
  }
  s.push(post.join('\n'));
  // Usuarios: ya existen en Auth (los crea sembrar.mjs o el script de producción con la API de administración).
  const valoresUsuarios = usuarios.map((u) => `(${literal(u.email)}, ${literal(u.nombre)}, ${literal(u.rol)})`).join(',\n  ');
  s.push(`
insert into public.app_user (id, tenant_id, email, nombre, rol, activo)
select au.id, '${t}', v.email, v.nombre, v.rol, true
from (values
  ${valoresUsuarios}
) as v(email, nombre, rol)
join auth.users au on lower(au.email) = v.email
on conflict (id) do update set tenant_id = excluded.tenant_id, nombre = excluded.nombre, rol = excluded.rol, activo = true;
do $$
declare faltan int;
begin
  select count(*) into faltan from (values ${usuarios.map((u) => `(${literal(u.email)})`).join(',')}) v(email)
  where not exists (select 1 from public.app_user a where a.email = v.email and a.tenant_id = '${t}');
  if faltan > 0 then
    raise exception 'faltan % usuarios en Auth para la flota ${t}: créalos antes (sembrar.mjs lo hace)', faltan;
  end if;
end $$;`);
  s.push(verificacionSinEnvios(t));
  s.push(`commit;`);
  return s.join('\n\n') + '\n';
}

/**
 * Prueba de CERO envíos: cuenta, por tabla, las filas de la flota en un estado que algún cron toma para mandar
 * correo o WhatsApp, timbrar, descargar del SAT o llamar a un proveedor. Todas deben ser 0; si no, se aborta.
 */
export const CONSULTAS_SIN_ENVIOS = [
  ['liquidacion_externa por enviar', `select count(*) from public.liquidacion_externa where tenant_id = $1 and (estado = 'en_cola' or (estado = 'pendiente' and proximo_intento_en <= now() + interval '365 days'))`],
  ['liquidacion_entrega_correo por enviar', `select count(*) from public.liquidacion_entrega_correo where tenant_id = $1 and estado in ('pendiente','enviando')`],
  ['liquidacion_correo_config activa', `select count(*) from public.liquidacion_correo_config where tenant_id = $1 and activa`],
  ['correos de la flota fuera de @likida.test', `select (select count(*) from public.operador where tenant_id = $1 and correo is not null and correo not like '%@likida.test') + (select count(*) from public.liquidacion_coordinador where tenant_id = $1 and correo not like '%@likida.test') + (select count(*) from public.cliente where tenant_id = $1 and correo is not null and correo not like '%@likida.test')`],
  ['teléfonos que no son de demo (28999…)', `select (select count(*) from public.operador where tenant_id = $1 and telefono not like '28999%') + (select count(*) from public.vigia_contacto where tenant_id = $1 and telefono not like '28999%') + (select count(*) from public.conductor_contacto_trafico where tenant_id = $1 and telefono not like '28999%')`],
  ['línea de WhatsApp de la flota', `select count(*) from public.tenant_whatsapp_linea where tenant_id = $1`],
  ['wa_outbox pendiente', `select count(*) from public.wa_outbox where tenant_id = $1`],
  ['peaje_atipico_config activa', `select count(*) from public.peaje_atipico_config where tenant_id = $1 and activo`],
  ['peaje_atipico nuevo', `select count(*) from public.peaje_atipico where tenant_id = $1 and estado = 'nuevo'`],
  ['desglose_peaje con aviso pendiente', `select count(*) from public.desglose_peaje where tenant_id = $1 and aviso_requerido and aviso_oficina_en is null`],
  ['vigia_config habilitado', `select count(*) from public.vigia_config where tenant_id = $1 and habilitado`],
  ['vigia_mensaje por enviar', `select count(*) from public.vigia_mensaje where tenant_id = $1 and estado in ('aprobado')`],
  ['vigia_aviso por enviar', `select count(*) from public.vigia_aviso where tenant_id = $1 and estado in ('aprobado','pendiente_confirmacion')`],
  ['agente_conductor_config activo', `select count(*) from public.agente_conductor_config where tenant_id = $1 and activo`],
  ['jornada_alerta reclamada o pendiente', `select count(*) from public.jornada_alerta where tenant_id = $1 and (estado = 'reclamada' or encargado_estado = 'pendiente' or operador_estado = 'pendiente')`],
  ['orquestador_escalacion con aviso pendiente', `select count(*) from public.orquestador_escalacion where tenant_id = $1 and aviso_estado = 'pendiente'`],
  ['cp_envio_tms por enviar', `select count(*) from public.cp_envio_tms where tenant_id = $1 and estado not in ('enviado','subido_a_mano','descartado')`],
  ['ccp_timbre pendiente o de producción', `select count(*) from public.ccp_timbre where tenant_id = $1 and (estado = 'pendiente' or modo = 'produccion')`],
  ['conector_credencial / portal / SAT configurados', `select (select count(*) from public.conector_credencial where tenant_id = $1) + (select count(*) from public.sat_descarga_config where tenant_id = $1) + (select count(*) from public.portal_credencial where tenant_id = $1)`],
  ['suscripcion no pausada', `select count(*) + (select case when exists (select 1 from public.suscripcion where tenant_id = $1) then 0 else 1 end) from public.suscripcion where tenant_id = $1 and estado <> 'pausada'`],
  ['agente_cobranza_config no apagado', `select case when exists (select 1 from public.agente_cobranza_config where tenant_id = $1 and not activo) then 0 else 1 end`],
  ['agente_conductor_config no apagado', `select case when exists (select 1 from public.agente_conductor_config where tenant_id = $1 and not activo) then 0 else 1 end`],
  ['operadores voluntarios del agente', `select count(*) from public.operador where tenant_id = $1 and agente_voluntario`],
  ['cp_documento por procesar', `select count(*) from public.cp_documento where tenant_id = $1 and estado in ('recibido','procesando','fallido')`],
  ['incidencias de asistencia sin reconocer', `select count(*) from public.incidencia where tenant_id = $1 and tipo in ('siniestro','robo','emergencia_medica','varado','bloqueo') and estado <> 'resuelta' and reconocida_en is null`],
  ['viajes avisados sin aceptar', `select count(*) from public.viaje where tenant_id = $1 and estatus = 'abierto' and avisado_en is not null and aceptado_en is null and escalado_en is null and rechazado_en is null`],
  ['configs de entrega/alerta/ingesta activas', `select (select count(*) from public.buzon_entrega_config where tenant_id = $1) + (select count(*) from public.jornada_alerta_config where tenant_id = $1) + (select count(*) from public.peaje_ingesta_config where tenant_id = $1)`],
  ['app_user con teléfono', `select count(*) from public.app_user where tenant_id = $1 and telefono is not null and telefono not like '28999%'`],
  ['cobranza_contacto sin enviar', `select count(*) from public.cobranza_contacto where tenant_id = $1 and not enviado`],
];

export function verificacionSinEnvios(t) {
  const filas = CONSULTAS_SIN_ENVIOS.map(([nombre, q]) =>
    `  if to_regclass('public.${q.match(/from public\.(\w+)/)[1]}') is not null then
    execute $q$${q}$q$ into n using '${t}'::uuid;
    if n > 0 then raise exception 'SIN ENVÍOS: % filas en «${nombre}»', n; end if;
    raise notice 'sin envíos: ${nombre} = 0';
  end if;`).join('\n');
  return `-- Prueba de cero envíos (aborta la transacción si algo quedaría en cola).
do $v$
declare n bigint;
begin
${filas}
end $v$;`;
}

// ── Producción: respaldo previo y reversa ───────────────────────────────────

/** Copia TODO lo de la flota a un esquema de respaldo (dentro de la base). */
export function sqlRespaldo(tenantId, esquema) {
  return `\\set ON_ERROR_STOP on
begin;
create schema ${esquema};
create table ${esquema}._tablas (tabla text primary key, filas bigint not null);
create table ${esquema}.tenant as select * from public.tenant where id = '${tenantId}';
do $$
declare tbl text; n bigint;
begin
  for tbl in
    select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1
  loop
    execute format('create table ${esquema}.%I as select * from public.%I where tenant_id = %L', tbl, tbl, '${tenantId}');
    execute format('select count(*) from ${esquema}.%I', tbl) into n;
    if n = 0 then execute format('drop table ${esquema}.%I', tbl);
    else insert into ${esquema}._tablas values (tbl, n); end if;
  end loop;
end $$;
select tabla, filas from ${esquema}._tablas order by filas desc;
commit;
`;
}

/** Reversa: borra lo sembrado y restaura exactamente el respaldo (filas, nombre, perfil, usuarios). */
export function sqlReversa(tenantId, esquema) {
  return `\\set ON_ERROR_STOP on
begin;
${AYUDAS}
do $$ begin
  if to_regclass('${esquema}._tablas') is null then raise exception 'no existe el respaldo ${esquema}'; end if;
end $$;
-- 1. Borrar lo de la flota (también los usuarios demo que no estaban antes).
select pg_temp.vaciar_flota('${tenantId}', array['bitacora_auditoria','superadmin_acceso','app_user','suscripcion','tenant_ui','tenant_perfil']);
delete from public.tenant_perfil where tenant_id = '${tenantId}';
delete from public.app_user where tenant_id = '${tenantId}'
  and (to_regclass('${esquema}.app_user') is null or id not in (select id from ${esquema}.app_user));
-- 2. Restaurar filas (sin disparadores: son las filas originales tal cual).
set local session_replication_role = replica;
do $$
declare r record; cols text;
begin
  for r in select tabla from ${esquema}._tablas where tabla not in ('bitacora_auditoria','superadmin_acceso','app_user','suscripcion','tenant_ui') loop
    select string_agg(quote_ident(a.attname), ',' order by a.attnum) into cols
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relname = r.tabla and c.relnamespace = 'public'::regnamespace and a.attnum > 0 and not a.attisdropped and a.attgenerated = '';
    execute format('insert into public.%I (%s) overriding system value select %s from ${esquema}.%I on conflict do nothing', r.tabla, cols, cols, r.tabla);
  end loop;
end $$;
update public.app_user u set tenant_id = b.tenant_id, rol = b.rol, nombre = b.nombre, activo = b.activo
from ${esquema}.app_user b where b.id = u.id and to_regclass('${esquema}.app_user') is not null;
update public.suscripcion s set estado = b.estado, cancelada_en = b.cancelada_en, plan_clave = b.plan_clave
from ${esquema}.suscripcion b where b.id = s.id and to_regclass('${esquema}.suscripcion') is not null;
set local session_replication_role = origin;
-- 3. La fila de la flota vuelve a su nombre y datos previos.
update public.tenant t set nombre = b.nombre, rfc = b.rfc, ciudad = b.ciudad, razon_social = b.razon_social,
  regimen_fiscal = b.regimen_fiscal, codigo_postal_fiscal = b.codigo_postal_fiscal, uso_cfdi = b.uso_cfdi, perfil = b.perfil, config = b.config
from ${esquema}.tenant b where b.id = t.id;
select (select nombre from public.tenant where id = '${tenantId}') as nombre_restaurado,
       (select count(*) from public.viaje where tenant_id = '${tenantId}') as viajes;
commit;
`;
}

/** Reversa de una flota NUEVA (no existía antes): se borra completa, con la baja autorizada. */
export function sqlReversaNueva(tenantId) {
  return `\\set ON_ERROR_STOP on
begin;
${AYUDAS}
select pg_temp.vaciar_flota('${tenantId}', array['bitacora_auditoria','superadmin_acceso']);
select set_config('likida.baja_tenant_autorizada', '${tenantId}', true);
delete from public.tenant where id = '${tenantId}';
commit;
`;
}
