-- An approved player is not counted as present until their client enters the
-- room. This prevents a host from starting while the requester is still in the
-- public lobby.

create or replace function public.hold_approved_player_until_entry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'approved' and new.player_id is not null then
    update public.players
    set is_active = false
    where id = new.player_id
      and game_room_id = new.game_room_id;
  end if;
  return new;
end;
$$;

drop trigger if exists hold_approved_player_until_entry on public.game_join_requests;
create trigger hold_approved_player_until_entry
  after insert or update of status, player_id on public.game_join_requests
  for each row execute function public.hold_approved_player_until_entry();

create or replace function public.enter_approved_game_room(
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  target_request public.game_join_requests%rowtype;
  target_room public.game_rooms%rowtype;
  target_player public.players%rowtype;
  room_players jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into target_request
  from public.game_join_requests
  where id = p_request_id
    and requester_user_id = auth.uid()
    and status = 'approved'
  for update;

  if not found or target_request.player_id is null then
    raise exception 'This request is not approved yet';
  end if;

  select * into target_room
  from public.game_rooms
  where id = target_request.game_room_id;
  if not found or target_room.status::text = 'finished' then
    raise exception 'This room is no longer available';
  end if;

  update public.players
  set is_active = true
  where id = target_request.player_id
    and game_room_id = target_request.game_room_id
    and user_id = auth.uid()
  returning * into target_player;

  if not found then
    raise exception 'Your approved player seat could not be found';
  end if;

  update public.game_join_requests
  set updated_at = now()
  where id = p_request_id;

  select coalesce(jsonb_agg(to_jsonb(player_row) order by player_row.player_index), '[]'::jsonb)
  into room_players
  from public.players player_row
  where player_row.game_room_id = target_request.game_room_id;

  return jsonb_build_object(
    'room', to_jsonb(target_room),
    'player', to_jsonb(target_player),
    'players', room_players
  );
end;
$$;

revoke all on function public.enter_approved_game_room(uuid) from public;
grant execute on function public.enter_approved_game_room(uuid) to authenticated;

notify pgrst, 'reload schema';
