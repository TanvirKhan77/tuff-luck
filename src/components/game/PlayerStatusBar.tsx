'use client';

import { memo } from 'react';
import type { Player } from '@/src/lib/supabase';
import { getPlayerColor, getPlayerAvatar } from '@/src/lib/playerConfig';

interface PlayerStatus {
  id: string;
  name: string;
  index: number;
  status: 'turn' | 'dueling' | 'responding' | 'waiting' | 'idle';
  label: string;
}

interface Props {
  players: Player[];
  currentPlayer: Player | null;
  currentPhase: string;
  isMyTurn: boolean;
  currentTurnPlayer: Player | undefined;
  phaseActions: any[];
  duelPairs: string[][];
}

function getPlayerStatuses({
  players, currentPlayer, currentPhase, isMyTurn, currentTurnPlayer, phaseActions, duelPairs
}: Props): PlayerStatus[] {
  const nonEliminated = players.filter(p => p.is_active);
  const totalPlayers = nonEliminated.length;

  return nonEliminated.map(player => {
    const isCurrent = player.id === currentPlayer?.id;
    const isTurn = player.id === currentTurnPlayer?.id;

    if (currentPhase === 'duel') {
      const inDuelPair = duelPairs.some(pair => pair.includes(player.id));
      const hasSubmitted = phaseActions.some(
        (a: any) => a.type === 'duel_card' && a.playerId === player.id
      );

      if (inDuelPair) {
        return {
          id: player.id, name: player.player_name, index: player.player_index ?? 0,
          status: hasSubmitted ? 'waiting' as const : 'dueling' as const,
          label: hasSubmitted ? 'Card played' : 'Choosing card',
        };
      }
      return {
        id: player.id, name: player.player_name, index: player.player_index ?? 0,
        status: 'idle' as const, label: 'Spectating',
      };
    }

    if (currentPhase === 'transaction_1' || currentPhase === 'transaction_2') {
      if (isTurn) {
        return {
          id: player.id, name: player.player_name, index: player.player_index ?? 0,
          status: 'turn' as const, label: isCurrent ? 'Your turn' : 'Taking turn',
        };
      }

      const needsResponse = phaseActions.some((a: any) => {
        if (a.type === 'tax' && a.playerId !== player.id && (a.charges?.[player.id] || 0) > 0) {
          const afterTax = phaseActions.slice(phaseActions.indexOf(a) + 1);
          const taxCancelled = afterTax.some(
            (r: any) => r.type === 'call_bluff' && r.context === 'tax' && (r.taxerId ?? r.targetPlayerId) === a.playerId && r.wasCorrect === true && r.taxCancelled === true
          );
          return !taxCancelled && !afterTax.some(
            (r: any) => r.playerId === player.id && (r.type === 'pay_tax' || r.type === 'block_tax' || (r.type === 'call_bluff' && (r.context === 'tax' || r.context === 'block_tax')))
          );
        }
        if (a.type === 'lawsuit') {
          const targetIds: string[] = a.targetIds || (a.targetId ? [a.targetId] : []);
          if (targetIds.includes(player.id) && a.playerId !== player.id) {
            return !phaseActions.slice(phaseActions.indexOf(a) + 1).some(
              (r: any) => r.playerId === player.id && (r.type === 'ignore_lawsuit' || (r.type === 'call_bluff' && r.context === 'lawsuit'))
            );
          }
        }
        if (a.type === 'steal') {
          const targetIds: string[] = a.targetIds || (a.targetId ? [a.targetId] : []);
          if (targetIds.includes(player.id) && a.playerId !== player.id) {
            return !phaseActions.slice(phaseActions.indexOf(a) + 1).some(
              (r: any) => r.playerId === player.id && (r.type === 'accept_steal' || (r.type === 'call_bluff' && r.context === 'steal'))
            );
          }
        }
        if (a.type === 'block_tax' && a.taxerId === player.id) {
          const taxCancelled = phaseActions.some(
            (r: any) => r.type === 'call_bluff' && r.context === 'tax' && (r.taxerId ?? r.targetPlayerId) === a.taxerId && r.wasCorrect === true && r.taxCancelled === true
          );
          return !taxCancelled && !phaseActions.slice(phaseActions.indexOf(a) + 1).some(
            (r: any) => (r.type === 'call_bluff' && r.context === 'block_tax' && r.targetPlayerId === a.playerId) || (r.type === 'ignore_block' && r.context === 'block_tax' && r.targetPlayerId === a.playerId) || r.type === 'ignore_blocks'
          );
        }
        return false;
      });

      if (needsResponse) {
        return {
          id: player.id, name: player.player_name, index: player.player_index ?? 0,
          status: 'responding' as const, label: 'Responding...',
        };
      }

      return {
        id: player.id, name: player.player_name, index: player.player_index ?? 0,
        status: 'waiting' as const, label: 'Waiting',
      };
    }

    return {
      id: player.id, name: player.player_name, index: player.player_index ?? 0,
      status: 'idle' as const, label: '',
    };
  });
}

const STATUS_CONFIG = {
  turn: { bg: 'bg-cyan-500/20 border-cyan-400/50', dot: 'bg-cyan-400', pulse: 'animate-pulse' },
  dueling: { bg: 'bg-fuchsia-500/20 border-fuchsia-400/50', dot: 'bg-fuchsia-400', pulse: 'animate-pulse' },
  responding: { bg: 'bg-amber-500/20 border-amber-400/50', dot: 'bg-amber-400', pulse: 'animate-pulse' },
  waiting: { bg: 'bg-slate-700/30 border-slate-600/30', dot: 'bg-slate-500', pulse: '' },
  idle: { bg: 'bg-slate-800/20 border-slate-700/20', dot: 'bg-slate-600', pulse: '' },
};

function PlayerStatusBar(props: Props) {
  const statuses = getPlayerStatuses(props);
  const currentPlayerId = props.currentPlayer?.id;

  return (
    <div className="flex items-center justify-end gap-1.5 overflow-x-auto no-scrollbar px-1">
      {statuses.map(s => {
        const cfg = STATUS_CONFIG[s.status];
        const isCurrent = s.id === currentPlayerId;
        const pcolor = getPlayerColor(s.index);
        const avatar = getPlayerAvatar(s.index);
        return (
          <div
            key={s.id}
            className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md border ${cfg.bg} ${cfg.pulse} shrink-0 ${isCurrent ? 'ring-1 ring-white/20' : ''}`}
            title={`${s.name}: ${s.label}`}
          >
            <div className={`w-1.5 h-1.5 rounded-full ${pcolor.dot} shadow-[0_0_4px_currentColor]`} />
            <span className="text-[9px] leading-none hidden sm:inline">{avatar} <span className={`font-bold ${pcolor.text}`}>{s.name}</span></span>
            <span className="text-[9px] font-bold text-slate-300 leading-none sm:hidden">{avatar} {s.index + 1}</span>
            <span className="text-[8px] text-slate-400 leading-none hidden md:inline">{s.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export default memo(PlayerStatusBar);
