import { useState, useEffect } from 'react';
import { supabase, GameRoom, Player } from './lib/supabase';
import { generateRoomCode, dealCards } from './lib/gameLogic';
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

    if (!trimmedName || !trimmedCode) return;

    // Find room by code (allow rejoin even if game started)
    const { data: room } = await supabase
      .from('game_rooms')
      .select('*')
      .eq('code', trimmedCode)
      .single();

    if (!room) {
      alert('Room not found!');
      return;
    }

    // Load players in room
    const { data: existingPlayers } = await supabase
      .from('players')
      .select('*')
      .eq('game_room_id', room.id)
      .order('player_index', { ascending: true });

    const existingByName = (existingPlayers || []).find(
      (p) => p.player_name.toLowerCase() === trimmedName.toLowerCase()
    );

    if (existingByName) {
      // Rejoin: mark active and attach to this player record
      await supabase
        .from('players')
        .update({ is_active: true })
        .eq('id', existingByName.id);

      setCurrentPlayerId(existingByName.id);
      setGameRoom(room);
      await loadPlayers(room.id);
      setAppState(room.status === 'waiting' ? 'waiting' : 'playing');
      return;
    }

    // If game already started, block new joins
    if (room.status !== 'waiting') {
      alert('Room is closed or game already started!');
      return;
    }

    // New join allowed in waiting
    if (existingPlayers && existingPlayers.length >= 6) {
      alert('Room is full!');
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
      return;
    }

    setCurrentPlayerId(newPlayerId);
    setGameRoom(room);
    setAppState('waiting');
    await loadPlayers(room.id);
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

            if (taxAmount > 0) {
              await supabase
                .from('players')
                .update({ money: player.money - taxAmount })
                .eq('id', player.id);
              totalCollected += taxAmount;
            }
          }
        }

        const taxer = players.find(p => p.id === action.playerId);
        if (taxer) {
          await supabase
            .from('players')
            .update({ money: taxer.money + totalCollected })
            .eq('id', taxer.id);
        }

        // Persist tax action with charges map
        newActions = [...existingActions, { ...action, charges }];
        break;
      }

      case 'insurance':
        await supabase
          .from('players')
          .update({
            money: currentPlayer.money - 100,
            insurance_amount: currentPlayer.insurance_amount + 100
          })
          .eq('id', currentPlayer.id);
        break;

      case 'bribe':
        const bribeTarget = players.find(p => p.id === action.targetId);
        if (bribeTarget && bribeTarget.insurance_amount > 0) {
          await supabase
            .from('players')
            .update({ insurance_amount: 0 })
            .eq('id', bribeTarget.id);
          await supabase
            .from('players')
            .update({ money: currentPlayer.money - 25 })
            .eq('id', currentPlayer.id);
        }
        break;

      case 'lawsuit':
        const lawsuitTarget = players.find(p => p.id === action.targetId);
        if (lawsuitTarget) {
          const vulnerable = getAvailableMoney(lawsuitTarget);
          const lawsuitAmount = Math.floor(vulnerable * 0.5);
          await supabase
            .from('players')
            .update({ money: lawsuitTarget.money - lawsuitAmount })
            .eq('id', lawsuitTarget.id);
          const lawyer = players.find(p => p.id === action.playerId);
          if (lawyer) {
            await supabase
              .from('players')
              .update({ money: lawyer.money - 25 + lawsuitAmount })
              .eq('id', lawyer.id);
          }
        }
        break;

      case 'steal':
        const stealTarget = players.find(p => p.id === action.targetId);
        const thief = players.find(p => p.id === action.playerId);
        if (stealTarget && thief && stealTarget.cards) {
          const stolenCards = [...stealTarget.cards];
          await supabase
            .from('players')
            .update({ cards: [] })
            .eq('id', stealTarget.id);
          await supabase
            .from('players')
            .update({ cards: [...thief.cards, ...stolenCards] })
            .eq('id', thief.id);
        }
        break;

      case 'invest':
        const investor = players.find(p => p.id === action.playerId);
        if (investor && action.amount <= getAvailableMoney(investor)) {
          await supabase
            .from('players')
            .update({ invested_amount: investor.invested_amount + action.amount })
            .eq('id', investor.id);
        }
        break;

      case 'block_tax': {
        const taxer = players.find(p => p.id === action.taxerId);
        const blocker = players.find(p => p.id === action.playerId);
        // Find most recent tax action to get exact amount charged to blocker
        const lastTax = [...existingActions].reverse().find(a => a.type === 'tax');
        const refundAmount =
          lastTax?.charges && blocker ? (lastTax.charges[blocker.id] || 0) : 0;

        if (taxer && blocker && refundAmount > 0) {
          await supabase
            .from('players')
            .update({ money: blocker.money + refundAmount })
            .eq('id', blocker.id);
          await supabase
            .from('players')
            .update({ money: taxer.money - refundAmount })
            .eq('id', taxer.id);
        }

        // Record block action (taxer may call bluff)
        newActions = [...existingActions, action];
        break;
      }

      case 'pay_tax': {
        // No money changes here because tax was already deducted.
        // Record that this player responded to the tax prompt.
        newActions = [...existingActions, action];
        break;
      }

      case 'call_bluff': {
        const bluffer = players.find(p => p.id === action.targetPlayerId);
        const caller = players.find(p => p.id === action.playerId);
        if (bluffer && caller && bluffer.cards) {
          const hasCard = bluffer.cards.includes(action.claimedCard);

          if (hasCard) {
            const callerAvailable = getAvailableMoney(caller);
            if (callerAvailable >= 100) {
              await supabase
                .from('players')
                .update({ money: caller.money - 100 })
                .eq('id', caller.id);
              await supabase
                .from('players')
                .update({ money: bluffer.money + 100 })
                .eq('id', bluffer.id);
            } else {
              const newCards = [...caller.cards];
              newCards.pop();
              await supabase
                .from('players')
                .update({ cards: newCards })
                .eq('id', caller.id);
            }
          } else {
            const blufferAvailable = getAvailableMoney(bluffer);
            if (blufferAvailable >= 100) {
              await supabase
                .from('players')
                .update({ money: bluffer.money - 100 })
                .eq('id', bluffer.id);
              await supabase
                .from('players')
                .update({ money: caller.money + 100 })
                .eq('id', caller.id);
            } else {
              const newCards = [...bluffer.cards];
              newCards.pop();
              await supabase
                .from('players')
                .update({ cards: newCards })
                .eq('id', bluffer.id);
            }

            // If calling bluff against a block_tax and the block was fake, re-charge the tax
            if (action.context === 'block_tax') {
              const lastTax = [...existingActions].reverse().find(a => a.type === 'tax');
              const lastBlock = [...existingActions]
                .reverse()
                .find(a => a.type === 'block_tax' && a.playerId === bluffer.id);
              const taxerId = (lastBlock && (lastBlock as any).taxerId) || undefined;
              const taxer = taxerId ? players.find(p => p.id === taxerId) : undefined;
              const reChargeAmount =
                lastTax?.charges && bluffer ? (lastTax.charges[bluffer.id] || 0) : 0;

              if (taxer && reChargeAmount > 0) {
                await supabase
                  .from('players')
                  .update({ money: bluffer.money - reChargeAmount })
                  .eq('id', bluffer.id);
                await supabase
                  .from('players')
                  .update({ money: taxer.money + reChargeAmount })
                  .eq('id', taxer.id);
              }
            }
          }
        }
        break;
      }

      case 'pass':
        break;

      case 'duel_card':
        break;
    }

    // Progress turn only for primary actions; reactions should not advance turn.
    if (!['call_bluff', 'duel_card', 'block_tax', 'pay_tax'].includes(action.type)) {
      const nextPlayerIndex = (gameRoom.current_phase.currentPlayerIndex! + 1) % players.length;
      const allPlayersActed = nextPlayerIndex === 0;

      if (allPlayersActed) {
        let nextStatus = gameRoom.status;
        let nextPhase = { ...gameRoom.current_phase, actions: newActions };

        if (gameRoom.status === 'transaction_1') {
          nextStatus = 'transaction_2';
          nextPhase = { round: 2, phase: 'transaction', currentPlayerIndex: 0, actions: newActions };
        } else if (gameRoom.status === 'transaction_2') {
          nextStatus = 'duel';
          nextPhase = {
            phase: 'duel',
            duelists: [players[0].id, players[1].id],
            actions: newActions
          } as any;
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

  if (appState === 'playing' && gameRoom && currentPlayer) {
    return (
      <GameBoard
        room={gameRoom}
        players={players}
        currentPlayer={currentPlayer}
        onAction={handleGameAction}
      />
    );
  }

  return null;
}

export default App;
