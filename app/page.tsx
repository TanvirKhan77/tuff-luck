'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase, GameRoom, Player, CardType, CARDS, GameHistory, Profile, UserStats } from '@/src/lib/supabase';
import {
  CARD_RULES,
  canAffordFromTotal,
  countMatchingCards,
  dealCards,
  filterPlayableDuelPairs,
  generateDuelSchedule,
  generateFreshCards,
  generateRoomCode,
  getPairKey,
  getUpcomingDuelPairs,
  getUninsuredMoney,
  moveMoneyToInsurance,
  payBank,
  receiveFromBank,
  releaseInvestment,
  removeOneCardForPenalty,
  removeInsurance,
  replaceClaimedCardsInHand,
  reserveInvestment,
  getCardIcon,
  getSpendableMoney
} from '@/src/lib/gameLogic';
import GameLobby from '@/src/components/GameLobby';
import AuthScreen, { PasswordRecoveryScreen } from '@/src/components/AuthScreen';
import WaitingRoom from '@/src/components/WaitingRoom';
import GameHeader from '@/src/components/game/GameHeader';
import BluffBanner from '@/src/components/game/BluffBanner';
import DuelFixturesPanel from '@/src/components/game/DuelFixturesPanel';
import InsurancePanel from '@/src/components/game/InsurancePanel';
import BettingPanel from '@/src/components/game/BettingPanel';
import PokerTable from '@/src/components/game/PokerTable';
import GameLogSidebar from '@/src/components/game/GameLogSidebar';
import HandPanel from '@/src/components/game/HandPanel';
import ActionModal from '@/src/components/game/ActionModal';
import { StealCardModal, CardLossModal, ExitModal, BluffConfirmModal } from '@/src/components/game/CardSelectionModal';
import PlayerStatusBar from '@/src/components/game/PlayerStatusBar';
import { useSoundEffects } from '@/src/hooks/useSoundEffects';
import { ChevronLeft, ChevronRight, Trophy, Shield, TrendingUp } from 'lucide-react';

type AppState = 'lobby' | 'waiting' | 'playing';
type ActivityTone = 'cyan' | 'rose' | 'emerald' | 'amber' | 'fuchsia';
type ActivityCue = { id: string; title: string; message: string; tone: ActivityTone };

const EMPTY_ACTIONS: any[] = [];
const FIXED_INSURANCE_AMOUNT = 100;

interface NewPlayerRecord {
  id: string;
  game_room_id: string;
  player_name: string;
  player_index: number;
  money: number;
  cards: CardType[];
  is_active: boolean;
  insurance_amount: number;
  invested_amount: number;
  has_one_card_penalty: boolean;
}

const isMissingPlayerUserId = (error: { code?: string; message?: string } | null) =>
  error?.code === 'PGRST204' && Boolean(error.message?.includes("'user_id'") && error.message.includes("'players'"));

const insertPlayerForUser = async (player: NewPlayerRecord, userId: string) => {
  const ownedInsert = await supabase
    .from('players')
    .insert({ ...player, user_id: userId })
    .select()
    .single();

  if (!isMissingPlayerUserId(ownedInsert.error)) return ownedInsert;

  console.warn('players.user_id is not installed; using the legacy player schema. Apply the auth stats migration to enable account ownership.');
  return supabase.from('players').insert(player).select().single();
};

export default function Home() {
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [userStats, setUserStats] = useState<UserStats | null>(null);
  const [gameHistory, setGameHistory] = useState<GameHistory[]>([]);
  const [accountLoading, setAccountLoading] = useState(false);
  // ── Game State (from App.tsx) ──
  const [appState, setAppState] = useState<AppState>('lobby');
  const [currentPlayerId, setCurrentPlayerId] = useState<string>('');
  const [gameRoom, setGameRoom] = useState<GameRoom | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [currentPlayer, setCurrentPlayer] = useState<Player | null>(null);
  const [joinError, setJoinError] = useState<string>('');
  const [activeDialog, setActiveDialog] = useState<{
    type: 'lawsuit' | 'tax' | 'steal' | 'bribe' | 'invest' | 'insurance' | 'duel';
    title: string;
    message: string;
    targetPlayer?: string;
    amount?: number;
  } | null>(null);
  const [bluffResultDialog, setBluffResultDialog] = useState<{
    blufferName: string;
    callerName: string;
    wasCorrect: boolean;
    loserName: string;
    lostMoney: boolean;
    lostCard: boolean;
  } | null>(null);
  const [duelResultDialog, setDuelResultDialog] = useState<{
    winnerName: string;
    loserName: string;
    winnerCard: string;
    loserCard: string;
    winnerGained: number;
    investmentBonus: number;
    loserLostInvestment: number;
  } | null>(null);
  const [lastShownDuelStartIndex, setLastShownDuelStartIndex] = useState<number | null>(null);
  const [lastShownDuelResultCount, setLastShownDuelResultCount] = useState<number>(0);
  const [cardLossSelection, setCardLossSelection] = useState<{
    reason: string;
    callerName: string;
    targetName: string;
  } | null>(null);
  const [cardSelection, setCardSelection] = useState<{
    action: string;
    targetPlayer: string;
    amount: number;
  } | null>(null);

  // ── UI State (from GameBoard.tsx) ──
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
  const [isHandCollapsed, setIsHandCollapsed] = useState(false);
  const [handMode, setHandMode] = useState<'claim' | 'bluff'>('claim');
  const [claimCount, setClaimCount] = useState<1 | 2>(1);
  const [viewportWidth, setViewportWidth] = useState(1280);
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [activityCues, setActivityCues] = useState<ActivityCue[]>([]);
  const lastObservedActionKeyRef = useRef<string>('');
  const lastObservedActionCountRef = useRef(0);
  const hasObservedActionStreamRef = useRef(false);

  const sfx = useSoundEffects();

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setUser(data.session?.user ?? null);
      setAuthLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      setUser(session?.user ?? null);
      setAuthLoading(false);
      if (event === 'PASSWORD_RECOVERY') setIsPasswordRecovery(true);
      if (event === 'SIGNED_OUT') {
        setProfile(null);
        setUserStats(null);
        setGameHistory([]);
        setAppState('lobby');
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const loadAccountData = useCallback(async () => {
    if (!user) return;
    setAccountLoading(true);
    const [profileResult, statsResult, historyResult] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      supabase.from('user_stats').select('*').eq('user_id', user.id).maybeSingle(),
      supabase.from('game_history').select('*').eq('user_id', user.id).order('played_at', { ascending: false }).limit(20),
    ]);
    setProfile(profileResult.data ? profileResult.data as Profile : null);
    setUserStats(statsResult.data ? statsResult.data as UserStats : null);
    setGameHistory(historyResult.data ? historyResult.data as GameHistory[] : []);
    setAccountLoading(false);
  }, [user]);

  useEffect(() => {
    setProfile(null);
    setUserStats(null);
    setGameHistory([]);
    if (user) loadAccountData();
  }, [user, loadAccountData]);

  useEffect(() => {
    if (gameRoom?.status === 'finished' && user) loadAccountData();
  }, [gameRoom?.status, user, loadAccountData]);

  // ── Derived Values (from GameBoard.tsx) ──
  const showDialog = (dialog: {
    type: 'lawsuit' | 'tax' | 'steal' | 'bribe' | 'invest' | 'insurance' | 'duel';
    title: string;
    message: string;
    targetPlayer?: string;
    amount?: number;
  }) => { setActiveDialog(dialog); };

  const handleClearJoinError = () => { setJoinError(''); };

  const loadPlayers = useCallback(async (roomId?: string) => {
    const id = roomId || gameRoom?.id;
    if (!id) return;
    const { data } = await supabase
      .from('players')
      .select('*')
      .eq('game_room_id', id)
      .order('player_index', { ascending: true });
    if (data) {
      setPlayers(data);
      const current = data.find(p => p.id === currentPlayerId);
      if (current) setCurrentPlayer(current);
    }
  }, [gameRoom?.id, currentPlayerId]);

  // ── Resize listener (from GameBoard.tsx) ──
  useEffect(() => {
    setViewportWidth(window.innerWidth);
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // ── Supabase real-time subscriptions (from App.tsx) ──
  useEffect(() => {
    if (!gameRoom) return;
    const channel = supabase
      .channel(`room:${gameRoom.id}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'game_rooms',
        filter: `id=eq.${gameRoom.id}`
      }, (payload) => {
        if (payload.new) {
          setGameRoom(payload.new as GameRoom);
          if ((payload.new as GameRoom).status !== 'waiting' && appState === 'waiting') {
            setAppState('playing');
          }
        }
      })
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'players',
        filter: `game_room_id=eq.${gameRoom.id}`
      }, () => { loadPlayers(); })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [gameRoom, appState, loadPlayers]);

  // ── Fallback: fetch room data if duel_schedule is missing in playing state ──
  useEffect(() => {
    if (appState !== 'playing' || !gameRoom) return;
    if (gameRoom.current_phase?.duel_schedule) return;
    supabase.from('game_rooms').select('*').eq('id', gameRoom.id).maybeSingle().then(({ data }) => {
      if (data) setGameRoom(data);
    });
  }, [appState, gameRoom?.id, gameRoom?.current_phase?.duel_schedule]);

  // ── Duel dialog triggers (from App.tsx) ──
  useEffect(() => {
    if (!gameRoom || !currentPlayer) return;
    const phase = gameRoom.current_phase;
    const actions = phase?.actions || [];
    const lastAction = actions.length > 0 ? actions[actions.length - 1] : null;
    if (gameRoom.status === 'duel' && lastAction?.type === 'duel_start') {
      const duelPairs: string[][] = Array.isArray(lastAction.pairs)
        ? lastAction.pairs
        : Array.isArray(lastAction.pair?.[0])
          ? lastAction.pair
          : phase.duel_pairs || [];
      const pair = duelPairs.find((duelPair: string[]) => duelPair.includes(currentPlayer.id)) || [];
      const roundIndex: number = lastAction.roundIndex ?? (phase.duel_round_index ?? 0);
      if (pair.includes(currentPlayer.id) && lastShownDuelStartIndex !== roundIndex) {
        const opponent = players.find(p => p.id === (pair[0] === currentPlayer.id ? pair[1] : pair[0]));
        showDialog({
          type: 'duel', title: 'DUEL START!',
          message: `You are dueling ${opponent?.player_name || 'your opponent'}. Reveal a card.`,
        });
        setLastShownDuelStartIndex(roundIndex);
      }
    }
    if (lastAction?.type === 'duel_result' && actions.length !== lastShownDuelResultCount) {
      setDuelResultDialog({
        winnerName: lastAction.winnerName, loserName: lastAction.loserName,
        winnerCard: lastAction.winnerCard, loserCard: lastAction.loserCard,
        winnerGained: typeof lastAction.winnerGained === 'number' ? lastAction.winnerGained : (lastAction.winnerId ? 100 : 0),
        investmentBonus: lastAction.investmentBonus ?? 0,
        loserLostInvestment: lastAction.loserLostInvestment ?? 0,
      });
      setLastShownDuelResultCount(actions.length);
    }
  }, [gameRoom, gameRoom?.current_phase?.actions, gameRoom?.status, currentPlayer, currentPlayer?.id, players, lastShownDuelStartIndex, lastShownDuelResultCount]);

  // ── Rehydrate currentPlayer (from App.tsx) ──
  useEffect(() => {
    if (!currentPlayer && currentPlayerId && players.length) {
      const me = players.find(p => p.id === currentPlayerId);
      if (me) setCurrentPlayer(me);
    }
  }, [players, currentPlayerId, currentPlayer]);

  // ── Game actions ──
  const handleCreateGame = async (playerName: string) => {
    if (!user) return;
    const roomCode = generateRoomCode();
    const tempPlayerId = crypto.randomUUID();
    const { data: room, error: roomError } = await supabase
      .from('game_rooms').insert({ code: roomCode, host_id: tempPlayerId, status: 'waiting', current_phase: {}, pot: 0 })
      .select().single();
    if (roomError || !room) { console.error('Error creating room:', roomError); return; }
    const { data: player, error: playerError } = await insertPlayerForUser({
      id: tempPlayerId, game_room_id: room.id, player_name: playerName, player_index: 0,
      money: 200, cards: [], is_active: true, insurance_amount: 0, invested_amount: 0, has_one_card_penalty: false
    }, user.id);
    if (playerError || !player) { console.error('Error creating player:', playerError); return; }
    setCurrentPlayerId(tempPlayerId);
    setGameRoom(room);
    setPlayers([player]);
    setCurrentPlayer(player);
    setAppState('waiting');
  };

  const handleJoinGame = async (playerName: string, roomCode: string) => {
    if (!user) return;
    const trimmedName = playerName.trim();
    const trimmedCode = roomCode.trim().toUpperCase();
    if (!trimmedName || !trimmedCode) { setJoinError('Please enter both name and room code'); return; }
    setJoinError('');
    try {
      const { data: room, error: roomError } = await supabase
        .from('game_rooms').select('*').eq('code', trimmedCode).single();
      if (roomError || !room) { setJoinError('Room not found! Check the room code.'); return; }
      const { data: existingPlayers, error: playersError } = await supabase
        .from('players').select('*').eq('game_room_id', room.id).order('player_index', { ascending: true });
      if (playersError) { setJoinError('Failed to load room data. Please try again.'); return; }
      const supportsAccountOwnership = (existingPlayers || []).some((player) => Object.prototype.hasOwnProperty.call(player, 'user_id'));
      const existingPlayer = (existingPlayers || []).find((player) => player.user_id === user.id)
        || (!supportsAccountOwnership
          ? (existingPlayers || []).find((player) => player.player_name.toLowerCase() === trimmedName.toLowerCase())
          : undefined);
      if (existingPlayer) {
        await supabase.from('players').update({ is_active: true }).eq('id', existingPlayer.id);
        setGameRoom(room);
        setCurrentPlayerId(existingPlayer.id);
        const { data: playersData } = await supabase
          .from('players').select('*').eq('game_room_id', room.id).order('player_index', { ascending: true });
        if (playersData) { setPlayers(playersData); setCurrentPlayer(existingPlayer); }
        setAppState(room.status === 'waiting' ? 'waiting' : 'playing');
        return;
      }
      if (room.status !== 'waiting') {
        setJoinError('Game has already started. You can only rejoin if you were previously in this room.');
        return;
      }
      if (existingPlayers && existingPlayers.length >= 6) { setJoinError('Room is full! Maximum 6 players allowed.'); return; }
      const nameIsTaken = (existingPlayers || []).some((player) => player.player_name.toLowerCase() === trimmedName.toLowerCase());
      if (nameIsTaken) { setJoinError('That table name is already in use in this room.'); return; }
      const newPlayerId = crypto.randomUUID();
      const playerIndex = existingPlayers ? existingPlayers.length : 0;
      const { data: player, error: playerError } = await insertPlayerForUser({
        id: newPlayerId, game_room_id: room.id, player_name: trimmedName, player_index: playerIndex,
        money: 200, cards: [], is_active: true, insurance_amount: 0, invested_amount: 0, has_one_card_penalty: false
      }, user.id);
      if (playerError || !player) { setJoinError('Failed to join game. Please try again.'); return; }
      setCurrentPlayerId(newPlayerId);
      setGameRoom(room);
      setPlayers([...(existingPlayers || []), player]);
      setCurrentPlayer(player);
      setAppState('waiting');
      await loadPlayers(room.id);
    } catch (error) {
      console.error('Unexpected error joining game:', error);
      setJoinError('An unexpected error occurred. Please try again.');
    }
  };

  const handleStartGame = async () => {
    if (!gameRoom || players.length < 2) return;
    const hands = dealCards(players.length);
    const duelSchedule = generateDuelSchedule(players.map((player) => player.id));
    const playableOpeningPairs = filterPlayableDuelPairs(
      duelSchedule[0] || [],
      players.filter((player) => player.is_active).map((player) => player.id)
    );
    for (let i = 0; i < players.length; i++) {
      await supabase.from('players').update({ cards: hands[i] }).eq('id', players[i].id);
    }
    const newPhase = {
      round: 1, phase: 'transaction', currentPlayerIndex: 0,
      duel_schedule: duelSchedule, duel_round_index: 0,
      duel_pairs: playableOpeningPairs, pairs_resolved: [], actions: []
    };
    await supabase.from('game_rooms').update({
      status: 'transaction_1', current_phase: newPhase
    }).eq('id', gameRoom.id);
    setGameRoom({ ...gameRoom, status: 'transaction_1' as any, current_phase: newPhase as any });
    setAppState('playing');
  };

  const persistCardsAndActiveState = async (player: Player, cards: CardType[]) => {
    const isStillActive = cards.length > 0;
    await supabase.from('players').update({ cards, is_active: isStillActive }).eq('id', player.id);
    return { ...player, cards, is_active: isStillActive };
  };

  const applyBluffPenalty = async (player: Player, multiplier: number = 1) => {
    const penaltyAmount = 100 * multiplier;
    if (canAffordFromTotal(player, penaltyAmount, { allowInsured: true })) {
      const penaltyState = payBank(player, penaltyAmount, { allowInsured: true });
      await supabase.from('players').update({
        money: penaltyState.money, insurance_amount: penaltyState.insurance_amount,
        invested_amount: penaltyState.invested_amount
      }).eq('id', player.id);
      return { player: { ...player, ...penaltyState }, lostMoney: true, lostCard: false, lostCardType: null as CardType | null, eliminated: false, penaltyAmount };
    }
    let cards = [...(player.cards || [])];
    let removedCards: CardType[] = [];
    for (let i = 0; i < multiplier; i++) {
      if (cards.length === 0) break;
      const result = removeOneCardForPenalty(cards);
      cards = result.cards;
      if (result.removedCard) removedCards.push(result.removedCard);
    }
    const updatedPlayer = await persistCardsAndActiveState(player, cards);
    return { player: updatedPlayer, lostMoney: false, lostCard: true, lostCardType: removedCards[0] || null, eliminated: updatedPlayer.cards.length === 0, penaltyAmount };
  };

  const replaceRevealedClaimedCard = async (player: Player, claimedCard: CardType, claimCount = 1) => {
    const availableCopies = countMatchingCards(player.cards || [], claimedCard);
    const cardsToReplace = Math.min(Math.max(claimCount, 1), availableCopies);
    if (cardsToReplace === 0) return { player, replacementCards: [] as CardType[] };
    const replacementCards = generateFreshCards(cardsToReplace);
    const nextCards = replaceClaimedCardsInHand(player.cards || [], claimedCard, replacementCards);
    const updatedPlayer = await persistCardsAndActiveState(player, nextCards);
    return { player: updatedPlayer, replacementCards };
  };

  const handleGameAction = async (action: any) => {
    if (!gameRoom || !currentPlayer) return;

    const getAvailableMoney = (player: Player) => getUninsuredMoney(player);

    const persistFinancialState = async (playerId: string, financialState: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>) => {
      await supabase.from('players').update({
        money: financialState.money,
        insurance_amount: financialState.insurance_amount,
        invested_amount: financialState.invested_amount
      }).eq('id', playerId);
    };

    const getPlayablePairsForRound = (schedule: string[][][], roundIndex: number, roster: Player[]) =>
      filterPlayableDuelPairs(schedule[roundIndex] || [], roster.filter((player) => player.is_active).map((player) => player.id));

    const finalizeGameRoom = async (phase: any, actionsForFinish: any[]) => {
      const { data: latestRoomPlayers } = await supabase
        .from('players').select('*').eq('game_room_id', gameRoom.id);
      const rankedPlayers = [...((latestRoomPlayers as Player[] | null) || players)].sort(
        (a, b) => (b.money ?? 0) - (a.money ?? 0) || (a.player_index ?? 0) - (b.player_index ?? 0)
      );
      const finalWinner = rankedPlayers[0] || null;
      const hasGameFinishedAction = actionsForFinish.some((entry: any) => entry.type === 'game_finished');
      const finalActions = hasGameFinishedAction ? actionsForFinish : [...actionsForFinish, {
        type: 'game_finished', winnerId: finalWinner?.id ?? null, winnerName: finalWinner?.player_name ?? 'No Winner', winnerMoney: finalWinner?.money ?? 0
      }];
      await supabase.from('game_rooms').update({
        status: 'finished',
        current_phase: { ...phase, winner: finalWinner?.id ?? null, actions: finalActions }
      }).eq('id', gameRoom.id);
    };

    const advanceAfterDuelRound = async (phase: any, actionsAfterRound: any[], completedRoundIndex: number) => {
      const schedule: string[][][] = phase.duel_schedule || [];
      const nextRoundIndex = completedRoundIndex + 1;
      if (nextRoundIndex >= schedule.length) { await finalizeGameRoom(phase, actionsAfterRound); return; }
      const { data: latestPlayersForRound } = await supabase
        .from('players').select('*').eq('game_room_id', gameRoom.id).order('player_index', { ascending: true });
      const latestRoster = (latestPlayersForRound as Player[] | null) || players;
      const nextPairs = getPlayablePairsForRound(schedule, nextRoundIndex, latestRoster);
      await supabase.from('game_rooms').update({
        status: 'transaction_1',
        current_phase: {
          round: nextRoundIndex + 1, phase: 'transaction', currentPlayerIndex: 0,
          duel_schedule: schedule, duel_round_index: nextRoundIndex,
          duel_pairs: nextPairs, pairs_resolved: phase.pairs_resolved || [], actions: actionsAfterRound
        }
      }).eq('id', gameRoom.id);
    };

    const { data: freshRoom, error: freshRoomError } = await supabase
      .from('game_rooms').select('id, status, current_phase').eq('id', gameRoom.id).maybeSingle();
    if (freshRoomError || !freshRoom) {
      console.warn('Skipping action because the room could not be refreshed:', freshRoomError);
      return;
    }
    const freshStatus = freshRoom?.status || gameRoom.status;
    const freshPhase = freshRoom?.current_phase || gameRoom.current_phase || {};
    const existingActions = freshPhase.actions || [];
    let newActions = [...existingActions];
    let modifiedPhaseForUpdate: any = null;
    let shouldPersistActionLog = true;
    let duelPhaseWasPersisted = false;

    const getRelevantTaxAction = (actions: any[], taxerId?: string) =>
      [...actions].reverse().find((entry: any) =>
        entry.type === 'tax' && (!taxerId || entry.playerId === taxerId)
      );

    const isTaxClaimCancelled = (actions: any[], taxAction: any) => {
      if (!taxAction) return false;
      const taxIdx = actions.indexOf(taxAction);
      const afterTax = taxIdx === -1 ? actions : actions.slice(taxIdx + 1);
      return afterTax.some((entry: any) =>
        entry.type === 'call_bluff' &&
        entry.context === 'tax' &&
        (entry.taxerId ?? entry.targetPlayerId) === taxAction.playerId &&
        entry.wasCorrect === true &&
        entry.taxCancelled === true
      );
    };

    const getLatestTaxAction = async (taxerId?: string) => {
      const { data: latestRoomForTax } = await supabase
        .from('game_rooms')
        .select('current_phase')
        .eq('id', gameRoom.id)
        .maybeSingle();
      const latestActions = latestRoomForTax?.current_phase?.actions || existingActions;
      const latestTax = getRelevantTaxAction(latestActions, taxerId);
      return { latestActions, latestTax };
    };

    const getLatestFinancialState = async (
      playerId: string,
      fallback?: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>
    ): Promise<Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'> | null> => {
      const { data } = await supabase
        .from('players')
        .select('money, insurance_amount, invested_amount')
        .eq('id', playerId)
        .maybeSingle();
      return (data as Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'> | null) || fallback || null;
    };

    const getTaxResponsePlayerId = (entry: any, taxerId: string) => {
      if ((entry.type === 'pay_tax' || entry.type === 'block_tax') && (entry.taxerId ?? taxerId) === taxerId) return entry.playerId;
      if (entry.type === 'call_bluff' && entry.context === 'tax' && (entry.taxerId ?? entry.targetPlayerId) === taxerId) return entry.playerId;
      return null;
    };

    const getTaxResolutionStatus = (actions: any[], taxIdx: number) => {
      const taxAction = actions[taxIdx];
      const afterTax = taxIdx === -1 ? [] : actions.slice(taxIdx + 1);
      if (!taxAction || taxAction.type !== 'tax') {
        return { resolved: false, cancelled: false, afterTax, taxedPlayers: [] as string[], unresolvedBlocks: [] as any[] };
      }

      const taxerId = taxAction.playerId;
      const taxCancelled = isTaxClaimCancelled(actions, taxAction);
      const taxedPlayers = Object.entries(taxAction.charges || {})
        .filter(([, amount]) => (amount as number) > 0)
        .map(([playerId]) => playerId);
      const respondedPlayers = new Set(
        afterTax
          .map((entry: any) => getTaxResponsePlayerId(entry, taxerId))
          .filter((playerId: string | null): playerId is string => Boolean(playerId))
      );
      const pendingTaxBlocks = afterTax.filter((entry: any) =>
        entry.type === 'block_tax' && (entry.taxerId ?? taxerId) === taxerId
      );
      const allBlocksIgnored = afterTax.some((entry: any) => entry.type === 'ignore_blocks' && (entry.taxerId ?? taxerId) === taxerId);
      const unresolvedBlocks = pendingTaxBlocks.filter((block: any) =>
        !allBlocksIgnored &&
        !afterTax.some((response: any) =>
          ((response.type === 'call_bluff' && response.context === 'block_tax') ||
            (response.type === 'ignore_block' && response.context === 'block_tax')) &&
          response.targetPlayerId === block.playerId &&
          (response.taxerId ?? taxerId) === taxerId
        )
      );

      return {
        resolved: taxCancelled || (unresolvedBlocks.length === 0 && taxedPlayers.every((playerId) => respondedPlayers.has(playerId))),
        cancelled: taxCancelled,
        afterTax,
        taxedPlayers,
        unresolvedBlocks
      };
    };

    const hasPlayerRespondedToTax = (actions: any[], taxAction: any, playerId: string) => {
      const taxIdx = actions.indexOf(taxAction);
      if (taxIdx === -1) return false;
      const taxerId = taxAction.playerId;
      return actions.slice(taxIdx + 1).some((entry: any) => getTaxResponsePlayerId(entry, taxerId) === playerId);
    };

    const getResolvedTaxCollectionAmount = (taxAction: any, afterTax: any[]) => {
      const taxerId = taxAction.playerId;
      const taxedPlayers = Object.entries(taxAction.charges || {})
        .filter(([, amount]) => (amount as number) > 0)
        .map(([playerId]) => playerId);

      return taxedPlayers.reduce((total, playerId) => {
        const directPayment = afterTax.find((entry: any) =>
          entry.type === 'pay_tax' &&
          entry.playerId === playerId &&
          (entry.taxerId ?? taxerId) === taxerId
        );
        if (directPayment) return total + Math.max(Number(directPayment.amount) || 0, 0);

        const taxBluffCall = afterTax.find((entry: any) =>
          entry.type === 'call_bluff' &&
          entry.context === 'tax' &&
          entry.playerId === playerId &&
          (entry.taxerId ?? entry.targetPlayerId) === taxerId
        );
        if (taxBluffCall) {
          return taxBluffCall.wasCorrect === false
            ? total + Math.max(Number(taxBluffCall.taxPaidAmount ?? taxBluffCall.amount) || 0, 0)
            : total;
        }

        const block = afterTax.find((entry: any) =>
          entry.type === 'block_tax' &&
          entry.playerId === playerId &&
          (entry.taxerId ?? taxerId) === taxerId
        );
        if (!block) return total;

        const paidWhileBlocking = Math.max(Number(block.amountPaid) || 0, 0);
        const blockResolution = afterTax.find((entry: any) =>
          entry.type === 'call_bluff' &&
          entry.context === 'block_tax' &&
          entry.targetPlayerId === playerId &&
          (entry.taxerId ?? taxerId) === taxerId
        );
        const reappliedBlockedTax = blockResolution?.wasCorrect === true
          ? Math.max(Number(blockResolution.taxPaidAmount ?? blockResolution.reappliedTaxAmount) || 0, 0)
          : 0;
        return total + paidWhileBlocking + reappliedBlockedTax;
      }, 0);
    };

    const settleResolvedTaxCollection = async (currentTurnPlayerId: string, actions: any[]) => {
      const taxIdx = [...actions].reduceRight((pos: number, entry: any, idx: number) =>
        pos !== -1 ? pos : (entry.type === 'tax' && entry.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (taxIdx === -1) return actions;

      const taxAction = actions[taxIdx];
      const status = getTaxResolutionStatus(actions, taxIdx);
      if (!status.resolved) return actions;

      const alreadySettled = status.afterTax.some((entry: any) =>
        entry.type === 'tax_collected' &&
        entry.taxerId === taxAction.playerId &&
        (entry.taxActionIndex === taxIdx || (entry.taxActionTs && taxAction.ts && entry.taxActionTs === taxAction.ts))
      );
      if (alreadySettled) return actions;

      const collectedAmount = status.cancelled ? 0 : getResolvedTaxCollectionAmount(taxAction, status.afterTax);
      if (collectedAmount > 0) {
        const fallbackTaxer = players.find((player) => player.id === taxAction.playerId);
        const latestTaxer = await getLatestFinancialState(taxAction.playerId, fallbackTaxer);
        if (latestTaxer) {
          const taxerFinancialState = receiveFromBank(latestTaxer, collectedAmount);
          await persistFinancialState(taxAction.playerId, taxerFinancialState);
        }
      }

      return [...actions, {
        type: 'tax_collected',
        taxerId: taxAction.playerId,
        amount: collectedAmount,
        taxActionIndex: taxIdx,
        taxActionTs: taxAction.ts ?? null
      }];
    };

    const getComparableActionKey = (entry: any) => [
      entry.type,
      entry.playerId ?? '',
      entry.targetPlayerId ?? entry.targetId ?? '',
      Array.isArray(entry.targetIds) ? entry.targetIds.join(',') : '',
      entry.context ?? '',
      entry.taxerId ?? '',
      entry.claimedCard ?? '',
      entry.claimCount ?? '',
      entry.ts ?? ''
    ].join('|');

    const getActionMergeKey = (entry: any) => {
      const roundIndex = entry.roundIndex ?? entry.round_index ?? freshPhase?.duel_round_index ?? '';
      if (entry.type === 'duel_card') return ['duel_card', roundIndex, entry.playerId ?? ''].join('|');
      if (entry.type === 'duel_result') return ['duel_result', roundIndex, getPairKey(entry.pair || [])].join('|');
      if (entry.type === 'duel_start') return ['duel_start', roundIndex].join('|');
      return getComparableActionKey(entry);
    };

    const mergeActionLists = (baseActions: any[], appendedActions: any[]) => {
      const seenActionKeys = new Set(baseActions.map((entry: any) => getActionMergeKey(entry)));
      const mergedActions = [...baseActions];
      appendedActions.forEach((entry: any) => {
        const actionKey = getActionMergeKey(entry);
        if (seenActionKeys.has(actionKey)) return;
        seenActionKeys.add(actionKey);
        mergedActions.push(entry);
      });
      return mergedActions;
    };

    const rebaseActionsOnLatestPhase = async () => {
      const appendedActions = newActions.slice(existingActions.length);
      if (appendedActions.length === 0) return true;

      const { data: latestRoomForActions } = await supabase
        .from('game_rooms')
        .select('status, current_phase')
        .eq('id', gameRoom.id)
        .maybeSingle();
      const latestStatus = latestRoomForActions?.status || freshStatus;
      const latestPhase = latestRoomForActions?.current_phase || freshPhase;
      const latestActions = latestPhase?.actions || [];

      if (latestStatus !== freshStatus || (latestPhase?.currentPlayerIndex ?? 0) !== (freshPhase?.currentPlayerIndex ?? 0)) {
        return false;
      }
      const existingActionKeys = new Set(existingActions.map((entry: any) => getActionMergeKey(entry)));
      const latestHasActionsOutsideSnapshot = latestActions.some((entry: any) => !existingActionKeys.has(getActionMergeKey(entry)));
      if (latestActions.length <= existingActions.length && !latestHasActionsOutsideSnapshot) return true;

      newActions = mergeActionLists(latestActions, appendedActions);
      modifiedPhaseForUpdate = { ...latestPhase, actions: newActions };
      return true;
    };

    const getLatestPhaseActions = async () => {
      const { data: latestRoomForBluff } = await supabase
        .from('game_rooms')
        .select('current_phase')
        .eq('id', gameRoom.id)
        .maybeSingle();
      return latestRoomForBluff?.current_phase?.actions || existingActions;
    };

    const getBluffClaimIndex = (actions: any[], bluffAction: any) => {
      const context = bluffAction.context;
      return [...actions].reduceRight((pos: number, entry: any, idx: number) => {
        if (pos !== -1) return pos;
        if (context === 'tax') {
          const taxerId = bluffAction.taxerId ?? bluffAction.targetPlayerId;
          return entry.type === 'tax' && entry.playerId === taxerId ? idx : -1;
        }
        if (context === 'block_tax') {
          const taxerId = bluffAction.taxerId;
          return entry.type === 'block_tax' && entry.playerId === bluffAction.targetPlayerId && (!taxerId || (entry.taxerId ?? taxerId) === taxerId) ? idx : -1;
        }
        if (context === 'block_steal') {
          return entry.type === 'block_steal' && entry.playerId === bluffAction.targetPlayerId ? idx : -1;
        }
        return entry.type === context && entry.playerId === bluffAction.targetPlayerId ? idx : -1;
      }, -1);
    };

    const getBluffClaimKey = (actions: any[], bluffAction: any) => {
      const claimIndex = getBluffClaimIndex(actions, bluffAction);
      const claimAction = claimIndex !== -1 ? actions[claimIndex] : null;
      return [
        freshStatus,
        freshPhase?.round ?? '',
        freshPhase?.duel_round_index ?? '',
        freshPhase?.currentPlayerIndex ?? '',
        bluffAction.context ?? '',
        bluffAction.targetPlayerId ?? '',
        bluffAction.taxerId ?? '',
        bluffAction.claimedCard ?? '',
        claimIndex,
        claimAction?.ts ?? ''
      ].join('|');
    };

    const hasCountedBluffCall = (actions: any[], bluffAction: any) => {
      const claimKey = getBluffClaimKey(actions, bluffAction);
      return actions.some((entry: any) =>
        entry.type === 'call_bluff' &&
        typeof entry.wasCorrect !== 'undefined' &&
        getBluffClaimKey(actions, entry) === claimKey
      );
    };

    const claimFirstBluffCall = async (bluffAction: any, actions: any[]) => {
      const claimKey = getBluffClaimKey(actions, bluffAction);
      const lockNonce = crypto.randomUUID();
      const { error: lockInsertError } = await supabase.from('game_actions').insert({
        game_room_id: freshRoom.id,
        player_id: bluffAction.playerId,
        action_type: 'call_bluff_lock',
        action_data: {
          type: 'call_bluff_lock',
          lockNonce,
          claimKey,
          callerId: bluffAction.playerId,
          targetPlayerId: bluffAction.targetPlayerId,
          context: bluffAction.context,
          taxerId: bluffAction.taxerId ?? null
        }
      });
      if (lockInsertError) {
        console.warn('Could not reserve bluff call:', lockInsertError);
        return false;
      }

      const { data: locks, error: lockReadError } = await supabase
        .from('game_actions')
        .select('created_at, action_data')
        .eq('game_room_id', freshRoom.id)
        .eq('action_type', 'call_bluff_lock')
        .filter('action_data->>claimKey', 'eq', claimKey)
        .order('created_at', { ascending: true })
        .limit(1);
      if (lockReadError) {
        console.warn('Could not verify first bluff call:', lockReadError);
        return false;
      }

      return locks?.[0]?.action_data?.lockNonce === lockNonce;
    };

    switch (action.type) {
      case 'tax': {
        const taxPerPlayer = action.claimCount === 2 ? 50 : 25;
        const { data: latestPlayersForTax } = await supabase
          .from('players')
          .select('*')
          .eq('game_room_id', gameRoom.id)
          .order('player_index', { ascending: true });
        const fetchedTaxRoster = (latestPlayersForTax as Player[] | null) || [];
        const taxRoster = fetchedTaxRoster.length > 0 ? fetchedTaxRoster : players;
        const otherActivePlayers = taxRoster.filter(p => p.id !== action.playerId && p.is_active);
        const charges: Record<string, number> = {};
        for (const player of otherActivePlayers) {
          const available = getAvailableMoney(player);
          charges[player.id] = Math.min(taxPerPlayer, available);
        }
        for (const playerId in charges) {
          const chargedPlayer = taxRoster.find(p => p.id === playerId);
          const chargeAmount = charges[playerId];
          if (chargedPlayer && chargeAmount > 0 && chargedPlayer.id === currentPlayerId) {
            showDialog({
              type: 'tax', title: 'TAXED BY COUNT TAXULA!',
              message: `${taxRoster.find(p => p.id === action.playerId)?.player_name || 'A player'} (${CARD_RULES.K.name}) is taxing you $${chargeAmount}! Choose your response.`,
              targetPlayer: chargedPlayer.player_name, amount: chargeAmount
            });
          }
        }
        const taxTotal = Object.values(charges).reduce((sum: number, val) => sum + val, 0);
        newActions = [...existingActions, { ...action, amount: taxTotal, taxPerPlayer, charges, ts: action.ts ?? Date.now() }];
        break;
      }
      case 'insurance': {
        const insuranceAmount = action.claimCount === 2 ? 200 : 100;
        const insurer = players.find((player) => player.id === action.playerId) || currentPlayer;
        const latestInsurerState = await getLatestFinancialState(action.playerId, insurer);
        if (latestInsurerState && getAvailableMoney(latestInsurerState as Player) >= insuranceAmount) {
          const nextFinancialState = moveMoneyToInsurance(latestInsurerState, insuranceAmount);
          await persistFinancialState(action.playerId, nextFinancialState);
          newActions = [...existingActions, { ...action, claimedCard: action.claimedCard || '4', amount: nextFinancialState.amount, ts: Date.now() }];
        }
        break;
      }
      case 'bribe': {
        const bribeTargetIds: string[] = Array.isArray(action.targetIds) && action.targetIds.length > 0 ? action.targetIds : action.targetId ? [action.targetId] : [];
        const uniqueBribeTargetIds = [...new Set(bribeTargetIds)];
        const bribeTargets = uniqueBribeTargetIds.map((playerId: string) => players.find((player) => player.id === playerId)).filter(Boolean) as Player[];
        const attacker = players.find(p => p.id === action.playerId);
        const bribeCost = action.claimCount === 2 ? 50 : 25;
        const isValidBribeSelection = action.claimCount === 2
          ? ((uniqueBribeTargetIds.length === 1 && bribeTargets.length === 1 && bribeTargets[0].id !== attacker?.id && (bribeTargets[0].insurance_amount || 0) >= 200) ||
              (uniqueBribeTargetIds.length === 2 && bribeTargets.length === 2 && bribeTargets.every((target) => target.id !== attacker?.id && (target.insurance_amount || 0) >= 100)))
          : (uniqueBribeTargetIds.length === 1 && bribeTargets.length === 1 && bribeTargets[0].id !== attacker?.id && (bribeTargets[0].insurance_amount || 0) >= 100);
        if (isValidBribeSelection && attacker && canAffordFromTotal(attacker, bribeCost, { allowInsured: false })) {
          const bribeBreakdown: Record<string, number> = {};
          if (action.claimCount === 2) {
            if (uniqueBribeTargetIds.length === 1) { bribeBreakdown[bribeTargets[0].id] = Math.min(bribeTargets[0].insurance_amount || 0, 200); }
            else { for (const target of bribeTargets.slice(0, 2)) bribeBreakdown[target.id] = Math.min(target.insurance_amount || 0, 100); }
          } else { bribeBreakdown[bribeTargets[0].id] = Math.min(bribeTargets[0].insurance_amount || 0, 100); }
          for (const target of bribeTargets) {
            const removedInsurance = bribeBreakdown[target.id] || 0;
            if (removedInsurance > 0) { const targetFinancialState = removeInsurance(target, removedInsurance); await persistFinancialState(target.id, targetFinancialState); }
          }
          const attackerFinancialState = payBank(attacker, bribeCost, { allowInsured: false });
          await persistFinancialState(attacker.id, attackerFinancialState);
          newActions = [...existingActions, { ...action, fee: bribeCost, bribeBreakdown, targetIds: uniqueBribeTargetIds, targetId: uniqueBribeTargetIds[0], targetPlayerName: bribeTargets.map((target) => target.player_name).join(', ') }];
        } else { newActions = [...existingActions, action]; }
        break;
      }
      case 'lawsuit': {
        const lawsuitTargetIds: string[] = Array.isArray(action.targetIds) && action.targetIds.length > 0 ? action.targetIds : action.targetId ? [action.targetId] : [];
        const uniqueLawsuitTargetIds = [...new Set(lawsuitTargetIds)];
        const lawsuitTargets = uniqueLawsuitTargetIds.map((playerId: string) => players.find((player) => player.id === playerId)).filter(Boolean) as Player[];
        const lawyer = players.find(p => p.id === action.playerId);
        const filingFee = action.claimCount === 2 ? 50 : 25;
        const isValidLawsuitSelection = action.claimCount === 2
          ? ((uniqueLawsuitTargetIds.length === 1 && lawsuitTargets.length === 1) || (uniqueLawsuitTargetIds.length === 2 && lawsuitTargets.length === 2))
          : (uniqueLawsuitTargetIds.length === 1 && lawsuitTargets.length === 1);
        if (isValidLawsuitSelection && lawyer && lawsuitTargets.every((target) => target.id !== lawyer.id) && canAffordFromTotal(lawyer, filingFee, { allowInsured: false })) {
          const targetsAvailable = lawsuitTargets.map((target) => Math.max(getAvailableMoney(target), 0));
          if (targetsAvailable.some((amount) => amount <= 0)) {
            if (lawyer.id === currentPlayerId) showDialog({ type: 'lawsuit', title: 'LAWSUIT UNAVAILABLE', message: "No available balance can't file lawsuit", targetPlayer: lawsuitTargets.map((target) => target.player_name).join(', ') });
            newActions = [...existingActions]; break;
          }
          const lawyerFinancialState = payBank(lawyer, filingFee, { allowInsured: false });
          await persistFinancialState(lawyer.id, lawyerFinancialState);
          newActions = [...existingActions, { ...action, claimedCard: action.claimedCard || 'A', filingFee, targetIds: uniqueLawsuitTargetIds, targetId: uniqueLawsuitTargetIds[0], targetPlayerName: lawsuitTargets.map((target) => target.player_name).join(', '), lawyerPlayerName: lawyer.player_name, lawsuitPercent: action.claimCount === 2 ? (uniqueLawsuitTargetIds.length === 1 ? 75 : 50) : 50 }];
        } else { newActions = [...existingActions, action]; }
        break;
      }
      case 'steal': {
        const stealTargetIds: string[] = Array.isArray(action.targetIds) && action.targetIds.length > 0 ? action.targetIds : action.targetId ? [action.targetId] : [];
        const uniqueStealTargetIds = [...new Set(stealTargetIds)];
        const stealTargets = uniqueStealTargetIds.map((playerId: string) => players.find((player) => player.id === playerId)).filter(Boolean) as Player[];
        const isValidStealSelection = action.claimCount === 2 ? uniqueStealTargetIds.length === 2 && stealTargets.length === 2 : uniqueStealTargetIds.length === 1 && stealTargets.length === 1;
        if (isValidStealSelection && stealTargets.every((target) => target.id !== action.playerId)) {
          newActions = [...existingActions, { ...action, targetIds: uniqueStealTargetIds, targetId: uniqueStealTargetIds[0] }];
        } else { newActions = [...existingActions, action]; }
        break;
      }
      case 'steal_confirm': {
        const stealTargetIds: string[] = Array.isArray(action.targetIds) && action.targetIds.length > 0 ? action.targetIds : action.targetId ? [action.targetId] : [];
        const stealTargets = players.filter((player) => stealTargetIds.includes(player.id));
        const thief = players.find(p => p.id === action.playerId);
        if (stealTargets.length > 0 && thief && action.selectedCards && action.selectedCards.length === 2) {
          await supabase.from('players').update({ cards: action.selectedCards }).eq('id', thief.id);
          for (const stealTarget of stealTargets) {
            const replacementsCount = Math.min(2, (stealTarget.cards?.length || 0));
            const freshCards = generateFreshCards(replacementsCount);
            await supabase.from('players').update({ cards: freshCards, is_active: freshCards.length > 0 }).eq('id', stealTarget.id);
          }
          if (stealTargetIds.includes(currentPlayerId)) showDialog({ type: 'steal', title: 'THEFT RESOLVED', message: `${thief.player_name} (${CARD_RULES['7'].name}) chose 2 cards to keep.`, targetPlayer: stealTargets.map((target) => target.player_name).join(', '), amount: action.selectedCards.length });
          newActions = [...existingActions, { ...action, targetIds: stealTargetIds, targetId: stealTargetIds[0], targetPlayerName: stealTargets.map((target) => target.player_name).join(', '), thiefPlayerName: thief.player_name }];
        }
        break;
      }
      case 'invest': {
        const investor = players.find(p => p.id === action.playerId);
        const upcomingPairs = getUpcomingDuelPairs(gameRoom);
        const validBetTargets = new Set(upcomingPairs.flat());
        const investments = Array.isArray(action.investments) && action.investments.length > 0
          ? action.investments
          : action.targetId ? [{ targetId: action.targetId, amount: Math.max(Math.floor(Number(action.amount) || 0), 0) }] : [];
        const normalizedInvestments = investments.map((investment: any) => ({ targetId: investment.targetId, amount: Math.max(Math.floor(Number(investment.amount) || 0), 0) }));
        const uniqueInvestmentTargetIds = [...new Set(normalizedInvestments.map((investment: any) => investment.targetId))];
        const requestedBet = investments.reduce((sum: number, investment: any) => sum + Math.max(Math.floor(Number(investment.amount) || 0), 0), 0);
        const validInvestCount = action.claimCount === 2 ? (normalizedInvestments.length >= 1 && normalizedInvestments.length <= 2) : normalizedInvestments.length === 1;
        const validUniqueTargets = action.claimCount === 2 ? (uniqueInvestmentTargetIds.length >= 1 && uniqueInvestmentTargetIds.length <= normalizedInvestments.length) : uniqueInvestmentTargetIds.length === normalizedInvestments.length;
        if (investor && requestedBet > 0 && validInvestCount && validUniqueTargets && normalizedInvestments.every((investment: any) => validBetTargets.has(investment.targetId) && investment.amount > 0) && canAffordFromTotal(investor, requestedBet, { allowInsured: true })) {
          const investorFinancialState = reserveInvestment(investor, requestedBet, { allowInsured: true });
          await persistFinancialState(investor.id, investorFinancialState);
          newActions = [...existingActions, { type: 'invest', playerId: action.playerId, targetId: normalizedInvestments[0]?.targetId, targetIds: normalizedInvestments.map((investment: any) => investment.targetId), investments: normalizedInvestments, amount: investorFinancialState.amount, claimedCard: action.claimedCard || 'J', claimCount: action.claimCount || 1, roundIndex: gameRoom.current_phase?.duel_round_index ?? 0 }];
          const targetPlayerName = investments.map((investment: any) => `${players.find((player) => player.id === investment.targetId)?.player_name || 'Unknown'} ($${investment.amount})`).join(', ');
          showDialog({ type: 'invest', title: 'PARLAY DUPONT BET', message: `You placed $${investorFinancialState.amount} in bets on ${targetPlayerName}.`, targetPlayer: targetPlayerName, amount: investorFinancialState.amount });
        } else { newActions = [...existingActions, action]; }
        break;
      }
      case 'block_tax': {
        const { latestActions, latestTax } = await getLatestTaxAction(action.taxerId);
        if (latestTax && latestActions.length > existingActions.length) newActions = [...latestActions];
        const lastTax = latestTax || getRelevantTaxAction(existingActions, action.taxerId);
        if (lastTax) action.taxerId = lastTax.playerId;
        if (lastTax && (isTaxClaimCancelled(latestActions, lastTax) || hasPlayerRespondedToTax(latestActions, lastTax, action.playerId))) {
          shouldPersistActionLog = false;
          newActions = existingActions;
          break;
        }
        if (action.amountPaid > 0) {
          const blocker = players.find((player) => player.id === action.playerId);
          if (blocker) {
            const latestBlocker = await getLatestFinancialState(blocker.id, blocker);
            const blockerPaymentState = payBank(latestBlocker || blocker, action.amountPaid, { allowInsured: false });
            await persistFinancialState(blocker.id, blockerPaymentState);
            action.amountPaid = blockerPaymentState.amount;
            action.amount = blockerPaymentState.amount;
          }
        }
        newActions = [...newActions, action]; break;
      }
      case 'pay_tax': {
        const { latestActions, latestTax } = await getLatestTaxAction(action.taxerId);
        if (latestTax && latestActions.length > existingActions.length) newActions = [...latestActions];
        const lastTax = latestTax || getRelevantTaxAction(existingActions, action.taxerId);
        const taxerId = lastTax?.playerId;
        const payer = players.find((player) => player.id === action.playerId) || currentPlayer;
        if (lastTax && (isTaxClaimCancelled(latestActions, lastTax) || hasPlayerRespondedToTax(latestActions, lastTax, payer.id))) {
          shouldPersistActionLog = false;
          newActions = existingActions;
          break;
        }
        const charge = lastTax?.charges?.[payer.id] || 0;
        const latestPayer = await getLatestFinancialState(payer.id, payer);
        const paymentState = payBank(latestPayer || payer, charge, { allowInsured: false });
        const amountToPay = paymentState.amount;
        if (amountToPay > 0) {
          await persistFinancialState(payer.id, paymentState);
        }
        newActions = [...newActions, { ...action, playerId: payer.id, taxerId, amount: amountToPay }]; break;
      }
      case 'block_steal': newActions = [...existingActions, action]; break;
      case 'accept_steal': newActions = [...existingActions, action]; break;
      case 'ignore_block': newActions = [...existingActions, action]; break;
      case 'ignore_blocks': newActions = [...existingActions, action]; break;
      case 'ignore_invest': newActions = [...existingActions, action]; break;
      case 'ignore_insurance': newActions = [...existingActions, { ...action, context: 'insurance' }]; break;
      case 'ignore_lawsuit': {
        const target = players.find(p => p.id === action.playerId);
        const lastLawsuit = [...existingActions].reverse().find((claim: any) => claim.type === 'lawsuit' && ((claim.targetId === action.playerId) || (claim.targetIds || []).includes(action.playerId)));
        if (target && lastLawsuit) {
          const vulnerable = Math.max(getAvailableMoney(target), 0);
          const lawsuitPercent = lastLawsuit.lawsuitPercent || 50;
          const lawsuitAmount = Math.floor(vulnerable * (lawsuitPercent / 100));
          if (lawsuitAmount > 0) { const targetFinancialState = payBank(target, lawsuitAmount, { allowInsured: false }); await persistFinancialState(target.id, targetFinancialState); }
          if (target.id === currentPlayerId) showDialog({ type: 'lawsuit', title: 'LAWSUIT ACCEPTED', message: `You accepted the lawsuit and lost $${lawsuitAmount} (${lawsuitPercent}% of unsecured funds).`, targetPlayer: target.player_name, amount: lawsuitAmount });
          newActions = [...existingActions, { ...action, context: 'lawsuit', claimCount: lastLawsuit.claimCount || 1, lawsuitAmount }];
        } else { newActions = [...existingActions, action]; }
        break;
      }
      case 'call_bluff': {
        if (freshStatus === 'duel' || freshPhase?.phase === 'duel') { shouldPersistActionLog = false; break; }
        const latestActionsForBluff = await getLatestPhaseActions();
        const bluffBaseActions = latestActionsForBluff.length >= existingActions.length ? latestActionsForBluff : existingActions;
        if (hasCountedBluffCall(bluffBaseActions, action)) {
          shouldPersistActionLog = false;
          newActions = [...existingActions];
          break;
        }
        const isFirstBluffCall = await claimFirstBluffCall(action, bluffBaseActions);
        if (!isFirstBluffCall) {
          shouldPersistActionLog = false;
          newActions = [...existingActions];
          break;
        }
        const latestActionsAfterLock = await getLatestPhaseActions();
        if (hasCountedBluffCall(latestActionsAfterLock, action)) {
          shouldPersistActionLog = false;
          newActions = [...existingActions];
          break;
        }
        const bluffer = players.find(p => p.id === action.targetPlayerId);
        const caller = players.find(p => p.id === action.playerId);
        const lastTax = getRelevantTaxAction(existingActions, action.taxerId || (action.context === 'tax' ? action.targetPlayerId : undefined));
        if (!caller || !bluffer || !bluffer.cards) { newActions = [...existingActions, action]; break; }
        if (action.context === 'tax' && lastTax) action.taxerId = lastTax.playerId;
        const claimedCount = action.claimedCount || 1;
        const actualCount = countMatchingCards(bluffer.cards || [], action.claimedCard);
        if (actualCount >= claimedCount) {
          let callerState: Player = { ...caller };
          let blufferState: Player = { ...bluffer };
          if (action.context === 'lawsuit') {
            const activeLawsuit = [...existingActions].reverse().find((entry: any) => entry.type === 'lawsuit' && entry.playerId === bluffer.id && ((entry.targetIds || [entry.targetId]).includes(caller.id)));
            const vulnerable = Math.max(getAvailableMoney(callerState), 0);
            const lawsuitPercent = activeLawsuit?.lawsuitPercent || 50;
            const lawsuitAmount = Math.floor(vulnerable * (lawsuitPercent / 100));
            if (lawsuitAmount > 0) { const callerLawsuitState = payBank(callerState, lawsuitAmount, { allowInsured: false }); await persistFinancialState(caller.id, callerLawsuitState); callerState = { ...callerState, ...callerLawsuitState }; }
            action.lawsuitPercent = lawsuitPercent;
          }
          const callerPenalty = await applyBluffPenalty(callerState, 1);
          callerState = callerPenalty.player;
          setBluffResultDialog({ blufferName: bluffer.player_name, callerName: caller.player_name, wasCorrect: false, loserName: caller.player_name, lostMoney: callerPenalty.lostMoney, lostCard: callerPenalty.lostCard });
          action.penaltyPlayerId = caller.id; action.penaltyLostMoney = callerPenalty.lostMoney; action.penaltyLostCard = callerPenalty.lostCard; action.penaltyLostCardType = callerPenalty.lostCardType; action.eliminatedPlayerId = callerPenalty.eliminated ? caller.id : null;
          const replacementResult = await replaceRevealedClaimedCard(blufferState, action.claimedCard, claimedCount);
          blufferState = replacementResult.player; action.replacementCards = replacementResult.replacementCards; action.revealedPlayerId = bluffer.id;
          if (action.context === 'tax' && lastTax && action.claimedCard === 'K') {
            const taxAmount = lastTax.charges?.[caller.id] || 0;
            if (taxAmount > 0) {
              const callerTaxState = payBank(callerState, taxAmount, { allowInsured: false });
              await persistFinancialState(caller.id, callerTaxState);
              callerState = { ...callerState, ...callerTaxState };
              action.taxPaidAmount = callerTaxState.amount;
              action.amount = callerTaxState.amount;
            }
            action.taxerId = lastTax.playerId;
          }
          if (action.context === 'block_tax' && lastTax && action.claimedCard === 'K') { action.taxerId = lastTax.playerId; action.blockSucceeded = true; }
          action.wasCorrect = false;
        } else {
          const penaltyMultiplier = (claimedCount === 2 && actualCount === 0) ? 2 : 1;
          let blufferState: Player = { ...bluffer };
          const blufferPenalty = await applyBluffPenalty(blufferState, penaltyMultiplier);
          blufferState = blufferPenalty.player;
          setBluffResultDialog({ blufferName: bluffer.player_name, callerName: caller.player_name, wasCorrect: true, loserName: bluffer.player_name, lostMoney: blufferPenalty.lostMoney, lostCard: blufferPenalty.lostCard });
          action.penaltyPlayerId = bluffer.id; action.penaltyLostMoney = blufferPenalty.lostMoney; action.penaltyLostCard = blufferPenalty.lostCard; action.penaltyLostCardType = blufferPenalty.lostCardType; action.eliminatedPlayerId = blufferPenalty.eliminated ? bluffer.id : null; action.penaltyMultiplier = penaltyMultiplier;
          if (action.context === 'lawsuit') {
            action.lawsuitCancelled = true;
            const penText = penaltyMultiplier === 2 ? '$200' : '$100';
            if (caller.id === currentPlayerId) showDialog({ type: 'lawsuit', title: 'LAWSUIT CANCELED', message: `You called ${bluffer.player_name}'s bluff. Lawsuit canceled; they pay ${penText} penalty.`, targetPlayer: caller.player_name, amount: blufferPenalty.lostMoney ? 100 * penaltyMultiplier : 0 });
            if (bluffer.id === currentPlayerId) showDialog({ type: 'lawsuit', title: 'BLUFF CALLED!', message: `${caller.player_name} called your bluff. Lawsuit canceled and ${penText} penalty applied.`, targetPlayer: bluffer.player_name, amount: blufferPenalty.lostMoney ? 100 * penaltyMultiplier : 0 });
          }
          if (action.context === 'block_tax' && lastTax) {
            const blockedTaxAction = [...existingActions].reverse().find((entry: any) =>
              entry.type === 'block_tax' &&
              entry.playerId === bluffer.id &&
              (entry.taxerId ?? lastTax.playerId) === lastTax.playerId
            );
            const taxAmount = action.blockedAmount ?? blockedTaxAction?.blockedAmount ?? Math.max((lastTax.charges?.[bluffer.id] || 0) - (blockedTaxAction?.amountPaid || 0), 0);
            if (taxAmount > 0) {
              const blufferTaxState = payBank(blufferState, taxAmount, { allowInsured: false });
              await persistFinancialState(bluffer.id, blufferTaxState);
              blufferState = { ...blufferState, ...blufferTaxState };
              action.taxPaidAmount = blufferTaxState.amount;
              action.reappliedTaxAmount = blufferTaxState.amount;
            }
            action.taxerId = lastTax.playerId;
          }
          if (action.context === 'tax' && lastTax) { action.taxerId = lastTax.playerId; action.taxCancelled = true; }
          action.wasCorrect = true;
          if (action.context === 'steal' && action.claimedCard === '7') {
            action.stealCancelled = true;
            if (caller.id === currentPlayerId) showDialog({ type: 'steal', title: 'STEAL CANCELED!', message: `You called ${bluffer.player_name}'s bluff. The steal is canceled.`, targetPlayer: caller.player_name });
            if (bluffer.id === currentPlayerId) showDialog({ type: 'steal', title: 'STEAL CANCELED!', message: `${caller.player_name} called your bluff. You can't steal their cards.`, targetPlayer: bluffer.player_name });
          }
          if (action.context === 'invest' && action.claimedCard === 'J') {
            const investAction = [...existingActions].reverse().find((a) => a.type === 'invest' && a.playerId === bluffer.id);
            const releasedStake = investAction?.amount || 0;
            if (releasedStake > 0) {
              const { data: latestBlufferInvest } = await supabase.from('players').select('money, insurance_amount, invested_amount').eq('id', bluffer.id).single();
              const releasedInvestmentState = latestBlufferInvest ? releaseInvestment(latestBlufferInvest as Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>, releasedStake) : releaseInvestment(blufferState, releasedStake);
              await persistFinancialState(bluffer.id, releasedInvestmentState);
              blufferState = { ...blufferState, ...releasedInvestmentState };
            }
            action.investCancelled = true; action.refundAmount = releasedStake;
            const penText = penaltyMultiplier === 2 ? '$200' : '$100';
            if (caller.id === currentPlayerId) showDialog({ type: 'invest', title: 'INVESTMENT CANCELED!', message: `You called ${bluffer.player_name}'s bluff. Their investment was canceled.`, targetPlayer: caller.player_name, amount: releasedStake });
            if (bluffer.id === currentPlayerId) showDialog({ type: 'invest', title: 'BLUFF CALLED!', message: `${caller.player_name} called your bluff! You didn't have ${CARD_RULES.J.name}. Investment canceled and ${penText} penalty applied.`, targetPlayer: bluffer.player_name, amount: (blufferPenalty.lostMoney ? 100 * penaltyMultiplier : 0) });
          }
          if (action.context === 'block_steal') {
            const stealAction = [...existingActions].reverse().find(a => a.type === 'steal' && a.playerId === caller.id && a.targetId === bluffer.id && a.claimedCard === '7');
            if (stealAction && caller.id === currentPlayerId) setCardSelection({ action: 'steal_after_bluff', targetPlayer: bluffer.player_name, amount: 2 });
          }
          if (action.context === 'insurance') {
            const insuranceAction = [...existingActions].reverse().find(a => a.type === 'insurance' && a.playerId === bluffer.id && a.claimedCard === '4');
            if (insuranceAction) {
              const insuranceAmount = insuranceAction.amount || 0;
              const removedInsuranceState = removeInsurance(blufferState, insuranceAmount);
              await persistFinancialState(bluffer.id, removedInsuranceState);
              blufferState = { ...blufferState, ...removedInsuranceState };
              action.wasCorrect = true; action.insuranceCancelled = true; action.refundAmount = removedInsuranceState.amount;
              const penText = penaltyMultiplier === 2 ? '$200' : '$100';
              if (caller.id === currentPlayerId) showDialog({ type: 'insurance', title: 'BLUFF CALLED!', message: `You called ${bluffer.player_name}'s bluff. They can't secure the money and lose ${penText}.`, targetPlayer: caller.player_name, amount: 100 * penaltyMultiplier });
              if (bluffer.id === currentPlayerId) showDialog({ type: 'insurance', title: 'BLUFF CALLED!', message: `${caller.player_name} called your bluff! You can't secure the money and lose ${penText} penalty.`, targetPlayer: bluffer.player_name, amount: blufferPenalty.lostMoney ? 100 * penaltyMultiplier : 0 });
            }
          }
        }
        newActions = [...existingActions, action]; break;
      }
      case 'chicken_out': {
        const chickenPlayer = players.find(p => p.id === action.playerId);
        if (chickenPlayer) { const chickenFinancialState = receiveFromBank(chickenPlayer, 25); await persistFinancialState(chickenPlayer.id, chickenFinancialState); newActions = [...existingActions, { ...action, amount: 25 }]; }
        break;
      }
      case 'rearrange_fixtures': {
        const fixer = players.find(p => p.id === action.playerId);
        if (!fixer || action.claimedCard !== 'Q') { newActions = [...existingActions, action]; break; }
        const cost = action.claimCount === 2 ? 50 : 25;
        if (!canAffordFromTotal(fixer, cost, { allowInsured: false })) { newActions = [...existingActions, action]; break; }
        const targetIds: string[] = Array.isArray(action.targetIds) ? action.targetIds : action.targetId ? [action.targetId] : [];
        if (targetIds.length !== 2) { newActions = [...existingActions, action]; break; }
        const schedule: string[][][] = freshPhase.duel_schedule || [];
        const currentRoundIndex = freshPhase.duel_round_index ?? 0;
        const modifiedSchedule = schedule.map((round, ri) => {
          if (ri <= currentRoundIndex) return round;
          return round.map(pair => {
            const [p1, p2] = pair;
            let newP1 = p1, newP2 = p2;
            if (p1 === targetIds[0]) newP1 = targetIds[1];
            else if (p1 === targetIds[1]) newP1 = targetIds[0];
            if (p2 === targetIds[0]) newP2 = targetIds[1];
            else if (p2 === targetIds[1]) newP2 = targetIds[0];
            return [newP1, newP2];
          });
        });
        freshPhase.duel_schedule = modifiedSchedule;
        modifiedPhaseForUpdate = freshPhase;
        const fixerFinancialState = payBank(fixer, cost, { allowInsured: false });
        await persistFinancialState(fixer.id, fixerFinancialState);
        newActions = [...existingActions, { ...action, fee: cost, targetIds, targetId: targetIds[0], targetPlayerName: targetIds.map(id => players.find(p => p.id === id)?.player_name || '').join(', ') }];
        break;
      }
      case 'duel_card': {
        const duelPairs: string[][] = freshPhase.duel_pairs || freshPhase.duel_schedule?.[freshPhase.duel_round_index || 0] || [];
        const myPair = duelPairs.find(pair => pair.includes(action.playerId));
        if (!myPair) { newActions = [...existingActions, action]; break; }
        const pairActions = [...existingActions, action].filter((a: any) => a.type === 'duel_card' && (a.playerId === myPair[0] || a.playerId === myPair[1]));
        const a1 = pairActions.find((a: any) => a.playerId === myPair[0]);
        const a2 = pairActions.find((a: any) => a.playerId === myPair[1]);
        newActions = [...existingActions, action];
        if (a1 && a2) {
          const { determineDuelWinner } = await import('@/src/lib/gameLogic');
          const result = determineDuelWinner([a1, a2]);
          const p1 = players.find(p => p.id === myPair[0])!;
          const p2 = players.find(p => p.id === myPair[1])!;
          const currentPairKey = getPairKey(myPair);
          const { data: latestRoomBeforeDuelSettlement } = await supabase
            .from('game_rooms').select('status, current_phase').eq('id', gameRoom.id).maybeSingle();
          const latestStatusBeforeDuelSettlement = latestRoomBeforeDuelSettlement?.status || freshStatus;
          const latestPhaseBeforeDuelSettlement = latestRoomBeforeDuelSettlement?.current_phase || freshPhase;
          const latestRoundBeforeDuelSettlement = latestPhaseBeforeDuelSettlement?.duel_round_index ?? 0;
          if (latestStatusBeforeDuelSettlement !== 'duel' || latestRoundBeforeDuelSettlement !== (freshPhase.duel_round_index ?? 0)) {
            duelPhaseWasPersisted = true;
            break;
          }
          const pairAlreadyResolved = (latestPhaseBeforeDuelSettlement.pairs_resolved || [])
            .some((pair: string[]) => getPairKey(pair) === currentPairKey);
          if (pairAlreadyResolved) {
            duelPhaseWasPersisted = true;
            break;
          }
          const replaceRevealedCard = async (player: Player, revealedCard: string) => {
            if (!player.cards?.length) return;
            const replacement = generateFreshCards(1)[0];
            const idx = player.cards.indexOf(revealedCard as CardType);
            if (idx >= 0) { const newHand = [...player.cards]; newHand[idx] = replacement; await supabase.from('players').update({ cards: newHand }).eq('id', player.id); }
          };
          const settleInvestments = async (winnerId: string | null, loserId: string | null, isDraw: boolean) => {
            const investActions = newActions.flatMap((entry: any) => {
              if (entry.type !== 'invest') return [];
              if (Array.isArray(entry.investments) && entry.investments.length > 0) return entry.investments.map((investment: any) => ({ playerId: entry.playerId, targetId: investment.targetId, amount: investment.amount }));
              return [{ playerId: entry.playerId, targetId: entry.targetId, amount: entry.amount }];
            }) as Array<{ playerId: string; targetId: string; amount: number }>;
            const pairTargets = myPair;
            const pairInvestActions = investActions.filter(a => pairTargets.includes(a.targetId));
            const byInvestor: Record<string, { onWinner: number; onLoser: number; totalOnPair: number }> = {};
            for (const ia of pairInvestActions) {
              const inv = byInvestor[ia.playerId] || { onWinner: 0, onLoser: 0, totalOnPair: 0 };
              inv.totalOnPair += ia.amount;
              if (!isDraw) { if (winnerId && ia.targetId === winnerId) inv.onWinner += ia.amount; if (loserId && ia.targetId === loserId) inv.onLoser += ia.amount; }
              byInvestor[ia.playerId] = inv;
            }
            let investmentBonus = 0, loserLostInvestment = 0;
            const investorIds = Object.keys(byInvestor);
            if (investorIds.length > 0) {
              const { data: latestInvestors } = await supabase.from('players').select('*').in('id', investorIds);
              const latestById: Record<string, Player> = {};
              (latestInvestors || []).forEach((row: any) => { latestById[row.id] = row as Player; });
              for (const [investorId, agg] of Object.entries(byInvestor)) {
                const investor = latestById[investorId] || players.find(p => p.id === investorId);
                if (!investor) continue;
                const releasedInvestmentState = releaseInvestment(investor, agg.totalOnPair);
                let settledInvestorState: Player = { ...investor, ...releasedInvestmentState };
                if (isDraw) { const drawLossState = payBank(settledInvestorState, agg.totalOnPair, { allowInsured: false }); settledInvestorState = { ...settledInvestorState, ...drawLossState }; }
                else {
                  if (agg.onLoser > 0) { const losingStakeState = payBank(settledInvestorState, agg.onLoser, { allowInsured: false }); settledInvestorState = { ...settledInvestorState, ...losingStakeState }; }
                  if (agg.onWinner > 0) { const winningBonusState = receiveFromBank(settledInvestorState, agg.onWinner); settledInvestorState = { ...settledInvestorState, ...winningBonusState }; }
                }
                investmentBonus += !isDraw ? agg.onWinner * 2 : 0;
                loserLostInvestment += isDraw ? agg.totalOnPair : agg.onLoser;
                await persistFinancialState(investor.id, settledInvestorState);
              }
            }
            // Writable outer newActions: remove resolved pair investments
            // We mutate newActions in the outer scope
            // After settle, the pair invest actions can be left; caller expects them filtered
            newActions = newActions.flatMap((phaseAction: any) => {
              if (phaseAction.type !== 'invest') return [phaseAction];
              const phaseInvestments = Array.isArray(phaseAction.investments) && phaseAction.investments.length > 0
                ? phaseAction.investments : phaseAction.targetId ? [{ targetId: phaseAction.targetId, amount: phaseAction.amount }] : [];
              const remainingInvestments = phaseInvestments.filter((investment: any) => !pairTargets.includes(investment.targetId));
              if (remainingInvestments.length === 0) return [];
              return [{ ...phaseAction, targetId: remainingInvestments[0].targetId, targetIds: remainingInvestments.map((investment: any) => investment.targetId), investments: remainingInvestments, amount: remainingInvestments.reduce((sum: number, investment: any) => sum + Math.max(Number(investment.amount) || 0, 0), 0) }];
            });
            if (winnerId && !isDraw) {
              const { data: latestWinner } = await supabase.from('players').select('money, insurance_amount, invested_amount').eq('id', winnerId).single();
              if (latestWinner) { const winnerFinancialState = receiveFromBank(latestWinner as Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>, 100); await persistFinancialState(winnerId, winnerFinancialState); }
            }
            return { winnerGained: winnerId && !isDraw ? 100 : 0, investmentBonus, loserLostInvestment };
          };
          if (result && result.playerId && result.loserId) {
            const winnerPlayer = players.find(p => p.id === result.playerId)!;
            const loserPlayer = players.find(p => p.id === result.loserId)!;
            const winnerAction = a1.playerId === result.playerId ? a1 : a2;
            const loserAction = a1.playerId === result.loserId ? a1 : a2;
            const settlementSummary = await settleInvestments(winnerPlayer.id, loserPlayer.id, false);
            await replaceRevealedCard(p1, a1.card); await replaceRevealedCard(p2, a2.card);
            setDuelResultDialog({ winnerName: winnerPlayer.player_name, loserName: loserPlayer.player_name, winnerCard: winnerAction.card, loserCard: loserAction.card, winnerGained: settlementSummary.winnerGained, investmentBonus: settlementSummary.investmentBonus, loserLostInvestment: settlementSummary.loserLostInvestment });
            newActions = [...newActions, { type: 'duel_result', pair: myPair, roundIndex: freshPhase.duel_round_index ?? 0, winnerId: winnerPlayer.id, loserId: loserPlayer.id, winnerName: winnerPlayer.player_name, loserName: loserPlayer.player_name, winnerCard: winnerAction.card, loserCard: loserAction.card, winnerGained: settlementSummary.winnerGained, investmentBonus: settlementSummary.investmentBonus, loserLostInvestment: settlementSummary.loserLostInvestment }];
          } else {
            const settlementSummary = await settleInvestments(null, null, true);
            await replaceRevealedCard(p1, a1.card); await replaceRevealedCard(p2, a2.card);
            setDuelResultDialog({ winnerName: 'DRAW', loserName: 'DRAW', winnerCard: a1.card, loserCard: a2.card, winnerGained: settlementSummary.winnerGained, investmentBonus: settlementSummary.investmentBonus, loserLostInvestment: settlementSummary.loserLostInvestment });
            newActions = [...newActions, { type: 'duel_result', pair: myPair, roundIndex: freshPhase.duel_round_index ?? 0, winnerId: null, loserId: null, winnerName: 'DRAW', loserName: 'DRAW', winnerCard: a1.card, loserCard: a2.card, winnerGained: settlementSummary.winnerGained, investmentBonus: settlementSummary.investmentBonus, loserLostInvestment: settlementSummary.loserLostInvestment }];
          }
          const resolved = [...(freshPhase.pairs_resolved || [])];
          const already = resolved.find((pair: string[]) => getPairKey(pair) === currentPairKey);
          if (!already) resolved.push(myPair);
          const { data: latestRoomForDuelResolution } = await supabase
            .from('game_rooms').select('status, current_phase').eq('id', gameRoom.id).maybeSingle();
          const latestStatusForDuelResolution = latestRoomForDuelResolution?.status || freshStatus;
          const latestPhaseForDuelResolution = latestRoomForDuelResolution?.current_phase || latestPhaseBeforeDuelSettlement;
          const latestRoundForDuelResolution = latestPhaseForDuelResolution?.duel_round_index ?? 0;
          if (latestStatusForDuelResolution !== 'duel' || latestRoundForDuelResolution !== (freshPhase.duel_round_index ?? 0)) {
            duelPhaseWasPersisted = true;
            break;
          }
          const mergedActions = mergeActionLists(latestPhaseForDuelResolution.actions || [], newActions);
          const mergedResolved = [...(latestPhaseForDuelResolution.pairs_resolved || [])];
          resolved.forEach((pair: string[]) => {
            if (!mergedResolved.some((resolvedPair: string[]) => getPairKey(resolvedPair) === getPairKey(pair))) {
              mergedResolved.push(pair);
            }
          });
          await supabase.from('game_rooms').update({ current_phase: { ...latestPhaseForDuelResolution, actions: mergedActions, pairs_resolved: mergedResolved } }).eq('id', gameRoom.id);
          duelPhaseWasPersisted = true;
          const resolvedPairKeys = new Set(mergedResolved.map((pair: string[]) => getPairKey(pair)));
          const allResolved = duelPairs.every((pair: string[]) => resolvedPairKeys.has(getPairKey(pair)));
          if (allResolved) { const roundIndex = freshPhase.duel_round_index || 0; await advanceAfterDuelRound({ ...latestPhaseForDuelResolution, actions: mergedActions, pairs_resolved: mergedResolved }, mergedActions, roundIndex); }
        }
        break;
      }
    }

    if (shouldPersistActionLog) {
      const { error: actionLogError } = await supabase.from('game_actions').insert({
        game_room_id: freshRoom.id, player_id: action.playerId, action_type: action.type, action_data: action
      });
      if (actionLogError) {
        console.warn('Non-blocking game action log insert failed:', actionLogError);
      }
    }

    if (action.type === 'duel_card') {
      if (!duelPhaseWasPersisted) {
        const canContinueDuelUpdate = await rebaseActionsOnLatestPhase();
        if (!canContinueDuelUpdate) return;
        if (newActions !== existingActions) {
          const phaseForDuelUpdate = modifiedPhaseForUpdate || freshPhase;
          await supabase.from('game_rooms').update({
            current_phase: { ...phaseForDuelUpdate, actions: newActions }
          }).eq('id', gameRoom.id);
        }
      }
      return;
    }

    const canContinuePhaseUpdate = await rebaseActionsOnLatestPhase();
    if (!canContinuePhaseUpdate) return;

    const shouldAdvanceTurn = () => {
      const responseActionTypes = new Set([
        'pay_tax',
        'block_tax',
        'call_bluff',
        'ignore_block',
        'ignore_blocks',
        'ignore_invest',
        'ignore_insurance',
        'ignore_lawsuit',
        'accept_steal',
        'steal_confirm',
      ]);
      if (action.type === 'chicken_out') return true;
      if (!freshPhase) return false;
      const activePlayers = players.filter(p => p.is_active);
      const currentTurnPlayer = activePlayers[freshPhase.currentPlayerIndex || 0];
      const currentTurnPlayerId = currentTurnPlayer?.id;
      const lastTaxIdx = [...newActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'tax' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastTaxIdx !== -1) {
        const previousLastTaxIdx = [...existingActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'tax' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasTaxResolvedBefore = previousLastTaxIdx !== -1 && getTaxResolutionStatus(existingActions, previousLastTaxIdx).resolved;
        const taxResolution = getTaxResolutionStatus(newActions, lastTaxIdx);
        if (!taxResolution.resolved) return false;
        return !wasTaxResolvedBefore;
      }
      const lastLawsuitIdx = [...newActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'lawsuit' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastLawsuitIdx !== -1) {
        const lastLawsuit = newActions[lastLawsuitIdx];
        const lawsuitTargetIds: string[] = lastLawsuit.targetIds || (lastLawsuit.targetId ? [lastLawsuit.targetId] : []);
        const afterLawsuit = newActions.slice(lastLawsuitIdx + 1);
        const previousLastLawsuitIdx = [...existingActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'lawsuit' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasLawsuitResolvedBefore = previousLastLawsuitIdx !== -1 ? (() => {
          const previousLawsuit = existingActions[previousLastLawsuitIdx];
          const previousTargetIds: string[] = previousLawsuit.targetIds || (previousLawsuit.targetId ? [previousLawsuit.targetId] : []);
          const previousAfter = existingActions.slice(previousLastLawsuitIdx + 1);
          const previousCancelled = previousAfter.some((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && typeof entry.wasCorrect !== 'undefined');
          const previousIgnored = new Set(previousAfter.filter((entry: any) => entry.type === 'ignore_lawsuit').map((entry: any) => entry.playerId));
          const previousWrongCalls = new Set(previousAfter.filter((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && entry.targetPlayerId === previousLawsuit.playerId && entry.wasCorrect === false).map((entry: any) => entry.playerId));
          return previousCancelled || previousTargetIds.every((targetId) => previousIgnored.has(targetId) || previousWrongCalls.has(targetId));
        })() : false;
        const lawsuitCancelledByBluff = afterLawsuit.some((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && typeof entry.wasCorrect !== 'undefined');
        const ignoredTargetIds = new Set(afterLawsuit.filter((entry: any) => entry.type === 'ignore_lawsuit').map((entry: any) => entry.playerId));
        const wrongBluffResolvedTargetIds = new Set(afterLawsuit.filter((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && entry.targetPlayerId === lastLawsuit.playerId && entry.wasCorrect === false).map((entry: any) => entry.playerId));
        const lawsuitResolved = lawsuitCancelledByBluff || lawsuitTargetIds.every((targetId) => ignoredTargetIds.has(targetId) || wrongBluffResolvedTargetIds.has(targetId));
        if (!lawsuitResolved) return false;
        if ((action.type === 'call_bluff' && action.context === 'lawsuit') || action.type === 'ignore_lawsuit') return !wasLawsuitResolvedBefore;
      }
      const lastStealIdx = [...newActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'steal' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastStealIdx !== -1) {
        const lastSteal = newActions[lastStealIdx];
        const stealTargetIds: string[] = lastSteal.targetIds || (lastSteal.targetId ? [lastSteal.targetId] : []);
        const afterSteal = newActions.slice(lastStealIdx + 1);
        const previousLastStealIdx = [...existingActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'steal' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasStealResolvedBefore = previousLastStealIdx !== -1 ? (() => {
          const previousSteal = existingActions[previousLastStealIdx];
          const previousTargetIds: string[] = previousSteal.targetIds || (previousSteal.targetId ? [previousSteal.targetId] : []);
          const previousAfter = existingActions.slice(previousLastStealIdx + 1);
          const previousCorrectCall = previousAfter.some((a: any) => a.type === 'call_bluff' && a.context === 'steal' && previousTargetIds.includes(a.playerId) && a.targetPlayerId === previousSteal.playerId && a.wasCorrect === true);
          const previousConfirmed = previousAfter.some((a: any) => a.type === 'steal_confirm' && a.playerId === previousSteal.playerId && (a.targetIds || [a.targetId]).every((targetId: string) => previousTargetIds.includes(targetId)));
          return previousCorrectCall || previousConfirmed;
        })() : false;
        const wasCorrectStealBluffCalled = afterSteal.some((a: any) => a.type === 'call_bluff' && a.context === 'steal' && stealTargetIds.includes(a.playerId) && a.targetPlayerId === lastSteal.playerId && a.wasCorrect === true);
        const acceptedTargets = new Set(afterSteal.filter((entry: any) => entry.type === 'accept_steal' && (entry.thiefId === lastSteal.playerId || !entry.thiefId)).map((entry: any) => entry.playerId));
        const wasStealConfirmed = afterSteal.some((a: any) => a.type === 'steal_confirm' && a.playerId === lastSteal.playerId && (a.targetIds || [a.targetId]).every((targetId: string) => stealTargetIds.includes(targetId)));
        const stealResolved = wasCorrectStealBluffCalled || wasStealConfirmed || (stealTargetIds.length > 1 && acceptedTargets.size >= stealTargetIds.length && wasStealConfirmed);
        if (!stealResolved) return false;
        return (wasCorrectStealBluffCalled || wasStealConfirmed) && !wasStealResolvedBefore;
      }
      const lastInvestIdx = [...newActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'invest' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastInvestIdx !== -1) {
        const afterInvest = newActions.slice(lastInvestIdx + 1);
        const previousLastInvestIdx = [...existingActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'invest' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasInvestResolvedBefore = previousLastInvestIdx !== -1 && existingActions.slice(previousLastInvestIdx + 1).some((a: any) => (a.type === 'call_bluff' && a.context === 'invest' && typeof a.wasCorrect !== 'undefined') || a.type === 'ignore_invest');
        const investResolved = afterInvest.some((a: any) => (a.type === 'call_bluff' && a.context === 'invest' && typeof a.wasCorrect !== 'undefined') || a.type === 'ignore_invest');
        if (!investResolved) return false;
        if ((action.type === 'call_bluff' && action.context === 'invest') || action.type === 'ignore_invest') return !wasInvestResolvedBefore;
      }
      const lastInsuranceIdx = [...newActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'insurance' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastInsuranceIdx !== -1) {
        const afterInsurance = newActions.slice(lastInsuranceIdx + 1);
        const previousLastInsuranceIdx = [...existingActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'insurance' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasInsuranceResolvedBefore = previousLastInsuranceIdx !== -1 && existingActions.slice(previousLastInsuranceIdx + 1).some((a: any) => (a.type === 'call_bluff' && a.context === 'insurance' && typeof a.wasCorrect !== 'undefined') || a.type === 'ignore_insurance');
        const insuranceResolved = afterInsurance.some((a: any) => (a.type === 'call_bluff' && a.context === 'insurance' && typeof a.wasCorrect !== 'undefined') || a.type === 'ignore_insurance');
        if (!insuranceResolved) return false;
        if ((action.type === 'call_bluff' && action.context === 'insurance') || action.type === 'ignore_insurance') return !wasInsuranceResolvedBefore;
      }
      if (responseActionTypes.has(action.type)) {
        if (action.playerId === currentTurnPlayerId) return true;
        return false;
      }
      return action.playerId === currentTurnPlayerId;
    };

    if (newActions !== existingActions) {
      const phaseForUpdate = modifiedPhaseForUpdate || freshPhase;
      await supabase.from('game_rooms').update({
        current_phase: { ...phaseForUpdate, actions: newActions }
      }).eq('id', gameRoom.id);
    }

    if (shouldAdvanceTurn()) {
      const currentActivePlayers = players.filter(p => p.is_active);
      const currentIndex = freshPhase.currentPlayerIndex || 0;
      const currentTurnPlayerId = currentActivePlayers[currentIndex]?.id ?? currentPlayer.id;
      newActions = await settleResolvedTaxCollection(currentTurnPlayerId, newActions);
      const { data: latestPlayersForTurn } = await supabase
        .from('players').select('*').eq('game_room_id', gameRoom.id).order('player_index', { ascending: true });
      const latestPlayersSnapshot = (latestPlayersForTurn as Player[] | null) || players;
      const latestActivePlayers = latestPlayersSnapshot.filter((player) => player.is_active);
      if (latestActivePlayers.length === 0) return;
      const currentTurnIndexInLatest = latestActivePlayers.findIndex((player) => player.id === currentTurnPlayerId);
      const nextIndex = currentTurnIndexInLatest === -1 ? currentIndex % latestActivePlayers.length : (currentTurnIndexInLatest + 1) % latestActivePlayers.length;
      const phaseForAdvance = modifiedPhaseForUpdate || freshPhase;
      await supabase.from('game_rooms').update({ current_phase: { ...phaseForAdvance, currentPlayerIndex: nextIndex, actions: newActions } }).eq('id', gameRoom.id);
      if (nextIndex === 0) {
        if (freshStatus === 'transaction_1') {
          await supabase.from('game_rooms').update({
            status: 'transaction_2',
            current_phase: { ...phaseForAdvance, round: phaseForAdvance.round ?? ((phaseForAdvance.duel_round_index ?? 0) + 1), phase: 'transaction', currentPlayerIndex: 0, actions: phaseForAdvance.actions || [] }
          }).eq('id', gameRoom.id);
        } else if (freshStatus === 'transaction_2') {
          const schedule = phaseForAdvance.duel_schedule && phaseForAdvance.duel_schedule.length > 0
            ? phaseForAdvance.duel_schedule : generateDuelSchedule(players.map((player) => player.id));
          const roundIndex = phaseForAdvance.duel_round_index ?? 0;
          const pairs = getPlayablePairsForRound(schedule, roundIndex, latestPlayersSnapshot);
          if (pairs.length === 0) {
            await advanceAfterDuelRound({ ...phaseForAdvance, duel_schedule: schedule, duel_round_index: roundIndex, duel_pairs: pairs, pairs_resolved: [] }, [], roundIndex);
          } else {
            await supabase.from('game_rooms').update({
              status: 'duel',
              current_phase: { phase: 'duel', round: phaseForAdvance.round ?? (roundIndex + 1), duel_schedule: schedule, duel_round_index: roundIndex, duel_pairs: pairs, pairs_resolved: [], actions: [{ type: 'duel_start', pairs, roundIndex }] }
            }).eq('id', gameRoom.id);
          }
        }
      }
    }
  };

  // ── UI Handlers (from GameBoard.tsx) ──
  const activePlayers = players.filter(p => p.is_active);
  const currentTurnPlayer = activePlayers[gameRoom?.current_phase?.currentPlayerIndex || 0];
  const isMyTurn = currentTurnPlayer?.id === currentPlayer?.id;
  const currentPhase = gameRoom?.status || '';
  const claimCards = (currentPlayer?.cards || []).slice(0, 2);
  const bluffCards = (['K', 'Q', 'J', 'A', '7', '4'] as CardType[]).filter((type) => !claimCards.includes(type));
  const handCardsToShow = currentPhase === 'duel' ? (currentPlayer?.cards || []) : handMode === 'claim' ? claimCards : bluffCards;
  const availableClaimCopies = claimedCard ? (currentPlayer?.cards || []).filter((card) => card === claimedCard).length : 0;
  const canDoubleClaim = claimedCard !== null;
  const upcomingDuelPairs = getUpcomingDuelPairs(gameRoom || { current_phase: {} } as GameRoom);
  const upcomingDuelistIds = new Set(upcomingDuelPairs.flat());
  const upcomingDuelists = activePlayers.filter((player) => upcomingDuelistIds.has(player.id));
  const maxBetAmount = getSpendableMoney(currentPlayer || { money: 0, insurance_amount: 0, invested_amount: 0 } as Player, { allowInsured: true });

  const headerTurnLabel = currentPhase === 'finished' ? 'Game Over' : currentPhase === 'duel' ? 'Duel Phase' : isMyTurn ? 'Your Turn' : `${currentTurnPlayer?.player_name || 'Waiting'}'s Turn`;

  const phaseActions = gameRoom?.current_phase?.actions ?? EMPTY_ACTIONS;

  const unresolvedInvestments = phaseActions.flatMap((action: any) => {
    if (action.type !== 'invest') return [];
    if (Array.isArray(action.investments) && action.investments.length > 0) return action.investments.map((investment: any) => ({ playerId: action.playerId, targetId: investment.targetId, amount: investment.amount }));
    if (action.targetId && action.amount) return [{ playerId: action.playerId, targetId: action.targetId, amount: action.amount }];
    return [];
  });

  const latestDuelResult = [...phaseActions].reverse().find((a: any) => a.type === 'duel_result') || null;
  const storedDuelSchedule = gameRoom?.current_phase?.duel_schedule || [];
  const currentDuelPairsForBoard = gameRoom?.current_phase?.duel_pairs || [];
  const generatedDuelScheduleForBoard = players.length >= 2 ? generateDuelSchedule(players.map((player) => player.id)) : [];
  const hasStoredDuelSchedule = storedDuelSchedule.length > 0;
  const duelSchedule = hasStoredDuelSchedule
    ? storedDuelSchedule
    : currentDuelPairsForBoard.length > 0
      ? [currentDuelPairsForBoard]
      : currentPhase !== 'waiting'
        ? generatedDuelScheduleForBoard
        : [];
  const currentDuelRoundIndex = gameRoom?.current_phase?.duel_round_index ?? 0;
  const resolvedPairKeys = new Set(((gameRoom?.current_phase?.pairs_resolved || []) as string[][]).map((pair) => getPairKey(pair)));
  const playerById = new Map(players.map((player) => [player.id, player]));
  const insuredTotal = players.reduce((sum, player) => sum + (player.insurance_amount || 0), 0);
  const totalOpenBets = unresolvedInvestments.reduce((sum: number, bet: any) => sum + (Number(bet.amount) || 0), 0);
  const bettingSlots = players.map((player) => {
    const bets = unresolvedInvestments.filter((bet: any) => bet.targetId === player.id);
    const total = bets.reduce((sum: number, bet: any) => sum + (Number(bet.amount) || 0), 0);
    return { player, bets, total };
  });

  const fixtureRounds = duelSchedule.map((pairs: string[][], scheduleIndex: number) => {
    const roundIndex = hasStoredDuelSchedule ? scheduleIndex : currentDuelRoundIndex;
    const scheduledPlayerIds = new Set(pairs.flat());
    const skippedPlayers = players.filter((player) => !scheduledPlayerIds.has(player.id));
    return { roundIndex, pairs, skippedPlayers };
  });

  const lastTaxIndex = phaseActions.reduce((pos: number, a: any, idx: number) => (a.type === 'tax' ? idx : pos), -1);
  const lastTaxAction = lastTaxIndex !== -1 ? phaseActions[lastTaxIndex] : null;
  const afterLastTax = lastTaxIndex !== -1 ? phaseActions.slice(lastTaxIndex + 1) : [];
  const latestTaxCancelled = !!lastTaxAction && afterLastTax.some((a: any) =>
    a.type === 'call_bluff' &&
    a.context === 'tax' &&
    (a.taxerId ?? a.targetPlayerId) === lastTaxAction.playerId &&
    a.wasCorrect === true &&
    a.taxCancelled === true
  );
  const hasRespondedToLastTax = lastTaxIndex !== -1
    ? latestTaxCancelled || afterLastTax.some(
        (a: any) => ((a.type === 'block_tax' || a.type === 'pay_tax') && a.playerId === currentPlayer?.id) ||
          (a.type === 'call_bluff' && a.playerId === currentPlayer?.id && (a.context === 'tax' || a.context === 'block_tax'))
      )
    : false;
  const showTaxResponse = lastTaxAction && !latestTaxCancelled && lastTaxAction.playerId !== currentPlayer?.id && !hasRespondedToLastTax && currentPhase !== 'duel' && (lastTaxAction.charges?.[currentPlayer?.id || ''] || 0) > 0;

  const findOtherBluffCall = (claimAction: any, afterClaim: any[]) => {
    if (!currentPlayer) return null;
    return afterClaim.find((response: any) =>
      response.type === 'call_bluff' &&
      response.playerId !== currentPlayer.id &&
      response.context === claimAction.type &&
      response.targetPlayerId === claimAction.playerId
    ) || null;
  };

  const bluffAlreadyCalledNotice = [...phaseActions].reverse().reduce((notice: any, action: any) => {
    if (notice || currentPhase === 'duel' || !currentPlayer) return notice;
    if (action.playerId !== currentTurnPlayer?.id) return null;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === action);
    const afterAction = actionIndex !== -1 ? phaseActions.slice(actionIndex + 1) : [];
    const otherBluffCall = findOtherBluffCall(action, afterAction);
    if (!otherBluffCall) return null;

    const caller = players.find((player) => player.id === otherBluffCall.playerId);
    const baseNotice = {
      action,
      callerId: otherBluffCall.playerId,
      callerName: caller?.player_name || 'Another player',
      context: otherBluffCall.context,
    };

    if (action.type === 'tax') {
      const hasMyTaxCharge = action.playerId !== currentPlayer.id && (action.charges?.[currentPlayer.id] || 0) > 0;
      const hasMyResponse = afterAction.some(
        (response: any) => ((response.type === 'block_tax' || response.type === 'pay_tax') && response.playerId === currentPlayer.id) ||
          (response.type === 'call_bluff' && response.playerId === currentPlayer.id && response.context === 'tax')
      );
      return hasMyTaxCharge && !hasMyResponse ? baseNotice : null;
    }

    if (action.type === 'steal') {
      const targetIds: string[] = action.targetIds || (action.targetId ? [action.targetId] : []);
      const hasMyResponse = afterAction.some(
        (response: any) => (response.type === 'accept_steal' && response.playerId === currentPlayer.id) ||
          (response.type === 'call_bluff' && response.playerId === currentPlayer.id && response.context === 'steal')
      );
      return targetIds.includes(currentPlayer.id) && !hasMyResponse ? baseNotice : null;
    }

    if (action.type === 'lawsuit') {
      const targetIds: string[] = action.targetIds || (action.targetId ? [action.targetId] : []);
      const hasMyResponse = afterAction.some(
        (response: any) => (response.type === 'ignore_lawsuit' && response.playerId === currentPlayer.id) ||
          (response.type === 'call_bluff' && response.playerId === currentPlayer.id && response.context === 'lawsuit')
      );
      return targetIds.includes(currentPlayer.id) && !hasMyResponse ? baseNotice : null;
    }

    if (action.type === 'invest' || action.type === 'insurance') {
      const ignoreActionType = action.type === 'invest' ? 'ignore_invest' : 'ignore_insurance';
      const hasMyResponse = afterAction.some(
        (response: any) => (response.type === ignoreActionType && response.playerId === currentPlayer.id) ||
          (response.type === 'call_bluff' && response.playerId === currentPlayer.id && response.context === action.type)
      );
      return action.playerId !== currentPlayer.id && !hasMyResponse ? baseNotice : null;
    }

    return null;
  }, null);

  const callBluffContextAction = [...phaseActions].reverse().find((a: any) => {
    if (currentPhase === 'duel') return false;
    if (a.type === 'tax') {
      const idx = phaseActions.findIndex((x: any) => x === a);
      const afterTax = idx !== -1 ? phaseActions.slice(idx + 1) : [];
      const taxCancelledByBluff = afterTax.some(
        (r: any) => r.type === 'call_bluff' && r.context === 'tax' && r.targetPlayerId === a.playerId && r.wasCorrect === true
      );
      if (taxCancelledByBluff) return false;
      const hasRespondedToThisTax = afterTax.some(
        (r: any) => ((r.type === 'block_tax' || r.type === 'pay_tax') && r.playerId === currentPlayer?.id) ||
          (r.type === 'call_bluff' && r.playerId === currentPlayer?.id && (r.context === 'tax' || r.context === 'block_tax'))
      );
      const myCharge = (a.charges?.[currentPlayer?.id || ''] || 0) > 0;
      return a.playerId !== currentPlayer?.id && myCharge && !hasRespondedToThisTax;
    }
    if (a.type === 'block_tax') {
      const idx = phaseActions.findIndex((x: any) => x === a);
      const afterBlock = idx !== -1 ? phaseActions.slice(idx + 1) : [];
      return a.taxerId === currentPlayer?.id && !afterBlock.some(
        (r: any) => (r.type === 'call_bluff' && r.context === 'block_tax' && r.targetPlayerId === a.playerId) ||
          (r.type === 'ignore_block' && r.context === 'block_tax' && r.targetPlayerId === a.playerId) ||
          r.type === 'ignore_blocks'
      );
    }
    if (a.type === 'steal') {
      const targetIds: string[] = a.targetIds || (a.targetId ? [a.targetId] : []);
      if (!targetIds.includes(currentPlayer?.id || '')) return false;
      const idx = phaseActions.findIndex((x: any) => x === a);
      const afterSteal = idx !== -1 ? phaseActions.slice(idx + 1) : [];
      const resolved = afterSteal.some(
        (r: any) => (r.type === 'call_bluff' && r.context === 'steal' && r.targetPlayerId === a.playerId && targetIds.includes(r.playerId) && typeof r.wasCorrect !== 'undefined') ||
          (r.type === 'steal_confirm' && (r.targetIds || [r.targetId]).some((targetId: string) => targetIds.includes(targetId)) && r.playerId === a.playerId)
      );
      const acceptedTargets = new Set(afterSteal.filter((r: any) => r.type === 'accept_steal' && (r.thiefId === a.playerId || !r.thiefId)).map((r: any) => r.playerId));
      const allAccepted = targetIds.every((targetId) => acceptedTargets.has(targetId));
      return !resolved && !allAccepted;
    }
    if (a.type === 'invest') {
      if (a.playerId === currentPlayer?.id) return false;
      const idx = phaseActions.findIndex((x: any) => x === a);
      const afterInvest = phaseActions.slice(idx + 1);
      const resolved = afterInvest.some((r: any) => (r.type === 'call_bluff' && r.context === 'invest' && r.targetPlayerId === a.playerId && typeof r.wasCorrect !== 'undefined') || (r.type === 'ignore_invest' && r.playerId === currentPlayer?.id));
      return !resolved;
    }
    if (a.type === 'insurance') {
      const idx = phaseActions.findIndex((x: any) => x === a);
      const afterInsurance = idx !== -1 ? phaseActions.slice(idx + 1) : [];
      return a.playerId !== currentPlayer?.id && !afterInsurance.some(
        (r: any) => (r.type === 'call_bluff' && r.context === 'insurance' && r.targetPlayerId === a.playerId) || (r.type === 'ignore_insurance' && r.playerId === currentPlayer?.id)
      );
    }
    if (a.type === 'lawsuit') {
      const targetIds: string[] = a.targetIds || (a.targetId ? [a.targetId] : []);
      const idx = phaseActions.findIndex((x: any) => x === a);
      const afterLawsuit = phaseActions.slice(idx + 1);
      const lawsuitCancelled = afterLawsuit.some((r: any) => r.type === 'call_bluff' && r.context === 'lawsuit' && r.targetPlayerId === a.playerId && r.wasCorrect === true);
      const resolved = afterLawsuit.some((r: any) => (r.type === 'call_bluff' && r.context === 'lawsuit' && r.playerId === currentPlayer?.id && r.targetPlayerId === a.playerId && typeof r.wasCorrect !== 'undefined') || (r.type === 'ignore_lawsuit' && r.playerId === currentPlayer?.id));
      return targetIds.includes(currentPlayer?.id || '') && !lawsuitCancelled && !resolved;
    }
    return false;
  }) || null;

  const pendingTaxBlocks = phaseActions.filter((action: any) =>
    action.type === 'block_tax' && action.taxerId === currentPlayer?.id &&
    !phaseActions.some((response: any) =>
      response.type === 'call_bluff' &&
      response.context === 'tax' &&
      (response.taxerId ?? response.targetPlayerId) === action.taxerId &&
      response.wasCorrect === true &&
      response.taxCancelled === true
    ) &&
    !phaseActions.slice(phaseActions.findIndex((entry: any) => entry === action) + 1).some((response: any) =>
      (response.type === 'call_bluff' && response.targetPlayerId === action.playerId && response.context === 'block_tax') ||
      (response.type === 'ignore_block' && response.targetPlayerId === action.playerId && response.context === 'block_tax') ||
      response.type === 'ignore_blocks'
    )
  );
  const pendingStealBlocks = phaseActions.filter((action: any) =>
    action.type === 'block_steal' && action.thiefId === currentPlayer?.id &&
    !phaseActions.some((response: any) =>
      (response.type === 'call_bluff' && response.targetPlayerId === action.playerId && response.context === 'block_steal') ||
      (response.type === 'ignore_block' && response.targetPlayerId === action.playerId && response.context === 'block_steal')
    )
  );
  const pendingBlocks = [...pendingTaxBlocks];

  const taxedByLatest = !!lastTaxAction && lastTaxAction.playerId !== currentPlayer?.id && (lastTaxAction.charges?.[currentPlayer?.id || ''] || 0) > 0;
  const canCallBluff = currentPhase !== 'duel' && !!callBluffContextAction && !bluffAlreadyCalledNotice;
  const canUseHandActions = isMyTurn && currentPhase !== 'duel' && currentPhase !== 'finished' && !showTaxResponse && !canCallBluff;

  useEffect(() => {
    if (!showBluffModal || !bluffAlreadyCalledNotice) return;
    setShowBluffModal(false);
    setPendingAction(null);
  }, [showBluffModal, bluffAlreadyCalledNotice]);

  // Auto-collapse hand on other's turn
  useEffect(() => {
    setIsHandCollapsed(!isMyTurn);
    if (isMyTurn) setHandMode('claim');
  }, [isMyTurn]);

  // Auto-resolve insurance bluff
  useEffect(() => {
    if (!callBluffContextAction || callBluffContextAction.type !== 'insurance') return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === callBluffContextAction);
    const afterAction = actionIndex !== -1 ? phaseActions.slice(actionIndex + 1) : [];
    const resolved = afterAction.some(
      (a: any) => (a.type === 'call_bluff' && a.context === 'insurance' && a.targetPlayerId === callBluffContextAction.playerId && typeof a.wasCorrect !== 'undefined') ||
        (a.type === 'ignore_insurance' && a.playerId === currentPlayer?.id)
    );
    if (resolved) return;
    const timer = setTimeout(() => { handleGameAction({ type: 'ignore_insurance', playerId: currentPlayer?.id }); }, 5000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  // The actor also closes unchallenged insurance so a turn cannot stall when no opponent tab responds.
  useEffect(() => {
    if (!currentPhase.startsWith('transaction') || !currentPlayer?.id) return;
    const ownInsuranceAction = [...phaseActions].reverse().find((action: any) => action.type === 'insurance' && action.playerId === currentPlayer.id);
    if (!ownInsuranceAction) return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === ownInsuranceAction);
    const afterAction = actionIndex !== -1 ? phaseActions.slice(actionIndex + 1) : [];
    const resolved = afterAction.some(
      (action: any) =>
        (action.type === 'call_bluff' && action.context === 'insurance' && action.targetPlayerId === currentPlayer.id && typeof action.wasCorrect !== 'undefined') ||
        action.type === 'ignore_insurance'
    );
    if (resolved) return;
    const timer = setTimeout(() => {
      handleGameAction({ type: 'ignore_insurance', playerId: currentPlayer.id });
    }, 5000);
    return () => clearTimeout(timer);
  }, [currentPhase, phaseActions, currentPlayer?.id]);

  // Auto-resolve invest bluff
  useEffect(() => {
    if (!callBluffContextAction || callBluffContextAction.type !== 'invest') return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === callBluffContextAction);
    const afterAction = actionIndex !== -1 ? phaseActions.slice(actionIndex + 1) : [];
    const resolved = afterAction.some(
      (a: any) => (a.type === 'call_bluff' && a.context === 'invest' && a.targetPlayerId === callBluffContextAction.playerId && typeof a.wasCorrect !== 'undefined') ||
        (a.type === 'ignore_invest' && a.playerId === currentPlayer?.id)
    );
    if (resolved) return;
    const timer = setTimeout(() => { handleGameAction({ type: 'ignore_invest', playerId: currentPlayer?.id }); }, 5000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  // Auto-resolve tax: if taxed and no response in 30s, auto-pay
  useEffect(() => {
    if (!callBluffContextAction || callBluffContextAction.type !== 'tax') return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === callBluffContextAction);
    const afterAction = actionIndex !== -1 ? phaseActions.slice(actionIndex + 1) : [];
    const resolved = afterAction.some(
      (a: any) => (a.type === 'pay_tax' && a.playerId === currentPlayer?.id) ||
        (a.type === 'block_tax' && a.playerId === currentPlayer?.id) ||
        (a.type === 'call_bluff' && a.playerId === currentPlayer?.id && (a.context === 'tax' || a.context === 'block_tax'))
    );
    if (resolved) return;
    const timer = setTimeout(() => { handleGameAction({ type: 'pay_tax', playerId: currentPlayer?.id }); }, 30000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  // Auto-resolve tax blocks: if taxer hasn't responded to block_tax in 30s, auto-ignore_blocks
  useEffect(() => {
    if (pendingTaxBlocks.length === 0) return;
    const timer = setTimeout(() => { handleGameAction({ type: 'ignore_blocks', playerId: currentPlayer?.id }); }, 30000);
    return () => clearTimeout(timer);
  }, [pendingTaxBlocks, currentPlayer?.id]);

  // Auto-resolve lawsuit: if sued and no response in 30s, auto-accept
  useEffect(() => {
    if (!callBluffContextAction || callBluffContextAction.type !== 'lawsuit') return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === callBluffContextAction);
    const afterAction = actionIndex !== -1 ? phaseActions.slice(actionIndex + 1) : [];
    const resolved = afterAction.some(
      (a: any) => (a.type === 'call_bluff' && a.context === 'lawsuit' && a.playerId === currentPlayer?.id) ||
        (a.type === 'ignore_lawsuit' && a.playerId === currentPlayer?.id)
    );
    if (resolved) return;
    const timer = setTimeout(() => { handleGameAction({ type: 'ignore_lawsuit', playerId: currentPlayer?.id }); }, 30000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  // Auto-resolve steal: if targeted by steal and no response in 30s, auto-accept
  useEffect(() => {
    if (!callBluffContextAction || callBluffContextAction.type !== 'steal') return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === callBluffContextAction);
    const afterAction = actionIndex !== -1 ? phaseActions.slice(actionIndex + 1) : [];
    const resolved = afterAction.some(
      (a: any) => (a.type === 'call_bluff' && a.context === 'steal' && a.playerId === currentPlayer?.id) ||
        (a.type === 'accept_steal' && a.playerId === currentPlayer?.id)
    );
    if (resolved) return;
    const timer = setTimeout(() => { handleGameAction({ type: 'accept_steal', playerId: currentPlayer?.id, thiefId: callBluffContextAction.playerId }); }, 30000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  // Auto-submit duel card: if in duel and haven't submitted in 30s, auto-pick random card
  useEffect(() => {
    if (currentPhase !== 'duel') return;
    const pairs = gameRoom?.current_phase?.duel_pairs || [];
    const myPair = pairs.find((pair: string[]) => pair.includes(currentPlayer?.id || ''));
    if (!myPair) return;
    const alreadySubmitted = phaseActions.some((a: any) => a.type === 'duel_card' && a.playerId === currentPlayer?.id);
    if (alreadySubmitted) return;
    const otherPlayer = myPair.find((id: string) => id !== currentPlayer?.id);
    if (!otherPlayer) return;
    const timer = setTimeout(() => {
      const myCards = currentPlayer?.cards || [];
      if (myCards.length === 0) return;
      const randomCard = myCards[Math.floor(Math.random() * myCards.length)];
      handleGameAction({ type: 'duel_card', playerId: currentPlayer?.id, card: randomCard });
    }, 30000);
    return () => clearTimeout(timer);
  }, [currentPhase, gameRoom?.current_phase?.duel_pairs, phaseActions, currentPlayer?.id, currentPlayer?.cards]);

  // ── Sound effects triggers ──
  useEffect(() => {
    if (isMyTurn && currentPhase !== 'duel' && currentPhase !== 'finished') {
      sfx.playTurnStart();
    }
  }, [isMyTurn, currentPhase]);

  useEffect(() => {
    if (currentPhase === 'finished') {
      sfx.playGameOver();
    }
  }, [currentPhase]);

  useEffect(() => {
    if (bluffResultDialog) {
      if (bluffResultDialog.wasCorrect) sfx.playBluffCorrect();
      else sfx.playBluffWrong();
    }
  }, [bluffResultDialog]);

  useEffect(() => {
    if (duelResultDialog) {
      if (duelResultDialog.winnerName === 'DRAW') {
        sfx.playNotification();
      } else if (duelResultDialog.winnerName === currentPlayer?.player_name) {
        sfx.playDuelWin();
      } else if (duelResultDialog.loserName === currentPlayer?.player_name) {
        sfx.playDuelLose();
      } else {
        sfx.playNotification();
      }
    }
  }, [duelResultDialog]);

  useEffect(() => {
    if (phaseActions.length === 0) {
      lastObservedActionKeyRef.current = '';
      lastObservedActionCountRef.current = 0;
      hasObservedActionStreamRef.current = false;
      return;
    }

    const lastAction = phaseActions[phaseActions.length - 1];
    const actionKey = `${phaseActions.length - 1}:${lastAction.type}:${lastAction.playerId ?? ''}:${lastAction.targetPlayerId ?? ''}:${lastAction.targetId ?? ''}:${(lastAction.targetIds || []).join('|')}:${lastAction.context ?? ''}:${String(lastAction.wasCorrect ?? '')}:${lastAction.ts ?? lastAction.timestamp ?? ''}`;
    if (actionKey === lastObservedActionKeyRef.current) return;
    lastObservedActionKeyRef.current = actionKey;

    if (!hasObservedActionStreamRef.current) {
      hasObservedActionStreamRef.current = true;
      lastObservedActionCountRef.current = phaseActions.length;
      return;
    }

    const previousCount = lastObservedActionCountRef.current > phaseActions.length ? 0 : lastObservedActionCountRef.current;
    const newActivityActions = phaseActions.slice(previousCount);
    lastObservedActionCountRef.current = phaseActions.length;

    const toneByType: Record<string, ActivityTone> = {
      tax: 'amber',
      pay_tax: 'emerald',
      block_tax: 'cyan',
      tax_collected: 'emerald',
      insurance: 'cyan',
      bribe: 'amber',
      lawsuit: 'rose',
      steal: 'rose',
      steal_confirm: 'rose',
      accept_steal: 'emerald',
      invest: 'emerald',
      call_bluff: 'rose',
      ignore_block: 'cyan',
      ignore_blocks: 'cyan',
      ignore_invest: 'cyan',
      ignore_insurance: 'cyan',
      ignore_lawsuit: 'cyan',
      chicken_out: 'amber',
      duel_start: 'fuchsia',
      duel_card: 'fuchsia',
      duel_result: 'fuchsia',
      game_finished: 'emerald',
    };
    const soundByType: Record<string, () => void> = {
      tax: sfx.playCardPlay,
      pay_tax: sfx.playMoneyChange,
      block_tax: sfx.playNotification,
      tax_collected: sfx.playMoneyChange,
      insurance: sfx.playMoneyChange,
      bribe: sfx.playMoneyChange,
      lawsuit: sfx.playCardPlay,
      steal: sfx.playCardPlay,
      steal_confirm: sfx.playNotification,
      accept_steal: sfx.playNotification,
      invest: sfx.playMoneyChange,
      call_bluff: sfx.playBluffCall,
      ignore_block: sfx.playNotification,
      ignore_blocks: sfx.playNotification,
      ignore_invest: sfx.playNotification,
      ignore_insurance: sfx.playNotification,
      ignore_lawsuit: sfx.playNotification,
      chicken_out: sfx.playMoneyChange,
      duel_start: sfx.playDuelStart,
      duel_card: sfx.playNotification,
      duel_result: sfx.playNotification,
      game_finished: sfx.playGameOver,
    };
    const titleByType: Record<string, string> = {
      tax: 'Tax claim',
      pay_tax: 'Tax paid',
      block_tax: 'Tax blocked',
      tax_collected: 'Tax collected',
      insurance: 'Insurance secured',
      bribe: 'Bribe played',
      lawsuit: 'Lawsuit filed',
      steal: 'Steal attempted',
      steal_confirm: 'Cards chosen',
      accept_steal: 'Steal accepted',
      invest: 'Bet placed',
      call_bluff: 'Bluff called',
      ignore_block: 'Block ignored',
      ignore_blocks: 'Blocks ignored',
      ignore_invest: 'Investment allowed',
      ignore_insurance: 'Insurance allowed',
      ignore_lawsuit: 'Lawsuit accepted',
      chicken_out: 'Passed',
      duel_start: 'Duel started',
      duel_card: 'Duel card played',
      duel_result: 'Duel result',
      game_finished: 'Game finished',
    };

    const cues: ActivityCue[] = [];
    newActivityActions.forEach((activityAction: any, index: number) => {
      const isOwnAction = !!activityAction.playerId && activityAction.playerId === currentPlayer?.id;
      if (isOwnAction || activityAction.type === 'call_bluff_lock') return;
      const actorName = activityAction.playerId
        ? players.find((player) => player.id === activityAction.playerId)?.player_name || 'Another player'
        : 'Game';
      soundByType[activityAction.type]?.();
      const cueId = `${Date.now()}-${previousCount + index}:${activityAction.type}:${activityAction.playerId ?? ''}:${activityAction.ts ?? activityAction.timestamp ?? ''}`;
      cues.push({
        id: cueId,
        title: titleByType[activityAction.type] || 'Activity',
        message: `${actorName} ${getActionSummary(activityAction)}`,
        tone: toneByType[activityAction.type] || 'cyan'
      });
      window.setTimeout(() => {
        setActivityCues((current) => current.filter((item) => item.id !== cueId));
      }, 4200);
    });
    if (cues.length > 0) {
      setActivityCues((current) => [...cues.reverse(), ...current].slice(0, 3));
    }
  }, [phaseActions, currentPlayer?.id, players]);

  // Auto-process steal card selection after last action changes
  useEffect(() => {
    const phaseActions = gameRoom?.current_phase?.actions || [];
    const lastAction = phaseActions[phaseActions.length - 1];
    const actionKey = lastAction
      ? `${phaseActions.length - 1}:${lastAction.type}:${lastAction.playerId ?? ''}:${lastAction.targetPlayerId ?? ''}:${lastAction.targetId ?? ''}:${(lastAction.targetIds || []).join('|')}:${lastAction.context ?? ''}:${String(lastAction.wasCorrect ?? '')}:${lastAction.thiefId ?? ''}:${lastAction.timestamp ?? lastAction.ts ?? ''}`
      : '';
    if (!lastAction || actionKey === lastProcessedActionKey) return;

    // Wrong bluff call on steal → thief picks cards
    if (lastAction.type === 'call_bluff' && lastAction.context === 'steal' && lastAction.wasCorrect === false) {
      const stealAction = [...phaseActions].reverse().find((action: any) =>
        action.type === 'steal' && action.playerId === lastAction.targetPlayerId &&
        (action.targetIds || [action.targetId]).includes(lastAction.playerId)
      );
      if (stealAction && currentPlayer?.id === lastAction.targetPlayerId) {
        const targetIds = stealAction.targetIds || [stealAction.targetId];
        const targets = players.filter((player) => targetIds.includes(player.id));
        if (targets.length > 0) {
          setLastProcessedActionKey(actionKey);
          setStealTargetPlayer(targetIds[0]); setStealTargetIds(targetIds); setStealClaimedCard('7');
          const allCards = [...(currentPlayer?.cards || []), ...targets.flatMap((target) => target.cards)];
          setAvailableCards(allCards); setSelectedCardIndices([]); setShowCardSelection(true);
        }
      }
    }

    // Correct bluff call on steal → no card selection
    if (lastAction.type === 'call_bluff' && lastAction.context === 'steal' && lastAction.wasCorrect === true) {
      setLastProcessedActionKey(actionKey);
      setStealTargetPlayer(null); setStealTargetIds([]); setStealClaimedCard(null); setShowCardSelection(false);
    }

    // Accept steal → thief picks cards
    if (lastAction.type === 'accept_steal' && lastAction.thiefId === currentPlayer?.id) {
      const stealAction = [...phaseActions].reverse().find(
        (a: any) => a.type === 'steal' && a.playerId === lastAction.thiefId &&
          (a.targetIds || [a.targetId]).includes(lastAction.playerId)
      );
      if (stealAction) {
        const targetIds = stealAction.targetIds || [stealAction.targetId];
        const afterSteal = phaseActions.slice(phaseActions.findIndex((entry: any) => entry === stealAction) + 1);
        const acceptedTargets = new Set(afterSteal.filter((entry: any) => entry.type === 'accept_steal' && (entry.thiefId === stealAction.playerId || !entry.thiefId)).map((entry: any) => entry.playerId));
        const allAccepted = targetIds.every((targetId: string) => acceptedTargets.has(targetId));
        const targets = players.filter((player) => targetIds.includes(player.id));
        if (targets.length > 0 && (targetIds.length === 1 || allAccepted)) {
          setLastProcessedActionKey(actionKey);
          setStealTargetPlayer(targetIds[0]); setStealTargetIds(targetIds); setStealClaimedCard('7');
          const allCards = [...(currentPlayer?.cards || []), ...targets.flatMap((target) => target.cards)];
          setAvailableCards(allCards); setSelectedCardIndices([]); setShowCardSelection(true);
        }
      }
    }
  }, [gameRoom?.current_phase?.actions, currentPlayer?.id, currentPlayer?.cards, players, lastProcessedActionKey]);

  const handleClaimCard = (card: CardType) => {
    if (!isMyTurn || currentPhase === 'duel') return;
    if (showTaxResponse || canCallBluff) return;
    setClaimedCard(card); setClaimCount(1); setSelectedTargetIds([]); setInvestAmount(100); setSecondaryInvestAmount(100); setShowActionModal(true);
  };

  const toggleTargetSelection = (playerId: string, limit: number) => {
    if (limit === 0 || !playerId) { setSelectedTargetIds([]); return; }
    setSelectedTargetIds((current) => {
      if (current.includes(playerId)) return current.filter((id) => id !== playerId);
      if (current.length >= limit) return current;
      return [...current, playerId];
    });
  };

  const handleCardSelection = (idx: number) => {
    setSelectedCardIndices((current) => {
      if (current.includes(idx)) return current.filter(i => i !== idx);
      if (current.length < 2) return [...current, idx];
      return current;
    });
  };

  const confirmCardSelection = () => {
    if (selectedCardIndices.length === 2 && stealTargetIds.length > 0 && stealClaimedCard) {
      const chosenCards = selectedCardIndices.map(i => availableCards[i]);
      handleGameAction({ type: 'steal_confirm', playerId: currentPlayer?.id, claimedCard: stealClaimedCard, targetId: stealTargetPlayer ?? stealTargetIds[0], targetIds: stealTargetIds, selectedCards: chosenCards });
      setShowCardSelection(false); setShowActionModal(false); setClaimedCard(null); setSelectedTargetIds([]); setSelectedCardIndices([]); setAvailableCards([]); setStealTargetPlayer(null); setStealTargetIds([]); setStealClaimedCard(null);
    }
  };

  const handleAction = (type: string) => {
    if (!claimedCard) return;
    const action: any = { type, playerId: currentPlayer?.id, claimedCard, claimCount, timestamp: Date.now() };
    switch (type) {
      case 'tax':
        if (claimedCard === 'K') { action.amount = claimCount === 2 ? 50 : 25; handleGameAction(action); }
        break;
      case 'insurance':
        if (claimedCard === '4' && getUninsuredMoney(currentPlayer || {} as Player) >= (claimCount === 2 ? FIXED_INSURANCE_AMOUNT * 2 : FIXED_INSURANCE_AMOUNT)) { action.amount = claimCount === 2 ? FIXED_INSURANCE_AMOUNT * 2 : FIXED_INSURANCE_AMOUNT; handleGameAction(action); }
        break;
      case 'bribe':
        if (claimedCard === 'Q') {
          const cost = claimCount === 2 ? 50 : 25;
          const selectedPlayers = players.filter((player) => selectedTargetIds.includes(player.id));
          const hasValidSelection = claimCount === 2
            ? ((selectedTargetIds.length === 1 && (selectedPlayers[0]?.insurance_amount || 0) >= 200) || (selectedTargetIds.length === 2 && selectedPlayers.length === 2 && selectedPlayers.every((player) => (player.insurance_amount || 0) >= 100)))
            : (selectedTargetIds.length === 1 && selectedPlayers.length === 1 && (selectedPlayers[0]?.insurance_amount || 0) >= 100);
          if (!hasValidSelection || getUninsuredMoney(currentPlayer || {} as Player) < cost) return;
          action.targetIds = selectedTargetIds; action.targetId = selectedTargetIds[0]; action.cost = cost; handleGameAction(action);
        }
        break;
      case 'lawsuit':
        if (claimedCard === 'A') {
          const cost = claimCount === 2 ? 50 : 25;
          const selectedPlayers = players.filter((player) => selectedTargetIds.includes(player.id));
          const hasValidSelection = claimCount === 2
            ? ((selectedTargetIds.length === 1 && selectedPlayers.length === 1) || (selectedTargetIds.length === 2 && selectedPlayers.length === 2))
            : (selectedTargetIds.length === 1 && selectedPlayers.length === 1);
          if (!hasValidSelection || getUninsuredMoney(currentPlayer || {} as Player) < cost) return;
          const allTargetsValid = selectedTargetIds.every((playerId) => { const target = players.find((player) => player.id === playerId); const vulnerable = target ? Math.max(getUninsuredMoney(target), 0) : 0; return vulnerable > 0; });
          if (!allTargetsValid) return;
          action.targetIds = selectedTargetIds; action.targetId = selectedTargetIds[0]; action.cost = cost; handleGameAction(action);
        }
        break;
      case 'steal':
        if (claimedCard === '7' && selectedTargetIds.length === claimCount) { handleGameAction({ type: 'steal', playerId: currentPlayer?.id, claimedCard, claimCount, targetId: selectedTargetIds[0], targetIds: selectedTargetIds }); }
        break;
      case 'invest': {
        if (claimedCard === 'J' && selectedTargetIds.length >= 1 && selectedTargetIds.length <= claimCount && selectedTargetIds.every((targetId) => upcomingDuelistIds.has(targetId))) {
          const normalizedPrimaryBet = Math.max(Math.floor(investAmount || 0), 0);
          const normalizedSecondaryBet = claimCount === 2 ? Math.max(Math.floor(secondaryInvestAmount || 0), 0) : 0;
          const investments = selectedTargetIds.length === 1 && claimCount === 2
            ? [{ targetId: selectedTargetIds[0], amount: normalizedPrimaryBet }, { targetId: selectedTargetIds[0], amount: normalizedSecondaryBet }]
            : selectedTargetIds.map((targetId, index) => ({ targetId, amount: index === 0 ? normalizedPrimaryBet : normalizedSecondaryBet }));
          const totalBetAmount = investments.reduce((sum, inv) => sum + inv.amount, 0);
          if (investments.some((inv) => inv.amount <= 0) || totalBetAmount > maxBetAmount) return;
          action.investments = investments; action.amount = totalBetAmount; action.targetId = selectedTargetIds[0]; action.targetIds = selectedTargetIds; handleGameAction(action);
        }
        break;
      }
      case 'rearrange_fixtures':
        if (claimedCard === 'Q' && selectedTargetIds.length === 2 && getUninsuredMoney(currentPlayer || {} as Player) >= (claimCount === 2 ? 50 : 25)) {
          action.targetIds = [...selectedTargetIds]; action.targetId = selectedTargetIds[0]; handleGameAction(action);
        }
        break;
      case 'chicken_out':
        handleGameAction({ type: 'chicken_out', playerId: currentPlayer?.id }); break;
    }
    setShowActionModal(false); setClaimedCard(null); setSelectedTargetIds([]); setInvestAmount(100); setSecondaryInvestAmount(100); setPendingAction(null);
  };

  const handleBlockTaxEvt = (blockClaimCount: 1 | 2 = 1) => {
    const target = callBluffContextAction;
    if (!target) return;
    const charge = target.charges?.[currentPlayer?.id || ''] || target.amount || 0;
    const blockedAmount = (target.claimCount || 1) === 2 && blockClaimCount === 1 ? Math.ceil(charge / 2) : charge;
    const amountPaid = Math.max(charge - blockedAmount, 0);
    handleGameAction({ type: 'block_tax', playerId: currentPlayer?.id, taxerId: target.playerId, claimedCard: 'K', claimCount: blockClaimCount, blockedAmount, amountPaid });
  };

  const handlePayTaxEvt = () => {
    const target = callBluffContextAction;
    if (!target) return;
    const charge = target.charges?.[currentPlayer?.id || ''] || 0;
    const available = Math.max(0, getUninsuredMoney(currentPlayer || {} as Player));
    handleGameAction({ type: 'pay_tax', playerId: currentPlayer?.id, taxerId: target.playerId, amount: Math.min(charge, available) });
  };

  const handleAcceptStealEvt = () => {
    const target = callBluffContextAction;
    if (!target) return;
    handleGameAction({ type: 'accept_steal', playerId: currentPlayer?.id, thiefId: target.playerId });
  };

  const handleIgnoreInvestEvt = () => handleGameAction({ type: 'ignore_invest', playerId: currentPlayer?.id });
  const handleIgnoreInsuranceEvt = () => handleGameAction({ type: 'ignore_insurance', playerId: currentPlayer?.id });
  const handleIgnoreLawsuitEvt = () => handleGameAction({ type: 'ignore_lawsuit', playerId: currentPlayer?.id });

  const handleCallBluffFn = () => {
    const target = callBluffContextAction || pendingAction;
    if (!target) return;
    if (bluffAlreadyCalledNotice) {
      setShowBluffModal(false);
      setPendingAction(null);
      return;
    }
    handleGameAction({ type: 'call_bluff', playerId: currentPlayer?.id, targetPlayerId: target.playerId, claimedCard: target.claimedCard, claimedCount: target.claimCount || 1, context: target.type, taxerId: target.type === 'block_tax' ? target.taxerId : target.type === 'tax' ? target.playerId : undefined, blockedAmount: target.type === 'block_tax' ? target.blockedAmount : undefined });
    setShowBluffModal(false); setPendingAction(null);
  };

  const handleDuelCardSelect = (card: CardType) => {
    if (currentPhase !== 'duel') return;
    const pairs = gameRoom?.current_phase?.duel_pairs || [];
    const isInPair = pairs.some((pair: string[]) => pair.includes(currentPlayer?.id || ''));
    if (!isInPair || duelCardConfirmed) return;
    setSelectedDuelCard(card);
  };

  const handleDuelCardConfirm = () => {
    if (!selectedDuelCard) return;
    handleGameAction({ type: 'duel_card', playerId: currentPlayer?.id, card: selectedDuelCard });
    setDuelCardConfirmed(true);
  };

  useEffect(() => {
    if (currentPhase !== 'duel') { setSelectedDuelCard(null); setDuelCardConfirmed(false); return; }
    setSelectedDuelCard(null); setDuelCardConfirmed(false);
  }, [currentPhase, gameRoom?.current_phase?.duel_round_index]);

  const handleExit = () => setShowExitModal(true);
  const handleConfirmExit = () => { setShowExitModal(false); window.location.reload(); };
  const handleSignOut = async () => {
    await supabase.auth.signOut({ scope: 'local' });
  };
  const closeDialog = () => setActiveDialog(null);
  const closeBluffResultDialog = () => setBluffResultDialog(null);
  const closeDuelResultDialog = () => setDuelResultDialog(null);

  const getPhaseDisplay = () => {
    const roundNumber = gameRoom?.current_phase?.round ?? ((gameRoom?.current_phase?.duel_round_index ?? 0) + 1);
    switch (currentPhase) {
      case 'transaction_1': return `ROUND ${roundNumber} - TRANSACTION 1`;
      case 'transaction_2': return `ROUND ${roundNumber} - TRANSACTION 2`;
      case 'duel': {
        const pairs = gameRoom?.current_phase?.duel_pairs || [];
        const roundIdx = (gameRoom?.current_phase?.duel_round_index ?? 0) + 1;
        const totalRounds = gameRoom?.current_phase?.duel_schedule?.length || (players.length - 1);
        const myPair = pairs.find((p: string[]) => p.includes(currentPlayer?.id || ''));
        const opponentId = myPair ? (myPair[0] === currentPlayer?.id ? myPair[1] : myPair[0]) : null;
        const opponent = players.find(p => p.id === opponentId);
        const prefix = gameRoom?.current_phase?.tiebreaker ? 'TIE-BREAKER DUEL' : 'DUEL PHASE';
        return opponent ? `${prefix} R${roundIdx}/${totalRounds} - vs ${opponent.player_name}` : `${prefix} R${roundIdx}/${totalRounds}`;
      }
      case 'finished': return 'GAME OVER';
      default: return 'GAME';
    }
  };

  const phaseAny = gameRoom?.current_phase as any;
  const winnerPlayerName = currentPhase === 'finished' && phaseAny?.winner ? players.find(p => p.id === phaseAny.winner)?.player_name ?? null : null;

  const getActionPhaseLabel = (action: any) => {
    if (action?.type === 'game_finished') return 'GAME END';
    const duelTypes = new Set(['duel_start', 'duel_card', 'duel_result']);
    if (duelTypes.has(action?.type)) return 'DUEL';
    if (gameRoom?.status === 'transaction_2') return 'TRANSACTION 2';
    return 'TRANSACTION 1';
  };

  const getActionSummary = (action: any) => {
    if (!action) return 'No action';
    if (action.type === 'game_finished') { const winner = action.winnerName || winnerPlayerName || 'No Winner'; return `Winner: ${winner}${typeof action.winnerMoney === 'number' ? ` with $${action.winnerMoney}` : ''}`; }
    if (action.type === 'tax') return `claimed ${CARD_RULES.K.name} and collected $${action.amount ?? 0} tax ($${action.taxPerPlayer ?? 25}/player)`;
    if (action.type === 'insurance') return `claimed ${CARD_RULES['4'].name} and insured $${action.amount ?? 100}`;
    if (action.type === 'bribe') return `claimed ${CARD_RULES.Q.name} against ${action.targetPlayerName || 'a player'}`;
    if (action.type === 'lawsuit') return `claimed ${CARD_RULES.A.name} against ${action.targetPlayerName || 'a player'}`;
    if (action.type === 'steal') {
      const targetNames = (action.targetIds || [action.targetId]).map((targetId: string) => players.find((p) => p.id === targetId)?.player_name || 'a player').join(', ');
      return `claimed ${CARD_RULES['7'].name} against ${targetNames}`;
    }
    if (action.type === 'invest') {
      const betSummary = Array.isArray(action.investments) && action.investments.length > 0
        ? action.investments.map((investment: any) => `${players.find((p) => p.id === investment.targetId)?.player_name || 'a duelist'} ($${investment.amount})`).join(', ')
        : `${players.find((p) => p.id === action.targetId)?.player_name || 'a duelist'} ($${action.amount ?? 0})`;
      return `claimed ${CARD_RULES.J.name} and bet on ${betSummary}`;
    }
    if (action.type === 'chicken_out') return 'took a free pass for $25';
    if (action.type === 'duel_result') { const winner = action.winnerName || 'DRAW'; const loser = action.loserName || 'No Loser'; const investorBonus = (action.investmentBonus ?? 0) > 0 ? ` | Investors +$${action.investmentBonus}` : ''; return `${winner} defeated ${loser}${investorBonus}`; }
    if (action.type === 'duel_start') return `Duel round ${(action.roundIndex ?? 0) + 1} started`;
    if (action.type === 'call_bluff') {
      const targetName = players.find(p => p.id === action.targetPlayerId)?.player_name || 'a player';
      const callerName = players.find(p => p.id === action.playerId)?.player_name || 'Someone';
      if (action.wasCorrect) {
        const penText = action.penaltyMultiplier === 2 ? '$200/2 cards' : '$100/1 card';
        return `${callerName} correctly called ${targetName}'s bluff! ${targetName} pays ${penText}`;
      }
      return `${callerName} wrongly called ${targetName}'s bluff and pays $100`;
    }
    if (action.type === 'steal_confirm') return `kept cards from ${action.targetPlayerName || 'a player'}`;
    return String(action.type || '').split('_').join(' ');
  };

  // Derived: which card info to pass to ActionModal
  const currentCardInfo = claimedCard ? CARDS[claimedCard] : null;
  const currentCardRule = claimedCard ? CARD_RULES[claimedCard] : null;

  // ── Render ──
  if (authLoading) {
    return <div className="game-shell flex min-h-screen items-center justify-center text-sm uppercase tracking-[0.2em] text-cyan-200">Loading account...</div>;
  }

  if (!user) return <AuthScreen />;

  if (isPasswordRecovery) {
    return <PasswordRecoveryScreen onComplete={() => setIsPasswordRecovery(false)} />;
  }

  if (appState === 'lobby') {
    const defaultName = profile?.display_name || String(user.user_metadata?.display_name || user.email?.split('@')[0] || 'Player');
    return <GameLobby onCreateGame={handleCreateGame} onJoinGame={handleJoinGame} joinError={joinError} onClearJoinError={handleClearJoinError} defaultPlayerName={defaultName} userEmail={user.email || ''} stats={userStats} history={gameHistory} accountLoading={accountLoading} onRefreshAccount={loadAccountData} onSignOut={handleSignOut} />;
  }

  if (appState === 'waiting') {
    if (!gameRoom || !currentPlayer) return <div className="p-6 text-white">Loading room...</div>;
    return <WaitingRoom roomCode={gameRoom.code} players={players} isHost={currentPlayer.id === gameRoom.host_id} onStartGame={handleStartGame} currentPlayerId={currentPlayer.id} />;
  }

  // Playing state
  if (!gameRoom || !currentPlayer) return <div className="p-6 text-white">Loading game...</div>;

  return (
    <div className="h-[100dvh] m-0 p-0 bg-gray-900 text-white">
      <div className="game-shell h-[100dvh] overflow-hidden flex flex-col m-0 p-0">

        {/* Left Sidebar - collapsed strip always visible */}
        <aside className="flex fixed left-0 top-0 h-full w-12 bg-slate-900/60 backdrop-blur-2xl border-r border-slate-800/30 flex-col z-40 items-center pt-4 shadow-[10px_0_30px_rgba(0,0,0,0.5)]">
          <button onClick={() => setLeftSidebarOpen(true)} className="p-2 rounded-lg hover:bg-slate-700/60 text-cyan-300 transition-all" title="Expand Sidebar">
            <ChevronRight className="w-4 h-4" />
          </button>
          <div className="flex-1 flex items-center justify-center">
            <div className="flex flex-col items-center gap-3 text-slate-500">
              <Trophy className="w-4 h-4" />
              <Shield className="w-4 h-4" />
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
        </aside>

        {/* Left Sidebar - expanded (desktop only) */}
        {leftSidebarOpen && (
          <aside className="hidden xl:flex fixed left-0 top-0 h-full w-80 bg-slate-900/40 backdrop-blur-2xl border-r border-slate-800/30 flex-col z-40 shadow-[10px_0_30px_rgba(0,0,0,0.5)]">
            <div className="flex items-center justify-between p-4 border-b border-slate-700/30">
              <div className="text-sm font-bold text-cyan-300">Game Info</div>
              <button onClick={() => setLeftSidebarOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-700/60 text-cyan-300 transition-all shrink-0" title="Collapse Sidebar">
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              <DuelFixturesPanel
                fixtureRounds={fixtureRounds}
                currentDuelRoundIndex={currentDuelRoundIndex}
                playerById={playerById}
                resolvedPairKeys={resolvedPairKeys}
                room={gameRoom}
                latestDuelResult={latestDuelResult}
                phaseActions={phaseActions}
              />
              <InsurancePanel players={players} insuredTotal={insuredTotal} />
              <BettingPanel
                bettingSlots={bettingSlots}
                totalOpenBets={totalOpenBets}
                upcomingDuelistIds={upcomingDuelistIds}
                playerById={playerById}
                upcomingDuelists={upcomingDuelists}
              />
            </div>
          </aside>
        )}

        {activityCues.length > 0 && (
          <div className={`pointer-events-none fixed top-[74px] left-1/2 -translate-x-1/2 z-[45] w-[min(92vw,420px)] space-y-2 ${leftSidebarOpen ? 'xl:ml-40' : ''} ${rightSidebarOpen ? 'xl:-mr-40' : ''}`}>
            {activityCues.map((cue) => {
              const toneClass =
                cue.tone === 'rose' ? 'border-rose-300/45 bg-rose-500/15 shadow-[0_0_28px_rgba(244,63,94,0.22)]' :
                cue.tone === 'emerald' ? 'border-emerald-300/45 bg-emerald-500/15 shadow-[0_0_28px_rgba(16,185,129,0.2)]' :
                cue.tone === 'amber' ? 'border-amber-300/45 bg-amber-500/15 shadow-[0_0_28px_rgba(245,158,11,0.2)]' :
                cue.tone === 'fuchsia' ? 'border-fuchsia-300/45 bg-fuchsia-500/15 shadow-[0_0_28px_rgba(217,70,239,0.2)]' :
                'border-cyan-300/45 bg-cyan-500/15 shadow-[0_0_28px_rgba(34,211,238,0.2)]';
              const dotClass =
                cue.tone === 'rose' ? 'bg-rose-300 shadow-[0_0_10px_rgba(244,63,94,0.8)]' :
                cue.tone === 'emerald' ? 'bg-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.8)]' :
                cue.tone === 'amber' ? 'bg-amber-300 shadow-[0_0_10px_rgba(245,158,11,0.8)]' :
                cue.tone === 'fuchsia' ? 'bg-fuchsia-300 shadow-[0_0_10px_rgba(217,70,239,0.8)]' :
                'bg-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.8)]';
              return (
                <div key={cue.id} className={`rounded-xl border ${toneClass} backdrop-blur-xl px-3 py-2`}>
                  <div className="flex items-start gap-2">
                    <div className={`mt-1 h-2 w-2 rounded-full ${dotClass} animate-pulse shrink-0`} />
                    <div className="min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-[0.14em] text-white/85">{cue.title}</p>
                      <p className="text-xs sm:text-sm font-semibold leading-snug text-slate-100 truncate">{cue.message}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Main Content */}
        <div className={`h-full w-full pt-[52px] sm:pt-[56px] pb-[136px] sm:pb-[144px] md:pb-[156px] lg:pb-[164px] ${leftSidebarOpen ? 'xl:pl-80' : 'pl-12'} ${rightSidebarOpen ? 'xl:pr-80' : 'pr-12'} overflow-y-auto overflow-x-hidden flex flex-col`}>
          {/* Game Header */}
          <GameHeader
            room={gameRoom}
            currentPlayer={currentPlayer}
            isMyTurn={isMyTurn}
            headerTurnLabel={headerTurnLabel}
            getPhaseDisplay={getPhaseDisplay}
            winnerPlayerName={winnerPlayerName}
            currentPhase={currentPhase}
            leftSidebarOpen={leftSidebarOpen}
            rightSidebarOpen={rightSidebarOpen}
            onExit={handleExit}
          />

          <div className="px-2 sm:px-3 md:px-5 flex-1 flex flex-col">
          <div className="h-4" />

          <div className={`mb-2 ${leftSidebarOpen ? 'xl:hidden' : 'xl:block'}`}>
            <DuelFixturesPanel
              fixtureRounds={fixtureRounds}
              currentDuelRoundIndex={currentDuelRoundIndex}
              playerById={playerById}
              resolvedPairKeys={resolvedPairKeys}
              room={gameRoom}
              latestDuelResult={latestDuelResult}
              phaseActions={phaseActions}
            />
          </div>

          {/* Player Status Bar */}
          <div className="mb-2 bg-slate-900/40 backdrop-blur border border-slate-700/30 rounded-lg py-1 px-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 shrink-0 min-w-0">
              <span className="text-[9px] font-black uppercase tracking-[0.12em] text-slate-400 shrink-0">{currentPhase === 'duel' ? '⚔️' : '🎯'}</span>
              <span className="text-[10px] font-bold text-white truncate">
                {currentPhase === 'finished' ? 'Game Over'
                  : currentPhase === 'duel' ? 'Duel Phase'
                  : isMyTurn ? 'Your Turn'
                  : `${currentTurnPlayer?.player_name || 'Waiting'}'s Turn`}
              </span>
            </div>
            <PlayerStatusBar
              players={players}
              currentPlayer={currentPlayer}
              currentPhase={currentPhase}
              isMyTurn={isMyTurn}
              currentTurnPlayer={currentTurnPlayer}
              phaseActions={phaseActions}
              duelPairs={gameRoom?.current_phase?.duel_pairs || []}
            />
          </div>

          {/* Bluff/Action Banner */}
          <BluffBanner
            room={gameRoom}
            players={players}
            currentPlayer={currentPlayer}
            phaseActions={phaseActions}
            callBluffContextAction={callBluffContextAction}
            bluffAlreadyCalledNotice={bluffAlreadyCalledNotice}
            pendingBlocks={pendingBlocks}
            pendingTaxBlocks={pendingTaxBlocks}
            lastTaxAction={lastTaxAction}
            lastTaxIndex={lastTaxIndex}
            currentPhase={currentPhase}
            hasRespondedToLastTax={hasRespondedToLastTax}
            timerDuration={callBluffContextAction ? (['insurance', 'invest'].includes(callBluffContextAction.type) ? 5 : 30) : 0}
            onAction={handleGameAction}
            onShowBluffModal={() => { setPendingAction(callBluffContextAction); setShowBluffModal(true); }}
          />

          {/* Poker Table */}
          <PokerTable
            activePlayers={activePlayers}
            currentPlayer={currentPlayer}
            players={players}
            viewportWidth={viewportWidth}
            room={gameRoom}
            currentPhase={currentPhase}
            unresolvedInvestments={unresolvedInvestments}
          />
        </div>

        {/* Game Log Sidebar */}
        <GameLogSidebar
          phaseActions={phaseActions}
          players={players}
          room={gameRoom}
          getActionPhaseLabel={getActionPhaseLabel}
          getActionSummary={getActionSummary}
          collapsed={!rightSidebarOpen}
          onToggle={() => setRightSidebarOpen((prev) => !prev)}
        />

        </div>
        {/* Hand Panel (bottom fixed) */}
        <HandPanel
          currentPlayer={currentPlayer}
          handCardsToShow={handCardsToShow}
          claimedCard={claimedCard}
          handMode={handMode}
          isHandCollapsed={isHandCollapsed}
          isMyTurn={isMyTurn}
          canUseHandActions={canUseHandActions}
          canCallBluff={canCallBluff}
          currentPhase={currentPhase}
          currentTurnPlayer={currentTurnPlayer}
          room={gameRoom}
          selectedDuelCard={selectedDuelCard}
          duelCardConfirmed={duelCardConfirmed}
          viewportWidth={viewportWidth}
          headerTurnLabel={headerTurnLabel}
          leftSidebarOpen={leftSidebarOpen}
          rightSidebarOpen={rightSidebarOpen}
          onToggleCollapse={() => setIsHandCollapsed((prev) => !prev)}
          onSetHandMode={setHandMode}
          onClaimCard={handleClaimCard}
          onDuelCardSelect={handleDuelCardSelect}
          onDuelCardConfirm={handleDuelCardConfirm}
          onShowBluffModal={() => {
            setPendingAction(callBluffContextAction);
            setShowBluffModal(true);
          }}
          onChickenOut={() => handleGameAction({ type: 'chicken_out', playerId: currentPlayer.id })}
        />
      </div>

      {/* Action Modal */}
      <ActionModal
        show={showActionModal}
        claimedCard={claimedCard}
        cardInfo={currentCardInfo}
        cardRule={currentCardRule}
        claimCount={claimCount}
        canDoubleClaim={canDoubleClaim}
        selectedTargetIds={selectedTargetIds}
        activePlayers={activePlayers}
        currentPlayer={currentPlayer}
        players={players}
        upcomingDuelists={upcomingDuelists}
        upcomingDuelistIds={upcomingDuelistIds}
        maxBetAmount={maxBetAmount}
        investAmount={investAmount}
        secondaryInvestAmount={secondaryInvestAmount}
        room={gameRoom}
        onSetClaimCount={(count) => { setClaimCount(count); setSelectedTargetIds([]); }}
        onToggleTarget={toggleTargetSelection}
        onInvestAmountChange={setInvestAmount}
        onSecondaryInvestAmountChange={setSecondaryInvestAmount}
        onAction={handleAction}
        onClose={() => { setShowActionModal(false); setClaimedCard(null); setSelectedTargetIds([]); }}
      />

      {/* Card Selection Modal (Steal) */}
      <StealCardModal
        show={showCardSelection}
        availableCards={availableCards}
        selectedCardIndices={selectedCardIndices}
        onSelectCard={handleCardSelection}
        onConfirm={confirmCardSelection}
      />

      {/* Card Loss Modal */}
      <CardLossModal
        show={showCardLossSelection}
        currentPlayer={currentPlayer}
        cardLossContext={cardLossContext}
        onCancel={() => { setShowCardLossSelection(false); setCardLossContext(null); }}
      />

      {/* Exit Modal */}
      <ExitModal
        show={showExitModal}
        onConfirmExit={handleConfirmExit}
        onCancel={() => setShowExitModal(false)}
      />

      {/* Bluff Confirm Modal */}
      <BluffConfirmModal
        show={showBluffModal}
        pendingAction={pendingAction}
        callBluffContextAction={callBluffContextAction}
        players={players}
        onCallBluff={handleCallBluffFn}
        onCancel={() => { setShowBluffModal(false); setPendingAction(null); }}
      />

      {/* Generic Dialog */}
      {activeDialog && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-cyan-300/35 bg-gradient-to-br from-slate-900/95 to-slate-950 shadow-[0_20px_60px_rgba(0,0,0,0.6)] overflow-hidden">
            <div className="px-5 py-4 border-b border-cyan-300/20 bg-gradient-to-r from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10">
              <h2 className="text-lg font-black tracking-[0.08em] uppercase text-cyan-100">{activeDialog.title}</h2>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-200 leading-relaxed">{activeDialog.message}</p>
              {(activeDialog.targetPlayer || typeof activeDialog.amount === 'number') && (
                <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 space-y-1">
                  {activeDialog.targetPlayer && <p className="text-xs uppercase tracking-[0.12em] text-slate-400">Target: <span className="text-cyan-100 font-bold normal-case tracking-normal">{activeDialog.targetPlayer}</span></p>}
                  {typeof activeDialog.amount === 'number' && <p className="text-sm font-black text-emerald-300">Amount: ${activeDialog.amount}</p>}
                </div>
              )}
              <div className="flex justify-end">
                <button onClick={closeDialog} className="px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black border border-cyan-200/40 shadow-[0_8px_24px_rgba(59,130,246,0.35)] transition-all">Continue</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bluff Result Dialog */}
      {bluffResultDialog && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-rose-300/35 bg-gradient-to-br from-slate-900/95 to-slate-950 shadow-[0_20px_60px_rgba(0,0,0,0.6)] overflow-hidden">
            <div className="px-5 py-4 border-b border-rose-300/20 bg-gradient-to-r from-rose-500/10 via-red-500/10 to-fuchsia-500/10">
              <h2 className="text-lg font-black tracking-[0.08em] uppercase text-rose-100">Bluff Result</h2>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm text-slate-200 leading-relaxed">
                {bluffResultDialog.wasCorrect ? `${bluffResultDialog.callerName} correctly called ${bluffResultDialog.blufferName}'s bluff.` : `${bluffResultDialog.callerName} was wrong to call ${bluffResultDialog.blufferName}'s bluff.`}
              </p>
              <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 space-y-1">
                <p className="text-xs uppercase tracking-[0.12em] text-slate-400">Penalty on</p>
                <p className="text-sm font-black text-white">{bluffResultDialog.loserName}</p>
                <p className="text-xs text-slate-300">{bluffResultDialog.lostMoney ? 'Lost $100 to the bank.' : bluffResultDialog.lostCard ? 'Lost a card instead of paying.' : 'No penalty applied.'}</p>
              </div>
              <div className="flex justify-end">
                <button onClick={closeBluffResultDialog} className="px-4 py-2 rounded-lg bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-400 hover:to-red-500 text-white font-black border border-rose-200/40 shadow-[0_8px_24px_rgba(239,68,68,0.35)] transition-all">Continue</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Duel Result Dialog */}
      {duelResultDialog && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-cyan-300/35 bg-gradient-to-br from-slate-900/95 to-slate-950 shadow-[0_20px_60px_rgba(0,0,0,0.6)] overflow-hidden">
            <div className="px-5 py-4 border-b border-cyan-300/20 bg-gradient-to-r from-cyan-500/10 via-blue-500/10 to-fuchsia-500/10">
              <h2 className="text-xl font-black tracking-[0.08em] uppercase text-cyan-100">Duel Result</h2>
            </div>
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-emerald-300/30 bg-emerald-500/10 p-3">
                  <p className="text-[10px] uppercase tracking-[0.12em] text-emerald-200 font-black">Winner</p>
                  <p className="text-sm font-bold text-white mt-1">{duelResultDialog.winnerName}</p>
                  <p className="text-xs text-emerald-200/90 mt-1">Card: {duelResultDialog.winnerCard}</p>
                </div>
                <div className="rounded-xl border border-red-300/30 bg-red-500/10 p-3">
                  <p className="text-[10px] uppercase tracking-[0.12em] text-red-200 font-black">Loser</p>
                  <p className="text-sm font-bold text-white mt-1">{duelResultDialog.loserName}</p>
                  <p className="text-xs text-red-200/90 mt-1">Card: {duelResultDialog.loserCard}</p>
                </div>
              </div>
              <div className="rounded-xl border border-cyan-300/25 bg-slate-900/60 p-3 space-y-1">
                <p className="text-sm font-black text-emerald-300">+${duelResultDialog.winnerGained} to winner</p>
                {duelResultDialog.investmentBonus > 0 && <p className="text-xs text-emerald-200">Investors gained ${duelResultDialog.investmentBonus}</p>}
                {duelResultDialog.loserLostInvestment > 0 && <p className="text-xs text-red-200">Loser lost ${duelResultDialog.loserLostInvestment} investments</p>}
              </div>
              <div className="flex justify-end">
                <button onClick={closeDuelResultDialog} className="px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-black border border-cyan-200/40 shadow-[0_8px_24px_rgba(59,130,246,0.35)] transition-all">Continue</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
