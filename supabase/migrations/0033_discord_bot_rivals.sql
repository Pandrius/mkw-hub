-- El bot de Discord puede apuntar también a los jugadores del equipo rival y sus posiciones en cada carrera (como la web),
-- para poder dibujar la tabla completa al terminar la war. Las reglas de quién puede subir wars siguen siendo las de
-- create_event / save_race (miembro del equipo o admin), porque el bot actúa como el usuario que lo ejecuta.

drop function public.bot_create_event(uuid, public.event_kind, text, text, text[], integer, text, integer, text);

create function public.bot_create_event(
  actor uuid,
  kind public.event_kind,
  team_tag text,
  opponent_tag text,
  players text[],
  team_id integer default null,
  team_name text default null,
  opponent_team_id integer default null,
  opponent_name text default null,
  opponent_players text[] default null
)
returns uuid
language plpgsql
security definer set search_path = ''
as $$
begin
  perform public.bot_act_as(actor);
  return public.create_event(
    kind, team_tag, opponent_tag, players,
    team_id, team_name, opponent_team_id, opponent_name, opponent_players
  );
end;
$$;

drop function public.bot_save_race(uuid, uuid, smallint, text, jsonb, smallint, smallint, boolean);

create function public.bot_save_race(
  actor uuid,
  target uuid,
  race_no smallint,
  track_id text,
  results jsonb,
  missing_home smallint default 0,
  missing_away smallint default 0,
  is_section boolean default false,
  opponent_results jsonb default null
)
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  perform public.bot_act_as(actor);
  perform public.save_race(target, race_no, track_id, results, missing_home, missing_away, opponent_results, is_section);
end;
$$;

revoke execute on function
  public.bot_create_event(uuid, public.event_kind, text, text, text[], integer, text, integer, text, text[]),
  public.bot_save_race(uuid, uuid, smallint, text, jsonb, smallint, smallint, boolean, jsonb)
  from public, anon, authenticated;

grant execute on function
  public.bot_create_event(uuid, public.event_kind, text, text, text[], integer, text, integer, text, text[]),
  public.bot_save_race(uuid, uuid, smallint, text, jsonb, smallint, smallint, boolean, jsonb)
  to service_role;
