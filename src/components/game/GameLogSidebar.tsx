'use client';

import { memo } from 'react';
import { ChevronRight, ChevronLeft, List } from 'lucide-react';
import type { Player } from '@/src/lib/supabase';

interface Props {
  phaseActions: any[];
  players: Player[];
  room: { code: string };
  getActionPhaseLabel: (action: any) => string;
  getActionSummary: (action: any) => string;
  collapsed: boolean;
  onToggle: () => void;
}

function GameLogSidebar({ phaseActions, players, room, getActionPhaseLabel, getActionSummary, collapsed, onToggle }: Props) {
  return (
    <>
      {/* Desktop rail; mobile keeps the full game width for play controls. */}
      <aside className="hidden xl:flex fixed right-0 top-0 h-full w-12 bg-slate-900/60 backdrop-blur-2xl border-l border-slate-800/30 flex-col z-40 items-center pt-4 shadow-[-10px_0_30px_rgba(0,0,0,0.5)]">
        <button onClick={onToggle} className="p-2 rounded-lg hover:bg-slate-700/60 text-cyan-300 transition-all" title="Expand Game Log">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div className="flex-1 flex items-center justify-center">
          <List className="w-4 h-4 text-slate-500 rotate-90" />
        </div>
      </aside>

      {/* Expanded panel - desktop only */}
      {!collapsed && (
      <aside className="hidden xl:flex fixed right-0 top-0 h-full w-80 bg-slate-900/40 backdrop-blur-2xl border-l border-slate-800/30 flex-col z-40 shadow-[-10px_0_30px_rgba(0,0,0,0.5)]">
      <div className="flex items-center justify-between p-4 border-b border-slate-700/30">
        <div className="min-w-0">
          <div className="text-sm font-bold text-cyan-300">Game Log</div>
          <div className="text-[9px] text-slate-500 font-semibold uppercase tracking-widest">Room: #{room.code}</div>
        </div>
        <button onClick={onToggle} className="p-1.5 rounded-lg hover:bg-slate-700/60 text-cyan-300 transition-all shrink-0" title="Collapse Game Log">
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-2">
        {phaseActions.length === 0 ? (
          <p className="text-xs text-slate-500">No actions yet.</p>
        ) : (
          [...phaseActions].slice(-8).reverse().map((action: any, idx: number) => (
            <div key={`${action.type}-${idx}`} className="min-w-0">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-cyan-300 shrink-0 shadow-[0_0_8px_#81ecff]" />
                <span className={`inline-block text-[8px] font-black px-1.5 py-0.5 rounded-full tracking-[0.08em] ${
                  getActionPhaseLabel(action) === 'GAME END' ? 'text-emerald-100 bg-emerald-500/25 border border-emerald-300/35' :
                  getActionPhaseLabel(action) === 'DUEL' ? 'text-fuchsia-100 bg-fuchsia-500/25 border border-fuchsia-300/35' :
                  getActionPhaseLabel(action) === 'TRANSACTION 2' ? 'text-cyan-100 bg-cyan-500/20 border border-cyan-300/35' :
                  'text-orange-100 bg-orange-500/20 border border-orange-300/35'
                }`}>{getActionPhaseLabel(action)}</span>
              </div>
              <p className="mt-1 pl-4 text-xs text-slate-300 leading-relaxed capitalize">
                <span className="text-cyan-200 font-bold">{players.find((p) => p.id === action.playerId)?.player_name || 'System'}</span>{' '}
                {getActionSummary(action)}
              </p>
            </div>
          ))
        )}
      </div>
    </aside>
      )}
    </>
  );
}

export default memo(GameLogSidebar);
