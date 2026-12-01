-- Contrarreloj desde el bot de Discord (/time, /delete_time). Escriben en la misma tabla time_trials que la web, así que
-- los cambios se ven allí al momento. Un jugador solo tiene un tiempo manual por pista, categoría y modo: guardar otro
-- sustituye al anterior. Los tiempos importados de MKC (source = 'mkc') no se tocan.

-- Guarda el tiempo del usuario y devuelve el que había antes (null si no había)
create function public.bot_set_time(
  actor uuid,
  track_id text,
  category public.tt_category,
  nita boolean,
  time_ms integer,
  proof_url text default null
)
returns integer
language plpgsql
security definer set search_path = ''
as $$
declare
  me public.profiles;
  previous integer;
begin
  select * into me from public.profiles where id = actor;
  if not found then
    raise exception 'forbidden: sign in first';
  end if;
  if time_ms < 1000 or time_ms > 3600000 then
    raise exception 'invalid: tiempo fuera de rango';
  end if;

  select min(t.time_ms) into previous from public.time_trials t
  where t.profile_id = me.id and t.track_id = bot_set_time.track_id and t.category = bot_set_time.category
    and t.nita = bot_set_time.nita and t.source = 'manual';

  delete from public.time_trials t
  where t.profile_id = me.id and t.track_id = bot_set_time.track_id and t.category = bot_set_time.category
    and t.nita = bot_set_time.nita and t.source = 'manual';

  insert into public.time_trials (track_id, category, nita, time_ms, player_name, country_code, profile_id, proof_url, achieved_on, created_by)
  values (bot_set_time.track_id, bot_set_time.category, bot_set_time.nita, bot_set_time.time_ms, me.username, me.country_code,
          me.id, nullif(btrim(bot_set_time.proof_url), ''), current_date, me.id);
  return previous;
end;
$$;

-- Borra los tiempos manuales del usuario en esa pista, categoría y modo; devuelve el mejor que había (null si no tenía)
create function public.bot_delete_time(actor uuid, track_id text, category public.tt_category, nita boolean)
returns integer
language plpgsql
security definer set search_path = ''
as $$
declare
  previous integer;
begin
  select min(t.time_ms) into previous from public.time_trials t
  where t.profile_id = actor and t.track_id = bot_delete_time.track_id and t.category = bot_delete_time.category
    and t.nita = bot_delete_time.nita and t.source = 'manual';
  delete from public.time_trials t
  where t.profile_id = actor and t.track_id = bot_delete_time.track_id and t.category = bot_delete_time.category
    and t.nita = bot_delete_time.nita and t.source = 'manual';
  return previous;
end;
$$;

revoke execute on function
  public.bot_set_time(uuid, text, public.tt_category, boolean, integer, text),
  public.bot_delete_time(uuid, text, public.tt_category, boolean)
  from public, anon, authenticated;

grant execute on function
  public.bot_set_time(uuid, text, public.tt_category, boolean, integer, text),
  public.bot_delete_time(uuid, text, public.tt_category, boolean)
  to service_role;
