'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Clock3, Crown, DoorOpen, History, LogOut, RefreshCw, Send, Trophy, Users, WalletCards, XCircle } from 'lucide-react';
import { AvailableRoom, GameHistory, GameJoinRequest, UserStats } from '@/src/lib/supabase';

interface GameLobbyProps {
  onCreateGame: (playerName: string, roomName: string) => Promise<void>;
  onJoinGame: (playerName: string, roomCode: string) => Promise<void>;
  onRequestJoin: (playerName: string, roomId: string) => Promise<string | null>;
  onEnterApprovedRoom: (requestId: string) => Promise<string | null>;
  joinError?: string;
  onClearJoinError: () => void;
  defaultPlayerName: string;
  userEmail: string;
  stats: UserStats | null;
  history: GameHistory[];
  accountLoading: boolean;
  onRefreshAccount: () => void;
  onSignOut: () => void;
  availableRooms: AvailableRoom[];
  joinRequests: GameJoinRequest[];
  roomsLoading: boolean;
  onRefreshRooms: () => void;
}

export default function GameLobby({
  onCreateGame,
  onJoinGame,
  onRequestJoin,
  onEnterApprovedRoom,
  joinError,
  onClearJoinError,
  defaultPlayerName,
  userEmail,
  stats,
  history,
  accountLoading,
  onRefreshAccount,
  onSignOut,
  availableRooms,
  joinRequests,
  roomsLoading,
  onRefreshRooms,
}: GameLobbyProps) {
  const [playerName, setPlayerName] = useState(defaultPlayerName);
  const [roomName, setRoomName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [requestingRoomId, setRequestingRoomId] = useState<string | null>(null);
  const [roomRequestFeedback, setRoomRequestFeedback] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (!playerName && defaultPlayerName) setPlayerName(defaultPlayerName);
  }, [defaultPlayerName, playerName]);

  useEffect(() => {
    if (!roomName && defaultPlayerName) setRoomName(`${defaultPlayerName}'s Room`);
  }, [defaultPlayerName, roomName]);

  const handleCreate = async () => {
    if (!playerName.trim() || !roomName.trim() || isCreating) return;
    setIsCreating(true);
    try {
      await onCreateGame(playerName.trim(), roomName.trim());
    } finally {
      setIsCreating(false);
    }
  };

  const handleJoin = () => {
    if (playerName.trim() && roomCode.trim()) {
      void onJoinGame(playerName.trim(), roomCode.trim().toUpperCase());
    }
  };

  const handleReenterOwnRoom = async (room: AvailableRoom) => {
    if (requestingRoomId || !playerName.trim()) return;
    setRequestingRoomId(room.id);
    onClearJoinError();
    try {
      await onJoinGame(playerName.trim(), room.code);
    } finally {
      setRequestingRoomId(null);
    }
  };

  const handleRequestJoin = async (roomId: string) => {
    if (!playerName.trim()) {
      setRoomRequestFeedback({ tone: 'error', message: 'Enter your player name before requesting to join.' });
      return;
    }
    setRequestingRoomId(roomId);
    setRoomRequestFeedback(null);
    const error = await onRequestJoin(playerName.trim(), roomId);
    setRoomRequestFeedback(error
      ? { tone: 'error', message: error }
      : { tone: 'success', message: 'Request sent. The host can now approve you.' });
    setRequestingRoomId(null);
  };

  const handleEnterApprovedRoom = async (requestId: string) => {
    setRequestingRoomId(requestId);
    setRoomRequestFeedback(null);
    const error = await onEnterApprovedRoom(requestId);
    if (error) setRoomRequestFeedback({ tone: 'error', message: error });
    setRequestingRoomId(null);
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
                Your player name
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
                onKeyDown={(event) => event.key === 'Enter' && !isJoining && roomName.trim() && handleCreate()}
              />
            </div>

            {!isJoining ? (
              <div className="space-y-3">
                <div className="pb-2">
                  <label className="mb-2 block text-xs font-bold uppercase tracking-[0.18em] text-cyan-200/90">
                    Room name
                  </label>
                  <input
                    type="text"
                    value={roomName}
                    maxLength={40}
                    onChange={(event) => {
                      setRoomName(event.target.value);
                      if (joinError) onClearJoinError();
                    }}
                    placeholder="Give your room a name"
                    className="w-full rounded-xl border border-cyan-400/30 bg-slate-950/70 px-4 py-3 text-white outline-none transition-colors placeholder:text-slate-500 focus:border-cyan-300"
                    onKeyDown={(event) => event.key === 'Enter' && handleCreate()}
                  />
                </div>
                {joinError && (
                  <div role="alert" className="rounded-xl border border-red-500/70 bg-red-500/10 p-3">
                    <p className="font-bold tracking-wide text-red-300">Unable to create room</p>
                    <p className="text-sm text-slate-300">{joinError}</p>
                  </div>
                )}
                <button
                  onClick={handleCreate}
                  disabled={!playerName.trim() || !roomName.trim() || isCreating}
                  className="w-full rounded-xl bg-gradient-to-r from-cyan-400 to-cyan-500 py-4 font-black uppercase tracking-[0.12em] text-slate-950 shadow-[0_0_24px_rgba(56,189,248,0.45)] transition-transform hover:scale-[1.01] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isCreating ? 'Creating room...' : 'Create game'}
                </button>
                <button
                  onClick={() => {
                    setIsJoining(true);
                    onClearJoinError();
                  }}
                  disabled={isCreating}
                  className="w-full rounded-xl border border-cyan-400/25 bg-slate-900/80 py-4 font-bold uppercase tracking-[0.12em] text-cyan-100 transition-colors hover:bg-slate-800"
                >
                  Join with room code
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
                  Join with code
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
                <p>2-6 players, two transaction passes, then a duel. Highest eligible stack after the final duel wins.</p>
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

        <section className="neon-panel mt-6 rounded-3xl border border-emerald-400/20 p-6 md:p-8">
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">Public lobby</p>
              <h2 className="mt-1 text-2xl font-black text-white">Rooms waiting for players</h2>
              <p className="mt-1 text-sm text-slate-400">Choose a room and ask its host to let you in.</p>
            </div>
            <button
              onClick={onRefreshRooms}
              disabled={roomsLoading}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-4 py-2.5 text-sm font-bold text-emerald-200 hover:bg-emerald-500/15 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${roomsLoading ? 'animate-spin' : ''}`} />
              Refresh rooms
            </button>
          </div>

          {roomRequestFeedback && (
            <div className={`mb-5 rounded-xl border p-3 text-sm font-semibold ${roomRequestFeedback.tone === 'success' ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200' : 'border-red-400/35 bg-red-500/10 text-red-200'}`}>
              {roomRequestFeedback.message}
            </div>
          )}

          {joinRequests.length > 0 && (
            <div className="mb-6">
              <h3 className="mb-3 text-xs font-black uppercase tracking-[0.16em] text-slate-300">Your join requests</h3>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {joinRequests.map((request) => (
                  <div key={request.id} className="rounded-2xl border border-slate-700/80 bg-slate-950/60 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-black text-white">{request.room_name || 'Game room'}</p>
                        <p className="mt-1 text-xs uppercase tracking-[0.12em] text-slate-500">Code {request.room_code || '------'}</p>
                      </div>
                      <RequestStatus status={request.status} />
                    </div>
                    {request.status === 'approved' && (
                      <button
                        onClick={() => handleEnterApprovedRoom(request.id)}
                        disabled={requestingRoomId === request.id}
                        className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-3 py-2.5 text-sm font-black uppercase tracking-[0.1em] text-slate-950 disabled:opacity-50"
                      >
                        <DoorOpen className="h-4 w-4" />
                        {requestingRoomId === request.id ? 'Entering...' : 'Enter room'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {roomsLoading && availableRooms.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-700 p-8 text-center text-slate-400">Loading rooms...</div>
          ) : availableRooms.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-700 p-8 text-center">
              <Users className="mx-auto mb-3 h-7 w-7 text-slate-600" />
              <p className="font-bold text-slate-300">No other public rooms are waiting right now.</p>
              <p className="mt-1 text-sm text-slate-500">Create one above or refresh in a moment.</p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {availableRooms.map((room) => {
                const request = joinRequests.find((entry) => entry.game_room_id === room.id);
                const isFull = room.player_count >= 6;
                const isBusy = requestingRoomId === room.id || requestingRoomId === request?.id;
                const isOwnRoom = Boolean(room.belongs_to_current_user);
                return (
                  <article key={room.id} className="rounded-2xl border border-emerald-400/15 bg-slate-950/65 p-5 shadow-[0_12px_30px_rgba(2,6,23,0.3)]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate text-lg font-black text-white">{room.room_name}</h3>
                        <p className="mt-1 text-sm text-slate-400">
                          {isOwnRoom ? 'Your active room' : `Hosted by ${room.host_name}`}
                        </p>
                      </div>
                      <span className="rounded-full border border-cyan-400/20 bg-cyan-500/10 px-2.5 py-1 text-xs font-bold text-cyan-200">
                        {room.player_count}/6
                      </span>
                    </div>
                    <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
                      <span className="font-bold uppercase tracking-[0.12em]">Room {room.code}</span>
                      <span>{isFull ? 'Full' : 'Waiting'}</span>
                    </div>
                    <button
                      onClick={() => {
                        if (isOwnRoom) {
                          void handleReenterOwnRoom(room);
                        } else if (request?.status === 'approved') {
                          void handleEnterApprovedRoom(request.id);
                        } else {
                          void handleRequestJoin(room.id);
                        }
                      }}
                      disabled={isBusy || (!isOwnRoom && (isFull || request?.status === 'pending'))}
                      className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-3 text-sm font-black uppercase tracking-[0.1em] text-emerald-200 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isOwnRoom || request?.status === 'approved' ? <DoorOpen className="h-4 w-4" /> : request?.status === 'pending' ? <Clock3 className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                      {isBusy
                        ? 'Please wait...'
                        : isOwnRoom
                          ? 'Re-enter your room'
                          : request?.status === 'approved'
                            ? 'Enter room'
                            : request?.status === 'pending'
                              ? 'Request pending'
                              : request?.status === 'rejected'
                                ? 'Request again'
                                : 'Request to join'}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function RequestStatus({ status }: { status: GameJoinRequest['status'] }) {
  if (status === 'approved') {
    return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-1 text-xs font-bold text-emerald-300"><CheckCircle2 className="h-3.5 w-3.5" />Approved</span>;
  }
  if (status === 'rejected') {
    return <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-1 text-xs font-bold text-red-300"><XCircle className="h-3.5 w-3.5" />Declined</span>;
  }
  return <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-1 text-xs font-bold text-amber-300"><Clock3 className="h-3.5 w-3.5" />Pending</span>;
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
