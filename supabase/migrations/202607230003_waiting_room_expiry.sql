-- Waiting rooms have a fixed ten-minute lifetime. A heartbeat keeps an active
-- room visible during that window but never extends its expiry time.

create or replace function public.close_expired_waiting_room(
  p_game_room_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_room_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  delete from public.game_rooms room
  using public.players host
  where room.id = p_game_room_id
    and room.status::text = 'waiting'
    and room.created_at <= now() - interval '10 minutes'
    and host.id = room.host_id
    and host.game_room_id = room.id
    and host.user_id = auth.uid()
  returning room.id into deleted_room_id;

  return deleted_room_id is not null;
end;
$$;

revoke all on function public.close_expired_waiting_room(uuid) from public;
grant execute on function public.close_expired_waiting_room(uuid) to authenticated;

create or replace function public.cleanup_inactive_game_rooms()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  deleted_count integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  delete from public.game_rooms room
  where
    (
      room.status::text = 'waiting'
      and (
        not exists (
          select 1 from public.players player
          where player.game_room_id = room.id
        )
        or room.created_at <= now() - interval '10 minutes'
      )
    )
    or (
      room.status::text = 'finished'
      and coalesce(room.updated_at, room.created_at) < now() - interval '24 hours'
    )
    or (
      room.status::text in ('transaction_1', 'transaction_2', 'duel')
      and coalesce(room.updated_at, room.created_at) < now() - interval '24 hours'
    );

  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

revoke all on function public.cleanup_inactive_game_rooms() from public;
grant execute on function public.cleanup_inactive_game_rooms() to authenticated;

notify pgrst, 'reload schema';
