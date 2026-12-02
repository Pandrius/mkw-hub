-- Puesto individual del jugador entre todos los de la mesa (1 = el que más puntos hizo; empates comparten puesto).
-- Se rellena aparte, pidiendo cada mesa al Lounge (el cambio de MMR solo trae el puesto del equipo).
alter table public.lounge_changes add column player_place smallint;
