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
   const [investAmount, setInvestAmount] = useState<number>(100);
   const [investTarget, setInvestTarget] = useState<string | null>(null);
   const [insuranceAmount, setInsuranceAmount] = useState<number>(0);
   const [pendingAction, setPendingAction] = useState<any>(null);
   const [showCardSelection, setShowCardSelection] = useState(false);
   const [availableCards, setAvailableCards] = useState<CardType[]>([]);
   const [selectedCards, setSelectedCards] = useState<CardType[]>([]);
   // Index-based selection to support duplicates
   const [selectedCardIndices, setSelectedCardIndices] = useState<number[]>([]);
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

const [stealBluffMinimized, setStealBluffMinimized] = useState(false);

   // Room code copy state and handler MUST be inside the component
   const [roomCodeCopied, setRoomCodeCopied] = useState(false);
   const [allInvestActions, setAllInvestActions] = useState<any[]>([]);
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

  // Fetch all invest actions for persistent display
  useEffect(() => {
    if (!room) return;

    const fetchInvests = async () => {
      const { data } = await supabase
        .from('game_actions')
        .select('*')
        .eq('game_room_id', room.id)
        .eq('action_type', 'invest');
      if (data) {
        setAllInvestActions(data.map(d => d.action_data));
      }
    };

    fetchInvests();

    const channel = supabase
      .channel(`invests:${room.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_actions',
          filter: `game_room_id=eq.${room.id}`
        },
        () => {
          fetchInvests();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [room?.id]);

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
        const targetPlayer = players.find(p => p.player_name === cardSelection.targetPlayer);
        if (targetPlayer) {
          setStealTargetPlayer(targetPlayer.id);
            setStealClaimedCard('7');
            // Combine thief's and target's hands; thief will pick exactly 2 to keep
            const allCards = [...currentPlayer.cards, ...targetPlayer.cards];
            setAvailableCards(allCards);
            setSelectedCardIndices([]);
            setShowCardSelection(true);
        }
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
        // Only the targeted player should see the banner, and only until this steal is resolved
        if (a.targetId !== currentPlayer.id) return false;
      
        const idx = phaseActions.findIndex((x) => x === a);
        const afterSteal = idx !== -1 ? phaseActions.slice(idx + 1) : [];
      
        const resolved = afterSteal.some(
          (r) =>
            // Bluff on steal has a recorded outcome (whether correct or not)
            (r.type === 'call_bluff' &&
              r.context === 'steal' &&
              r.targetPlayerId === a.playerId &&
              typeof r.wasCorrect !== 'undefined') ||
            // Target accepted this steal
            (r.type === 'accept_steal' && r.playerId === a.targetId) ||
            // Thief confirmed selection for this target
            (r.type === 'steal_confirm' && r.targetId === a.targetId)
        );
      
        return !resolved;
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

  // Auto-resolve insurance bluff after 5 seconds if nobody responds
  useEffect(() => {
    if (!callBluffContextAction || callBluffContextAction.type !== 'insurance') return;

    const resolved = phaseActions.some(
      (a) =>
        (a.type === 'call_bluff' && a.context === 'insurance' && typeof a.wasCorrect !== 'undefined') ||
        a.type === 'ignore_insurance'
    );
    if (resolved) return;

    const timer = setTimeout(() => {
      onAction({
        type: 'ignore_insurance',
        playerId: currentPlayer.id
      });
    }, 5000);

    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer.id, onAction]);

  // Auto-minimize Bookie bluff window after 5 seconds if nobody responds.
  // Runs only on the investor’s client to avoid duplicate ignore actions.
  useEffect(() => {
    const phaseActions = room.current_phase?.actions || [];
    const lastAction = phaseActions[phaseActions.length - 1];
    
    // Only process if we haven't already processed this action
    if (!lastAction || lastAction.id === lastProcessedActionId) return;
  
    // Case 1: Bluff called on steal and thief was WRONG - thief gets to pick from combined hands
    if (lastAction.type === 'call_bluff' && lastAction.context === 'steal' && lastAction.wasCorrect === false) {
      const stealAction = phaseActions.find(action => 
        action.type === 'steal' &&
        action.playerId === lastAction.targetPlayerId
      );
  
      if (stealAction && currentPlayer.id === lastAction.targetPlayerId) {
        const target = players.find(p => p.id === stealAction.targetId);
        if (target) {
          setLastProcessedActionId(lastAction.id);
          setStealTargetPlayer(stealAction.targetId);
          setStealClaimedCard('7');
          const allCards = [...currentPlayer.cards, ...target.cards];
          setAvailableCards(allCards);
          setSelectedCardIndices([]);
          setShowCardSelection(true);
        }
      }
    }
    
    // Case 2: Bluff called on steal and thief was CORRECT - steal fails, no card selection
    else if (lastAction.type === 'call_bluff' && lastAction.context === 'steal' && lastAction.wasCorrect === true) {
      // If the bluff call was correct, the steal fails and we just mark the action as processed
      // No card selection modal should be shown
      setLastProcessedActionId(lastAction.id);
      // Reset any pending steal states
      setStealTargetPlayer(null);
      setStealClaimedCard(null);
      setShowCardSelection(false);
    }
    
    // Case 3: Target accepted the steal - thief gets to pick from combined hands
    else if (lastAction.type === 'accept_steal' && lastAction.thiefId === currentPlayer.id) {
      const stealAction = [...phaseActions].reverse().find(
        (a) => a.type === 'steal' && a.playerId === lastAction.thiefId
      );
  
      if (stealAction) {
        const target = players.find(p => p.id === stealAction.targetId);
        if (target) {
          setLastProcessedActionId(lastAction.id);
          setStealTargetPlayer(stealAction.targetId);
          setStealClaimedCard('7');
          const allCards = [...currentPlayer.cards, ...target.cards];
          setAvailableCards(allCards);
          setSelectedCardIndices([]);
          setShowCardSelection(true);
        }
      }
    }
  }, [room.current_phase?.actions, currentPlayer.id, currentPlayer.cards, players, lastProcessedActionId]);

  // Auto-resolve Bookie bluff after 5 seconds if nobody responds
  useEffect(() => {
    if (!callBluffContextAction || callBluffContextAction.type !== 'invest') {
      return;
    }

    const resolved = phaseActions.some(
      (a) =>
        (a.type === 'call_bluff' && a.context === 'invest' && typeof a.wasCorrect !== 'undefined') ||
        a.type === 'ignore_invest'
    );
    if (resolved) return;

    const timer = setTimeout(() => {
      onAction({
        type: 'ignore_invest',
        playerId: currentPlayer.id
      });
    }, 5000);

    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer.id, onAction]);

  // Show card selection when a bluff is called on a steal
  useEffect(() => {
    const phaseActions = room.current_phase?.actions || [];
    const lastActionLocal = phaseActions[phaseActions.length - 1];

    if (lastActionLocal && lastActionLocal.type === 'call_bluff' && lastActionLocal.context === 'steal') {
      const stealAction = phaseActions.find(action => 
        action.type === 'steal' &&
        action.playerId === lastActionLocal.targetPlayerId
      );

      if (stealAction) {
        const target = players.find(p => p.id === stealAction.targetId);
        if (target) {
          setStealTargetPlayer(stealAction.targetId);
          setStealClaimedCard('7');
          const allCards = [...currentPlayer.cards, ...target.cards];
          setAvailableCards(allCards);
          setSelectedCardIndices([]);
          setShowCardSelection(true);
        }
      }
    }
  }, [room.current_phase?.actions, currentPlayer.cards, players]);

  // Show card selection when target accepts the steal
  // useEffect(() => {
  //   const phaseActions = room.current_phase?.actions || [];
  //   const lastActionLocal = phaseActions[phaseActions.length - 1];

  //   if (lastActionLocal && lastActionLocal.type === 'accept_steal' && lastActionLocal.thiefId === currentPlayer.id) {
  //     // Find the corresponding steal action by this thief
  //     const stealAction = [...phaseActions].reverse().find(
  //       (a) => a.type === 'steal' && a.playerId === lastActionLocal.thiefId
  //     );

  //     if (stealAction) {
  //       const target = players.find(p => p.id === stealAction.targetId);
  //       if (target) {
  //         setStealTargetPlayer(stealAction.targetId);
  //         setStealClaimedCard('7');

  //         // Combine thief + target hands; thief chooses 2 to keep
  //         const allCards = [...currentPlayer.cards, ...target.cards];
  //         setAvailableCards(allCards);
  //         setSelectedCardIndices([]);
  //         setShowCardSelection(true);
  //       }
  //     }
  //   }
  // }, [room.current_phase?.actions, currentPlayer.id, currentPlayer.cards, players]);

  const handleClaimCard = (card: CardType) => {
    if (!isMyTurn || currentPhase === 'duel') return;
    
    // Don't allow card claiming during tax/bluff resolution
    if (showTaxResponse || canCallBluff) {
      return;
    }
    
    setClaimedCard(card);
    setShowActionModal(true);
  };

  const handleCardSelection = (idx: number) => {
    if (selectedCardIndices.includes(idx)) {
      setSelectedCardIndices(selectedCardIndices.filter(i => i !== idx));
    } else {
      const limit = 2;
      if (selectedCardIndices.length < limit) {
        setSelectedCardIndices([...selectedCardIndices, idx]);
      }
    }
  };

  const confirmCardSelection = () => {
    if (selectedCardIndices.length === 2 && stealTargetPlayer && stealClaimedCard) {
      const chosenCards = selectedCardIndices.map(i => availableCards[i]);
      const action = {
        type: 'steal_confirm',
        playerId: currentPlayer.id,
        claimedCard: stealClaimedCard,
        targetId: stealTargetPlayer,
        selectedCards: chosenCards
      };
      onAction(action);
      setShowCardSelection(false);
      setShowActionModal(false);
      setClaimedCard(null);
      setTargetPlayer(null);
      setSelectedCardIndices([]);
      setAvailableCards([]);
      setStealTargetPlayer(null);
      setStealClaimedCard(null);
    } else {
      console.log('Cannot confirm selection:', { selectedCount: selectedCardIndices.length, stealTargetPlayer, stealClaimedCard });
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
        if (claimedCard === 'J' && investTarget) {
          action.amount = 100;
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

    // Minimize Rebel window after choosing Accept Theft
    setStealBluffMinimized(true);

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

    // If calling bluff on a steal, minimize the window immediately
    if (target.type === 'steal') {
      setStealBluffMinimized(true);
    }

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
      <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
        <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-3xl p-8 max-w-lg w-full border-4 border-slate-600 shadow-2xl relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-yellow-500/5 to-orange-500/5"></div>
          <div className="relative z-10">
            <div className="bg-gradient-to-r from-yellow-500/20 to-orange-500/20 border-2 border-yellow-500/50 rounded-2xl p-4 mb-6 shadow-lg">
              <div className="flex items-center gap-3 mb-2">
                <div className="w-8 h-8 bg-yellow-500 rounded-xl flex items-center justify-center">
                  <span className="text-slate-900 font-black text-sm">⚠️</span>
                </div>
                <div>
                  <p className="text-yellow-400 text-lg font-bold">
                    You are CLAIMING to have: {cardInfo.name}
                  </p>
                  <p className="text-slate-300 text-sm">
                    Other players can call your bluff!
                  </p>
                </div>
              </div>
            </div>

            <div className="text-center mb-6">
              <h3 className="text-3xl font-black text-white mb-3">
                {cardInfo.name} - {claimedCard}
              </h3>
              <p className="text-slate-300 text-lg">{cardInfo.description}</p>
            </div>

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
                {investTarget && getAvailableMoney(currentPlayer) >= 100 && (
                  <button
                    onClick={() => handleAction('invest')}
                    className="w-full py-3 bg-gradient-to-r from-green-600 to-green-700 hover:from-green-500 hover:to-green-600 text-white font-bold rounded-lg transition-all"
                  >
                    INVEST $100
                  </button>
                )}
                {getAvailableMoney(currentPlayer) < 100 && (
                  <p className="text-red-400 text-sm text-center">Need $100 to invest!</p>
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
             onClick={() => {
               setShowActionModal(false);
               setClaimedCard(null);
               setTargetPlayer(null);
             }}
             className="w-full py-3 bg-gradient-to-r from-slate-700 to-slate-800 hover:from-slate-600 hover:to-slate-700 text-slate-300 font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
           >
             CANCEL
           </button>
         </div>
         </div>
       </div>
     </div>
   );
 };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 p-4">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-800 via-slate-900 to-slate-800 rounded-3xl shadow-2xl p-8 mb-6 border-2 border-slate-600 relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-r from-emerald-500/10 via-transparent to-blue-500/10"></div>
          <div className="relative z-10 flex items-center justify-between">
            <div className="flex-1">
              <h1 className="text-4xl font-black text-white mb-2 drop-shadow-lg">TUFF LUCK</h1>
              <div className="bg-emerald-500/20 border border-emerald-500/50 rounded-xl p-3 inline-block">
                <p className="text-emerald-400 font-bold text-lg">{getPhaseDisplay()}</p>
              </div>
              {room.status === 'finished' && winnerPlayerName && (
                <div className="mt-3 bg-yellow-500/20 border border-yellow-500/50 rounded-xl p-3 inline-block">
                  <p className="text-yellow-400 font-semibold">🏆 Winner: {winnerPlayerName}</p>
                </div>
              )}
            </div>
            <div className="text-right">
              <div className="flex justify-end mb-4">
                <button
                  onClick={handleExit}
                  className="inline-flex items-center gap-2 px-4 py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white rounded-2xl border-2 border-red-500/50 shadow-lg transition-all transform hover:scale-105"
                  title="Exit Game"
                >
                  <LogOut className="w-5 h-5" />
                  <span className="font-semibold">EXIT</span>
                </button>
              </div>
              <div className="inline-flex items-center gap-3 bg-gradient-to-r from-slate-700 to-slate-800 px-4 py-3 rounded-2xl border-2 border-slate-600 shadow-lg">
                <span className="text-slate-300 text-sm font-semibold">ROOM CODE</span>
                <span className="text-lg font-black text-emerald-400 tracking-widest">{room.code}</span>
                <button
                  onClick={copyRoomCode}
                  className="p-2 hover:bg-slate-600 rounded-xl transition-all transform hover:scale-110"
                  title="Copy room code"
                >
                  {roomCodeCopied ? (
                    <Check className="w-5 h-5 text-emerald-500" />
                  ) : (
                    <Copy className="w-5 h-5 text-slate-400" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Turn Indicator */}
        {currentTurnPlayer && !isMyTurn && currentPhase !== 'duel' && currentPhase !== 'finished' && (
          <div className="bg-gradient-to-r from-yellow-500/20 to-orange-500/20 border-4 border-yellow-500 rounded-2xl p-6 mb-6 shadow-2xl relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-r from-yellow-500/10 to-orange-500/10"></div>
            <div className="relative z-10 text-center">
              <div className="flex items-center justify-center gap-3 mb-2">
                <div className="w-8 h-8 bg-yellow-500 rounded-full flex items-center justify-center">
                  <span className="text-slate-900 font-black text-sm">⚡</span>
                </div>
                <p className="text-yellow-400 font-black text-xl">
                  {currentTurnPlayer.player_name}'s Turn
                </p>
              </div>
              <p className="text-yellow-300 text-sm">Waiting for their move...</p>
            </div>
          </div>
        )}

        {/* Bluff/Action Banner */}
        {canCallBluff && (callBluffContextAction || pendingBlocks.length > 0) && (
          <div className="bg-gradient-to-r from-red-500/20 to-pink-500/20 border-4 border-red-500 rounded-3xl p-8 mb-6 shadow-2xl relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-r from-red-500/10 to-pink-500/10"></div>
            <div className="relative z-10">
              <div className="flex items-center gap-4 mb-6">
                <div className="w-12 h-12 bg-red-500 rounded-2xl flex items-center justify-center shadow-lg">
                  <AlertTriangle className="w-8 h-8 text-white" />
                </div>
                <div className="flex-1">
                  {callBluffContextAction && (
                    <>
                      <p className="text-red-400 font-black text-xl mb-2">
                        {callBluffContextAction.type === 'steal'
                          ? `${players.find(p => p.id === callBluffContextAction.playerId)?.player_name} (Rebel) stole your cards!`
                          : `${players.find(p => p.id === callBluffContextAction.playerId)?.player_name} claims to have ${CARDS[callBluffContextAction.claimedCard as CardType]?.name ?? callBluffContextAction.claimedCard ?? 'a card'}`
                        }
                      </p>
                      <p className="text-slate-300 text-lg font-semibold">
                        {callBluffContextAction.type === 'steal' || callBluffContextAction.type === 'invest' || callBluffContextAction.type === 'insurance' || callBluffContextAction.type === 'lawsuit'
                          ? "Do you want to call their bluff?"
                          : "Choose your response:"
                        }
                      </p>
                    </>
                  )}
                  {pendingBlocks.length > 0 && (
                    <>
                      <p className="text-red-400 font-black text-xl mb-2">
                        Players blocked your action! You can call their bluff or ignore:
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                        {pendingTaxBlocks.map((block, idx) => (
                          <div key={`tax-${idx}`} className="bg-gradient-to-r from-slate-700 to-slate-800 rounded-2xl p-4 border-2 border-slate-600 shadow-lg">
                            <p className="text-slate-200 font-bold mb-3">
                              {players.find(p => p.id === block.playerId)?.player_name} blocked your tax
                            </p>
                            <div className="flex gap-3">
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
                                className="flex-1 py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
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
                                className="flex-1 py-3 bg-gradient-to-r from-slate-600 to-slate-700 hover:from-slate-500 hover:to-slate-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                              >
                                IGNORE
                              </button>
                            </div>
                          </div>
                        ))}
                        {pendingStealBlocks.map((block, idx) => (
                          <div key={`steal-${idx}`} className="bg-gradient-to-r from-slate-700 to-slate-800 rounded-2xl p-4 border-2 border-slate-600 shadow-lg">
                            <p className="text-slate-200 font-bold mb-3">
                              {players.find(p => p.id === block.playerId)?.player_name} blocked your steal
                            </p>
                            <div className="flex gap-3">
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
                                className="flex-1 py-3 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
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
                                className="flex-1 py-3 bg-gradient-to-r from-slate-600 to-slate-700 hover:from-slate-500 hover:to-slate-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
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
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <button
                    onClick={() => setShowBluffModal(true)}
                    className="py-4 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                  >
                    CALL BLUFF
                  </button>
                  <button
                    onClick={handleIgnoreLawsuit}
                    className="py-4 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                  >
                    ACCEPT LAWSUIT
                  </button>
                </div>
              ) : callBluffContextAction && callBluffContextAction.type === 'steal' ? (
                stealBluffMinimized ? (
                  <div className="text-slate-400 text-sm text-center bg-slate-700/50 rounded-xl p-3">
                    Bluff window ended
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <button
                      onClick={() => {
                        setStealBluffMinimized(true);
                        setShowBluffModal(true);
                      }}
                      className="py-4 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                    >
                      CALL BLUFF
                    </button>
                    <button
                      onClick={() => handleAcceptSteal()}
                      className="py-4 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                    >
                      ACCEPT THEFT
                    </button>
                  </div>
                )
              ) : callBluffContextAction && callBluffContextAction.type === 'tax' ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <button
                    onClick={() => handleBlockTax()}
                    className="py-4 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                  >
                    BLOCK SHARK
                  </button>
                  <button
                    onClick={() => handlePayTax()}
                    className="py-4 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                  >
                    PAY TAX
                  </button>
                  <button
                    onClick={() => setShowBluffModal(true)}
                    className="py-4 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                  >
                    CALL BLUFF
                  </button>
                </div>
              ) : callBluffContextAction && callBluffContextAction.type === 'invest' ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <button
                    onClick={() => setShowBluffModal(true)}
                    className="py-4 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                  >
                    CALL BLUFF
                  </button>
                  <button
                    onClick={handleIgnoreInvest}
                    className="py-4 bg-gradient-to-r from-slate-600 to-slate-700 hover:from-slate-500 hover:to-slate-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                  >
                    IGNORE
                  </button>
                </div>
              ) : callBluffContextAction && callBluffContextAction.type === 'insurance' ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <button
                    onClick={() => setShowBluffModal(true)}
                    className="py-4 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                  >
                    CALL BLUFF
                  </button>
                  <button
                    onClick={handleIgnoreInsurance}
                    className="py-4 bg-gradient-to-r from-slate-600 to-slate-700 hover:from-slate-500 hover:to-slate-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                  >
                    IGNORE
                  </button>
                </div>
              ) : (() => {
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
                      ? 'You called the attacker\'s bluff.'
                      : myResponse.type === 'call_bluff' && myResponse.context === 'block_tax'
                      ? 'You called the blocker\'s bluff.'
                      : 'Response recorded.';

                  return (
                    <div className="text-slate-400 text-sm text-center bg-slate-700/50 rounded-xl p-3">
                      {label}
                    </div>
                  );
                }
                return null;
              })()}
            </div>
          </div>
        )}

        {/* Poker Table Layout */}
        <div className="relative w-full h-96 md:h-[600px] mt-12 mb-14">
          {/* Table Surface */}
          <div className="absolute inset-0 bg-gradient-to-br from-green-800 to-green-900 rounded-full border-8 border-amber-700 shadow-2xl">
            <div className="absolute inset-4 bg-gradient-to-br from-green-700 to-green-800 rounded-full border-4 border-amber-600"></div>
            {/* Center Pot/Status */}
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="bg-slate-800/90 rounded-2xl p-2 md:p-4 border-2 border-slate-600 shadow-lg">
                <p className="text-white font-bold text-center text-sm md:text-base">{getPhaseDisplay()}</p>
                {room.status === 'finished' && winnerPlayerName && (
                  <p className="text-yellow-400 font-semibold text-center mt-1 md:mt-2 text-sm">🏆 {winnerPlayerName}</p>
                )}
              </div>
            </div>
          </div>

          {/* Player Seats */}
          {activePlayers.map((player, idx) => {
            const totalPlayers = activePlayers.length;
            const currentPlayerIndex = activePlayers.findIndex(p => p.id === currentPlayer.id);
            const relativeIndex = (idx - currentPlayerIndex + totalPlayers) % totalPlayers;
            const angle = (relativeIndex / totalPlayers) * 360 - 180; // Start from bottom
            const radius = window.innerWidth < 768 ? 150 : 250; // Responsive radius
            const x = Math.sin((angle * Math.PI) / 180) * radius;
            const y = -Math.cos((angle * Math.PI) / 180) * radius;

            return (
              <div
                key={player.id}
                className="absolute transform -translate-x-1/2 -translate-y-1/2"
                style={{
                  left: `calc(50% + ${x}px)`,
                  top: `calc(50% + ${y}px)`,
                }}
              >
                <div
                  className={`
                    bg-gradient-to-br from-slate-800 to-slate-900 rounded-2xl p-4 border-4 shadow-2xl min-w-[200px]
                    ${player.id === currentPlayer.id
                      ? 'border-emerald-500 shadow-emerald-500/20'
                      : room.current_phase?.currentPlayerIndex === idx && currentPhase !== 'duel'
                      ? 'border-yellow-500 shadow-yellow-500/20'
                      : 'border-slate-600 shadow-slate-600/10'
                    }
                    hover:shadow-xl transition-all duration-300 transform hover:scale-105
                    relative overflow-hidden
                  `}
                >
                  <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent"></div>
                  <div className="relative z-10">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center font-black text-white text-sm shadow-lg ${
                          player.id === currentPlayer.id
                            ? 'bg-gradient-to-br from-emerald-500 to-emerald-700'
                            : 'bg-gradient-to-br from-slate-600 to-slate-800'
                        }`}>
                          {idx + 1}
                        </div>
                        <div>
                          <div className="font-bold text-white text-sm">{player.player_name}</div>
                          {player.id === currentPlayer.id && (
                            <span className="text-xs text-emerald-400 font-semibold bg-emerald-500/20 px-1 py-0.5 rounded-full">YOU</span>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-lg font-black text-yellow-400">${player.money}</div>
                        <div className="text-xs text-slate-300">{player.cards?.length || 0} cards</div>
                      </div>
                    </div>

                    <div className="space-y-1 text-xs">
                      {player.insurance_amount > 0 && (
                        <div className="flex items-center gap-1 bg-blue-500/10 border border-blue-500/30 rounded p-1">
                          <Shield className="w-3 h-3 text-blue-400" />
                          <span className="text-blue-300">Sec: ${player.insurance_amount}</span>
                        </div>
                      )}
                      {(() => {
                        // Show investments on this player from other players
                        const investActions = allInvestActions.filter(a => a.targetId === player.id);

                        // Group investments by investor and sum amounts
                        const investmentsByInvestor: Record<string, number> = {};
                        for (const action of investActions) {
                          const investorId = action.playerId;
                          investmentsByInvestor[investorId] = (investmentsByInvestor[investorId] || 0) + (action.amount || 0);
                        }

                        const totalInvestedOnPlayer = Object.values(investmentsByInvestor).reduce((sum, amount) => sum + amount, 0);

                        return totalInvestedOnPlayer > 0 ? (
                          <div className="flex items-center gap-1 bg-green-500/10 border border-green-500/30 rounded p-1">
                            <TrendingUp className="w-3 h-3 text-green-400" />
                            <span className="text-green-300">
                              {Object.entries(investmentsByInvestor).map(([investorId, amount]) => {
                                const investor = players.find(p => p.id === investorId);
                                return investor ? `${investor.player_name}: $${amount}` : `Unknown: $${amount}`;
                              }).join(', ')}
                            </span>
                          </div>
                        ) : null;
                      })()}
                      {player.invested_amount > 0 && (
                        <div className="flex items-center gap-1 bg-emerald-500/10 border border-emerald-500/30 rounded p-1">
                          <TrendingUp className="w-3 h-3 text-emerald-400" />
                          <span className="text-emerald-300">My Inv: ${player.invested_amount}</span>
                        </div>
                      )}
                      {getAvailableMoney(player) > 0 && (
                        <div className="bg-slate-700/50 border border-slate-600 rounded p-1">
                          <span className="text-slate-300">Avail: ${getAvailableMoney(player)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-3xl shadow-2xl p-8 border-4 border-slate-600 relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-emerald-500/5 to-blue-500/5"></div>
          <div className="relative z-10">
            <h2 className="text-2xl font-black text-white mb-6 flex items-center gap-3">
              <div className="w-10 h-10 bg-gradient-to-br from-emerald-600 to-emerald-800 rounded-2xl flex items-center justify-center shadow-lg">
                <span className="text-white font-black">🃏</span>
              </div>
              YOUR HAND
              {isMyTurn && currentPhase !== 'duel' && currentPhase !== 'finished' && (
                <span className="text-sm bg-gradient-to-r from-yellow-500 to-orange-500 text-slate-900 px-4 py-2 rounded-2xl font-black animate-pulse shadow-lg">
                  ⚡ YOUR TURN - CLAIM A CARD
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

           <div className="mt-8">
             <h3 className="text-slate-300 text-lg font-bold mb-4 text-center">
               CLAIM ANY CARD (BLUFF ALLOWED)
             </h3>
             <div className="flex flex-wrap gap-4 justify-center">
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

           {isMyTurn && currentPhase !== 'duel' && currentPhase !== 'finished' && !showTaxResponse && !canCallBluff && (
             <div className="mt-6 text-center">
               <button
                 onClick={() => onAction({ type: 'chicken_out', playerId: currentPlayer.id })}
                 className="px-8 py-3 bg-gradient-to-r from-yellow-600 to-yellow-700 hover:from-yellow-500 hover:to-yellow-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
               >
                 CHICKEN OUT (+$25)
               </button>
             </div>
           )}
         </div>
       </div>
      </div>

      {renderActionModal()}

      {/* Card Selection Modal for Rebel */}
      {showCardSelection && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-3xl p-8 max-w-3xl w-full border-4 border-orange-500 shadow-2xl relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-orange-500/10 to-yellow-500/10"></div>
            <div className="relative z-10">
              <h3 className="text-3xl font-black text-white mb-6 flex items-center gap-3">
                <div className="w-12 h-12 bg-orange-500 rounded-2xl flex items-center justify-center shadow-lg">
                  <AlertTriangle className="w-8 h-8 text-white" />
                </div>
                CHOOSE CARDS TO KEEP
              </h3>
              <p className="text-slate-300 text-lg mb-6">
                Choose exactly 2 cards to keep from combined hands.
              </p>

              <div className="grid grid-cols-3 gap-4 mb-8 max-h-80 overflow-y-auto">
                {availableCards.map((card, idx) => (
                  <button
                    key={idx}
                    onClick={() => handleCardSelection(idx)}
                    className={`p-4 rounded-2xl border-4 transition-all transform hover:scale-105 shadow-lg ${
                      selectedCardIndices.includes(idx)
                        ? 'border-orange-500 bg-gradient-to-br from-orange-500/20 to-yellow-500/20 shadow-orange-500/20'
                        : 'border-slate-600 bg-gradient-to-br from-slate-700 to-slate-800 hover:border-orange-400'
                    }`}
                  >
                    <div className="text-center">
                      <div className="text-3xl mb-2">{getCardIcon(card)}</div>
                      <div className="text-white font-bold text-lg">{CARDS[card].name}</div>
                    </div>
                  </button>
                ))}
              </div>

              <div className="flex justify-between items-center mb-6 p-4 bg-slate-700/50 rounded-2xl">
                <div className="text-orange-400 font-black text-xl">
                  Selected: {selectedCardIndices.length}/2
                </div>
                <div className="text-slate-300 text-sm font-semibold">
                  You keep 2; the rest are discarded.
                </div>
              </div>

              <div className="space-y-4">
                <button
                  onClick={() => {
                    console.log('Confirm clicked:', { selectedCount: selectedCardIndices.length, stealTargetPlayer, stealClaimedCard });
                    confirmCardSelection();
                  }}
                  disabled={selectedCardIndices.length !== 2}
                  className="w-full py-4 bg-gradient-to-r from-orange-600 to-orange-700 hover:from-orange-500 hover:to-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                >
                  CONFIRM SELECTION ({selectedCardIndices.length}/2)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Card Loss Selection Modal */}
      {showCardLossSelection && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-3xl p-8 max-w-3xl w-full border-4 border-red-500 shadow-2xl relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-red-500/10 to-pink-500/10"></div>
            <div className="relative z-10">
              <h3 className="text-3xl font-black text-white mb-6 flex items-center gap-3">
                <div className="w-12 h-12 bg-red-500 rounded-2xl flex items-center justify-center shadow-lg">
                  <AlertTriangle className="w-8 h-8 text-white" />
                </div>
                CHOOSE CARD TO LOSE
              </h3>
              <p className="text-slate-300 text-lg mb-6">
                {cardLossContext?.callerName} called your bluff! You must lose a card as penalty.
              </p>

              <div className="grid grid-cols-3 gap-4 mb-8 max-h-80 overflow-y-auto">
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
                    className="p-4 rounded-2xl border-4 border-red-500 bg-gradient-to-br from-red-500/20 to-pink-500/20 hover:border-red-400 transition-all transform hover:scale-105 shadow-lg"
                  >
                    <div className="text-center">
                      <div className="text-3xl mb-2">{getCardIcon(card)}</div>
                      <div className="text-white font-bold text-lg">{CARDS[card].name}</div>
                    </div>
                  </button>
                ))}
              </div>

              <div className="text-red-400 font-black text-center text-xl bg-red-500/10 border border-red-500/30 rounded-2xl p-4">
                Click a card to lose it as penalty
              </div>
            </div>
          </div>
        </div>
      )}

      {showBluffModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="bg-gradient-to-br from-slate-800 to-slate-900 rounded-3xl p-8 max-w-md w-full border-4 border-red-500 shadow-2xl relative overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-red-500/10 to-pink-500/10"></div>
            <div className="relative z-10">
              <h3 className="text-3xl font-black text-white mb-6 flex items-center gap-3">
                <div className="w-12 h-12 bg-red-500 rounded-2xl flex items-center justify-center shadow-lg">
                  <AlertTriangle className="w-8 h-8 text-white" />
                </div>
                CALL BLUFF?
              </h3>
              <p className="text-slate-300 text-lg mb-6">
                Are you sure you want to call {pendingAction ? players.find(p => p.id === pendingAction.playerId)?.player_name : callBluffContextAction ? players.find(p => p.id === callBluffContextAction.playerId)?.player_name : 'Unknown'}'s bluff?
              </p>
              <div className="bg-gradient-to-r from-red-500/20 to-pink-500/20 border-2 border-red-500/50 rounded-2xl p-4 mb-8 shadow-lg">
                <div className="flex items-center gap-3 mb-2">
                  <div className="w-6 h-6 bg-red-500 rounded-lg flex items-center justify-center">
                    <span className="text-white font-black text-xs">⚠️</span>
                  </div>
                  <p className="text-red-400 text-lg font-bold">WARNING:</p>
                </div>
                <p className="text-slate-300 text-sm">
                  If you're wrong, insured funds are unsecured first, then you pay $100.
                  If you still can't pay, you must lose a card.
                </p>
              </div>
              <div className="space-y-4">
                <button
                  onClick={handleCallBluff}
                  className="w-full py-4 bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                >
                  YES, CALL BLUFF
                </button>
                <button
                  onClick={() => setShowBluffModal(false)}
                  className="w-full py-3 bg-gradient-to-r from-slate-700 to-slate-800 hover:from-slate-600 hover:to-slate-700 text-white font-bold rounded-xl transition-all transform hover:scale-105 shadow-lg"
                >
                  CANCEL
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
