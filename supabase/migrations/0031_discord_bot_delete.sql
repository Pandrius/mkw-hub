-- ============================================================
-- Bot de Discord: borrar carreras y eventos
-- ============================================================
-- Igual que las demás funciones bot_* (0012): reciben el perfil que ejecuta el comando, lo fijan como
-- "usuario actual" solo durante la transacción y llaman a la función de la web. Los permisos son los
-- mismos que en la web: delete_race exige poder editar el evento (abierto y tuyo) y delete_event solo
-- lo permite al creador mientras esté abierto o a un administrador.

create function public.bot_delete_race(actor uuid, target uuid, race_no smallint)
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  perform public.bot_act_as(actor);
  perform public.delete_race(target, race_no);
end;
$$;

create function public.bot_delete_event(actor uuid, target uuid)
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  perform public.bot_act_as(actor);
  perform public.delete_event(target);
end;
$$;

revoke execute on function
  public.bot_delete_race(uuid, uuid, smallint),
  public.bot_delete_event(uuid, uuid)
  from public, anon, authenticated;

grant execute on function
  public.bot_delete_race(uuid, uuid, smallint),
  public.bot_delete_event(uuid, uuid)
  to service_role;
