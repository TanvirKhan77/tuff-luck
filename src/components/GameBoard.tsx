import { useState } from 'react';
import { Player, GameRoom, CardType, CARDS } from '../lib/supabase';
import GameCard from './GameCard';
import { Shield, AlertTriangle, TrendingUp } from 'lucide-react';
import { Copy, Check } from 'lucide-react';

interface GameBoardProps {
  room: GameRoom;
  players: Player[];
  currentPlayer: Player;
  onAction: (action: any) => void;
}

export default function GameBoard({ room, players, currentPlayer, onAction }: GameBoardProps) {
  const [claimedCard, setClaimedCard] = useState<CardType | null>(null);
  const [targetPlayer, setTargetPlayer] = useState<string | null>(null);
  const [showActionModal, setShowActionModal] = useState(false);
  const [showBluffModal, setShowBluffModal] = useState(false);
  const [investAmount, setInvestAmount] = useState<number>(0);
  const [investTarget, setInvestTarget] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<any>(null);

  // Room code copy state and handler MUST be inside the component
  const [roomCodeCopied, setRoomCodeCopied] = useState(false);
  const copyRoomCode = () => {
    navigator.clipboard.writeText(room.code);
    setRoomCodeCopied(true);
    setTimeout(() => setRoomCodeCopied(false), 1500);
  };
  const isMyTurn = room.current_phase?.currentPlayerIndex === currentPlayer.player_index;
  const currentPhase = room.status;
  const activePlayers = players.filter(p => p.is_active);
  const currentTurnPlayer = activePlayers[room.current_phase?.currentPlayerIndex || 0];

  // Derive latest broadcast action from room for shared prompts
  const phaseActions = room.current_phase?.actions || [];
  const lastAction = phaseActions.length > 0 ? phaseActions[phaseActions.length - 1] : null;
  const lastTaxIndex = phaseActions.reduce((pos, a, idx) => (a.type === 'tax' ? idx : pos), -1);
  const lastTaxAction = lastTaxIndex !== -1 ? phaseActions[lastTaxIndex] : null;
  const hasRespondedToLastTax =
    lastTaxIndex !== -1
      ? phaseActions.slice(lastTaxIndex + 1).some(
          (a) => (a.type === 'block_tax' || a.type === 'pay_tax') && a.playerId === currentPlayer.id
        )
      : false;
  const showTaxResponse =
    lastTaxAction &&
    lastTaxAction.playerId !== currentPlayer.id &&
    !hasRespondedToLastTax &&
    currentPhase !== 'duel';

  // Action that allows current player to call bluff:
  // - non-taxer can call bluff on a tax claim
  // - taxer can call bluff on a block claim
  const callBluffContextAction =
    (lastAction?.type === 'tax' && lastAction.playerId !== currentPlayer.id) ||
    (lastAction?.type === 'block_tax' && lastAction.taxerId === currentPlayer.id)
      ? lastAction
      : null;

  const canCallBluff = !!callBluffContextAction;

  const handleClaimCard = (card: CardType) => {
    if (!isMyTurn || currentPhase === 'duel') return;
    setClaimedCard(card);
    setShowActionModal(true);
  };

  const handleAction = (type: string) => {
    if (!claimedCard) return;

    const action: any = {
      type,
      playerId: currentPlayer.id,
      claimedCard,
      timestamp: Date.now()
    };

    switch (type) {
      case 'tax':
        if (claimedCard === 'K') {
          action.amount = 25;
          setPendingAction(action);
          onAction(action);
        }
        break;

      case 'insurance':
        if (claimedCard === '4' && currentPlayer.money >= 100) {
          action.amount = 100;
          onAction(action);
        }
        break;

      case 'bribe':
        if (claimedCard === 'Q' && targetPlayer && currentPlayer.money >= 25) {
          action.targetId = targetPlayer;
          action.cost = 25;
          onAction(action);
        }
        break;

      case 'lawsuit':
        if (claimedCard === 'A' && targetPlayer && currentPlayer.money >= 25) {
          action.targetId = targetPlayer;
          action.cost = 25;
          setPendingAction(action);
          onAction(action);
        }
        break;

      case 'steal':
        if (claimedCard === '7' && targetPlayer) {
          action.targetId = targetPlayer;
          setPendingAction(action);
          onAction(action);
        }
        break;

      case 'invest':
        if (claimedCard === 'J' && investAmount > 0 && investTarget) {
          action.amount = investAmount;
          action.targetId = investTarget;
          onAction(action);
        }
        break;

      case 'pass':
        onAction({ type: 'pass', playerId: currentPlayer.id });
        break;
    }

    setShowActionModal(false);
    setClaimedCard(null);
    setTargetPlayer(null);
    setInvestAmount(0);
    setInvestTarget(null);
  };

  const handleCallBluff = () => {
    // Use either local pendingAction or broadcast action (for tax/block)
    const target = pendingAction || callBluffContextAction;
    if (!target) return;

    onAction({
      type: 'call_bluff',
      playerId: currentPlayer.id,
      targetPlayerId: target.playerId,
      claimedCard: target.claimedCard,
      context: target.type // 'tax' or 'block_tax' or others
    });

    setShowBluffModal(false);
    setPendingAction(null);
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

  const getAvailableMoney = (player: Player) => {
    return player.money - player.insurance_amount - player.invested_amount;
  };

  const renderActionModal = () => {
    if (!showActionModal || !claimedCard) return null;
    const cardInfo = CARDS[claimedCard];

    return (
      <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
        <div className="bg-slate-800 rounded-2xl p-6 max-w-md w-full border-2 border-slate-700 shadow-2xl">
          <div className="bg-yellow-500/10 border border-yellow-500 rounded-lg p-3 mb-4">
            <p className="text-yellow-500 text-sm font-semibold">
              You are CLAIMING to have: {cardInfo.name}
            </p>
            <p className="text-slate-400 text-xs mt-1">
              Other players can call your bluff!
            </p>
          </div>

          <h3 className="text-2xl font-bold text-white mb-2">
            {cardInfo.name} - {claimedCard}
          </h3>
          <p className="text-slate-300 mb-6">{cardInfo.description}</p>

          <div className="space-y-3">
            {claimedCard === 'K' && (
              <button
                onClick={() => handleAction('tax')}
                className="w-full py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-lg transition-all"
              >
                TAX ALL PLAYERS $25
              </button>
            )}

            {claimedCard === 'Q' && (
              <>
                <p className="text-slate-400 text-sm">Select a target player to bribe:</p>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {activePlayers
                    .filter(p => p.id !== currentPlayer.id && p.insurance_amount > 0)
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
                        {p.player_name} (Insured: ${p.insurance_amount})
                      </button>
                    ))}
                </div>
                {targetPlayer && currentPlayer.money >= 25 && (
                  <button
                    onClick={() => handleAction('bribe')}
                    className="w-full py-3 bg-gradient-to-r from-pink-600 to-pink-700 hover:from-pink-500 hover:to-pink-600 text-white font-bold rounded-lg transition-all"
                  >
                    BRIBE - BREAK INSURANCE ($25)
                  </button>
                )}
                {currentPlayer.money < 25 && (
                  <p className="text-red-400 text-sm text-center">Need $25 to bribe!</p>
                )}
              </>
            )}

            {claimedCard === 'J' && (
              <>
                <p className="text-slate-400 text-sm">Invest in a duelist:</p>
                <div className="space-y-2 max-h-32 overflow-y-auto mb-3">
                  {activePlayers.map(p => (
                    <button
                      key={p.id}
                      onClick={() => setInvestTarget(p.id)}
                      className={`w-full py-2 px-4 rounded-lg font-bold transition-all ${
                        investTarget === p.id
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                      }`}
                    >
                      {p.player_name}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  placeholder="Investment amount"
                  value={investAmount || ''}
                  onChange={(e) => setInvestAmount(parseInt(e.target.value) || 0)}
                  max={getAvailableMoney(currentPlayer)}
                  className="w-full px-4 py-2 bg-slate-900 border-2 border-slate-700 rounded-lg text-white"
                />
                {investTarget && investAmount > 0 && investAmount <= getAvailableMoney(currentPlayer) && (
                  <button
                    onClick={() => handleAction('invest')}
                    className="w-full py-3 bg-gradient-to-r from-green-600 to-green-700 hover:from-green-500 hover:to-green-600 text-white font-bold rounded-lg transition-all"
                  >
                    INVEST ${investAmount}
                  </button>
                )}
              </>
            )}

            {claimedCard === 'A' && (
              <>
                <p className="text-slate-400 text-sm">Select a target for lawsuit:</p>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {activePlayers
                    .filter(p => p.id !== currentPlayer.id)
                    .map(p => {
                      const vulnerable = getAvailableMoney(p);
                      return (
                        <button
                          key={p.id}
                          onClick={() => setTargetPlayer(p.id)}
                          className={`w-full py-2 px-4 rounded-lg font-bold transition-all ${
                            targetPlayer === p.id
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                          }`}
                        >
                          {p.player_name} (Vulnerable: ${vulnerable})
                        </button>
                      );
                    })}
                </div>
                {targetPlayer && currentPlayer.money >= 25 && (
                  <button
                    onClick={() => handleAction('lawsuit')}
                    className="w-full py-3 bg-gradient-to-r from-slate-700 to-slate-900 hover:from-slate-600 hover:to-slate-800 text-white font-bold rounded-lg transition-all"
                  >
                    FILE LAWSUIT ($25)
                  </button>
                )}
              </>
            )}

            {claimedCard === '7' && (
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

            {claimedCard === '4' && (
              <>
                {currentPlayer.money >= 100 ? (
                  <button
                    onClick={() => handleAction('insurance')}
                    className="w-full py-3 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white font-bold rounded-lg transition-all"
                  >
                    SECURE $100
                  </button>
                ) : (
                  <p className="text-red-400 text-sm text-center">Need $100 to secure!</p>
                )}
              </>
            )}

            <button
              onClick={() => handleAction('pass')}
              className="w-full py-3 bg-slate-700 hover:bg-slate-600 text-white font-bold rounded-lg transition-all"
            >
              PASS TURN
            </button>

            <button
              onClick={() => {
                setShowActionModal(false);
                setClaimedCard(null);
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
        <div className="bg-slate-800 rounded-2xl shadow-2xl p-6 mb-6 border border-slate-700">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-3xl font-black text-white mb-1">TUFF LUCK</h1>
              <p className="text-emerald-500 font-bold">{getPhaseDisplay()}</p>
            </div>
            <div className="text-right">
              <div className="text-slate-400 text-sm">POT</div>
              <div className="text-3xl font-black text-yellow-500">${room.pot}</div>
              {/* Always show room code with copy */}
              <div className="mt-3 inline-flex items-center gap-2 bg-slate-900 px-3 py-2 rounded-full border border-slate-700">
                <span className="text-slate-400 text-xs font-semibold">ROOM</span>
                <span className="text-sm font-black text-emerald-500 tracking-widest">{room.code}</span>
                <button
                  onClick={copyRoomCode}
                  className="p-1 hover:bg-slate-800 rounded-md transition-colors"
                  title="Copy room code"
                >
                  {roomCodeCopied ? (
                    <Check className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <Copy className="w-4 h-4 text-slate-400" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>

        {currentTurnPlayer && !isMyTurn && currentPhase !== 'duel' && (
          <div className="bg-yellow-500/10 border-2 border-yellow-500 rounded-xl p-4 mb-6">
            <p className="text-yellow-500 font-bold text-center">
              {currentTurnPlayer.player_name}'s Turn
            </p>
          </div>
        )}

        {canCallBluff && (
          <div className="bg-red-500/10 border-2 border-red-500 rounded-xl p-4 mb-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <AlertTriangle className="w-6 h-6 text-red-500" />
                <div>
                  <p className="text-red-500 font-bold">
                    {players.find(p => p.id === pendingAction.playerId)?.player_name} claims to have {CARDS[pendingAction.claimedCard as CardType].name}
                  </p>
                  <p className="text-slate-400 text-sm">Do you think they're bluffing?</p>
                </div>
              </div>
              <button
                onClick={() => setShowBluffModal(true)}
                className="px-6 py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-lg transition-all"
              >
                CALL BLUFF
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          {activePlayers.map((player, idx) => (
            <div
              key={player.id}
              className={`bg-slate-800 rounded-xl p-4 border-2 ${
                player.id === currentPlayer.id
                  ? 'border-emerald-600'
                  : room.current_phase?.currentPlayerIndex === idx && currentPhase !== 'duel'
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

              <div className="space-y-1 text-xs">
                {player.insurance_amount > 0 && (
                  <div className="flex items-center gap-2 text-blue-400">
                    <Shield className="w-3 h-3" />
                    <span>Secured: ${player.insurance_amount}</span>
                  </div>
                )}
                {player.invested_amount > 0 && (
                  <div className="flex items-center gap-2 text-green-400">
                    <TrendingUp className="w-3 h-3" />
                    <span>Invested: ${player.invested_amount}</span>
                  </div>
                )}
                {getAvailableMoney(player) > 0 && (
                  <div className="text-slate-400">
                    Available: ${getAvailableMoney(player)}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="bg-slate-800 rounded-2xl shadow-2xl p-6 border border-slate-700">
          <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
            YOUR HAND
            {isMyTurn && currentPhase !== 'duel' && (
              <span className="text-sm bg-yellow-500 text-slate-900 px-3 py-1 rounded-full font-black animate-pulse">
                YOUR TURN - CLAIM A CARD
              </span>
            )}
          </h2>

          <div className="flex flex-wrap gap-4 justify-center">
            {currentPlayer.cards && currentPlayer.cards.length > 0 ? (
              currentPlayer.cards.map((card, idx) => (
                <GameCard
                  key={idx}
                  card={card}
                  isSelected={claimedCard === card}
                  onClick={() =>
                    currentPhase === 'duel'
                      ? handleDuelCardSelect(card)
                      : handleClaimCard(card)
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

      {showBluffModal && pendingAction && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-2xl p-6 max-w-md w-full border-2 border-red-500 shadow-2xl">
            <h3 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
              <AlertTriangle className="w-6 h-6 text-red-500" />
              CALL BLUFF?
            </h3>
            <p className="text-slate-300 mb-4">
              Are you sure you want to call {players.find(p => p.id === pendingAction.playerId)?.player_name}'s bluff?
            </p>
            <div className="bg-red-500/10 border border-red-500 rounded-lg p-3 mb-6">
              <p className="text-red-400 text-sm font-semibold">WARNING:</p>
              <p className="text-slate-400 text-xs mt-1">
                If you're wrong, you must pay $100 or lose a card. Secured/invested money cannot be used.
              </p>
            </div>
            <div className="space-y-3">
              <button
                onClick={handleCallBluff}
                className="w-full py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-lg transition-all"
              >
                YES, CALL BLUFF
              </button>
              <button
                onClick={() => setShowBluffModal(false)}
                className="w-full py-2 bg-slate-700 hover:bg-slate-600 text-white font-semibold rounded-lg transition-all"
              >
                CANCEL
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
