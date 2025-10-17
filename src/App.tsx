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

  const [joinError, setJoinError] = useState<string>(''); // add join error state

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
        const opponentId = pair[0] === currentPlayer.id ? pair[1] : pair[0];
        const opponent = players.find(p => p.id === opponentId);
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
        let totalCollected = 0;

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

      case 'insurance':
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

          // Persist insurance action with claimedCard for bluff UI/logic
          newActions = [...existingActions, { 
            ...action, 
            claimedCard: action.claimedCard || '4', 
            amount: insuranceAmount 
          }];
        } else {
          // Persist no-op/invalid attempt for visibility
          newActions = [...existingActions, action];
        }
        break;

      case 'bribe':
        // Q: Break insurance ($25) — unsecure insured funds back to money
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

      case 'lawsuit':
        const lawsuitTarget = players.find(p => p.id === action.targetId);
        const lawyer = players.find(p => p.id === action.playerId);
        
        if (lawsuitTarget && lawyer) {
          // Lawyer pays $25 filing fee (goes to bank - not tracked)
          const vulnerable = getAvailableMoney(lawsuitTarget);
          const lawsuitAmount = Math.floor(vulnerable * 0.5);
          
          // Update lawyer: pay $25 filing fee
          await supabase
            .from('players')
            .update({ money: lawyer.money - 25 })
            .eq('id', lawyer.id);
          
          // Update target: lose 50% of vulnerable money
          await supabase
            .from('players')
            .update({ money: lawsuitTarget.money - lawsuitAmount })
            .eq('id', lawsuitTarget.id);
          
          // Show dialog to target player if they're the current player
          if (lawsuitTarget.id === currentPlayerId) {
            showDialog({
              type: 'lawsuit',
              title: 'LAWSUIT FILED AGAINST YOU!',
              message: `${lawyer.player_name} filed a lawsuit against you and won $${lawsuitAmount}!`,
              targetPlayer: lawsuitTarget.player_name,
              amount: lawsuitAmount
            });
          }
          
          // Add lawsuit action to track the filing
          newActions = [...existingActions, { 
            ...action, 
            filingFee: 25,
            lawsuitAmount,
            targetPlayerName: lawsuitTarget.player_name,
            lawyerPlayerName: lawyer.player_name
          }];
        }
        break;

      case 'steal':
        // Initial steal action - just record it for bluff calls
        newActions = [...existingActions, action];
        break;

      case 'steal_confirm':
        // Process the actual card theft with selected cards
        const stealTarget = players.find(p => p.id === action.targetId);
        const thief = players.find(p => p.id === action.playerId);
        if (stealTarget && thief && stealTarget.cards && action.selectedCards) {
          const stolenCards = [...stealTarget.cards];
          
          // Rebel keeps 2 chosen cards (from action.selectedCards)
          const chosenCards = action.selectedCards;
          
          // Update thief with chosen cards
          await supabase
            .from('players')
            .update({ cards: chosenCards })
            .eq('id', thief.id);
          
          // Give target player fresh cards (same number as before)
          const freshCards = generateFreshCards(stolenCards.length);
          await supabase
            .from('players')
            .update({ cards: freshCards })
            .eq('id', stealTarget.id);
          
          // Show dialog to target player if they're the current player
          if (stealTarget.id === currentPlayerId) {
            showDialog({
              type: 'steal',
              title: 'CARDS STOLEN!',
              message: `${thief.player_name} (Rebel) stole your cards and you received fresh ones!`,
              targetPlayer: stealTarget.player_name,
              amount: freshCards.length
            });
          }
          
          // Add steal confirmation action
          newActions = [...existingActions, { 
            ...action, 
            targetPlayerName: stealTarget.player_name,
            thiefPlayerName: thief.player_name
          }];
        }
        break;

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
        // Record the ignore so turn logic can advance investor’s turn
        newActions = [...existingActions, action];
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

          // If the wrong call was against attacker’s tax and attacker really has a Shark:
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
          // attacker loses $100 but still collects tax from blocker; blocker’s Shark is replaced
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

          // Correct call against a fake Block Shark → reapply tax + $100 penalty (already in place)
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

          // Correct bluff on attacker’s tax → attacker loses $100 and collects no tax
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

          // Correct bluff on Bookie invest → cancel investment and refund to money
          if (action.context === 'invest' && action.claimedCard === 'J') {
            const investAction = [...existingActions].reverse().find(
              (a) => a.type === 'invest' && a.playerId === bluffer.id
            );
            const refund = investAction?.amount || 0;

            if (refund > 0) {
              await supabase
                .from('players')
                .update({
                  money: blufferMoneyAfterPenalty + refund,
                  invested_amount: Math.max(0, (bluffer.invested_amount ?? 0) - refund)
                })
                .eq('id', bluffer.id);
            }

            action.investCancelled = true;
            action.refundAmount = refund;

            // Show dialogs for both sides if they're the current player
            if (caller.id === currentPlayerId) {
              showDialog({
                type: 'invest',
                title: 'INVESTMENT CANCELED!',
                message: `You called ${bluffer.player_name}'s bluff. Their investment is canceled and funds returned.`,
                targetPlayer: caller.player_name,
                amount: refund
              });
            }
            if (bluffer.id === currentPlayerId) {
              showDialog({
                type: 'invest',
                title: 'BLUFF CALLED!',
                message: `${caller.player_name} called your bluff! You didn't have Bookie. Investment canceled and $100 penalty applied.`,
                targetPlayer: bluffer.player_name,
                amount: (lostMoney ? 100 : 0) + refund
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

              await supabase
                .from('players')
                .update({
                  money: blufferMoneyAfterPenalty + insuranceAmount,
                  insurance_amount: Math.max(0, (bluffer.insurance_amount ?? 0) - insuranceAmount)
                })
                .eq('id', bluffer.id);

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
                  message: `${caller.player_name} called your bluff! You can't secure the money and lose $100.`,
                  targetPlayer: bluffer.player_name,
                  amount: 100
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

            // Apply payouts/losses per investor
            for (const [investorId, agg] of Object.entries(byInvestor)) {
              const investor = players.find(p => p.id === investorId)!;
              let newMoney = investor.money;
              // Remove pair-related invested amounts from secured pool
              let newInvestedAmount = Math.max((investor.invested_amount || 0) - agg.totalOnPair, 0);

              if (!isDraw) {
                // Winner payout: double the amount invested on the winner
                if (agg.onWinner > 0) {
                  newMoney += agg.onWinner * 2;
                }
                // Loser investments are forfeited; no money added
              }
              // Draw: all pair-related investments are lost; no money added

              await supabase
                .from('players')
                .update({ money: newMoney, invested_amount: newInvestedAmount })
                .eq('id', investor.id);
            }

            if (winnerId && !isDraw) {
              // Winner gets base duel payout
              const winner = players.find(p => p.id === winnerId)!;
              await supabase.from('players').update({ money: winner.money + 100 }).eq('id', winner.id);
            }
          };

          if (result && result.playerId && result.loserId) {
            const winnerPlayer = players.find(p => p.id === result.playerId)!;
            const loserPlayer = players.find(p => p.id === result.loserId)!;
            const winnerAction = a1.playerId === result.playerId ? a1 : a2;
            const loserAction = a1.playerId === result.loserId ? a1 : a2;

            await settleInvestments(winnerPlayer.id, loserPlayer.id, false);
            await replaceRevealedCard(p1, a1.card);
            await replaceRevealedCard(p2, a2.card);

            setDuelResultDialog({
              winnerName: winnerPlayer.player_name,
              loserName: loserPlayer.player_name,
              winnerCard: winnerAction.card,
              loserCard: loserAction.card,
              winnerGained: 100,
              investmentBonus: 0,
              loserLostInvestment: 0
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
                winnerGained: 100,
                investmentBonus: 0,
                loserLostInvestment: 0
              }
            ];
          } else {
            // Draw: no $100 payout, lose all pair-related investments
            await settleInvestments(null, null, true);
            await replaceRevealedCard(p1, a1.card);
            await replaceRevealedCard(p2, a2.card);

            setDuelResultDialog({
              winnerName: 'DRAW',
              loserName: 'DRAW',
              winnerCard: a1.card,
              loserCard: a2.card,
              winnerGained: 0,
              investmentBonus: 0,
              loserLostInvestment: 0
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
                winnerGained: 0,
                investmentBonus: 0,
                loserLostInvestment: 0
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

          // If all pairs resolved for this round, advance cycle
          const allResolved = resolved.length >= duelPairs.length;
          if (allResolved) {
            const roundIndex = phase.duel_round_index || 0;
            const schedule = phase.duel_schedule || [];
            const nextRoundIndex = roundIndex + 1;

            // Determine next status: either next transaction cycle or end/tie-breaker
            let nextStatus: 'transaction_1' | 'duel' | 'finished' = 'transaction_1';
            let nextPhase: any = { round: 1, phase: 'transaction', currentPlayerIndex: 0, actions: [] };

            if (nextRoundIndex < schedule.length) {
              // More duel rounds remain → go back to transactions
              nextPhase.duel_round_index = nextRoundIndex;
              nextPhase.duel_schedule = schedule;
            } else {
              // Completed all duel rounds; check tie-breaker
              const topMoney = Math.max(...players.map(p => p.money));
              const tieGroup = players.filter(p => p.money === topMoney).map(p => p.id);

              if (tieGroup.length > 1 && tieGroup.length <= 3) {
                const tieSchedule = generateDuelSchedule(tieGroup);
                nextStatus = 'duel';
                nextPhase = {
                  phase: 'duel',
                  tiebreaker: true,
                  tie_group: tieGroup,
                  duel_schedule: tieSchedule,
                  duel_round_index: 0,
                  duel_pairs: tieSchedule[0],
                  pairs_resolved: [],
                  actions: [
                    {
                      type: 'duel_start',
                      pair: tieSchedule[0],
                      roundIndex: 0
                    }
                  ]
                };
              } else {
                // Winner by highest amount
                nextStatus = 'finished';
                nextPhase = { ...phase, winner: players.find(p => p.money === topMoney)?.id, actions: newActions };
              }
            }

            await supabase
              .from('game_rooms')
              .update({ status: nextStatus, current_phase: nextPhase })
              .eq('id', gameRoom.id);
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

      // 1) Shark tax resolution gating (primary)
      const lastTax = [...newActions].reverse().find(a => a.type === 'tax');
      if (lastTax) {
        const taxerId = lastTax.playerId;

        // Only consider positive charges (players you can actually collect from)
        const taxedPlayers = Object.entries(lastTax.charges || {})
          .filter(([_, amt]) => (amt as number) > 0)
          .map(([pid]) => pid);

        // Per-player resolution: pay, call bluff on attacker, or block resolved (ignored or bluff resolved)
        const isResolved = (taxedId: string) => {
          const hasPayed = newActions.some(
            a => a.type === 'pay_tax' && a.taxerId === taxerId && a.playerId === taxedId
          );

          const calledBluffOnTax = newActions.some(
            a =>
              a.type === 'call_bluff' &&
              a.context === 'tax' &&
              a.taxerId === taxerId &&
              a.playerId === taxedId &&
              typeof a.wasCorrect !== 'undefined'
          );

          const blocked = newActions.find(
            a => a.type === 'block_tax' && a.taxerId === taxerId && a.playerId === taxedId
          );

          const ignoredBlock = newActions.some(
            a =>
              a.type === 'ignore_block' &&
              a.context === 'block_tax' &&
              a.taxerId === taxerId &&
              a.targetPlayerId === taxedId
          );

          const bluffResolvedOnBlock = newActions.some(
            a =>
              a.type === 'call_bluff' &&
              a.context === 'block_tax' &&
              a.taxerId === taxerId &&
              a.targetPlayerId === taxedId &&
              typeof a.wasCorrect !== 'undefined'
          );

          if (blocked) {
            // Block is resolved when ignored or bluff outcome recorded
            return ignoredBlock || bluffResolvedOnBlock;
          }

          // Resolved by payment or bluff call on attacker
          return hasPayed || calledBluffOnTax;
        };

        // If any taxed player unresolved, hold the attacker's turn
        const allResolved = taxedPlayers.every(isResolved);

        // NEW: if attacker ignored a block and there are no other collectible tax targets, end turn now
        if (action.type === 'ignore_block' && allResolved) {
          return true;
        }

        return allResolved;
      }

      // 2) Bookie invest gating ONLY for the current turn's player (secondary)
      const lastInvestIdx = [...newActions].reduceRight(
        (pos, a, idx) =>
          pos !== -1
            ? pos
            : (a.type === 'invest' && a.playerId === currentTurnPlayerId) ? idx : -1,
        -1
      );

      if (lastInvestIdx !== -1) {
        const afterInvest = newActions.slice(lastInvestIdx + 1);
        const investResolved =
          afterInvest.some(
            (a) =>
              (a.type === 'call_bluff' &&
                a.context === 'invest' &&
                typeof a.wasCorrect !== 'undefined') ||
              a.type === 'ignore_invest'
          );

        // Hold investor's turn until invest bluff is resolved or ignored
        if (!investResolved) {
          return false;
        }

        // If this action resolved the invest, end investor's turn
        if (
          (action.type === 'call_bluff' && action.context === 'invest') ||
          action.type === 'ignore_invest'
        ) {
          return true;
        }
      }

      // 3) Correct bluff on Rebel steal cancels the steal and ends the thief's turn
      if (action.type === 'call_bluff' && action.context === 'steal' && action.wasCorrect === true) {
        return true;
      }

      // 4) Normal advancement for other actions
      return ![
        'duel_card',
        'block_tax',
        'pay_tax',
        'accept_steal',
        'steal',
        'tax',
        'block_steal',
        'ignore_blocks',
        'ignore_block',
        'call_bluff'
      ].includes(action.type);
    };

    // Progress turn only for primary actions; reactions should not advance turn.
    // Don't advance turn for tax until all players have responded
    if (shouldAdvanceTurn()) {
      const activePlayers = players.filter(p => p.is_active);
      const nextPlayerIndex = (gameRoom.current_phase.currentPlayerIndex! + 1) % activePlayers.length;
      const allPlayersActed = nextPlayerIndex === 0;

      if (allPlayersActed) {
        let nextStatus = gameRoom.status;
        let nextPhase = { ...gameRoom.current_phase, actions: newActions };

        if (gameRoom.status === 'transaction_1') {
          nextStatus = 'transaction_2';
          nextPhase = { round: 2, phase: 'transaction', currentPlayerIndex: 0, actions: [] };
        } else if (gameRoom.status === 'transaction_2') {
          nextStatus = 'duel';
          const duelists = activePlayers.map(p => p.id);
          const schedule = generateDuelSchedule(duelists);
          nextPhase = {
            phase: 'duel',
            duelists,
            duel_schedule: schedule,
            duel_round_index: 0,
            duel_pairs: schedule[0],
            pairs_resolved: [],
            actions: [
              {
                type: 'duel_start',
                pair: schedule[0],
                roundIndex: 0
              }
            ]
          } as any;
        } else if (gameRoom.status === 'duel') {
          nextStatus = 'duel';
          nextPhase = { ...nextPhase };
        }

        await supabase
          .from('game_rooms')
          .update({
            status: nextStatus,
            current_phase: nextPhase
          })
          .eq('id', gameRoom.id);
      } else {
        await supabase
          .from('game_rooms')
          .update({
            current_phase: {
              ...gameRoom.current_phase,
              currentPlayerIndex: nextPlayerIndex,
              actions: newActions
            }
          })
          .eq('id', gameRoom.id);
      }
    } else {
      // Reaction actions: keep phase, just persist actions (if changed)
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
    }
  };

  // Auth actions (Google removed)
  const handleEmailSignUp = async (email: string, password: string) => {
    try {
      // Validate input
      if (!email || !password) {
        alert('Please enter both email and password');
        return;
      }
      
      if (password.length < 6) {
        alert('Password must be at least 6 characters long');
        return;
      }

      const { error } = await supabase.auth.signUp({ 
        email: email.trim().toLowerCase(), 
        password 
      });
      
      if (error) {
        console.error('Sign up error:', error);
        if (error.message.includes('rate limit') || error.message.includes('429')) {
          alert('Too many sign-up attempts. Please wait a few minutes and try again.');
        } else if (error.message.includes('already registered')) {
          alert('An account with this email already exists. Try signing in instead.');
        } else {
          alert(`Sign up failed: ${error.message}`);
        }
      } else {
        alert('Check your email for the confirmation link!');
      }
    } catch (err) {
      console.error('Unexpected error during sign up:', err);
      alert('An unexpected error occurred. Please try again.');
    }
  };

  const handleEmailSignIn = async (email: string, password: string) => {
    try {
      // Validate input
      if (!email || !password) {
        alert('Please enter both email and password');
        return;
      }

      const { error } = await supabase.auth.signInWithPassword({ 
        email: email.trim().toLowerCase(), 
        password 
      });
      
      if (error) {
        console.error('Sign in error:', error);
        if (error.message.includes('rate limit') || error.message.includes('429')) {
          alert('Too many sign-in attempts. Please wait a few minutes and try again.');
        } else if (error.message.includes('Invalid login credentials')) {
          alert('Invalid email or password. Please check your credentials.');
        } else if (error.message.includes('Email not confirmed')) {
          alert('Please check your email and click the confirmation link before signing in.');
        } else {
          alert(`Sign in failed: ${error.message}`);
        }
      }
    } catch (err) {
      console.error('Unexpected error during sign in:', err);
      alert('An unexpected error occurred. Please try again.');
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setAppState('lobby');
    setGameRoom(null);
    setPlayers([]);
    setCurrentPlayer(null);
    setCurrentPlayerId('');
    setJoinError(''); // Clear any join errors
  };

  const showDialog = (dialog: {
    type: 'lawsuit' | 'tax' | 'steal' | 'bribe' | 'invest' | 'insurance' | 'duel';
    title: string;
    message: string;
    targetPlayer?: string;
    amount?: number;
  }) => {
    setActiveDialog(dialog);
    // Auto-hide dialog after 5 seconds
    setTimeout(() => {
      setActiveDialog(null);
    }, 5000);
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

  const handleResendConfirmation = async (email: string) => {
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim().toLowerCase(),
      });
      
      if (error) {
        console.error('Resend confirmation error:', error);
        alert(`Failed to resend confirmation: ${error.message}`);
      } else {
        alert('Confirmation email sent! Check your inbox.');
      }
    } catch (err) {
      console.error('Unexpected error during resend:', err);
      alert('An unexpected error occurred. Please try again.');
    }
  };

  if (appState === 'lobby') {
    return (
      <GameLobby
        onCreateGame={handleCreateGame}
        onJoinGame={handleJoinGame}
        onClearJoinError={() => setJoinError('')}
        onEmailSignUp={handleEmailSignUp}
        onEmailSignIn={handleEmailSignIn}
        onSignOut={handleSignOut}
        onResendConfirmation={handleResendConfirmation}
        authUser={authUser}
        joinError={joinError}
      />
    );
  }

  if (appState === 'waiting' && gameRoom) {
    return (
      <WaitingRoom
        roomCode={gameRoom.code}
        players={players}
        isHost={gameRoom.host_id === currentPlayerId}
        onStartGame={handleStartGame}
        currentPlayerId={currentPlayerId}
      />
    );
  }

  // Debug info
  console.log('App render state:', { appState, gameRoom: !!gameRoom, currentPlayer: !!currentPlayer, playersCount: players.length });

  if (appState === 'playing' && gameRoom && currentPlayer) {
    return (
      <>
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
        
        {/* Dialog Overlay */}
        {activeDialog && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
            <div className="bg-slate-800 rounded-2xl shadow-2xl border-2 border-slate-600 max-w-md w-full p-6">
              <div className="text-center">
                <h2 className="text-2xl font-black text-white mb-4">
                  {activeDialog.title}
                </h2>
                <p className="text-slate-300 mb-6 leading-relaxed">
                  {activeDialog.message}
                </p>
                {activeDialog.amount && (
                  <div className="text-emerald-400 font-bold text-xl mb-6">
                    Amount: ${activeDialog.amount}
                  </div>
                )}
                <button
                  onClick={closeDialog}
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg transition-all"
                >
                  CONTINUE
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Bluff Result Dialog */}
        {bluffResultDialog && (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
            <div className="bg-slate-800 rounded-2xl p-6 max-w-md w-full border-2 border-slate-700 shadow-2xl">
              <h3 className={`text-2xl font-bold mb-4 ${bluffResultDialog.wasCorrect ? 'text-green-500' : 'text-red-500'}`}>
                {bluffResultDialog.wasCorrect ? 'BLUFF CALLED!' : 'BLUFF PROTECTED!'}
              </h3>
              
              <div className="mb-6">
                <p className="text-slate-300 mb-2">
                  {bluffResultDialog.callerName} called {bluffResultDialog.blufferName}'s bluff
                </p>
                <p className={`font-bold text-lg ${bluffResultDialog.wasCorrect ? 'text-green-400' : 'text-red-400'}`}>
                  {bluffResultDialog.wasCorrect ? 'The bluff was REAL!' : 'The bluff was FAKE!'}
                </p>
              </div>

              <div className="bg-slate-700 rounded-lg p-4 mb-6">
                <p className="text-white font-bold mb-2">Penalty:</p>
                <p className="text-slate-300">
                  {bluffResultDialog.loserName} lost {bluffResultDialog.lostMoney ? '$100' : 'a card'}
                </p>
              </div>

              <button
                onClick={closeBluffResultDialog}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg transition-all"
              >
                CONTINUE
              </button>
            </div>
          </div>
        )}

        {/* Duel Result Dialog */}
        {duelResultDialog && (
          <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
            <div className="bg-slate-800 rounded-2xl p-6 max-w-md w-full border-2 border-slate-700 shadow-2xl">
              <h3 className="text-2xl font-bold text-green-500 mb-4">
                DUEL COMPLETE!
              </h3>

              {/* Winner / Loser cards */}
              <div className="mb-6">
                <div className="bg-slate-700 rounded-lg p-4 mb-4">
                  <p className="text-white font-bold mb-2">Winner: {duelResultDialog.winnerName}</p>
                  <p className="text-slate-300">Card: {duelResultDialog.winnerCard}</p>
                </div>
                <div className="bg-slate-700 rounded-lg p-4 mb-4">
                  <p className="text-white font-bold mb-2">Loser: {duelResultDialog.loserName}</p>
                  <p className="text-slate-300">Card: {duelResultDialog.loserCard}</p>
                </div>

                {/* Only show rewards if not a draw */}
                {duelResultDialog.winnerName !== 'DRAW' && (
                  <div className="bg-green-900/30 border border-green-500 rounded-lg p-4">
                    <p className="text-green-400 font-bold mb-2">Winner Rewards:</p>
                    <p className="text-white">+$100 (duel victory)</p>
                    {duelResultDialog.investmentBonus > 0 && (
                      <p className="text-green-300">+${duelResultDialog.investmentBonus} (investment doubled)</p>
                    )}
                  </div>
                )}

                {/* Draw message */}
                {duelResultDialog.winnerName === 'DRAW' && (
                  <div className="bg-slate-700 rounded-lg p-4">
                    <p className="text-slate-300">It’s a draw. No rewards or payouts.</p>
                  </div>
                )}

                {/* Loser penalties (only when applicable) */}
                {duelResultDialog.loserLostInvestment > 0 && (
                  <div className="bg-red-900/30 border border-red-500 rounded-lg p-4 mt-4">
                    <p className="text-red-400 font-bold mb-2">Loser Penalties:</p>
                    <p className="text-white">Lost ${duelResultDialog.loserLostInvestment} (investment)</p>
                  </div>
                )}
              </div>

              <button
                onClick={closeDuelResultDialog}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg transition-all"
              >
                CONTINUE
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  // Debug fallback to show current state
  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center">
      <div className="text-center">
        <h1 className="text-2xl font-bold text-white mb-4">Debug State</h1>
        <div className="text-slate-400 space-y-2">
          <p>App State: {appState}</p>
          <p>Game Room: {gameRoom ? 'Loaded' : 'Missing'}</p>
          <p>Current Player: {currentPlayer ? 'Loaded' : 'Missing'}</p>
          <p>Players Count: {players.length}</p>
          {currentPlayer && <p>Player Index: {currentPlayer.player_index}</p>}
          {gameRoom && <p>Room Status: {gameRoom.status}</p>}
        </div>
      </div>
    </div>
  );
}

export default App;
