-- Project transaction claims/responses into the shared room phase in the same
-- database transaction as their durable action record. This prevents a claim
-- from being committed without ever becoming visible to the other players.

create or replace function public.project_game_action_to_phase(
  p_game_room_id uuid,
  p_action_data jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  room_row public.game_rooms%rowtype;
  phase_actions jsonb;
  next_phase jsonb;
  expected_turn_sequence integer;
  current_turn_sequence integer;
  next_revision integer;
  action_id text;
  action_kind text;
begin
  action_id := nullif(p_action_data ->> 'actionId', '');
  action_kind := p_action_data ->> 'type';
  if action_id is null or not (action_kind = any (array[
    'tax', 'insurance', 'bribe', 'lawsuit', 'steal', 'invest',
    'chicken_out', 'rearrange_fixtures', 'pay_tax', 'block_tax',
    'call_bluff', 'ignore_block', 'ignore_blocks', 'ignore_invest',
    'ignore_insurance', 'ignore_bribe', 'ignore_rearrange',
    'ignore_lawsuit', 'accept_steal', 'steal_confirm'
  ])) then
    return false;
  end if;

  select * into room_row
  from public.game_rooms
  where id = p_game_room_id
  for update;

  if not found or room_row.status::text <> p_action_data ->> 'phaseStatus' then
    return false;
  end if;

  begin
    expected_turn_sequence := (p_action_data ->> 'turnSequence')::integer;
    current_turn_sequence := coalesce((room_row.current_phase ->> 'turnSequence')::integer, 0);
  exception when invalid_text_representation then
    return false;
  end;
  if expected_turn_sequence is distinct from current_turn_sequence then return false; end if;

  phase_actions := coalesce(room_row.current_phase -> 'actions', '[]'::jsonb);
  if jsonb_typeof(phase_actions) <> 'array' then phase_actions := '[]'::jsonb; end if;
  if exists (
    select 1 from jsonb_array_elements(phase_actions) as action_entry(value)
    where action_entry.value ->> 'actionId' = action_id
  ) then
    return true;
  end if;

  next_phase := jsonb_set(
    coalesce(room_row.current_phase, '{}'::jsonb),
    '{actions}',
    phase_actions || jsonb_build_array(p_action_data),
    true
  );
  if jsonb_typeof(p_action_data -> 'duelScheduleAfter') = 'array' then
    next_phase := jsonb_set(next_phase, '{duel_schedule}', p_action_data -> 'duelScheduleAfter', true);
  end if;
  next_revision := coalesce((room_row.current_phase ->> 'actionRevision')::integer, 0) + 1;
  next_phase := jsonb_set(next_phase, '{actionRevision}', to_jsonb(next_revision), true);

  update public.game_rooms
  set current_phase = next_phase,
      updated_at = now()
  where id = p_game_room_id;
  return true;
end;
$$;

revoke all on function public.project_game_action_to_phase(uuid, jsonb) from public;

create or replace function public.record_game_action_and_project(
  p_action_id uuid,
  p_game_room_id uuid,
  p_player_id uuid,
  p_action_type text,
  p_action_data jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  existing_action public.game_actions%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_action_type like '%\_lock' escape '\' or p_action_type like '%\_complete' escape '\' then
    raise exception 'Internal action types are not accepted';
  end if;
  if p_action_type is distinct from p_action_data ->> 'type' then
    raise exception 'Action type does not match action data';
  end if;
  if p_player_id::text is distinct from p_action_data ->> 'playerId' then
    raise exception 'Action player does not match action data';
  end if;
  if not exists (
    select 1 from public.players
    where game_room_id = p_game_room_id and user_id = auth.uid()
  ) then
    raise exception 'Player is not a member of this room';
  end if;
  if not exists (
    select 1 from public.players
    where id = p_player_id and game_room_id = p_game_room_id
  ) then
    raise exception 'Action player does not belong to this room';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_game_room_id::text || ':' || p_action_id::text, 0));
  select * into existing_action from public.game_actions where id = p_action_id;
  if found then
    if existing_action.game_room_id <> p_game_room_id
      or existing_action.player_id <> p_player_id
      or existing_action.action_type <> p_action_type
    then
      raise exception 'Action id is already used by a different action';
    end if;
    return public.project_game_action_to_phase(p_game_room_id, existing_action.action_data);
  else
    insert into public.game_actions (id, game_room_id, player_id, action_type, action_data)
    values (p_action_id, p_game_room_id, p_player_id, p_action_type, p_action_data);
  end if;

  return public.project_game_action_to_phase(p_game_room_id, p_action_data);
end;
$$;

revoke all on function public.record_game_action_and_project(uuid, uuid, uuid, text, jsonb) from public;
grant execute on function public.record_game_action_and_project(uuid, uuid, uuid, text, jsonb) to authenticated;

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
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not (p_action_type = any (array[
    'tax_settlement_complete', 'investment_refund_complete', 'insurance_complete',
    'bribe_complete', 'lawsuit_complete', 'invest_complete', 'block_tax_complete',
    'pay_tax_complete', 'ignore_lawsuit_complete', 'call_bluff_complete',
    'steal_confirm_complete', 'chicken_out_complete', 'rearrange_fixtures_complete',
    'duel_card_replacement_complete', 'duel_investor_settlement_complete',
    'duel_winner_payout_complete', 'duel_settlement_complete'
  ])) then
    raise exception 'Unsupported game action completion type';
  end if;
  if not exists (
    select 1 from public.players
    where game_room_id = p_game_room_id and user_id = auth.uid()
  ) then
    raise exception 'Player is not a member of this room';
  end if;
  if not exists (
    select 1 from public.players
    where id = p_player_id and game_room_id = p_game_room_id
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
    perform public.project_game_action_to_phase(p_game_room_id, existing_action.action_data);
    return true;
  end if;

  for update_item in
    select value
    from jsonb_array_elements(coalesce(p_player_updates, '[]'::jsonb))
    order by value ->> 'player_id'
  loop
    select * into target_player
    from public.players
    where id = (update_item ->> 'player_id')::uuid
      and game_room_id = p_game_room_id
    for update;
    if not found then raise exception 'Updated player does not belong to this room'; end if;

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
    set money = case when next_state ? 'money' then (next_state ->> 'money')::integer else money end,
        insurance_amount = case when next_state ? 'insurance_amount' then (next_state ->> 'insurance_amount')::integer else insurance_amount end,
        invested_amount = case when next_state ? 'invested_amount' then (next_state ->> 'invested_amount')::integer else invested_amount end,
        cards = case when next_state ? 'cards' then array(select jsonb_array_elements_text(next_state -> 'cards')) else cards end,
        is_active = case when next_state ? 'is_active' then (next_state ->> 'is_active')::boolean else is_active end
    where id = target_player.id;
  end loop;

  insert into public.game_action_completions (id, game_room_id, player_id, action_type, action_data)
  values (p_completion_id, p_game_room_id, p_player_id, p_action_type, p_action_data);
  perform public.project_game_action_to_phase(p_game_room_id, p_action_data);
  return true;
end;
$$;

revoke all on function public.apply_game_action_completion(uuid, uuid, uuid, text, jsonb, jsonb) from public;
grant execute on function public.apply_game_action_completion(uuid, uuid, uuid, text, jsonb, jsonb) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'game_action_completions'
    )
  then
    alter publication supabase_realtime add table public.game_action_completions;
  end if;
end;
$$;
