'use client';

import { ChevronUp, ChevronDown } from 'lucide-react';
import type { CardType, GameRoom, Player } from '@/src/lib/supabase';
import { CARDS } from '@/src/lib/supabase';
import GameCard from '@/src/components/GameCard';
import { getCurrentDuelPair } from '@/src/lib/gameLogic';

interface Props {
  currentPlayer: Player;
  handCardsToShow: CardType[];
  claimedCard: CardType | null;
  handMode: 'claim' | 'bluff';
  isHandCollapsed: boolean;
  isMyTurn: boolean;
  canUseHandActions: boolean;
  canCallBluff: boolean;
  currentPhase: string;
  currentTurnPlayer: Player | null;
  room: GameRoom;
  selectedDuelCard: CardType | null;
  duelCardConfirmed: boolean;
  viewportWidth: number;
  headerTurnLabel: string;
  leftSidebarOpen?: boolean;
  rightSidebarOpen?: boolean;
  onToggleCollapse: () => void;
  onSetHandMode: (mode: 'claim' | 'bluff') => void;
  onClaimCard: (card: CardType) => void;
  onDuelCardSelect: (card: CardType) => void;
  onDuelCardConfirm: () => void;
  onShowBluffModal: () => void;
  onChickenOut: () => void;
}

export default function HandPanel({
  currentPlayer, handCardsToShow, claimedCard, handMode, isHandCollapsed,
  isMyTurn, canUseHandActions, canCallBluff, currentPhase, currentTurnPlayer,
  room, selectedDuelCard, duelCardConfirmed, viewportWidth, headerTurnLabel,
  leftSidebarOpen = true, rightSidebarOpen = true,
  onToggleCollapse, onSetHandMode, onClaimCard, onDuelCardSelect, onDuelCardConfirm,
  onShowBluffModal, onChickenOut
}: Props) {
  const activeDuelPair = getCurrentDuelPair(
    room.current_phase?.duel_pairs || [],
    room.current_phase?.pairs_resolved || []
  );
  const isActiveDuelist = activeDuelPair?.includes(currentPlayer.id) ?? false;
  const handCardSize = viewportWidth < 640 ? 'small' : viewportWidth >= 1280 ? 'large' : 'medium';

  return (
    <section
      aria-labelledby="player-hand-title"
      className={`relative z-40 mx-0 max-h-[min(60dvh,36rem)] shrink-0 overflow-y-auto overscroll-contain border-t border-cyan-400/20 bg-slate-950/95 px-2 pb-[calc(0.5rem_+_env(safe-area-inset-bottom))] pt-2 shadow-[0_-10px_40px_rgba(0,0,0,0.8)] backdrop-blur-xl sm:px-3 sm:pb-[calc(0.75rem_+_env(safe-area-inset-bottom))] md:px-6 md:pb-[calc(1rem_+_env(safe-area-inset-bottom))] md:pt-3 game-scrollbar ${
      leftSidebarOpen ? 'xl:ml-80' : 'xl:ml-12'
    } ${
      rightSidebarOpen ? 'xl:mr-80' : 'xl:mr-12'
    }`}>
      <div className="absolute inset-0 bg-gradient-to-br from-cyan-400/5 to-fuchsia-500/5 pointer-events-none"></div>
      <div className="relative z-10 mx-auto w-full max-w-7xl">
        <div className="sticky top-0 z-20 -mx-2 -mt-2 flex items-center justify-between gap-3 border-b border-cyan-400/10 bg-slate-950/95 px-2 pb-2 pt-2 backdrop-blur-xl sm:-mx-3 sm:px-3 md:-mx-6 md:-mt-3 md:px-6 md:pt-3">
          <div className="min-w-0">
            <h2 id="player-hand-title" className="text-sm md:text-base font-black text-cyan-100 tracking-[0.16em] uppercase">Your Hand</h2>
            <p className="max-w-[10rem] truncate text-[9px] font-semibold text-slate-400 sm:max-w-xs sm:text-[10px]">{headerTurnLabel}</p>
          </div>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={!isHandCollapsed}
            aria-controls="player-hand-content"
            className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-cyan-300/40 bg-slate-900/70 px-2 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-cyan-100 transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 sm:gap-2 sm:px-3 sm:text-xs"
          >
            {isHandCollapsed ? <ChevronUp className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <ChevronDown className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            <span className="hidden xs:inline">{isHandCollapsed ? 'Expand' : 'Collapse'}</span>
          </button>
        </div>

        {!isHandCollapsed && (
          <div id="player-hand-content">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3 mb-3">
              <button type="button" aria-pressed={handMode === 'claim'} onClick={() => onSetHandMode('claim')} disabled={currentPhase === 'finished'} className={`flex min-h-11 items-center justify-center rounded-lg border py-2 text-[11px] font-black uppercase tracking-[0.12em] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 ${handMode === 'claim' ? 'bg-cyan-300 text-slate-950 border-cyan-300' : 'bg-slate-800 text-slate-200 border-slate-600'} disabled:opacity-50 disabled:cursor-not-allowed`}>Claim Cards</button>
              <button type="button" aria-pressed={handMode === 'bluff'} onClick={() => onSetHandMode('bluff')} disabled={currentPhase === 'finished'} className={`flex min-h-11 items-center justify-center rounded-lg border py-2 text-[11px] font-black uppercase tracking-[0.12em] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 ${handMode === 'bluff' ? 'bg-orange-300 text-slate-950 border-orange-300' : 'bg-slate-800 text-slate-200 border-slate-600'} disabled:opacity-50 disabled:cursor-not-allowed`}>Bluff Cards</button>
              <button type="button" onClick={onShowBluffModal} disabled={!canCallBluff} className="flex min-h-11 items-center justify-center rounded-lg border border-slate-600 bg-slate-800 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 disabled:cursor-not-allowed disabled:opacity-50">Call Bluff</button>
              <button type="button" onClick={onChickenOut} disabled={!canUseHandActions} className="flex min-h-11 items-center justify-center rounded-lg border border-slate-600 bg-slate-800 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-slate-200 hover:border-yellow-400 hover:text-yellow-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-200 disabled:cursor-not-allowed disabled:opacity-50">Free Pass</button>
            </div>

            <div aria-hidden="true" className="relative mb-2 hidden h-1 w-full overflow-hidden rounded-full bg-slate-800 sm:block">
              <div className="absolute left-0 top-0 h-full w-[65%] bg-gradient-to-r from-cyan-300 via-cyan-400 to-orange-300 shadow-[0_0_10px_#81ecff]" />
            </div>

            <div className="mb-3 hidden justify-between sm:flex">
              <span className="text-[10px] font-black text-cyan-300 uppercase tracking-[0.2em]">{isMyTurn ? 'Decision Required' : 'Standby'}</span>
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">{currentPhase}</span>
            </div>

            <div className="mb-2 text-center text-xs font-bold text-slate-300 uppercase tracking-[0.14em]">
              {currentPhase === 'duel' ? 'Select Duel Card' : handMode === 'claim' ? 'Claim View (First 2 Cards)' : 'Bluff View (Remaining Cards)'}
            </div>

            <div className="mt-2 flex flex-col md:flex-row md:items-start md:justify-center gap-3 md:gap-4">
              <div className="min-w-0 flex-1">
                <div className="game-scrollbar w-full overflow-x-auto overscroll-x-contain pb-2 perspective-1000">
                  <div className="flex w-max min-w-full snap-x snap-mandatory justify-center gap-2 px-1 sm:gap-3 xl:gap-6 xl:py-2">
                  {handCardsToShow.length > 0 ? (
                    handCardsToShow.map((card, idx) => (
                      <div key={`${card}-${idx}`} className="snap-start">
                        <GameCard
                          card={card}
                          isSelected={claimedCard === card}
                          onClick={() => (currentPhase === 'duel' ? onDuelCardSelect(card) : onClaimCard(card))}
                          disabled={(currentPhase !== 'duel' && !canUseHandActions) || (currentPhase === 'duel' && !isActiveDuelist)}
                          size={handCardSize}
                        />
                      </div>
                    ))
                  ) : (
                    <p className="text-slate-400 text-sm">{handMode === 'bluff' ? 'No extra cards available in bluff view.' : 'No cards in hand'}</p>
                  )}
                  </div>
                </div>
              </div>

              {currentPhase === 'duel' && isActiveDuelist && (selectedDuelCard || duelCardConfirmed) && (
                <div className="w-full md:w-[280px] md:shrink-0 p-3 rounded-xl border border-cyan-300/35 bg-gradient-to-br from-slate-900/90 to-slate-800/90 shadow-[0_0_16px_rgba(34,211,238,0.18)]">
                  {!duelCardConfirmed ? (
                    <div className="text-center md:text-left">
                      <p className="text-[10px] uppercase tracking-[0.12em] font-black text-cyan-300 mb-1">Duel Selection</p>
                      <p className="text-slate-100 mb-3 text-sm font-semibold">{selectedDuelCard} ({CARDS[selectedDuelCard!].name})</p>
                      <button type="button" onClick={onDuelCardConfirm} className="min-h-11 w-full rounded-lg bg-emerald-500 px-4 py-2 text-xs font-black uppercase tracking-[0.08em] text-slate-950 transition-all hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200">Confirm Duel Card</button>
                    </div>
                  ) : (
                    <div className="text-center md:text-left">
                      <p className="text-[10px] uppercase tracking-[0.12em] font-black text-emerald-300 mb-1">Duel Locked</p>
                      <p className="text-emerald-200 font-bold text-sm">Card confirmed. Waiting for other players...</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {isHandCollapsed && (
          <div aria-live="polite" className="mt-2 text-xs text-slate-400 text-center">
            {isMyTurn ? 'Expand hand panel to play your move.' : `Waiting for ${currentTurnPlayer?.player_name || 'other players'}...`}
          </div>
        )}
      </div>
    </section>
  );
}
