-- Caché pública del Lounge para el bot: cualquiera con cuenta en el Lounge puede consultar /stats y /last sin estar
-- registrado en la web. Misma forma que lounge_players / lounge_changes pero por id del Lounge en vez de por perfil.
-- Solo la escribe el servidor (clave de servicio); sin políticas = nadie más puede leerla.
create table public.lounge_cache_players (like public.lounge_players including defaults);
alter table public.lounge_cache_players drop column profile_id;
alter table public.lounge_cache_players add primary key (lounge_id);
alter table public.lounge_cache_players add column discord_id text;
-- Última vez que alguien pidió a este jugador: los pedidos hace poco se refrescan cada pocos minutos
alter table public.lounge_cache_players add column requested_at timestamptz not null default now();
create unique index lounge_cache_players_discord_idx on public.lounge_cache_players (discord_id);
create index lounge_cache_players_sync_idx on public.lounge_cache_players (synced_at);

create table public.lounge_cache_changes (like public.lounge_changes including defaults);
alter table public.lounge_cache_changes drop column profile_id;
alter table public.lounge_cache_changes add column lounge_id integer not null references public.lounge_cache_players (lounge_id) on delete cascade;
alter table public.lounge_cache_changes add primary key (lounge_id, reason, change_id);
create index lounge_cache_changes_time_idx on public.lounge_cache_changes (lounge_id, time desc);

alter table public.lounge_cache_players enable row level security;
alter table public.lounge_cache_changes enable row level security;
