'use client';

import { useEffect, useState } from 'react';
import { Crown, History, LogOut, RefreshCw, Trophy, Users, WalletCards } from 'lucide-react';
import { GameHistory, UserStats } from '@/src/lib/supabase';

interface GameLobbyProps {
  onCreateGame: (playerName: string) => void;
  onJoinGame: (playerName: string, roomCode: string) => void;
  joinError?: string;
  onClearJoinError: () => void;
  defaultPlayerName: string;
  userEmail: string;
  stats: UserStats | null;
  history: GameHistory[];
  accountLoading: boolean;
  onRefreshAccount: () => void;
  onSignOut: () => void;
}

export default function GameLobby({
  onCreateGame,
  onJoinGame,
  joinError,
  onClearJoinError,
  defaultPlayerName,
  userEmail,
  stats,
  history,
  accountLoading,
  onRefreshAccount,
  onSignOut,
}: GameLobbyProps) {
  const [playerName, setPlayerName] = useState(defaultPlayerName);
  const [roomCode, setRoomCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  useEffect(() => {
    if (!playerName && defaultPlayerName) setPlayerName(defaultPlayerName);
  }, [defaultPlayerName, playerName]);

  const handleCreate = () => {
    if (playerName.trim()) onCreateGame(playerName.trim());
  };

  const handleJoin = () => {
    if (playerName.trim() && roomCode.trim()) onJoinGame(playerName.trim(), roomCode.trim().toUpperCase());
  };

  const gamesPlayed = stats?.games_played ?? 0;
  const winRate = gamesPlayed ? Math.round(((stats?.wins ?? 0) / gamesPlayed) * 100) : 0;

  return (
    <div className="game-shell min-h-screen p-4 md:p-8">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-20 h-96 w-96 rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="absolute bottom-0 right-0 h-[30rem] w-[30rem] rounded-full bg-fuchsia-500/10 blur-3xl" />
      </div>

      <div className="relative mx-auto w-full max-w-6xl">
        <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-5xl font-black uppercase tracking-tight text-cyan-300 md:text-6xl">Tuff Luck</h1>
            <p className="mt-1 text-sm uppercase tracking-[0.2em] text-slate-300/90">Live Room Access</p>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-cyan-400/20 bg-slate-950/50 px-4 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-white">{defaultPlayerName || 'Player'}</p>
              <p className="truncate text-xs text-slate-400">{userEmail}</p>
            </div>
            <button
              onClick={onSignOut}
              title="Sign out"
              className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-red-300"
            >
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </header>

        <div className="grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
          <section className="neon-panel rounded-3xl border border-cyan-400/25 p-7 md:p-9">
            <div className="mb-6">
              <label className="mb-2 block text-xs font-bold uppercase tracking-[0.18em] text-cyan-200/90">
                Your table name
              </label>
              <input
                type="text"
                value={playerName}
                maxLength={30}
                onChange={(event) => {
                  setPlayerName(event.target.value);
                  if (joinError) onClearJoinError();
                }}
                placeholder="Enter your name"
                className="w-full rounded-xl border border-cyan-400/30 bg-slate-950/70 px-4 py-3 text-white outline-none transition-colors placeholder:text-slate-500 focus:border-cyan-300"
                onKeyDown={(event) => event.key === 'Enter' && !isJoining && handleCreate()}
              />
            </div>

            {!isJoining ? (
              <div className="space-y-3">
                <button
                  onClick={handleCreate}
                  disabled={!playerName.trim()}
                  className="w-full rounded-xl bg-gradient-to-r from-cyan-400 to-cyan-500 py-4 font-black uppercase tracking-[0.12em] text-slate-950 shadow-[0_0_24px_rgba(56,189,248,0.45)] transition-transform hover:scale-[1.01] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Create game
                </button>
                <button
                  onClick={() => setIsJoining(true)}
                  className="w-full rounded-xl border border-cyan-400/25 bg-slate-900/80 py-4 font-bold uppercase tracking-[0.12em] text-cyan-100 transition-colors hover:bg-slate-800"
                >
                  Join game
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="mb-2 block text-xs font-bold uppercase tracking-[0.18em] text-cyan-200/90">
                    Room code
                  </label>
                  <input
                    type="text"
                    value={roomCode}
                    onChange={(event) => {
                      setRoomCode(event.target.value.toUpperCase());
                      if (joinError) onClearJoinError();
                    }}
                    placeholder="Enter 6-digit code"
                    maxLength={6}
                    className="w-full rounded-xl border border-cyan-400/30 bg-slate-950/70 px-4 py-3 text-center text-xl font-black tracking-[0.35em] text-white outline-none placeholder:text-slate-500 focus:border-cyan-300"
                    onKeyDown={(event) => event.key === 'Enter' && handleJoin()}
                  />
                </div>
                {joinError && (
                  <div className="rounded-xl border border-red-500/70 bg-red-500/10 p-3">
                    <p className="font-bold tracking-wide text-red-300">Unable to join</p>
                    <p className="text-sm text-slate-300">{joinError}</p>
                  </div>
                )}
                <button
                  onClick={handleJoin}
                  disabled={!playerName.trim() || roomCode.length < 6}
                  className="w-full rounded-xl bg-gradient-to-r from-cyan-400 to-cyan-500 py-4 font-black uppercase tracking-[0.12em] text-slate-950 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Join game
                </button>
                <button
                  onClick={() => {
                    setIsJoining(false);
                    setRoomCode('');
                    onClearJoinError();
                  }}
                  className="w-full rounded-xl border border-cyan-400/25 bg-slate-900/80 py-3 font-semibold uppercase tracking-[0.1em] text-cyan-100"
                >
                  Back
                </button>
              </div>
            )}

            <div className="mt-7 flex items-start gap-3 rounded-2xl border border-cyan-400/15 bg-slate-950/35 p-5">
              <Users className="mt-0.5 h-5 w-5 flex-shrink-0 text-cyan-300" />
              <div className="text-xs text-slate-300">
                <p className="mb-2 font-semibold uppercase tracking-[0.12em] text-cyan-100">Game rules</p>
                <p>2-6 players, two transaction rounds, then a duel. Last player with money wins.</p>
              </div>
            </div>
          </section>

          <section className="neon-panel rounded-3xl border border-fuchsia-400/20 p-7 md:p-9">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-fuchsia-200">
                  Career
                </p>
                <h2 className="mt-1 text-2xl font-black text-white">
                  Player stats
                </h2>
              </div>
              <button
                onClick={onRefreshAccount}
                disabled={accountLoading}
                title="Refresh stats"
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-cyan-300 disabled:opacity-50"
              >
                <RefreshCw className={`h-5 w-5 ${accountLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <StatCard icon={<WalletCards className="h-5 w-5" />} label="Games" value={gamesPlayed} tone="cyan" />
              <StatCard icon={<Trophy className="h-5 w-5" />} label="Wins" value={stats?.wins ?? 0} tone="amber" />
              <StatCard icon={<Crown className="h-5 w-5" />} label="Win rate" value={`${winRate}%`} tone="fuchsia" />
              <StatCard icon={<History className="h-5 w-5" />} label="Best finish" value={`$${stats?.best_final_money ?? 0}`} tone="emerald" />
            </div>

            <div className="mt-7">
              <div className="mb-3 flex items-center gap-2">
                <History className="h-4 w-4 text-cyan-300" />
                <h3 className="text-sm font-black uppercase tracking-[0.14em] text-slate-200">Recent games</h3>
              </div>
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {!accountLoading && history.length === 0 && (
                  <div className="rounded-xl border border-dashed border-slate-700 p-5 text-center text-sm text-slate-500">
                    Your finished games will appear here.
                  </div>
                )}
                {history.map((game) => (
                  <div key={game.id} className="flex items-center justify-between rounded-xl border border-slate-700/70 bg-slate-950/55 p-3">
                    <div>
                      <p className="text-sm font-bold text-white">Room {game.room_code}</p>
                      <p className="text-xs text-slate-500">
                        {new Date(game.played_at).toLocaleDateString()} - {game.player_count} players
                      </p>
                    </div>
                    <div className="text-right">
                      <p className={`text-sm font-black ${game.is_winner ? 'text-amber-300' : 'text-slate-200'}`}>
                        {game.is_winner ? 'Winner' : `#${game.placement}`}
                      </p>
                      <p className="text-xs text-emerald-300">${game.final_money}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  tone: 'cyan' | 'amber' | 'fuchsia' | 'emerald';
}) {
  const colors = {
    cyan: 'border-cyan-400/25 bg-cyan-500/10 text-cyan-300',
    amber: 'border-amber-400/25 bg-amber-500/10 text-amber-300',
    fuchsia: 'border-fuchsia-400/25 bg-fuchsia-500/10 text-fuchsia-300',
    emerald: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300',
  }[tone];

  return (
    <div className={`rounded-2xl border p-4 ${colors}`}>
      <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
        {icon}
        {label}
      </div>
      <p className="text-2xl font-black text-white">{value}</p>
    </div>
  );
}
