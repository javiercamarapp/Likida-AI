-- 1023 — `bitacora_auditoria` de solo agregar, en la base (re-auditoría 1-dic-2026, C19).
--
-- La 0053 la declaró append-only, pero solo lo garantizaban RLS (sin políticas de escritura) y los grants: service_role, un script
-- o un DELETE manual podían reescribir o borrar la evidencia sin que la base dijera nada. Este disparador lo vuelve regla de la base:
--
--   · UPDATE: rebota, salvo el único cambio que la propia base hace por sus FKs `on delete set null`: `tenant_id` y/o `actor_id`
--     pasan a NULL (baja de la flota o de la cuenta, ARCO) y TODO lo demás queda idéntico.
--   · DELETE: rebota, salvo filas con más de 365 días (la purga `purgar_bitacora_auditoria`, 0155, exige ese mínimo).
--   · TRUNCATE: rebota siempre.
--
-- Como el freno 1019, no es un control contra quien tenga service_role y quiera desactivarlo (puede soltar el disparador): es una
-- barrera contra el error y deja rastro (un DROP TRIGGER es un cambio de esquema visible). RLS y grants siguen igual.
-- ADITIVA E IDEMPOTENTE. NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano, ver APLICAR-EN-PRODUCCION.md).
-- REVERSA (manual):
--   drop trigger if exists bitacora_auditoria_solo_agregar on public.bitacora_auditoria;
--   drop trigger if exists bitacora_auditoria_sin_truncate on public.bitacora_auditoria;
--   drop function if exists public.bitacora_auditoria_solo_agregar();
begin;

create or replace function public.bitacora_auditoria_solo_agregar()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception using errcode = 'P0001',
      message = 'bitacora_auditoria es de solo agregar: no se vacía (1023, C19)';
  end if;
  if tg_op = 'DELETE' then
    if old.ocurrio_en < now() - interval '365 days' then
      return old;
    end if;
    raise exception using errcode = 'P0001',
      message = format('bitacora_auditoria es de solo agregar: la fila %s tiene menos de 365 días y no se borra (1023, C19)', old.id);
  end if;
  -- UPDATE: solo el desligue de las FKs `on delete set null` (tenant_id / actor_id a NULL), con lo demás idéntico.
  if (to_jsonb(new) - 'tenant_id' - 'actor_id') = (to_jsonb(old) - 'tenant_id' - 'actor_id')
     and (new.tenant_id is not distinct from old.tenant_id or new.tenant_id is null)
     and (new.actor_id is not distinct from old.actor_id or new.actor_id is null) then
    return new;
  end if;
  raise exception using errcode = 'P0001',
    message = format('bitacora_auditoria es de solo agregar: la fila %s no se reescribe (1023, C19)', old.id),
    hint = 'Una corrección se anota como una fila nueva que referencia a la anterior.';
end;
$$;

comment on function public.bitacora_auditoria_solo_agregar() is
  '1023 (C19): bitacora_auditoria de solo agregar. Rebota UPDATE (salvo tenant_id/actor_id a NULL por las FKs on delete set null), DELETE de filas con menos de 365 días y TRUNCATE.';

revoke all on function public.bitacora_auditoria_solo_agregar() from public;
revoke all on function public.bitacora_auditoria_solo_agregar() from anon, authenticated;

drop trigger if exists bitacora_auditoria_solo_agregar on public.bitacora_auditoria;
create trigger bitacora_auditoria_solo_agregar
  before update or delete on public.bitacora_auditoria
  for each row execute function public.bitacora_auditoria_solo_agregar();

drop trigger if exists bitacora_auditoria_sin_truncate on public.bitacora_auditoria;
create trigger bitacora_auditoria_sin_truncate
  before truncate on public.bitacora_auditoria
  for each statement execute function public.bitacora_auditoria_solo_agregar();

commit;
