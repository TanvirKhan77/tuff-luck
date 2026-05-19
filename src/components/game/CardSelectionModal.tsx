'use client';

import { AlertTriangle, LogOut } from 'lucide-react';
import type { CardType, Player } from '@/src/lib/supabase';
import { CARDS, supabase } from '@/src/lib/supabase';
import { getCardIcon } from '@/src/lib/gameLogic';

interface Props {
  show: boolean;
  type: 'steal' | 'cardLoss' | 'exit' | 'bluff';
  availableCards?: CardType[];
  selectedCardIndices?: number[];
  currentPlayer?: Player;
  cardLossContext?: { callerName: string; reason: string } | null;
  pendingAction?: any;
  callBluffContextAction?: any;
  players?: Player[];
  onSelectCard?: (idx: number) => void;
  onConfirm?: () => void;
  onConfirmExit?: () => void;
  onCancel?: () => void;
  onCallBluff?: () => void;
}

export function StealCardModal({ show, availableCards = [], selectedCardIndices = [], onSelectCard, onConfirm }: Pick<Props, 'show' | 'availableCards' | 'selectedCardIndices' | 'onSelectCard' | 'onConfirm'>) {
  if (!show) return null;
  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-3">
      <div className="bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 rounded-2xl p-4 md:p-5 max-w-2xl w-full border border-cyan-300/40 shadow-[0_20px_55px_rgba(0,0,0,0.65)] relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10"></div>
        <div className="relative z-10">
          <h3 className="text-xl md:text-2xl font-black text-white mb-3 flex items-center gap-2.5">
            <div className="w-8 h-8 bg-cyan-400/25 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg"><AlertTriangle className="w-5 h-5 text-white" /></div>
            CHOOSE CARDS TO KEEP
          </h3>
          <p className="text-slate-300 text-sm mb-3">Choose exactly 2 cards to keep from combined hands.</p>
          <div className="grid grid-cols-3 gap-4 mb-8 max-h-64 overflow-y-auto">
            {availableCards.map((card, idx) => (
              <button key={idx} onClick={() => onSelectCard?.(idx)} className={`p-4 rounded-2xl border-4 transition-all transform hover:scale-105 shadow-lg ${selectedCardIndices.includes(idx) ? 'border-cyan-300 bg-gradient-to-br from-cyan-400/20 to-blue-500/20 shadow-cyan-500/20' : 'border-slate-600 bg-gradient-to-br from-slate-700 to-slate-800 hover:border-cyan-300'}`}>
                <div className="text-center">
                  <div className="text-3xl mb-2">{getCardIcon(card)}</div>
                  <div className="text-white font-bold text-lg">{CARDS[card].name}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="flex justify-between items-center mb-6 p-4 bg-slate-700/50 rounded-2xl">
            <div className="text-cyan-300 font-black text-xl">Selected: {selectedCardIndices.length}/2</div>
            <div className="text-slate-300 text-sm font-semibold">You keep 2; the rest are discarded.</div>
          </div>
          <button onClick={onConfirm} disabled={selectedCardIndices.length !== 2} className="w-full py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-black rounded-xl border border-cyan-200/40 transition-all shadow-[0_8px_24px_rgba(56,189,248,0.35)]">CONFIRM SELECTION ({selectedCardIndices.length}/2)</button>
        </div>
      </div>
    </div>
  );
}

export function CardLossModal({ show, currentPlayer, cardLossContext, onCancel }: Pick<Props, 'show' | 'currentPlayer' | 'cardLossContext' | 'onCancel'>) {
  if (!show || !currentPlayer) return null;
  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-3">
      <div className="bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 rounded-2xl p-4 md:p-5 max-w-2xl w-full border border-rose-300/40 shadow-[0_20px_55px_rgba(0,0,0,0.65)] relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-br from-rose-500/10 via-red-500/10 to-fuchsia-500/10"></div>
        <div className="relative z-10">
          <h3 className="text-xl md:text-2xl font-black text-white mb-3 flex items-center gap-2.5">
            <div className="w-8 h-8 bg-cyan-400/30 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg"><AlertTriangle className="w-5 h-5 text-white" /></div>
            CHOOSE CARD TO LOSE
          </h3>
          <p className="text-slate-300 text-sm mb-3">{cardLossContext?.callerName} called your bluff! You must lose a card as penalty.</p>
          <div className="grid grid-cols-3 gap-4 mb-8 max-h-64 overflow-y-auto">
            {currentPlayer.cards.map((card, idx) => (
              <button key={idx} onClick={async () => {
                const updatedCards = currentPlayer.cards.filter((_, i) => i !== idx);
                await supabase.from('players').update({ cards: updatedCards }).eq('id', currentPlayer.id);
                onCancel?.();
              }} className="p-4 rounded-2xl border-4 border-red-500 bg-gradient-to-br from-red-500/20 to-pink-500/20 hover:border-red-400 transition-all transform hover:scale-105 shadow-lg">
                <div className="text-center">
                  <div className="text-3xl mb-2">{getCardIcon(card)}</div>
                  <div className="text-white font-bold text-lg">{CARDS[card].name}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="text-rose-300 font-black text-center text-base bg-rose-500/10 border border-rose-300/30 rounded-xl p-3">Click a card to lose it as penalty</div>
        </div>
      </div>
    </div>
  );
}

export function ExitModal({ show, onConfirmExit, onCancel }: Pick<Props, 'show' | 'onConfirmExit' | 'onCancel'>) {
  if (!show) return null;
  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-3" onClick={onCancel}>
      <div className="bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 rounded-2xl p-4 md:p-5 max-w-sm w-full border border-cyan-300/35 shadow-[0_20px_55px_rgba(0,0,0,0.65)] relative overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="absolute inset-0 bg-gradient-to-br from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10"></div>
        <div className="relative z-10">
          <h3 className="text-xl md:text-2xl font-black text-white mb-3 flex items-center gap-2.5">
            <div className="w-8 h-8 bg-cyan-400/30 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg"><LogOut className="w-5 h-5 text-white" /></div>
            EXIT GAME?
          </h3>
          <p className="text-slate-300 text-sm mb-4">You are about to leave this room. Any unsaved turn progress may be lost.</p>
          <div className="space-y-2.5">
            <button onClick={onConfirmExit} className="w-full py-2.5 bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 text-white font-black rounded-lg border border-rose-300/40 transition-all shadow-[0_8px_24px_rgba(244,63,94,0.35)]">YES, EXIT</button>
            <button onClick={onCancel} className="w-full py-2.5 bg-slate-800/90 hover:bg-slate-700 text-slate-100 font-bold rounded-lg border border-slate-500/50 transition-all">STAY IN GAME</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function BluffConfirmModal({ show, pendingAction, callBluffContextAction, players, onCallBluff, onCancel }: Pick<Props, 'show' | 'pendingAction' | 'callBluffContextAction' | 'players' | 'onCallBluff' | 'onCancel'>) {
  if (!show) return null;
  const targetAction = callBluffContextAction || pendingAction;
  const targetName = targetAction ? players?.find(p => p.id === targetAction.playerId)?.player_name : 'Unknown';
  const isDoubleBluff = (targetAction?.claimCount === 2 || targetAction?.claimedCount === 2);
  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-3" onClick={onCancel}>
      <div className="bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 rounded-2xl p-4 md:p-5 max-w-sm w-full border border-cyan-300/35 shadow-[0_20px_55px_rgba(0,0,0,0.65)] relative overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="absolute inset-0 bg-gradient-to-br from-rose-500/10 via-red-500/10 to-fuchsia-500/10"></div>
        <div className="relative z-10">
          <h3 className="text-xl md:text-2xl font-black text-white mb-3 flex items-center gap-2.5">
            <div className="w-8 h-8 bg-cyan-400/30 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg"><AlertTriangle className="w-5 h-5 text-white" /></div>
            CALL BLUFF?
          </h3>
          <p className="text-slate-300 text-sm mb-3">Are you sure you want to call {targetName}'s bluff on {isDoubleBluff ? '2 cards' : '1 card'}?</p>
          <div className="bg-gradient-to-r from-red-500/20 to-pink-500/20 border-2 border-red-500/50 rounded-xl p-3 mb-4 shadow-lg">
            <div className="flex items-center gap-3 mb-2">
              <div className="w-6 h-6 bg-red-500 rounded-lg flex items-center justify-center"><span className="text-white font-black text-xs">!</span></div>
              <p className="text-rose-300 text-base font-black uppercase tracking-[0.08em]">WARNING:</p>
            </div>
            <p className="text-slate-300 text-sm">{isDoubleBluff ? "If you're wrong, insured funds are unsecured first, then you pay $100. If you still can't pay, you must lose a card. If they had 1 copy, they pay $100. If they had 0 copies, they pay $200." : "If you're wrong, insured funds are unsecured first, then you pay $100. If you still can't pay, you must lose a card."}</p>
          </div>
          <div className="space-y-2.5">
            <button onClick={onCallBluff} className="w-full py-2.5 bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-400 hover:to-rose-500 text-white font-black rounded-lg border border-red-300/40 transition-all shadow-[0_8px_24px_rgba(239,68,68,0.35)]">YES, CALL BLUFF</button>
            <button onClick={onCancel} className="w-full py-2.5 bg-slate-800/90 hover:bg-slate-700 text-slate-100 font-bold rounded-lg border border-slate-500/50 transition-all">CANCEL</button>
          </div>
        </div>
      </div>
    </div>
  );
}
