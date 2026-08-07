'use client';

import { AlertTriangle } from 'lucide-react';
import type { Player, GameRoom, CardType } from '@/src/lib/supabase';
import { CARDS } from '@/src/lib/supabase';
import { CARD_RULES } from '@/src/lib/gameLogic';
import CountdownTimer from './CountdownTimer';
import { getPlayerColor, getPlayerAvatar } from '@/src/lib/playerConfig';

interface PendingBlock {
  type: string;
  playerId: string;
  taxerId?: string;
  thiefId?: string;
  claimedCard: string;
  blockedAmount?: number;
  amountPaid?: number;
}

interface Props {
  room: GameRoom;
  players: Player[];
  currentPlayer: Player;
  phaseActions: any[];
  callBluffContextAction: any | null;
  bluffAlreadyCalledNotice?: {
    callerName: string;
    context: string;
    action?: any;
  } | null;
  pendingBlocks: PendingBlock[];
  pendingTaxBlocks: PendingBlock[];
  lastTaxAction: any;
  lastTaxIndex: number;
  currentPhase: string;
  hasRespondedToLastTax: boolean;
  timerDuration: number;
  onAction: (action: any) => void;
  onShowBluffModal: () => void;
}

export default function BluffBanner({
  room, players, currentPlayer, phaseActions,
  callBluffContextAction, bluffAlreadyCalledNotice, pendingBlocks, pendingTaxBlocks,
  lastTaxAction, lastTaxIndex, currentPhase,
  hasRespondedToLastTax, timerDuration, onAction, onShowBluffModal
}: Props) {
  if (!(callBluffContextAction || pendingBlocks.length > 0 || bluffAlreadyCalledNotice)) return null;

  const renderPlayer = (playerId: string) => {
    const p = players.find(p => p.id === playerId);
    if (!p) return <span className="text-slate-300">Unknown</span>;
    const idx = p.player_index ?? 0;
    const color = getPlayerColor(idx);
    const avatar = getPlayerAvatar(idx);
    return (
      <span className={`min-w-0 break-words font-black [overflow-wrap:anywhere] ${color.text}`}>
        {avatar} {p.player_name}
      </span>
    );
  };

  const handleBlockTax = (blockClaimCount: 1 | 2 = 1) => {
    const target = callBluffContextAction;
    if (!target) return;
    const charge = target.charges?.[currentPlayer.id] || target.amount || 0;
    const blockedAmount = (target.claimCount || 1) === 2 && blockClaimCount === 1 ? Math.min(25, charge) : charge;
    const amountPaid = Math.max(charge - blockedAmount, 0);
    onAction({ type: 'block_tax', playerId: currentPlayer.id, taxerId: target.playerId, claimedCard: 'K', claimCount: blockClaimCount, blockedAmount, amountPaid });
  };

  const handlePayTax = () => {
    const target = callBluffContextAction;
    if (!target) return;
    const available = Math.max(0, (() => {
      const p = players.find(p => p.id === currentPlayer.id);
      return p ? (p.money - (p.insurance_amount || 0) - (p.invested_amount || 0)) : 0;
    })());
    onAction({ type: 'pay_tax', playerId: currentPlayer.id, taxerId: target.playerId, amount: Math.min(25, available) });
  };

  const handleAcceptSteal = () => {
    const target = callBluffContextAction;
    if (!target) return;
    onAction({ type: 'accept_steal', playerId: currentPlayer.id, thiefId: target.playerId });
  };

  const handleIgnoreInvest = () => onAction({ type: 'ignore_invest', playerId: currentPlayer.id });
  const handleIgnoreInsurance = () => onAction({ type: 'ignore_insurance', playerId: currentPlayer.id });
  const handleIgnoreLawsuit = () => onAction({ type: 'ignore_lawsuit', playerId: currentPlayer.id });
  const handleIgnoreBribe = () => onAction({
    type: callBluffContextAction?.type === 'rearrange_fixtures' ? 'ignore_rearrange' : 'ignore_bribe',
    playerId: currentPlayer.id
  });

  return (
    <div className="bg-slate-900/85 backdrop-blur-xl border border-cyan-300/35 rounded-2xl p-3 md:p-4 mb-4 md:mb-6 shadow-[0_0_30px_rgba(56,189,248,0.18)] relative overflow-hidden lg:mr-2">
      <div className="absolute inset-0 bg-gradient-to-r from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10"></div>
      <div className="relative z-10">
        <div className="flex items-center gap-3 md:gap-4 mb-3 md:mb-4 w-full justify-between">
          <div className="flex items-center gap-3 md:gap-4 min-w-0">
            <div className="w-8 h-8 bg-cyan-400/30 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg shrink-0">
              <AlertTriangle className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
            {callBluffContextAction && (
              <>
                <p className="break-words text-base font-black text-red-400 [overflow-wrap:anywhere] md:text-xl mb-2">
                  {callBluffContextAction.type === 'steal'
                    ? <>{renderPlayer(callBluffContextAction.playerId)} ({CARD_RULES['7'].name}) seized your hand!</>
                    : <>{renderPlayer(callBluffContextAction.playerId)} claims to have {(callBluffContextAction.claimCount || 1) > 1 ? `2x ${CARDS[callBluffContextAction.claimedCard as CardType]?.name ?? callBluffContextAction.claimedCard ?? 'a card'}` : CARDS[callBluffContextAction.claimedCard as CardType]?.name ?? callBluffContextAction.claimedCard ?? 'a card'}</>
                  }
                </p>
                <p className="break-words text-sm font-semibold text-slate-300 [overflow-wrap:anywhere] md:text-lg">
                  {bluffAlreadyCalledNotice
                    ? callBluffContextAction.type === 'tax'
                      ? `Bluff already called by ${bluffAlreadyCalledNotice.callerName}. Pay tax or block tax.`
                      : `Bluff already called by ${bluffAlreadyCalledNotice.callerName}.`
                    : ['steal', 'invest', 'insurance', 'lawsuit', 'bribe', 'rearrange_fixtures'].includes(callBluffContextAction.type) ? "Do you want to call their bluff?" : "Choose your response:"}
                </p>
              </>
            )}
            {!callBluffContextAction && bluffAlreadyCalledNotice && (
              <>
                <p className="text-red-400 font-black text-base md:text-xl mb-2">Bluff already called</p>
                <p className="text-slate-300 text-sm md:text-lg font-semibold">
                  {bluffAlreadyCalledNotice.callerName} already called this bluff.
                </p>
              </>
            )}
            {pendingBlocks.length > 0 && (
              <>
                <p className="text-red-400 font-black text-base md:text-xl mb-2">Players blocked your action! You can call their bluff or ignore:</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                  {pendingTaxBlocks.map((block, idx) => (
                    <div key={`tax-${idx}`} className="bg-slate-900/70 rounded-xl p-3 border border-cyan-300/25 shadow-lg">
                      <p className="text-slate-200 font-bold mb-3">{renderPlayer(block.playerId)} blocked your Count Taxula claim</p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <button onClick={() => onAction({ type: 'call_bluff', playerId: currentPlayer.id, targetPlayerId: block.playerId, claimedCard: 'K', context: 'block_tax', taxerId: block.taxerId, blockedAmount: block.blockedAmount })} className="flex-1 py-2.5 bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-400 hover:to-rose-500 text-white font-black rounded-lg border border-red-300/40 transition-all shadow-[0_8px_24px_rgba(239,68,68,0.35)]">CALL BLUFF</button>
                        <button onClick={() => onAction({ type: 'ignore_block', playerId: currentPlayer.id, targetPlayerId: block.playerId, context: 'block_tax', taxerId: block.taxerId })} className="flex-1 py-2.5 bg-slate-700/90 hover:bg-slate-600 text-white font-black rounded-lg border border-slate-500 transition-all">IGNORE</button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          </div>
          <div className="shrink-0">
          {callBluffContextAction && timerDuration > 0 && (
            <CountdownTimer duration={timerDuration} resetKey={callBluffContextAction.type + (callBluffContextAction.playerId || '')} />
          )}
          </div>
        </div>

        <BluffActions
          callBluffContextAction={callBluffContextAction}
          bluffAlreadyCalledNotice={bluffAlreadyCalledNotice}
          currentPlayer={currentPlayer}
          lastTaxAction={lastTaxAction}
          lastTaxIndex={lastTaxIndex}
          phaseActions={phaseActions}
          currentPhase={currentPhase}
          hasRespondedToLastTax={hasRespondedToLastTax}
          onShowBluffModal={onShowBluffModal}
          onBlockTax={handleBlockTax}
          onPayTax={handlePayTax}
          onAcceptSteal={handleAcceptSteal}
          onIgnoreInvest={handleIgnoreInvest}
          onIgnoreInsurance={handleIgnoreInsurance}
          onIgnoreLawsuit={handleIgnoreLawsuit}
          onIgnoreBribe={handleIgnoreBribe}
        />
      </div>
    </div>
  );
}

function BluffActions({
  callBluffContextAction, bluffAlreadyCalledNotice, currentPlayer, lastTaxAction, lastTaxIndex,
  phaseActions, currentPhase, hasRespondedToLastTax,
  onShowBluffModal, onBlockTax, onPayTax, onAcceptSteal,
  onIgnoreInvest, onIgnoreInsurance, onIgnoreLawsuit, onIgnoreBribe
}: any) {
  const showAlreadyCalled = () => (
    <div className="text-slate-300 text-sm text-center bg-rose-500/10 border border-rose-300/25 rounded-xl p-3">
      Bluff already called by <span className="font-black text-rose-200">{bluffAlreadyCalledNotice.callerName}</span>
      {callBluffContextAction?.type === 'tax' ? '; pay tax or block tax.' : '.'}
    </div>
  );

  if (!callBluffContextAction && bluffAlreadyCalledNotice) {
    return showAlreadyCalled();
  }

  if (callBluffContextAction?.type === 'lawsuit') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3">
        {bluffAlreadyCalledNotice ? showAlreadyCalled() : <button onClick={() => onShowBluffModal()} className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all">CALL BLUFF</button>}
        <button onClick={onIgnoreLawsuit} className="w-full py-2.5 px-3 rounded-lg border border-emerald-300/45 bg-emerald-500/15 hover:bg-emerald-400/25 text-emerald-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(16,185,129,0.2)] transition-all">ACCEPT LAWSUIT</button>
      </div>
    );
  }

  if (callBluffContextAction?.type === 'steal') {
    return (
      <div className="flex justify-end">
        <div className="w-full md:w-[380px] grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3">
          {bluffAlreadyCalledNotice ? showAlreadyCalled() : <button onClick={() => onShowBluffModal()} className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all">CALL BLUFF</button>}
          <button onClick={onAcceptSteal} className="w-full py-2.5 px-3 rounded-lg border border-emerald-300/45 bg-emerald-500/15 hover:bg-emerald-400/25 text-emerald-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(16,185,129,0.2)] transition-all">{CARD_RULES['7'].ui.acceptLabel}</button>
        </div>
      </div>
    );
  }

  if (callBluffContextAction?.type === 'tax') {
    const isDouble = callBluffContextAction.claimCount === 2;
    return (
      <div className={`mt-1 grid grid-cols-1 ${isDouble ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-2 md:gap-3`}>
        {isDouble ? (
          <>
            <button onClick={() => onBlockTax(1)} className="w-full py-2.5 px-3 rounded-lg border border-cyan-300/45 bg-cyan-500/15 hover:bg-cyan-400/25 text-cyan-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(34,211,238,0.2)] transition-all">Block $25</button>
            <button onClick={() => onBlockTax(2)} className="w-full py-2.5 px-3 rounded-lg border border-cyan-300/45 bg-cyan-500/15 hover:bg-cyan-400/25 text-cyan-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(34,211,238,0.2)] transition-all">Block Full</button>
          </>
        ) : (
          <button onClick={() => onBlockTax(1)} className="w-full py-2.5 px-3 rounded-lg border border-cyan-300/45 bg-cyan-500/15 hover:bg-cyan-400/25 text-cyan-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(34,211,238,0.2)] transition-all">{CARD_RULES.K.ui.blockLabel}</button>
        )}
        <button onClick={onPayTax} className="w-full py-2.5 px-3 rounded-lg border border-emerald-300/45 bg-emerald-500/15 hover:bg-emerald-400/25 text-emerald-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(16,185,129,0.2)] transition-all">PAY TAX</button>
        {bluffAlreadyCalledNotice ? showAlreadyCalled() : <button onClick={() => onShowBluffModal()} className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all">CALL BLUFF</button>}
      </div>
    );
  }

  if (callBluffContextAction?.type === 'invest') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3">
        {bluffAlreadyCalledNotice ? showAlreadyCalled() : <button onClick={() => onShowBluffModal()} className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all">CALL BLUFF</button>}
        <button onClick={onIgnoreInvest} className="py-2.5 bg-slate-700/90 hover:bg-slate-600 text-white font-black rounded-lg border border-slate-500 transition-all">IGNORE</button>
      </div>
    );
  }

  if (callBluffContextAction?.type === 'insurance') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3">
        {bluffAlreadyCalledNotice ? showAlreadyCalled() : <button onClick={() => onShowBluffModal()} className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all">CALL BLUFF</button>}
        <button onClick={onIgnoreInsurance} className="py-2.5 bg-slate-700/90 hover:bg-slate-600 text-white font-black rounded-lg border border-slate-500 transition-all">IGNORE</button>
      </div>
    );
  }

  if (callBluffContextAction?.type === 'bribe' || callBluffContextAction?.type === 'rearrange_fixtures') {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3">
        {bluffAlreadyCalledNotice ? showAlreadyCalled() : <button onClick={() => onShowBluffModal()} className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all">CALL BLUFF</button>}
        <button onClick={onIgnoreBribe} className="py-2.5 bg-slate-700/90 hover:bg-slate-600 text-white font-black rounded-lg border border-slate-500 transition-all">ALLOW</button>
      </div>
    );
  }

  const taxedByLatest = !!lastTaxAction && lastTaxAction.playerId !== currentPlayer.id && (lastTaxAction.charges?.[currentPlayer.id] || 0) > 0;
  const myResponse = lastTaxIndex !== -1 ? phaseActions.slice(lastTaxIndex + 1).find((a: any) => a.playerId === currentPlayer.id && (a.type === 'block_tax' || a.type === 'pay_tax' || (a.type === 'call_bluff' && (a.context === 'tax' || a.context === 'block_tax')))) : null;

  if (taxedByLatest && myResponse) {
    const label = myResponse.type === 'block_tax' ? 'You blocked the tax.' : myResponse.type === 'pay_tax' ? `You paid $${myResponse.amount ?? 25}.` : myResponse.type === 'call_bluff' && myResponse.context === 'tax' ? "You called the attacker's bluff." : myResponse.type === 'call_bluff' && myResponse.context === 'block_tax' ? "You called the blocker's bluff." : 'Response recorded.';
    return <div className="text-slate-400 text-sm text-center bg-slate-700/50 rounded-xl p-3">{label}</div>;
  }

  return null;
}
