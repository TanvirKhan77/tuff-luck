'use client';
import { useState } from 'react';
import { Copy, Check, CheckCircle2, Crown, RefreshCw, UserPlus, Users, X } from 'lucide-react';
import { GameJoinRequest, Player } from '@/src/lib/supabase';
import { getPlayerColor, getPlayerAvatar } from '@/src/lib/playerConfig';

interface WaitingRoomProps {
  roomCode: string;
  roomName: string;
  players: Player[];
  isHost: boolean;
  onStartGame: () => Promise<string | null>;
  currentPlayerId: string;
  joinRequests: GameJoinRequest[];
  onRespondToJoinRequest: (requestId: string, accept: boolean) => Promise<string | null>;
  onRefreshJoinRequests: () => Promise<void>;
}

export default function WaitingRoom({ roomCode, roomName, players, isHost, onStartGame, currentPlayerId, joinRequests, onRespondToJoinRequest, onRefreshJoinRequests }: WaitingRoomProps) {
  const [copied, setCopied] = useState(false);
  const [respondingTo, setRespondingTo] = useState<string | null>(null);
  const [refreshingRequests, setRefreshingRequests] = useState(false);
  const [startingGame, setStartingGame] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [startError, setStartError] = useState('');

  const copyRoomCode = () => {
    navigator.clipboard.writeText(roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const presentPlayers = players.filter((player) => player.is_active);
  const canStart = presentPlayers.length >= 2 && presentPlayers.length <= 6;

  const respondToRequest = async (requestId: string, accept: boolean) => {
    setRespondingTo(requestId);
    setRequestError('');
    const error = await onRespondToJoinRequest(requestId, accept);
    if (error) setRequestError(error);
    setRespondingTo(null);
  };

  const refreshRequests = async () => {
    setRefreshingRequests(true);
    setRequestError('');
    try {
      await onRefreshJoinRequests();
    } finally {
      setRefreshingRequests(false);
    }
  };

  const startGame = async () => {
    if (startingGame) return;
    setStartingGame(true);
    setStartError('');
    try {
      const error = await onStartGame();
      if (error) setStartError(error);
    } finally {
      setStartingGame(false);
    }
  };

  return (
    <div className="game-shell min-h-screen flex items-center justify-center p-4">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute top-1/3 -left-20 h-80 w-80 rounded-full bg-cyan-500/10 blur-3xl" />
        <div className="absolute bottom-10 -right-20 h-96 w-96 rounded-full bg-orange-500/10 blur-3xl" />
      </div>

      <div className="relative max-w-3xl w-full">
        <div className="text-center mb-8">
          <h1 className="text-5xl font-black text-cyan-300 mb-4 tracking-tight uppercase">Waiting Room</h1>
          <p className="mb-4 text-xl font-black text-white">{roomName}</p>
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

        {isHost && joinRequests.length > 0 && (
          <div className="neon-panel mb-6 rounded-3xl border border-emerald-400/25 p-6">
            <div className="mb-4 flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-emerald-300" />
              <h2 className="text-lg font-black uppercase tracking-[0.12em] text-emerald-100">Join requests ({joinRequests.length})</h2>
            </div>
            {requestError && (
              <div className="mb-4 rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm font-semibold text-red-200">{requestError}</div>
            )}
            <div className="space-y-3">
              {joinRequests.map((request) => (
                <div key={request.id} className="flex flex-col gap-3 rounded-xl border border-slate-700 bg-slate-950/70 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-black text-white">{request.player_name}</p>
                    <p className="mt-1 text-xs text-slate-500">Requested {new Date(request.requested_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => respondToRequest(request.id, false)}
                      disabled={respondingTo === request.id}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm font-bold text-red-200 hover:bg-red-500/20 disabled:opacity-50 sm:flex-none"
                    >
                      <X className="h-4 w-4" /> Decline
                    </button>
                    <button
                      onClick={() => respondToRequest(request.id, true)}
                      disabled={respondingTo === request.id || players.length >= 6}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-400 px-4 py-2 text-sm font-black text-slate-950 hover:bg-emerald-300 disabled:opacity-50 sm:flex-none"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Approve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="neon-panel rounded-3xl p-8 border border-cyan-400/25 mb-6">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xl font-bold text-cyan-100 flex items-center gap-2 uppercase tracking-[0.12em]">
              <Users className="w-6 h-6 text-cyan-300" />
              Players ({presentPlayers.length}/6)
            </h2>
            {isHost && (
              <button
                type="button"
                onClick={refreshRequests}
                disabled={refreshingRequests}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-3 py-2 text-xs font-bold uppercase tracking-[0.08em] text-emerald-200 transition-colors hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${refreshingRequests ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh requests</span>
              </button>
            )}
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
                  {!player.is_active && (
                    <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-amber-200">
                      Joining…
                    </span>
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

          {presentPlayers.length < 2 && (
            <div className="mt-6 p-4 bg-slate-950/70 border border-orange-400/35 rounded-xl text-center">
              <p className="text-orange-200">Waiting for at least 2 players to join...</p>
            </div>
          )}
        </div>

        {isHost ? (
          <div>
            {startError && (
              <div role="alert" className="mb-3 rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm font-semibold text-red-200">
                {startError}
              </div>
            )}
            <button
              onClick={startGame}
              disabled={!canStart || startingGame}
              className="w-full py-5 bg-gradient-to-r from-orange-400 to-orange-500 text-slate-950 font-black text-lg rounded-2xl shadow-[0_0_24px_rgba(251,146,60,0.45)] disabled:opacity-50 disabled:cursor-not-allowed transition-all transform hover:scale-[1.01] active:scale-95 uppercase tracking-[0.14em]"
            >
              {startingGame ? 'Dealing cards...' : canStart ? 'Start Game' : 'Need 2-6 Players to Start'}
            </button>
          </div>
        ) : (
          <div className="text-center p-4 neon-panel rounded-xl border border-cyan-400/20">
            <p className="text-cyan-100">Waiting for host to start the game...</p>
          </div>
        )}
      </div>
    </div>
  );
}
