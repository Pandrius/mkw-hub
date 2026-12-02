-- Contrarreloj desde el bot para cualquiera, esté o no registrado en la web.
-- Quien no tiene perfil guarda su tiempo con su nombre de Discord y su Discord ID (discord_id), que sirve para que un nuevo tiempo
-- sustituya al anterior y para que /display_time lo encuentre. Si luego entra en la web con ese Discord, sus tiempos pasan a su perfil.
-- Los tiempos de quien no está registrado pueden ser falsos: los editores de contrarreloj, moderadores y admins los borran
-- (bot_mod_delete_time). El récord mundial NO se toca: sale de mkwrs.com (el canal de récords) y ningún tiempo subido lo cambia.
alter table public.time_trials add column discord_id text;
create index time_trials_discord_idx on public.time_trials (discord_id) where discord_id is not null;

-- Guarda el tiempo y devuelve el anterior de esa persona en esa pista, categoría y modo (null si no había)
create function public.bot_set_time_any(
  discord_user_id text,
  display_name text,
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
  who text := left(btrim(coalesce(nullif(btrim(display_name), ''), 'Discord')), 60);
begin
  if time_ms < 1000 or time_ms > 3600000 then
    raise exception 'invalid: tiempo fuera de rango';
  end if;
  select p.* into me from public.profiles p where p.id = public.bot_profile_for_discord(discord_user_id);

  if found then
    -- Sus tiempos subidos antes sin cuenta pasan a su perfil
    update public.time_trials t set profile_id = me.id, player_name = me.username, country_code = coalesce(t.country_code, me.country_code)
     where t.discord_id = discord_user_id and t.profile_id is null and t.source = 'manual';
    select min(t.time_ms) into previous from public.time_trials t
     where t.profile_id = me.id and t.track_id = bot_set_time_any.track_id and t.category = bot_set_time_any.category
       and t.nita = bot_set_time_any.nita and t.source = 'manual';
    delete from public.time_trials t
     where t.profile_id = me.id and t.track_id = bot_set_time_any.track_id and t.category = bot_set_time_any.category
       and t.nita = bot_set_time_any.nita and t.source = 'manual';
    insert into public.time_trials (track_id, category, nita, time_ms, player_name, country_code, profile_id, proof_url, achieved_on, created_by, discord_id)
    values (bot_set_time_any.track_id, bot_set_time_any.category, bot_set_time_any.nita, bot_set_time_any.time_ms, me.username, me.country_code,
            me.id, nullif(btrim(bot_set_time_any.proof_url), ''), current_date, me.id, discord_user_id);
  else
    select min(t.time_ms) into previous from public.time_trials t
     where t.discord_id = discord_user_id and t.profile_id is null and t.track_id = bot_set_time_any.track_id
       and t.category = bot_set_time_any.category and t.nita = bot_set_time_any.nita and t.source = 'manual';
    delete from public.time_trials t
     where t.discord_id = discord_user_id and t.profile_id is null and t.track_id = bot_set_time_any.track_id
       and t.category = bot_set_time_any.category and t.nita = bot_set_time_any.nita and t.source = 'manual';
    insert into public.time_trials (track_id, category, nita, time_ms, player_name, profile_id, proof_url, achieved_on, created_by, discord_id)
    values (bot_set_time_any.track_id, bot_set_time_any.category, bot_set_time_any.nita, bot_set_time_any.time_ms, who,
            null, nullif(btrim(bot_set_time_any.proof_url), ''), current_date, null, discord_user_id);
  end if;
  return previous;
end;
$$;

-- Borra los tiempos manuales de esa persona (por perfil o por Discord ID) en esa pista, categoría y modo; devuelve el mejor que había
create function public.bot_delete_time_any(discord_user_id text, track_id text, category public.tt_category, nita boolean)
returns integer
language plpgsql
security definer set search_path = ''
as $$
declare
  pid uuid := public.bot_profile_for_discord(discord_user_id);
  previous integer;
begin
  select min(t.time_ms) into previous from public.time_trials t
   where (t.discord_id = discord_user_id or (pid is not null and t.profile_id = pid)) and t.track_id = bot_delete_time_any.track_id
     and t.category = bot_delete_time_any.category and t.nita = bot_delete_time_any.nita and t.source = 'manual';
  delete from public.time_trials t
   where (t.discord_id = discord_user_id or (pid is not null and t.profile_id = pid)) and t.track_id = bot_delete_time_any.track_id
     and t.category = bot_delete_time_any.category and t.nita = bot_delete_time_any.nita and t.source = 'manual';
  return previous;
end;
$$;

-- Lo mismo pero de otra persona: solo editores de contrarreloj, moderadores y admins
create function public.bot_mod_delete_time(actor uuid, target_discord_id text, track_id text, category public.tt_category, nita boolean)
returns integer
language plpgsql
security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles p where p.id = actor and (p.tt_editor or p.role in ('moderator', 'admin'))) then
    raise exception 'forbidden: only time editors, moderators and admins can delete other players'' times';
  end if;
  return public.bot_delete_time_any(target_discord_id, track_id, category, nita);
end;
$$;

revoke execute on function
  public.bot_set_time_any(text, text, text, public.tt_category, boolean, integer, text),
  public.bot_delete_time_any(text, text, public.tt_category, boolean),
  public.bot_mod_delete_time(uuid, text, text, public.tt_category, boolean)
  from public, anon, authenticated;
grant execute on function
  public.bot_set_time_any(text, text, text, public.tt_category, boolean, integer, text),
  public.bot_delete_time_any(text, text, public.tt_category, boolean),
  public.bot_mod_delete_time(uuid, text, text, public.tt_category, boolean)
  to service_role;
