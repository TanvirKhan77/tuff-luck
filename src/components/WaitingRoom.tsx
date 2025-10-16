import { useState } from 'react';
import { Copy, Check, Crown, Users } from 'lucide-react';
import { Player } from '../lib/supabase';

// In WaitingRoom.tsx, accept onExitRoom and render an Exit Room button
// so players can leave before or during waiting (anytime).
interface WaitingRoomProps {
  roomCode: string;
  players: Player[];
  isHost: boolean;
  onStartGame: () => void;
  currentPlayerId: string;
  onExitRoom: () => void;
}

export default function WaitingRoom({ roomCode, players, isHost, onStartGame, currentPlayerId, onExitRoom }: WaitingRoomProps) {
  const [copied, setCopied] = useState(false);

  const copyRoomCode = () => {
    navigator.clipboard.writeText(roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const canStart = players.length >= 2 && players.length <= 6;

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex items-center justify-center p-4">
      <div className="max-w-2xl w-full">
        <div className="text-center mb-8">
          <h1 className="text-5xl font-black text-white mb-4 tracking-tight">
            WAITING ROOM
          </h1>
          <div className="inline-flex items-center gap-3 bg-slate-800 px-6 py-3 rounded-full border-2 border-slate-700">
            <span className="text-slate-400 font-semibold">ROOM CODE:</span>
            <span className="text-2xl font-black text-emerald-500 tracking-widest">{roomCode}</span>
            <button
              onClick={copyRoomCode}
              className="p-2 hover:bg-slate-700 rounded-lg transition-colors"
              title="Copy room code"
            >
              {copied ? (
                <Check className="w-5 h-5 text-emerald-500" />
              ) : (
                <Copy className="w-5 h-5 text-slate-400" />
              )}
            </button>
          </div>
        </div>

        <div className="bg-slate-800 rounded-2xl shadow-2xl p-8 border border-slate-700 mb-6">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Users className="w-6 h-6 text-emerald-500" />
              PLAYERS ({players.length}/6)
            </h2>
          </div>

          <div className="space-y-3">
            {players.map((player, index) => (
              <div
                key={player.id}
                className={`flex items-center justify-between p-4 rounded-lg ${
                  player.id === currentPlayerId
                    ? 'bg-emerald-900/30 border-2 border-emerald-600'
                    : 'bg-slate-900 border-2 border-slate-700'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-gradient-to-br from-emerald-600 to-emerald-800 rounded-full flex items-center justify-center font-black text-white">
                    {index + 1}
                  </div>
                  <span className="font-bold text-white">{player.player_name}</span>
                  {player.id === currentPlayerId && (
                    <span className="text-xs bg-emerald-600 text-white px-2 py-1 rounded-full font-semibold">
                      YOU
                    </span>
                  )}
                </div>
                {index === 0 && (
                  <div className="flex items-center gap-2 text-yellow-500">
                    <Crown className="w-5 h-5" />
                    <span className="font-bold text-sm">HOST</span>
                  </div>
                )}
              </div>
            ))}
          </div>

          {players.length < 2 && (
            <div className="mt-6 p-4 bg-slate-900 border-2 border-slate-700 rounded-lg text-center">
              <p className="text-slate-400">Waiting for at least 2 players to join...</p>
            </div>
          )}
        </div>

        {isHost && (
          <button
            onClick={onStartGame}
            disabled={!canStart}
            className="w-full py-5 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-black text-xl rounded-xl shadow-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all transform hover:scale-105 active:scale-95"
          >
            {canStart ? 'START GAME' : 'NEED 2-6 PLAYERS TO START'}
          </button>
        )}

        {!isHost && (
          <div className="text-center p-4 bg-slate-800 rounded-xl border border-slate-700">
            <p className="text-slate-400">Waiting for host to start the game...</p>
          </div>
        )}
      </div>
    </div>
  );
}
