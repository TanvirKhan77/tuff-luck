-- Recoverable idempotency leases for multiplayer actions.
-- A deterministic lock prevents duplicate side effects. If a browser disappears
-- before it records the action/phase result, the same action may reclaim the
-- abandoned lease after a short timeout instead of freezing the room forever.

-- Internal idempotency state lives outside the player-writable action log. The
-- room id is part of each primary key so a UUID used in another room cannot
-- block this room's lease or completion.
create table if not exists public.game_action_locks (
  id uuid not null,
  game_room_id uuid not null references public.game_rooms(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  action_type text not null,
  action_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (game_room_id, id)
);

create table if not exists public.game_action_completions (
  id uuid not null,
  game_room_id uuid not null references public.game_rooms(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  action_type text not null,
  action_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (game_room_id, id, action_type)
);

alter table public.game_action_locks enable row level security;
alter table public.game_action_completions enable row level security;
revoke all on public.game_action_locks from public, anon, authenticated;
revoke all on public.game_action_completions from public, anon, authenticated;
grant select on public.game_action_completions to authenticated;

drop policy if exists "completion_select_room_member" on public.game_action_completions;
create policy "completion_select_room_member" on public.game_action_completions
  for select to authenticated
  using (
    exists (
      select 1
      from public.players
      where game_room_id = game_action_completions.game_room_id
        and user_id = auth.uid()
    )
  );

create or replace function public.acquire_game_action_lock(
  p_lock_id uuid,
  p_game_room_id uuid,
  p_player_id uuid,
  p_action_type text,
  p_action_data jsonb,
  p_ttl_seconds integer default 30
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if p_action_type not like '%\_lock' escape '\' then
    raise exception 'Only action lock rows may use this function';
  end if;

  if not exists (
    select 1
    from public.players
    where game_room_id = p_game_room_id
      and user_id = auth.uid()
  ) then
    raise exception 'Player is not a member of this room';
  end if;

  if not exists (
    select 1
    from public.players
    where id = p_player_id
      and game_room_id = p_game_room_id
  ) then
    raise exception 'Lock player does not belong to this room';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_game_room_id::text || ':' || p_lock_id::text, 0));

  delete from public.game_action_locks
  where game_room_id = p_game_room_id
    and id = p_lock_id
    and created_at < now() - make_interval(secs => greatest(coalesce(p_ttl_seconds, 30), 10));

  begin
    insert into public.game_action_locks (id, game_room_id, player_id, action_type, action_data)
    values (p_lock_id, p_game_room_id, p_player_id, p_action_type, p_action_data);
    return true;
  exception
    when unique_violation then
      return false;
  end;
end;
$$;

revoke all on function public.acquire_game_action_lock(uuid, uuid, uuid, text, jsonb, integer) from public;
grant execute on function public.acquire_game_action_lock(uuid, uuid, uuid, text, jsonb, integer) to authenticated;

-- Apply one or more player mutations and their durable completion marker in a
-- single database transaction. The advisory lock makes a repeated completion
-- id an exactly-once operation even when several player rows are involved.
create or replace function public.apply_game_action_completion(
  p_completion_id uuid,
  p_game_room_id uuid,
  p_player_id uuid,
  p_action_type text,
  p_action_data jsonb,
  p_player_updates jsonb default '[]'::jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  update_item jsonb;
  expected_state jsonb;
  next_state jsonb;
  existing_action public.game_action_completions%rowtype;
  target_player public.players%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if not (p_action_type = any (array[
    'tax_settlement_complete',
    'investment_refund_complete',
    'insurance_complete',
    'bribe_complete',
    'lawsuit_complete',
    'invest_complete',
    'block_tax_complete',
    'pay_tax_complete',
    'ignore_lawsuit_complete',
    'call_bluff_complete',
    'steal_confirm_complete',
    'chicken_out_complete',
    'rearrange_fixtures_complete',
    'duel_card_replacement_complete',
    'duel_investor_settlement_complete',
    'duel_winner_payout_complete',
    'duel_settlement_complete'
  ])) then
    raise exception 'Unsupported game action completion type';
  end if;

  if not exists (
    select 1
    from public.players
    where game_room_id = p_game_room_id
      and user_id = auth.uid()
  ) then
    raise exception 'Player is not a member of this room';
  end if;

  if not exists (
    select 1
    from public.players
    where id = p_player_id
      and game_room_id = p_game_room_id
  ) then
    raise exception 'Completion player does not belong to this room';
  end if;

  if jsonb_typeof(coalesce(p_player_updates, '[]'::jsonb)) <> 'array' then
    raise exception 'Player updates must be a JSON array';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_game_room_id::text || ':' || p_completion_id::text, 0));

  select * into existing_action
  from public.game_action_completions
  where game_room_id = p_game_room_id
    and id = p_completion_id
    and action_type = p_action_type;

  if found then
    if existing_action.player_id <> p_player_id then
      raise exception 'Completion id is already used by a different action';
    end if;
    return true;
  end if;

  for update_item in
    select value
    from jsonb_array_elements(coalesce(p_player_updates, '[]'::jsonb))
    order by value ->> 'player_id'
  loop
    select *
    into target_player
    from public.players
    where id = (update_item ->> 'player_id')::uuid
      and game_room_id = p_game_room_id
    for update;

    if not found then
      raise exception 'Updated player does not belong to this room';
    end if;

    expected_state := coalesce(update_item -> 'expected', '{}'::jsonb);
    next_state := coalesce(update_item -> 'next', '{}'::jsonb);

    if (expected_state ? 'money' and target_player.money is distinct from (expected_state ->> 'money')::integer)
      or (expected_state ? 'insurance_amount' and target_player.insurance_amount is distinct from (expected_state ->> 'insurance_amount')::integer)
      or (expected_state ? 'invested_amount' and target_player.invested_amount is distinct from (expected_state ->> 'invested_amount')::integer)
      or (expected_state ? 'cards' and to_jsonb(target_player.cards) is distinct from expected_state -> 'cards')
      or (expected_state ? 'is_active' and target_player.is_active is distinct from (expected_state ->> 'is_active')::boolean)
    then
      raise exception 'Player state changed before completion' using errcode = '40001';
    end if;

    update public.players
    set
      money = case when next_state ? 'money' then (next_state ->> 'money')::integer else money end,
      insurance_amount = case when next_state ? 'insurance_amount' then (next_state ->> 'insurance_amount')::integer else insurance_amount end,
      invested_amount = case when next_state ? 'invested_amount' then (next_state ->> 'invested_amount')::integer else invested_amount end,
      cards = case when next_state ? 'cards' then array(select jsonb_array_elements_text(next_state -> 'cards')) else cards end,
      is_active = case when next_state ? 'is_active' then (next_state ->> 'is_active')::boolean else is_active end
    where id = target_player.id;
  end loop;

  insert into public.game_action_completions (id, game_room_id, player_id, action_type, action_data)
  values (p_completion_id, p_game_room_id, p_player_id, p_action_type, p_action_data);

  return true;
end;
$$;

revoke all on function public.apply_game_action_completion(uuid, uuid, uuid, text, jsonb, jsonb) from public;
grant execute on function public.apply_game_action_completion(uuid, uuid, uuid, text, jsonb, jsonb) to authenticated;

-- Normal action rows remain client-writable for the existing client-authority
-- game model, but deterministic locks/completions can only be created by the
-- validated SECURITY DEFINER functions above.
drop policy if exists "actions_insert_authenticated" on public.game_actions;
create policy "actions_insert_room_member" on public.game_actions
  for insert to authenticated
  with check (
    action_type not like '%\_lock' escape '\'
    and action_type not like '%\_complete' escape '\'
    and exists (
      select 1
      from public.players
      where game_room_id = game_actions.game_room_id
        and user_id = auth.uid()
    )
  );
