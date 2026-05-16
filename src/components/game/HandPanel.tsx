'use client';

import { ChevronUp, ChevronDown } from 'lucide-react';
import type { CardType, GameRoom, Player } from '@/src/lib/supabase';
import { CARDS } from '@/src/lib/supabase';
import GameCard from '@/src/components/GameCard';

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
  return (
    <div className={`fixed bottom-0 left-0 right-0 z-40 bg-slate-950/92 backdrop-blur-xl border-t border-cyan-400/20 px-2 sm:px-3 md:px-6 pb-2 sm:pb-3 md:pb-4 pt-2 md:pt-3 shadow-[0_-10px_40px_rgba(0,0,0,0.8)] ${
      leftSidebarOpen ? 'xl:left-[320px]' : 'xl:left-[48px]'
    } ${
      rightSidebarOpen ? 'xl:right-[320px]' : 'xl:right-[48px]'
    }`}>
      <div className="absolute inset-0 bg-gradient-to-br from-cyan-400/5 to-fuchsia-500/5 pointer-events-none"></div>
      <div className="relative z-10 max-w-5xl mx-auto">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm md:text-base font-black text-cyan-100 tracking-[0.16em] uppercase">Your Hand</h2>
          <button onClick={onToggleCollapse} className="inline-flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-cyan-300/40 bg-slate-900/70 text-cyan-100 text-[10px] sm:text-xs font-bold uppercase tracking-[0.12em]">
            {isHandCollapsed ? <ChevronUp className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <ChevronDown className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            <span className="hidden xs:inline">{isHandCollapsed ? 'Expand' : 'Collapse'}</span>
          </button>
        </div>

        {!isHandCollapsed && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3 mb-3">
              <button onClick={() => onSetHandMode('claim')} disabled={currentPhase === 'finished'} className={`flex items-center justify-center py-2 rounded-lg font-black uppercase text-[11px] tracking-[0.12em] border transition-all ${handMode === 'claim' ? 'bg-cyan-300 text-slate-950 border-cyan-300' : 'bg-slate-800 text-slate-200 border-slate-600'} disabled:opacity-50 disabled:cursor-not-allowed`}>Claim Cards</button>
              <button onClick={() => onSetHandMode('bluff')} disabled={currentPhase === 'finished'} className={`flex items-center justify-center py-2 rounded-lg font-black uppercase text-[11px] tracking-[0.12em] border transition-all ${handMode === 'bluff' ? 'bg-orange-300 text-slate-950 border-orange-300' : 'bg-slate-800 text-slate-200 border-slate-600'} disabled:opacity-50 disabled:cursor-not-allowed`}>Bluff Cards</button>
              <button onClick={onShowBluffModal} disabled={!canCallBluff} className="flex items-center justify-center bg-slate-800 text-slate-200 py-2 rounded-lg font-black uppercase text-[11px] tracking-[0.12em] border border-slate-600 disabled:opacity-50 disabled:cursor-not-allowed">Call Bluff</button>
              <button onClick={onChickenOut} disabled={!canUseHandActions} className="flex items-center justify-center bg-slate-800 text-slate-200 py-2 rounded-lg font-black uppercase text-[11px] tracking-[0.12em] border border-slate-600 hover:border-yellow-400 hover:text-yellow-300 disabled:opacity-50 disabled:cursor-not-allowed">Free Pass</button>
            </div>

            <div className="relative h-1 w-full bg-slate-800 rounded-full overflow-hidden mb-2">
              <div className="absolute left-0 top-0 h-full w-[65%] bg-gradient-to-r from-cyan-300 via-cyan-400 to-orange-300 shadow-[0_0_10px_#81ecff]" />
            </div>

            <div className="flex justify-between mb-3">
              <span className="text-[10px] font-black text-cyan-300 uppercase tracking-[0.2em]">{isMyTurn ? 'Decision Required' : 'Standby'}</span>
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">{currentPhase}</span>
            </div>

            <div className="mb-2 text-center text-xs font-bold text-slate-300 uppercase tracking-[0.14em]">
              {currentPhase === 'duel' ? 'Select Duel Card' : handMode === 'claim' ? 'Claim View (First 2 Cards)' : 'Bluff View (Remaining Cards)'}
            </div>

            <div className="mt-2 flex flex-col md:flex-row md:items-start md:justify-center gap-3 md:gap-4">
              <div className="flex-1">
                <div className="flex flex-wrap gap-2 sm:gap-3 justify-center md:justify-start perspective-1000">
                  {handCardsToShow.length > 0 ? (
                    handCardsToShow.map((card, idx) => (
                      <GameCard
                        key={`${card}-${idx}`}
                        card={card}
                        isSelected={claimedCard === card}
                        onClick={() => (currentPhase === 'duel' ? onDuelCardSelect(card) : onClaimCard(card))}
                        disabled={(currentPhase !== 'duel' && !canUseHandActions) || (currentPhase === 'duel' && !room.current_phase?.duel_pairs?.some((pair: string[]) => pair.includes(currentPlayer.id)))}
                        size={viewportWidth < 480 ? 'small' : viewportWidth < 640 ? 'small' : 'medium'}
                      />
                    ))
                  ) : (
                    <p className="text-slate-400 text-sm">{handMode === 'bluff' ? 'No extra cards available in bluff view.' : 'No cards in hand'}</p>
                  )}
                </div>
              </div>

              {currentPhase === 'duel' && room.current_phase?.duel_pairs?.some((pair: string[]) => pair.includes(currentPlayer.id)) && (selectedDuelCard || duelCardConfirmed) && (
                <div className="w-full md:w-[280px] md:shrink-0 p-3 rounded-xl border border-cyan-300/35 bg-gradient-to-br from-slate-900/90 to-slate-800/90 shadow-[0_0_16px_rgba(34,211,238,0.18)]">
                  {!duelCardConfirmed ? (
                    <div className="text-center md:text-left">
                      <p className="text-[10px] uppercase tracking-[0.12em] font-black text-cyan-300 mb-1">Duel Selection</p>
                      <p className="text-slate-100 mb-3 text-sm font-semibold">{selectedDuelCard} ({CARDS[selectedDuelCard!].name})</p>
                      <button onClick={onDuelCardConfirm} className="w-full px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black uppercase tracking-[0.08em] rounded-lg transition-all text-xs">Confirm Duel Card</button>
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
          </>
        )}

        {isHandCollapsed && (
          <div className="mt-2 text-xs text-slate-400 text-center">
            {isMyTurn ? 'Expand hand panel to play your move.' : `Waiting for ${currentTurnPlayer?.player_name || 'other players'}...`}
          </div>
        )}
      </div>
    </div>
  );
}
