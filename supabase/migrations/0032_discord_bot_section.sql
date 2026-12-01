-- /race y /fix del bot de Discord pueden marcar una carrera como tramo (no cuenta en las estadísticas de pista).
-- bot_save_race pasa a llevar is_section; se sustituye la versión de 7 parámetros para que no haya dos sobrecargas ambiguas.
drop function public.bot_save_race(uuid, uuid, smallint, text, jsonb, smallint, smallint);

create function public.bot_save_race(
  actor uuid,
  target uuid,
  race_no smallint,
  track_id text,
  results jsonb,
  missing_home smallint default 0,
  missing_away smallint default 0,
  is_section boolean default false
)
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  perform public.bot_act_as(actor);
  -- opponent_results null: el bot solo registra las posiciones del equipo propio
  perform public.save_race(target, race_no, track_id, results, missing_home, missing_away, null::jsonb, is_section);
end;
$$;

revoke execute on function
  public.bot_save_race(uuid, uuid, smallint, text, jsonb, smallint, smallint, boolean)
  from public, anon, authenticated;

grant execute on function
  public.bot_save_race(uuid, uuid, smallint, text, jsonb, smallint, smallint, boolean)
  to service_role;
