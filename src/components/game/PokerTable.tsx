'use client';

import { Shield, TrendingUp } from 'lucide-react';
import type { Player } from '@/src/lib/supabase';
import { getUninsuredMoney } from '@/src/lib/gameLogic';
import { getPlayerColor, getPlayerAvatar } from '@/src/lib/playerConfig';

interface Props {
  activePlayers: Player[];
  currentPlayer: Player;
  players: Player[];
  viewportWidth: number;
  room: any;
  currentPhase: string;
  unresolvedInvestments: any[];
}

export default function PokerTable({ activePlayers, currentPlayer, players, viewportWidth, room, currentPhase, unresolvedInvestments }: Props) {
  return (
    <div className="relative flex-1 min-h-[220px] sm:min-h-[300px] md:min-h-[420px] lg:min-h-[460px] flex items-center justify-center w-full mt-1 md:mt-2 mb-2 md:mb-4">
      <div className="relative w-full max-w-5xl h-[200px] sm:h-[300px] md:h-[460px] lg:h-[520px] mx-auto">
        <div className="absolute inset-[-6px] sm:inset-[-10px] md:inset-[-12px] rounded-[90px] sm:rounded-[150px] md:rounded-[200px] lg:rounded-[213px] border-2 border-cyan-300/55 shadow-[0_0_28px_rgba(34,211,238,0.55),0_0_55px_rgba(56,189,248,0.35)] pointer-events-none" />
        {activePlayers.map((player, idx) => {
          const total = activePlayers.length;
          const currentIdx = activePlayers.findIndex(p => p.id === currentPlayer.id);
          const relativeIdx = (idx - currentIdx + total) % total;
          const angle = (relativeIdx / total) * 360 - 180;
          const baseRadius = viewportWidth < 480 ? 86 : viewportWidth < 640 ? 100 : viewportWidth < 768 ? 134 : viewportWidth < 1024 ? 200 : 248;
          const hMultiplier = viewportWidth < 480 ? 1.75 : viewportWidth < 640 ? 1.95 : viewportWidth < 768 ? 1.9 : 2.0;
          const radiusX = baseRadius * hMultiplier;
          const verticalShift = viewportWidth < 480 ? 20 : viewportWidth < 640 ? 25 : viewportWidth < 768 ? 30 : 50;
          const x = Math.sin((angle * Math.PI) / 180) * radiusX;
          const y = -Math.cos((angle * Math.PI) / 180) * baseRadius - Math.abs(Math.sin((angle * Math.PI) / 180)) * verticalShift;

          const investActions = unresolvedInvestments.filter((a) => a.targetId === player.id);
          const investmentsByInvestor: Record<string, number> = {};
          for (const action of investActions) investmentsByInvestor[action.playerId] = (investmentsByInvestor[action.playerId] || 0) + (action.amount || 0);
          const totalInvestedOnPlayer = Object.values(investmentsByInvestor).reduce((s, a) => s + a, 0);

          const color = getPlayerColor(idx);
          const avatar = getPlayerAvatar(idx);
          return (
            <div key={player.id} className="absolute transform -translate-x-1/2 -translate-y-1/2" style={{ left: `calc(50% + ${x}px)`, top: `calc(50% + ${y}px)` }}>
              <div className={`bg-slate-950/95 backdrop-blur-md rounded-lg sm:rounded-xl md:rounded-2xl p-1.5 sm:p-2 md:p-3 border shadow-2xl min-w-[110px] sm:min-w-[140px] md:min-w-[170px] ${player.id === currentPlayer.id ? 'border-cyan-300 shadow-cyan-400/30' : room.current_phase?.currentPlayerIndex === idx && currentPhase !== 'duel' ? 'border-orange-300 shadow-orange-300/30' : 'border-slate-700 shadow-slate-900/20'} hover:shadow-xl transition-all duration-300 transform md:hover:scale-105 relative overflow-hidden`}>
                <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent"></div>
                <div className="relative z-10">
                  <div className="flex items-center justify-between mb-1 sm:mb-2 gap-1">
                    <div className="flex items-center gap-1 sm:gap-2 min-w-0">
                      <div className={`w-5 h-5 xs:w-6 xs:h-6 sm:w-7 sm:h-7 md:w-8 md:h-8 rounded-full flex items-center justify-center font-black text-[9px] xs:text-[10px] sm:text-[11px] md:text-sm shrink-0 bg-transparent border-2 ${player.id === currentPlayer.id ? 'border-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.6)] text-cyan-100' : `${color.border} ${color.glow} text-white`}`}>{player.id === currentPlayer.id ? 'YOU' : avatar}</div>
                      <div className="min-w-0">
                        <div className="font-bold text-white text-[10px] xs:text-[11px] sm:text-xs md:text-sm leading-tight truncate max-w-[60px] xs:max-w-[70px] sm:max-w-[90px] md:max-w-[120px]">{player.player_name}</div>
                        {player.id === currentPlayer.id && <span className="text-[8px] xs:text-[9px] sm:text-[10px] text-cyan-100 font-semibold bg-cyan-400/25 px-1 py-0.5 rounded-full">YOU</span>}
                      </div>
                    </div>
                    <div className="flex flex-col items-end shrink-0">
                      <div className="text-[11px] xs:text-xs sm:text-sm md:text-base font-black text-orange-300 leading-tight">${player.money}</div>
                      <div className="text-[8px] xs:text-[9px] sm:text-[10px] md:text-xs text-slate-300 uppercase tracking-[0.12em]">{player.cards?.length || 0} cards</div>
                    </div>
                  </div>
                  <div className="hidden xs:block space-y-0.5 sm:space-y-1 text-[9px] xs:text-[10px] sm:text-[10px] md:text-xs">
                    {player.insurance_amount > 0 && (
                      <div className="flex items-center gap-1 bg-blue-500/10 border border-blue-500/30 rounded p-0.5 sm:p-1">
                        <Shield className="w-2 h-2 sm:w-3 sm:h-3 text-blue-400 shrink-0" />
                        <span className="text-blue-300 truncate">Sec: ${player.insurance_amount}</span>
                      </div>
                    )}
                    {totalInvestedOnPlayer > 0 && (
                      <div className="flex items-center gap-1 bg-green-500/10 border border-green-500/30 rounded p-0.5 sm:p-1">
                        <TrendingUp className="w-2 h-2 sm:w-3 sm:h-3 text-green-400 shrink-0" />
                        <span className="text-green-300 truncate">{Object.entries(investmentsByInvestor).map(([invId, amt]) => `${players.find(p => p.id === invId)?.player_name || '?'}: $${amt}`).join(', ')}</span>
                      </div>
                    )}
                    {player.invested_amount > 0 && (
                      <div className="flex items-center gap-1 bg-emerald-500/10 border border-emerald-500/30 rounded p-0.5 sm:p-1">
                        <TrendingUp className="w-2 h-2 sm:w-3 sm:h-3 text-emerald-400 shrink-0" />
                        <span className="text-emerald-300 truncate">My Inv: ${player.invested_amount}</span>
                      </div>
                    )}
                    {getUninsuredMoney(player) > 0 && (
                      <div className="bg-slate-700/50 border border-slate-600 rounded p-0.5 sm:p-1">
                        <span className="text-slate-300 truncate">Avail: ${getUninsuredMoney(player)}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
