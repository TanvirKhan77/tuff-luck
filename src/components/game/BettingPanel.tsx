'use client';

import { memo } from 'react';
import { TrendingUp } from 'lucide-react';
import type { Player } from '@/src/lib/supabase';

interface BettingSlot {
  player: Player;
  bets: any[];
  total: number;
}

interface Props {
  bettingSlots: BettingSlot[];
  totalOpenBets: number;
  upcomingDuelistIds: Set<string>;
  playerById: Map<string, Player>;
  upcomingDuelists: Player[];
}

function BettingPanel({ bettingSlots, totalOpenBets, upcomingDuelistIds, playerById, upcomingDuelists }: Props) {
  return (
    <div className="bg-slate-900/80 backdrop-blur-xl border border-emerald-300/20 rounded-xl sm:rounded-2xl p-2 sm:p-3 md:p-4 shadow-[0_0_24px_rgba(16,185,129,0.08)]">
      <div className="flex items-start justify-between gap-2 sm:gap-3 mb-2 sm:mb-3">
        <div className="min-w-0">
          <div className="text-[8px] sm:text-[10px] font-black uppercase tracking-[0.18em] text-emerald-300">Betting Board</div>
          <h3 className="text-white font-black text-sm sm:text-base md:text-lg">Wagers</h3>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[8px] sm:text-[10px] uppercase tracking-[0.14em] text-slate-400">Committed</div>
          <div className="text-emerald-200 font-black text-sm sm:text-base md:text-lg">${totalOpenBets}</div>
        </div>
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        {bettingSlots.some((s) => s.total > 0) ? bettingSlots.filter((s) => s.total > 0).map(({ player, bets, total }) => {
          const groupedBettors: Record<string, number> = {};
          for (const bet of bets) groupedBettors[bet.playerId] = (groupedBettors[bet.playerId] || 0) + (Number(bet.amount) || 0);
          return (
            <div key={`bet-${player.id}`} className={`rounded-lg sm:rounded-xl border px-2 sm:px-3 py-1.5 sm:py-2 ${upcomingDuelistIds.has(player.id) ? 'border-emerald-300/35 bg-emerald-500/10' : 'border-slate-700 bg-slate-950/45'}`}>
              <div className="flex items-center justify-between gap-1 sm:gap-2">
                <div className="min-w-0">
                  <div className="text-white font-bold text-[11px] sm:text-sm truncate">{player.player_name}</div>
                  <div className="text-[9px] sm:text-[11px] text-slate-400 mt-0.5 sm:mt-1 truncate">
                    {Object.entries(groupedBettors).map(([bettorId, amount]) => `${playerById.get(bettorId)?.player_name || 'Unknown'} $${amount}`).join('  •  ')}
                  </div>
                </div>
                <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                  <TrendingUp className="w-3 h-3 sm:w-4 sm:h-4 text-emerald-300" />
                  <span className="text-emerald-200 font-black text-[11px] sm:text-sm">${total}</span>
                </div>
              </div>
            </div>
          );
        }) : (
          <div className="rounded-lg sm:rounded-xl border border-dashed border-slate-700 bg-slate-950/40 px-2 sm:px-3 py-2 sm:py-4 text-slate-400 text-[11px] sm:text-sm">No open bets right now.</div>
        )}
      </div>

      {upcomingDuelists.length > 0 && (
        <div className="mt-2 sm:mt-3 text-[9px] sm:text-[11px] text-slate-300 bg-slate-950/50 border border-slate-700 rounded-lg sm:rounded-xl px-2 sm:px-3 py-1 sm:py-2">
          Upcoming: {upcomingDuelists.map((p) => p.player_name).join(', ')}
        </div>
      )}
    </div>
  );
}

export default memo(BettingPanel);
