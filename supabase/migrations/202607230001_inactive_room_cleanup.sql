-- Remove abandoned game rooms without requiring broad client-side DELETE access.
-- Cleanup is invoked when an authenticated player opens or manually refreshes
-- the public lobby. It does not introduce a browser polling loop.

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
    -- A valid room always has its host player. Empty rooms are failed/orphaned
    -- creations and are safe to remove immediately.
    (
      room.status::text = 'waiting'
      and not exists (
        select 1 from public.players player
        where player.game_room_id = room.id
      )
    )
    -- Waiting rooms expire after two hours without a room update.
    or (
      room.status::text = 'waiting'
      and coalesce(room.updated_at, room.created_at) < now() - interval '2 hours'
    )
    -- Finished rooms remain for one day; durable game_history rows are stored
    -- separately and survive room cleanup.
    or (
      room.status::text = 'finished'
      and coalesce(room.updated_at, room.created_at) < now() - interval '24 hours'
    )
    -- A transaction/duel room untouched for a day is considered abandoned.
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
