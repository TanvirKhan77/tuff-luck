'use client';

import { Trophy } from 'lucide-react';
import type { Player, GameRoom } from '@/src/lib/supabase';
import { getPairKey } from '@/src/lib/gameLogic';

interface FixtureRound {
  roundIndex: number;
  pairs: string[][];
  skippedPlayers: Player[];
}

interface Props {
  fixtureRounds: FixtureRound[];
  currentDuelRoundIndex: number;
  playerById: Map<string, Player>;
  resolvedPairKeys: Set<string>;
  room: GameRoom;
  latestDuelResult: any;
}

export default function DuelFixturesPanel({ fixtureRounds, currentDuelRoundIndex, playerById, resolvedPairKeys, room, latestDuelResult }: Props) {
  return (
    <div className="bg-slate-900/60 backdrop-blur-xl border border-cyan-300/20 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-cyan-300/10">
        <div className="min-w-0">
          <div className="text-[9px] font-black uppercase tracking-[0.18em] text-cyan-300">Matchmaker Board</div>
          <div className="text-white font-bold text-xs">Duel Fixtures</div>
        </div>
        <div className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-cyan-300/25 bg-cyan-400/10 text-cyan-100 text-[9px] font-black uppercase tracking-[0.14em]">
          <Trophy className="w-3 h-3" />
          R{currentDuelRoundIndex + 1}/{Math.max(fixtureRounds.length, 1)}
        </div>
      </div>

      <div className="p-2 space-y-1.5">
        {fixtureRounds.length > 0 ? fixtureRounds.map(({ roundIndex, pairs, skippedPlayers }) => {
          const isCurrentRound = roundIndex === currentDuelRoundIndex;
          const isPastRound = roundIndex < currentDuelRoundIndex;
          return (
            <div key={`fixture-round-${roundIndex}`} className={`rounded-lg border px-2 py-1.5 ${isCurrentRound ? 'border-cyan-300/40 bg-cyan-400/8' : isPastRound ? 'border-emerald-300/20 bg-emerald-500/5' : 'border-slate-700/60 bg-slate-950/40'}`}>
              <div className="flex items-center justify-between gap-1 mb-1">
                <div className="text-[10px] font-black text-white uppercase tracking-[0.08em]">Round {roundIndex + 1}</div>
                <span className={`text-[8px] font-black uppercase tracking-[0.14em] px-1.5 py-0.5 rounded-full border ${isCurrentRound ? 'text-cyan-100 bg-cyan-500/20 border-cyan-300/35' : isPastRound ? 'text-emerald-100 bg-emerald-500/20 border-emerald-300/35' : 'text-slate-300 bg-slate-800 border-slate-600'}`}>{isCurrentRound ? 'Now' : isPastRound ? 'Done' : 'Next'}</span>
              </div>
              <div className="space-y-1">
                {pairs.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-2 py-1 text-slate-500 text-[10px]">No duel fixtures.</div>
                ) : pairs.map((pair, pairIndex) => {
                  const left = playerById.get(pair[0]);
                  const right = playerById.get(pair[1]);
                  const pairKey = getPairKey(pair);
                  const isResolved = resolvedPairKeys.has(pairKey);
                  const isLivePair = isCurrentRound && (room.current_phase?.duel_pairs || []).some((p: string[]) => getPairKey(p) === pairKey);
                  return (
                    <div key={`fixture-${roundIndex}-${pairIndex}`} className={`rounded-lg border px-2 py-1 ${isResolved ? 'border-emerald-300/30 bg-emerald-500/8' : isLivePair ? 'border-fuchsia-300/35 bg-fuchsia-500/8' : 'border-slate-700/50 bg-slate-900/50'}`}>
                      <div className="flex items-center justify-between gap-1">
                        <div className="text-white font-semibold text-[10px] truncate min-w-0">
                          {left?.player_name || '?'} <span className="text-slate-500">vs</span> {right?.player_name || '?'}
                        </div>
                        <span className={`shrink-0 text-[8px] font-black uppercase tracking-[0.14em] px-1.5 py-0.5 rounded-full ${isResolved ? 'text-emerald-100 bg-emerald-500/20' : isLivePair ? 'text-fuchsia-100 bg-fuchsia-500/20' : 'text-slate-300 bg-slate-800'}`}>{isResolved ? 'OK' : isLivePair ? 'Live' : '--'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {skippedPlayers.length > 0 && (
                <div className="mt-1 text-[9px] text-amber-200 bg-amber-500/10 border border-amber-300/20 rounded-lg px-2 py-1">Skip: {skippedPlayers.map(p => p.player_name).join(', ')}</div>
              )}
            </div>
          );
        }) : (
          <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/40 p-3 text-slate-400 text-[11px]">Duel fixtures appear once the game starts.</div>
        )}

        {latestDuelResult && (
          <div className="rounded-lg border border-fuchsia-300/20 bg-fuchsia-500/6 px-2 py-1.5 text-[10px] text-fuchsia-200">
            Last: {latestDuelResult.winnerName === 'DRAW' ? `${latestDuelResult.winnerCard} tied` : `${latestDuelResult.winnerName} beat ${latestDuelResult.loserName}`}
          </div>
        )}
      </div>
    </div>
  );
}
