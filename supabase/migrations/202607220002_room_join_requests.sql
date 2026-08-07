-- Named public rooms and host-approved join requests.

-- Keep this migration safe to apply even when the earlier account migration
-- has not yet added ownership to legacy player rows.
alter table public.players
  add column if not exists user_id uuid references auth.users(id) on delete set null;

create unique index if not exists players_one_account_per_room
  on public.players (game_room_id, user_id)
  where user_id is not null;

alter table public.game_rooms
  add column if not exists room_name text;

update public.game_rooms
set room_name = 'Room ' || code
where room_name is null or char_length(trim(room_name)) < 2;

alter table public.game_rooms
  alter column room_name set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'game_rooms_room_name_length'
      and conrelid = 'public.game_rooms'::regclass
  ) then
    alter table public.game_rooms
      add constraint game_rooms_room_name_length
      check (char_length(trim(room_name)) between 2 and 40);
  end if;
end;
$$;

create table if not exists public.game_join_requests (
  id uuid primary key default gen_random_uuid(),
  game_room_id uuid not null references public.game_rooms(id) on delete cascade,
  requester_user_id uuid not null references auth.users(id) on delete cascade,
  player_name text not null check (char_length(trim(player_name)) between 2 and 30),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  player_id uuid references public.players(id) on delete set null,
  requested_at timestamptz not null default now(),
  responded_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (game_room_id, requester_user_id)
);

create index if not exists game_join_requests_room_status_idx
  on public.game_join_requests (game_room_id, status, requested_at);

alter table public.game_join_requests enable row level security;
revoke all on public.game_join_requests from public, anon, authenticated;
grant select on public.game_join_requests to authenticated;

drop policy if exists "join_requests_select_participant" on public.game_join_requests;
create policy "join_requests_select_participant" on public.game_join_requests
  for select to authenticated
  using (
    requester_user_id = auth.uid()
    or exists (
      select 1
      from public.game_rooms room
      join public.players host on host.id = room.host_id
      where room.id = game_join_requests.game_room_id
        and host.user_id = auth.uid()
    )
  );

create or replace function public.create_named_game_room(
  p_room_code text,
  p_room_name text,
  p_player_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  normalized_code text;
  normalized_room_name text;
  normalized_player_name text;
  host_player_id uuid;
  created_room public.game_rooms%rowtype;
  created_player public.players%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  normalized_code := upper(trim(coalesce(p_room_code, '')));
  normalized_room_name := trim(coalesce(p_room_name, ''));
  normalized_player_name := trim(coalesce(p_player_name, ''));
  if normalized_code !~ '^[A-Z0-9]{6}$' then raise exception 'Room code must contain 6 letters or numbers'; end if;
  if char_length(normalized_room_name) < 2 or char_length(normalized_room_name) > 40 then
    raise exception 'Room name must be between 2 and 40 characters';
  end if;
  if char_length(normalized_player_name) < 2 or char_length(normalized_player_name) > 30 then
    raise exception 'Player name must be between 2 and 30 characters';
  end if;

  host_player_id := gen_random_uuid();
  insert into public.game_rooms (code, room_name, host_id, status, current_phase, pot)
  values (normalized_code, normalized_room_name, host_player_id, 'waiting', '{}'::jsonb, 0)
  returning * into created_room;

  insert into public.players (
    id, user_id, game_room_id, player_name, player_index, money, cards,
    is_active, insurance_amount, invested_amount, has_one_card_penalty
  ) values (
    host_player_id, auth.uid(), created_room.id, normalized_player_name,
    0, 200, array[]::text[], true, 0, 0, false
  )
  returning * into created_player;

  return jsonb_build_object('room', to_jsonb(created_room), 'player', to_jsonb(created_player));
end;
$$;

revoke all on function public.create_named_game_room(text, text, text) from public;
grant execute on function public.create_named_game_room(text, text, text) to authenticated;

create or replace function public.request_room_join(
  p_game_room_id uuid,
  p_player_name text
)
returns public.game_join_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  target_room public.game_rooms%rowtype;
  normalized_name text;
  existing_player_id uuid;
  saved_request public.game_join_requests%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  normalized_name := trim(coalesce(p_player_name, ''));
  if char_length(normalized_name) < 2 or char_length(normalized_name) > 30 then
    raise exception 'Player name must be between 2 and 30 characters';
  end if;

  select * into target_room
  from public.game_rooms
  where id = p_game_room_id
  for update;

  if not found then raise exception 'Room not found'; end if;
  if target_room.status <> 'waiting' then raise exception 'This game has already started'; end if;

  if exists (
    select 1 from public.players
    where id = target_room.host_id and user_id = auth.uid()
  ) then
    raise exception 'You already host this room';
  end if;

  select id into existing_player_id
  from public.players
  where game_room_id = p_game_room_id and user_id = auth.uid()
  limit 1;

  if existing_player_id is null and (
    select count(*) from public.players where game_room_id = p_game_room_id
  ) >= 6 then
    raise exception 'Room is full';
  end if;

  if existing_player_id is null and exists (
    select 1 from public.players
    where game_room_id = p_game_room_id
      and lower(player_name) = lower(normalized_name)
  ) then
    raise exception 'That player name is already in use in this room';
  end if;

  insert into public.game_join_requests as existing_request (
    game_room_id, requester_user_id, player_name, status, player_id,
    requested_at, responded_at, updated_at
  ) values (
    p_game_room_id, auth.uid(), normalized_name,
    case when existing_player_id is null then 'pending' else 'approved' end,
    existing_player_id, now(),
    case when existing_player_id is null then null else now() end,
    now()
  )
  on conflict (game_room_id, requester_user_id) do update set
    player_name = excluded.player_name,
    status = case
      when existing_request.player_id is not null then 'approved'
      else 'pending'
    end,
    requested_at = now(),
    responded_at = case
      when existing_request.player_id is not null then existing_request.responded_at
      else null
    end,
    updated_at = now()
  returning * into saved_request;

  return saved_request;
end;
$$;

revoke all on function public.request_room_join(uuid, text) from public;
grant execute on function public.request_room_join(uuid, text) to authenticated;

create or replace function public.respond_to_room_join_request(
  p_request_id uuid,
  p_accept boolean
)
returns public.game_join_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  target_request public.game_join_requests%rowtype;
  target_room public.game_rooms%rowtype;
  existing_player_id uuid;
  next_player_index integer;
  created_player_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into target_request
  from public.game_join_requests
  where id = p_request_id
  for update;

  if not found then raise exception 'Join request not found'; end if;

  select * into target_room
  from public.game_rooms
  where id = target_request.game_room_id
  for update;

  if not exists (
    select 1 from public.players
    where id = target_room.host_id and user_id = auth.uid()
  ) then
    raise exception 'Only the room host can respond to join requests';
  end if;

  if target_request.status <> 'pending' then return target_request; end if;

  if not coalesce(p_accept, false) then
    update public.game_join_requests
    set status = 'rejected', responded_at = now(), updated_at = now()
    where id = p_request_id
    returning * into target_request;
    return target_request;
  end if;

  if target_room.status <> 'waiting' then raise exception 'This game has already started'; end if;

  select id into existing_player_id
  from public.players
  where game_room_id = target_request.game_room_id
    and user_id = target_request.requester_user_id
  limit 1;

  if existing_player_id is null then
    if (select count(*) from public.players where game_room_id = target_request.game_room_id) >= 6 then
      raise exception 'Room is full';
    end if;

    if exists (
      select 1 from public.players
      where game_room_id = target_request.game_room_id
        and lower(player_name) = lower(target_request.player_name)
    ) then
      raise exception 'That player name is already in use in this room';
    end if;

    select coalesce(max(player_index), -1) + 1 into next_player_index
    from public.players
    where game_room_id = target_request.game_room_id;

    created_player_id := gen_random_uuid();
    insert into public.players (
      id, user_id, game_room_id, player_name, player_index, money, cards,
      is_active, insurance_amount, invested_amount, has_one_card_penalty
    ) values (
      created_player_id, target_request.requester_user_id,
      target_request.game_room_id, target_request.player_name,
      next_player_index, 200, array[]::text[], true, 0, 0, false
    );
  else
    created_player_id := existing_player_id;
    update public.players set is_active = true where id = existing_player_id;
  end if;

  update public.game_join_requests
  set status = 'approved', player_id = created_player_id,
      responded_at = now(), updated_at = now()
  where id = p_request_id
  returning * into target_request;

  return target_request;
end;
$$;

revoke all on function public.respond_to_room_join_request(uuid, boolean) from public;
grant execute on function public.respond_to_room_join_request(uuid, boolean) to authenticated;

create or replace function public.close_room_join_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'waiting' and new.status <> 'waiting' then
    update public.game_join_requests
    set status = 'rejected', responded_at = now(), updated_at = now()
    where game_room_id = new.id and status = 'pending';
  end if;
  return new;
end;
$$;

drop trigger if exists close_join_requests_when_game_starts on public.game_rooms;
create trigger close_join_requests_when_game_starts
  after update of status on public.game_rooms
  for each row execute function public.close_room_join_requests();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'game_join_requests'
    )
  then
    alter publication supabase_realtime add table public.game_join_requests;
  end if;
end;
$$;

-- Make newly added columns and RPC functions visible to PostgREST immediately.
notify pgrst, 'reload schema';
