-- Tuff Luck account ownership, game history, aggregate stats, and RLS.
-- Run this migration in the Supabase SQL editor before deploying the client changes.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 30),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_stats (
  user_id uuid primary key references auth.users(id) on delete cascade,
  games_played integer not null default 0 check (games_played >= 0),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  total_final_money bigint not null default 0,
  best_final_money integer not null default 0,
  last_played_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.players
  add column if not exists user_id uuid references auth.users(id) on delete set null;

create unique index if not exists players_one_account_per_room
  on public.players (game_room_id, user_id)
  where user_id is not null;

create table if not exists public.game_history (
  id uuid primary key default gen_random_uuid(),
  -- Deliberately not a foreign key: history survives future room cleanup.
  game_room_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  room_code text not null,
  player_name text not null,
  placement integer not null check (placement > 0),
  final_money integer not null,
  is_winner boolean not null default false,
  player_count integer not null check (player_count > 0),
  played_at timestamptz not null default now(),
  unique (game_room_id, user_id)
);

create index if not exists game_history_user_played_at_idx
  on public.game_history (user_id, played_at desc);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  requested_name text;
begin
  requested_name := trim(coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1), 'Player'));
  if char_length(requested_name) < 2 then requested_name := 'Player'; end if;
  requested_name := left(requested_name, 30);

  insert into public.profiles (id, display_name)
  values (new.id, requested_name)
  on conflict (id) do nothing;

  insert into public.user_stats (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Backfill account rows for users created before this migration.
insert into public.profiles (id, display_name)
select id,
  case
    when char_length(trim(coalesce(nullif(raw_user_meta_data ->> 'display_name', ''), split_part(email, '@', 1), ''))) >= 2
      then left(trim(coalesce(nullif(raw_user_meta_data ->> 'display_name', ''), split_part(email, '@', 1))), 30)
    else 'Player'
  end
from auth.users
on conflict (id) do nothing;

insert into public.user_stats (user_id)
select id from auth.users
on conflict (user_id) do nothing;

create or replace function public.capture_finished_game()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if new.status = 'finished' and old.status is distinct from 'finished' then
    with ranked as (
      select
        p.user_id,
        p.player_name,
        p.money,
        row_number() over (order by p.money desc, p.player_index asc)::integer as placement,
        count(*) over ()::integer as player_count,
        coalesce(p.id::text = (new.current_phase ->> 'winner'), false) as is_winner
      from public.players p
      where p.game_room_id = new.id
    )
    insert into public.game_history (
      game_room_id, user_id, room_code, player_name, placement,
      final_money, is_winner, player_count, played_at
    )
    select new.id, user_id, new.code, player_name, placement,
           money, is_winner, player_count, now()
    from ranked
    where user_id is not null
    on conflict (game_room_id, user_id) do nothing;

    insert into public.user_stats (
      user_id, games_played, wins, losses, total_final_money,
      best_final_money, last_played_at, updated_at
    )
    select
      h.user_id,
      count(*)::integer,
      count(*) filter (where h.is_winner)::integer,
      count(*) filter (where not h.is_winner)::integer,
      coalesce(sum(h.final_money), 0),
      coalesce(max(h.final_money), 0),
      max(h.played_at),
      now()
    from public.game_history h
    where h.user_id in (
      select p.user_id from public.players p
      where p.game_room_id = new.id and p.user_id is not null
    )
    group by h.user_id
    on conflict (user_id) do update set
      games_played = excluded.games_played,
      wins = excluded.wins,
      losses = excluded.losses,
      total_final_money = excluded.total_final_money,
      best_final_money = excluded.best_final_money,
      last_played_at = excluded.last_played_at,
      updated_at = excluded.updated_at;
  end if;
  return new;
end;
$$;

drop trigger if exists capture_game_history on public.game_rooms;
create trigger capture_game_history
  after update of status on public.game_rooms
  for each row execute procedure public.capture_finished_game();

alter table public.profiles enable row level security;
alter table public.user_stats enable row level security;
alter table public.game_history enable row level security;
alter table public.game_rooms enable row level security;
alter table public.players enable row level security;
alter table public.game_actions enable row level security;

revoke all on public.profiles, public.user_stats, public.game_history,
  public.game_rooms, public.players, public.game_actions from anon;

grant select, insert, update on public.profiles to authenticated;
grant select on public.user_stats, public.game_history to authenticated;
grant select, insert on public.game_rooms to authenticated;
grant update (status, current_phase, pot, updated_at) on public.game_rooms to authenticated;
grant select, insert on public.players to authenticated;
grant update (player_name, money, cards, is_active, insurance_amount, invested_amount, has_one_card_penalty)
  on public.players to authenticated;
grant select, insert on public.game_actions to authenticated;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles for select to authenticated
  using ((select auth.uid()) = id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles for insert to authenticated
  with check ((select auth.uid()) = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

drop policy if exists "stats_select_own" on public.user_stats;
create policy "stats_select_own" on public.user_stats for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "history_select_own" on public.game_history;
create policy "history_select_own" on public.game_history for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "rooms_select_authenticated" on public.game_rooms;
create policy "rooms_select_authenticated" on public.game_rooms for select to authenticated using (true);
drop policy if exists "rooms_insert_authenticated" on public.game_rooms;
create policy "rooms_insert_authenticated" on public.game_rooms for insert to authenticated with check (true);
drop policy if exists "rooms_update_authenticated" on public.game_rooms;
create policy "rooms_update_authenticated" on public.game_rooms for update to authenticated using (true) with check (true);

drop policy if exists "players_select_authenticated" on public.players;
create policy "players_select_authenticated" on public.players for select to authenticated using (true);
drop policy if exists "players_insert_own" on public.players;
create policy "players_insert_own" on public.players for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "players_update_authenticated" on public.players;
create policy "players_update_authenticated" on public.players for update to authenticated using (true) with check (true);

drop policy if exists "actions_select_authenticated" on public.game_actions;
create policy "actions_select_authenticated" on public.game_actions for select to authenticated using (true);
drop policy if exists "actions_insert_authenticated" on public.game_actions;
create policy "actions_insert_authenticated" on public.game_actions for insert to authenticated with check (true);
