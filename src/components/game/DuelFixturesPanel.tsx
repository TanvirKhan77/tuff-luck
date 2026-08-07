'use client';

import { memo } from 'react';
import { Trophy, Swords } from 'lucide-react';
import type { Player, GameRoom } from '@/src/lib/supabase';
import { getCurrentDuelPair, getPairKey } from '@/src/lib/gameLogic';
import { getPlayerColor, getPlayerAvatar } from '@/src/lib/playerConfig';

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
  phaseActions?: any[];
}

function DuelFixturesPanel({ fixtureRounds, currentDuelRoundIndex, playerById, resolvedPairKeys, room, latestDuelResult, phaseActions }: Props) {
  const activePair = getCurrentDuelPair(room.current_phase?.duel_pairs || [], room.current_phase?.pairs_resolved || []);
  const activePairKey = activePair ? getPairKey(activePair) : '';
  function findDuelResult(pair: string[]) {
    if (!phaseActions) return null;
    const pairKey = getPairKey(pair);
    return phaseActions.find((a: any) => a.type === 'duel_result' && getPairKey(a.pair || []) === pairKey) || null;
  }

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
                  const isLivePair = isCurrentRound && pairKey === activePairKey;
                  const duelResult = findDuelResult(pair);
                  const isDraw = duelResult?.winnerName === 'DRAW';
                  const winnerPlayer = isDraw ? null : duelResult?.winnerId ? playerById.get(duelResult.winnerId) : null;
                  const winnerIdx = winnerPlayer ? [...playerById.values()].findIndex(p => p.id === winnerPlayer.id) : -1;
                  const winnerColor = winnerIdx >= 0 ? getPlayerColor(winnerIdx) : null;
                  return (
                    <div key={`fixture-${roundIndex}-${pairIndex}`} className={`rounded-lg border px-2 py-1 ${isResolved ? 'border-emerald-300/30 bg-emerald-500/8' : isLivePair ? 'border-fuchsia-300/35 bg-fuchsia-500/8' : 'border-slate-700/50 bg-slate-900/50'}`}>
                      <div className="flex items-center justify-between gap-1">
                        <div className="text-white font-semibold text-[10px] truncate min-w-0">
                          {left?.player_name || '?'} <span className="text-slate-500">vs</span> {right?.player_name || '?'}
                        </div>
                        {isResolved && winnerColor ? (
                          <span className={`shrink-0 inline-flex items-center gap-1 text-[8px] font-black uppercase tracking-[0.14em] px-1.5 py-0.5 rounded-full ${winnerColor.bg} ${winnerColor.text} border ${winnerColor.border}`}>
                            <Trophy className="w-2.5 h-2.5" />
                            {duelResult?.winnerName || 'OK'}
                          </span>
                        ) : isResolved && isDraw ? (
                          <span className="shrink-0 inline-flex items-center gap-1 text-[8px] font-black uppercase tracking-[0.14em] px-1.5 py-0.5 rounded-full text-amber-100 bg-amber-500/20 border border-amber-300/35">
                            <Swords className="w-2.5 h-2.5" />
                            DRAW
                          </span>
                        ) : (
                          <span className={`shrink-0 text-[8px] font-black uppercase tracking-[0.14em] px-1.5 py-0.5 rounded-full ${isLivePair ? 'text-fuchsia-100 bg-fuchsia-500/20' : 'text-slate-300 bg-slate-800'}`}>{isLivePair ? 'Live' : '--'}</span>
                        )}
                      </div>
                      {isResolved && !isDraw && winnerPlayer && (
                        <div className="flex items-center gap-1 mt-0.5 text-[9px] text-emerald-200">
                          <Trophy className="w-2.5 h-2.5 text-emerald-300" />
                          <span>{winnerPlayer.player_name} wins</span>
                          {duelResult?.winnerGained != null && <span className="text-emerald-300">+${duelResult.winnerGained}</span>}
                          {duelResult?.winnerCard && <span className="text-slate-300">({duelResult.winnerCard})</span>}
                        </div>
                      )}
                      {isResolved && isDraw && (
                        <div className="flex items-center gap-1 mt-0.5 text-[9px] text-amber-200">
                          <Swords className="w-2.5 h-2.5 text-amber-300" />
                          <span>Tie</span>
                          {duelResult?.winnerCard && <span className="text-slate-300">({duelResult.winnerCard})</span>}
                        </div>
                      )}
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

export default memo(DuelFixturesPanel);
