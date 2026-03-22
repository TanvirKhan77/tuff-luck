import { useState } from 'react';
import { Users } from 'lucide-react';

interface GameLobbyProps {
  onCreateGame: (playerName: string) => void;
  onJoinGame: (playerName: string, roomCode: string) => void;
  joinError?: string;
  onClearJoinError: () => void;
  onEmailSignUp: (email: string, password: string) => void;
  onEmailSignIn: (email: string, password: string) => void;
  onSignOut: () => void;
  onResendConfirmation: (email: string) => void;
  authUser: any | null;
}

export default function GameLobby({ onCreateGame, onJoinGame, joinError, onClearJoinError, onEmailSignUp, onEmailSignIn, onSignOut, onResendConfirmation, authUser }: GameLobbyProps) {
  const [playerName, setPlayerName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);

  // Auth form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [lastAuthAttempt, setLastAuthAttempt] = useState<number>(0);
  const [showResendConfirmation, setShowResendConfirmation] = useState(false);

  const handleCreate = () => {
    if (playerName.trim()) {
      onCreateGame(playerName.trim());
    }
  };

  const handleJoin = () => {
    if (playerName.trim() && roomCode.trim()) {
      onJoinGame(playerName.trim(), roomCode.trim().toUpperCase());
    }
  };

  const handleEmailSignUp = async () => {
    const now = Date.now();
    if (now - lastAuthAttempt < 5000) {
      alert('Please wait a few seconds before trying again.');
      return;
    }

    setIsAuthLoading(true);
    setLastAuthAttempt(now);

    try {
      await onEmailSignUp(email, password);
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleEmailSignIn = async () => {
    const now = Date.now();
    if (now - lastAuthAttempt < 5000) {
      alert('Please wait a few seconds before trying again.');
      return;
    }

    setIsAuthLoading(true);
    setLastAuthAttempt(now);
    setShowResendConfirmation(false);

    try {
      await onEmailSignIn(email, password);
    } catch (error: any) {
      if (error?.message?.includes('Email not confirmed')) {
        setShowResendConfirmation(true);
      }
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (!email.trim()) {
      alert('Please enter your email address first.');
      return;
    }

    setIsAuthLoading(true);
    try {
      await onResendConfirmation(email);
      setShowResendConfirmation(false);
    } finally {
      setIsAuthLoading(false);
    }
  };

  void onSignOut;
  void authUser;
  void handleEmailSignUp;
  void handleEmailSignIn;
  void handleResendConfirmation;

  return (
    <div className="game-shell min-h-screen flex items-center justify-center p-4">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 -left-20 h-96 w-96 rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="absolute bottom-0 right-0 h-[30rem] w-[30rem] rounded-full bg-fuchsia-500/10 blur-3xl" />
      </div>

      <div className="relative max-w-xl w-full">
        <div className="text-center mb-8">
          <h1 className="text-6xl font-black text-cyan-300 mb-2 tracking-tight uppercase">Tuff Luck</h1>
          <p className="text-slate-300/90 text-base uppercase tracking-[0.2em]">Live Room Access</p>
        </div>

        <div className="neon-panel rounded-3xl p-8 md:p-10">
          <div className="mb-6">
            <label className="block text-xs font-bold text-cyan-200/90 mb-2 uppercase tracking-[0.18em]">YOUR NAME</label>
            <input
              type="text"
              value={playerName}
              onChange={(e) => {
                setPlayerName(e.target.value);
                if (joinError) {
                  onClearJoinError();
                }
              }}
              placeholder="Enter your name"
              className="w-full px-4 py-3 bg-slate-950/70 border border-cyan-400/30 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:border-cyan-300 transition-colors"
              onKeyDown={(e) => e.key === 'Enter' && !isJoining && handleCreate()}
            />
          </div>

          {!isJoining ? (
            <div className="space-y-3">
              <button
                onClick={handleCreate}
                disabled={!playerName.trim()}
                className="w-full py-4 bg-gradient-to-r from-cyan-400 to-cyan-500 text-slate-950 font-black rounded-xl shadow-[0_0_24px_rgba(56,189,248,0.45)] disabled:opacity-50 disabled:cursor-not-allowed transition-all transform hover:scale-[1.02] active:scale-95 uppercase tracking-[0.12em]"
              >
                CREATE GAME
              </button>
              <button
                onClick={() => setIsJoining(true)}
                className="w-full py-4 bg-slate-900/80 hover:bg-slate-800 text-cyan-100 font-bold rounded-xl transition-all border border-cyan-400/25 uppercase tracking-[0.12em]"
              >
                JOIN GAME
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-cyan-200/90 mb-2 uppercase tracking-[0.18em]">ROOM CODE</label>
                <input
                  type="text"
                  value={roomCode}
                  onChange={(e) => {
                    setRoomCode(e.target.value.toUpperCase());
                    if (joinError) {
                      onClearJoinError();
                    }
                  }}
                  placeholder="Enter 6-digit code"
                  maxLength={6}
                  className="w-full px-4 py-3 bg-slate-950/70 border border-cyan-400/30 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:border-cyan-300 transition-colors tracking-[0.35em] text-center text-xl font-black"
                  onKeyDown={(e) => e.key === 'Enter' && handleJoin()}
                />
              </div>

              {joinError && (
                <div className="p-3 bg-red-500/10 border border-red-500/70 rounded-xl">
                  <p className="text-red-300 font-bold tracking-wide">ROOM CLOSED</p>
                  <p className="text-slate-300 text-sm">{joinError}</p>
                </div>
              )}

              <div className="space-y-2">
                <button
                  onClick={handleJoin}
                  disabled={!playerName.trim() || !roomCode.trim() || roomCode.length < 6}
                  className="w-full py-4 bg-gradient-to-r from-cyan-400 to-cyan-500 text-slate-950 font-black rounded-xl shadow-[0_0_24px_rgba(56,189,248,0.45)] disabled:opacity-50 disabled:cursor-not-allowed transition-all transform hover:scale-[1.02] active:scale-95 uppercase tracking-[0.12em]"
                >
                  JOIN GAME
                </button>
                <button
                  onClick={() => {
                    setIsJoining(false);
                    setRoomCode('');
                  }}
                  className="w-full py-3 bg-slate-900/80 hover:bg-slate-800 text-cyan-100 font-semibold rounded-xl transition-all border border-cyan-400/25 uppercase tracking-[0.1em]"
                >
                  BACK
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-6 neon-panel rounded-2xl p-6 border border-cyan-400/15">
          <div className="flex items-start gap-3">
            <Users className="text-cyan-300 w-5 h-5 mt-0.5 flex-shrink-0" />
            <div className="text-sm text-slate-300 space-y-2">
              <p className="font-semibold text-cyan-100 uppercase tracking-[0.12em]">Game Rules</p>
              <ul className="space-y-1 text-xs">
                <li>- 2-6 players, starting with $200</li>
                <li>- 2 transaction rounds, then a duel</li>
                <li>- Use cards strategically to gain advantage</li>
                <li>- Last player with money wins</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
