'use client';

import { LogOut, Copy, Check } from 'lucide-react';
import { useState } from 'react';
import type { GameRoom, Player } from '@/src/lib/supabase';

interface Props {
  room: GameRoom;
  currentPlayer: Player;
  isMyTurn: boolean;
  headerTurnLabel: string;
  getPhaseDisplay: () => string;
  winnerPlayerName: string | null;
  currentPhase: string;
  leftSidebarOpen?: boolean;
  rightSidebarOpen?: boolean;
  onExit: () => void;
}

export default function GameHeader({
  room, currentPlayer, isMyTurn, headerTurnLabel,
  getPhaseDisplay, winnerPlayerName, currentPhase,
  leftSidebarOpen = true, rightSidebarOpen = true, onExit
}: Props) {
  const [roomCodeCopied, setRoomCodeCopied] = useState(false);

  const copyRoomCode = async () => {
    await navigator.clipboard.writeText(room.code);
    setRoomCodeCopied(true);
    setTimeout(() => setRoomCodeCopied(false), 1500);
  };

  return (
    <div className={`fixed top-0 left-[48px] right-[48px] z-40 overflow-hidden ${
      leftSidebarOpen ? 'xl:left-[320px]' : ''
    } ${
      rightSidebarOpen ? 'xl:right-[320px]' : ''
    }`}>
      <div className="neon-panel rounded-none px-2 sm:px-3 md:px-4 py-1.5 sm:py-2 md:py-2.5 border-b border-cyan-400/20 relative h-full">
        <div className="absolute inset-0 bg-gradient-to-r from-cyan-400/10 via-transparent to-fuchsia-400/10"></div>
        <div className="relative z-10 flex items-center justify-between gap-2 sm:gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
              <h1 className="text-sm sm:text-base md:text-xl font-black text-cyan-300 uppercase tracking-[0.12em] leading-none shrink-0">Tuff Luck</h1>
              <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
                <div className="bg-cyan-400/10 border border-cyan-300/40 rounded-lg px-1.5 sm:px-2 py-0.5 sm:py-1">
                  <p className="text-cyan-200 font-bold text-[8px] sm:text-[10px] md:text-xs uppercase tracking-[0.14em] truncate max-w-[120px] sm:max-w-none">{getPhaseDisplay()}</p>
                </div>
                <div className={`rounded-lg px-1.5 sm:px-2 py-0.5 sm:py-1 border ${isMyTurn ? 'bg-cyan-500/15 border-cyan-300/45 text-cyan-100' : 'bg-amber-500/15 border-amber-300/45 text-amber-100'}`}>
                  <p className="font-bold text-[8px] sm:text-[10px] md:text-xs uppercase tracking-[0.12em] truncate max-w-[80px] sm:max-w-none">{headerTurnLabel}</p>
                </div>
              </div>
            </div>
            {room.status === 'finished' && winnerPlayerName && (
              <div className="mt-0.5 sm:mt-1 bg-orange-400/15 border border-orange-300/40 rounded-lg px-1.5 sm:px-2 py-0.5 sm:py-1 inline-block">
                <p className="text-orange-200 font-semibold text-[8px] sm:text-[10px] md:text-xs">Winner: {winnerPlayerName}</p>
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button onClick={onExit} className="inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-1 sm:py-1.5 bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 text-white rounded-lg border border-rose-200/40 shadow-[0_8px_20px_rgba(239,68,68,0.35)] transition-all" title="Exit Game">
              <LogOut className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline font-black text-[10px] sm:text-xs uppercase tracking-[0.12em]">Exit</span>
            </button>
            <div className="hidden sm:inline-flex items-center justify-between gap-1.5 bg-slate-950/70 px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-lg border border-cyan-300/35 shadow-lg">
              <span className="text-slate-300 text-[8px] sm:text-[10px] font-semibold uppercase tracking-[0.14em]">Room</span>
              <span className="text-[11px] sm:text-sm font-black text-orange-300 tracking-[0.2em]">{room.code}</span>
              <button onClick={copyRoomCode} className="p-1 hover:bg-cyan-400/20 rounded-md transition-all" title="Copy room code">
                {roomCodeCopied ? <Check className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-cyan-300" /> : <Copy className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
