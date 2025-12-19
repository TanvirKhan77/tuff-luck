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
    if (now - lastAuthAttempt < 5000) { // 5 second cooldown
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
    if (now - lastAuthAttempt < 5000) { // 5 second cooldown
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

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex items-center justify-center p-4">
      <div className="max-w-md w-full">
        <div className="text-center mb-8">
          <h1 className="text-6xl font-black text-white mb-2 tracking-tight">
            TUFF LUCK
          </h1>
          <p className="text-slate-400 text-lg">High Stakes. Higher Risks.</p>
        </div>

        {/* Auth section */}
        {/* <div className="bg-slate-800 rounded-2xl shadow-2xl p-6 border border-slate-700 mb-6 space-y-3">
          {authUser ? (
            <div className="flex items-center justify-between">
              <div className="text-sm">
                <div className="text-white font-bold">Signed in</div>
                <div className="text-slate-400">{authUser.email || 'Account'}</div>
              </div>
              <button
                onClick={onSignOut}
                className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white font-semibold rounded-lg transition-all"
              >
                SIGN OUT
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !isAuthLoading && handleEmailSignIn()}
                  placeholder="Email"
                  className="w-full px-4 py-2 bg-slate-900 border-2 border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 transition-colors"
                />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !isAuthLoading && handleEmailSignIn()}
                  placeholder="Password"
                  className="w-full px-4 py-2 bg-slate-900 border-2 border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 transition-colors"
                />
                <div className="flex gap-2">
                  <button
                    onClick={handleEmailSignUp}
                    disabled={isAuthLoading || !email.trim() || !password.trim()}
                    className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-lg transition-all"
                  >
                    {isAuthLoading ? 'SIGNING UP...' : 'SIGN UP'}
                  </button>
                  <button
                    onClick={handleEmailSignIn}
                    disabled={isAuthLoading || !email.trim() || !password.trim()}
                    className="flex-1 py-2 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-lg transition-all"
                  >
                    {isAuthLoading ? 'SIGNING IN...' : 'SIGN IN'}
                  </button>
                </div>
                
                {showResendConfirmation && (
                  <div className="mt-3 p-3 bg-amber-500/10 border border-amber-500 rounded-lg">
                    <p className="text-amber-400 text-sm font-bold mb-2">EMAIL NOT CONFIRMED</p>
                    <p className="text-slate-300 text-xs mb-2">Check your email for a confirmation link, or click below to resend it.</p>
                    <button
                      onClick={handleResendConfirmation}
                      disabled={isAuthLoading}
                      className="w-full py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-lg transition-all text-sm"
                    >
                      {isAuthLoading ? 'SENDING...' : 'RESEND CONFIRMATION EMAIL'}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div> */}

          <div className="bg-slate-800 rounded-2xl shadow-2xl p-8 border border-slate-700">
            <div className="mb-6">
              <label className="block text-sm font-semibold text-slate-300 mb-2">
                YOUR NAME
              </label>
              <input
                type="text"
                value={playerName}
                onChange={(e) => {
                  setPlayerName(e.target.value);
                  // Clear join error when user starts typing
                  if (joinError) {
                    onClearJoinError();
                  }
                }}
                placeholder="Enter your name"
                className="w-full px-4 py-3 bg-slate-900 border-2 border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 transition-colors"
                onKeyDown={(e) => e.key === 'Enter' && !isJoining && handleCreate()}
              />
            </div>

            {!isJoining ? (
              <div className="space-y-3">
                <button
                  onClick={handleCreate}
                  disabled={!playerName.trim()}
                  className="w-full py-4 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-bold rounded-lg shadow-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all transform hover:scale-105 active:scale-95"
                >
                  CREATE GAME
                </button>
                <button
                  onClick={() => setIsJoining(true)}
                  className="w-full py-4 bg-slate-700 hover:bg-slate-600 text-white font-bold rounded-lg transition-all"
                >
                  JOIN GAME
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-300 mb-2">
                    ROOM CODE
                  </label>
                  <input
                    type="text"
                    value={roomCode}
                    onChange={(e) => {
                      setRoomCode(e.target.value.toUpperCase());
                      // Clear join error when user starts typing
                      if (joinError) {
                        onClearJoinError();
                      }
                    }}
                    placeholder="Enter 6-digit code"
                    maxLength={6}
                    className="w-full px-4 py-3 bg-slate-900 border-2 border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 transition-colors tracking-widest text-center text-xl font-bold"
                    onKeyDown={(e) => e.key === 'Enter' && handleJoin()}
                  />
                </div>

                {joinError && (
                  <div className="p-3 bg-red-500/10 border border-red-500 rounded-lg">
                    <p className="text-red-400 font-bold">ROOM CLOSED</p>
                    <p className="text-slate-300 text-sm">{joinError}</p>
                  </div>
                )}

                <div className="space-y-2">
                  <button
                    onClick={handleJoin}
                    disabled={!playerName.trim() || !roomCode.trim() || roomCode.length < 6}
                    className="w-full py-4 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-bold rounded-lg shadow-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all transform hover:scale-105 active:scale-95"
                  >
                    JOIN GAME
                  </button>
                  <button
                    onClick={() => {
                      setIsJoining(false);
                      setRoomCode('');
                    }}
                    className="w-full py-3 bg-slate-700 hover:bg-slate-600 text-white font-semibold rounded-lg transition-all"
                  >
                    BACK
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 bg-slate-800/50 rounded-xl p-6 border border-slate-700">
            <div className="flex items-start gap-3">
              <Users className="text-emerald-500 w-5 h-5 mt-0.5 flex-shrink-0" />
              <div className="text-sm text-slate-300 space-y-2">
                <p className="font-semibold text-white">GAME RULES:</p>
                <ul className="space-y-1 text-xs">
                  <li>• 2-6 players, starting with $200</li>
                  <li>• 2 transaction rounds, then a duel</li>
                  <li>• Use cards strategically to gain advantage</li>
                  <li>• Last player with money wins</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
  );
}

