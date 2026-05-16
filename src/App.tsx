import { useState, useEffect, useCallback } from 'react';
import { supabase, GameRoom, Player, CardType } from './lib/supabase';
import {
  CARD_RULES,
  canAffordFromTotal,
  countMatchingCards,
  dealCards,
  filterPlayableDuelPairs,
  generateDuelSchedule,
  generateFreshCards,
  generateRoomCode,
  getPairKey,
  getUpcomingDuelPairs,
  getUninsuredMoney,
  moveMoneyToInsurance,
  payBank,
  receiveFromBank,
  releaseInvestment,
  removeOneCardForPenalty,
  removeInsurance,
  replaceClaimedCardsInHand,
  reserveInvestment
} from './lib/gameLogic';
import GameLobby from './components/GameLobby';
import WaitingRoom from './components/WaitingRoom';
import GameBoard from './components/GameBoard';

type AppState = 'lobby' | 'waiting' | 'playing';

function App() {
  const [appState, setAppState] = useState<AppState>('lobby');
  const [currentPlayerId, setCurrentPlayerId] = useState<string>('');
  const [gameRoom, setGameRoom] = useState<GameRoom | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [currentPlayer, setCurrentPlayer] = useState<Player | null>(null);

  // Dialog state
  const [activeDialog, setActiveDialog] = useState<{
    type: 'lawsuit' | 'tax' | 'steal' | 'bribe' | 'invest' | 'insurance' | 'duel';
    title: string;
    message: string;
    targetPlayer?: string;
    amount?: number;
  } | null>(null);

  // Bluff result dialog state
  const [bluffResultDialog, setBluffResultDialog] = useState<{
    blufferName: string;
    callerName: string;
    wasCorrect: boolean;
    loserName: string;
    lostMoney: boolean;
    lostCard: boolean;
  } | null>(null);

  // Duel result dialog state
  const [duelResultDialog, setDuelResultDialog] = useState<{
    winnerName: string;
    loserName: string;
    winnerCard: string;
    loserCard: string;
    winnerGained: number;
    investmentBonus: number;
    loserLostInvestment: number;
  } | null>(null);

  // Track last shown duel start/result to avoid duplicate dialogs
  const [lastShownDuelStartIndex, setLastShownDuelStartIndex] = useState<number | null>(null);
  const [lastShownDuelResultCount, setLastShownDuelResultCount] = useState<number>(0);

  const [cardLossSelection, setCardLossSelection] = useState<{
    reason: string;
    callerName: string;
    targetName: string;
  } | null>(null);

  const [cardSelection, setCardSelection] = useState<{
    action: string;
    targetPlayer: string;
    amount: number;
  } | null>(null);

  const [joinError, setJoinError] = useState<string>('');

  // Dialog function to show various game dialogs
  const showDialog = (dialog: {
    type: 'lawsuit' | 'tax' | 'steal' | 'bribe' | 'invest' | 'insurance' | 'duel';
    title: string;
    message: string;
    targetPlayer?: string;
    amount?: number;
  }) => {
    setActiveDialog(dialog);
  };

  const handleClearJoinError = () => {
    setJoinError('');
  };

  const loadPlayers = useCallback(async (roomId?: string) => {
    const id = roomId || gameRoom?.id;
    if (!id) return;

    const { data } = await supabase
      .from('players')
      .select('*')
      .eq('game_room_id', id)
      .order('player_index', { ascending: true });

    if (data) {
      setPlayers(data);
      const current = data.find(p => p.id === currentPlayerId);
      if (current) setCurrentPlayer(current);
    }
  }, [gameRoom?.id, currentPlayerId]);

  useEffect(() => {
    if (!gameRoom) return;

    const channel = supabase
      .channel(`room:${gameRoom.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_rooms',
          filter: `id=eq.${gameRoom.id}`
        },
        (payload) => {
          if (payload.new) {
            setGameRoom(payload.new as GameRoom);
            if ((payload.new as GameRoom).status !== 'waiting' && appState === 'waiting') {
              setAppState('playing');
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'players',
          filter: `game_room_id=eq.${gameRoom.id}`
        },
        () => {
          loadPlayers();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [gameRoom, appState, loadPlayers]);

  useEffect(() => {
    if (!gameRoom || !currentPlayer) return;
    const phase = gameRoom.current_phase;
    const actions = phase?.actions || [];
    const lastAction = actions.length > 0 ? actions[actions.length - 1] : null;

    // Show duel start dialog for both duel participants
    if (gameRoom.status === 'duel' && lastAction?.type === 'duel_start') {
      const pair: string[] = lastAction.pair || phase.duel_pairs || [];
      const roundIndex: number = lastAction.roundIndex ?? (phase.duel_round_index ?? 0);
      if (pair.includes(currentPlayer.id) && lastShownDuelStartIndex !== roundIndex) {
        const opponent = players.find(p => p.id === (pair[0] === currentPlayer.id ? pair[1] : pair[0]));
        showDialog({
          type: 'duel',
          title: 'DUEL START!',
          message: `You are dueling ${opponent?.player_name || 'your opponent'}. Reveal a card.`,
        });
        setLastShownDuelStartIndex(roundIndex);
      }
    }

    // Show duel result dialog for everyone when a duel_result action is recorded
    if (lastAction?.type === 'duel_result' && actions.length !== lastShownDuelResultCount) {
      setDuelResultDialog({
        winnerName: lastAction.winnerName,
        loserName: lastAction.loserName,
        winnerCard: lastAction.winnerCard,
        loserCard: lastAction.loserCard,
        winnerGained: typeof lastAction.winnerGained === 'number'
          ? lastAction.winnerGained
          : (lastAction.winnerId ? 100 : 0),
        investmentBonus: lastAction.investmentBonus ?? 0,
        loserLostInvestment: lastAction.loserLostInvestment ?? 0,
      });
      setLastShownDuelResultCount(actions.length);
    }
  }, [gameRoom, gameRoom?.current_phase?.actions, gameRoom?.status, currentPlayer, currentPlayer?.id, players, lastShownDuelStartIndex, lastShownDuelResultCount]);

  // Rehydrate currentPlayer whenever players or currentPlayerId changes
  useEffect(() => {
    if (!currentPlayer && currentPlayerId && players.length) {
      const me = players.find(p => p.id === currentPlayerId);
      if (me) setCurrentPlayer(me);
    }
  }, [players, currentPlayerId, currentPlayer]);

  const handleCreateGame = async (playerName: string) => {
    const roomCode = generateRoomCode();
    const tempPlayerId = crypto.randomUUID();

    const { data: room, error: roomError } = await supabase
      .from('game_rooms')
      .insert({
        code: roomCode,
        host_id: tempPlayerId,
        status: 'waiting',
        current_phase: {},
        pot: 0
      })
      .select()
      .single();

    if (roomError || !room) {
      console.error('Error creating room:', roomError);
      return;
    }

    const { data: player, error: playerError } = await supabase
      .from('players')
      .insert({
        id: tempPlayerId,
        game_room_id: room.id,
        player_name: playerName,
        player_index: 0,
        money: 200,
        cards: [],
        is_active: true,
        insurance_amount: 0,
        invested_amount: 0,
        has_one_card_penalty: false
      })
      .select()
      .single();

    if (playerError || !player) {
      console.error('Error creating player:', playerError);
      return;
    }

    setCurrentPlayerId(tempPlayerId);
    setGameRoom(room);
    setPlayers([player]);
    setCurrentPlayer(player);
    setAppState('waiting');
  };

  const handleJoinGame = async (playerName: string, roomCode: string) => {
    const trimmedName = playerName.trim();
    const trimmedCode = roomCode.trim().toUpperCase();

    if (!trimmedName || !trimmedCode) {
      setJoinError('Please enter both name and room code');
      return;
    }

    // Clear any previous errors
    setJoinError('');

    try {
      // Find room by code (allow rejoin even if game started)
      const { data: room, error: roomError } = await supabase
        .from('game_rooms')
        .select('*')
        .eq('code', trimmedCode)
        .single();

      if (roomError || !room) {
        setJoinError('Room not found! Check the room code.');
        return;
      }

      // Load players in room
      const { data: existingPlayers, error: playersError } = await supabase
        .from('players')
        .select('*')
        .eq('game_room_id', room.id)
        .order('player_index', { ascending: true });

      if (playersError) {
        console.error('Error loading players:', playersError);
        setJoinError('Failed to load room data. Please try again.');
        return;
      }

      const existingByName = (existingPlayers || []).find(
        (p) => p.player_name.toLowerCase() === trimmedName.toLowerCase()
      );

      if (existingByName) {
        // Rejoin: mark active and attach to this player record
        const { error: updateError } = await supabase
          .from('players')
          .update({ is_active: true })
          .eq('id', existingByName.id);

        if (updateError) {
          console.error('Error reactivating player:', updateError);
          setJoinError('Failed to rejoin. Please try again.');
          return;
        }

        setGameRoom(room);
        setCurrentPlayerId(existingByName.id);
        
        // Load players and set current player immediately
        const { data: playersData } = await supabase
          .from('players')
          .select('*')
          .eq('game_room_id', room.id)
          .order('player_index', { ascending: true });
        
        if (playersData) {
          setPlayers(playersData);
          setCurrentPlayer(existingByName);
        }
        
        setAppState(room.status === 'waiting' ? 'waiting' : 'playing');
        return;
      }

      // If game already started, block new joins (but allow rejoin)
      if (room.status !== 'waiting') {
        setJoinError('Game has already started. You can only rejoin if you were previously in this room.');
        return;
      }

      // New join allowed in waiting
      if (existingPlayers && existingPlayers.length >= 6) {
        setJoinError('Room is full! Maximum 6 players allowed.');
        return;
      }

      const newPlayerId = crypto.randomUUID();
      const playerIndex = existingPlayers ? existingPlayers.length : 0;

      const { data: player, error: playerError } = await supabase
        .from('players')
        .insert({
          id: newPlayerId,
          game_room_id: room.id,
          player_name: trimmedName,
          player_index: playerIndex,
          money: 200,
          cards: [],
          is_active: true,
          insurance_amount: 0,
          invested_amount: 0,
          has_one_card_penalty: false
        })
        .select()
        .single();

      if (playerError || !player) {
        console.error('Error joining game:', playerError);
        setJoinError('Failed to join game. Please try again.');
        return;
      }

      setCurrentPlayerId(newPlayerId);
      setGameRoom(room);

      // Immediately reflect the join locally to avoid blank screen
      setPlayers([...(existingPlayers || []), player]);
      setCurrentPlayer(player);

      setAppState('waiting');
      await loadPlayers(room.id);
    } catch (error) {
      console.error('Unexpected error joining game:', error);
      setJoinError('An unexpected error occurred. Please try again.');
    }
  };

  const handleStartGame = async () => {
    if (!gameRoom || players.length < 2) return;

    const hands = dealCards(players.length);
    const duelSchedule = generateDuelSchedule(players.map((player) => player.id));
    const playableOpeningPairs = filterPlayableDuelPairs(
      duelSchedule[0] || [],
      players.filter((player) => player.is_active).map((player) => player.id)
    );

    for (let i = 0; i < players.length; i++) {
      await supabase
        .from('players')
        .update({ cards: hands[i] })
        .eq('id', players[i].id);
    }

    await supabase
      .from('game_rooms')
      .update({
        status: 'transaction_1',
        current_phase: {
          round: 1,
          phase: 'transaction',
          currentPlayerIndex: 0,
          duel_schedule: duelSchedule,
          duel_round_index: 0,
          duel_pairs: playableOpeningPairs,
          pairs_resolved: [],
          actions: []
        }
      })
      .eq('id', gameRoom.id);

    setAppState('playing');
  };

  const persistCardsAndActiveState = async (player: Player, cards: CardType[]) => {
    const isStillActive = cards.length > 0;

    await supabase
      .from('players')
      .update({
        cards,
        is_active: isStillActive
      })
      .eq('id', player.id);

    return {
      ...player,
      cards,
      is_active: isStillActive
    };
  };

  const applyBluffPenalty = async (player: Player) => {
    if (canAffordFromTotal(player, 100, { allowInsured: true })) {
      const penaltyState = payBank(player, 100, { allowInsured: true });
      await supabase
        .from('players')
        .update({
          money: penaltyState.money,
          insurance_amount: penaltyState.insurance_amount,
          invested_amount: penaltyState.invested_amount
        })
        .eq('id', player.id);

      return {
        player: {
          ...player,
          ...penaltyState
        },
        lostMoney: true,
        lostCard: false,
        lostCardType: null as CardType | null,
        eliminated: false
      };
    }

    const cardPenalty = removeOneCardForPenalty(player.cards || []);
    const updatedPlayer = await persistCardsAndActiveState(player, cardPenalty.cards);

    return {
      player: updatedPlayer,
      lostMoney: false,
      lostCard: true,
      lostCardType: cardPenalty.removedCard,
      eliminated: updatedPlayer.cards.length === 0
    };
  };

  const replaceRevealedClaimedCard = async (player: Player, claimedCard: CardType, claimCount = 1) => {
    const availableCopies = countMatchingCards(player.cards || [], claimedCard);
    const cardsToReplace = Math.min(Math.max(claimCount, 1), availableCopies);

    if (cardsToReplace === 0) {
      return {
        player,
        replacementCards: [] as CardType[]
      };
    }

    const replacementCards = generateFreshCards(cardsToReplace);
    const nextCards = replaceClaimedCardsInHand(player.cards || [], claimedCard, replacementCards);
    const updatedPlayer = await persistCardsAndActiveState(player, nextCards);

    return {
      player: updatedPlayer,
      replacementCards
    };
  };

  const handleGameAction = async (action: any) => {
    if (!gameRoom || !currentPlayer) return;

    await supabase.from('game_actions').insert({
      game_room_id: gameRoom.id,
      player_id: action.playerId,
      action_type: action.type,
      action_data: action
    });

    const getAvailableMoney = (player: Player) => {
      return getUninsuredMoney(player);
    };

    const persistFinancialState = async (
      playerId: string,
      financialState: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>
    ) => {
      const playerFinancialColumns = {
        money: financialState.money,
        insurance_amount: financialState.insurance_amount,
        invested_amount: financialState.invested_amount
      };

      await supabase
        .from('players')
        .update(playerFinancialColumns)
        .eq('id', playerId);
    };

    const getPlayablePairsForRound = (schedule: string[][][], roundIndex: number, roster: Player[]) =>
      filterPlayableDuelPairs(
        schedule[roundIndex] || [],
        roster.filter((player) => player.is_active).map((player) => player.id)
      );

    const finalizeGameRoom = async (phase: any, actionsForFinish: any[]) => {
      const { data: latestRoomPlayers } = await supabase
        .from('players')
        .select('*')
        .eq('game_room_id', gameRoom.id);

      const rankedPlayers = [...((latestRoomPlayers as Player[] | null) || players)].sort(
        (a, b) => (b.money ?? 0) - (a.money ?? 0) || (a.player_index ?? 0) - (b.player_index ?? 0)
      );
      const finalWinner = rankedPlayers[0] || null;

      const hasGameFinishedAction = actionsForFinish.some((entry: any) => entry.type === 'game_finished');
      const finalActions = hasGameFinishedAction
        ? actionsForFinish
        : [
            ...actionsForFinish,
            {
              type: 'game_finished',
              winnerId: finalWinner?.id ?? null,
              winnerName: finalWinner?.player_name ?? 'No Winner',
              winnerMoney: finalWinner?.money ?? 0
            }
          ];

      await supabase
        .from('game_rooms')
        .update({
          status: 'finished',
          current_phase: {
            ...phase,
            winner: finalWinner?.id ?? null,
            actions: finalActions
          }
        })
        .eq('id', gameRoom.id);
    };

    const advanceAfterDuelRound = async (phase: any, actionsAfterRound: any[], completedRoundIndex: number) => {
      const schedule: string[][][] = phase.duel_schedule || [];
      const nextRoundIndex = completedRoundIndex + 1;

      if (nextRoundIndex >= schedule.length) {
        await finalizeGameRoom(phase, actionsAfterRound);
        return;
      }

      const { data: latestPlayersForRound } = await supabase
        .from('players')
        .select('*')
        .eq('game_room_id', gameRoom.id)
        .order('player_index', { ascending: true });

      const latestRoster = (latestPlayersForRound as Player[] | null) || players;
      const nextPairs = getPlayablePairsForRound(schedule, nextRoundIndex, latestRoster);

      await supabase
        .from('game_rooms')
        .update({
          status: 'transaction_1',
          current_phase: {
            round: nextRoundIndex + 1,
            phase: 'transaction',
            currentPlayerIndex: 0,
            duel_schedule: schedule,
            duel_round_index: nextRoundIndex,
            duel_pairs: nextPairs,
            pairs_resolved: [],
            actions: actionsAfterRound
          }
        })
        .eq('id', gameRoom.id);
    };

    // Track phase actions in room so all clients see prompts
    const existingActions = gameRoom.current_phase.actions || [];
    let newActions = existingActions;

    switch (action.type) {
      case 'tax': {
        const taxPerPlayer = action.claimCount === 2 ? 50 : 25;
        const charges: Record<string, number> = {};

        for (const player of players) {
          if (player.id !== action.playerId && player.is_active) {
            const available = getAvailableMoney(player);
            const taxAmount = Math.min(taxPerPlayer, available);
            charges[player.id] = taxAmount;
            // Don't deduct money yet - wait for player response
          }
        }

        // Show dialog to each player who would be taxed
        for (const playerId in charges) {
          const chargedPlayer = players.find(p => p.id === playerId);
          const chargeAmount = charges[playerId];
          
          if (chargedPlayer && chargeAmount > 0 && chargedPlayer.id === currentPlayerId) {
            showDialog({
              type: 'tax',
              title: 'TAXED BY COUNT TAXULA!',
              message: `${players.find(p => p.id === action.playerId)?.player_name} (${CARD_RULES.K.name}) is taxing you $${chargeAmount}! Choose your response.`,
              targetPlayer: chargedPlayer.player_name,
              amount: chargeAmount
            });
          }
        }

        // Persist tax action with charges map (but don't deduct money yet)
        newActions = [...existingActions, { ...action, amount: taxPerPlayer, charges }];
        break;
      }

      case 'insurance': {
        const insuranceAmount = action.claimCount === 2 ? 200 : 100;
        if (getAvailableMoney(currentPlayer) >= insuranceAmount) {
          const nextFinancialState = moveMoneyToInsurance(currentPlayer, insuranceAmount);
          await persistFinancialState(currentPlayer.id, nextFinancialState);

          // Persist insurance with claimedCard and timestamp for bluff UI/logic
          newActions = [...existingActions, {
            ...action,
            claimedCard: action.claimedCard || '4',
            amount: nextFinancialState.amount,
            ts: Date.now()
          }];

          // Auto-ignore insurance after 5 seconds if no bluff call was made
          const insurerId = currentPlayer.id;
          setTimeout(async () => {
            try {
              const { data: roomLatest } = await supabase
                .from('game_rooms')
                .select('id, current_phase')
                .eq('id', gameRoom.id)
                .single();

              const actions = roomLatest?.current_phase?.actions || [];

               // Find the last insurance by this insurer in the current phase
               const lastInsuranceIdx = [...actions].reduceRight(
                 (pos: number, a: any, idx: number) =>
                   pos !== -1
                     ? pos
                     : (a.type === 'insurance' && a.playerId === insurerId) ? idx : -1,
                 -1
               );

              if (lastInsuranceIdx === -1) return;

              const afterInsurance = actions.slice(lastInsuranceIdx + 1);
              const insuranceResolved = afterInsurance.some(
                (a: any) =>
                  (a.type === 'call_bluff' && a.context === 'insurance' && typeof a.wasCorrect !== 'undefined') ||
                  a.type === 'ignore_insurance'
              );

              if (!insuranceResolved) {
                // Trigger ignore to resolve insurance and advance turn
                await handleGameAction({ type: 'ignore_insurance', playerId: insurerId });
              }
            } catch {
              // Silently ignore timer errors
            }
          }, 5000);
        } else {
          // Persist no-op/invalid attempt for visibility
          newActions = [...existingActions, action];
        }
        break;
      }

      case 'bribe':
        // Q: Break insurance ($25) - unsecure insured funds back to money
        const bribeTargetIds = Array.isArray(action.targetIds) && action.targetIds.length > 0
          ? action.targetIds
          : action.targetId
            ? [action.targetId]
            : [];
        const uniqueBribeTargetIds = [...new Set(bribeTargetIds)];
        const bribeTargets = uniqueBribeTargetIds
          .map((playerId) => players.find((player) => player.id === playerId))
          .filter(Boolean) as Player[];
        const attacker = players.find(p => p.id === action.playerId);
        const bribeCost = action.claimCount === 2 ? 50 : 25;
        const isValidBribeSelection = action.claimCount === 2
          ? (
              (uniqueBribeTargetIds.length === 1 &&
                bribeTargets.length === 1 &&
                bribeTargets[0].id !== attacker?.id &&
                (bribeTargets[0].insurance_amount || 0) >= 200) ||
              (uniqueBribeTargetIds.length === 2 &&
                bribeTargets.length === 2 &&
                bribeTargets.every((target) => target.id !== attacker?.id && (target.insurance_amount || 0) >= 100))
            )
          : (
              uniqueBribeTargetIds.length === 1 &&
              bribeTargets.length === 1 &&
              bribeTargets[0].id !== attacker?.id &&
              (bribeTargets[0].insurance_amount || 0) >= 100
            );
        if (isValidBribeSelection && attacker && canAffordFromTotal(attacker, bribeCost, { allowInsured: false })) {
          const bribeBreakdown: Record<string, number> = {};

          if (action.claimCount === 2) {
            if (uniqueBribeTargetIds.length === 1) {
              const target = bribeTargets[0];
              bribeBreakdown[target.id] = Math.min(target.insurance_amount || 0, 200);
            } else {
              for (const target of bribeTargets.slice(0, 2)) {
                bribeBreakdown[target.id] = Math.min(target.insurance_amount || 0, 100);
              }
            }
          } else {
            const target = bribeTargets[0];
            bribeBreakdown[target.id] = Math.min(target.insurance_amount || 0, 100);
          }

          for (const target of bribeTargets) {
            const removedInsurance = bribeBreakdown[target.id] || 0;
            if (removedInsurance > 0) {
              const targetFinancialState = removeInsurance(target, removedInsurance);
              await persistFinancialState(target.id, targetFinancialState);
            }
          }

          const attackerFinancialState = payBank(attacker, bribeCost, { allowInsured: false });
          await persistFinancialState(attacker.id, attackerFinancialState);

          // Persist bribe for history and bluff
          newActions = [
            ...existingActions,
            {
              ...action,
              // claimedCard is already 'Q' from UI
              fee: bribeCost,
              bribeBreakdown,
              targetIds: uniqueBribeTargetIds,
              targetId: uniqueBribeTargetIds[0],
              targetPlayerName: bribeTargets.map((target) => target.player_name).join(', '),
            },
          ];
        } else {
          // Invalid attempt: record for visibility
          newActions = [...existingActions, action];
        }
        break;

      case 'lawsuit': {
        const lawsuitTargetIds = Array.isArray(action.targetIds) && action.targetIds.length > 0
          ? action.targetIds
          : action.targetId
            ? [action.targetId]
            : [];
        const uniqueLawsuitTargetIds = [...new Set(lawsuitTargetIds)];
        const lawsuitTargets = uniqueLawsuitTargetIds
          .map((playerId) => players.find((player) => player.id === playerId))
          .filter(Boolean) as Player[];
        const lawyer = players.find(p => p.id === action.playerId);
        const filingFee = action.claimCount === 2 ? 50 : 25;
        const isValidLawsuitSelection = action.claimCount === 2
          ? (
              (uniqueLawsuitTargetIds.length === 1 && lawsuitTargets.length === 1) ||
              (uniqueLawsuitTargetIds.length === 2 && lawsuitTargets.length === 2)
            )
          : (uniqueLawsuitTargetIds.length === 1 && lawsuitTargets.length === 1);

        if (
          isValidLawsuitSelection &&
          lawyer &&
          lawsuitTargets.every((target) => target.id !== lawyer.id) &&
          canAffordFromTotal(lawyer, filingFee, { allowInsured: false })
        ) {
          // NEW: Prevent filing if target has no available balance
          const targetsAvailable = lawsuitTargets.map((target) => Math.max(getAvailableMoney(target), 0));
          if (targetsAvailable.some((amount) => amount <= 0)) {
            if (lawyer.id === currentPlayerId) {
              showDialog({
                type: 'lawsuit',
                title: 'LAWSUIT UNAVAILABLE',
                message: "No available balance can't file lawsuit",
                targetPlayer: lawsuitTargets.map((target) => target.player_name).join(', ')
              });
            }
            // Do not charge fee or record lawsuit action
            newActions = [...existingActions];
            break;
          }

          // Charge filing fee to lawyer immediately
          const lawyerFinancialState = payBank(lawyer, filingFee, { allowInsured: false });
          await persistFinancialState(lawyer.id, lawyerFinancialState);

          // Record the lawsuit; do NOT deduct target's funds yet
          newActions = [...existingActions, {
            ...action,
            claimedCard: action.claimedCard || 'A',
            filingFee,
            targetIds: uniqueLawsuitTargetIds,
            targetId: uniqueLawsuitTargetIds[0],
            targetPlayerName: lawsuitTargets.map((target) => target.player_name).join(', '),
            lawyerPlayerName: lawyer.player_name,
            lawsuitPercent: action.claimCount === 2
              ? uniqueLawsuitTargetIds.length === 1
                ? 75
                : 50
              : 50
          }];

          // Prompt target to respond if they're the current player
          if (lawsuitTargetIds.includes(currentPlayerId)) {
            showDialog({
              type: 'lawsuit',
              title: 'LAWSUIT FILED AGAINST YOU!',
              message: `${lawyer.player_name} (${CARD_RULES.A.name}) filed a lawsuit. Call bluff or accept.`,
              targetPlayer: lawsuitTargets.map((target) => target.player_name).join(', ')
            });
          }
        } else {
          // Invalid attempt (insufficient funds or bad target)
          newActions = [...existingActions, action];
        }
        break;
      }

      case 'steal':
        // Initial steal action - just record it for bluff calls
        const stealTargetIds = Array.isArray(action.targetIds) && action.targetIds.length > 0
          ? action.targetIds
          : action.targetId
            ? [action.targetId]
            : [];
        const uniqueStealTargetIds = [...new Set(stealTargetIds)];
        const stealTargets = uniqueStealTargetIds
          .map((playerId) => players.find((player) => player.id === playerId))
          .filter(Boolean) as Player[];
        const isValidStealSelection = action.claimCount === 2
          ? uniqueStealTargetIds.length === 2 && stealTargets.length === 2
          : uniqueStealTargetIds.length === 1 && stealTargets.length === 1;

        if (
          isValidStealSelection &&
          stealTargets.every((target) => target.id !== action.playerId)
        ) {
          newActions = [
            ...existingActions,
            {
              ...action,
              targetIds: uniqueStealTargetIds,
              targetId: uniqueStealTargetIds[0]
            }
          ];
        } else {
          newActions = [...existingActions, action];
        }
        break;

      case 'steal_confirm': {
        // Process the actual card theft with selected cards
        const stealTargetIds = Array.isArray(action.targetIds) && action.targetIds.length > 0
          ? action.targetIds
          : action.targetId
            ? [action.targetId]
            : [];
        const stealTargets = players.filter((player) => stealTargetIds.includes(player.id));
        const thief = players.find(p => p.id === action.playerId);
        if (stealTargets.length > 0 && thief && action.selectedCards && action.selectedCards.length === 2) {
          // Thief keeps the chosen 2 cards from the combined hands
          await supabase
            .from('players')
            .update({ cards: action.selectedCards })
            .eq('id', thief.id);

          for (const stealTarget of stealTargets) {
            // Replacement equals the target's current hand at exchange time (0-2)
            const replacementsCount = Math.min(2, (stealTarget.cards?.length || 0));
            const freshCards = generateFreshCards(replacementsCount);

            // Target gives away their current cards; receives fresh replacements
            await supabase
              .from('players')
              .update({ cards: freshCards, is_active: freshCards.length > 0 })
              .eq('id', stealTarget.id);
          }

          // Notify the target if they're the current player
          if (stealTargetIds.includes(currentPlayerId)) {
            showDialog({
              type: 'steal',
              title: 'THEFT RESOLVED',
              message: `${thief.player_name} (${CARD_RULES['7'].name}) chose 2 cards to keep.`,
              targetPlayer: stealTargets.map((target) => target.player_name).join(', '),
              amount: action.selectedCards.length
            });
          }

          // Record steal confirmation
          newActions = [...existingActions, {
            ...action,
            targetIds: stealTargetIds,
            targetId: stealTargetIds[0],
            targetPlayerName: stealTargets.map((target) => target.player_name).join(', '),
            thiefPlayerName: thief.player_name
          }];
        }
        break;
      }

      case 'invest':
        const investor = players.find(p => p.id === action.playerId);
        const upcomingPairs = getUpcomingDuelPairs(gameRoom);
        const validBetTargets = new Set(upcomingPairs.flat());
        const investments = Array.isArray(action.investments) && action.investments.length > 0
          ? action.investments
          : action.targetId
            ? [{ targetId: action.targetId, amount: Math.max(Math.floor(Number(action.amount) || 0), 0) }]
            : [];
        const normalizedInvestments = investments.map((investment: any) => ({
          targetId: investment.targetId,
          amount: Math.max(Math.floor(Number(investment.amount) || 0), 0)
        }));
        const uniqueInvestmentTargetIds = [...new Set(normalizedInvestments.map((investment: any) => investment.targetId))];
        const requestedBet = investments.reduce((sum: number, investment: any) => sum + Math.max(Math.floor(Number(investment.amount) || 0), 0), 0);
        if (
          investor &&
          requestedBet > 0 &&
          normalizedInvestments.length === (action.claimCount === 2 ? 2 : 1) &&
          uniqueInvestmentTargetIds.length === normalizedInvestments.length &&
          normalizedInvestments.every((investment: any) => validBetTargets.has(investment.targetId) && investment.amount > 0) &&
          canAffordFromTotal(investor, requestedBet, { allowInsured: true })
        ) {
          const investorFinancialState = reserveInvestment(investor, requestedBet, { allowInsured: true });
          await persistFinancialState(investor.id, investorFinancialState);
          // Persist invest with claimedCard so bluff UI/logic can reference it
          newActions = [...existingActions, { 
            type: 'invest', 
            playerId: action.playerId, 
            targetId: normalizedInvestments[0]?.targetId, 
            targetIds: normalizedInvestments.map((investment: any) => investment.targetId),
            investments: normalizedInvestments,
            amount: investorFinancialState.amount,
            claimedCard: action.claimedCard || 'J',
            claimCount: action.claimCount || 1,
            roundIndex: gameRoom.current_phase?.duel_round_index ?? 0
          }];

          // Show target player name and invested amount to the investor
          const targetPlayerName = investments
            .map((investment: any) => `${players.find((player) => player.id === investment.targetId)?.player_name || 'Unknown'} ($${investment.amount})`)
            .join(', ');
          showDialog({
            type: 'invest',
            title: 'PARLAY DUPONT BET',
            message: `You placed $${investorFinancialState.amount} in bets on ${targetPlayerName}.`, 
            targetPlayer: targetPlayerName,
            amount: investorFinancialState.amount
          });  
        } else {
          // Persist invalid attempt
          newActions = [...existingActions, action];
        }
        break;

      case 'block_tax': {
        // Record that this player blocked the tax (taxer may call bluff)
        // Link to the most recent taxer so turn accounting can track responses
        const lastTax = [...existingActions].reverse().find(a => a.type === 'tax');
        if (lastTax) {
          action.taxerId = lastTax.playerId;
        }
        if (action.amountPaid > 0) {
          const blocker = players.find((player) => player.id === action.playerId);
          if (blocker) {
            const blockerPaymentState = payBank(blocker, action.amountPaid, { allowInsured: false });
            await persistFinancialState(blocker.id, blockerPaymentState);

            const taxer = players.find((player) => player.id === action.taxerId);
            if (taxer) {
              const taxerFinancialState = receiveFromBank(taxer, blockerPaymentState.amount);
              await persistFinancialState(taxer.id, taxerFinancialState);
            }
          }
        }
        // No money changes here since tax wasn't deducted upfront
        newActions = [...existingActions, action];
        break;
      }

      case 'pay_tax': {
        const lastTax = [...existingActions].reverse().find(a => a.type === 'tax');
        const taxerId = lastTax?.playerId;
        const charge = lastTax?.charges?.[currentPlayer.id] || 0;

        // If a correct bluff cancelled this tax, skip payment
        const taxCancelled = [...existingActions].reverse().find(
          (a) =>
            a.type === 'call_bluff' &&
            a.context === 'tax' &&
            a.taxerId === taxerId &&
            a.wasCorrect === true
        );
        if (taxCancelled) {
          newActions = [...existingActions, { ...action, taxerId }];
          break;
        }

        // Respect available money only (secured funds excluded)
        const paymentState = payBank(currentPlayer, charge, { allowInsured: false });
        const amountToPay = paymentState.amount;

        if (amountToPay > 0) {
          await persistFinancialState(currentPlayer.id, paymentState);

          const taxer = players.find((p) => p.id === taxerId);
          if (taxer) {
            const taxerFinancialState = receiveFromBank(taxer, amountToPay);
            await persistFinancialState(taxer.id, taxerFinancialState);
          }
        }

        // Tag with taxerId for turn accounting
        newActions = [...existingActions, { ...action, taxerId, amount: amountToPay }];
        break;
      }

      case 'block_steal': {
        // Record that this player blocked the steal (thief may call bluff)
        newActions = [...existingActions, action];
        break;
      }

      case 'accept_steal': {
        // Record that this player accepted the steal (no bluff call)
        newActions = [...existingActions, action];
        break;
      }

      case 'ignore_block': {
        // Player chooses to ignore a specific block
        // This removes that block from pending blocks but doesn't end turn
        newActions = [...existingActions, action];
        break;
      }

      case 'ignore_blocks': {
        // Player chooses to ignore all pending blocks and end their turn
        // This allows the turn to advance normally
        newActions = [...existingActions, action];
        break;
      }

      case 'ignore_invest': {
        // Record the ignore so turn logic can advance investor's turn
        newActions = [...existingActions, action];
        break;
      }

      case 'ignore_insurance': {
        // Record ignore to resolve insurance phase and allow turn to finish
        newActions = [...existingActions, { ...action, context: 'insurance' }];
        break;
      }

      case 'ignore_lawsuit': {
        // Target ignores the lawsuit -> lose 50% of unsecured money (bank)
        const target = players.find(p => p.id === action.playerId);
        // Link to the latest lawsuit in this phase for clarity
        const lastLawsuit = [...existingActions].reverse().find((claim) =>
          claim.type === 'lawsuit' &&
          ((claim.targetId === action.playerId) || (claim.targetIds || []).includes(action.playerId))
        );

        if (target && lastLawsuit) {
          const vulnerable = Math.max(getAvailableMoney(target), 0);
          const lawsuitPercent = lastLawsuit.lawsuitPercent || 50;
          const lawsuitAmount = Math.floor(vulnerable * (lawsuitPercent / 100));

          if (lawsuitAmount > 0) {
            const targetFinancialState = payBank(target, lawsuitAmount, { allowInsured: false });
            await persistFinancialState(target.id, targetFinancialState);
          }

          if (target.id === currentPlayerId) {
            showDialog({
              type: 'lawsuit',
              title: 'LAWSUIT ACCEPTED',
              message: `You accepted the lawsuit and lost $${lawsuitAmount} (50% of unsecured funds).`,
              targetPlayer: target.player_name,
              amount: lawsuitAmount
            });
          }

          newActions = [...existingActions, {
            ...action,
            context: 'lawsuit',
            claimCount: lastLawsuit.claimCount || 1,
            lawsuitAmount
          }];
        } else {
          newActions = [...existingActions, action];
        }
        break;
      }

      case 'call_bluff': {
        // Disallow bluff calls during duel phase
        if (gameRoom.status === 'duel' || gameRoom.current_phase?.phase === 'duel') {
          // Persist a no-op action for UI clarity if needed, or simply ignore
          break;
        }
        // Persist outcome + link it to taxer for turn accounting
        const bluffer = players.find(p => p.id === action.targetPlayerId);
        const caller = players.find(p => p.id === action.playerId);
        const lastTax = [...existingActions].reverse().find(a => a.type === 'tax');
        if (!caller || !bluffer || !bluffer.cards) {
          newActions = [...existingActions, action];
          break;
        }
        if (action.context === 'tax' && lastTax) {
          // Attach taxer for turn-advance accounting
          action.taxerId = lastTax.playerId;
        }

        const claimedCount = action.claimedCount || 1;
        const hasCard = countMatchingCards(bluffer.cards || [], action.claimedCard) >= claimedCount;

        if (hasCard) {
          // WRONG CALL: caller pays $100 or loses a card, and the revealed card is replaced
          let callerState: Player = { ...caller };
          let blufferState: Player = { ...bluffer };

          // If lawsuit context -> apply the active lawsuit loss to the caller (target of lawsuit)
          if (action.context === 'lawsuit') {
            const activeLawsuit = [...existingActions].reverse().find(
              (entry: any) =>
                entry.type === 'lawsuit' &&
                entry.playerId === bluffer.id &&
                ((entry.targetIds || [entry.targetId]).includes(caller.id))
            );
            const vulnerable = Math.max(getAvailableMoney(callerState), 0);
            const lawsuitPercent = activeLawsuit?.lawsuitPercent || 50;
            const lawsuitAmount = Math.floor(vulnerable * (lawsuitPercent / 100));
            if (lawsuitAmount > 0) {
              const callerLawsuitState = payBank(callerState, lawsuitAmount, { allowInsured: false });
              await persistFinancialState(caller.id, callerLawsuitState);
              callerState = { ...callerState, ...callerLawsuitState };

              if (caller.id === currentPlayerId) {
                showDialog({
                  type: 'lawsuit',
                  title: 'BLUFF CALL FAILED',
                  message: `You were wrong. You lost $${lawsuitAmount} (${lawsuitPercent}% of unsecured funds) and face $100 penalty.`,
                  targetPlayer: caller.player_name,
                  amount: lawsuitAmount
                });
              }
            }
            action.lawsuitPercent = lawsuitPercent;
          }

          const callerPenalty = await applyBluffPenalty(callerState);
          callerState = callerPenalty.player;

          setBluffResultDialog({
            blufferName: bluffer.player_name,
            callerName: caller.player_name,
            wasCorrect: false,
            loserName: caller.player_name,
            lostMoney: callerPenalty.lostMoney,
            lostCard: callerPenalty.lostCard
          });

          action.penaltyPlayerId = caller.id;
          action.penaltyLostMoney = callerPenalty.lostMoney;
          action.penaltyLostCard = callerPenalty.lostCard;
          action.penaltyLostCardType = callerPenalty.lostCardType;
          action.eliminatedPlayerId = callerPenalty.eliminated ? caller.id : null;

          const replacementResult = await replaceRevealedClaimedCard(blufferState, action.claimedCard, claimedCount);
          blufferState = replacementResult.player;
          action.replacementCards = replacementResult.replacementCards;
          action.revealedPlayerId = bluffer.id;

          // If the wrong call was against attacker's tax and attacker really has a Shark:
          // attacker (bluffer) collects tax from the caller and their revealed Shark is replaced
          if (action.context === 'tax' && lastTax && action.claimedCard === 'K') {
            const taxAmount = lastTax.charges?.[caller.id] || 0;
            const taxer = blufferState; // bluffer is the attacker (taxer)

            if (taxAmount > 0) {
              const callerTaxState = payBank(callerState, taxAmount, { allowInsured: false });
              await persistFinancialState(caller.id, callerTaxState);
              callerState = { ...callerState, ...callerTaxState };

              const taxerFinancialState = receiveFromBank(taxer, callerTaxState.amount);
              await persistFinancialState(taxer.id, taxerFinancialState);
              blufferState = { ...blufferState, ...taxerFinancialState };
            }

            // Tag for downstream turn logic
            action.taxerId = lastTax.playerId;
          }

          // If the wrong call was attacker calling bluff against a legitimate Block Shark:
          // attacker loses $100 and the legitimate block stands
          if (action.context === 'block_tax' && lastTax && action.claimedCard === 'K') {
            action.taxerId = lastTax.playerId;
            action.blockSucceeded = true;
          }

          // Mark outcome for downstream checks
          action.wasCorrect = false;

        } else {
          // CORRECT CALL: bluffer pays $100 or loses a card; fake claim is canceled
          let blufferState: Player = { ...bluffer };
          const blufferPenalty = await applyBluffPenalty(blufferState);
          blufferState = blufferPenalty.player;

          setBluffResultDialog({
            blufferName: bluffer.player_name,
            callerName: caller.player_name,
            wasCorrect: true,
            loserName: bluffer.player_name,
            lostMoney: blufferPenalty.lostMoney,
            lostCard: blufferPenalty.lostCard
          });

          action.penaltyPlayerId = bluffer.id;
          action.penaltyLostMoney = blufferPenalty.lostMoney;
          action.penaltyLostCard = blufferPenalty.lostCard;
          action.penaltyLostCardType = blufferPenalty.lostCardType;
          action.eliminatedPlayerId = blufferPenalty.eliminated ? bluffer.id : null;

          // Cancel the lawsuit if bluff was correct
          if (action.context === 'lawsuit') {
            action.lawsuitCancelled = true;

            if (caller.id === currentPlayerId) {
              showDialog({
                type: 'lawsuit',
                title: 'LAWSUIT CANCELED',
                message: `You called ${bluffer.player_name}'s bluff. Lawsuit canceled; they pay $100 penalty.`,
                targetPlayer: caller.player_name,
                amount: blufferPenalty.lostMoney ? 100 : 0
              });
            }
            if (bluffer.id === currentPlayerId) {
              showDialog({
                type: 'lawsuit',
                title: 'BLUFF CALLED!',
                message: `${caller.player_name} called your bluff. Lawsuit canceled and penalty applied.`,
                targetPlayer: bluffer.player_name,
                amount: blufferPenalty.lostMoney ? 100 : 0
              });
            }
          }

          // Correct call against a fake Block Shark -> reapply tax + $100 penalty (already in place)
          if (action.context === 'block_tax' && lastTax) {
            const taxAmount = action.blockedAmount || lastTax.charges?.[bluffer.id] || 0;
            const taxer = players.find(p => p.id === lastTax.playerId);
            if (taxer && taxAmount > 0) {
              const blufferTaxState = payBank(blufferState, taxAmount, { allowInsured: false });
              await persistFinancialState(bluffer.id, blufferTaxState);
              blufferState = { ...blufferState, ...blufferTaxState };

              const taxerFinancialState = receiveFromBank(taxer, blufferTaxState.amount);
              await persistFinancialState(taxer.id, taxerFinancialState);

              if (bluffer.id === currentPlayerId) {
                showDialog({
                  type: 'tax',
                  title: 'BLUFF CALLED!',
                  message: `${caller.player_name} called your bluff! You didn't have ${CARD_RULES.K.name} and must pay the tax of $${taxAmount} PLUS the $100 penalty!`,
                  targetPlayer: bluffer.player_name,
                  amount: taxAmount + (blufferPenalty.lostMoney ? 100 : 0)
                });
              }

              action.taxerId = lastTax.playerId;
            }
          }

          // Correct bluff on attacker's tax -> attacker loses $100 and collects no tax
          if (action.context === 'tax' && lastTax) {
            action.taxerId = lastTax.playerId;
            action.taxCancelled = true;
          }

          // Mark outcome for downstream checks
          action.wasCorrect = true;

          // Show steal canceled dialog for correct Rebel bluff
          if (action.context === 'steal' && action.claimedCard === '7') {
            action.stealCancelled = true;

            if (caller.id === currentPlayerId) {
              showDialog({
                type: 'steal',
                title: 'STEAL CANCELED!',
                message: `You called ${bluffer.player_name}'s bluff. The steal is canceled.`,
                targetPlayer: caller.player_name
              });
            }
            if (bluffer.id === currentPlayerId) {
              showDialog({
                type: 'steal',
                title: 'STEAL CANCELED!',
                message: `${caller.player_name} called your bluff. You can't steal their cards.`,
                targetPlayer: bluffer.player_name
              });
            }
          }

          // Correct bluff on Bookie invest: cancel pending stake
          if (action.context === 'invest' && action.claimedCard === 'J') {
            const investAction = [...existingActions].reverse().find(
              (a) => a.type === 'invest' && a.playerId === bluffer.id
            );
            const releasedStake = investAction?.amount || 0;

            if (releasedStake > 0) {
              const { data: latestBlufferInvest } = await supabase
                .from('players')
                .select('money, insurance_amount, invested_amount')
                .eq('id', bluffer.id)
                .single();

              const releasedInvestmentState = latestBlufferInvest
                ? releaseInvestment(latestBlufferInvest as Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>, releasedStake)
                : releaseInvestment(blufferState, releasedStake);
              await persistFinancialState(bluffer.id, releasedInvestmentState);
              blufferState = { ...blufferState, ...releasedInvestmentState };
            }

            action.investCancelled = true;
            action.refundAmount = releasedStake;

            // Show dialogs for both sides if they're the current player
            if (caller.id === currentPlayerId) {
              showDialog({
                type: 'invest',
                title: 'INVESTMENT CANCELED!',
                message: `You called ${bluffer.player_name}'s bluff. Their investment was canceled.`,
                targetPlayer: caller.player_name,
                amount: releasedStake
              });
            }
            if (bluffer.id === currentPlayerId) {
              showDialog({
                type: 'invest',
                title: 'BLUFF CALLED!',
                message: `${caller.player_name} called your bluff! You didn't have ${CARD_RULES.J.name}. Investment canceled and $100 penalty applied.`,
                targetPlayer: bluffer.player_name,
                amount: (blufferPenalty.lostMoney ? 100 : 0)
              });
            }
          }

          // If calling bluff against a block_steal and the block was fake, proceed with steal
          if (action.context === 'block_steal') {
            // Find the original steal action
            const stealAction = [...existingActions].reverse().find(a => 
              a.type === 'steal' && 
              a.playerId === caller.id && 
              a.targetId === bluffer.id &&
              a.claimedCard === '7'
            );

            if (stealAction) {
              // Trigger card selection for the thief instead of auto-processing
              if (caller.id === currentPlayerId) {
                // Show card selection modal for the thief
                setCardSelection({
                  action: 'steal_after_bluff',
                  targetPlayer: bluffer.player_name,
                  amount: 2
                });
              }
            }
          }

          // If calling bluff against an insurance claim and the claim was fake
          if (action.context === 'insurance') {
            const insuranceAction = [...existingActions].reverse().find(a =>
              a.type === 'insurance' &&
              a.playerId === bluffer.id &&
              a.claimedCard === '4'
            );

            if (insuranceAction) {
              const insuranceAmount = insuranceAction.amount || 0;
              const removedInsuranceState = removeInsurance(blufferState, insuranceAmount);
              await persistFinancialState(bluffer.id, removedInsuranceState);
              blufferState = { ...blufferState, ...removedInsuranceState };

              action.wasCorrect = true;
              action.insuranceCancelled = true;
              action.refundAmount = removedInsuranceState.amount;

              if (caller.id === currentPlayerId) {
                showDialog({
                  type: 'insurance',
                  title: 'BLUFF CALLED!',
                  message: `You called ${bluffer.player_name}'s bluff. They can't secure the money and lose $100.`,
                  targetPlayer: caller.player_name,
                  amount: 100
                });
              }
              if (bluffer.id === currentPlayerId) {
                showDialog({
                  type: 'insurance',
                  title: 'BLUFF CALLED!',
                  message: `${caller.player_name} called your bluff! You can't secure the money and lose $100 penalty.`,
                  targetPlayer: bluffer.player_name,
                  amount: blufferPenalty.lostMoney ? 100 : 0
                });
              }
            }
          }
        }

        // NEW: Persist bluff call into phase actions so UI/turn logic sees it
        newActions = [...existingActions, action];
        break;
      }

      case 'chicken_out':
        // Player chickens out and gains $25, then end turn
        const chickenPlayer = players.find(p => p.id === action.playerId);
        if (chickenPlayer) {
          const chickenFinancialState = receiveFromBank(chickenPlayer, 25);
          await persistFinancialState(chickenPlayer.id, chickenFinancialState);

          // Persist action for visibility in phase history
          newActions = [...existingActions, { ...action, amount: 25 }];
        }
        break;

      case 'duel_card': {
        // Pair-based duel resolution
        const phase = gameRoom.current_phase || {};
        const duelPairs: string[][] =
          phase.duel_pairs || phase.duel_schedule?.[phase.duel_round_index || 0] || [];
        const myPair = duelPairs.find(pair => pair.includes(action.playerId));
        if (!myPair) {
          // Not scheduled to duel right now
          newActions = [...existingActions, action];
          break;
        }

        // Collect actions for just this pair
        const pairActions = [...existingActions, action].filter(
          a => a.type === 'duel_card' && (a.playerId === myPair[0] || a.playerId === myPair[1])
        );
        const a1 = pairActions.find(a => a.playerId === myPair[0]);
        const a2 = pairActions.find(a => a.playerId === myPair[1]);

        // Record current action
        newActions = [...existingActions, action];

        if (a1 && a2) {
          // Determine winner using gameLogic on the pair
          const { determineDuelWinner } = await import('./lib/gameLogic');
          const result = determineDuelWinner([a1, a2]);
          
          const p1 = players.find(p => p.id === myPair[0])!;
          const p2 = players.find(p => p.id === myPair[1])!;

          const replaceRevealedCard = async (player: Player, revealedCard: string) => {
            if (!player.cards?.length) return;
            const replacement = generateFreshCards(1)[0];
            const idx = player.cards.indexOf(revealedCard as CardType);
            if (idx >= 0) {
              const newHand = [...player.cards];
              newHand[idx] = replacement;
              await supabase.from('players').update({ cards: newHand }).eq('id', player.id);
            }
          };

          const settleInvestments = async (winnerId: string | null, loserId: string | null, isDraw: boolean) => {
            // Aggregate invest amounts per investor on this pair
            const investActions = newActions.flatMap((entry) => {
              if (entry.type !== 'invest') {
                return [];
              }

              if (Array.isArray(entry.investments) && entry.investments.length > 0) {
                return entry.investments.map((investment: any) => ({
                  playerId: entry.playerId,
                  targetId: investment.targetId,
                  amount: investment.amount
                }));
              }

              return [{
                playerId: entry.playerId,
                targetId: entry.targetId,
                amount: entry.amount
              }];
            }) as Array<{ playerId: string; targetId: string; amount: number }>;
            const pairTargets = myPair;
            const pairInvestActions = investActions.filter(a => pairTargets.includes(a.targetId));

            const byInvestor: Record<string, { onWinner: number; onLoser: number; totalOnPair: number }> = {};
            for (const ia of pairInvestActions) {
              const inv = byInvestor[ia.playerId] || { onWinner: 0, onLoser: 0, totalOnPair: 0 };
              inv.totalOnPair += ia.amount;
              if (!isDraw) {
                if (winnerId && ia.targetId === winnerId) inv.onWinner += ia.amount;
                if (loserId && ia.targetId === loserId) inv.onLoser += ia.amount;
              }
              byInvestor[ia.playerId] = inv;
            }

            let investmentBonus = 0;
            let loserLostInvestment = 0;

            // Apply payouts/losses per investor from latest balances
            const investorIds = Object.keys(byInvestor);
            if (investorIds.length > 0) {
              const { data: latestInvestors } = await supabase
                .from('players')
                .select('*')
                .in('id', investorIds);

              const latestById: Record<string, Player> = {};
              (latestInvestors || []).forEach((row: any) => {
                latestById[row.id] = row as Player;
              });

              for (const [investorId, agg] of Object.entries(byInvestor)) {
                const investor = latestById[investorId] || players.find(p => p.id === investorId);
                if (!investor) continue;

                const releasedInvestmentState = releaseInvestment(investor, agg.totalOnPair);
                let settledInvestorState: Player = { ...investor, ...releasedInvestmentState };

                if (isDraw) {
                  const drawLossState = payBank(settledInvestorState, agg.totalOnPair, { allowInsured: false });
                  settledInvestorState = { ...settledInvestorState, ...drawLossState };
                } else {
                  if (agg.onLoser > 0) {
                    const losingStakeState = payBank(settledInvestorState, agg.onLoser, { allowInsured: false });
                    settledInvestorState = { ...settledInvestorState, ...losingStakeState };
                  }

                  if (agg.onWinner > 0) {
                    const winningBonusState = receiveFromBank(settledInvestorState, agg.onWinner);
                    settledInvestorState = { ...settledInvestorState, ...winningBonusState };
                  }
                }

                investmentBonus += !isDraw ? agg.onWinner * 2 : 0;
                loserLostInvestment += isDraw ? agg.totalOnPair : agg.onLoser;

                await persistFinancialState(investor.id, settledInvestorState);
              }
            }

            // Remove only the pair-specific investments so bets on later duels survive.
            newActions = newActions.flatMap((phaseAction) => {
              if (phaseAction.type !== 'invest') {
                return [phaseAction];
              }

              const phaseInvestments = Array.isArray(phaseAction.investments) && phaseAction.investments.length > 0
                ? phaseAction.investments
                : phaseAction.targetId
                  ? [{ targetId: phaseAction.targetId, amount: phaseAction.amount }]
                  : [];

              const remainingInvestments = phaseInvestments.filter(
                (investment: any) => !pairTargets.includes(investment.targetId)
              );

              if (remainingInvestments.length === 0) {
                return [];
              }

              return [{
                ...phaseAction,
                targetId: remainingInvestments[0].targetId,
                targetIds: remainingInvestments.map((investment: any) => investment.targetId),
                investments: remainingInvestments,
                amount: remainingInvestments.reduce(
                  (sum: number, investment: any) => sum + Math.max(Number(investment.amount) || 0, 0),
                  0
                )
              }];
            });

            if (winnerId && !isDraw) {
              // Winner gets base duel payout
              const { data: latestWinner } = await supabase
                .from('players')
                .select('money, insurance_amount, invested_amount')
                .eq('id', winnerId)
                .single();

              if (latestWinner) {
                const winnerFinancialState = receiveFromBank(
                  latestWinner as Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
                  100
                );
                await persistFinancialState(winnerId, winnerFinancialState);
              }
            }

            return {
              winnerGained: winnerId && !isDraw ? 100 : 0,
              investmentBonus,
              loserLostInvestment
            };
          };

          if (result && result.playerId && result.loserId) {
            const winnerPlayer = players.find(p => p.id === result.playerId)!;
            const loserPlayer = players.find(p => p.id === result.loserId)!;
            const winnerAction = a1.playerId === result.playerId ? a1 : a2;
            const loserAction = a1.playerId === result.loserId ? a1 : a2;

            const settlementSummary = await settleInvestments(winnerPlayer.id, loserPlayer.id, false);
            await replaceRevealedCard(p1, a1.card);
            await replaceRevealedCard(p2, a2.card);

            setDuelResultDialog({
              winnerName: winnerPlayer.player_name,
              loserName: loserPlayer.player_name,
              winnerCard: winnerAction.card,
              loserCard: loserAction.card,
              winnerGained: settlementSummary.winnerGained,
              investmentBonus: settlementSummary.investmentBonus,
              loserLostInvestment: settlementSummary.loserLostInvestment
            });

            // Persist duel result so all clients can show the winner dialog
            newActions = [
              ...newActions,
              {
                type: 'duel_result',
                pair: myPair,
                roundIndex: phase.duel_round_index ?? 0,
                winnerId: winnerPlayer.id,
                loserId: loserPlayer.id,
                winnerName: winnerPlayer.player_name,
                loserName: loserPlayer.player_name,
                winnerCard: winnerAction.card,
                loserCard: loserAction.card,
                winnerGained: settlementSummary.winnerGained,
                investmentBonus: settlementSummary.investmentBonus,
                loserLostInvestment: settlementSummary.loserLostInvestment
              }
            ];
          } else {
            // Draw: no $100 payout, lose all pair-related investments
            const settlementSummary = await settleInvestments(null, null, true);
            await replaceRevealedCard(p1, a1.card);
            await replaceRevealedCard(p2, a2.card);

            setDuelResultDialog({
              winnerName: 'DRAW',
              loserName: 'DRAW',
              winnerCard: a1.card,
              loserCard: a2.card,
              winnerGained: settlementSummary.winnerGained,
              investmentBonus: settlementSummary.investmentBonus,
              loserLostInvestment: settlementSummary.loserLostInvestment
            });

            // Persist draw result for all clients
            newActions = [
              ...newActions,
              {
                type: 'duel_result',
                pair: myPair,
                roundIndex: phase.duel_round_index ?? 0,
                winnerId: null,
                loserId: null,
                winnerName: 'DRAW',
                loserName: 'DRAW',
                winnerCard: a1.card,
                loserCard: a2.card,
                winnerGained: settlementSummary.winnerGained,
                investmentBonus: settlementSummary.investmentBonus,
                loserLostInvestment: settlementSummary.loserLostInvestment
              }
            ];
          }

          // Mark pair as resolved
          const resolved = [...(phase.pairs_resolved || [])];
          const currentPairKey = getPairKey(myPair);
          const already = resolved.find((pair: string[]) => getPairKey(pair) === currentPairKey);
          if (!already) resolved.push(myPair);

          await supabase
            .from('game_rooms')
            .update({
              current_phase: { 
                ...phase, 
                actions: newActions, 
                pairs_resolved: resolved 
              }
            })
            .eq('id', gameRoom.id);

          // One duel round is followed by the next transaction cycle, not another duel round.
          const resolvedPairKeys = new Set(resolved.map((pair: string[]) => getPairKey(pair)));
          const allResolved = duelPairs.every((pair: string[]) => resolvedPairKeys.has(getPairKey(pair)));
          if (allResolved) {
            const roundIndex = phase.duel_round_index || 0;
            await advanceAfterDuelRound(phase, newActions, roundIndex);
          }
        }

        break;
      }
    }

    if (action.type === 'duel_card') {
      return;
    }

    const shouldAdvanceTurn = () => {
      // Explicitly end turn on chicken_out
      if (action.type === 'chicken_out') {
        return true;
      }

      // Attacker can end turn by ignoring all blocks
      if (action.type === 'ignore_blocks') {
        return true;
      }

      const activePlayers = players.filter(p => p.is_active);
      const currentTurnPlayer = activePlayers[gameRoom.current_phase.currentPlayerIndex || 0];
      const currentTurnPlayerId = currentTurnPlayer?.id;

      // Hold attacker's turn inside Shark tax collection until resolved or canceled
      const lastTaxIdx = [...newActions].reduceRight(
        (pos, a, idx) =>
          pos !== -1
            ? pos
            : (a.type === 'tax' && a.playerId === currentTurnPlayerId) ? idx : -1,
        -1
      );

      if (lastTaxIdx !== -1) {
        const lastTax = newActions[lastTaxIdx];
        const afterTax = newActions.slice(lastTaxIdx + 1);

        // End turn immediately on correct bluff that cancels the tax
        const taxCancelled = afterTax.some(
          (a) =>
            a.type === 'call_bluff' &&
            a.context === 'tax' &&
            a.taxerId === lastTax.playerId &&
            a.wasCorrect === true &&
            a.taxCancelled === true
        );
        if (taxCancelled) {
          return true;
        }

        // Require each charged player with positive available tax to respond
        const taxedPlayers = Object.entries(lastTax.charges || {})
          .filter(([, amount]) => (amount as number) > 0)
          .map(([playerId]) => playerId);

        // Count only responses after this tax
        const taxResponses = afterTax.filter(
          (a) =>
            a.type === 'pay_tax' ||
            a.type === 'block_tax' ||
            (a.type === 'call_bluff' && (a.context === 'tax' || a.context === 'block_tax'))
        );
        const respondedPlayers = taxResponses.map((r) => r.playerId);

        // NEW: Hold the turn until attacker resolves each block (CALL BLUFF or IGNORE)
        const pendingTaxBlocks = afterTax.filter(
          (a: any) => a.type === 'block_tax' && (a.taxerId ?? lastTax.playerId) === lastTax.playerId
        );

        const unresolvedBlocks = pendingTaxBlocks.filter((block: any) =>
          !afterTax.some((r: any) =>
            (r.type === 'call_bluff' &&
             r.context === 'block_tax' &&
             r.targetPlayerId === block.playerId &&
             (r.taxerId ?? lastTax.playerId) === lastTax.playerId) ||
            (r.type === 'ignore_block' &&
             r.context === 'block_tax' &&
             r.targetPlayerId === block.playerId &&
             (r.taxerId ?? lastTax.playerId) === lastTax.playerId)
          )
        );

        if (unresolvedBlocks.length > 0) {
          return false; // Stay in Shark tax collection phase until block is called or ignored
        }

        const allResponded = taxedPlayers.every((id) => respondedPlayers.includes(id));
        if (!allResponded) {
          return false; // Stay in Shark tax collection phase
        }
      }

      // 2) Lawsuit resolution gating
      const lastLawsuitIdx = [...newActions].reduceRight(
        (pos: number, a: any, idx: number) =>
          pos !== -1
            ? pos
            : (a.type === 'lawsuit' && a.playerId === currentTurnPlayerId) ? idx : -1,
        -1
      );

      if (lastLawsuitIdx !== -1) {
        const lastLawsuit = newActions[lastLawsuitIdx];
        const lawsuitTargetIds: string[] = lastLawsuit.targetIds || (lastLawsuit.targetId ? [lastLawsuit.targetId] : []);
        const afterLawsuit = newActions.slice(lastLawsuitIdx + 1);
        const lawsuitCancelledByBluff = afterLawsuit.some(
          (entry: any) =>
            entry.type === 'call_bluff' &&
            entry.context === 'lawsuit' &&
            typeof entry.wasCorrect !== 'undefined'
        );
        const ignoredTargetIds = new Set(
          afterLawsuit
            .filter((entry: any) => entry.type === 'ignore_lawsuit')
            .map((entry: any) => entry.playerId)
        );
        const wrongBluffResolvedTargetIds = new Set(
          afterLawsuit
            .filter(
              (entry: any) =>
                entry.type === 'call_bluff' &&
                entry.context === 'lawsuit' &&
                entry.targetPlayerId === lastLawsuit.playerId &&
                entry.wasCorrect === false
            )
            .map((entry: any) => entry.playerId)
        );
        const lawsuitResolved =
          lawsuitCancelledByBluff ||
          lawsuitTargetIds.every(
            (targetId) => ignoredTargetIds.has(targetId) || wrongBluffResolvedTargetIds.has(targetId)
          );

        if (!lawsuitResolved) {
          return false; // Don't advance turn until lawsuit is resolved
        }

        // End the filer's turn once lawsuit is resolved
        if (
          (action.type === 'call_bluff' && action.context === 'lawsuit') ||
          action.type === 'ignore_lawsuit'
        ) {
          return true;
        }
      }

      // 3) Steal resolution gating (scope to the current turn player's latest steal)
      const lastStealIdx = [...newActions].reduceRight(
        (pos: number, a: any, idx: number) =>
          pos !== -1
            ? pos
            : (a.type === 'steal' && a.playerId === currentTurnPlayerId) ? idx : -1,
        -1
      );

      if (lastStealIdx !== -1) {
        const lastSteal = newActions[lastStealIdx];
        const stealTargetIds: string[] = lastSteal.targetIds || (lastSteal.targetId ? [lastSteal.targetId] : []);
        const afterSteal = newActions.slice(lastStealIdx + 1);

        const wasCorrectStealBluffCalled = afterSteal.some(
          (a: any) =>
            a.type === 'call_bluff' &&
            a.context === 'steal' &&
            stealTargetIds.includes(a.playerId) &&
            a.targetPlayerId === lastSteal.playerId &&
            a.wasCorrect === true
        );

        const acceptedTargets = new Set(
          afterSteal
            .filter((entry: any) => entry.type === 'accept_steal' && (entry.thiefId === lastSteal.playerId || !entry.thiefId))
            .map((entry: any) => entry.playerId)
        );

        const wasStealConfirmed = afterSteal.some(
          (a: any) =>
            a.type === 'steal_confirm' &&
            a.playerId === lastSteal.playerId &&
            (a.targetIds || [a.targetId]).every((targetId: string) => stealTargetIds.includes(targetId))
        );

        // Accept alone is not final; thief must still confirm selected cards.
        const stealResolved =
          wasCorrectStealBluffCalled ||
          wasStealConfirmed ||
          (stealTargetIds.length > 1 && acceptedTargets.size >= stealTargetIds.length && wasStealConfirmed);

        if (!stealResolved) {
          return false; // Hold turn until this specific steal is fully resolved
        }
      }

      // 4) Investment resolution gating (only for current turn's player)
      const lastInvestIdx = [...newActions].reduceRight(
        (pos: number, a: any, idx: number) =>
          pos !== -1
            ? pos
            : (a.type === 'invest' && a.playerId === currentTurnPlayerId) ? idx : -1,
        -1
      );

      if (lastInvestIdx !== -1) {
        const afterInvest = newActions.slice(lastInvestIdx + 1);
        const investResolved =
          afterInvest.some(
            (a: any) =>
              (a.type === 'call_bluff' &&
                a.context === 'invest' &&
                typeof a.wasCorrect !== 'undefined') ||
              a.type === 'ignore_invest'
          );

        if (!investResolved) {
          return false; // Hold investor's turn until resolved
        }

        if (
          (action.type === 'call_bluff' && action.context === 'invest') ||
          action.type === 'ignore_invest'
        ) {
          return true; // End investor's turn when investment resolves
        }
      }

      // 5) Insurance resolution gating (only for the current turn's player)
      const lastInsuranceIdx = [...newActions].reduceRight(
        (pos: number, a: any, idx: number) =>
          pos !== -1
            ? pos
            : (a.type === 'insurance' && a.playerId === currentTurnPlayerId) ? idx : -1,
        -1
      );

      if (lastInsuranceIdx !== -1) {
        const afterInsurance = newActions.slice(lastInsuranceIdx + 1);
        const insuranceResolved =
          afterInsurance.some(
            (a: any) =>
              (a.type === 'call_bluff' &&
                a.context === 'insurance' &&
                typeof a.wasCorrect !== 'undefined') ||
              a.type === 'ignore_insurance'
          );

        if (!insuranceResolved) {
          return false; // Don't advance turn until insurance is resolved or ignored
        }

        if (
          (action.type === 'call_bluff' && action.context === 'insurance') ||
          action.type === 'ignore_insurance'
        ) {
          return true; // End the insurer's turn when insurance resolves
        }
      }

      return true; // Default: advance turn
    };

    // Update phase actions in database
    if (newActions !== existingActions) {
      await supabase
        .from('game_rooms')
        .update({
          current_phase: {
            ...gameRoom.current_phase,
            actions: newActions
          }
        })
        .eq('id', gameRoom.id);
    }

    // Advance turn if conditions are met
    if (shouldAdvanceTurn()) {
      const currentActivePlayers = players.filter(p => p.is_active);
      const currentIndex = gameRoom.current_phase.currentPlayerIndex || 0;
      const currentTurnPlayerId = currentActivePlayers[currentIndex]?.id ?? currentPlayer.id;

      const { data: latestPlayersForTurn } = await supabase
        .from('players')
        .select('*')
        .eq('game_room_id', gameRoom.id)
        .order('player_index', { ascending: true });

      const latestPlayersSnapshot = (latestPlayersForTurn as Player[] | null) || players;
      const latestActivePlayers = latestPlayersSnapshot.filter((player) => player.is_active);

      if (latestActivePlayers.length === 0) {
        return;
      }

      const currentTurnIndexInLatest = latestActivePlayers.findIndex((player) => player.id === currentTurnPlayerId);
      const nextIndex =
        currentTurnIndexInLatest === -1
          ? currentIndex % latestActivePlayers.length
          : (currentTurnIndexInLatest + 1) % latestActivePlayers.length;

      await supabase
        .from('game_rooms')
        .update({
          current_phase: {
            ...gameRoom.current_phase,
            currentPlayerIndex: nextIndex,
            actions: newActions
          }
        })
        .eq('id', gameRoom.id);

      // NEW: Progress transaction rounds and start duel after round 2
      if (nextIndex === 0) {
        if (gameRoom.status === 'transaction_1') {
          // Move to transaction round 2
          await supabase
            .from('game_rooms')
            .update({
              status: 'transaction_2',
              current_phase: {
                ...gameRoom.current_phase,
                round: gameRoom.current_phase.round ?? ((gameRoom.current_phase.duel_round_index ?? 0) + 1),
                phase: 'transaction',
                currentPlayerIndex: 0,
                actions: [] // reset prompts for the new round
              }
            })
            .eq('id', gameRoom.id);
        } else if (gameRoom.status === 'transaction_2') {
          const schedule =
            gameRoom.current_phase.duel_schedule && gameRoom.current_phase.duel_schedule.length > 0
              ? gameRoom.current_phase.duel_schedule
              : generateDuelSchedule(players.map((player) => player.id));

          const roundIndex = gameRoom.current_phase.duel_round_index ?? 0;
          const pairs = getPlayablePairsForRound(schedule, roundIndex, latestPlayersSnapshot);

          if (pairs.length === 0) {
            await advanceAfterDuelRound(
              {
                ...gameRoom.current_phase,
                duel_schedule: schedule,
                duel_round_index: roundIndex,
                duel_pairs: pairs,
                pairs_resolved: []
              },
              [],
              roundIndex
            );
          } else {
            await supabase
              .from('game_rooms')
              .update({
                status: 'duel',
                current_phase: {
                  phase: 'duel',
                  round: gameRoom.current_phase.round ?? (roundIndex + 1),
                  duel_schedule: schedule,
                  duel_round_index: roundIndex,
                  duel_pairs: pairs,
                  pairs_resolved: [],
                  actions: [
                    {
                      type: 'duel_start',
                      pair: pairs,
                      roundIndex
                    }
                  ]
                }
              })
              .eq('id', gameRoom.id);
          }
        }
      }
    }
  };

  const closeDialog = () => {
    setActiveDialog(null);
  };

  const closeBluffResultDialog = () => {
    setBluffResultDialog(null);
  };

  const closeDuelResultDialog = () => {
    setDuelResultDialog(null);
  };

  if (appState === 'lobby') {
    return (
      <GameLobby
        onCreateGame={handleCreateGame}
        onJoinGame={handleJoinGame}
        joinError={joinError}
        onClearJoinError={handleClearJoinError}
      />
    );
  }

  if (appState === 'waiting') {
    if (!gameRoom || !currentPlayer) {
      return <div className="p-6 text-white">Loading room...</div>;
    }
    return (
      <WaitingRoom
        roomCode={gameRoom.code}
        players={players}
        isHost={currentPlayer.id === gameRoom.host_id}
        onStartGame={handleStartGame}
        currentPlayerId={currentPlayer.id}
      />
    );
  }

  return (
    <div className="h-[100dvh] m-0 p-0 bg-gray-900 text-white">
      {(!gameRoom || !currentPlayer) ? (
        <div className="p-6">Loading game...</div>
      ) : (
        <GameBoard
          room={gameRoom}
          players={players}
          currentPlayer={currentPlayer}
          onAction={handleGameAction}
          cardLossSelection={cardLossSelection}
          onCardLossSelectionChange={setCardLossSelection}
          cardSelection={cardSelection}
          onCardSelectionChange={setCardSelection}
        />
      )}

      {activeDialog && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-cyan-300/35 bg-gradient-to-br from-slate-900/95 to-slate-950 shadow-[0_20px_60px_rgba(0,0,0,0.6)] overflow-hidden">
            <div className="px-5 py-4 border-b border-cyan-300/20 bg-gradient-to-r from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10">
              <h2 className="text-lg font-black tracking-[0.08em] uppercase text-cyan-100">{activeDialog.title}</h2>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-200 leading-relaxed">{activeDialog.message}</p>
              {(activeDialog.targetPlayer || typeof activeDialog.amount === 'number') && (
                <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 space-y-1">
                  {activeDialog.targetPlayer && (
                    <p className="text-xs uppercase tracking-[0.12em] text-slate-400">Target: <span className="text-cyan-100 font-bold normal-case tracking-normal">{activeDialog.targetPlayer}</span></p>
                  )}
                  {typeof activeDialog.amount === 'number' && (
                    <p className="text-sm font-black text-emerald-300">Amount: ${activeDialog.amount}</p>
                  )}
                </div>
              )}
              <div className="flex justify-end">
                <button
                  onClick={closeDialog}
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black border border-cyan-200/40 shadow-[0_8px_24px_rgba(59,130,246,0.35)] transition-all"
                >
                  Continue
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {bluffResultDialog && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-rose-300/35 bg-gradient-to-br from-slate-900/95 to-slate-950 shadow-[0_20px_60px_rgba(0,0,0,0.6)] overflow-hidden">
            <div className="px-5 py-4 border-b border-rose-300/20 bg-gradient-to-r from-rose-500/10 via-red-500/10 to-fuchsia-500/10">
              <h2 className="text-lg font-black tracking-[0.08em] uppercase text-rose-100">Bluff Result</h2>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-200 leading-relaxed">
                {bluffResultDialog.wasCorrect
                  ? `${bluffResultDialog.callerName} correctly called ${bluffResultDialog.blufferName}'s bluff.`
                  : `${bluffResultDialog.callerName} was wrong to call ${bluffResultDialog.blufferName}'s bluff.`}
              </p>
              <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 space-y-1">
                <p className="text-xs uppercase tracking-[0.12em] text-slate-400">Penalty on</p>
                <p className="text-sm font-black text-white">{bluffResultDialog.loserName}</p>
                <p className="text-xs text-slate-300">
                  {bluffResultDialog.lostMoney
                    ? 'Lost $100 to the bank.'
                    : bluffResultDialog.lostCard
                      ? 'Lost a card instead of paying.'
                      : 'No penalty applied.'}
                </p>
              </div>
              <div className="flex justify-end">
                <button
                  onClick={closeBluffResultDialog}
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 text-white font-black border border-rose-200/40 shadow-[0_8px_24px_rgba(239,68,68,0.35)] transition-all"
                >
                  Continue
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

            {/* NEW: Duel Result Dialog */}
      {duelResultDialog && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-cyan-300/35 bg-gradient-to-br from-slate-900/95 to-slate-950 shadow-[0_20px_60px_rgba(0,0,0,0.6)] overflow-hidden">
            <div className="px-5 py-4 border-b border-cyan-300/20 bg-gradient-to-r from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10">
              <h2 className="text-xl font-black tracking-[0.08em] uppercase text-cyan-100">Duel Result</h2>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-emerald-300/30 bg-emerald-500/10 p-3">
                  <p className="text-[10px] uppercase tracking-[0.12em] text-emerald-200 font-black">Winner</p>
                  <p className="text-sm font-bold text-white mt-1">{duelResultDialog.winnerName}</p>
                  <p className="text-xs text-emerald-200/90 mt-1">Card: {duelResultDialog.winnerCard}</p>
                </div>
                <div className="rounded-xl border border-red-300/30 bg-red-500/10 p-3">
                  <p className="text-[10px] uppercase tracking-[0.12em] text-red-200 font-black">Loser</p>
                  <p className="text-sm font-bold text-white mt-1">{duelResultDialog.loserName}</p>
                  <p className="text-xs text-red-200/90 mt-1">Card: {duelResultDialog.loserCard}</p>
                </div>
              </div>

              <div className="rounded-xl border border-cyan-300/25 bg-slate-900/60 p-3 space-y-1">
                <p className="text-sm font-black text-emerald-300">+${duelResultDialog.winnerGained} to winner</p>
                {duelResultDialog.investmentBonus > 0 && (
                  <p className="text-xs text-emerald-200">Investors gained ${duelResultDialog.investmentBonus}</p>
                )}
                {duelResultDialog.loserLostInvestment > 0 && (
                  <p className="text-xs text-red-200">Loser lost ${duelResultDialog.loserLostInvestment} investments</p>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  onClick={closeDuelResultDialog}
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black border border-cyan-200/40 shadow-[0_8px_24px_rgba(59,130,246,0.35)] transition-all"
                >
                  Continue
                </button>
              </div>
            </div>
          </div>
        </div>
      )}


    </div>
  );
}

export default App;
