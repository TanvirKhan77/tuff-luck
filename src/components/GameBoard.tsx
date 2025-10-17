import { useState, useEffect } from 'react';
import { Player, GameRoom, CardType, CARDS } from '../lib/supabase';
import { getCardIcon } from '../lib/gameLogic';
import GameCard from './GameCard';
import { Shield, AlertTriangle, TrendingUp, LogOut } from 'lucide-react';
import { Copy, Check } from 'lucide-react';
import { supabase } from '../lib/supabase';

interface GameBoardProps {
  room: GameRoom;
  players: Player[];
  currentPlayer: Player;
  onAction: (action: any) => void;
  cardLossSelection?: {
    reason: string;
    callerName: string;
    targetName: string;
  } | null;
  onCardLossSelectionChange?: (selection: any) => void;
  cardSelection?: {
    action: string;
    targetPlayer: string;
    amount: number;
  } | null;
  onCardSelectionChange?: (selection: any) => void;
}

export default function GameBoard({ room, players, currentPlayer, onAction, cardLossSelection, onCardLossSelectionChange, cardSelection, onCardSelectionChange }: GameBoardProps) {
  const [claimedCard, setClaimedCard] = useState<CardType | null>(null);
  const [targetPlayer, setTargetPlayer] = useState<string | null>(null);
  const [showActionModal, setShowActionModal] = useState(false);
  const [showBluffModal, setShowBluffModal] = useState(false);
  const [investAmount, setInvestAmount] = useState<number>(0);
  const [investTarget, setInvestTarget] = useState<string | null>(null);
  const [insuranceAmount, setInsuranceAmount] = useState<number>(0);
  const [pendingAction, setPendingAction] = useState<any>(null);
  const [showCardSelection, setShowCardSelection] = useState(false);
  const [availableCards, setAvailableCards] = useState<CardType[]>([]);
  const [selectedCards, setSelectedCards] = useState<CardType[]>([]);
  const [stealTargetPlayer, setStealTargetPlayer] = useState<string | null>(null);
  const [stealClaimedCard, setStealClaimedCard] = useState<CardType | null>(null);
  const [lastProcessedActionId, setLastProcessedActionId] = useState<string | null>(null);
  const [selectedDuelCard, setSelectedDuelCard] = useState<CardType | null>(null);
  const [duelCardConfirmed, setDuelCardConfirmed] = useState<boolean>(false);
  const [showCardLossSelection, setShowCardLossSelection] = useState(false);
const [cardLossContext, setCardLossContext] = useState<{
  reason: string;
  callerName: string;
} | null>(null);
const [investBluffMinimized, setInvestBluffMinimized] = useState(false);

  // Room code copy state and handler MUST be inside the component
  const [roomCodeCopied, setRoomCodeCopied] = useState(false);
  const copyRoomCode = async () => {
    await navigator.clipboard.writeText(room.code);
    setRoomCodeCopied(true);
    setTimeout(() => setRoomCodeCopied(false), 1500);
  };

  const handleExit = () => {
    const ok = window.confirm('Exit the game?');
    if (ok) {
      window.location.reload();
    }
  };

  // Handle card loss selection from App.tsx
  useEffect(() => {
    if (cardLossSelection && onCardLossSelectionChange) {
      setCardLossContext({
        reason: cardLossSelection.reason,
        callerName: cardLossSelection.callerName
      });
      setShowCardLossSelection(true);
      // Clear the selection in App.tsx
      onCardLossSelectionChange(null);
    }
  }, [cardLossSelection, onCardLossSelectionChange]);

  // Handle card selection for steal after bluff call
  useEffect(() => {
    if (cardSelection && onCardSelectionChange) {
      if (cardSelection.action === 'steal_after_bluff') {
        // Find the target player's cards
        const targetPlayer = players.find(p => p.player_name === cardSelection.targetPlayer);
        if (targetPlayer) {
          // Combine thief's cards with target's cards for selection
          const combinedCards = [...currentPlayer.cards, ...targetPlayer.cards];
          setAvailableCards(combinedCards);
          setSelectedCards([]);
          setStealTargetPlayer(cardSelection.targetPlayer);
          setStealClaimedCard('7');
          setShowCardSelection(true);
        }
        // Clear the selection in App.tsx
        onCardSelectionChange(null);
      }
    }
  }, [cardSelection, onCardSelectionChange, players, currentPlayer.cards]);
  const activePlayers = players.filter(p => p.is_active);
  const currentTurnPlayer = activePlayers[room.current_phase?.currentPlayerIndex || 0];
  const isMyTurn = currentTurnPlayer?.id === currentPlayer.id;
  const currentPhase = room.status;

  // Derive latest broadcast action from room for shared prompts
  const phaseActions = room.current_phase?.actions || [];
  const lastAction = phaseActions.length > 0 ? phaseActions[phaseActions.length - 1] : null;
  const lastTaxIndex = phaseActions.reduce((pos, a, idx) => (a.type === 'tax' ? idx : pos), -1);
  const lastTaxAction = lastTaxIndex !== -1 ? phaseActions[lastTaxIndex] : null;
  // Include call_bluff as a valid tax response
  const hasRespondedToLastTax =
    lastTaxIndex !== -1
      ? phaseActions.slice(lastTaxIndex + 1).some(
          (a) =>
            ((a.type === 'block_tax' || a.type === 'pay_tax') && a.playerId === currentPlayer.id) ||
            (a.type === 'call_bluff' &&
              a.playerId === currentPlayer.id &&
              (a.context === 'tax' || a.context === 'block_tax'))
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
  // - target can call bluff on a steal claim
  // - anyone can call bluff on an insurance claim
  const callBluffContextAction =
    [...phaseActions].reverse().find((a) => {
      if (currentPhase === 'duel') return false;

      if (a.type === 'tax') {
        // Show Shark tax response only to taxed players who haven't responded to THIS tax yet
        const idx = phaseActions.findIndex((x) => x === a);
        const afterTax = idx !== -1 ? phaseActions.slice(idx + 1) : [];
        const hasRespondedToThisTax = afterTax.some(
          (r) =>
            ((r.type === 'block_tax' || r.type === 'pay_tax') && r.playerId === currentPlayer.id) ||
            (r.type === 'call_bluff' &&
              r.playerId === currentPlayer.id &&
              (r.context === 'tax' || r.context === 'block_tax'))
        );
        const myCharge = (a.charges?.[currentPlayer.id] || 0) > 0;

        return a.playerId !== currentPlayer.id && myCharge && !hasRespondedToThisTax;
      }

      if (a.type === 'block_tax') {
        return (
          a.taxerId === currentPlayer.id &&
          !phaseActions.some(
            (r) =>
              (r.type === 'call_bluff' &&
                r.context === 'block_tax' &&
                r.targetPlayerId === a.playerId) ||
              (r.type === 'ignore_block' &&
                r.context === 'block_tax' &&
                r.targetPlayerId === a.playerId)
          )
        );
      }

      if (a.type === 'steal') {
        return (
          a.targetId === currentPlayer.id &&
          !phaseActions.some(
            (r) =>
              r.type === 'call_bluff' &&
              r.context === 'steal' &&
              r.targetPlayerId === a.playerId
          )
        );
      }

      if (a.type === 'invest') {
        // Only non-investors should see the banner
        if (a.playerId === currentPlayer.id) return false;

        // Only hide if THIS invest has resolved after it
        const idx = phaseActions.findIndex((x) => x === a);
        const afterInvest = phaseActions.slice(idx + 1);
        const resolved = afterInvest.some(
          (r) =>
            (r.type === 'call_bluff' &&
              r.context === 'invest' &&
              r.targetPlayerId === a.playerId &&
              typeof r.wasCorrect !== 'undefined') ||
            r.type === 'ignore_invest'
        );

        return !resolved;
      }

      if (a.type === 'insurance') {
        return (
          a.playerId !== currentPlayer.id &&
          !phaseActions.some(
            (r) =>
              (r.type === 'call_bluff' &&
                r.context === 'insurance' &&
                r.targetPlayerId === a.playerId) ||
              r.type === 'ignore_insurance'
          )
        );
      }

      if (a.type === 'lawsuit') {
        const idx = phaseActions.findIndex((x) => x === a);
        const afterLawsuit = phaseActions.slice(idx + 1);
        const resolved = afterLawsuit.some(
          (r) =>
            (r.type === 'call_bluff' &&
              r.context === 'lawsuit' &&
              r.targetPlayerId === a.playerId &&
              typeof r.wasCorrect !== 'undefined') ||
            (r.type === 'ignore_lawsuit' &&
              r.playerId === a.targetId)
        );
        return a.targetId === currentPlayer.id && !resolved;
      }

      return false;
    }) || null;

  // Find all pending blocks that the current player (taxer) can call bluff on
  const pendingTaxBlocks = phaseActions.filter(action => 
    action.type === 'block_tax' && 
    action.taxerId === currentPlayer.id &&
    !phaseActions.some(response => 
      (response.type === 'call_bluff' && 
       response.targetPlayerId === action.playerId &&
       response.context === 'block_tax') ||
      (response.type === 'ignore_block' && 
       response.targetPlayerId === action.playerId &&
       response.context === 'block_tax')
    )
  );

  // Find all pending steal blocks that the current player (thief) can call bluff on
  const pendingStealBlocks = phaseActions.filter(action => 
    action.type === 'block_steal' && 
    action.thiefId === currentPlayer.id &&
    !phaseActions.some(response => 
      (response.type === 'call_bluff' && 
       response.targetPlayerId === action.playerId &&
       response.context === 'block_steal') ||
      (response.type === 'ignore_block' && 
       response.targetPlayerId === action.playerId &&
       response.context === 'block_steal')
    )
  );

  console.log('Pending blocks debug:', {
    phaseActions: phaseActions.map(a => ({ 
      type: a.type, 
      playerId: a.playerId, 
      thiefId: a.thiefId,
      targetPlayerId: a.targetPlayerId,
      context: a.context
    })),
    pendingTaxBlocks: pendingTaxBlocks.length,
    pendingStealBlocks: pendingStealBlocks.length,
    currentPlayerId: currentPlayer.id,
    allBlocks: phaseActions.filter(a => a.type === 'block_tax' || a.type === 'block_steal'),
    allBluffCalls: phaseActions.filter(a => a.type === 'call_bluff')
  });

  // Only consider tax blocks; steal no longer supports block UI
  const pendingBlocks = [...pendingTaxBlocks];
  const taxedByLatest =
    !!lastTaxAction &&
    lastTaxAction.playerId !== currentPlayer.id &&
    (lastTaxAction.charges?.[currentPlayer.id] || 0) > 0;
  // Only gate if the current player hasn’t yet responded to that specific tax
  const canCallBluff =
    currentPhase !== 'duel' &&
    (!!callBluffContextAction ||
      pendingBlocks.length > 0 ||
      (taxedByLatest && !hasRespondedToLastTax));

  // Auto-minimize insurance bluff window after 5 seconds if nobody responds
  useEffect(() => {
    if (!callBluffContextAction || callBluffContextAction.type !== 'insurance') return;

    const timer = setTimeout(() => {
      const resolved = phaseActions.some(
        (a) =>
          (a.type === 'call_bluff' && a.context === 'insurance' && typeof a.wasCorrect !== 'undefined') ||
          a.type === 'ignore_insurance'
      );
      if (!resolved) {
        onAction({
          type: 'ignore_insurance',
          playerId: currentPlayer.id
        });
      }
    }, 5000);

    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer.id, onAction]);

  // Auto-minimize Bookie bluff window after 5 seconds if nobody responds.
  // Runs only on the investor’s client to avoid duplicate ignore actions.
  useEffect(() => {
    const phaseActions = room.current_phase?.actions || [];

    // Find the last invest action in this phase
    let lastInvestIdx = -1;
    for (let i = phaseActions.length - 1; i >= 0; i--) {
      if (phaseActions[i].type === 'invest') {
        lastInvestIdx = i;
        break;
      }
    }

    if (lastInvestIdx === -1) return;

    const lastInvest = phaseActions[lastInvestIdx];

    // Only the investor’s client should run the timer
    if (lastInvest.playerId !== currentPlayer.id) return;

    // Check if the invest has been resolved after it (call bluff or ignore)
    const afterInvest = phaseActions.slice(lastInvestIdx + 1);
    const investResolved = afterInvest.some(
      (a) =>
        (a.type === 'call_bluff' && a.context === 'invest' && typeof a.wasCorrect !== 'undefined') ||
        a.type === 'ignore_invest'
    );

    if (investResolved) return;

    const timer = setTimeout(() => {
      onAction({
        type: 'ignore_invest',
        playerId: currentPlayer.id
      });
    }, 5000);

    return () => clearTimeout(timer);
  }, [room.current_phase?.actions, currentPlayer.id, onAction]);

  // Auto-minimize Bookie bluff controls for non-investors after 5 seconds
  // Resets whenever a new invest appears or the invest resolves
  useEffect(() => {
    if (!callBluffContextAction || callBluffContextAction.type !== 'invest') {
      return;
    }

    // Reset minimized state on new/unresolved invest
    setInvestBluffMinimized(false);

    const resolved = phaseActions.some(
      (a) =>
        (a.type === 'call_bluff' && a.context === 'invest' && typeof a.wasCorrect !== 'undefined') ||
        a.type === 'ignore_invest'
    );
    if (resolved) return;

    const timer = setTimeout(() => {
      setInvestBluffMinimized(true);
    }, 5000);

    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions]);

  // Check if we need to show card selection after steal resolution
  useEffect(() => {
    console.log('useEffect triggered:', { 
      lastAction, 
      phaseActions: room.current_phase.actions?.length,
      currentPlayerId: currentPlayer.id 
    });
    
    // Check if this is a steal action by current player OR an accept_steal action for current player
    const isStealAction = lastAction?.type === 'steal' && lastAction.playerId === currentPlayer.id && lastAction.claimedCard === '7';
    const isAcceptAction = lastAction?.type === 'accept_steal' && lastAction.thiefId === currentPlayer.id;
    
    console.log('Action check:', { isStealAction, isAcceptAction, lastActionType: lastAction?.type });
    
    if (isStealAction || isAcceptAction) {
      console.log('Steal-related action detected:', { isStealAction, isAcceptAction });
      
      // Find the original steal action
      const stealAction = isStealAction ? lastAction : 
        room.current_phase.actions?.find(action => 
          action.type === 'steal' && 
          action.playerId === currentPlayer.id && 
          action.claimedCard === '7'
        );
      
      console.log('Found steal action:', stealAction);
      
      if (stealAction) {
        // Check if target accepted the steal (no bluff call)
        const recentAccept = room.current_phase.actions?.find(action => 
          action.type === 'accept_steal' && 
          action.thiefId === currentPlayer.id
        );
        
        console.log('Recent accept found:', recentAccept);
        
        // Check if there was a recent wrong bluff call on this steal
        const recentBluffCall = room.current_phase.actions?.find(action => 
          action.type === 'call_bluff' && 
          action.targetPlayerId === currentPlayer.id &&
          action.claimedCard === '7' &&
          action.context === 'steal' &&
          action.wasCorrect === false
        );
        
        console.log('Recent bluff call found:', recentBluffCall);
        
        if (recentAccept || recentBluffCall) {
          console.log('Should show card selection - target accepted or bluff call was wrong');
          // Target accepted OR bluff call was wrong - show card selection
          const target = players.find(p => p.id === stealAction.targetId);
          console.log('Target found:', target);
          if (target) {
            setStealTargetPlayer(stealAction.targetId);
            setStealClaimedCard('7');
            
            // Combine thief's cards with target's cards
            const allCards = [...currentPlayer.cards, ...target.cards];
            console.log('Setting up card selection:', { allCards, currentPlayerCards: currentPlayer.cards, targetCards: target.cards });
            setAvailableCards(allCards);
            setSelectedCards([]);
            setShowCardSelection(true);
          }
        } else {
          console.log('No accept or bluff call found, not showing card selection');
        }
      }
    }
  }, [lastAction, currentPlayer, players, room.current_phase.actions]);

  const handleClaimCard = (card: CardType) => {
    if (!isMyTurn || currentPhase === 'duel') return;
    
    // Don't allow card claiming during tax/bluff resolution
    if (showTaxResponse || canCallBluff) {
      return;
    }
    
    setClaimedCard(card);
    setShowActionModal(true);
  };

  const handleCardSelection = (card: CardType) => {
    if (selectedCards.includes(card)) {
      setSelectedCards(selectedCards.filter(c => c !== card));
    } else if (selectedCards.length < 2) {
      setSelectedCards([...selectedCards, card]);
    }
  };

  const confirmCardSelection = () => {
    if (selectedCards.length === 2 && stealTargetPlayer && stealClaimedCard) {
      console.log('Confirming card selection:', { selectedCards, stealTargetPlayer, stealClaimedCard });
      
      const action = {
        type: 'steal_confirm',
        playerId: currentPlayer.id,
        claimedCard: stealClaimedCard,
        targetId: stealTargetPlayer,
        selectedCards: selectedCards
      };
      
      // Send the steal confirmation action to the server
      onAction(action);
      
      // Close the modals and reset state
      setShowCardSelection(false);
      setShowActionModal(false);
      setClaimedCard(null);
      setTargetPlayer(null);
      setSelectedCards([]);
      setAvailableCards([]);
      setStealTargetPlayer(null);
      setStealClaimedCard(null);
    } else {
      console.log('Cannot confirm selection:', { selectedCards: selectedCards.length, stealTargetPlayer, stealClaimedCard });
    }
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
        if (claimedCard === '4' && insuranceAmount > 0 && insuranceAmount <= currentPlayer.money) {
          action.amount = insuranceAmount;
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
          // Block client-side attempt if target has no available balance
          const target = players.find(p => p.id === targetPlayer);
          const vulnerable = target ? Math.max(getAvailableMoney(target), 0) : 0;
          if (vulnerable <= 0) {
            return; // Button is disabled; safeguard return
          }
          action.targetId = targetPlayer;
          action.cost = 25;
          setPendingAction(action);
          onAction(action);
        }
        break;

      case 'steal':
        if (claimedCard === '7' && targetPlayer) {
          // For Rebel steal, don't show card selection immediately
          // Instead, let the target player get the bluff call dialog first
          // The card selection will happen after the target responds
          const action = {
            type: 'steal',
            playerId: currentPlayer.id,
            claimedCard: claimedCard,
            targetId: targetPlayer
          };
          onAction(action);
        }
        break;

      case 'steal_after_bluff':
        // This case handles when a bluff call was wrong on a steal
        // The thief gets to select from 4 cards (original + target's cards)
        if (claimedCard === '7' && targetPlayer) {
          const target = players.find(p => p.id === targetPlayer);
          if (target) {
            // Store the values in separate state variables
            setStealTargetPlayer(targetPlayer);
            setStealClaimedCard(claimedCard);
            
            // Combine thief's cards with target's cards (should be 4 total)
            const allCards = [...currentPlayer.cards, ...target.cards];
            setAvailableCards(allCards);
            setSelectedCards([]);
            setShowCardSelection(true);
          }
        }
        break;

      case 'invest':
        if (claimedCard === 'J' && investAmount > 0 && investTarget) {
          action.amount = investAmount;
          action.targetId = investTarget;
          onAction(action);
        }
        break;

      case 'chicken_out':
        onAction({ type: 'chicken_out', playerId: currentPlayer.id });
        break;
    }

    setShowActionModal(false);
    setClaimedCard(null);
    setTargetPlayer(null);
    setInvestAmount(0);
    setInvestTarget(null);
  };

  const handleBlockTax = () => {
    const target = callBluffContextAction;
    if (!target) return;

    // Allow players to fake block - they can pretend to have a Shark
    // The taxer can call their bluff if they don't actually have one
    onAction({
      type: 'block_tax',
      playerId: currentPlayer.id,
      taxerId: target.playerId,
      claimedCard: 'K'
    });
  };

  const handlePayTax = () => {
    const target = callBluffContextAction;
    if (!target) return;

    const available = getAvailableMoney(currentPlayer);
    const payableAmount = Math.min(25, Math.max(0, available));

    onAction({
      type: 'pay_tax',
      playerId: currentPlayer.id,
      taxerId: target.playerId,
      amount: payableAmount
    });
  };

  const handleAcceptSteal = () => {
    const target = callBluffContextAction;
    if (!target) return;

    onAction({
      type: 'accept_steal',
      playerId: currentPlayer.id,
      thiefId: target.playerId
    });
  };

  const handleIgnoreInvest = () => {
    const target = callBluffContextAction;
    if (!target) return;
    onAction({
      type: 'ignore_invest',
      playerId: currentPlayer.id
    });
  };

  const handleIgnoreInsurance = () => {
    const target = callBluffContextAction;
    if (!target) return;
    onAction({
      type: 'ignore_insurance',
      playerId: currentPlayer.id
    });
  };

  const handleIgnoreLawsuit = () => {
    const target = callBluffContextAction;
    if (!target) return;

    onAction({
      type: 'ignore_lawsuit',
      playerId: currentPlayer.id
    });
  };

  const handleCallBluff = () => {
    const target = pendingAction || callBluffContextAction;
    if (!target) return;

    onAction({
      type: 'call_bluff',
      playerId: currentPlayer.id,
      targetPlayerId: target.playerId,
      claimedCard: target.claimedCard,
      context: target.type,
      // Tag taxer for tax-phase accounting
      taxerId:
        target.type === 'block_tax'
          ? target.taxerId
          : target.type === 'tax'
          ? target.playerId
          : undefined
    });

    setShowBluffModal(false);
    setPendingAction(null);
  };

  const handleDuelCardSelect = (card: CardType) => {
    if (currentPhase !== 'duel') return;
    const pairs = room.current_phase?.duel_pairs || [];
    const isInPair = pairs.some((pair: string[]) => pair.includes(currentPlayer.id));
    const isDuelist = isInPair;
    if (!isDuelist || duelCardConfirmed) return;

    setSelectedDuelCard(card);
  };

  const handleDuelCardConfirm = () => {
    if (!selectedDuelCard) return;

    onAction({
      type: 'duel_card',
      playerId: currentPlayer.id,
      card: selectedDuelCard
    });

    setDuelCardConfirmed(true);
  };

  const getPhaseDisplay = () => {
    switch (currentPhase) {
      case 'transaction_1':
        return 'TRANSACTION ROUND 1';
      case 'transaction_2':
        return 'TRANSACTION ROUND 2';
      case 'duel': {
        const pairs = room.current_phase?.duel_pairs || [];
        const roundIdx = (room.current_phase?.duel_round_index ?? 0) + 1;
        const totalRounds = (players.length - 1);
        const myPair = pairs.find((p: string[]) => p.includes(currentPlayer.id));
        const opponentId = myPair ? (myPair[0] === currentPlayer.id ? myPair[1] : myPair[0]) : null;
        const opponent = players.find(p => p.id === opponentId);
        const prefix = room.current_phase?.tiebreaker ? 'TIE-BREAKER DUEL' : 'DUEL PHASE';
        return opponent
          ? `${prefix} R${roundIdx}/${totalRounds} - vs ${opponent.player_name}`
          : `${prefix} R${roundIdx}/${totalRounds}`;
      }
      case 'finished':
        return 'GAME OVER';
      default:
        return 'GAME';
    }
  };
  const phaseAny = room.current_phase as any;
  const winnerPlayerName =
    room.status === 'finished' && phaseAny?.winner
      ? players.find(p => p.id === phaseAny.winner)?.player_name ?? null
      : null;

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
                          {p.player_name} (Vulnerable: ${Math.max(vulnerable, 0)})
                        </button>
                      );
                    })}
                </div>
                {(() => {
                  const selectedTarget = players.find(p => p.id === targetPlayer);
                  const selectedTargetAvailable = selectedTarget ? Math.max(getAvailableMoney(selectedTarget), 0) : 0;

                  return (
                    <>
                      {targetPlayer && currentPlayer.money >= 25 && (
                        <button
                          onClick={() => handleAction('lawsuit')}
                          disabled={selectedTargetAvailable <= 0}
                          className={`w-full py-3 font-bold rounded-lg transition-all ${
                            selectedTargetAvailable <= 0
                              ? 'bg-slate-700 text-slate-400 cursor-not-allowed opacity-60'
                              : 'bg-gradient-to-r from-slate-700 to-slate-900 hover:from-slate-600 hover:to-slate-800 text-white'
                          }`}
                        >
                          FILE LAWSUIT ($25)
                        </button>
                      )}
                      {targetPlayer && selectedTargetAvailable <= 0 && (
                        <div className="mt-2 bg-red-500/10 border border-red-500 rounded-lg p-2 text-red-400 text-sm font-semibold">
                          No available balance can't file lawsuit
                        </div>
                      )}
                    </>
                  );
                })()}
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
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-semibold text-slate-300 mb-2">
                      AMOUNT TO SECURE
                    </label>
                    <input
                      type="number"
                      min="1"
                      max={currentPlayer.money}
                      value={insuranceAmount}
                      onChange={(e) => setInsuranceAmount(Math.max(1, Math.min(currentPlayer.money, parseInt(e.target.value) || 0)))}
                      onKeyDown={(e) => e.key === 'Enter' && insuranceAmount > 0 && insuranceAmount <= currentPlayer.money && handleAction('insurance')}
                      placeholder="Enter amount"
                      className="w-full px-4 py-2 bg-slate-900 border-2 border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
                    />
                    <div className="text-xs text-slate-400 mt-1">
                      Available: ${currentPlayer.money}
                    </div>
                  </div>
                  
                  {insuranceAmount > 0 && insuranceAmount <= currentPlayer.money ? (
                    <button
                      onClick={() => handleAction('insurance')}
                      className="w-full py-3 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white font-bold rounded-lg transition-all"
                    >
                      SECURE ${insuranceAmount}
                    </button>
                  ) : (
                    <div className="text-red-400 text-sm text-center">
                      Enter a valid amount to secure
                    </div>
                  )}
                </div>
              </>
            )}

            <button
              onClick={() => handleAction('chicken_out')}
              className="w-full py-3 bg-yellow-700 hover:bg-yellow-600 text-white font-bold rounded-lg transition-all"
            >
              CHICKEN OUT (+$25)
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
                  {room.status === 'finished' && winnerPlayerName && (
                    <p className="text-slate-300 font-semibold">Winner: {winnerPlayerName}</p>
                  )}
                </div>
            <div className="text-right">
              {/* Exit icon button above room code */}
              <div className="flex justify-end">
                <button
                  onClick={handleExit}
                  className="inline-flex items-center gap-2 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-full border border-slate-700 transition-colors"
                  title="Exit"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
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

        {currentTurnPlayer && !isMyTurn && currentPhase !== 'duel' && currentPhase !== 'finished' && (
          <div className="bg-yellow-500/10 border-2 border-yellow-500 rounded-xl p-4 mb-6">
            <p className="text-yellow-500 font-bold text-center">
              {currentTurnPlayer.player_name}'s Turn
            </p>
          </div>
        )}

        {canCallBluff && (callBluffContextAction || pendingBlocks.length > 0) && (
          <div className="bg-red-500/10 border-2 border-red-500 rounded-xl p-4 mb-6">
            <div className="flex items-center gap-3 mb-4">
              <AlertTriangle className="w-6 h-6 text-red-500" />
              <div>
                {callBluffContextAction && (
          <>
            <p className="text-red-500 font-bold">
              {callBluffContextAction.type === 'steal' 
                ? `${players.find(p => p.id === callBluffContextAction.playerId)?.player_name} (Rebel) stole your cards!`
                : `${players.find(p => p.id === callBluffContextAction.playerId)?.player_name} claims to have ${CARDS[callBluffContextAction.claimedCard as CardType]?.name ?? callBluffContextAction.claimedCard ?? 'a card'}`
              }
            </p>
            <p className="text-slate-400 text-sm">
              {callBluffContextAction.type === 'steal' || callBluffContextAction.type === 'invest' || callBluffContextAction.type === 'insurance' || callBluffContextAction.type === 'lawsuit'
                ? "Do you want to call their bluff?"
                : "Choose your response:"
              }
            </p>
          </>
        )}
                {pendingBlocks.length > 0 && (
                  <>
                    <p className="text-red-500 font-bold">
                      Players blocked your action! You can call their bluff or ignore:
                    </p>
                    <div className="space-y-2 mt-2">
                      {pendingTaxBlocks.map((block, idx) => (
                        <div key={`tax-${idx}`} className="bg-slate-700 rounded-lg p-2">
                          <p className="text-slate-300 text-sm mb-2">
                            {players.find(p => p.id === block.playerId)?.player_name} blocked your tax
                          </p>
                          <div className="flex gap-2">
                            <button
                              onClick={() => {
                                onAction({
                                  type: 'call_bluff',
                                  playerId: currentPlayer.id,
                                  targetPlayerId: block.playerId,
                                  claimedCard: 'K',
                                  context: 'block_tax',
                                  taxerId: block.taxerId
                                });
                              }}
                              className="flex-1 px-3 py-1 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded transition-all"
                            >
                              CALL BLUFF
                            </button>
                            <button
                              onClick={() => {
                                onAction({
                                  type: 'ignore_block',
                                  playerId: currentPlayer.id,
                                  targetPlayerId: block.playerId,
                                  context: 'block_tax',
                                  taxerId: block.taxerId
                                });
                              }}
                              className="flex-1 px-3 py-1 bg-slate-600 hover:bg-slate-500 text-white text-xs font-bold rounded transition-all"
                            >
                              IGNORE
                            </button>
                          </div>
                        </div>
                      ))}
                      {pendingStealBlocks.map((block, idx) => (
                        <div key={`steal-${idx}`} className="bg-slate-700 rounded-lg p-2">
                          <p className="text-slate-300 text-sm mb-2">
                            {players.find(p => p.id === block.playerId)?.player_name} blocked your steal
                          </p>
                          <div className="flex gap-2">
                            <button
                              onClick={() => {
                                onAction({
                                  type: 'call_bluff',
                                  playerId: currentPlayer.id,
                                  targetPlayerId: block.playerId,
                                  claimedCard: '7',
                                  context: 'block_steal'
                                });
                              }}
                              className="flex-1 px-3 py-1 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded transition-all"
                            >
                              CALL BLUFF
                            </button>
                            <button
                              onClick={() => {
                                onAction({
                                  type: 'ignore_block',
                                  playerId: currentPlayer.id,
                                  targetPlayerId: block.playerId,
                                  context: 'block_steal'
                                });
                              }}
                              className="flex-1 px-3 py-1 bg-slate-600 hover:bg-slate-500 text-white text-xs font-bold rounded transition-all"
                            >
                              IGNORE
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
            
            {callBluffContextAction && callBluffContextAction.type === 'lawsuit' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  onClick={() => setShowBluffModal(true)}
                  className="py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-lg transition-all"
                >
                  CALL BLUFF
                </button>
                <button
                  onClick={handleIgnoreLawsuit}
                  className="py-3 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-bold rounded-lg transition-all"
                >
                  ACCEPT LAWSUIT
                </button>
              </div>
            ) : callBluffContextAction && callBluffContextAction.type === 'steal' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  onClick={() => setShowBluffModal(true)}
                  className="py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-lg transition-all"
                >
                  CALL BLUFF
                </button>
                <button
                  onClick={() => handleAcceptSteal()}
                  className="py-3 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-bold rounded-lg transition-all"
                >
                  IGNORE
                </button>
              </div>
            ) : callBluffContextAction && callBluffContextAction.type === 'tax' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  onClick={() => handleBlockTax()}
                  className="py-3 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white font-bold rounded-lg transition-all"
                >
                  BLOCK SHARK
                </button>
                <button
                  onClick={() => handlePayTax()}
                  className="py-3 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-bold rounded-lg transition-all"
                >
                  PAY TAX
                </button>
                <button
                  onClick={() => setShowBluffModal(true)}
                  className="py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-lg transition-all"
                >
                  CALL BLUFF
                </button>
              </div>
            ) : callBluffContextAction && callBluffContextAction.type === 'invest' ? (
              investBluffMinimized ? (
                <div className="text-slate-400 text-xs text-center">
                  Bluff window ended
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <button
                    onClick={() => setShowBluffModal(true)}
                    className="py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-lg transition-all"
                  >
                    CALL BLUFF
                  </button>
                  <button
                    onClick={handleIgnoreInvest}
                    className="py-3 bg-gradient-to-r from-slate-600 to-slate-700 hover:from-slate-500 hover:to-slate-600 text-white font-bold rounded-lg transition-all"
                  >
                    IGNORE
                  </button>
                </div>
              )
            ) : callBluffContextAction && callBluffContextAction.type === 'insurance' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  onClick={() => setShowBluffModal(true)}
                  className="py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-lg transition-all"
                >
                  CALL BLUFF
                </button>
                <button
                  onClick={handleIgnoreInsurance}
                  className="py-3 bg-gradient-to-r from-slate-600 to-slate-700 hover:from-slate-500 hover:to-slate-600 text-white font-bold rounded-lg transition-all"
                >
                  IGNORE
                </button>
              </div>
            ) : (() => {
              // Show a minimized note if this player already responded to the latest tax
              const taxedByLatest =
                !!lastTaxAction &&
                lastTaxAction.playerId !== currentPlayer.id &&
                (lastTaxAction.charges?.[currentPlayer.id] || 0) > 0;

              const myResponse =
                lastTaxIndex !== -1
                  ? phaseActions.slice(lastTaxIndex + 1).find(
                      (a) =>
                        a.playerId === currentPlayer.id &&
                        (a.type === 'block_tax' ||
                          a.type === 'pay_tax' ||
                          (a.type === 'call_bluff' && (a.context === 'tax' || a.context === 'block_tax')))
                    )
                  : null;

              if (taxedByLatest && myResponse) {
                const label =
                  myResponse.type === 'block_tax'
                    ? 'You blocked the tax.'
                    : myResponse.type === 'pay_tax'
                    ? `You paid $${myResponse.amount ?? 25}.`
                    : myResponse.type === 'call_bluff' && myResponse.context === 'tax'
                    ? 'You called the attacker’s bluff.'
                    : myResponse.type === 'call_bluff' && myResponse.context === 'block_tax'
                    ? 'You called the blocker’s bluff.'
                    : 'Response recorded.';

                return (
                  <div className="text-slate-400 text-xs text-center">
                    {label}
                  </div>
                );
              }
              return null;
            })()}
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
            {isMyTurn && currentPhase !== 'duel' && currentPhase !== 'finished' && (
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
                    (currentPhase !== 'duel' && !isMyTurn) ||
                    (currentPhase === 'duel' && !room.current_phase?.duel_pairs?.some((pair: string[]) => pair.includes(currentPlayer.id))) ||
                    (currentPhase !== 'duel' && isMyTurn && (showTaxResponse || canCallBluff)) ||
                    currentPhase === 'finished'
                  }
                  size="large"
                />
              ))
            ) : (
              <p className="text-slate-400">No cards in hand</p>
            )}
          </div>

          {currentPhase === 'duel' && room.current_phase?.duel_pairs?.some((pair: string[]) => pair.includes(currentPlayer.id)) && (selectedDuelCard || duelCardConfirmed) && (
            <div className="mt-6 p-4 bg-slate-800 rounded-lg border border-slate-600">
              {!duelCardConfirmed ? (
                <div className="text-center">
                  <p className="text-white mb-4">
                    Selected: {selectedDuelCard} ({CARDS[selectedDuelCard!].name})
                  </p>
                  <button
                    onClick={handleDuelCardConfirm}
                    className="px-6 py-3 bg-green-600 hover:bg-green-500 text-white font-bold rounded-lg transition-all"
                  >
                    CONFIRM CARD
                  </button>
                </div>
              ) : (
                <div className="text-center">
                  <p className="text-green-400 font-bold">
                    ✓ Card confirmed! Waiting for other players...
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="mt-6">
            <h3 className="text-slate-300 text-sm font-semibold mb-2">
              CLAIM ANY CARD (BLUFF ALLOWED)
            </h3>
            <div className="flex flex-wrap gap-3 justify-center">
              {(['K','Q','J','A','7','4'] as CardType[]).map((type) => (
                <GameCard
                  key={type}
                  card={type}
                  isSelected={claimedCard === type}
                  onClick={() => handleClaimCard(type)}
                  disabled={
                    !isMyTurn ||
                    currentPhase === 'duel' ||
                    showTaxResponse ||
                    canCallBluff ||
                    currentPhase === 'finished'
                  }
                  size="medium"
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {renderActionModal()}

      {/* Card Selection Modal for Rebel */}
      {showCardSelection && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-2xl p-6 max-w-2xl w-full border-2 border-orange-500 shadow-2xl">
            <h3 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
              <AlertTriangle className="w-6 h-6 text-orange-500" />
              CHOOSE 2 CARDS TO KEEP
            </h3>
            <p className="text-slate-300 mb-4">
              You stole cards! Choose exactly 2 cards to keep from the combined deck:
            </p>
            
            <div className="grid grid-cols-3 gap-3 mb-6 max-h-60 overflow-y-auto">
              {availableCards.map((card, idx) => (
                <button
                  key={idx}
                  onClick={() => handleCardSelection(card)}
                  className={`p-3 rounded-lg border-2 transition-all ${
                    selectedCards.includes(card)
                      ? 'border-orange-500 bg-orange-500/20'
                      : 'border-slate-600 bg-slate-700 hover:border-orange-400'
                  }`}
                >
                  <div className="text-center">
                    <div className="text-2xl mb-1">{getCardIcon(card)}</div>
                    <div className="text-white font-bold text-sm">{CARDS[card].name}</div>
                  </div>
                </button>
              ))}
            </div>
            
            <div className="flex justify-between items-center mb-4">
              <div className="text-orange-400 font-bold">
                Selected: {selectedCards.length}/2
              </div>
              <div className="text-slate-400 text-sm">
                Target will receive fresh cards
              </div>
            </div>
            
            <div className="space-y-3">
              <button
                onClick={() => {
                  console.log('Button clicked:', { selectedCards: selectedCards.length, stealTargetPlayer, stealClaimedCard });
                  confirmCardSelection();
                }}
                disabled={selectedCards.length !== 2}
                className="w-full py-3 bg-gradient-to-r from-orange-600 to-orange-700 hover:from-orange-500 hover:to-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-lg transition-all"
              >
                CONFIRM SELECTION ({selectedCards.length}/2)
              </button>
              <button
                onClick={() => setShowCardSelection(false)}
                className="w-full py-2 bg-slate-700 hover:bg-slate-600 text-white font-semibold rounded-lg transition-all"
              >
                CANCEL
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Card Loss Selection Modal */}
      {showCardLossSelection && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-2xl p-6 max-w-2xl w-full border-2 border-red-500 shadow-2xl">
            <h3 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
              <AlertTriangle className="w-6 h-6 text-red-500" />
              CHOOSE CARD TO LOSE
            </h3>
            <p className="text-slate-300 mb-4">
              {cardLossContext?.callerName} called your bluff! You must lose a card as penalty.
            </p>
            
            <div className="grid grid-cols-3 gap-3 mb-6 max-h-60 overflow-y-auto">
              {currentPlayer.cards.map((card, idx) => (
                <button
                  key={idx}
                  onClick={() => {
                    // Remove the selected card from player's hand
                    const updatedCards = currentPlayer.cards.filter((_, i) => i !== idx);
                    supabase
                      .from('players')
                      .update({ cards: updatedCards })
                      .eq('id', currentPlayer.id);
                    
                    setShowCardLossSelection(false);
                    setCardLossContext(null);
                  }}
                  className="p-3 rounded-lg border-2 border-red-500 bg-red-500/20 hover:border-red-400 transition-all"
                >
                  <div className="text-center">
                    <div className="text-2xl mb-1">{getCardIcon(card)}</div>
                    <div className="text-white font-bold text-sm">{CARDS[card].name}</div>
                  </div>
                </button>
              ))}
            </div>
            
            <div className="text-red-400 font-bold text-center">
              Click a card to lose it as penalty
            </div>
          </div>
        </div>
      )}

      {showBluffModal && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
          <div className="bg-slate-800 rounded-2xl p-6 max-w-md w-full border-2 border-red-500 shadow-2xl">
            <h3 className="text-2xl font-bold text-white mb-4 flex items-center gap-2">
              <AlertTriangle className="w-6 h-6 text-red-500" />
              CALL BLUFF?
            </h3>
            <p className="text-slate-300 mb-4">
              Are you sure you want to call {pendingAction ? players.find(p => p.id === pendingAction.playerId)?.player_name : callBluffContextAction ? players.find(p => p.id === callBluffContextAction.playerId)?.player_name : 'Unknown'}'s bluff?
            </p>
            <div className="bg-red-500/10 border border-red-500 rounded-lg p-3 mb-6">
              <p className="text-red-400 text-sm font-semibold">WARNING:</p>
              <p className="text-slate-400 text-xs mt-1">
                If you're wrong, insured funds are unsecured first, then you pay $100.
                If you still can't pay, you must lose a card.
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
