# Tuff Luck

A real-time multiplayer bluff-and-strategy card game built with Next.js + TypeScript and powered by Supabase Auth, Postgres, and Realtime.

This README documents the current implementation logic in the codebase, including game phases, card effects, bluff resolution, duel settlement, and turn gating.

## Quick Summary

- Players: 2 to 6
- Starting money: `$200` each
- Cards in hand: `2` cards per player at game start
- Main flow: Lobby -> Waiting Room -> Transaction Round 1 -> Transaction Round 2 -> Duel -> Finished
- Backend: Supabase Auth plus tables (`game_rooms`, `players`, `game_actions`, `profiles`, `user_stats`, `game_history`) and Realtime subscriptions

## Tech Stack

- Next.js 14 App Router
- React 18
- TypeScript
- Tailwind CSS
- Supabase JS (`@supabase/supabase-js`)
- Supabase SSR helpers (`@supabase/ssr`)
- Lucide icons

## Game Data Model

### Card Types

- `K` = Shark
- `Q` = Bribe
- `J` = Bookie
- `A` = Lawyer
- `7` = Rebel
- `4` = Insurer

### Deck Composition

The deck used by `dealCards` / `generateFreshCards`:

- `K x4`
- `Q x4`
- `J x4`
- `A x2`
- `7 x3`
- `4 x3`

Total: `20` cards. Cards are shuffled with Fisher-Yates.

### Core Tables Used

- `game_rooms`
- `players`
- `game_actions`

`game_rooms.current_phase` stores dynamic phase state (turn index, actions log, duel schedule, resolved pairs, etc).

## Environment Variables

Create `.env.local` in the project root:

```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
```

### Authentication and history setup

1. In Supabase Authentication, enable the Email provider.
2. Add your local and deployed URLs under **Authentication -> URL Configuration** so confirmation and password-reset links can return to the app.
3. Apply the SQL files in `supabase/migrations` in filename order (or run `supabase db push`). They add account ownership, profiles, stats/history, RLS policies, recoverable multiplayer action locks, atomic shared action projection, named rooms, and host-approved join requests.
4. Keep `game_rooms` and `players` enabled in the `supabase_realtime` publication for multiplayer updates.

The client never stores passwords. Supabase Auth owns credentials and browser sessions; only the public/publishable key belongs in `.env.local`.

## Run Locally

```bash
npm install
npm run dev
```

Build and preview:

```bash
npm run build
npm run preview
```

Type check:

```bash
npm run typecheck
```

## Supabase Schema (Expected)

Use this as a practical reference for required fields used in the app:

```sql
create table if not exists game_rooms (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  host_id uuid not null,
  status text not null check (status in ('waiting','transaction_1','transaction_2','duel','finished')),
  current_phase jsonb not null default '{}'::jsonb,
  pot integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists players (
  id uuid primary key,
  game_room_id uuid not null references game_rooms(id) on delete cascade,
  player_name text not null,
  player_index integer not null,
  money integer not null default 200,
  cards text[] not null default '{}',
  is_active boolean not null default true,
  insurance_amount integer not null default 0,
  invested_amount integer not null default 0,
  has_one_card_penalty boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists game_actions (
  id uuid primary key default gen_random_uuid(),
  game_room_id uuid not null references game_rooms(id) on delete cascade,
  player_id uuid not null,
  action_type text not null,
  action_data jsonb not null,
  created_at timestamptz not null default now()
);
```

## Room and Session Logic

### Create Game

- Generates 6-char room code via `generateRoomCode()`.
- The host supplies a public room name (2-40 characters).
- Atomically creates the `game_rooms` row and host player through `create_named_game_room`.
- Creates the room with `status='waiting'`.
- Creates host player with:
  - `money=200`
  - `cards=[]` initially
  - `is_active=true`
  - `insurance_amount=0`
  - `invested_amount=0`

### Join Game

- Waiting rooms created by other players appear in the public lobby with their host and player count.
- A player can send a named join request; the host approves or declines it from the waiting room.
- Approval atomically creates the new player seat while enforcing the six-player limit and unique table names.
- Approved players can enter from the "Your join requests" panel.
- The private room-code flow remains available for direct invites.
- Player name + room code are trimmed and normalized.
- If same name already exists in room (case-insensitive), player rejoins that record (`is_active=true`), even if game already started.
- New join is blocked when:
  - room not found
  - game not in `waiting`
  - room already has 6 players

## Realtime Sync

### App subscriptions

When in a room, app subscribes to:

- `game_rooms` row changes for room status/phase updates
- `players` table changes for roster/money/cards updates
- `game_join_requests` changes for host approvals and requester status updates

### GameBoard subscriptions

- Subscribes to `game_actions` to refresh persistent invest history display.

## Phase Flow

### 1) Waiting

- Host can start game when players count is between 2 and 6.

### 2) Transaction Round 1

- On start, cards are dealt (2 each) and `currentPlayerIndex=0`.

### 3) Transaction Round 2

- Triggered automatically when turn wraps to index `0` after Round 1.

### 4) Duel

- Triggered automatically when turn wraps to index `0` after Round 2.
- Duel schedule is generated with round-robin pairing (`generateDuelSchedule`).
- Each round has one or more pairs. A pair resolves only after both players submit `duel_card`.

### 5) Finished

- After all duel rounds resolve, highest-money player is set winner.
- `game_finished` action is appended once.

## Action Logic (Transaction Phases)

All actions are persisted to `game_actions`, and important prompts/results are also mirrored in `game_rooms.current_phase.actions` for shared UI state.

### `K` Shark -> `tax`

- Claims tax against all active opponents.
- Charge per opponent = `min(25, available_money)`.
- Tax is not deducted immediately. Each taxed player must respond.
- Possible responses: `pay_tax`, `block_tax`, or `call_bluff`.

### `4` Insurer -> `insurance`

- Fixed secure amount: `$100` only.
- Requires at least `$100` available unsecured funds.
- Moves money to `insurance_amount`.
- Others may `call_bluff` or `ignore_insurance`.
- If unresolved, auto-ignored after 5 seconds.

### `Q` Bribe -> `bribe`

- Cost: `$25` (if target has insurance to break).
- Target insured money is unsecured (moved back to `money`), target insurance becomes `0`.

### `A` Lawyer -> `lawsuit`

- Filing cost: `$25` immediate.
- Cannot file if target has no available unsecured balance.
- Target can `call_bluff` or `ignore_lawsuit`.
- `ignore_lawsuit` means target loses `floor(50% of unsecured)`.

### `7` Rebel -> `steal`

- Initiates steal attempt on target.
- Target can `call_bluff` or `accept_steal`.
- If accepted (or bluff call fails), thief chooses exactly 2 cards from combined hands (`steal_confirm`).
- Target receives fresh replacement cards up to their pre-transfer hand count (max 2).
- If target ends with 0 replacement cards, target becomes inactive.

### `J` Bookie -> `invest`

- UI uses fixed investment amount `$100`.
- Stake increases `invested_amount`.
- Others can `call_bluff` or `ignore_invest`.
- If unresolved, auto-ignore after 5 seconds.

### `chicken_out`

- Player gains `$25`.
- Turn ends immediately.

## Bluff Resolution

Bluff call action: `call_bluff` with context (`tax`, `block_tax`, `steal`, `invest`, `insurance`, `lawsuit`).

### General penalty model

- If caller is wrong: caller penalized.
- If caller is correct: bluffer penalized.
- Penalty sequence:
  - Unsecure insured funds first (`insurance_amount -> money`).
  - Attempt `$100` penalty.
  - If cannot pay, lose a card.

### Important context outcomes

- `tax` bluff called correctly:
  - Tax is canceled (`taxCancelled=true`).
- `tax` bluff called incorrectly:
  - Caller still pays tax to taxer.
  - Revealed Shark can be replaced with fresh card.
- `block_tax` called correctly:
  - Fake blocker takes penalty and tax is reapplied.
- `lawsuit` called correctly:
  - Lawsuit canceled.
- `steal` called correctly:
  - Steal canceled.
- `steal` called incorrectly:
  - Steal proceeds to card selection flow.
- `invest` called correctly:
  - Invest stake is canceled/released.
- `insurance` called correctly:
  - Insurance claim canceled.

## Duel Logic

### Duel card comparison

`getDuelWinner(card1, card2)` rules:

- `K` beats `Q`, `7`
- `Q` beats `J`, `7`
- `J` beats `K`, `7`
- `A` beats `K`, `Q`, `J`, `7`
- `7` beats `4`
- `4` loses to `7`, and ties against `K/Q/J/A`
- Same card is tie

### Round resolution

When both players in a pair submit `duel_card`:

- Winner gets base `+$100`.
- Both revealed cards are replaced with fresh cards.
- Pair investment actions are settled and removed from phase action list.

### Investment settlement per pair

For each investor on this pair:

- Stake loss = total invested on pair
- Winner return = `2 x stake_on_winner`
- New money = `money - stake_loss + winner_return`
- `invested_amount` reduced by settled stake

Draw behavior:

- No `$100` duel winner payout
- Pair investments are lost (no winner return)

### Endgame winner

After all duel rounds:

- Players sorted by `money desc`, then `player_index asc`
- Top player is winner
- Room status set to `finished`

## Turn Gating (Important)

Turn does not advance until gated interactions resolve:

- Tax collection waits for all charged players to respond.
- Taxer must resolve each tax block (`call_bluff` or `ignore_block`).
- Lawsuit waits for `call_bluff` or `ignore_lawsuit`.
- Steal waits for either correct bluff cancel or `steal_confirm`.
- Invest waits for `call_bluff` or `ignore_invest`.
- Insurance waits for `call_bluff` or `ignore_insurance`.

Turn advances immediately on:

- `chicken_out`
- `ignore_blocks`

## UI Interaction Notes

- Hand panel has `Claim` and `Bluff` modes.
- Claim mode shows first 2 cards from player hand.
- Bluff mode shows card types not in those first 2 cards, letting players represent claims strategically.
- Bluff/response banner appears contextually based on latest unresolved actions.

## NPM Scripts

- `npm run dev` - Start the Next.js development server
- `npm run build` - Production build
- `npm run start` - Serve the production build
- `npm run lint` - ESLint
- `npm test` - Run the game-logic regression suite
- `npm run typecheck` - TypeScript type check

## Key Files

- `app/page.tsx` - Game state orchestration, Supabase writes, phase transitions, and action recovery
- `src/components/game/` - In-game UI, action prompts, bluff responses, fixtures, and duel inputs
- `src/components/GameLobby.tsx` - Create/join room UI
- `src/components/WaitingRoom.tsx` - Pre-game room and host start
- `src/lib/gameLogic.ts` - Deck utilities, duel winner logic, round-robin duel scheduling
- `src/lib/supabase.ts` - Supabase client and shared TS types

## Current Practical Constraints

- New players cannot join after game start, but previous players can rejoin by name.
- Auth helper methods exist, but lobby currently focuses on room-based access flow.
- Core game behavior is driven by client logic plus Supabase persistence/realtime events.
