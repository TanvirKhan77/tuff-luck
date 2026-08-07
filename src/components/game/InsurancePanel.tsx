'use client';

import { memo } from 'react';
import { Shield } from 'lucide-react';
import type { Player } from '@/src/lib/supabase';
import { getUninsuredMoney } from '@/src/lib/gameLogic';

interface Props {
  players: Player[];
  insuredTotal: number;
}

function InsurancePanel({ players, insuredTotal }: Props) {
  return (
    <div className="xl:col-span-5 grid grid-cols-1 gap-2 sm:gap-3 md:gap-4">
      <div className="bg-slate-900/80 backdrop-blur-xl border border-blue-300/20 rounded-xl sm:rounded-2xl p-2 sm:p-3 md:p-4 shadow-[0_0_24px_rgba(59,130,246,0.1)]">
        <div className="flex items-start justify-between gap-2 sm:gap-3 mb-2 sm:mb-3">
          <div className="min-w-0">
            <div className="text-[8px] sm:text-[10px] font-black uppercase tracking-[0.18em] text-blue-300">Banker Board</div>
            <h3 className="text-white font-black text-sm sm:text-base md:text-lg">Insurance</h3>
          </div>
          <div className="text-right shrink-0">
            <div className="text-[8px] sm:text-[10px] uppercase tracking-[0.14em] text-slate-400">Secured</div>
            <div className="text-blue-200 font-black text-sm sm:text-base md:text-lg">${insuredTotal}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2">
          {players.map((player) => (
            <div key={`insurance-${player.id}`} className={`rounded-lg sm:rounded-xl border px-2 sm:px-3 py-1.5 sm:py-2 ${player.insurance_amount > 0 ? 'border-blue-300/35 bg-blue-500/10' : 'border-slate-700 bg-slate-950/45'}`}>
              <div className="flex items-center justify-between gap-1 sm:gap-2">
                <div className="min-w-0">
                  <div className="text-white font-bold text-[11px] sm:text-sm truncate">{player.player_name}</div>
                  <div className="text-[9px] sm:text-[11px] text-slate-400 truncate">Uninsured: ${Math.max(getUninsuredMoney(player), 0)}</div>
                </div>
                <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                  <Shield className={`w-3 h-3 sm:w-4 sm:h-4 ${player.insurance_amount > 0 ? 'text-blue-300' : 'text-slate-600'}`} />
                  <span className={`font-black text-[11px] sm:text-sm ${player.insurance_amount > 0 ? 'text-blue-200' : 'text-slate-500'}`}>${player.insurance_amount || 0}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default memo(InsurancePanel);
