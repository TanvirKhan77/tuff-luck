import { useState, useEffect } from 'react';
import { supabase, GameRoom, Player, CardType } from './lib/supabase';
import { generateRoomCode, dealCards, generateFreshCards, generateDuelSchedule } from './lib/gameLogic';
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

  // Auth session state
  const [authUser, setAuthUser] = useState<any>(null);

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

  useEffect(() => {
    // Initialize auth session
    supabase.auth.getUser().then(({ data }) => {
      setAuthUser(data.user ?? null);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setAuthUser(session?.user ?? null);
    });
    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const handleClearJoinError = () => {
    setJoinError('');
  };

  const handleEmailSignUp = async (email: string, password: string) => {
    const { error } = await supabase.auth.signUp({
      email,
      password,
    });
    if (error) {
      console.error('Sign up error:', error);
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) {
      console.error('Sign in error:', error);
      throw error;
    }
  };

  const handleSignOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error('Sign out error:', error);
    }
  };

  const handleResendConfirmation = async (email: string) => {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
    });
    if (error) {
      console.error('Resend confirmation error:', error);
    }
  };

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
  }, [gameRoom?.id, appState]);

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
  }, [gameRoom?.current_phase?.actions, gameRoom?.status, currentPlayer?.id, players, lastShownDuelStartIndex, lastShownDuelResultCount]);

  const loadPlayers = async (roomId?: string) => {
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
  };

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
          currentPlayerIndex: 0
        }
      })
      .eq('id', gameRoom.id);

    setAppState('playing');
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
      return player.money - player.insurance_amount - player.invested_amount;
    };

    // Track phase actions in room so all clients see prompts
    const existingActions = gameRoom.current_phase.actions || [];
    let newActions = existingActions;

    switch (action.type) {
      case 'tax': {
        const charges: Record<string, number> = {};

        for (const player of players) {
          if (player.id !== action.playerId && player.is_active) {
            const available = getAvailableMoney(player);
            const taxAmount = Math.min(25, available);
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
              title: 'TAXED BY SHARK!',
              message: `${players.find(p => p.id === action.playerId)?.player_name} (Shark) is taxing you $${chargeAmount}! Choose your response.`,
              targetPlayer: chargedPlayer.player_name,
              amount: chargeAmount
            });
          }
        }

        // Persist tax action with charges map (but don't deduct money yet)
        newActions = [...existingActions, { ...action, charges }];
        break;
      }

      case 'insurance': {
        const insuranceAmount = action.amount || 0;
        const available = getAvailableMoney(currentPlayer);
        if (insuranceAmount > 0 && insuranceAmount <= available) {
          await supabase
            .from('players')
            .update({
              money: currentPlayer.money - insuranceAmount,
              insurance_amount: currentPlayer.insurance_amount + insuranceAmount
            })
            .eq('id', currentPlayer.id);

          // Persist insurance with claimedCard and timestamp for bluff UI/logic
          newActions = [...existingActions, {
            ...action,
            claimedCard: action.claimedCard || '4',
            amount: insuranceAmount,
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
            } catch (_e) {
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
        const bribeTarget = players.find(p => p.id === action.targetId);
        const attacker = players.find(p => p.id === action.playerId);
        if (bribeTarget && attacker && attacker.money >= 25) {
          const insured = bribeTarget.insurance_amount || 0;

          if (insured > 0) {
            // Unsecure: move insured funds back to available money
            await supabase
              .from('players')
              .update({ money: bribeTarget.money + insured, insurance_amount: 0 })
              .eq('id', bribeTarget.id);

            // Charge bribe fee to attacker
            await supabase
              .from('players')
              .update({ money: attacker.money - 25 })
              .eq('id', attacker.id);
          }

          // Persist bribe for history and bluff
          newActions = [
            ...existingActions,
            {
              ...action,
              // claimedCard is already 'Q' from UI
              fee: insured > 0 ? 25 : 0,
              unsecure_amount: insured,
              targetPlayerName: bribeTarget.player_name,
            },
          ];
        } else {
          // Invalid attempt: record for visibility
          newActions = [...existingActions, action];
        }
        break;

      case 'lawsuit': {
        const lawsuitTarget = players.find(p => p.id === action.targetId);
        const lawyer = players.find(p => p.id === action.playerId);

        if (lawsuitTarget && lawyer && lawyer.money >= 25) {
          // NEW: Prevent filing if target has no available balance
          const targetAvailable = Math.max(getAvailableMoney(lawsuitTarget), 0);
          if (targetAvailable <= 0) {
            if (lawyer.id === currentPlayerId) {
              showDialog({
                type: 'lawsuit',
                title: 'LAWSUIT UNAVAILABLE',
                message: "No available balance can't file lawsuit",
                targetPlayer: lawsuitTarget.player_name
              });
            }
            // Do not charge fee or record lawsuit action
            newActions = [...existingActions];
            break;
          }

          // Charge filing fee to lawyer immediately
          await supabase
            .from('players')
            .update({ money: lawyer.money - 25 })
            .eq('id', lawyer.id);

          // Record the lawsuit; do NOT deduct target's funds yet
          newActions = [...existingActions, {
            ...action,
            claimedCard: action.claimedCard || 'A',
            filingFee: 25,
            targetPlayerName: lawsuitTarget.player_name,
            lawyerPlayerName: lawyer.player_name
          }];

          // Prompt target to respond if they're the current player
          if (lawsuitTarget.id === currentPlayerId) {
            showDialog({
              type: 'lawsuit',
              title: 'LAWSUIT FILED AGAINST YOU!',
              message: `${lawyer.player_name} (Lawyer) filed a lawsuit. Call bluff or accept.`,
              targetPlayer: lawsuitTarget.player_name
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
        newActions = [...existingActions, action];
        break;

      case 'steal_confirm': {
        // Process the actual card theft with selected cards
        const stealTarget = players.find(p => p.id === action.targetId);
        const thief = players.find(p => p.id === action.playerId);
        if (stealTarget && thief && action.selectedCards && action.selectedCards.length === 2) {
          // Thief keeps the chosen 2 cards from the combined hands
          await supabase
            .from('players')
            .update({ cards: action.selectedCards })
            .eq('id', thief.id);

          // Replacement equals the target's current hand at exchange time (0-2)
          const replacementsCount = Math.min(2, (stealTarget.cards?.length || 0));
          const freshCards = generateFreshCards(replacementsCount);

          // Target gives away their current cards; receives fresh replacements
          await supabase
            .from('players')
            .update({ cards: freshCards })
            .eq('id', stealTarget.id);

          // If target ends with 0 cards, mark inactive (skip transactions)
          if (replacementsCount === 0) {
            await supabase
              .from('players')
              .update({ is_active: false })
              .eq('id', stealTarget.id);
          }

          // Notify the target if they're the current player
          if (stealTarget.id === currentPlayerId) {
            showDialog({
              type: 'steal',
              title: 'THEFT RESOLVED',
              message: `${thief.player_name} (Rebel) chose 2 cards to keep.`,
              targetPlayer: stealTarget.player_name,
              amount: freshCards.length
            });
          }

          // Record steal confirmation
          newActions = [...existingActions, {
            ...action,
            targetPlayerName: stealTarget.player_name,
            thiefPlayerName: thief.player_name
          }];
        }
        break;
      }

      case 'invest':
        const investor = players.find(p => p.id === action.playerId);
        if (investor && action.amount <= getAvailableMoney(investor)) {
          await supabase
            .from('players')
            .update({ invested_amount: investor.invested_amount + action.amount })
            .eq('id', investor.id);
          // Persist invest with claimedCard so bluff UI/logic can reference it
          newActions = [...existingActions, { 
            type: 'invest', 
            playerId: action.playerId, 
            targetId: action.targetId, 
            amount: action.amount,
            claimedCard: action.claimedCard || 'J'
          }];

          // Show target player name and invested amount to the investor
          const targetPlayerName = players.find(p => p.id === action.targetId)?.player_name || 'Unknown';
          showDialog({
            type: 'invest',
            title: 'BOOKIE INVESTMENT',
            message: `You invested $${action.amount} on ${targetPlayerName}.`, 
            targetPlayer: targetPlayerName,
            amount: action.amount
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
        const available = getAvailableMoney(currentPlayer);
        const amountToPay = Math.min(charge, Math.max(available, 0));

        if (amountToPay > 0) {
          await supabase
            .from('players')
            .update({ money: currentPlayer.money - amountToPay })
            .eq('id', currentPlayer.id);

          const taxer = players.find((p) => p.id === taxerId);
          if (taxer) {
            await supabase
              .from('players')
              .update({ money: taxer.money + amountToPay })
              .eq('id', taxer.id);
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
        const lastLawsuit = [...existingActions].reverse().find(a => a.type === 'lawsuit');

        if (target && lastLawsuit && lastLawsuit.targetId === target.id) {
          const vulnerable = Math.max(target.money - (target.insurance_amount ?? 0) - (target.invested_amount ?? 0), 0);
          const lawsuitAmount = Math.floor(vulnerable * 0.5);

          if (lawsuitAmount > 0) {
            await supabase
              .from('players')
              .update({ money: target.money - lawsuitAmount })
              .eq('id', target.id);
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

        const hasCard = bluffer.cards.includes(action.claimedCard);

        if (hasCard) {
          // WRONG CALL: caller pays $100 or loses a card (unsecure insurance first)
          let lostMoney = false;
          let lostCard = false;

          // Start from current money
          let callerMoneyAfterPenalty = caller.money ?? 0;

          // Unsecure insured funds first
          const callerInsured = caller.insurance_amount ?? 0;
          if (callerInsured > 0) {
            await supabase
              .from('players')
              .update({
                money: callerMoneyAfterPenalty + callerInsured,
                insurance_amount: 0
              })
              .eq('id', caller.id);
            callerMoneyAfterPenalty += callerInsured;
          }

          // If lawsuit context -> apply 50% unsecured loss to the caller (target of lawsuit)
          if (action.context === 'lawsuit') {
            const vulnerable = Math.max(callerMoneyAfterPenalty - (caller.invested_amount ?? 0), 0);
            const lawsuitAmount = Math.floor(vulnerable * 0.5);
            if (lawsuitAmount > 0) {
              await supabase
                .from('players')
                .update({ money: callerMoneyAfterPenalty - lawsuitAmount })
                .eq('id', caller.id);
              callerMoneyAfterPenalty -= lawsuitAmount;

              if (caller.id === currentPlayerId) {
                showDialog({
                  type: 'lawsuit',
                  title: 'BLUFF CALL FAILED',
                  message: `You were wrong. You lost $${lawsuitAmount} (50% of unsecured funds) and face $100 penalty.`,
                  targetPlayer: caller.player_name,
                  amount: lawsuitAmount
                });
              }
            }
          }

          if (callerMoneyAfterPenalty >= 100) {
            await supabase
              .from('players')
              .update({ money: callerMoneyAfterPenalty - 100 })
              .eq('id', caller.id);
            callerMoneyAfterPenalty -= 100;
            lostMoney = true;
          } else {
            if (caller.id === currentPlayerId) {
              setCardLossSelection({
                reason: 'bluff_call_failed',
                callerName: caller.player_name,
                targetName: bluffer.player_name
              });
            }
            lostCard = true;
          }

          setBluffResultDialog({
            blufferName: bluffer.player_name,
            callerName: caller.player_name,
            wasCorrect: false,
            loserName: caller.player_name,
            lostMoney,
            lostCard
          });

          // If the wrong call was against attacker's tax and attacker really has a Shark:
          // attacker (bluffer) collects tax from the caller and their revealed Shark is replaced
          if (action.context === 'tax' && lastTax && action.claimedCard === 'K') {
            const taxAmount = lastTax.charges?.[caller.id] || 0;
            const taxer = bluffer; // bluffer is the attacker (taxer)

            if (taxAmount > 0) {
              await supabase
                .from('players')
                .update({ money: callerMoneyAfterPenalty - taxAmount })
                .eq('id', caller.id);

              await supabase
                .from('players')
                .update({ money: taxer.money + taxAmount })
                .eq('id', taxer.id);
            }

            // Replace revealed Shark on attacker
            const { generateFreshCards } = await import('./lib/gameLogic');
            const replacementCard = generateFreshCards(1)[0];
            const newCards = bluffer.cards.map((c, i) =>
              c === 'K' && i === bluffer.cards.indexOf('K') ? replacementCard : c
            );
            await supabase.from('players').update({ cards: newCards }).eq('id', bluffer.id);

            // Tag for downstream turn logic
            action.taxerId = lastTax.playerId;
          }

          // If the wrong call was attacker calling bluff against a legitimate Block Shark:
          // attacker loses $100 but still collects tax from blocker; blocker's Shark is replaced
          if (action.context === 'block_tax' && lastTax && action.claimedCard === 'K') {
            const blocker = bluffer; // bluffer is the blocker here
            const taxer = caller; // caller is attacker
            const taxAmount = lastTax.charges?.[blocker.id] || 0;

            if (taxAmount > 0) {
              await supabase
                .from('players')
                .update({ money: blocker.money - taxAmount })
                .eq('id', blocker.id);

              await supabase
                .from('players')
                .update({ money: taxer.money + taxAmount })
                .eq('id', taxer.id);
            }

            // Replace revealed Shark on blocker
            const { generateFreshCards } = await import('./lib/gameLogic');
            const replacementCard = generateFreshCards(1)[0];
            const newCards = blocker.cards.map((c, i) =>
              c === 'K' && i === blocker.cards.indexOf('K') ? replacementCard : c
            );
            await supabase.from('players').update({ cards: newCards }).eq('id', blocker.id);

            action.taxerId = lastTax.playerId;
          }

          // Mark outcome for downstream checks
          action.wasCorrect = false;

          // Special handling for Rebel steal: If bluff call was wrong on a steal, 
          // the thief must reveal the card and replace it, but still proceed with steal
          if (action.claimedCard === '7' && action.context === 'steal') {
            // Generate a fresh card to replace the revealed Rebel
            const { generateFreshCards } = await import('./lib/gameLogic');
            const replacementCard = generateFreshCards(1)[0];

            // Replace the revealed Rebel card with a new card
            const thiefNewCards = bluffer.cards.map(card => 
              card === action.claimedCard ? replacementCard : card
            );

            await supabase
              .from('players')
              .update({ cards: thiefNewCards })
              .eq('id', bluffer.id);
          }
        } else {
          // CORRECT CALL: bluffer pays $100 or loses a card (unsecure insurance first)
          let lostMoney = false;
          let lostCard = false;

          // Start from current money
          let blufferMoneyAfterPenalty = bluffer.money ?? 0;

          // Unsecure insured funds first
          const blufferInsured = bluffer.insurance_amount ?? 0;
          if (blufferInsured > 0) {
            await supabase
              .from('players')
              .update({
                money: blufferMoneyAfterPenalty + blufferInsured,
                insurance_amount: 0
              })
              .eq('id', bluffer.id);
            blufferMoneyAfterPenalty += blufferInsured;
          }

          if (blufferMoneyAfterPenalty >= 100) {
            await supabase
              .from('players')
              .update({ money: blufferMoneyAfterPenalty - 100 })
              .eq('id', bluffer.id);
            blufferMoneyAfterPenalty -= 100;
            lostMoney = true;
          } else {
            if (bluffer.id === currentPlayerId) {
              setCardLossSelection({
                reason: 'bluff_call_correct',
                callerName: caller.player_name,
                targetName: bluffer.player_name
              });
            } else {
              // Fallback: if not on losing player's client, drop last card
              const newCards = [...bluffer.cards];
              newCards.pop();
              await supabase
                .from('players')
                .update({ cards: newCards })
                .eq('id', bluffer.id);
            }
            lostCard = true;
          }

          setBluffResultDialog({
            blufferName: bluffer.player_name,
            callerName: caller.player_name,
            wasCorrect: true,
            loserName: bluffer.player_name,
            lostMoney,
            lostCard
          });

          // Cancel the lawsuit if bluff was correct
          if (action.context === 'lawsuit') {
            action.lawsuitCancelled = true;

            if (caller.id === currentPlayerId) {
              showDialog({
                type: 'lawsuit',
                title: 'LAWSUIT CANCELED',
                message: `You called ${bluffer.player_name}'s bluff. Lawsuit canceled; they pay $100 penalty.`,
                targetPlayer: caller.player_name,
                amount: lostMoney ? 100 : 0
              });
            }
            if (bluffer.id === currentPlayerId) {
              showDialog({
                type: 'lawsuit',
                title: 'BLUFF CALLED!',
                message: `${caller.player_name} called your bluff. Lawsuit canceled and penalty applied.`,
                targetPlayer: bluffer.player_name,
                amount: lostMoney ? 100 : 0
              });
            }
          }

          // Correct call against a fake Block Shark -> reapply tax + $100 penalty (already in place)
          if (action.context === 'block_tax' && lastTax) {
            const taxAmount = lastTax.charges?.[bluffer.id] || 0;
            const taxer = players.find(p => p.id === lastTax.playerId);
            if (taxer && taxAmount > 0) {
              await supabase
                .from('players')
                .update({ money: blufferMoneyAfterPenalty - taxAmount })
                .eq('id', bluffer.id);

              await supabase
                .from('players')
                .update({ money: taxer.money + taxAmount })
                .eq('id', taxer.id);

              if (bluffer.id === currentPlayerId) {
                showDialog({
                  type: 'tax',
                  title: 'BLUFF CALLED!',
                  message: `${caller.player_name} called your bluff! You didn't have a Shark and must pay the tax of $${taxAmount} PLUS the $100 penalty!`,
                  targetPlayer: bluffer.player_name,
                  amount: taxAmount + (lostMoney ? 100 : 0)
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
                .select('invested_amount')
                .eq('id', bluffer.id)
                .single();

              const currentInvested = latestBlufferInvest?.invested_amount ?? (bluffer.invested_amount ?? 0);
              await supabase
                .from('players')
                .update({
                  invested_amount: Math.max(0, currentInvested - releasedStake)
                })
                .eq('id', bluffer.id);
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
                message: `${caller.player_name} called your bluff! You didn't have Bookie. Investment canceled and $100 penalty applied.`,
                targetPlayer: bluffer.player_name,
                amount: (lostMoney ? 100 : 0)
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

              // Secured funds were already moved back to money above; just mark and notify
              action.wasCorrect = true;
              action.insuranceCancelled = true;
              action.refundAmount = insuranceAmount;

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
                  amount: lostMoney ? 100 : 0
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
          await supabase
            .from('players')
            .update({ money: chickenPlayer.money + 25 })
            .eq('id', chickenPlayer.id);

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
        const opponentId = myPair[0] === action.playerId ? myPair[1] : myPair[0];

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
          const pairPlayers = players.filter(p => p.id === myPair[0] || p.id === myPair[1]);
          const result = determineDuelWinner([a1, a2], pairPlayers);
          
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
            const investActions = newActions.filter(a => a.type === 'invest') as Array<{ playerId: string; targetId: string; amount: number }>;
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

                // Settlement rule: remove stake, then pay 2x stake for bets on the winner
                const stakeLoss = agg.totalOnPair;
                const winnerReturn = !isDraw ? agg.onWinner * 2 : 0;
                const nextMoney = Math.max((investor.money ?? 0) - stakeLoss + winnerReturn, 0);
                const nextInvestedAmount = Math.max((investor.invested_amount ?? 0) - agg.totalOnPair, 0);

                investmentBonus += winnerReturn;
                loserLostInvestment += isDraw ? agg.totalOnPair : agg.onLoser;

                await supabase
                  .from('players')
                  .update({ money: nextMoney, invested_amount: nextInvestedAmount })
                  .eq('id', investor.id);
              }
            }

            // Remove settled investment actions from phase actions to update UI
            newActions = newActions.filter(action =>
              !(action.type === 'invest' && pairTargets.includes(action.targetId))
            );

            if (winnerId && !isDraw) {
              // Winner gets base duel payout
              const { data: latestWinner } = await supabase
                .from('players')
                .select('money')
                .eq('id', winnerId)
                .single();

              if (latestWinner) {
                await supabase
                  .from('players')
                  .update({ money: (latestWinner.money ?? 0) + 100 })
                  .eq('id', winnerId);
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
          const already = resolved.find(pr => (pr[0] === myPair[0] && pr[1] === myPair[1]) || (pr[0] === myPair[1] && pr[1] === myPair[0]));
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

          // If all pairs resolved for this round, advance duel rounds consecutively
          const allResolved = resolved.length >= duelPairs.length;
          if (allResolved) {
            const roundIndex = phase.duel_round_index || 0;
            const schedule = phase.duel_schedule || [];
            const nextRoundIndex = roundIndex + 1;

            if (nextRoundIndex < schedule.length) {
              // Stay in duel phase and move to next duel round
              const nextPairs = schedule[nextRoundIndex] || [];
              await supabase
                .from('game_rooms')
                .update({
                  status: 'duel',
                  current_phase: {
                    ...phase,
                    duel_round_index: nextRoundIndex,
                    duel_schedule: schedule,
                    duel_pairs: nextPairs,
                    pairs_resolved: [],
                    actions: [
                      ...newActions,
                      { type: 'duel_start', pair: nextPairs, roundIndex: nextRoundIndex }
                    ]
                  }
                })
                .eq('id', gameRoom.id);
            } else {
              // All duel rounds completed: winner is the player with the highest money
              const { data: latestRoomPlayers } = await supabase
                .from('players')
                .select('*')
                .eq('game_room_id', gameRoom.id);

              const rankedPlayers = [...(latestRoomPlayers || players)].sort(
                (a, b) => (b.money ?? 0) - (a.money ?? 0) || (a.player_index ?? 0) - (b.player_index ?? 0)
              );
              const finalWinner = rankedPlayers[0] || null;

              const hasGameFinishedAction = newActions.some((a: any) => a.type === 'game_finished');
              const finalActions = hasGameFinishedAction
                ? newActions
                : [
                    ...newActions,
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
            }
          }
        }

        break;
      }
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
          .filter(([_, amount]) => (amount as number) > 0)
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
        const afterLawsuit = newActions.slice(lastLawsuitIdx + 1);
        const lawsuitResolved =
          afterLawsuit.some(
            (a: any) =>
              (a.type === 'call_bluff' &&
                a.context === 'lawsuit' &&
                typeof a.wasCorrect !== 'undefined') ||
              a.type === 'ignore_lawsuit'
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
        const afterSteal = newActions.slice(lastStealIdx + 1);

        const wasCorrectStealBluffCalled = afterSteal.some(
          (a: any) =>
            a.type === 'call_bluff' &&
            a.context === 'steal' &&
            a.playerId === lastSteal.targetId &&
            a.targetPlayerId === lastSteal.playerId &&
            a.wasCorrect === true
        );

        const wasStealConfirmed = afterSteal.some(
          (a: any) =>
            a.type === 'steal_confirm' &&
            a.playerId === lastSteal.playerId &&
            a.targetId === lastSteal.targetId
        );

        // Accept alone is not final; thief must still confirm selected cards.
        const stealResolved = wasCorrectStealBluffCalled || wasStealConfirmed;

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
      const activePlayers = players.filter(p => p.is_active);
      const currentIndex = gameRoom.current_phase.currentPlayerIndex || 0;
      const nextIndex = (currentIndex + 1) % activePlayers.length;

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
                round: 2,
                phase: 'transaction',
                currentPlayerIndex: 0,
                actions: [] // reset prompts for the new round
              }
            })
            .eq('id', gameRoom.id);
        } else if (gameRoom.status === 'transaction_2') {
          // Start duel phase
          const activeIds = activePlayers.map(p => p.id);
          const schedule =
            gameRoom.current_phase.duel_schedule && gameRoom.current_phase.duel_schedule.length > 0
              ? gameRoom.current_phase.duel_schedule
              : generateDuelSchedule(activeIds);

          const roundIndex = gameRoom.current_phase.duel_round_index ?? 0;
          const pairs = schedule[roundIndex] || [];

          await supabase
            .from('game_rooms')
            .update({
              status: 'duel',
              current_phase: {
                phase: 'duel',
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
  };

  const handleCardLoss = async (selectedCard: string) => {
    if (!currentPlayer || !cardLossSelection) return;

    const newCards = currentPlayer.cards.filter(card => card !== selectedCard);
    await supabase
      .from('players')
      .update({ cards: newCards })
      .eq('id', currentPlayer.id);

    setCardLossSelection(null);
  };

  const handleCardSelection = async (selectedCards: string[]) => {
    if (!currentPlayer || !cardSelection) return;

    if (cardSelection.action === 'steal_after_bluff') {
      // Process the steal with selected cards
      await handleGameAction({
        type: 'steal_confirm',
        playerId: currentPlayer.id,
        targetId: players.find(p => p.player_name === cardSelection.targetPlayer)?.id,
        selectedCards: selectedCards
      });
    }

    setCardSelection(null);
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
        onEmailSignUp={handleEmailSignUp}
        onEmailSignIn={handleEmailSignIn}
        onSignOut={handleSignOut}
        onResendConfirmation={handleResendConfirmation}
        authUser={authUser}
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
