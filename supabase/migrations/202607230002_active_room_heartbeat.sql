-- Keep only genuinely active waiting rooms.
-- Hosts update game_rooms.updated_at every 30 seconds while their waiting-room
-- client is open. A missing heartbeat for three minutes marks the room stale.

create index if not exists game_rooms_status_updated_at_idx
  on public.game_rooms (status, updated_at desc);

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
        or coalesce(room.updated_at, room.created_at) < now() - interval '3 minutes'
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
