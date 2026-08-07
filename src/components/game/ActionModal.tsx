'use client';

import { useEffect, useRef, useState } from 'react';
import type { CardType, GameRoom, Player } from '@/src/lib/supabase';
import { CARDS } from '@/src/lib/supabase';
import { CARD_RULES, getCardIcon, getUninsuredMoney, getSpendableMoney, getUpcomingDuelPairs } from '@/src/lib/gameLogic';

interface Props {
  show: boolean;
  claimedCard: CardType | null;
  cardInfo: { name: string } | null;
  cardRule: any;
  claimCount: 1 | 2;
  canDoubleClaim: boolean;
  selectedTargetIds: string[];
  activePlayers: Player[];
  currentPlayer: Player;
  players: Player[];
  upcomingDuelists: Player[];
  upcomingDuelistIds: Set<string>;
  maxBetAmount: number;
  investAmount: number;
  secondaryInvestAmount: number;
  room: GameRoom;
  onSetClaimCount: (count: 1 | 2) => void;
  onToggleTarget: (id: string, limit: number) => void;
  onInvestAmountChange: (val: number) => void;
  onSecondaryInvestAmountChange: (val: number) => void;
  onAction: (type: string) => void;
  onClose: () => void;
}

export default function ActionModal({
  show, claimedCard, cardInfo, cardRule, claimCount, canDoubleClaim,
  selectedTargetIds, activePlayers, currentPlayer, players,
  upcomingDuelists, upcomingDuelistIds, maxBetAmount, investAmount,
  secondaryInvestAmount, room, onSetClaimCount, onToggleTarget,
  onInvestAmountChange, onSecondaryInvestAmountChange, onAction, onClose
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!show) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const animationFrame = window.requestAnimationFrame(() => dialogRef.current?.focus());

    return () => {
      window.cancelAnimationFrame(animationFrame);
      previouslyFocused?.focus();
    };
  }, [show]);

  const handleDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }

    if (event.key !== 'Tab' || !dialogRef.current) return;
    const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
    ));
    if (focusable.length === 0) {
      event.preventDefault();
      dialogRef.current.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const activeElement = document.activeElement;
    if (event.shiftKey && (activeElement === first || activeElement === dialogRef.current || !dialogRef.current.contains(activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  if (!show || !claimedCard) return null;

  const allowsDoubleClaim = canDoubleClaim && claimedCard !== '7';
  const effectiveClaimCount: 1 | 2 = allowsDoubleClaim ? claimCount : 1;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-2 pb-[calc(0.5rem_+_env(safe-area-inset-bottom))] backdrop-blur-md sm:items-center sm:p-3" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="action-modal-title"
        aria-describedby="action-modal-description"
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
        className="game-scrollbar relative max-h-[calc(100dvh_-_1rem_-_env(safe-area-inset-bottom))] w-full max-w-[calc(100vw_-_1rem)] overflow-y-auto overscroll-contain rounded-2xl border border-cyan-300/35 bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 p-2.5 shadow-[0_20px_50px_rgba(0,0,0,0.6)] outline-none touch-manipulation sm:max-h-[calc(100dvh_-_1.5rem)] sm:max-w-[22rem] sm:p-3.5 md:p-4 [&_button]:min-h-11 [&_button:focus-visible]:outline-none [&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-cyan-200 [&_input]:min-h-11"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="absolute inset-0 bg-gradient-to-br from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10"></div>
        <div className="relative z-10">
          <div className="rounded-xl border border-cyan-300/35 bg-slate-900/80 p-3 mb-3 shadow-[0_0_20px_rgba(34,211,238,0.15)]">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-cyan-300 to-fuchsia-300 text-slate-900 font-black flex items-center justify-center text-lg shrink-0">{getCardIcon(claimedCard)}</div>
              <div className="min-w-0">
                <p className="text-cyan-100 text-[10px] font-black uppercase tracking-[0.14em]">Claim Card</p>
                <p id="action-modal-title" className="break-words text-sm font-bold text-white">{cardInfo?.name} ({claimedCard})</p>
                <p className="text-slate-300 text-[11px]">Players can call your bluff.</p>
              </div>
            </div>
          </div>

          <div id="action-modal-description" className="text-left mb-2 space-y-1 break-words">
            <p className="text-slate-200 text-[11px] md:text-xs leading-relaxed">{cardRule?.summary}</p>
            <p className="text-slate-300 text-[11px] md:text-xs leading-relaxed">Single: {cardRule?.singleAction}</p>
            {claimedCard === '7' ? (
              <p className="text-orange-200 text-[11px] md:text-xs leading-relaxed">Single claim only: Captain Rosebeard cannot be doubled.</p>
            ) : (
              <p className="text-slate-400 text-[11px] md:text-xs leading-relaxed">Double: {cardRule?.doubleAction}</p>
            )}
            {cardRule?.blockText && <p className="text-cyan-200 text-[11px] md:text-xs leading-relaxed">Block: {cardRule.blockText}</p>}
          </div>

          {allowsDoubleClaim && (
            <div className="mb-3 grid grid-cols-2 gap-2">
              <button type="button" aria-pressed={effectiveClaimCount === 1} onClick={() => onSetClaimCount(1)} className={`py-2 rounded-lg border font-black uppercase text-[11px] tracking-[0.08em] ${effectiveClaimCount === 1 ? 'bg-cyan-300 text-slate-950 border-cyan-300' : 'bg-slate-800 text-slate-200 border-slate-600'}`}>Single Claim</button>
              <button type="button" aria-pressed={effectiveClaimCount === 2} onClick={() => onSetClaimCount(2)} className={`py-2 rounded-lg border font-black uppercase text-[11px] tracking-[0.08em] ${effectiveClaimCount === 2 ? 'bg-orange-300 text-slate-950 border-orange-300' : 'bg-slate-800 text-slate-200 border-slate-600'}`}>Double Claim</button>
            </div>
          )}

          <div className="space-y-2">
            {claimedCard === 'K' && (
              <button type="button" onClick={() => onAction('tax')} className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/40 transition-all shadow-[0_8px_22px_rgba(56,189,248,0.32)]">{effectiveClaimCount === 2 ? 'Charge Double Tax $50/Player' : CARD_RULES.K.ui.actionLabel}</button>
            )}

            {claimedCard === 'Q' && <BribeContent claimCount={effectiveClaimCount} activePlayers={activePlayers} currentPlayer={currentPlayer} selectedTargetIds={selectedTargetIds} players={players} onToggleTarget={onToggleTarget} onAction={onAction} room={room} />}
            {claimedCard === 'J' && <InvestContent claimCount={effectiveClaimCount} upcomingDuelists={upcomingDuelists} selectedTargetIds={selectedTargetIds} maxBetAmount={maxBetAmount} investAmount={investAmount} secondaryInvestAmount={secondaryInvestAmount} onToggleTarget={onToggleTarget} onInvestAmountChange={onInvestAmountChange} onSecondaryInvestAmountChange={onSecondaryInvestAmountChange} onAction={onAction} />}
            {claimedCard === 'A' && <LawsuitContent claimCount={effectiveClaimCount} activePlayers={activePlayers} currentPlayer={currentPlayer} selectedTargetIds={selectedTargetIds} players={players} onToggleTarget={onToggleTarget} onAction={onAction} />}
            {claimedCard === '7' && <StealContent claimCount={1} activePlayers={activePlayers} currentPlayer={currentPlayer} selectedTargetIds={selectedTargetIds} onToggleTarget={onToggleTarget} onAction={onAction} />}
            {claimedCard === '4' && <InsuranceContent claimCount={effectiveClaimCount} currentPlayer={currentPlayer} onAction={onAction} />}

            <button type="button" onClick={onClose} className="w-full py-2.5 bg-slate-800/95 hover:bg-slate-700 text-slate-100 font-black uppercase tracking-[0.08em] rounded-lg border border-slate-500/60 transition-all">CANCEL</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function BribeContent({ claimCount, activePlayers, currentPlayer, selectedTargetIds, players, onToggleTarget, onAction, room }: any) {
  const getAvailableMoney = (p: Player) => getUninsuredMoney(p);
  const [mode, setMode] = useState<'bribe' | 'fix_match'>('bribe');
  const duelSchedule = room?.current_phase?.duel_schedule || [];
  const currentRoundIndex = room?.current_phase?.duel_round_index ?? 0;
  const futureRounds = duelSchedule.filter((_: any, i: number) => i > currentRoundIndex);

  const switchMode = (newMode: 'bribe' | 'fix_match') => {
    setMode(newMode);
    onToggleTarget('', 0);
  };

  if (mode === 'fix_match') {
    return (
      <>
        <div className="flex gap-2 mb-2">
          <button onClick={() => switchMode('bribe')} className="flex-1 py-1.5 rounded-lg border text-[10px] font-black uppercase tracking-[0.08em] bg-slate-800 text-slate-200 border-slate-600 hover:border-cyan-300/40">Bribe Insurance</button>
          <button className="flex-1 py-1.5 rounded-lg border text-[10px] font-black uppercase tracking-[0.08em] bg-orange-500/20 text-orange-200 border-orange-400/50">Fix Match</button>
        </div>
        <p className="text-slate-300 text-[11px] font-semibold mb-2">Swap two players&apos; positions in the duel schedule (${claimCount === 2 ? 50 : 25}). Only affects future rounds.</p>
        {futureRounds.length > 0 && (
          <div className="mb-2 p-2 rounded-lg bg-slate-800/50 border border-slate-700">
            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-[0.1em] mb-1">Current Fixtures:</p>
            {futureRounds.map((round: string[][], ri: number) => (
              <div key={ri} className="text-[10px] text-slate-300 leading-relaxed">
                <span className="text-cyan-300 font-bold">R{currentRoundIndex + ri + 2}:</span> {round.map((pair: string[]) => {
                  const p1 = players.find((p: Player) => p.id === pair[0]);
                  const p2 = players.find((p: Player) => p.id === pair[1]);
                  return `${p1?.player_name || '?'} 🆚 ${p2?.player_name || '?'}`;
                }).join(' | ')}
              </div>
            ))}
          </div>
        )}
        <p className="text-slate-400 text-xs mb-1">Select 2 players to swap:</p>
        <div className="space-y-2 max-h-40 overflow-y-auto">
          {activePlayers.filter((p: Player) => p.id !== currentPlayer.id).map((p: Player) => (
            <button key={p.id} onClick={() => onToggleTarget(p.id, 2)} className={`w-full min-w-0 break-words px-3 py-2.5 text-center text-[11px] font-black uppercase leading-snug tracking-[0.08em] [overflow-wrap:anywhere] transition-all rounded-lg border ${selectedTargetIds.includes(p.id) ? 'bg-orange-500/25 border-orange-400/55 text-orange-100' : 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-orange-300/40 hover:text-orange-100'}`}>{p.player_name} ({p.cards?.length || 0} cards)</button>
          ))}
        </div>
        {selectedTargetIds.length === 2 && getAvailableMoney(currentPlayer) >= (claimCount === 2 ? 50 : 25) && (
          <button onClick={() => onAction('rearrange_fixtures')} className="w-full py-2.5 bg-gradient-to-r from-orange-500 to-red-600 hover:from-orange-400 hover:to-red-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-orange-200/40 transition-all shadow-[0_8px_22px_rgba(251,146,60,0.32)] mt-2">{claimCount === 2 ? 'Fix Matches $50' : 'Fix Match $25'}</button>
        )}
        {selectedTargetIds.length !== 2 && <p className="text-yellow-400 text-[10px] text-center mt-1">Select exactly 2 players to swap.</p>}
        {getAvailableMoney(currentPlayer) < (claimCount === 2 ? 50 : 25) && <p className="text-red-400 text-sm text-center mt-1">Need ${claimCount === 2 ? 50 : 25} uninsured money!</p>}
      </>
    );
  }

  return (
    <>
      <div className="flex gap-2 mb-2">
        <button className="flex-1 py-1.5 rounded-lg border text-[10px] font-black uppercase tracking-[0.08em] bg-cyan-500/20 text-cyan-200 border-cyan-400/50">Bribe Insurance</button>
        <button onClick={() => switchMode('fix_match')} className="flex-1 py-1.5 rounded-lg border text-[10px] font-black uppercase tracking-[0.08em] bg-slate-800 text-slate-200 border-slate-600 hover:border-cyan-300/40">Fix Match</button>
      </div>
      <p className="text-slate-400 text-sm">{CARD_RULES.Q.ui.targetPrompt}</p>
      <div className="space-y-2 max-h-40 overflow-y-auto">
        {activePlayers.filter((p: Player) => p.id !== currentPlayer.id && p.insurance_amount > 0).map((p: Player) => (
          <button key={p.id} onClick={() => onToggleTarget(p.id, claimCount === 2 ? 2 : 1)} className={`w-full min-w-0 break-words px-3 py-2.5 text-center text-[11px] font-black uppercase leading-snug tracking-[0.08em] [overflow-wrap:anywhere] transition-all rounded-lg border ${selectedTargetIds.includes(p.id) ? 'bg-cyan-500/25 border-cyan-300/55 text-cyan-100' : 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-cyan-300/40 hover:text-cyan-100'}`}>{p.player_name} (Insured: ${p.insurance_amount})</button>
        ))}
      </div>
      {(() => {
        const selectedPlayers = players.filter((p: Player) => selectedTargetIds.includes(p.id));
        const valid = claimCount === 2 ? (selectedTargetIds.length === 1 && (selectedPlayers[0]?.insurance_amount || 0) >= 200) || (selectedTargetIds.length === 2 && selectedPlayers.length === 2 && selectedPlayers.every((p: Player) => (p.insurance_amount || 0) >= 100)) : selectedTargetIds.length === 1 && selectedPlayers.length === 1 && (selectedPlayers[0]?.insurance_amount || 0) >= 100;
        return valid && getAvailableMoney(currentPlayer) >= (claimCount === 2 ? 50 : 25) && <button onClick={() => onAction('bribe')} className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-fuchsia-600 hover:from-cyan-400 hover:to-fuchsia-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/35 transition-all shadow-[0_8px_22px_rgba(34,211,238,0.32)]">{claimCount === 2 ? 'Bribe Away $200 Insurance' : CARD_RULES.Q.ui.actionLabel}</button>;
      })()}
      {getAvailableMoney(currentPlayer) < (claimCount === 2 ? 50 : 25) && <p className="text-red-400 text-sm text-center">Need ${claimCount === 2 ? 50 : 25} uninsured money to use Lady Bribesworth!</p>}
    </>
  );
}

function InvestContent({ claimCount, upcomingDuelists, selectedTargetIds, maxBetAmount, investAmount, secondaryInvestAmount, onToggleTarget, onInvestAmountChange, onSecondaryInvestAmountChange, onAction }: any) {
  return (
    <>
      <p className="text-slate-400 text-sm">{CARD_RULES.J.ui.targetPrompt}</p>
      <div className="space-y-2 max-h-32 overflow-y-auto mb-3">
        {upcomingDuelists.map((p: Player) => (
          <button key={p.id} onClick={() => onToggleTarget(p.id, claimCount === 2 ? 2 : 1)} className={`w-full min-w-0 break-words rounded-lg px-4 py-2 text-center font-bold leading-snug [overflow-wrap:anywhere] transition-all ${selectedTargetIds.includes(p.id) ? 'bg-cyan-500/25 border-cyan-300/55 text-cyan-100' : 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-cyan-300/40 hover:text-cyan-100'}`}>{p.player_name}</button>
        ))}
      </div>
      {upcomingDuelists.length === 0 && <p className="text-red-400 text-sm text-center">No upcoming duelists are available for betting yet.</p>}
      <div className="space-y-2">
        <label className="block text-sm font-semibold text-slate-300">Bet Amount</label>
        <input type="number" min={1} max={Math.max(maxBetAmount, 1)} step={1} value={investAmount} onChange={(e) => onInvestAmountChange(Number(e.target.value))} className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white outline-none focus:border-cyan-300" />
        <p className="text-xs text-slate-400">Available to bet: ${maxBetAmount}.</p>
      </div>
      {claimCount === 2 && (
        <div className="space-y-2">
          <label className="block text-sm font-semibold text-slate-300">Second Bet Amount</label>
          <input type="number" min={1} max={Math.max(maxBetAmount, 1)} step={1} value={secondaryInvestAmount} onChange={(e) => onSecondaryInvestAmountChange(Number(e.target.value))} className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white outline-none focus:border-cyan-300" />
        </div>
      )}
      {selectedTargetIds.length === claimCount && investAmount > 0 && investAmount <= maxBetAmount && (claimCount === 1 || secondaryInvestAmount > 0) && (claimCount === 1 || investAmount + secondaryInvestAmount <= maxBetAmount) && (
        <button onClick={() => onAction('invest')} className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/35 transition-all shadow-[0_8px_22px_rgba(56,189,248,0.32)]">{claimCount === 2 ? `Place $${investAmount} + $${secondaryInvestAmount} Bets` : `Place $${investAmount} Bet`}</button>
      )}
      {selectedTargetIds.length !== claimCount && <p className="text-amber-300 text-xs text-center">Select exactly {claimCount} {claimCount === 1 ? 'duelist' : 'different duelists'}.</p>}
      {(investAmount <= 0 || investAmount > maxBetAmount || (claimCount === 2 && (secondaryInvestAmount <= 0 || investAmount + secondaryInvestAmount > maxBetAmount))) && <p className="text-red-400 text-sm text-center">Enter a valid bet between $1 and ${maxBetAmount}.</p>}
    </>
  );
}

function LawsuitContent({ claimCount, activePlayers, currentPlayer, selectedTargetIds, players, onToggleTarget, onAction }: any) {
  const getAvailableMoney = (p: Player) => getUninsuredMoney(p);
  return (
    <>
      <p className="text-slate-400 text-sm">{CARD_RULES.A.ui.targetPrompt}</p>
      <div className="space-y-2 max-h-40 overflow-y-auto">
        {activePlayers.filter((p: Player) => p.id !== currentPlayer.id).map((p: Player) => (
          <button key={p.id} onClick={() => onToggleTarget(p.id, claimCount === 2 ? 2 : 1)} className={`w-full min-w-0 break-words px-3 py-2.5 text-center text-[11px] font-black uppercase leading-snug tracking-[0.08em] [overflow-wrap:anywhere] transition-all rounded-lg border ${selectedTargetIds.includes(p.id) ? 'bg-cyan-500/25 border-cyan-300/55 text-cyan-100' : 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-cyan-300/40 hover:text-cyan-100'}`}>{p.player_name} (Vulnerable: ${Math.max(getAvailableMoney(p), 0)})</button>
        ))}
      </div>
      {(() => {
        const selectedPlayers = players.filter((p: Player) => selectedTargetIds.includes(p.id));
        const valid = claimCount === 2 ? (selectedTargetIds.length === 1 && selectedPlayers.length === 1) || (selectedTargetIds.length === 2 && selectedPlayers.length === 2) : selectedTargetIds.length === 1 && selectedPlayers.length === 1;
        const targetsAvailable = selectedPlayers.map((p: Player) => Math.max(getAvailableMoney(p), 0));
        return valid && getAvailableMoney(currentPlayer) >= (claimCount === 2 ? 50 : 25) && (
          <button onClick={() => onAction('lawsuit')} disabled={targetsAvailable.some((a: number) => a <= 0)} className={`w-full py-2.5 font-bold rounded-lg transition-all ${targetsAvailable.some((a: number) => a <= 0) ? 'bg-slate-700 text-slate-400 cursor-not-allowed opacity-60' : 'bg-gradient-to-r from-cyan-600 to-blue-700 hover:from-cyan-500 hover:to-blue-600 text-white border border-cyan-200/35 shadow-[0_8px_22px_rgba(56,189,248,0.3)]'}`}>{claimCount === 2 ? 'File Double Lawsuit $50' : CARD_RULES.A.ui.actionLabel}</button>
        );
      })()}
      {getAvailableMoney(currentPlayer) < (claimCount === 2 ? 50 : 25) && <div className="mt-2 bg-red-500/10 border border-red-500 rounded-lg p-2 text-red-400 text-sm font-semibold">Need ${claimCount === 2 ? 50 : 25} uninsured money to file a lawsuit</div>}
    </>
  );
}

function StealContent({ claimCount, activePlayers, currentPlayer, selectedTargetIds, onToggleTarget, onAction }: any) {
  return (
    <>
      <p className="text-slate-400 text-sm">{CARD_RULES['7'].ui.targetPrompt}</p>
      <div className="space-y-2 max-h-40 overflow-y-auto">
        {activePlayers.filter((p: Player) => p.id !== currentPlayer.id).map((p: Player) => (
          <button key={p.id} onClick={() => onToggleTarget(p.id, claimCount === 2 ? 2 : 1)} className={`w-full min-w-0 break-words px-3 py-2.5 text-center text-[11px] font-black uppercase leading-snug tracking-[0.08em] [overflow-wrap:anywhere] transition-all rounded-lg border ${selectedTargetIds.includes(p.id) ? 'bg-cyan-500/25 border-cyan-300/55 text-cyan-100' : 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-cyan-300/40 hover:text-cyan-100'}`}>{p.player_name} ({p.cards?.length || 0} cards)</button>
        ))}
      </div>
      {selectedTargetIds.length === claimCount && <button onClick={() => onAction('steal')} className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-fuchsia-600 hover:from-cyan-400 hover:to-fuchsia-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/35 transition-all shadow-[0_8px_22px_rgba(34,211,238,0.32)]">{claimCount === 2 ? 'Seize Two Hands' : CARD_RULES['7'].ui.actionLabel}</button>}
    </>
  );
}

function InsuranceContent({ claimCount, currentPlayer, onAction }: any) {
  const getAvailableMoney = (p: Player) => getUninsuredMoney(p);
  const FIXED_AMOUNT = 100;
  return (
    <div className="space-y-2">
      <div className="min-w-0">
        <label className="block text-sm font-semibold text-slate-300 mb-2 break-words">{CARD_RULES['4'].name} Insurance (Fixed)</label>
        <div className="text-xs text-slate-400 mt-1 break-words">You can secure ${claimCount === 2 ? FIXED_AMOUNT * 2 : FIXED_AMOUNT}. Available unsecured: ${Math.max(0, getAvailableMoney(currentPlayer))}</div>
      </div>
      {getAvailableMoney(currentPlayer) >= (claimCount === 2 ? FIXED_AMOUNT * 2 : FIXED_AMOUNT) ? (
        <button onClick={() => onAction('insurance')} className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/35 transition-all shadow-[0_8px_22px_rgba(56,189,248,0.32)]">{claimCount === 2 ? 'Insure $200' : CARD_RULES['4'].ui.actionLabel}</button>
      ) : (
        <div className="text-red-400 text-sm text-center break-words">You need at least ${claimCount === 2 ? 200 : 100} unsecured money to use Merchantstein.</div>
      )}
    </div>
  );
}
