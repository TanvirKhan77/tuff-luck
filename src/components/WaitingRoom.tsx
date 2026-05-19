'use client';
import { useState } from 'react';
import { Copy, Check, Crown, Users } from 'lucide-react';
import { Player } from '@/src/lib/supabase';
import { getPlayerColor, getPlayerAvatar } from '@/src/lib/playerConfig';

interface WaitingRoomProps {
  roomCode: string;
  players: Player[];
  isHost: boolean;
  onStartGame: () => void;
  currentPlayerId: string;
}

export default function WaitingRoom({ roomCode, players, isHost, onStartGame, currentPlayerId }: WaitingRoomProps) {
  const [copied, setCopied] = useState(false);

  const copyRoomCode = () => {
    navigator.clipboard.writeText(roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const canStart = players.length >= 2 && players.length <= 6;

  return (
    <div className="game-shell min-h-screen flex items-center justify-center p-4">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute top-1/3 -left-20 h-80 w-80 rounded-full bg-cyan-500/10 blur-3xl" />
        <div className="absolute bottom-10 -right-20 h-96 w-96 rounded-full bg-orange-500/10 blur-3xl" />
      </div>

      <div className="relative max-w-3xl w-full">
        <div className="text-center mb-8">
          <h1 className="text-5xl font-black text-cyan-300 mb-4 tracking-tight uppercase">Waiting Room</h1>
          <div className="inline-flex items-center gap-3 neon-panel px-6 py-3 rounded-full border border-cyan-300/40">
            <span className="text-slate-300 font-semibold text-xs uppercase tracking-[0.2em]">Room Code</span>
            <span className="text-2xl font-black text-orange-300 tracking-[0.28em]">{roomCode}</span>
            <button
              onClick={copyRoomCode}
              className="p-2 hover:bg-cyan-400/10 rounded-lg transition-colors"
              title="Copy room code"
            >
              {copied ? <Check className="w-5 h-5 text-cyan-300" /> : <Copy className="w-5 h-5 text-slate-300" />}
            </button>
          </div>
        </div>

        <div className="neon-panel rounded-3xl p-8 border border-cyan-400/25 mb-6">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xl font-bold text-cyan-100 flex items-center gap-2 uppercase tracking-[0.12em]">
              <Users className="w-6 h-6 text-cyan-300" />
              Players ({players.length}/6)
            </h2>
          </div>

          <div className="space-y-3">
            {players.map((player, index) => (
              <div
                key={player.id}
                className={`flex items-center justify-between p-4 rounded-xl border ${
                  player.id === currentPlayerId
                    ? 'bg-cyan-500/10 border-cyan-300/60 shadow-[0_0_18px_rgba(56,189,248,0.2)]'
                    : 'bg-slate-950/70 border-slate-700'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center text-lg bg-transparent border-2 ${getPlayerColor(index).border} ${getPlayerColor(index).glow}`}>
                    {getPlayerAvatar(index)}
                  </div>
                  <span className="font-bold text-white">{player.player_name}</span>
                  {player.id === currentPlayerId && (
                    <span className="text-xs bg-cyan-400 text-slate-950 px-2 py-1 rounded-full font-black tracking-wider">YOU</span>
                  )}
                </div>
                {index === 0 && (
                  <div className="flex items-center gap-2 text-orange-300">
                    <Crown className="w-5 h-5" />
                    <span className="font-bold text-sm uppercase tracking-[0.12em]">Host</span>
                  </div>
                )}
              </div>
            ))}
          </div>

          {players.length < 2 && (
            <div className="mt-6 p-4 bg-slate-950/70 border border-orange-400/35 rounded-xl text-center">
              <p className="text-orange-200">Waiting for at least 2 players to join...</p>
            </div>
          )}
        </div>

        {isHost ? (
          <button
            onClick={onStartGame}
            disabled={!canStart}
            className="w-full py-5 bg-gradient-to-r from-orange-400 to-orange-500 text-slate-950 font-black text-lg rounded-2xl shadow-[0_0_24px_rgba(251,146,60,0.45)] disabled:opacity-50 disabled:cursor-not-allowed transition-all transform hover:scale-[1.01] active:scale-95 uppercase tracking-[0.14em]"
          >
            {canStart ? 'Start Game' : 'Need 2-6 Players to Start'}
          </button>
        ) : (
          <div className="text-center p-4 neon-panel rounded-xl border border-cyan-400/20">
            <p className="text-cyan-100">Waiting for host to start the game...</p>
          </div>
        )}
      </div>
    </div>
  );
}
