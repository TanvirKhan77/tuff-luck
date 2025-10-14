import { useState } from 'react';
import { Users, Copy, Check } from 'lucide-react';

interface GameLobbyProps {
  onCreateGame: (playerName: string) => void;
  onJoinGame: (playerName: string, roomCode: string) => void;
}

export default function GameLobby({ onCreateGame, onJoinGame }: GameLobbyProps) {
  const [playerName, setPlayerName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);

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

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex items-center justify-center p-4">
      <div className="max-w-md w-full">
        <div className="text-center mb-8">
          <h1 className="text-6xl font-black text-white mb-2 tracking-tight">
            TUFF LUCK
          </h1>
          <p className="text-slate-400 text-lg">High Stakes. Higher Risks.</p>
        </div>

        <div className="bg-slate-800 rounded-2xl shadow-2xl p-8 border border-slate-700">
          <div className="mb-6">
            <label className="block text-sm font-semibold text-slate-300 mb-2">
              YOUR NAME
            </label>
            <input
              type="text"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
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
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  placeholder="Enter 6-digit code"
                  maxLength={6}
                  className="w-full px-4 py-3 bg-slate-900 border-2 border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 transition-colors tracking-widest text-center text-xl font-bold"
                  onKeyDown={(e) => e.key === 'Enter' && handleJoin()}
                />
              </div>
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
