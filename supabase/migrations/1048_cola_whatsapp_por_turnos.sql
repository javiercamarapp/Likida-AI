-- REVERSA: volver a aplicar el cuerpo de reclamar_wa_outbox de la 0902 (create or replace + revoke/grant). No hay datos que reponer.
-- ═══════════════════════════════════════════════════════════════════════════
-- 1048 · REPARTO DE LA COLA DE SALIDA DE WHATSAPP (escaneo de seguridad 24-dic-2026, F60)
--
-- La cola es una sola para todas las flotas y se drenaba por antigüedad: muchas salidas rechazadas hacia un mismo
-- número dejaban esperando a las alertas de colisión y a las liquidaciones de los demás. Ahora:
--   · primero las alertas críticas de GPS/cámara (llave `gps:` o plantilla gps_alerta_critica);
--   · luego por turnos entre destinatarios (la más antigua de cada número, después la segunda de cada uno…), como ya
--     hace `listar_wa_pendientes` por remitente (0325).
-- Misma firma, mismas filas listas, misma vigencia (0902), mismo lease y mismo `skip locked`. Con un solo destinatario
-- el orden es el de siempre. Compatible con el código desplegado.
-- ═══════════════════════════════════════════════════════════════════════════
begin;

create or replace function public.reclamar_wa_outbox(p_limite int default 25, p_lease_seconds int default 120)
returns table(id uuid, payload jsonb, intentos int, lease_token uuid)
language plpgsql security invoker set search_path=public,pg_catalog as $$
begin
  return query
  with listas as (
    -- Sin candado: FOR UPDATE no se permite junto a una función de ventana en el mismo nivel.
    select o.id,
           (coalesce(o.dedupe_key, '') like 'gps:%'
             or coalesce(o.payload->'template'->>'name', '') = 'gps_alerta_critica') as critica,
           row_number() over (partition by coalesce(o.payload->>'to', o.id::text)
                              order by o.proximo_intento_en, o.creada_en, o.id) as turno
      from wa_outbox o
     where ((o.estado='pending' and o.proximo_intento_en <= now())
        or (o.estado='sending' and o.lease_expires_at < now()))
       and (o.vence_en is null or o.vence_en > now())
  ), candidatas as (
    -- Se vuelve a exigir que siga lista al tomar el candado: otro reclamo pudo ganarla entre las dos lecturas.
    select o.id
      from wa_outbox o join listas l on l.id = o.id
     where ((o.estado='pending' and o.proximo_intento_en <= now())
        or (o.estado='sending' and o.lease_expires_at < now()))
     order by l.critica desc, l.turno, o.proximo_intento_en, o.creada_en, o.id
     limit greatest(1, least(p_limite, 100))
     for update of o skip locked
  )
  update wa_outbox o set estado='sending', intentos=o.intentos+1,
    lease_token=gen_random_uuid(), lease_expires_at=now()+make_interval(secs=>p_lease_seconds)
   from candidatas c where o.id=c.id
  returning o.id,o.payload,o.intentos,o.lease_token;
end $$;

comment on function public.reclamar_wa_outbox(int,int) is
  '1048 (F60): reclama salidas listas; primero las alertas críticas de GPS y después por turnos entre destinatarios, para que un solo número no acapare la cola. Vigencia de la 0902. Solo service_role.';
revoke all on function public.reclamar_wa_outbox(int,int) from public, anon, authenticated;
grant execute on function public.reclamar_wa_outbox(int,int) to service_role;

commit;
