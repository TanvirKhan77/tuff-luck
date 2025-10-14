import { useState, useEffect } from 'react';
import { supabase, GameRoom, Player, CardType } from './lib/supabase';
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

  const loadPlayers = async () => {
    if (!gameRoom) return;

    const { data, error } = await supabase
      .from('players')
      .select('*')
      .eq('game_room_id', gameRoom.id)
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
    const { data: room, error: roomError } = await supabase
      .from('game_rooms')
      .select('*')
      .eq('code', roomCode)
      .eq('status', 'waiting')
      .single();

    if (roomError || !room) {
      alert('Room not found or game already started!');
      return;
    }

    const { data: existingPlayers } = await supabase
      .from('players')
      .select('*')
      .eq('game_room_id', room.id);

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
        player_name: playerName,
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
    loadPlayers();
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

    switch (action.type) {
      case 'tax':
        for (const player of players) {
          if (player.id !== currentPlayer.id && player.is_active) {
            const taxAmount = Math.min(25, player.money - player.insurance_amount);
            await supabase
              .from('players')
              .update({ money: player.money - taxAmount })
              .eq('id', player.id);
          }
        }
        await supabase
          .from('players')
          .update({
            money: currentPlayer.money + (25 * (players.filter(p => p.id !== currentPlayer.id && p.is_active).length))
          })
          .eq('id', currentPlayer.id);
        break;

      case 'insurance':
        await supabase
          .from('players')
          .update({
            money: currentPlayer.money - 100,
            insurance_amount: currentPlayer.insurance_amount + 100
          })
          .eq('id', currentPlayer.id);
        break;

      case 'lawsuit':
        const target = players.find(p => p.id === action.targetId);
        if (target) {
          const lawsuitAmount = Math.floor(target.money * 0.5);
          await supabase
            .from('players')
            .update({ money: target.money - lawsuitAmount })
            .eq('id', target.id);
          await supabase
            .from('players')
            .update({ money: currentPlayer.money - 25 + lawsuitAmount })
            .eq('id', currentPlayer.id);
        }
        break;

      case 'pass':
        break;
    }

    const nextPlayerIndex = (gameRoom.current_phase.currentPlayerIndex! + 1) % players.length;
    const allPlayersActed = nextPlayerIndex === 0;

    if (allPlayersActed) {
      let nextStatus = gameRoom.status;
      let nextPhase = { ...gameRoom.current_phase };

      if (gameRoom.status === 'transaction_1') {
        nextStatus = 'transaction_2';
        nextPhase = { round: 2, phase: 'transaction', currentPlayerIndex: 0 };
      } else if (gameRoom.status === 'transaction_2') {
        nextStatus = 'duel';
        nextPhase = {
          phase: 'duel',
          duelists: [players[0].id, players[1].id]
        };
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
            currentPlayerIndex: nextPlayerIndex
          }
        })
        .eq('id', gameRoom.id);
    }
  };

  if (appState === 'lobby') {
    return <GameLobby onCreateGame={handleCreateGame} onJoinGame={handleJoinGame} />;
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
