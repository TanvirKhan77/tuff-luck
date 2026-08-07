# Tuff Luck Logic Phases

## Goal

Use this document as the implementation guide for bringing the rules in `Tuff Luck Characters.md` into the current React + Supabase game in safe, reviewable phases.

The idea is:

1. Keep each Codex task small enough to test.
2. Avoid rewriting all game logic in one pass.
3. Align the current codebase with the official character rules before adding edge cases.

## Current Codebase Snapshot

The current game already has:

- shared card types in `src/lib/supabase.ts`
- helper logic in `src/lib/gameLogic.ts`
- main turn flow and action handling in `src/App.tsx`
- player action UI in `src/components/GameBoard.tsx`

The current implementation appears to be based on an older/alternate ruleset. The card counts already match the new character document, but the names and some abilities do not.

## Recommended Card Mapping

Keep the existing `CardType` codes for now so we do not break storage or client state too early.

Map them like this:

- `K` -> `Count Taxula`
- `Q` -> `Lady Bribesworth`
- `J` -> `Parlay DuPont`
- `A` -> `Crude Law`
- `7` -> `Captain Rosebeard`
- `4` -> `Merchantstein`

This mapping preserves the existing deck counts:

- `K x4`
- `Q x4`
- `J x4`
- `A x2`
- `7 x3`
- `4 x3`

## Main Rule Gaps To Fix

- current card names and descriptions do not match the new rules
- bluff handling exists, but penalties need to fully follow the new document
- insured vs uninsured money needs clearer separation
- doubles need first-class support instead of ad hoc action handling
- duel bets must settle from upcoming duel fixtures
- duel scheduling must follow the round-robin / one-skip rule for odd player counts
- some card effects in the spec target one or two players and need stricter validation

## Phase Plan

### Phase 1: Rename and Centralize Card Rules

Objective: make the codebase speak the same language as the rules document before changing behavior.

Changes:

- update card names and descriptions in `src/lib/supabase.ts`
- create a single rules metadata structure in `src/lib/gameLogic.ts` for:
  - display name
  - count in deck
  - single action
  - double action
  - block behavior
- replace hardcoded text in `src/components/GameBoard.tsx` so the UI reads from shared metadata

Acceptance criteria:

- all card labels in the app match `Tuff Luck Characters.md`
- deck composition still totals 20 cards
- no gameplay behavior changes yet beyond labels and shared rule metadata

Suggested Codex prompt:

`Read Tuff Luck Characters.md and implement Phase 1 from Tuff Luck Logic Phases.md. Keep existing CardType codes, rename the cards in the UI/data layer, centralize card metadata, and do not change gameplay behavior yet.`

### Phase 2: Normalize Player Money and Insurance State

Objective: make money logic reliable before expanding actions.

Changes:

- audit `money`, `insurance_amount`, and any action-specific fields in `src/lib/supabase.ts`
- define utility helpers in `src/lib/gameLogic.ts` for:
  - `getUninsuredMoney`
  - `canAffordFromTotal`
  - `payBank`
  - `receiveFromBank`
  - `moveMoneyToInsurance`
  - `removeInsurance`
- ensure bluff fines, lawsuits, taxes, bribes, and bets all use the same money helpers

Acceptance criteria:

- insured money is tracked separately from uninsured money
- taxes and lawsuits only hit uninsured money
- bluff fines and bets may use insured money if the rules allow it
- no direct money mutations remain scattered across UI components

Suggested Codex prompt:

`Implement Phase 2 from Tuff Luck Logic Phases.md. Refactor the game so insured and uninsured money are handled through shared helpers, and route current money-changing actions through those helpers.`

### Phase 3: Single-Card Transaction Actions

Objective: make every base character action work according to the spec before adding doubles.

Implement:

- `Count Taxula`: charge `$25` to other players, with block support from `Count Taxula`
- `Merchantstein`: insure `$100`
- `Lady Bribesworth`: pay `$25` to the bank to remove one target's insured `$100`
- `Captain Rosebeard`: seize one target hand, choose two cards from the four-card pool, discard the rest
- `Crude Law`: pay `$25` to the bank to force a target to lose `50%` of uninsured money
- `Parlay DuPont`: place one bet on one player in an upcoming duel
- `Free pass`: receive `$25` from the bank

Files likely touched:

- `src/App.tsx`
- `src/components/GameBoard.tsx`
- `src/lib/gameLogic.ts`

Acceptance criteria:

- each single-card action can be selected and resolved end-to-end
- required costs are paid before effects are applied
- target selection is validated
- action summaries/logs use the new character names

Suggested Codex prompt:

`Implement Phase 3 from Tuff Luck Logic Phases.md. Add the single-card actions for all six characters using the shared money helpers and current turn system.`

### Phase 4: Bluff Resolution and Elimination Rules

Objective: bring bluff outcomes in line with the written rules.

Rules to enforce:

- any claimed character may be bluffed
- if the bluff caller is wrong, they pay `$100` to the bank
- if they cannot pay, they lose a card instead
- if a bluff caller loses a card, they do not draw a replacement
- if the bluff caller is wrong, the revealed player swaps the revealed card for a fresh one
- losing both cards eliminates the player

Changes:

- create one shared bluff resolution path in `src/App.tsx` or extracted helpers
- make card-loss handling deterministic and reusable
- ensure elimination updates turn order and duel participation correctly

Acceptance criteria:

- bluff results are consistent across tax, insurance, steal, law, bribe, and bet claims
- wrong bluff calls follow the exact penalty chain
- eliminated players stop acting and are skipped in turn/duel flows

Suggested Codex prompt:

`Implement Phase 4 from Tuff Luck Logic Phases.md. Unify bluff resolution so all claim types use the same penalty and replacement logic, including elimination when a player loses both cards.`

### Phase 5: Double Claims

Objective: support playing both cards as the same claim with upgraded effects.

Implement:

- double `Count Taxula` -> `$50` tax, partial block with one `Count Taxula`, full block with two
- double `Merchantstein` -> insure `$200`
- double `Lady Bribesworth` -> pay `$50` to remove one player's insured `$200` or two players' insured `$100`
- `Captain Rosebeard` remains single-only; double claims are rejected in both the UI and action validation
- double `Crude Law` -> either two separate lawsuits at `50%` each or one target at `75%`
- double `Parlay DuPont` -> two separate bets for the coming duel round

Changes:

- allow the action system to distinguish single vs double claim
- add UI for choosing one target vs two targets where needed
- validate that doubles are only available when the player uses both cards on the same claim
- apply bluff consequences to double card actions

Acceptance criteria:

- double actions are selectable only when allowed
- double actions apply the correct upgraded effect
- all target and amount rules are validated before commit

Suggested Codex prompt:

`Implement Phase 5 from Tuff Luck Logic Phases.md. Add double-claim support for all six characters, including the correct target rules and payout/penalty logic.`

### Phase 6: Duel Schedule and Bet Settlement

Objective: make duels and bets match the official round structure.

Implement:

- keep or improve the round-robin schedule generator in `src/lib/gameLogic.ts`
- ensure odd-player games give each player exactly one skipped duel round across the game
- after two transactions, run the scheduled duel round
- duel winner gets `$100` from the bank
- duel loser gets nothing
- tie gives nobody money
- resolve `Parlay DuPont` bets immediately after the relevant duel results
- winning bets pay double back

Acceptance criteria:

- duel pairings are stable for the game once generated
- bet placement only allows valid upcoming duel targets
- bet settlement happens once and only once

Suggested Codex prompt:

`Implement Phase 6 from Tuff Luck Logic Phases.md. Finalize duel scheduling and bet settlement so the app follows the official round flow of two transactions followed by duels.`

### Phase 7: Matchmaker and Banker Board Rules

Objective: model the board-side responsibilities cleanly in the app.

Implement:

- represent duel slotboard state explicitly
- represent insurance slotboard state explicitly
- represent betting slotboard state explicitly
- decide whether `Matchmaker` fixture editing by `Lady Bribesworth` is:
  - part of MVP
  - a host-only action
  - a later enhancement

Recommendation:

- for now, keep `Banker` and `Matchmaker` as game concepts and UI labels, not separate authentication roles
- if fixture rearranging is added, limit it to future, unresolved duels only

Acceptance criteria:

- board state is readable in UI
- insurance and bet placement are visible without relying only on the action log
- role-driven actions do not break the core round loop

Suggested Codex prompt:

`Implement Phase 7 from Tuff Luck Logic Phases.md. Improve the board representations for duel fixtures, insurance, and bets, while keeping role-specific behavior lightweight unless already required by the rules flow.`

### Phase 8: Cleanup, Tests, and Rule Validation

Objective: reduce regressions after the logic migration.

Changes:

- extract complicated action reducers/helpers out of `src/App.tsx`
- add unit-testable pure functions for:
  - deck generation
  - money calculations
  - bluff outcomes
  - lawsuit calculations
  - tax blocking
  - duel schedule generation
  - bet settlement
- run `npm run build`
- run `npm run typecheck`
- run `npm run lint`

Acceptance criteria:

- no TypeScript errors
- no obvious duplicated rule logic across UI and state handlers
- core pure rule functions are isolated enough for future testing

Suggested Codex prompt:

`Implement Phase 8 from Tuff Luck Logic Phases.md. Refactor the final rules logic for maintainability, reduce duplication, and verify the project with build, lint, and typecheck.`

## Recommended Execution Order

Do not skip the order below unless a later phase is blocked by existing code structure:

1. Phase 1
2. Phase 2
3. Phase 3
4. Phase 4
5. Phase 5
6. Phase 6
7. Phase 7
8. Phase 8

## Notes For Codex

- prefer keeping existing `CardType` codes until all logic is stable
- do not rename Supabase columns unless necessary
- move shared rules into pure helpers before expanding UI branches
- avoid mixing database writes directly inside presentational components when refactoring
- if a phase uncovers schema problems, fix them in the smallest safe step and document the assumption in the phase output

## MVP Recommendation

If the full ruleset feels too large for one pass, treat this as the minimum playable milestone:

1. Phase 1
2. Phase 2
3. Phase 3
4. Phase 4
5. Phase 6

Then add Phase 5 and Phase 7 after the base game is stable.
