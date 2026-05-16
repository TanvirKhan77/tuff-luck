import { useState, useEffect } from 'react';
import { Player, GameRoom, CardType, CARDS } from '../lib/supabase';
import { CARD_RULES, getCardIcon, getPairKey, getSpendableMoney, getUninsuredMoney, getUpcomingDuelPairs } from '../lib/gameLogic';
import GameCard from './GameCard';
import { Shield, AlertTriangle, TrendingUp, LogOut, Copy, Check, ChevronDown, ChevronUp, Trophy } from 'lucide-react';
import { supabase } from '../lib/supabase';

const EMPTY_ACTIONS: any[] = [];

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
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);
  const [showActionModal, setShowActionModal] = useState(false);
  const [showBluffModal, setShowBluffModal] = useState(false);
  const [showExitModal, setShowExitModal] = useState(false);
  const [investAmount, setInvestAmount] = useState<number>(100);
  const [secondaryInvestAmount, setSecondaryInvestAmount] = useState<number>(100);
  const [pendingAction, setPendingAction] = useState<any>(null);
  const [showCardSelection, setShowCardSelection] = useState(false);
  const [availableCards, setAvailableCards] = useState<CardType[]>([]);
  // Index-based selection to support duplicates
  const [selectedCardIndices, setSelectedCardIndices] = useState<number[]>([]);
  const [stealTargetPlayer, setStealTargetPlayer] = useState<string | null>(null);
  const [stealTargetIds, setStealTargetIds] = useState<string[]>([]);
  const [stealClaimedCard, setStealClaimedCard] = useState<CardType | null>(null);
  const [lastProcessedActionKey, setLastProcessedActionKey] = useState<string>('');
  const [selectedDuelCard, setSelectedDuelCard] = useState<CardType | null>(null);
  const [duelCardConfirmed, setDuelCardConfirmed] = useState<boolean>(false);
  const [showCardLossSelection, setShowCardLossSelection] = useState(false);
  const [cardLossContext, setCardLossContext] = useState<{
    reason: string;
    callerName: string;
  } | null>(null);

  // Room code copy state and handler MUST be inside the component
  const [roomCodeCopied, setRoomCodeCopied] = useState(false);
  const [isHandCollapsed, setIsHandCollapsed] = useState(false);
  const [handMode, setHandMode] = useState<'claim' | 'bluff'>('claim');
  const [claimCount, setClaimCount] = useState<1 | 2>(1);
  const FIXED_INSURANCE_AMOUNT = 100;
  const copyRoomCode = async () => {
    await navigator.clipboard.writeText(room.code);
    setRoomCodeCopied(true);
    setTimeout(() => setRoomCodeCopied(false), 1500);
  };

  const handleExit = () => {
    setShowExitModal(true);
  };

  const handleConfirmExit = () => {
    setShowExitModal(false);
    window.location.reload();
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
        const targetPlayer = players.find(p => p.player_name === cardSelection.targetPlayer);
        if (targetPlayer) {
          setStealTargetPlayer(targetPlayer.id);
          setStealTargetIds([targetPlayer.id]);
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
  const claimCards = (currentPlayer.cards || []).slice(0, 2);
  const bluffCards = (['K', 'Q', 'J', 'A', '7', '4'] as CardType[]).filter((type) => !claimCards.includes(type));
  const handCardsToShow = currentPhase === 'duel' ? (currentPlayer.cards || []) : handMode === 'claim' ? claimCards : bluffCards;
  const availableClaimCopies = claimedCard ? currentPlayer.cards.filter((card) => card === claimedCard).length : 0;
  const canDoubleClaim = availableClaimCopies >= 2;
  const upcomingDuelPairs = getUpcomingDuelPairs(room);
  const upcomingDuelistIds = new Set(upcomingDuelPairs.flat());
  const upcomingDuelists = activePlayers.filter((player) => upcomingDuelistIds.has(player.id));
  const maxBetAmount = getSpendableMoney(currentPlayer, { allowInsured: true });
  const headerTurnLabel =
    currentPhase === 'finished'
      ? 'Game Over'
      : currentPhase === 'duel'
        ? 'Duel Phase'
        : isMyTurn
          ? 'Your Turn'
          : `${currentTurnPlayer?.player_name || 'Waiting'}'s Turn`;
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280;

  // Derive latest broadcast action from room for shared prompts
  const phaseActions = room.current_phase?.actions ?? EMPTY_ACTIONS;
  const unresolvedInvestments = phaseActions.flatMap((action) => {
    if (action.type !== 'invest') {
      return [];
    }

    if (Array.isArray(action.investments) && action.investments.length > 0) {
      return action.investments.map((investment: any) => ({
        playerId: action.playerId,
        targetId: investment.targetId,
        amount: investment.amount
      }));
    }

    if (action.targetId && action.amount) {
      return [{
        playerId: action.playerId,
        targetId: action.targetId,
        amount: action.amount
      }];
    }

    return [];
  });
  const latestDuelResult = [...phaseActions].reverse().find((a) => a.type === 'duel_result') || null;
  const duelSchedule = room.current_phase?.duel_schedule || [];
  const currentDuelRoundIndex = room.current_phase?.duel_round_index ?? 0;
  const resolvedPairKeys = new Set(
    ((room.current_phase?.pairs_resolved || []) as string[][]).map((pair) => getPairKey(pair))
  );
  const playerById = new Map(players.map((player) => [player.id, player]));
  const insuredTotal = players.reduce((sum, player) => sum + (player.insurance_amount || 0), 0);
  const totalOpenBets = unresolvedInvestments.reduce((sum, bet) => sum + (Number(bet.amount) || 0), 0);
  const bettingSlots = players.map((player) => {
    const bets = unresolvedInvestments.filter((bet) => bet.targetId === player.id);
    const total = bets.reduce((sum, bet) => sum + (Number(bet.amount) || 0), 0);

    return {
      player,
      bets,
      total
    };
  });
  const fixtureRounds = duelSchedule.map((pairs: string[][], roundIndex: number) => {
    const scheduledPlayerIds = new Set(pairs.flat());
    const skippedPlayers = players.filter((player) => !scheduledPlayerIds.has(player.id));

    return {
      roundIndex,
      pairs,
      skippedPlayers
    };
  });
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
        const targetIds: string[] = a.targetIds || (a.targetId ? [a.targetId] : []);
        if (!targetIds.includes(currentPlayer.id)) return false;

        const idx = phaseActions.findIndex((x) => x === a);
        const afterSteal = idx !== -1 ? phaseActions.slice(idx + 1) : [];

        const resolved = afterSteal.some(
          (r) =>
            // Bluff on steal has a recorded outcome (whether correct or not)
            (r.type === 'call_bluff' &&
              r.context === 'steal' &&
              r.targetPlayerId === a.playerId &&
              targetIds.includes(r.playerId) &&
              typeof r.wasCorrect !== 'undefined') ||
            // Thief confirmed selection for this target
            (r.type === 'steal_confirm' &&
              (r.targetIds || [r.targetId]).some((targetId: string) => targetIds.includes(targetId)) &&
              r.playerId === a.playerId)
        );

        const acceptedTargets = new Set(
          afterSteal
            .filter((r) => r.type === 'accept_steal' && (r.thiefId === a.playerId || !r.thiefId))
            .map((r) => r.playerId)
        );
        const allAccepted = targetIds.every((targetId) => acceptedTargets.has(targetId));

        return !resolved && !allAccepted;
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
        const targetIds: string[] = a.targetIds || (a.targetId ? [a.targetId] : []);
        const idx = phaseActions.findIndex((x) => x === a);
        const afterLawsuit = phaseActions.slice(idx + 1);
        const lawsuitCancelled = afterLawsuit.some(
          (r) =>
            r.type === 'call_bluff' &&
            r.context === 'lawsuit' &&
            r.targetPlayerId === a.playerId &&
            r.wasCorrect === true
        );
        const resolved = afterLawsuit.some(
          (r) =>
            (r.type === 'call_bluff' &&
              r.context === 'lawsuit' &&
              r.playerId === currentPlayer.id &&
              r.targetPlayerId === a.playerId &&
              typeof r.wasCorrect !== 'undefined') ||
            (r.type === 'ignore_lawsuit' &&
              r.playerId === currentPlayer.id)
        );
        return targetIds.includes(currentPlayer.id) && !lawsuitCancelled && !resolved;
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
  // Only gate if the current player hasn't yet responded to that specific tax
  const canCallBluff =
    currentPhase !== 'duel' &&
    (!!callBluffContextAction ||
      pendingBlocks.length > 0 ||
      (taxedByLatest && !hasRespondedToLastTax));

  const canUseHandActions =
    isMyTurn &&
    currentPhase !== 'duel' &&
    currentPhase !== 'finished' &&
    !showTaxResponse &&
    !canCallBluff;

  useEffect(() => {
    setIsHandCollapsed(!isMyTurn);
    if (isMyTurn) setHandMode('claim');
  }, [isMyTurn]);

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
  // Runs only on the investor's client to avoid duplicate ignore actions.
  useEffect(() => {
    const phaseActions = room.current_phase?.actions || [];
    const lastAction = phaseActions[phaseActions.length - 1];

    const actionKey = lastAction
      ? `${phaseActions.length - 1}:${lastAction.type}:${lastAction.playerId ?? ''}:${lastAction.targetPlayerId ?? ''}:${lastAction.targetId ?? ''}:${lastAction.context ?? ''}:${String(lastAction.wasCorrect ?? '')}:${lastAction.thiefId ?? ''}`
      : '';

    // Only process if we haven't already processed this action
    if (!lastAction || actionKey === lastProcessedActionKey) return;

    // Case 1: Bluff called on steal and thief was WRONG - thief gets to pick from combined hands
    if (lastAction.type === 'call_bluff' && lastAction.context === 'steal' && lastAction.wasCorrect === false) {
      const stealAction = [...phaseActions].reverse().find(action =>
        action.type === 'steal' &&
        action.playerId === lastAction.targetPlayerId &&
        (action.targetIds || [action.targetId]).includes(lastAction.playerId)
      );

      if (stealAction && currentPlayer.id === lastAction.targetPlayerId) {
        const targetIds = stealAction.targetIds || [stealAction.targetId];
        const targets = players.filter((player) => targetIds.includes(player.id));
        if (targets.length > 0) {
          setLastProcessedActionKey(actionKey);
          setStealTargetPlayer(targetIds[0]);
          setStealTargetIds(targetIds);
          setStealClaimedCard('7');
          const allCards = [...currentPlayer.cards, ...targets.flatMap((target) => target.cards)];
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
      setLastProcessedActionKey(actionKey);
      // Reset any pending steal states
      setStealTargetPlayer(null);
      setStealTargetIds([]);
      setStealClaimedCard(null);
      setShowCardSelection(false);
    }

    // Case 3: Target accepted the steal - thief gets to pick from combined hands
    else if (lastAction.type === 'accept_steal' && lastAction.thiefId === currentPlayer.id) {
      const stealAction = [...phaseActions].reverse().find(
        (a) =>
          a.type === 'steal' &&
          a.playerId === lastAction.thiefId &&
          (a.targetIds || [a.targetId]).includes(lastAction.playerId)
      );

      if (stealAction) {
        const targetIds = stealAction.targetIds || [stealAction.targetId];
        const afterSteal = phaseActions.slice(phaseActions.findIndex((entry) => entry === stealAction) + 1);
        const acceptedTargets = new Set(
          afterSteal
            .filter((entry) => entry.type === 'accept_steal' && (entry.thiefId === stealAction.playerId || !entry.thiefId))
            .map((entry) => entry.playerId)
        );
        const allAccepted = targetIds.every((targetId: string) => acceptedTargets.has(targetId));
        const targets = players.filter((player) => targetIds.includes(player.id));

        if (targets.length > 0 && (targetIds.length === 1 || allAccepted)) {
          setLastProcessedActionKey(actionKey);
          setStealTargetPlayer(targetIds[0]);
          setStealTargetIds(targetIds);
          setStealClaimedCard('7');
          const allCards = [...currentPlayer.cards, ...targets.flatMap((target) => target.cards)];
          setAvailableCards(allCards);
          setSelectedCardIndices([]);
          setShowCardSelection(true);
        }
      }
    }
  }, [room.current_phase?.actions, currentPlayer.id, currentPlayer.cards, players, lastProcessedActionKey]);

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
    setClaimCount(1);
    setSelectedTargetIds([]);
    setInvestAmount(100);
    setSecondaryInvestAmount(100);
    setShowActionModal(true);
  };

  const toggleTargetSelection = (playerId: string, limit: number) => {
    setSelectedTargetIds((currentSelection) => {
      if (currentSelection.includes(playerId)) {
        return currentSelection.filter((id) => id !== playerId);
      }

      if (currentSelection.length >= limit) {
        return currentSelection;
      }

      return [...currentSelection, playerId];
    });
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
    if (selectedCardIndices.length === 2 && stealTargetIds.length > 0 && stealClaimedCard) {
      const chosenCards = selectedCardIndices.map(i => availableCards[i]);
      const action = {
        type: 'steal_confirm',
        playerId: currentPlayer.id,
        claimedCard: stealClaimedCard,
        targetId: stealTargetPlayer ?? stealTargetIds[0],
        targetIds: stealTargetIds,
        selectedCards: chosenCards
      };
      onAction(action);
      setShowCardSelection(false);
      setShowActionModal(false);
      setClaimedCard(null);
      setSelectedTargetIds([]);
      setSelectedCardIndices([]);
      setAvailableCards([]);
      setStealTargetPlayer(null);
      setStealTargetIds([]);
      setStealClaimedCard(null);
    } else {
      console.log('Cannot confirm selection:', { selectedCount: selectedCardIndices.length, stealTargetIds, stealClaimedCard });
    }
  };

  const handleAction = (type: string) => {
    if (!claimedCard) return;

    const action: any = {
      type,
      playerId: currentPlayer.id,
      claimedCard,
      claimCount,
      timestamp: Date.now()
    };

    switch (type) {
      case 'tax':
        if (claimedCard === 'K') {
          action.amount = claimCount === 2 ? 50 : 25;
          setPendingAction(action);
          onAction(action);
        }
        break;

      case 'insurance':
        if (
          claimedCard === '4' &&
          getAvailableMoney(currentPlayer) >= (claimCount === 2 ? FIXED_INSURANCE_AMOUNT * 2 : FIXED_INSURANCE_AMOUNT)
        ) {
          action.amount = claimCount === 2 ? FIXED_INSURANCE_AMOUNT * 2 : FIXED_INSURANCE_AMOUNT;
          onAction(action);
        }
        break;

      case 'bribe':
        if (claimedCard === 'Q') {
          const selectedTargets = selectedTargetIds;
          const cost = claimCount === 2 ? 50 : 25;
          const selectedPlayers = players.filter((player) => selectedTargets.includes(player.id));
          const hasValidSelection = claimCount === 2
            ? (
                (selectedTargets.length === 1 && (selectedPlayers[0]?.insurance_amount || 0) >= 200) ||
                (selectedTargets.length === 2 &&
                  selectedPlayers.length === 2 &&
                  selectedPlayers.every((player) => (player.insurance_amount || 0) >= 100))
              )
            : (
                selectedTargets.length === 1 &&
                selectedPlayers.length === 1 &&
                (selectedPlayers[0]?.insurance_amount || 0) >= 100
              );
          if (!hasValidSelection || getAvailableMoney(currentPlayer) < cost) {
            return;
          }
          action.targetIds = selectedTargets;
          action.targetId = selectedTargets[0];
          action.cost = cost;
          onAction(action);
        }
        break;

      case 'lawsuit':
        if (claimedCard === 'A') {
          const selectedTargets = selectedTargetIds;
          const cost = claimCount === 2 ? 50 : 25;
          const selectedPlayers = players.filter((player) => selectedTargets.includes(player.id));
          const hasValidSelection = claimCount === 2
            ? (
                (selectedTargets.length === 1 && selectedPlayers.length === 1) ||
                (selectedTargets.length === 2 && selectedPlayers.length === 2)
              )
            : (selectedTargets.length === 1 && selectedPlayers.length === 1);
          if (!hasValidSelection || getAvailableMoney(currentPlayer) < cost) {
            return;
          }
          const allTargetsValid = selectedTargets.every((playerId) => {
            const target = players.find((player) => player.id === playerId);
            const vulnerable = target ? Math.max(getAvailableMoney(target), 0) : 0;
            return vulnerable > 0;
          });
          if (!allTargetsValid) {
            return;
          }
          action.targetIds = selectedTargets;
          action.targetId = selectedTargets[0];
          action.cost = cost;
          setPendingAction(action);
          onAction(action);
        }
        break;

      case 'steal':
        if (claimedCard === '7' && selectedTargetIds.length === claimCount) {
          // For Rebel steal, don't show card selection immediately
          // Instead, let the target player get the bluff call dialog first
          // The card selection will happen after the target responds
          const action = {
            type: 'steal',
            playerId: currentPlayer.id,
            claimedCard: claimedCard,
            claimCount,
            targetId: selectedTargetIds[0],
            targetIds: selectedTargetIds
          };
          onAction(action);
        }
        break;

      case 'steal_after_bluff':
        // This case handles when a bluff call was wrong on a steal
        // The thief gets to select from 4 cards (original + target's cards)
        if (claimedCard === '7' && selectedTargetIds.length > 0) {
          const targets = players.filter((player) => selectedTargetIds.includes(player.id));
          if (targets.length === selectedTargetIds.length) {
            // Store the values in separate state variables
            setStealTargetPlayer(selectedTargetIds[0]);
            setStealTargetIds(selectedTargetIds);
            setStealClaimedCard(claimedCard);

            // Combine thief's cards with target cards
            const allCards = [...currentPlayer.cards, ...targets.flatMap((target) => target.cards)];
            setAvailableCards(allCards);
            setShowCardSelection(true);
          }
        }
        break;

      case 'invest':
        if (
          claimedCard === 'J' &&
          selectedTargetIds.length === claimCount &&
          selectedTargetIds.every((targetId) => upcomingDuelistIds.has(targetId))
        ) {
          const normalizedPrimaryBet = Math.max(Math.floor(investAmount || 0), 0);
          const normalizedSecondaryBet = claimCount === 2 ? Math.max(Math.floor(secondaryInvestAmount || 0), 0) : 0;
          const investments = selectedTargetIds.map((targetId, index) => ({
            targetId,
            amount: index === 0 ? normalizedPrimaryBet : normalizedSecondaryBet
          }));
          const totalBetAmount = investments.reduce((sum, investment) => sum + investment.amount, 0);
          if (
            investments.some((investment) => investment.amount <= 0) ||
            totalBetAmount > maxBetAmount
          ) {
            return;
          }
          action.investments = investments;
          action.amount = totalBetAmount;
          action.targetId = selectedTargetIds[0];
          action.targetIds = selectedTargetIds;
          onAction(action);
        }
        break;

      case 'chicken_out':
        onAction({ type: 'chicken_out', playerId: currentPlayer.id });
        break;
    }

    setShowActionModal(false);
    setClaimedCard(null);
    setSelectedTargetIds([]);
    setInvestAmount(100);
    setSecondaryInvestAmount(100);
  };

  const handleBlockTax = (blockClaimCount: 1 | 2 = 1) => {
    const target = callBluffContextAction;
    if (!target) return;
    const charge = target.charges?.[currentPlayer.id] || target.amount || 0;
    const blockedAmount =
      (target.claimCount || 1) === 2 && blockClaimCount === 1
        ? Math.min(25, charge)
        : charge;
    const amountPaid = Math.max(charge - blockedAmount, 0);

    // Allow players to fake block - they can pretend to have a Shark
    // The taxer can call their bluff if they don't actually have one
    onAction({
      type: 'block_tax',
      playerId: currentPlayer.id,
      taxerId: target.playerId,
      claimedCard: 'K',
      claimCount: blockClaimCount,
      blockedAmount,
      amountPaid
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
      claimedCount: target.claimCount || 1,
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

  useEffect(() => {
    if (currentPhase !== 'duel') {
      setSelectedDuelCard(null);
      setDuelCardConfirmed(false);
      return;
    }

    setSelectedDuelCard(null);
    setDuelCardConfirmed(false);
  }, [currentPhase, room.current_phase?.duel_round_index]);

  const getPhaseDisplay = () => {
    const roundNumber = room.current_phase?.round ?? ((room.current_phase?.duel_round_index ?? 0) + 1);
    switch (currentPhase) {
      case 'transaction_1':
        return `ROUND ${roundNumber} - TRANSACTION 1`;
      case 'transaction_2':
        return `ROUND ${roundNumber} - TRANSACTION 2`;
      case 'duel': {
        const pairs = room.current_phase?.duel_pairs || [];
        const roundIdx = (room.current_phase?.duel_round_index ?? 0) + 1;
        const totalRounds = room.current_phase?.duel_schedule?.length || (players.length - 1);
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
    return getUninsuredMoney(player);
  };

  const getActionPhaseLabel = (action: any) => {
    if (action?.type === 'game_finished') return 'GAME END';
    const duelTypes = new Set(['duel_start', 'duel_card', 'duel_result']);
    if (duelTypes.has(action?.type)) return 'DUEL';
    if (room.status === 'transaction_2') return 'TRANSACTION 2';
    return 'TRANSACTION 1';
  };

  const getActionSummary = (action: any) => {
    if (!action) return 'No action';
    if (action.type === 'game_finished') {
      const winner = action.winnerName || winnerPlayerName || 'No Winner';
      const moneySuffix = typeof action.winnerMoney === 'number' ? ` with $${action.winnerMoney}` : '';
      return `Winner: ${winner}${moneySuffix}`;
    }
    if (action.type === 'tax') {
      return `claimed ${CARD_RULES.K.name} and charged $${action.amount ?? 25} tax`;
    }
    if (action.type === 'insurance') {
      return `claimed ${CARD_RULES['4'].name} and insured $${action.amount ?? 100}`;
    }
    if (action.type === 'bribe') {
      return `claimed ${CARD_RULES.Q.name} against ${action.targetPlayerName || 'a player'}`;
    }
    if (action.type === 'lawsuit') {
      return `claimed ${CARD_RULES.A.name} against ${action.targetPlayerName || 'a player'}`;
    }
    if (action.type === 'steal') {
      const targetNames = (action.targetIds || [action.targetId])
        .map((targetId: string) => players.find((p) => p.id === targetId)?.player_name || 'a player')
        .join(', ');
      return `claimed ${CARD_RULES['7'].name} against ${targetNames}`;
    }
    if (action.type === 'invest') {
      const betSummary = Array.isArray(action.investments) && action.investments.length > 0
        ? action.investments
          .map((investment: any) => `${players.find((p) => p.id === investment.targetId)?.player_name || 'a duelist'} ($${investment.amount})`)
          .join(', ')
        : `${players.find((p) => p.id === action.targetId)?.player_name || 'a duelist'} ($${action.amount ?? 0})`;
      return `claimed ${CARD_RULES.J.name} and bet on ${betSummary}`;
    }
    if (action.type === 'chicken_out') {
      return 'took a free pass for $25';
    }
    if (action.type === 'duel_result') {
      const winner = action.winnerName || 'DRAW';
      const loser = action.loserName || 'No Loser';
      const investorBonus = (action.investmentBonus ?? 0) > 0 ? ` | Investors +$${action.investmentBonus}` : '';
      return `${winner} defeated ${loser}${investorBonus}`;
    }
    if (action.type === 'duel_start') {
      return `Duel round ${(action.roundIndex ?? 0) + 1} started`;
    }
    return String(action.type || '').split('_').join(' ');
  };

  const renderActionModal = () => {
    if (!showActionModal || !claimedCard) return null;
    const cardInfo = CARDS[claimedCard];
    const cardRule = CARD_RULES[claimedCard];

    return (
      <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-3">
        <div className="bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 rounded-2xl p-3.5 md:p-4 max-w-[22rem] w-full border border-cyan-300/35 shadow-[0_20px_50px_rgba(0,0,0,0.6)] relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10"></div>
          <div className="relative z-10">
            <div className="rounded-xl border border-cyan-300/35 bg-slate-900/80 p-3 mb-3 shadow-[0_0_20px_rgba(34,211,238,0.15)]">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-cyan-300 to-fuchsia-300 text-slate-900 font-black flex items-center justify-center text-lg">
                  {getCardIcon(claimedCard)}
                </div>
                <div className="min-w-0">
                  <p className="text-cyan-100 text-[10px] font-black uppercase tracking-[0.14em]">Claim Card</p>
                  <p className="text-white text-sm font-bold truncate">{cardInfo.name} ({claimedCard})</p>
                  <p className="text-slate-300 text-[11px]">Players can call your bluff.</p>
                </div>
              </div>
            </div>

            <div className="text-left mb-2 space-y-1">
              <p className="text-slate-200 text-[11px] md:text-xs leading-relaxed">{cardRule.summary}</p>
              <p className="text-slate-300 text-[11px] md:text-xs leading-relaxed">
                Single: {cardRule.singleAction}
              </p>
              <p className="text-slate-400 text-[11px] md:text-xs leading-relaxed">
                Double: {cardRule.doubleAction}
              </p>
              {cardRule.blockText && (
                <p className="text-cyan-200 text-[11px] md:text-xs leading-relaxed">
                  Block: {cardRule.blockText}
                </p>
              )}
            </div>

            {canDoubleClaim && (
              <div className="mb-3 grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setClaimCount(1);
                    setSelectedTargetIds([]);
                  }}
                  className={`py-2 rounded-lg border font-black uppercase text-[11px] tracking-[0.08em] ${claimCount === 1
                    ? 'bg-cyan-300 text-slate-950 border-cyan-300'
                    : 'bg-slate-800 text-slate-200 border-slate-600'
                    }`}
                >
                  Single Claim
                </button>
                <button
                  onClick={() => {
                    setClaimCount(2);
                    setSelectedTargetIds([]);
                  }}
                  className={`py-2 rounded-lg border font-black uppercase text-[11px] tracking-[0.08em] ${claimCount === 2
                    ? 'bg-orange-300 text-slate-950 border-orange-300'
                    : 'bg-slate-800 text-slate-200 border-slate-600'
                    }`}
                >
                  Double Claim
                </button>
              </div>
            )}

            <div className="space-y-2">
              {claimedCard === 'K' && (
                <button
                  onClick={() => handleAction('tax')}
                  className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/40 transition-all shadow-[0_8px_22px_rgba(56,189,248,0.32)]"
                >
                  {claimCount === 2 ? 'Charge Double Tax $50' : CARD_RULES.K.ui.actionLabel}
                </button>
              )}

              {claimedCard === 'Q' && (
                <>
                  <p className="text-slate-400 text-sm">{CARD_RULES.Q.ui.targetPrompt}</p>
                  <div className="space-y-2 max-h-40 overflow-y-auto">
                    {activePlayers
                      .filter(p => p.id !== currentPlayer.id && p.insurance_amount > 0)
                      .map(p => (
                        <button
                          key={p.id}
                          onClick={() => toggleTargetSelection(p.id, claimCount === 2 ? 2 : 1)}
                          className={`w-full py-2.5 px-3 rounded-lg font-black text-[11px] uppercase tracking-[0.08em] transition-all border ${selectedTargetIds.includes(p.id)
                              ? 'bg-cyan-500/25 border-cyan-300/55 text-cyan-100'
                              : 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-cyan-300/40 hover:text-cyan-100'
                            }`}
                        >
                          {p.player_name} (Insured: ${p.insurance_amount})
                        </button>
                      ))}
                  </div>
                  {(() => {
                    const selectedTargets = players.filter((player) => selectedTargetIds.includes(player.id));
                    const validBribeSelection = claimCount === 2
                      ? (
                          (selectedTargetIds.length === 1 && (selectedTargets[0]?.insurance_amount || 0) >= 200) ||
                          (selectedTargetIds.length === 2 &&
                            selectedTargets.length === 2 &&
                            selectedTargets.every((player) => (player.insurance_amount || 0) >= 100))
                        )
                      : (
                          selectedTargetIds.length === 1 &&
                          selectedTargets.length === 1 &&
                          (selectedTargets[0]?.insurance_amount || 0) >= 100
                        );

                    return validBribeSelection && getAvailableMoney(currentPlayer) >= (claimCount === 2 ? 50 : 25) && (
                    <button
                      onClick={() => handleAction('bribe')}
                      className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-fuchsia-600 hover:from-cyan-400 hover:to-fuchsia-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/35 transition-all shadow-[0_8px_22px_rgba(34,211,238,0.32)]"
                    >
                      {claimCount === 2 ? 'Bribe Away $200 Insurance' : CARD_RULES.Q.ui.actionLabel}
                    </button>
                    );
                  })()}
                  {getAvailableMoney(currentPlayer) < (claimCount === 2 ? 50 : 25) && (
                    <p className="text-red-400 text-sm text-center">Need ${claimCount === 2 ? 50 : 25} uninsured money to use Lady Bribesworth!</p>
                  )}
                  {claimCount === 2 && selectedTargetIds.length > 0 && (
                    <p className="text-slate-400 text-xs text-center">
                      Select 1 player with at least $200 insured or 2 players with at least $100 insured each.
                    </p>
                  )}
                </>
              )}

              {claimedCard === 'J' && (
                <>
                  <p className="text-slate-400 text-sm">{CARD_RULES.J.ui.targetPrompt}</p>
                  <div className="space-y-2 max-h-32 overflow-y-auto mb-3">
                    {upcomingDuelists.map(p => (
                      <button
                        key={p.id}
                        onClick={() => toggleTargetSelection(p.id, claimCount === 2 ? 2 : 1)}
                        className={`w-full py-2 px-4 rounded-lg font-bold transition-all ${selectedTargetIds.includes(p.id)
                            ? 'bg-cyan-500/25 border-cyan-300/55 text-cyan-100'
                            : 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-cyan-300/40 hover:text-cyan-100'
                          }`}
                      >
                        {p.player_name}
                      </button>
                    ))}
                  </div>
                  {upcomingDuelists.length === 0 && (
                    <p className="text-red-400 text-sm text-center">No upcoming duelists are available for betting yet.</p>
                  )}
                  <div className="space-y-2">
                    <label className="block text-sm font-semibold text-slate-300">
                      Bet Amount
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(maxBetAmount, 1)}
                      step={1}
                      value={investAmount}
                      onChange={(event) => setInvestAmount(Number(event.target.value))}
                      className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white outline-none focus:border-cyan-300"
                    />
                    <p className="text-xs text-slate-400">
                      Available to bet: ${maxBetAmount}. Bets may use insured money, but not already committed investments.
                    </p>
                  </div>
                  {claimCount === 2 && (
                    <div className="space-y-2">
                      <label className="block text-sm font-semibold text-slate-300">
                        Second Bet Amount
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={Math.max(maxBetAmount, 1)}
                        step={1}
                        value={secondaryInvestAmount}
                        onChange={(event) => setSecondaryInvestAmount(Number(event.target.value))}
                        className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-white outline-none focus:border-cyan-300"
                      />
                    </div>
                  )}
                  {selectedTargetIds.length === claimCount &&
                    investAmount > 0 &&
                    investAmount <= maxBetAmount &&
                    (claimCount === 1 || secondaryInvestAmount > 0) &&
                    (claimCount === 1 || investAmount + secondaryInvestAmount <= maxBetAmount) && (
                    <button
                      onClick={() => handleAction('invest')}
                      className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/35 transition-all shadow-[0_8px_22px_rgba(56,189,248,0.32)]"
                    >
                      {claimCount === 2 ? `Place $${investAmount} + $${secondaryInvestAmount} Bets` : `Place $${investAmount} Bet`}
                    </button>
                  )}
                  {(investAmount <= 0 ||
                    investAmount > maxBetAmount ||
                    (claimCount === 2 && (secondaryInvestAmount <= 0 || investAmount + secondaryInvestAmount > maxBetAmount))) && (
                    <p className="text-red-400 text-sm text-center">Enter a valid bet between $1 and ${maxBetAmount}.</p>
                  )}
                </>
              )}

              {claimedCard === 'A' && (
                <>
                  <p className="text-slate-400 text-sm">{CARD_RULES.A.ui.targetPrompt}</p>
                  <div className="space-y-2 max-h-40 overflow-y-auto">
                    {activePlayers
                      .filter(p => p.id !== currentPlayer.id)
                      .map(p => {
                        const vulnerable = getAvailableMoney(p);
                        return (
                          <button
                            key={p.id}
                            onClick={() => toggleTargetSelection(p.id, claimCount === 2 ? 2 : 1)}
                            className={`w-full py-2.5 px-3 rounded-lg font-black text-[11px] uppercase tracking-[0.08em] transition-all border ${selectedTargetIds.includes(p.id)
                                ? 'bg-cyan-500/25 border-cyan-300/55 text-cyan-100'
                                : 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-cyan-300/40 hover:text-cyan-100'
                              }`}
                          >
                            {p.player_name} (Vulnerable: ${Math.max(vulnerable, 0)})
                          </button>
                        );
                      })}
                  </div>
                  {(() => {
                    const selectedTargets = players.filter(p => selectedTargetIds.includes(p.id));
                    const selectedTargetsAvailable = selectedTargets.map((target) => Math.max(getAvailableMoney(target), 0));
                    const validLawsuitSelection = claimCount === 2
                      ? (
                          (selectedTargetIds.length === 1 && selectedTargets.length === 1) ||
                          (selectedTargetIds.length === 2 && selectedTargets.length === 2)
                        )
                      : (selectedTargetIds.length === 1 && selectedTargets.length === 1);

                    return (
                      <>
                        {validLawsuitSelection && getAvailableMoney(currentPlayer) >= (claimCount === 2 ? 50 : 25) && (
                          <button
                            onClick={() => handleAction('lawsuit')}
                            disabled={selectedTargetsAvailable.some((amount) => amount <= 0)}
                            className={`w-full py-2.5 font-bold rounded-lg transition-all ${selectedTargetsAvailable.some((amount) => amount <= 0)
                                ? 'bg-slate-700 text-slate-400 cursor-not-allowed opacity-60'
                                : 'bg-gradient-to-r from-cyan-600 to-blue-700 hover:from-cyan-500 hover:to-blue-600 text-white border border-cyan-200/35 shadow-[0_8px_22px_rgba(56,189,248,0.3)]'
                              }`}
                          >
                            {claimCount === 2 ? 'File Double Lawsuit $50' : CARD_RULES.A.ui.actionLabel}
                          </button>
                        )}
                        {getAvailableMoney(currentPlayer) < (claimCount === 2 ? 50 : 25) && (
                          <div className="mt-2 bg-red-500/10 border border-red-500 rounded-lg p-2 text-red-400 text-sm font-semibold">
                            Need ${claimCount === 2 ? 50 : 25} uninsured money to file a lawsuit
                          </div>
                        )}
                        {selectedTargetIds.length > 0 && selectedTargetsAvailable.some((amount) => amount <= 0) && (
                          <div className="mt-2 bg-red-500/10 border border-red-500 rounded-lg p-2 text-red-400 text-sm font-semibold">
                            No available balance can't file lawsuit
                          </div>
                        )}
                        {claimCount === 2 && selectedTargetIds.length > 0 && !validLawsuitSelection && (
                          <div className="mt-2 bg-red-500/10 border border-red-500 rounded-lg p-2 text-red-400 text-sm font-semibold">
                            Double lawsuit must target either one player or two separate players.
                          </div>
                        )}
                      </>
                    );
                  })()}
                </>
              )}

              {claimedCard === '7' && (
                <>
                  <p className="text-slate-400 text-sm">{CARD_RULES['7'].ui.targetPrompt}</p>
                  <div className="space-y-2 max-h-40 overflow-y-auto">
                    {activePlayers
                      .filter(p => p.id !== currentPlayer.id)
                      .map(p => (
                        <button
                          key={p.id}
                          onClick={() => toggleTargetSelection(p.id, claimCount === 2 ? 2 : 1)}
                          className={`w-full py-2.5 px-3 rounded-lg font-black text-[11px] uppercase tracking-[0.08em] transition-all border ${selectedTargetIds.includes(p.id)
                              ? 'bg-cyan-500/25 border-cyan-300/55 text-cyan-100'
                              : 'bg-slate-800/90 border-slate-600 text-slate-200 hover:border-cyan-300/40 hover:text-cyan-100'
                            }`}
                        >
                          {p.player_name} ({p.cards?.length || 0} cards)
                        </button>
                      ))}
                  </div>
                  {selectedTargetIds.length === claimCount && (
                    <button
                      onClick={() => handleAction('steal')}
                      className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-fuchsia-600 hover:from-cyan-400 hover:to-fuchsia-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/35 transition-all shadow-[0_8px_22px_rgba(34,211,238,0.32)]"
                    >
                      {claimCount === 2 ? 'Seize Two Hands' : CARD_RULES['7'].ui.actionLabel}
                    </button>
                  )}
                </>
              )}

              {claimedCard === '4' && (
                <>
                  <div className="space-y-2">
                    <div className="min-w-0">
                      <label className="block text-sm font-semibold text-slate-300 mb-2">
                        {CARD_RULES['4'].name} Insurance (Fixed)
                      </label>
                      <div className="text-xs text-slate-400 mt-1">
                        You can secure ${claimCount === 2 ? FIXED_INSURANCE_AMOUNT * 2 : FIXED_INSURANCE_AMOUNT}. Available unsecured: ${Math.max(0, getAvailableMoney(currentPlayer))}
                      </div>
                    </div>

                    {getAvailableMoney(currentPlayer) >= (claimCount === 2 ? FIXED_INSURANCE_AMOUNT * 2 : FIXED_INSURANCE_AMOUNT) ? (
                      <button
                        onClick={() => handleAction('insurance')}
                        className="w-full py-2.5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black uppercase tracking-[0.08em] rounded-lg border border-cyan-200/35 transition-all shadow-[0_8px_22px_rgba(56,189,248,0.32)]"
                      >
                        {claimCount === 2 ? 'Insure $200' : CARD_RULES['4'].ui.actionLabel}
                      </button>
                    ) : (
                      <div className="text-red-400 text-sm text-center">
                        You need at least ${claimCount === 2 ? 200 : 100} unsecured money to use Merchantstein.
                      </div>
                    )}
                  </div>
                </>
              )}

              <button
                onClick={() => {
                  setShowActionModal(false);
                  setClaimedCard(null);
                  setSelectedTargetIds([]);
                }}
                className="w-full py-2.5 bg-slate-800/95 hover:bg-slate-700 text-slate-100 font-black uppercase tracking-[0.08em] rounded-lg border border-slate-500/60 transition-all"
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
    <div className="game-shell h-[100dvh] overflow-hidden flex flex-col m-0 p-0">
      <div className="h-full w-full pt-0 pb-28 md:pb-36 lg:pr-80 px-3 sm:px-4 md:px-5 overflow-y-auto flex flex-col">
        {/* Header */}
        <div className="fixed inset-x-0 !top-0 lg:right-80 z-50 neon-panel rounded-none px-2.5 py-2 sm:px-3 md:px-4 md:py-2.5 border-b border-cyan-400/20 relative overflow-hidden m-0">
          <div className="absolute inset-0 bg-gradient-to-r from-cyan-400/10 via-transparent to-fuchsia-400/10"></div>
          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-lg md:text-xl font-black text-cyan-300 uppercase tracking-[0.12em] leading-none">Tuff Luck</h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 max-w-full">
                <div className="bg-cyan-400/10 border border-cyan-300/40 rounded-lg px-2 py-1 max-w-full">
                  <p className="text-cyan-200 font-bold text-[10px] md:text-xs uppercase tracking-[0.14em] truncate">{getPhaseDisplay()}</p>
                </div>
                <div
                  className={`rounded-lg px-2 py-1 border max-w-full ${
                    isMyTurn
                      ? 'bg-cyan-500/15 border-cyan-300/45 text-cyan-100'
                      : 'bg-amber-500/15 border-amber-300/45 text-amber-100'
                  }`}
                >
                  <p className="font-bold text-[10px] md:text-xs uppercase tracking-[0.12em] truncate">{headerTurnLabel}</p>
                </div>
              </div>
              {room.status === 'finished' && winnerPlayerName && (
                <div className="mt-1 bg-orange-400/15 border border-orange-300/40 rounded-lg px-2 py-1 inline-block">
                  <p className="text-orange-200 font-semibold text-[10px] md:text-xs">Winner: {winnerPlayerName}</p>
                </div>
              )}
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <button
                onClick={handleExit}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 text-white rounded-lg border border-rose-200/40 shadow-[0_8px_20px_rgba(239,68,68,0.35)] transition-all"
                title="Exit Game"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="font-black text-xs uppercase tracking-[0.12em]">Exit</span>
              </button>
              <div className="inline-flex items-center justify-between gap-2 bg-slate-950/70 px-2 py-1.5 rounded-lg border border-cyan-300/35 shadow-lg min-w-[138px]">
                <span className="text-slate-300 text-[10px] font-semibold uppercase tracking-[0.14em]">Room</span>
                <span className="text-sm font-black text-orange-300 tracking-[0.2em]">{room.code}</span>
                <button
                  onClick={copyRoomCode}
                  className="p-1.5 hover:bg-cyan-400/20 rounded-md transition-all"
                  title="Copy room code"
                >
                  {roomCodeCopied ? (
                    <Check className="w-3.5 h-3.5 text-cyan-300" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="h-4" />

        {/* Bluff/Action Banner */}
        {canCallBluff && (callBluffContextAction || pendingBlocks.length > 0) && (
          <div className="bg-slate-900/85 backdrop-blur-xl border border-cyan-300/35 rounded-2xl p-3 md:p-4 mb-4 md:mb-6 shadow-[0_0_30px_rgba(56,189,248,0.18)] relative overflow-hidden lg:mr-2">
            <div className="absolute inset-0 bg-gradient-to-r from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10"></div>
            <div className="relative z-10">
              <div className="flex items-center gap-3 md:gap-4 mb-3 md:mb-4">
                <div className="w-8 h-8 bg-cyan-400/30 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg">
                  <AlertTriangle className="w-5 h-5 text-white" />
                </div>
                <div className="min-w-0">
                  {callBluffContextAction && (
                    <>
                      <p className="text-red-400 font-black text-base md:text-xl mb-2">
                        {callBluffContextAction.type === 'steal'
                          ? `${players.find(p => p.id === callBluffContextAction.playerId)?.player_name} (${CARD_RULES['7'].name}) seized your hand!`
                          : `${players.find(p => p.id === callBluffContextAction.playerId)?.player_name} claims to have ${CARDS[callBluffContextAction.claimedCard as CardType]?.name ?? callBluffContextAction.claimedCard ?? 'a card'}`
                        }
                      </p>
                      <p className="text-slate-300 text-sm md:text-lg font-semibold">
                        {callBluffContextAction.type === 'steal' || callBluffContextAction.type === 'invest' || callBluffContextAction.type === 'insurance' || callBluffContextAction.type === 'lawsuit'
                          ? "Do you want to call their bluff?"
                          : "Choose your response:"
                        }
                      </p>
                    </>
                  )}
                  {pendingBlocks.length > 0 && (
                    <>
                      <p className="text-red-400 font-black text-base md:text-xl mb-2">
                        Players blocked your action! You can call their bluff or ignore:
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                        {pendingTaxBlocks.map((block, idx) => (
                          <div key={`tax-${idx}`} className="bg-slate-900/70 rounded-xl p-3 border border-cyan-300/25 shadow-lg">
                            <p className="text-slate-200 font-bold mb-3">
                              {players.find(p => p.id === block.playerId)?.player_name} blocked your Count Taxula claim
                            </p>
                            <div className="flex flex-col sm:flex-row gap-2">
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
                                className="flex-1 py-2.5 bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-400 hover:to-rose-500 text-white font-black rounded-lg border border-red-300/40 transition-all shadow-[0_8px_24px_rgba(239,68,68,0.35)]"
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
                                className="flex-1 py-2.5 bg-slate-700/90 hover:bg-slate-600 text-white font-black rounded-lg border border-slate-500 transition-all"
                              >
                                IGNORE
                              </button>
                            </div>
                          </div>
                        ))}
                        {pendingStealBlocks.map((block, idx) => (
                          <div key={`steal-${idx}`} className="bg-slate-900/70 rounded-xl p-3 border border-cyan-300/25 shadow-lg">
                            <p className="text-slate-200 font-bold mb-3">
                              {players.find(p => p.id === block.playerId)?.player_name} blocked your Captain Rosebeard claim
                            </p>
                            <div className="flex flex-col sm:flex-row gap-2">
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
                                className="flex-1 py-2.5 bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-400 hover:to-rose-500 text-white font-black rounded-lg border border-red-300/40 transition-all shadow-[0_8px_24px_rgba(239,68,68,0.35)]"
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
                                className="flex-1 py-2.5 bg-slate-700/90 hover:bg-slate-600 text-white font-black rounded-lg border border-slate-500 transition-all"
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3">
                  <button
                    onClick={() => setShowBluffModal(true)}
                    className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all"
                  >
                    CALL BLUFF
                  </button>
                  <button
                    onClick={handleIgnoreLawsuit}
                    className="w-full py-2.5 px-3 rounded-lg border border-emerald-300/45 bg-emerald-500/15 hover:bg-emerald-400/25 text-emerald-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(16,185,129,0.2)] transition-all"
                  >
                    ACCEPT LAWSUIT
                  </button>
                </div>
              ) : callBluffContextAction && callBluffContextAction.type === 'steal' ? (
                <div className="flex justify-end">
                  <div className="w-full md:w-[380px] grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3">
                    <button
                      onClick={() => setShowBluffModal(true)}
                      className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all"
                    >
                      CALL BLUFF
                    </button>
                    <button
                      onClick={() => handleAcceptSteal()}
                      className="w-full py-2.5 px-3 rounded-lg border border-emerald-300/45 bg-emerald-500/15 hover:bg-emerald-400/25 text-emerald-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(16,185,129,0.2)] transition-all"
                    >
                      {CARD_RULES['7'].ui.acceptLabel}
                    </button>
                  </div>
                </div>
              ) : callBluffContextAction && callBluffContextAction.type === 'tax' ? (
                <div className={`mt-1 grid grid-cols-1 ${callBluffContextAction.claimCount === 2 ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-2 md:gap-3`}>
                  {callBluffContextAction.claimCount === 2 ? (
                    <>
                      <button
                        onClick={() => handleBlockTax(1)}
                        className="w-full py-2.5 px-3 rounded-lg border border-cyan-300/45 bg-cyan-500/15 hover:bg-cyan-400/25 text-cyan-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(34,211,238,0.2)] transition-all"
                      >
                        Block $25
                      </button>
                      <button
                        onClick={() => handleBlockTax(2)}
                        className="w-full py-2.5 px-3 rounded-lg border border-cyan-300/45 bg-cyan-500/15 hover:bg-cyan-400/25 text-cyan-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(34,211,238,0.2)] transition-all"
                      >
                        Block Full
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => handleBlockTax(1)}
                      className="w-full py-2.5 px-3 rounded-lg border border-cyan-300/45 bg-cyan-500/15 hover:bg-cyan-400/25 text-cyan-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(34,211,238,0.2)] transition-all"
                    >
                      {CARD_RULES.K.ui.blockLabel}
                    </button>
                  )}
                  <button
                    onClick={() => handlePayTax()}
                    className="w-full py-2.5 px-3 rounded-lg border border-emerald-300/45 bg-emerald-500/15 hover:bg-emerald-400/25 text-emerald-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_18px_rgba(16,185,129,0.2)] transition-all"
                  >
                    PAY TAX
                  </button>
                  <button
                    onClick={() => setShowBluffModal(true)}
                    className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all"
                  >
                    CALL BLUFF
                  </button>
                </div>
              ) : callBluffContextAction && callBluffContextAction.type === 'invest' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3">
                  <button
                    onClick={() => setShowBluffModal(true)}
                    className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all"
                  >
                    CALL BLUFF
                  </button>
                  <button
                    onClick={handleIgnoreInvest}
                    className="py-2.5 bg-slate-700/90 hover:bg-slate-600 text-white font-black rounded-lg border border-slate-500 transition-all"
                  >
                    IGNORE
                  </button>
                </div>
              ) : callBluffContextAction && callBluffContextAction.type === 'insurance' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 md:gap-3">
                  <button
                    onClick={() => setShowBluffModal(true)}
                    className="w-full py-2.5 px-3 rounded-lg border border-rose-300/45 bg-rose-500/20 hover:bg-rose-400/30 text-rose-100 font-black text-[11px] uppercase tracking-[0.12em] shadow-[0_0_20px_rgba(244,63,94,0.22)] transition-all"
                  >
                    CALL BLUFF
                  </button>
                  <button
                    onClick={handleIgnoreInsurance}
                    className="py-2.5 bg-slate-700/90 hover:bg-slate-600 text-white font-black rounded-lg border border-slate-500 transition-all"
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

        <section className="grid grid-cols-1 xl:grid-cols-12 gap-3 md:gap-4 mb-4 md:mb-6 lg:mr-2">
          <div className="xl:col-span-7 bg-slate-900/80 backdrop-blur-xl border border-cyan-300/25 rounded-2xl p-3 md:p-4 shadow-[0_0_28px_rgba(56,189,248,0.12)] overflow-hidden">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <div className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300">Matchmaker Board</div>
                <h3 className="text-white font-black text-lg md:text-xl">Duel Fixtures</h3>
                <p className="text-slate-400 text-xs md:text-sm">Round-robin fixtures for the whole game, with the current duel round highlighted.</p>
              </div>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-cyan-300/30 bg-cyan-400/10 text-cyan-100 text-xs font-black uppercase tracking-[0.14em]">
                <Trophy className="w-4 h-4" />
                Round {currentDuelRoundIndex + 1}/{Math.max(fixtureRounds.length, 1)}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {fixtureRounds.length > 0 ? fixtureRounds.map(({ roundIndex, pairs, skippedPlayers }) => {
                const isCurrentRound = roundIndex === currentDuelRoundIndex;
                const isPastRound = roundIndex < currentDuelRoundIndex;

                return (
                  <div
                    key={`fixture-round-${roundIndex}`}
                    className={`rounded-2xl border p-3 ${isCurrentRound
                      ? 'border-cyan-300/50 bg-cyan-400/10 shadow-[0_0_22px_rgba(34,211,238,0.12)]'
                      : isPastRound
                        ? 'border-emerald-300/25 bg-emerald-500/5'
                        : 'border-slate-700 bg-slate-950/45'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div className="text-sm font-black text-white uppercase tracking-[0.08em]">Round {roundIndex + 1}</div>
                      <span className={`text-[10px] font-black uppercase tracking-[0.14em] px-2 py-1 rounded-full border ${isCurrentRound
                        ? 'text-cyan-100 bg-cyan-500/20 border-cyan-300/35'
                        : isPastRound
                          ? 'text-emerald-100 bg-emerald-500/20 border-emerald-300/35'
                          : 'text-slate-300 bg-slate-800 border-slate-600'
                      }`}>
                        {isCurrentRound ? 'Current Duel' : isPastRound ? 'Completed' : 'Upcoming'}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {pairs.map((pair, pairIndex) => {
                        const left = playerById.get(pair[0]);
                        const right = playerById.get(pair[1]);
                        const pairKey = getPairKey(pair);
                        const isResolved = resolvedPairKeys.has(pairKey);
                        const isLivePair = isCurrentRound && (room.current_phase?.duel_pairs || []).some((currentPair: string[]) => getPairKey(currentPair) === pairKey);

                        return (
                          <div
                            key={`fixture-${roundIndex}-${pairIndex}`}
                            className={`rounded-xl border px-3 py-2 ${isResolved
                              ? 'border-emerald-300/35 bg-emerald-500/10'
                              : isLivePair
                                ? 'border-fuchsia-300/40 bg-fuchsia-500/10'
                                : 'border-slate-700 bg-slate-900/65'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-white font-bold text-sm truncate">
                                  {left?.player_name || 'Unknown'} vs {right?.player_name || 'Unknown'}
                                </div>
                                <div className="text-[11px] text-slate-400 mt-1">
                                  {[left, right]
                                    .filter(Boolean)
                                    .map((player) => `${player?.player_name}${player?.is_active ? '' : ' (out)'}`)
                                    .join('  •  ')}
                                </div>
                              </div>
                              <span className={`shrink-0 text-[10px] font-black uppercase tracking-[0.14em] px-2 py-1 rounded-full ${isResolved
                                ? 'text-emerald-100 bg-emerald-500/20'
                                : isLivePair
                                  ? 'text-fuchsia-100 bg-fuchsia-500/20'
                                  : 'text-slate-300 bg-slate-800'
                              }`}>
                                {isResolved ? 'Resolved' : isLivePair ? 'Live' : 'Scheduled'}
                              </span>
                            </div>
                          </div>
                        );
                      })}

                      {pairs.length === 0 && (
                        <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 px-3 py-2 text-slate-500 text-sm">
                          No duel fixtures in this round.
                        </div>
                      )}
                    </div>

                    {skippedPlayers.length > 0 && (
                      <div className="mt-3 text-[11px] text-amber-200 bg-amber-500/10 border border-amber-300/20 rounded-xl px-3 py-2">
                        Skip: {skippedPlayers.map((player) => player.player_name).join(', ')}
                      </div>
                    )}
                  </div>
                );
              }) : (
                <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-950/40 p-4 text-slate-400 text-sm">
                  Duel fixtures will appear here once the game starts.
                </div>
              )}
            </div>

            {latestDuelResult && (
              <div className="mt-3 rounded-2xl border border-fuchsia-300/25 bg-fuchsia-500/8 px-3 py-2 text-xs text-fuchsia-100">
                Last duel: {latestDuelResult.winnerName === 'DRAW'
                  ? `${latestDuelResult.winnerCard} tied ${latestDuelResult.loserCard}`
                  : `${latestDuelResult.winnerName} beat ${latestDuelResult.loserName}`}
              </div>
            )}
          </div>

          <div className="xl:col-span-5 grid grid-cols-1 gap-3 md:gap-4">
            <div className="bg-slate-900/80 backdrop-blur-xl border border-blue-300/20 rounded-2xl p-3 md:p-4 shadow-[0_0_24px_rgba(59,130,246,0.1)]">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <div className="text-[10px] font-black uppercase tracking-[0.18em] text-blue-300">Banker Board</div>
                  <h3 className="text-white font-black text-lg">Insurance Slots</h3>
                </div>
                <div className="text-right">
                  <div className="text-[10px] uppercase tracking-[0.14em] text-slate-400">Secured Total</div>
                  <div className="text-blue-200 font-black text-lg">${insuredTotal}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {players.map((player) => (
                  <div
                    key={`insurance-slot-${player.id}`}
                    className={`rounded-xl border px-3 py-2 ${player.insurance_amount > 0
                      ? 'border-blue-300/35 bg-blue-500/10'
                      : 'border-slate-700 bg-slate-950/45'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-white font-bold text-sm truncate">{player.player_name}</div>
                        <div className="text-[11px] text-slate-400">Uninsured: ${Math.max(getAvailableMoney(player), 0)}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Shield className={`w-4 h-4 ${player.insurance_amount > 0 ? 'text-blue-300' : 'text-slate-600'}`} />
                        <span className={`font-black text-sm ${player.insurance_amount > 0 ? 'text-blue-200' : 'text-slate-500'}`}>
                          ${player.insurance_amount || 0}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-slate-900/80 backdrop-blur-xl border border-emerald-300/20 rounded-2xl p-3 md:p-4 shadow-[0_0_24px_rgba(16,185,129,0.08)]">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <div className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-300">Betting Board</div>
                  <h3 className="text-white font-black text-lg">Open Wagers</h3>
                </div>
                <div className="text-right">
                  <div className="text-[10px] uppercase tracking-[0.14em] text-slate-400">Committed</div>
                  <div className="text-emerald-200 font-black text-lg">${totalOpenBets}</div>
                </div>
              </div>

              <div className="space-y-2">
                {bettingSlots.some((slot) => slot.total > 0) ? bettingSlots.filter((slot) => slot.total > 0).map(({ player, bets, total }) => {
                  const groupedBettors: Record<string, number> = {};
                  for (const bet of bets) {
                    groupedBettors[bet.playerId] = (groupedBettors[bet.playerId] || 0) + (Number(bet.amount) || 0);
                  }

                  return (
                    <div
                      key={`bet-slot-${player.id}`}
                      className={`rounded-xl border px-3 py-2 ${upcomingDuelistIds.has(player.id)
                        ? 'border-emerald-300/35 bg-emerald-500/10'
                        : 'border-slate-700 bg-slate-950/45'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-white font-bold text-sm truncate">{player.player_name}</div>
                          <div className="text-[11px] text-slate-400 mt-1">
                            {Object.entries(groupedBettors)
                              .map(([bettorId, amount]) => `${playerById.get(bettorId)?.player_name || 'Unknown'} $${amount}`)
                              .join('  •  ')}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <TrendingUp className="w-4 h-4 text-emerald-300" />
                          <span className="text-emerald-200 font-black text-sm">${total}</span>
                        </div>
                      </div>
                    </div>
                  );
                }) : (
                  <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 px-3 py-4 text-slate-400 text-sm">
                    No open bets right now.
                  </div>
                )}
              </div>

              {upcomingDuelists.length > 0 && (
                <div className="mt-3 text-[11px] text-slate-300 bg-slate-950/50 border border-slate-700 rounded-xl px-3 py-2">
                  Upcoming duelists: {upcomingDuelists.map((player) => player.player_name).join(', ')}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Poker Table Layout */}
        <div className="relative flex-1 min-h-[250px] sm:min-h-[320px] md:min-h-[460px] flex items-center justify-center w-full mt-1 md:mt-2 mb-2 md:mb-4">
          <div className="relative w-full max-w-6xl h-[240px] sm:h-[320px] md:h-[500px] lg:h-[560px] mx-auto">
          {/* Table Surface */}
          <div className="absolute inset-[-8px] md:inset-[-12px] rounded-[138px] sm:rounded-[173px] md:rounded-[213px] border-2 border-cyan-300/55 shadow-[0_0_28px_rgba(34,211,238,0.55),0_0_55px_rgba(56,189,248,0.35)] pointer-events-none" />
          {/* Player Seats */}
          {activePlayers.map((player, idx) => {
            const totalPlayers = activePlayers.length;
            const currentPlayerIndex = activePlayers.findIndex(p => p.id === currentPlayer.id);
            const relativeIndex = (idx - currentPlayerIndex + totalPlayers) % totalPlayers;
            const angle = (relativeIndex / totalPlayers) * 360 - 180; // Start from bottom
            const radius = viewportWidth < 640 ? 114 : viewportWidth < 768 ? 144 : viewportWidth < 1024 ? 210 : 258;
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
                    bg-slate-950/95 backdrop-blur-md rounded-xl md:rounded-2xl p-2.5 md:p-3 border shadow-2xl min-w-[130px] sm:min-w-[150px] md:min-w-[176px]
                    ${player.id === currentPlayer.id
                      ? 'border-cyan-300 shadow-cyan-400/30'
                      : room.current_phase?.currentPlayerIndex === idx && currentPhase !== 'duel'
                        ? 'border-orange-300 shadow-orange-300/30'
                        : 'border-slate-700 shadow-slate-900/20'
                    }
                    hover:shadow-xl transition-all duration-300 transform md:hover:scale-105
                    relative overflow-hidden
                  `}
                >
                  <div className="absolute inset-0 bg-gradient-to-br from-white/5 to-transparent"></div>
                  <div className="relative z-10">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <div className={`w-7 h-7 md:w-8 md:h-8 rounded-full flex items-center justify-center font-black text-white text-[11px] md:text-sm shadow-lg ${player.id === currentPlayer.id
                            ? 'bg-gradient-to-br from-cyan-300 to-cyan-500 text-slate-950'
                            : 'bg-gradient-to-br from-slate-500 to-slate-700'
                          }`}>
                          {idx + 1}
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-white text-xs md:text-sm leading-tight">{player.player_name}</div>
                          {player.id === currentPlayer.id && (
                            <span className="text-[10px] text-cyan-100 font-semibold bg-cyan-400/25 px-1 py-0.5 rounded-full">YOU</span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="text-sm md:text-base font-black text-orange-300">${player.money}</div>
                        <div className="text-[10px] md:text-xs text-slate-300 uppercase tracking-[0.12em]">{player.cards?.length || 0} cards</div>
                      </div>
                    </div>

                    <div className="space-y-1 text-[10px] md:text-xs">
                      {player.insurance_amount > 0 && (
                        <div className="flex items-center gap-1 bg-blue-500/10 border border-blue-500/30 rounded p-1">
                          <Shield className="w-3 h-3 text-blue-400" />
                          <span className="text-blue-300">Sec: ${player.insurance_amount}</span>
                        </div>
                      )}
                      {(() => {
                        // Show investments on this player from other players
                        const investActions = unresolvedInvestments.filter((action) => action.targetId === player.id);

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
        </div>


        <aside className="hidden lg:flex fixed right-0 top-0 h-full w-80 bg-slate-900/40 backdrop-blur-2xl border-l border-slate-800/30 flex-col z-40 shadow-[-10px_0_30px_rgba(0,0,0,0.5)]">
          <div className="p-6 border-b border-slate-700/30">
            <div className="text-lg font-bold text-cyan-300">Game Log</div>
            <div className="text-[10px] text-slate-500 font-semibold uppercase tracking-widest">Room: #{room.code}</div>
          </div>
          <div className="flex-1 overflow-y-auto p-6 space-y-2.5">
            {[...phaseActions].slice(-8).reverse().map((action: any, idx: number) => (
              <div key={`${action.type}-${idx}`} className="min-w-0">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-cyan-300 shrink-0 shadow-[0_0_8px_#81ecff]" />
                  <span className={`inline-block text-[9px] font-black px-2 py-0.5 rounded-full tracking-[0.08em] ${
                    getActionPhaseLabel(action) === 'GAME END'
                      ? 'text-emerald-100 bg-emerald-500/25 border border-emerald-300/35'
                      : getActionPhaseLabel(action) === 'DUEL'
                        ? 'text-fuchsia-100 bg-fuchsia-500/25 border border-fuchsia-300/35'
                        : getActionPhaseLabel(action) === 'TRANSACTION 2'
                          ? 'text-cyan-100 bg-cyan-500/20 border border-cyan-300/35'
                          : 'text-orange-100 bg-orange-500/20 border border-orange-300/35'
                  }`}>
                    {getActionPhaseLabel(action)}
                  </span>
                </div>
                <p className="mt-1 pl-4 text-xs text-slate-300 leading-relaxed capitalize">
                  <span className="text-cyan-200 font-bold">{players.find((p) => p.id === action.playerId)?.player_name || 'System'}</span>{' '}
                  {getActionSummary(action)}
                </p>
              </div>
            ))}
            {phaseActions.length === 0 && (
              <p className="text-xs text-slate-500">No actions yet.</p>
            )}
          </div>
        </aside>
        <div className="fixed bottom-0 left-0 right-0 lg:right-80 z-40 bg-slate-950/92 backdrop-blur-xl border-t border-cyan-400/20 px-4 md:px-6 pb-4 pt-3 shadow-[0_-10px_40px_rgba(0,0,0,0.8)]">
          <div className="absolute inset-0 bg-gradient-to-br from-cyan-400/5 to-fuchsia-500/5 pointer-events-none"></div>
          <div className="relative z-10 max-w-5xl mx-auto">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm md:text-base font-black text-cyan-100 tracking-[0.16em] uppercase">Your Hand</h2>
              <button
                onClick={() => setIsHandCollapsed((prev) => !prev)}
                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-cyan-300/40 bg-slate-900/70 text-cyan-100 text-xs font-bold uppercase tracking-[0.12em]"
              >
                {isHandCollapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                {isHandCollapsed ? 'Expand' : 'Collapse'}
              </button>
            </div>

            {!isHandCollapsed && (
              <>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3 mb-3">
                  <button
                    onClick={() => setHandMode('claim')}
                    disabled={currentPhase === 'finished'}
                    className={`flex items-center justify-center py-2 rounded-lg font-black uppercase text-[11px] tracking-[0.12em] border transition-all ${handMode === 'claim'
                        ? 'bg-cyan-300 text-slate-950 border-cyan-300'
                        : 'bg-slate-800 text-slate-200 border-slate-600'
                      } disabled:opacity-50 disabled:cursor-not-allowed`}
                  >
                    Claim Cards
                  </button>
                  <button
                    onClick={() => setHandMode('bluff')}
                    disabled={currentPhase === 'finished'}
                    className={`flex items-center justify-center py-2 rounded-lg font-black uppercase text-[11px] tracking-[0.12em] border transition-all ${handMode === 'bluff'
                        ? 'bg-orange-300 text-slate-950 border-orange-300'
                        : 'bg-slate-800 text-slate-200 border-slate-600'
                      } disabled:opacity-50 disabled:cursor-not-allowed`}
                  >
                    Bluff Cards
                  </button>
                  <button
                    onClick={() => setShowBluffModal(true)}
                    disabled={!canCallBluff}
                    className="flex items-center justify-center bg-slate-800 text-slate-200 py-2 rounded-lg font-black uppercase text-[11px] tracking-[0.12em] border border-slate-600 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Call Bluff
                  </button>
                  <button
                    onClick={() => onAction({ type: 'chicken_out', playerId: currentPlayer.id })}
                    disabled={!canUseHandActions}
                    className="flex items-center justify-center bg-slate-800 text-slate-200 py-2 rounded-lg font-black uppercase text-[11px] tracking-[0.12em] border border-slate-600 hover:border-yellow-400 hover:text-yellow-300 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Free Pass
                  </button>
                </div>

                <div className="relative h-1 w-full bg-slate-800 rounded-full overflow-hidden mb-2">
                  <div className="absolute left-0 top-0 h-full w-[65%] bg-gradient-to-r from-cyan-300 via-cyan-400 to-orange-300 shadow-[0_0_10px_#81ecff]" />
                </div>

                <div className="flex justify-between mb-3">
                  <span className="text-[10px] font-black text-cyan-300 uppercase tracking-[0.2em]">{isMyTurn ? 'Decision Required' : 'Standby'}</span>
                  <span className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">{currentPhase}</span>
                </div>

                <div className="mb-2 text-center text-xs font-bold text-slate-300 uppercase tracking-[0.14em]">
                  {currentPhase === 'duel'
                    ? 'Select Duel Card'
                    : handMode === 'claim'
                      ? 'Claim View (First 2 Cards)'
                      : 'Bluff View (Remaining Cards)'}
                </div>

                <div className="mt-2 flex flex-col md:flex-row md:items-start md:justify-center gap-3 md:gap-4">
                  <div className="flex-1">
                    <div className="flex flex-wrap gap-3 justify-center md:justify-start perspective-1000">
                      {handCardsToShow.length > 0 ? (
                        handCardsToShow.map((card, idx) => (
                          <GameCard
                            key={`${card}-${idx}`}
                            card={card}
                            isSelected={claimedCard === card}
                            onClick={() => (currentPhase === 'duel' ? handleDuelCardSelect(card) : handleClaimCard(card))}
                            disabled={
                              (currentPhase !== 'duel' && !canUseHandActions) ||
                              (currentPhase === 'duel' && !room.current_phase?.duel_pairs?.some((pair: string[]) => pair.includes(currentPlayer.id)))
                            }
                            size="medium"
                          />
                        ))
                      ) : (
                        <p className="text-slate-400 text-sm">
                          {handMode === 'bluff' ? 'No extra cards available in bluff view.' : 'No cards in hand'}
                        </p>
                      )}
                    </div>
                  </div>

                  {currentPhase === 'duel' && room.current_phase?.duel_pairs?.some((pair: string[]) => pair.includes(currentPlayer.id)) && (selectedDuelCard || duelCardConfirmed) && (
                    <div className="w-full md:w-[280px] md:shrink-0 p-3 rounded-xl border border-cyan-300/35 bg-gradient-to-br from-slate-900/90 to-slate-800/90 shadow-[0_0_16px_rgba(34,211,238,0.18)]">
                      {!duelCardConfirmed ? (
                        <div className="text-center md:text-left">
                          <p className="text-[10px] uppercase tracking-[0.12em] font-black text-cyan-300 mb-1">Duel Selection</p>
                          <p className="text-slate-100 mb-3 text-sm font-semibold">
                            {selectedDuelCard} ({CARDS[selectedDuelCard!].name})
                          </p>
                          <button
                            onClick={handleDuelCardConfirm}
                            className="w-full px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black uppercase tracking-[0.08em] rounded-lg transition-all text-xs"
                          >
                            Confirm Duel Card
                          </button>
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

        {renderActionModal()}

        {/* Card Selection Modal for Rebel */}
        {showCardSelection && (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-3">
            <div className="bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 rounded-2xl p-4 md:p-5 max-w-2xl w-full border border-cyan-300/40 shadow-[0_20px_55px_rgba(0,0,0,0.65)] relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10"></div>
              <div className="relative z-10">
                <h3 className="text-xl md:text-2xl font-black text-white mb-3 flex items-center gap-2.5">
                  <div className="w-8 h-8 bg-cyan-400/25 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg">
                    <AlertTriangle className="w-5 h-5 text-white" />
                  </div>
                  CHOOSE CARDS TO KEEP
                </h3>
                <p className="text-slate-300 text-sm mb-3">
                  Choose exactly 2 cards to keep from combined hands.
                </p>

                <div className="grid grid-cols-3 gap-4 mb-8 max-h-64 overflow-y-auto">
                  {availableCards.map((card, idx) => (
                    <button
                      key={idx}
                      onClick={() => handleCardSelection(idx)}
                      className={`p-4 rounded-2xl border-4 transition-all transform hover:scale-105 shadow-lg ${selectedCardIndices.includes(idx)
                          ? 'border-cyan-300 bg-gradient-to-br from-cyan-400/20 to-blue-500/20 shadow-cyan-500/20'
                          : 'border-slate-600 bg-gradient-to-br from-slate-700 to-slate-800 hover:border-cyan-300'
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
                  <div className="text-cyan-300 font-black text-xl">
                    Selected: {selectedCardIndices.length}/2
                  </div>
                  <div className="text-slate-300 text-sm font-semibold">
                    You keep 2; the rest are discarded.
                  </div>
                </div>

                <div className="space-y-2.5">
                  <button
                    onClick={() => {
                      console.log('Confirm clicked:', { selectedCount: selectedCardIndices.length, stealTargetPlayer, stealClaimedCard });
                      confirmCardSelection();
                    }}
                    disabled={selectedCardIndices.length !== 2}
                    className="w-full py-3 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-black rounded-xl border border-cyan-200/40 transition-all shadow-[0_8px_24px_rgba(56,189,248,0.35)]"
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
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-3">
            <div className="bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 rounded-2xl p-4 md:p-5 max-w-2xl w-full border border-rose-300/40 shadow-[0_20px_55px_rgba(0,0,0,0.65)] relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-rose-500/10 via-red-500/10 to-fuchsia-500/10"></div>
              <div className="relative z-10">
                <h3 className="text-xl md:text-2xl font-black text-white mb-3 flex items-center gap-2.5">
                  <div className="w-8 h-8 bg-cyan-400/30 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg">
                    <AlertTriangle className="w-5 h-5 text-white" />
                  </div>
                  CHOOSE CARD TO LOSE
                </h3>
                <p className="text-slate-300 text-sm mb-3">
                  {cardLossContext?.callerName} called your bluff! You must lose a card as penalty.
                </p>

                <div className="grid grid-cols-3 gap-4 mb-8 max-h-64 overflow-y-auto">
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

                <div className="text-rose-300 font-black text-center text-base bg-rose-500/10 border border-rose-300/30 rounded-xl p-3">
                  Click a card to lose it as penalty
                </div>
              </div>
            </div>
          </div>
        )}
        {showExitModal && (
          <div
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-3"
            onClick={() => setShowExitModal(false)}
          >
            <div
              className="bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 rounded-2xl p-4 md:p-5 max-w-sm w-full border border-cyan-300/35 shadow-[0_20px_55px_rgba(0,0,0,0.65)] relative overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="absolute inset-0 bg-gradient-to-br from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10"></div>
              <div className="relative z-10">
                <h3 className="text-xl md:text-2xl font-black text-white mb-3 flex items-center gap-2.5">
                  <div className="w-8 h-8 bg-cyan-400/30 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg">
                    <LogOut className="w-5 h-5 text-white" />
                  </div>
                  EXIT GAME?
                </h3>
                <p className="text-slate-300 text-sm mb-4">
                  You are about to leave this room. Any unsaved turn progress may be lost.
                </p>
                <div className="space-y-2.5">
                  <button
                    onClick={handleConfirmExit}
                    className="w-full py-2.5 bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 text-white font-black rounded-lg border border-rose-300/40 transition-all shadow-[0_8px_24px_rgba(244,63,94,0.35)]"
                  >
                    YES, EXIT
                  </button>
                  <button
                    onClick={() => setShowExitModal(false)}
                    className="w-full py-2.5 bg-slate-800/90 hover:bg-slate-700 text-slate-100 font-bold rounded-lg border border-slate-500/50 transition-all"
                  >
                    STAY IN GAME
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {showBluffModal && (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md flex items-center justify-center z-50 p-3">
            <div className="bg-gradient-to-br from-slate-900/95 via-slate-900 to-slate-950 rounded-2xl p-4 md:p-5 max-w-sm w-full border border-cyan-300/35 shadow-[0_20px_55px_rgba(0,0,0,0.65)] relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-rose-500/10 via-red-500/10 to-fuchsia-500/10"></div>
              <div className="relative z-10">
                <h3 className="text-xl md:text-2xl font-black text-white mb-3 flex items-center gap-2.5">
                  <div className="w-8 h-8 bg-cyan-400/30 border border-cyan-300/50 rounded-xl flex items-center justify-center shadow-lg">
                    <AlertTriangle className="w-5 h-5 text-white" />
                  </div>
                  CALL BLUFF?
                </h3>
                <p className="text-slate-300 text-sm mb-3">
                  Are you sure you want to call {pendingAction ? players.find(p => p.id === pendingAction.playerId)?.player_name : callBluffContextAction ? players.find(p => p.id === callBluffContextAction.playerId)?.player_name : 'Unknown'}'s bluff?
                </p>
                <div className="bg-gradient-to-r from-red-500/20 to-pink-500/20 border-2 border-red-500/50 rounded-xl p-3 mb-4 shadow-lg">
                  <div className="flex items-center gap-3 mb-2">
                    <div className="w-6 h-6 bg-red-500 rounded-lg flex items-center justify-center">
                      <span className="text-white font-black text-xs">!</span>
                    </div>
                    <p className="text-rose-300 text-base font-black uppercase tracking-[0.08em]">WARNING:</p>
                  </div>
                  <p className="text-slate-300 text-sm">
                    If you're wrong, insured funds are unsecured first, then you pay $100.
                    If you still can't pay, you must lose a card.
                  </p>
                </div>
                <div className="space-y-2.5">
                  <button
                    onClick={handleCallBluff}
                    className="w-full py-2.5 bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-400 hover:to-rose-500 text-white font-black rounded-lg border border-red-300/40 transition-all shadow-[0_8px_24px_rgba(239,68,68,0.35)]"
                  >
                    YES, CALL BLUFF
                  </button>
                  <button
                    onClick={() => setShowBluffModal(false)}
                    className="w-full py-2.5 bg-slate-800/90 hover:bg-slate-700 text-slate-100 font-bold rounded-lg border border-slate-500/50 transition-all"
                  >
                    CANCEL
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}









