'use client';

import { memo } from 'react';
import { Shield, TrendingUp } from 'lucide-react';
import type { Player } from '@/src/lib/supabase';
import { getUninsuredMoney } from '@/src/lib/gameLogic';
import { getPlayerColor, getPlayerAvatar } from '@/src/lib/playerConfig';

interface Props {
  activePlayers: Player[];
  currentPlayer: Player;
  players: Player[];
  room: any;
  currentPhase: string;
  unresolvedInvestments: any[];
}

function PokerTable({ activePlayers, currentPlayer, players, room, currentPhase, unresolvedInvestments }: Props) {
  const currentIdx = Math.max(activePlayers.findIndex((player) => player.id === currentPlayer.id), 0);

  const seats = activePlayers.map((player, index) => {
    const investActions = unresolvedInvestments.filter((action) => action.targetId === player.id);
    const investmentsByInvestor: Record<string, number> = {};
    for (const action of investActions) {
      investmentsByInvestor[action.playerId] = (investmentsByInvestor[action.playerId] || 0) + (Number(action.amount) || 0);
    }

    const totalInvestedOnPlayer = Object.values(investmentsByInvestor).reduce((sum, amount) => sum + amount, 0);
    const stableIndex = player.player_index ?? index;
    const investmentSummary = Object.entries(investmentsByInvestor)
      .map(([investorId, amount]) => `${players.find((candidate) => candidate.id === investorId)?.player_name || 'Unknown'}: $${amount}`)
      .join(', ');

    return {
      player,
      index,
      color: getPlayerColor(stableIndex),
      avatar: getPlayerAvatar(stableIndex),
      totalInvestedOnPlayer,
      investmentSummary,
      isCurrent: player.id === currentPlayer.id,
      isTurn: (room.current_phase?.currentPlayerId
        ? room.current_phase.currentPlayerId === player.id
        : room.current_phase?.currentPlayerIndex === index) && currentPhase !== 'duel' && currentPhase !== 'finished',
    };
  });

  const renderPlayerCard = (seat: typeof seats[number], compact: boolean) => {
    const { player, color, avatar, totalInvestedOnPlayer, investmentSummary, isCurrent, isTurn } = seat;
    const uninsuredMoney = Math.max(getUninsuredMoney(player), 0);

    return (
      <div
        role="listitem"
        aria-label={`${player.player_name}, $${player.money}, ${player.cards?.length || 0} cards${isTurn ? ', current turn' : ''}${isCurrent ? ', you' : ''}`}
        className={`relative min-w-0 overflow-hidden border bg-slate-950/95 shadow-2xl backdrop-blur-md transition-shadow duration-300 ${
          compact ? 'w-full rounded-xl p-2 sm:p-2.5' : 'w-36 rounded-2xl p-2.5 2xl:w-40 2xl:p-3'
        } ${
          isCurrent
            ? 'border-cyan-300 shadow-cyan-400/30'
            : isTurn
              ? 'border-orange-300 shadow-orange-300/30'
              : 'border-slate-700 shadow-slate-900/20'
        }`}
      >
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/5 to-transparent" />
        <div className="relative z-10 min-w-0">
          <div className="flex min-w-0 items-start justify-between gap-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 bg-transparent text-xs font-black ${isCurrent ? 'border-cyan-300 text-cyan-100 shadow-[0_0_10px_rgba(34,211,238,0.6)]' : `${color.border} ${color.glow} text-white`}`} aria-hidden="true">
                {avatar}
              </div>
              <div className="min-w-0">
                <div className="truncate text-[11px] font-bold leading-tight text-white sm:text-xs 2xl:text-sm" title={player.player_name}>{player.player_name}</div>
                <div className="mt-0.5 flex flex-wrap gap-1">
                  {isCurrent && <span className="rounded-full bg-cyan-400/20 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-cyan-100">You</span>}
                  {isTurn && <span className="rounded-full bg-orange-400/20 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-orange-100">Turn</span>}
                </div>
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-xs font-black leading-tight text-orange-300 sm:text-sm 2xl:text-base">${player.money}</div>
              <div className="whitespace-nowrap text-[9px] uppercase tracking-[0.08em] text-slate-300 sm:text-[10px]">{player.cards?.length || 0} cards</div>
            </div>
          </div>

          <div className="mt-1.5 space-y-1 text-[9px] sm:text-[10px]">
            <div className="flex w-full min-w-0 items-center gap-1 rounded border border-blue-500/30 bg-blue-500/10 px-1.5 py-1" title={`Secured $${player.insurance_amount}`}>
              <Shield className="h-3 w-3 shrink-0 text-blue-400" />
              <span className="whitespace-nowrap text-blue-300">Secured ${player.insurance_amount}</span>
            </div>
            <div className="w-full min-w-0 whitespace-nowrap rounded border border-slate-600 bg-slate-700/40 px-1.5 py-1 text-slate-300" title={`Available $${uninsuredMoney}`}>
              Available ${uninsuredMoney}
            </div>
            {(totalInvestedOnPlayer > 0 || player.invested_amount > 0) && (
              <div className="grid grid-cols-1 gap-1">
                {totalInvestedOnPlayer > 0 && (
                  <div className="flex min-w-0 items-center gap-1 rounded border border-green-500/30 bg-green-500/10 px-1.5 py-1" title={investmentSummary}>
                    <TrendingUp className="h-3 w-3 shrink-0 text-green-400" />
                    <span className="truncate text-green-300">Backed ${totalInvestedOnPlayer}</span>
                  </div>
                )}
                {player.invested_amount > 0 && (
                  <div className="flex min-w-0 items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-1">
                    <TrendingUp className="h-3 w-3 shrink-0 text-emerald-400" />
                    <span className="truncate text-emerald-300">My bets ${player.invested_amount}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="relative flex min-h-0 w-full flex-1 items-center justify-center py-2 md:py-3">
      <div className="w-full xl:hidden">
        <div className="table-felt-board overflow-hidden rounded-3xl border border-cyan-300/45 p-2 shadow-[0_0_28px_rgba(34,211,238,0.28)] sm:p-3">
          <div role="list" aria-label="Players at the table" className="relative z-10 grid grid-cols-1 gap-2 xs:grid-cols-2 lg:grid-cols-3">
            {seats.map((seat) => <div key={seat.player.id} className="min-w-0">{renderPlayerCard(seat, true)}</div>)}
          </div>
        </div>
      </div>

      <div className="hidden min-h-[360px] w-full items-center justify-center xl:flex">
        <div className="table-felt-board relative h-[clamp(360px,52vh,520px)] w-full max-w-7xl rounded-[38%] border border-cyan-300/35 shadow-[inset_0_0_70px_rgba(0,0,0,0.38),0_0_35px_rgba(34,211,238,0.3)]">
          <div className="pointer-events-none absolute inset-[4%] rounded-[40%] border-2 border-cyan-300/50 shadow-[0_0_28px_rgba(34,211,238,0.45)]" />
          <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-200/20 bg-slate-950/25 px-5 py-3 text-center backdrop-blur-sm">
            <div className="text-[9px] font-black uppercase tracking-[0.2em] text-cyan-200/80">Tuff Luck</div>
            <div className="mt-0.5 text-xs font-bold capitalize text-slate-200">{currentPhase.split('_').join(' ')}</div>
          </div>

          <div role="list" aria-label="Players seated around the table" className="absolute inset-0 z-20">
            {seats.map((seat, index) => {
              const total = Math.max(seats.length, 1);
              const relativeIndex = (index - currentIdx + total) % total;
              const angle = (relativeIndex / total) * 360 - 180;
              const radiusScale = total === 1 ? 0 : 1;
              const xPercent = Math.sin((angle * Math.PI) / 180) * 36 * radiusScale;
              const yPercent = -Math.cos((angle * Math.PI) / 180) * 30 * radiusScale;

              return (
                <div
                  key={seat.player.id}
                  className="absolute -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${50 + xPercent}%`, top: `${50 + yPercent}%` }}
                >
                  {renderPlayerCard(seat, false)}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(PokerTable);
