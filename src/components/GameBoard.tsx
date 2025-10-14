import { useState, useEffect } from 'react';
import { Player, GameRoom, CardType, CARDS } from '../lib/supabase';
import { supabase } from '../lib/supabase';
import GameCard from './GameCard';
import { DollarSign, Shield, AlertTriangle, TrendingUp, Scale, Zap, Users } from 'lucide-react';
import { getDuelWinner } from '../lib/gameLogic';

interface GameBoardProps {
  room: GameRoom;
  players: Player[];
  currentPlayer: Player;
  onAction: (action: any) => void;
}

export default function GameBoard({ room, players, currentPlayer, onAction }: GameBoardProps) {
  const [selectedCard, setSelectedCard] = useState<CardType | null>(null);
  const [targetPlayer, setTargetPlayer] = useState<string | null>(null);
  const [showActionModal, setShowActionModal] = useState(false);
  const [actionType, setActionType] = useState<string | null>(null);
  const [duelCards, setDuelCards] = useState<{ player1: CardType | null; player2: CardType | null }>({ player1: null, player2: null });

  const isMyTurn = room.current_phase?.currentPlayerIndex === currentPlayer.player_index;
  const currentPhase = room.status;
  const activePlayers = players.filter(p => p.is_active);

  const handleCardClick = (card: CardType) => {
    if (!isMyTurn || currentPhase === 'duel') return;

    setSelectedCard(card);
    setShowActionModal(true);
  };

  const handleAction = (type: string) => {
    if (!selectedCard) return;

    switch (type) {
      case 'tax':
        if (selectedCard === 'K') {
          onAction({
            type: 'tax',
            playerId: currentPlayer.id,
            card: selectedCard,
            amount: 25
          });
          setShowActionModal(false);
          setSelectedCard(null);
        }
        break;

      case 'insurance':
        if (selectedCard === '4' && currentPlayer.money >= 100) {
          onAction({
            type: 'insurance',
            playerId: currentPlayer.id,
            card: selectedCard,
            amount: 100
          });
          setShowActionModal(false);
          setSelectedCard(null);
        }
        break;

      case 'lawsuit':
        if (selectedCard === 'A' && targetPlayer && currentPlayer.money >= 25) {
          onAction({
            type: 'lawsuit',
            playerId: currentPlayer.id,
            targetId: targetPlayer,
            card: selectedCard,
            cost: 25
          });
          setShowActionModal(false);
          setSelectedCard(null);
          setTargetPlayer(null);
        }
        break;

      case 'steal':
        if (selectedCard === '7' && targetPlayer) {
          onAction({
            type: 'steal',
            playerId: currentPlayer.id,
            targetId: targetPlayer,
            card: selectedCard
          });
          setShowActionModal(false);
          setSelectedCard(null);
          setTargetPlayer(null);
        }
        break;

      case 'pass':
        onAction({
          type: 'pass',
          playerId: currentPlayer.id
        });
        setShowActionModal(false);
        setSelectedCard(null);
        break;
    }
  };

  const handleDuelCardSelect = (card: CardType) => {
    if (currentPhase !== 'duel') return;

    const isDuelist = room.current_phase?.duelists?.includes(currentPlayer.id);
    if (!isDuelist) return;

    onAction({
      type: 'duel_card',
      playerId: currentPlayer.id,
      card: card
    });
  };

  const getPhaseDisplay = () => {
    switch (currentPhase) {
      case 'transaction_1':
        return 'TRANSACTION ROUND 1';
      case 'transaction_2':
        return 'TRANSACTION ROUND 2';
      case 'duel':
        return 'DUEL PHASE';
      default:
        return 'GAME';
    }
  };

  const renderActionModal = () => {
    if (!showActionModal || !selectedCard) return null;

    const cardInfo = CARDS[selectedCard];

    return (
      <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
        <div className="bg-slate-800 rounded-2xl p-6 max-w-md w-full border-2 border-slate-700 shadow-2xl">
          <h3 className="text-2xl font-bold text-white mb-4">
            {cardInfo.name} - {selectedCard}
          </h3>
          <p className="text-slate-300 mb-6">{cardInfo.description}</p>

          <div className="space-y-3">
            {selectedCard === 'K' && (
              <button
                onClick={() => handleAction('tax')}
                className="w-full py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-lg transition-all"
              >
                TAX ALL PLAYERS $25
              </button>
            )}

            {selectedCard === 'Q' && (
              <>
                <button
                  onClick={() => handleAction('bribe')}
                  className="w-full py-3 bg-gradient-to-r from-pink-600 to-pink-700 hover:from-pink-500 hover:to-pink-600 text-white font-bold rounded-lg transition-all"
                >
                  BRIBE ($25)
                </button>
                <button
                  onClick={() => handleAction('bank')}
                  className="w-full py-3 bg-gradient-to-r from-pink-600 to-pink-700 hover:from-pink-500 hover:to-pink-600 text-white font-bold rounded-lg transition-all"
                >
                  BANK
                </button>
              </>
            )}

            {selectedCard === 'J' && (
              <button
                onClick={() => handleAction('invest')}
                className="w-full py-3 bg-gradient-to-r from-green-600 to-green-700 hover:from-green-500 hover:to-green-600 text-white font-bold rounded-lg transition-all"
              >
                INVEST IN DUEL
              </button>
            )}

            {selectedCard === 'A' && (
              <>
                <p className="text-slate-400 text-sm">Select a target player:</p>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {activePlayers
                    .filter(p => p.id !== currentPlayer.id)
                    .map(p => (
                      <button
                        key={p.id}
                        onClick={() => setTargetPlayer(p.id)}
                        className={`w-full py-2 px-4 rounded-lg font-bold transition-all ${
                          targetPlayer === p.id
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                        }`}
                      >
                        {p.player_name} (${p.money})
                      </button>
                    ))}
                </div>
                {targetPlayer && currentPlayer.money >= 25 && (
                  <button
                    onClick={() => handleAction('lawsuit')}
                    className="w-full py-3 bg-gradient-to-r from-slate-700 to-slate-900 hover:from-slate-600 hover:to-slate-800 text-white font-bold rounded-lg transition-all"
                  >
                    FILE LAWSUIT ($25)
                  </button>
                )}
                {currentPlayer.money < 25 && (
                  <p className="text-red-400 text-sm text-center">Not enough money!</p>
                )}
              </>
            )}

            {selectedCard === '7' && (
              <>
                <p className="text-slate-400 text-sm">Select a target to steal from:</p>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {activePlayers
                    .filter(p => p.id !== currentPlayer.id)
                    .map(p => (
                      <button
                        key={p.id}
                        onClick={() => setTargetPlayer(p.id)}
                        className={`w-full py-2 px-4 rounded-lg font-bold transition-all ${
                          targetPlayer === p.id
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                        }`}
                      >
                        {p.player_name} ({p.cards?.length || 0} cards)
                      </button>
                    ))}
                </div>
                {targetPlayer && (
                  <button
                    onClick={() => handleAction('steal')}
                    className="w-full py-3 bg-gradient-to-r from-orange-600 to-orange-700 hover:from-orange-500 hover:to-orange-600 text-white font-bold rounded-lg transition-all"
                  >
                    STEAL HAND
                  </button>
                )}
              </>
            )}

            {selectedCard === '4' && (
              <>
                {currentPlayer.money >= 100 ? (
                  <button
                    onClick={() => handleAction('insurance')}
                    className="w-full py-3 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white font-bold rounded-lg transition-all"
                  >
                    BUY INSURANCE ($100)
                  </button>
                ) : (
                  <p className="text-red-400 text-sm text-center">Need $100 for insurance!</p>
                )}
              </>
            )}

            <button
              onClick={() => handleAction('pass')}
              className="w-full py-3 bg-slate-700 hover:bg-slate-600 text-white font-bold rounded-lg transition-all"
            >
              PASS / SKIP TURN
            </button>

            <button
              onClick={() => {
                setShowActionModal(false);
                setSelectedCard(null);
                setTargetPlayer(null);
              }}
              className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-slate-300 font-semibold rounded-lg transition-all"
            >
              CANCEL
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 p-4">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="bg-slate-800 rounded-2xl shadow-2xl p-6 mb-6 border border-slate-700">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-3xl font-black text-white mb-1">TUFF LUCK</h1>
              <p className="text-emerald-500 font-bold">{getPhaseDisplay()}</p>
            </div>
            <div className="text-right">
              <div className="text-slate-400 text-sm">POT</div>
              <div className="text-3xl font-black text-yellow-500">${room.pot}</div>
            </div>
          </div>
        </div>

        {/* Players Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          {activePlayers.map((player, idx) => (
            <div
              key={player.id}
              className={`bg-slate-800 rounded-xl p-4 border-2 ${
                player.id === currentPlayer.id
                  ? 'border-emerald-600'
                  : isMyTurn && room.current_phase?.currentPlayerIndex === idx
                  ? 'border-yellow-500'
                  : 'border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="w-10 h-10 bg-gradient-to-br from-emerald-600 to-emerald-800 rounded-full flex items-center justify-center font-black text-white">
                    {idx + 1}
                  </div>
                  <div>
                    <div className="font-bold text-white">{player.player_name}</div>
                    {player.id === currentPlayer.id && (
                      <span className="text-xs text-emerald-500 font-semibold">YOU</span>
                    )}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-2xl font-black text-yellow-500">${player.money}</div>
                  <div className="text-xs text-slate-400">{player.cards?.length || 0} cards</div>
                </div>
              </div>

              {player.insurance_amount > 0 && (
                <div className="flex items-center gap-2 text-blue-400 text-sm">
                  <Shield className="w-4 h-4" />
                  <span>Insured: ${player.insurance_amount}</span>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Current Player's Hand */}
        <div className="bg-slate-800 rounded-2xl shadow-2xl p-6 border border-slate-700">
          <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
            YOUR HAND
            {isMyTurn && currentPhase !== 'duel' && (
              <span className="text-sm bg-yellow-500 text-slate-900 px-3 py-1 rounded-full font-black animate-pulse">
                YOUR TURN
              </span>
            )}
          </h2>

          <div className="flex flex-wrap gap-4 justify-center">
            {currentPlayer.cards && currentPlayer.cards.length > 0 ? (
              currentPlayer.cards.map((card, idx) => (
                <GameCard
                  key={idx}
                  card={card}
                  isSelected={selectedCard === card}
                  onClick={() =>
                    currentPhase === 'duel'
                      ? handleDuelCardSelect(card)
                      : handleCardClick(card)
                  }
                  disabled={
                    (!isMyTurn && currentPhase !== 'duel') ||
                    (currentPhase === 'duel' && !room.current_phase?.duelists?.includes(currentPlayer.id))
                  }
                  size="large"
                />
              ))
            ) : (
              <p className="text-slate-400">No cards in hand</p>
            )}
          </div>
        </div>
      </div>

      {renderActionModal()}
    </div>
  );
}
