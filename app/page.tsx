'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase, AvailableRoom, GameJoinRequest, GameRoom, Player, CardType, CARDS, GameHistory, Profile, UserStats } from '@/src/lib/supabase';
import {
  CARD_RULES,
  canAffordFromTotal,
  countMatchingCards,
  dealCards,
  filterPlayableDuelPairs,
  generateDuelSchedule,
  generateFreshCards,
  generateRoomCode,
  getCurrentDuelPair,
  getPairKey,
  getTransactionTurnAdvance,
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
  getSpendableMoney,
  isDoubleClaimAllowed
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
import GameEndOverlay from '@/src/components/game/GameEndOverlay';
import PlayerStatusBar from '@/src/components/game/PlayerStatusBar';
import { useSoundEffects } from '@/src/hooks/useSoundEffects';
import { ChevronLeft, ChevronRight, Trophy, Shield, TrendingUp } from 'lucide-react';

type AppState = 'lobby' | 'waiting' | 'playing';
type ActivityTone = 'cyan' | 'rose' | 'emerald' | 'amber' | 'fuchsia';
type ActivityCue = { id: string; title: string; message: string; tone: ActivityTone };

const EMPTY_ACTIONS: any[] = [];
const DUEL_ACTION_TYPES = new Set(['duel_start', 'duel_card', 'duel_result']);
const FIXED_INSURANCE_AMOUNT = 100;
const ROOM_HEARTBEAT_INTERVAL_MS = 30_000;
const ROOM_RECONCILE_INTERVAL_MS = 5_000;
const ACTIVE_ROOM_WINDOW_MS = 120_000;
const WAITING_ROOM_LIFETIME_MS = 10 * 60_000;
const dismissedRoomStorageKey = (roomId: string) => `tuff-luck:dismissed-room:${roomId}`;

const arePlayersEqual = (first: Player | null, second: Player | null) => {
  if (first === second) return true;
  if (!first || !second) return false;
  const firstCards = first.cards || [];
  const secondCards = second.cards || [];
  return first.id === second.id
    && first.user_id === second.user_id
    && first.game_room_id === second.game_room_id
    && first.player_name === second.player_name
    && first.player_index === second.player_index
    && first.money === second.money
    && first.is_active === second.is_active
    && first.insurance_amount === second.insurance_amount
    && first.invested_amount === second.invested_amount
    && first.has_one_card_penalty === second.has_one_card_penalty
    && first.created_at === second.created_at
    && firstCards.length === secondCards.length
    && firstCards.every((card, index) => card === secondCards[index]);
};

const arePlayerListsEqual = (first: Player[], second: Player[]) =>
  first === second
  || (first.length === second.length && first.every((player, index) => arePlayersEqual(player, second[index])));

const areRoomsEqual = (first: GameRoom | null, second: GameRoom | null) => {
  if (first === second) return true;
  if (!first || !second) return false;
  return first.id === second.id
    && first.code === second.code
    && first.room_name === second.room_name
    && first.host_id === second.host_id
    && first.status === second.status
    && first.pot === second.pot
    && first.created_at === second.created_at
    && first.updated_at === second.updated_at
    && JSON.stringify(first.current_phase) === JSON.stringify(second.current_phase);
};

async function broadcastRealtimeEvent(topic: string, event: string, payload: Record<string, unknown> = {}): Promise<void> {
  const notificationChannel = supabase.channel(topic);
  try {
    const result = await notificationChannel.httpSend(event, payload, { timeout: 3000 });
    if (!result.success) {
      console.warn(`Could not broadcast ${event}:`, result.error);
    }
  } catch (error) {
    // Database subscriptions remain the durable synchronization path. Broadcast
    // is an immediate fallback for projects without every table in Realtime.
    console.warn(`Could not broadcast ${event}:`, error);
  } finally {
    // httpSend does not need a persistent socket subscription. Removing this
    // temporary channel prevents action broadcasts from accumulating in the
    // singleton client's channel registry during long games.
    void supabase.removeChannel(notificationChannel);
  }
}

const broadcastRoomEvent = (
  roomId: string,
  event: string,
  payload: Record<string, unknown> = {}
) => broadcastRealtimeEvent(`room:${roomId}`, event, { roomId, ...payload });

const broadcastUserEvent = (
  userId: string,
  event: string,
  payload: Record<string, unknown> = {}
) => broadcastRealtimeEvent(`user-room-invites:${userId}`, event, { userId, ...payload });

async function deterministicActionUuid(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface ActionLockInput {
  id: string;
  gameRoomId: string;
  playerId: string;
  actionType: string;
  actionData: Record<string, unknown>;
  ttlSeconds?: number;
}

interface CompletionPlayerUpdate {
  playerId: string;
  expected: Partial<Pick<Player, 'money' | 'insurance_amount' | 'invested_amount' | 'cards' | 'is_active'>>;
  next: Partial<Pick<Player, 'money' | 'insurance_amount' | 'invested_amount' | 'cards' | 'is_active'>>;
}

interface GameActionCompletionInput {
  id: string;
  gameRoomId: string;
  playerId: string;
  actionType: string;
  actionData: Record<string, unknown>;
  playerUpdates?: CompletionPlayerUpdate[];
}

async function applyGameActionCompletion({
  id,
  gameRoomId,
  playerId,
  actionType,
  actionData,
  playerUpdates = []
}: GameActionCompletionInput): Promise<boolean> {
  const { data, error } = await supabase.rpc('apply_game_action_completion', {
    p_completion_id: id,
    p_game_room_id: gameRoomId,
    p_player_id: playerId,
    p_action_type: actionType,
    p_action_data: actionData,
    p_player_updates: playerUpdates.map((update) => ({
      player_id: update.playerId,
      expected: update.expected,
      next: update.next
    }))
  });
  if (error) {
    const missingCompletionSupport = ['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code || '');
    if (missingCompletionSupport) {
      // Compatibility for deployments that have the core game tables but have
      // not installed the atomic-completion migration yet.
      for (const update of playerUpdates) {
        const nextState: Record<string, unknown> = {};
        (['money', 'insurance_amount', 'invested_amount', 'cards', 'is_active'] as const).forEach((field) => {
          if (typeof update.next[field] !== 'undefined') nextState[field] = update.next[field];
        });
        let query = supabase
          .from('players')
          .update(nextState)
          .eq('id', update.playerId)
          .eq('game_room_id', gameRoomId);
        if (typeof update.expected.money !== 'undefined') query = query.eq('money', update.expected.money);
        if (typeof update.expected.insurance_amount !== 'undefined') query = query.eq('insurance_amount', update.expected.insurance_amount);
        if (typeof update.expected.invested_amount !== 'undefined') query = query.eq('invested_amount', update.expected.invested_amount);
        if (typeof update.expected.is_active !== 'undefined') query = query.eq('is_active', update.expected.is_active);
        if (typeof update.expected.cards !== 'undefined') {
          query = query.contains('cards', update.expected.cards).containedBy('cards', update.expected.cards);
        }
        const { data: updatedPlayer, error: updateError } = await query.select('id').maybeSingle();
        if (updateError || !updatedPlayer) {
          console.warn(`Could not apply compatible ${actionType} player update:`, updateError);
          return false;
        }
      }

      const durableActionType = typeof actionData.type === 'string' ? actionData.type : actionType;
      const { error: durableActionError } = await supabase.from('game_actions').insert({
        id,
        game_room_id: gameRoomId,
        player_id: playerId,
        action_type: durableActionType,
        action_data: actionData
      });
      if (durableActionError && durableActionError.code !== '23505') {
        // The caller still projects actionData into the room phase below, so a
        // missing/legacy action log must not discard an already-applied move.
        console.warn(`Could not record compatible ${actionType}:`, durableActionError);
      }
      return true;
    }
    console.warn(`Could not apply ${actionType}:`, error);
    return false;
  }
  return data === true;
}

async function acquireActionLock({
  id,
  gameRoomId,
  playerId,
  actionType,
  actionData,
  ttlSeconds = 30
}: ActionLockInput): Promise<boolean> {
  const { data, error } = await supabase.rpc('acquire_game_action_lock', {
    p_lock_id: id,
    p_game_room_id: gameRoomId,
    p_player_id: playerId,
    p_action_type: actionType,
    p_action_data: actionData,
    p_ttl_seconds: ttlSeconds
  });
  if (!error) return data === true;
  const missingLeaseFunction = ['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code || '');
  if (missingLeaseFunction) {
    // Deterministic action ids and compare-and-swap room updates still protect
    // the compatibility path when the optional lease migration is unavailable.
    return true;
  }
  console.warn(
    `Could not acquire ${actionType}:`,
    error
  );
  return false;
}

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
  const [availableRooms, setAvailableRooms] = useState<AvailableRoom[]>([]);
  const [myJoinRequests, setMyJoinRequests] = useState<GameJoinRequest[]>([]);
  const [hostJoinRequests, setHostJoinRequests] = useState<GameJoinRequest[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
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
  const [lastShownDuelStartKey, setLastShownDuelStartKey] = useState<string>('');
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
  const inFlightActionKeysRef = useRef<Set<string>>(new Set());
  const startGameInFlightRef = useRef(false);
  const autoEnteringRequestIdRef = useRef('');
  const handleGameActionRef = useRef<(action: any) => Promise<void>>(async () => undefined);
  const getActionSummaryRef = useRef<(action: any) => string>(() => 'Game activity');
  const playerRefreshesRef = useRef<Map<string, {
    queued: boolean;
    promise: Promise<void>;
  }>>(new Map());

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
        setAvailableRooms([]);
        setMyJoinRequests([]);
        setHostJoinRequests([]);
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
    try {
      const [profileResult, statsResult, historyResult, accountPlayersResult] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
        supabase.from('user_stats').select('*').eq('user_id', user.id).maybeSingle(),
        supabase.from('game_history').select('*').eq('user_id', user.id).order('played_at', { ascending: false }).limit(500),
        supabase
          .from('players')
          .select('id, game_room_id, player_name, player_index, money, user_id')
          .eq('user_id', user.id)
          .limit(500),
      ]);
      if (profileResult.error) console.warn('Could not load profile:', profileResult.error);
      if (statsResult.error) console.warn('Could not load player stats:', statsResult.error);
      if (historyResult.error) console.warn('Could not load game history:', historyResult.error);
      if (accountPlayersResult.error) console.warn('Could not reconcile finished games:', accountPlayersResult.error);

      const persistedHistory = (historyResult.data || []) as GameHistory[];
      const accountPlayers = accountPlayersResult.data || [];
      const accountRoomIds = [...new Set(accountPlayers.map((player) => player.game_room_id))];
      let derivedHistory: GameHistory[] = [];

      if (accountRoomIds.length > 0) {
        const { data: finishedRooms, error: finishedRoomsError } = await supabase
          .from('game_rooms')
          .select('id, code, status, current_phase, updated_at')
          .in('id', accountRoomIds)
          .eq('status', 'finished');
        if (finishedRoomsError) {
          console.warn('Could not load finished rooms for stats:', finishedRoomsError);
        } else if (finishedRooms && finishedRooms.length > 0) {
          const finishedRoomIds = finishedRooms.map((room) => room.id);
          const { data: finishedPlayers, error: finishedPlayersError } = await supabase
            .from('players')
            .select('id, game_room_id, player_name, player_index, money, user_id')
            .in('game_room_id', finishedRoomIds);
          if (finishedPlayersError) {
            console.warn('Could not rank finished-room players:', finishedPlayersError);
          } else {
            derivedHistory = finishedRooms.flatMap((room) => {
              const rankedPlayers = (finishedPlayers || [])
                .filter((player) => player.game_room_id === room.id)
                .sort((first, second) =>
                  (second.money ?? 0) - (first.money ?? 0)
                  || (first.player_index ?? 0) - (second.player_index ?? 0)
                );
              const accountPlayer = rankedPlayers.find((player) => player.user_id === user.id);
              if (!accountPlayer) return [];
              const placement = rankedPlayers.findIndex((player) => player.id === accountPlayer.id) + 1;
              return [{
                id: `finished-room:${room.id}:${user.id}`,
                game_room_id: room.id,
                user_id: user.id,
                room_code: room.code,
                player_name: accountPlayer.player_name,
                placement,
                final_money: accountPlayer.money ?? 0,
                is_winner: accountPlayer.id === room.current_phase?.winner,
                player_count: rankedPlayers.length,
                played_at: room.updated_at
              }];
            });
          }
        }
      }

      const historyByRoom = new Map<string, GameHistory>();
      persistedHistory.forEach((game) => historyByRoom.set(game.game_room_id, game));
      derivedHistory.forEach((game) => {
        if (!historyByRoom.has(game.game_room_id)) historyByRoom.set(game.game_room_id, game);
      });
      const reconciledHistory = [...historyByRoom.values()]
        .sort((first, second) => new Date(second.played_at).getTime() - new Date(first.played_at).getTime());
      const calculatedStats: UserStats = {
        user_id: user.id,
        games_played: reconciledHistory.length,
        wins: reconciledHistory.filter((game) => game.is_winner).length,
        losses: reconciledHistory.filter((game) => !game.is_winner).length,
        total_final_money: reconciledHistory.reduce((total, game) => total + (game.final_money || 0), 0),
        best_final_money: reconciledHistory.reduce((best, game) => Math.max(best, game.final_money || 0), 0),
        last_played_at: reconciledHistory[0]?.played_at || null,
        updated_at: new Date().toISOString()
      };
      const persistedStats = statsResult.data as UserStats | null;
      const effectiveStats = persistedStats && persistedStats.games_played > calculatedStats.games_played
        ? persistedStats
        : calculatedStats;

      setProfile(profileResult.data ? profileResult.data as Profile : null);
      setUserStats(effectiveStats);
      setGameHistory(reconciledHistory.slice(0, 20));
    } finally {
      setAccountLoading(false);
    }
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

  useEffect(() => {
    if (appState === 'lobby' && user) void loadAccountData();
  }, [appState, user, loadAccountData]);

  // ── Derived Values (from GameBoard.tsx) ──
  const showDialog = (dialog: {
    type: 'lawsuit' | 'tax' | 'steal' | 'bribe' | 'invest' | 'insurance' | 'duel';
    title: string;
    message: string;
    targetPlayer?: string;
    amount?: number;
  }) => { setActiveDialog(dialog); };

  const handleClearJoinError = () => { setJoinError(''); };

  const commitPlayersSnapshot = useCallback((nextPlayers: Player[], playerId = currentPlayerId) => {
    setPlayers((currentPlayers) => arePlayerListsEqual(currentPlayers, nextPlayers) ? currentPlayers : nextPlayers);
    const nextCurrentPlayer = nextPlayers.find((player) => player.id === playerId);
    if (nextCurrentPlayer) {
      setCurrentPlayer((current) => arePlayersEqual(current, nextCurrentPlayer) ? current : nextCurrentPlayer);
    }
  }, [currentPlayerId]);

  const loadPlayers = useCallback(async (roomId?: string) => {
    const id = roomId || gameRoom?.id;
    if (!id) return;

    const existingRefresh = playerRefreshesRef.current.get(id);
    if (existingRefresh) {
      existingRefresh.queued = true;
      return existingRefresh.promise;
    }

    const refresh = {
      queued: false,
      promise: Promise.resolve()
    };
    const runRefresh = async () => {
      do {
        refresh.queued = false;
        const { data, error } = await supabase
          .from('players')
          .select('*')
          .eq('game_room_id', id)
          .order('player_index', { ascending: true });
        if (error) {
          console.warn('Could not refresh room players:', error);
          return;
        }
        if (data) commitPlayersSnapshot(data as Player[]);
      } while (refresh.queued);
    };

    refresh.promise = runRefresh().finally(() => {
      playerRefreshesRef.current.delete(id);
    });
    playerRefreshesRef.current.set(id, refresh);
    return refresh.promise;
  }, [commitPlayersSnapshot, gameRoom?.id]);

  const loadRoomBrowser = useCallback(async () => {
    if (!user) return;
    setRoomsLoading(true);
    try {
      const { error: cleanupError } = await supabase.rpc('cleanup_inactive_game_rooms');
      if (cleanupError && cleanupError.code !== 'PGRST202') {
        console.warn('Could not clean inactive rooms:', cleanupError);
      }

      const activeSince = new Date(Date.now() - ACTIVE_ROOM_WINDOW_MS).toISOString();
      const createdSince = new Date(Date.now() - WAITING_ROOM_LIFETIME_MS).toISOString();
      const [waitingRoomsResult, requestsResult] = await Promise.all([
        supabase
          .from('game_rooms')
          .select('id, code, room_name, host_id, status, created_at, updated_at')
          .eq('status', 'waiting')
          .gte('created_at', createdSince)
          .order('created_at', { ascending: false })
          .limit(50),
        supabase
          .from('game_join_requests')
          .select('*')
          .eq('requester_user_id', user.id)
          .order('updated_at', { ascending: false })
          .limit(30)
      ]);

      if (waitingRoomsResult.error) {
        console.warn('Could not load public rooms:', waitingRoomsResult.error);
        setAvailableRooms([]);
        return;
      }
      if (requestsResult.error) {
        console.warn('Could not load join requests:', requestsResult.error);
      }

      const waitingRooms = waitingRoomsResult.data || [];
      const requests = (requestsResult.error ? [] : requestsResult.data || []) as GameJoinRequest[];
      const waitingRoomIds = waitingRooms.map((room) => room.id);
      const requestRoomIds = [...new Set(requests.map((request) => request.game_room_id))];

      const [roomPlayersResult, requestRoomsResult] = await Promise.all([
        waitingRoomIds.length > 0
          ? supabase
              .from('players')
              .select('id, game_room_id, player_name, user_id, is_active')
              .in('game_room_id', waitingRoomIds)
          : Promise.resolve({ data: [], error: null }),
        requestRoomIds.length > 0
          ? supabase
              .from('game_rooms')
              .select('id, code, room_name, status, created_at, updated_at')
              .in('id', requestRoomIds)
              .gte('updated_at', createdSince)
          : Promise.resolve({ data: [], error: null })
      ]);

      if (roomPlayersResult.error) console.warn('Could not load public room players:', roomPlayersResult.error);
      const browserPlayers = roomPlayersResult.data || [];
      const browserPlayersByRoom = new Map<string, typeof browserPlayers>();
      browserPlayers.forEach((player) => {
        const roomPlayers = browserPlayersByRoom.get(player.game_room_id);
        if (roomPlayers) roomPlayers.push(player);
        else browserPlayersByRoom.set(player.game_room_id, [player]);
      });
      const rooms: AvailableRoom[] = waitingRooms
        .map((room) => {
          const roomPlayers = browserPlayersByRoom.get(room.id) || [];
          const activeRoomPlayers = roomPlayers.filter((player) => player.is_active);
          const host = roomPlayers.find((player) => player.id === room.host_id);
          const belongsToCurrentUser = roomPlayers.some((player) => player.user_id === user.id);
          const isOwnedByCurrentUser = host?.user_id === user.id;
          const hasFreshHeartbeat = new Date(room.updated_at).getTime() >= new Date(activeSince).getTime();
          return {
            id: room.id,
            code: room.code,
            room_name: room.room_name || `Room ${room.code}`,
            host_name: host?.player_name || '',
            player_count: activeRoomPlayers.length,
            created_at: room.created_at,
            isActiveRoom: isOwnedByCurrentUser || (Boolean(host?.is_active) && hasFreshHeartbeat),
            belongs_to_current_user: belongsToCurrentUser
          };
        })
        .filter((room) => room.isActiveRoom)
        .map(({
          isActiveRoom: _isActiveRoom,
          ...room
        }) => room);

      const requestRoomById = new Map((requestRoomsResult.data || []).map((room) => [room.id, room]));
      const visibleRequests = requests.filter((request) => {
        if (request.status !== 'pending' && request.status !== 'approved') return false;
        const room = requestRoomById.get(request.game_room_id);
        if (!room) return false;
        const waitingRoomIsActive = room.status === 'waiting'
          && new Date(room.updated_at).getTime() >= new Date(activeSince).getTime()
          && new Date(room.created_at).getTime() >= new Date(createdSince).getTime();
        const recentlyStartedGame = request.status === 'approved'
          && ['transaction_1', 'transaction_2', 'duel'].includes(room.status);
        return waitingRoomIsActive || recentlyStartedGame;
      });
      setAvailableRooms(rooms);
      setMyJoinRequests(visibleRequests.map((request) => {
        const room = requestRoomById.get(request.game_room_id);
        return {
          ...request,
          room_name: room?.room_name || `Room ${room?.code}`,
          room_code: room?.code
        };
      }));
    } finally {
      setRoomsLoading(false);
    }
  }, [user]);

  const loadHostJoinRequests = useCallback(async (roomId?: string) => {
    const targetRoomId = roomId || gameRoom?.id;
    if (!targetRoomId) {
      setHostJoinRequests([]);
      return;
    }
    const { data, error } = await supabase
      .from('game_join_requests')
      .select('*')
      .eq('game_room_id', targetRoomId)
      .eq('status', 'pending')
      .order('requested_at', { ascending: true });
    if (error) {
      console.warn('Could not load room join requests:', error);
      return;
    }
    setHostJoinRequests((data || []) as GameJoinRequest[]);
  }, [gameRoom?.id]);

  useEffect(() => {
    if (!user || appState !== 'lobby') return;
    void loadRoomBrowser();
  }, [appState, loadRoomBrowser, user]);

  useEffect(() => {
    const roomId = gameRoom?.id;
    const hostPlayerId = currentPlayer?.id;
    if (
      appState !== 'waiting'
      || gameRoom?.status !== 'waiting'
      || !roomId
      || !hostPlayerId
      || hostPlayerId !== gameRoom.host_id
    ) return;

    const markRoomActive = async () => {
      const { error } = await supabase
        .from('game_rooms')
        .update({ updated_at: new Date().toISOString() })
        .eq('id', roomId)
        .eq('host_id', hostPlayerId)
        .eq('status', 'waiting');
      if (error) console.warn('Could not update room activity:', error);
    };
    const markVisibleRoomActive = () => {
      if (document.visibilityState === 'visible') void markRoomActive();
    };

    void markRoomActive();
    const heartbeatTimer = window.setInterval(() => { void markRoomActive(); }, ROOM_HEARTBEAT_INTERVAL_MS);
    document.addEventListener('visibilitychange', markVisibleRoomActive);
    return () => {
      window.clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', markVisibleRoomActive);
    };
  }, [appState, currentPlayer?.id, gameRoom?.host_id, gameRoom?.id, gameRoom?.status]);

  useEffect(() => {
    const roomId = gameRoom?.id;
    const createdAt = gameRoom?.created_at;
    const isHost = Boolean(currentPlayer?.id && currentPlayer.id === gameRoom?.host_id);
    if (appState !== 'waiting' || gameRoom?.status !== 'waiting' || !roomId || !createdAt) return;

    const expiresAt = new Date(createdAt).getTime() + WAITING_ROOM_LIFETIME_MS;
    const closeExpiredRoom = async () => {
      if (isHost) {
        const { error } = await supabase.rpc('close_expired_waiting_room', {
          p_game_room_id: roomId
        });
        if (error && error.code !== 'PGRST202') {
          console.warn('Could not delete the expired waiting room:', error);
        }
        await broadcastRoomEvent(roomId, 'room_closed', { reason: 'expired' });
      }
      setGameRoom(null);
      setPlayers([]);
      setCurrentPlayer(null);
      setCurrentPlayerId('');
      setHostJoinRequests([]);
      setAppState('lobby');
    };

    const expiryTimer = window.setTimeout(
      () => { void closeExpiredRoom(); },
      Math.max(0, expiresAt - Date.now())
    );
    return () => window.clearTimeout(expiryTimer);
  }, [appState, currentPlayer?.id, gameRoom?.created_at, gameRoom?.host_id, gameRoom?.id, gameRoom?.status]);

  // ── Resize listener (from GameBoard.tsx) ──
  useEffect(() => {
    const onResize = () => {
      const nextViewportWidth = window.innerWidth < 640 ? 639 : window.innerWidth >= 1280 ? 1280 : 960;
      setViewportWidth((currentWidth) => currentWidth === nextViewportWidth ? currentWidth : nextViewportWidth);
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const commitRoomSnapshot = useCallback((nextRoom: GameRoom) => {
    setGameRoom((currentRoom) => areRoomsEqual(currentRoom, nextRoom) ? currentRoom : nextRoom);
  }, []);

  const applyPlayerRealtimeChange = useCallback((payload: {
    eventType: 'INSERT' | 'UPDATE' | 'DELETE';
    new: Record<string, unknown>;
    old: Record<string, unknown>;
  }) => {
    const changedRecord = (payload.eventType === 'DELETE' ? payload.old : payload.new) as Partial<Player>;
    if (!changedRecord.id) return;

    if (payload.eventType === 'DELETE') {
      setPlayers((currentPlayers) => currentPlayers.filter((player) => player.id !== changedRecord.id));
      setCurrentPlayer((current) => current?.id === changedRecord.id ? null : current);
      return;
    }

    const changedPlayer = changedRecord as Player;
    setPlayers((currentPlayers) => {
      const existingIndex = currentPlayers.findIndex((player) => player.id === changedPlayer.id);
      const nextPlayers = existingIndex === -1
        ? [...currentPlayers, changedPlayer]
        : currentPlayers.map((player, index) => index === existingIndex ? changedPlayer : player);
      nextPlayers.sort((first, second) => first.player_index - second.player_index);
      return arePlayerListsEqual(currentPlayers, nextPlayers) ? currentPlayers : nextPlayers;
    });
    if (changedPlayer.id === currentPlayerId) {
      setCurrentPlayer((current) => arePlayersEqual(current, changedPlayer) ? current : changedPlayer);
    }
  }, [currentPlayerId]);

  // ── Supabase real-time subscriptions (from App.tsx) ──
  useEffect(() => {
    const roomId = gameRoom?.id;
    if (!roomId) return;
    if (gameRoom.status === 'waiting') void loadHostJoinRequests(roomId);
    let cancelled = false;
    let roomSyncInFlight = false;
    let roomSyncQueued = false;
    const syncRoomSnapshot = async () => {
      if (cancelled) return;
      if (roomSyncInFlight) {
        roomSyncQueued = true;
        return;
      }
      roomSyncInFlight = true;
      try {
        do {
          roomSyncQueued = false;
          const [{ data: refreshedRoom, error: roomError }] = await Promise.all([
            supabase.from('game_rooms').select('*').eq('id', roomId).maybeSingle(),
            loadPlayers(roomId)
          ]);
          if (cancelled) return;
          if (roomError) {
            console.warn('Could not reconcile the current room:', roomError);
            return;
          }
          if (!refreshedRoom) return;
          commitRoomSnapshot(refreshedRoom as GameRoom);
          if (refreshedRoom.status !== 'waiting') {
            setAppState((current) => current === 'waiting' ? 'playing' : current);
          }
        } while (roomSyncQueued && !cancelled);
      } finally {
        roomSyncInFlight = false;
      }
    };
    const recoverTurnFromDurableAction = () => {
      if (!currentPlayerId) return;
      void handleGameActionRef.current({ type: 'resume_turn', playerId: currentPlayerId });
    };
    let channel: ReturnType<typeof supabase.channel> | null = null;
    const setupRoomSubscription = async () => {
      const topic = `room:${roomId}`;
      if (cancelled) return;

      const nextChannel = supabase
        .channel(topic)
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'game_rooms',
          filter: `id=eq.${roomId}`
        }, (payload) => {
          if (payload.new) {
            const nextRoom = payload.new as GameRoom;
            if (nextRoom.status === 'finished') {
              // Load the authoritative result and final player balances
              // together before showing Game Over on this client.
              void syncRoomSnapshot();
              return;
            }
            commitRoomSnapshot(nextRoom);
            if (nextRoom.status !== 'waiting') {
              void loadPlayers(roomId);
              setAppState((current) => current === 'waiting' ? 'playing' : current);
            }
          }
        })
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'players',
          filter: `game_room_id=eq.${roomId}`
        }, (payload) => {
          applyPlayerRealtimeChange(payload as {
            eventType: 'INSERT' | 'UPDATE' | 'DELETE';
            new: Record<string, unknown>;
            old: Record<string, unknown>;
          });
        })
        .on('postgres_changes', {
          event: '*', schema: 'public', table: 'game_join_requests',
          filter: `game_room_id=eq.${roomId}`
        }, () => { void loadHostJoinRequests(roomId); })
        .on('broadcast', {
          event: 'join_request_changed'
        }, () => { void loadHostJoinRequests(roomId); })
        .on('broadcast', {
          event: 'game_started'
        }, () => { void syncRoomSnapshot(); })
        .on('broadcast', {
          event: 'game_state_changed'
        }, () => { void syncRoomSnapshot(); })
        .on('broadcast', {
          event: 'room_closed'
        }, () => {
          setGameRoom(null);
          setPlayers([]);
          setCurrentPlayer(null);
          setCurrentPlayerId('');
          setHostJoinRequests([]);
          setAppState('lobby');
        })
        .on('broadcast', {
          event: 'player_presence_changed'
        }, () => { void loadPlayers(roomId); })
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'game_actions',
          filter: `game_room_id=eq.${roomId}`
        }, recoverTurnFromDurableAction)
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'game_action_completions',
          filter: `game_room_id=eq.${roomId}`
        }, recoverTurnFromDurableAction)
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            // Close the fetch-before-subscribe gap: an update that happened
            // while the socket connected is always recovered from the DB.
            void syncRoomSnapshot();
          }
        });
      if (cancelled) {
        void supabase.removeChannel(nextChannel);
        return;
      }
      channel = nextChannel;
    };

    void setupRoomSubscription();
    const reconcileRoom = () => {
      if (document.visibilityState === 'visible') void syncRoomSnapshot();
    };
    const reconciliationTimer = gameRoom.status !== 'finished'
      ? window.setInterval(reconcileRoom, ROOM_RECONCILE_INTERVAL_MS)
      : null;
    window.addEventListener('focus', reconcileRoom);
    window.addEventListener('online', reconcileRoom);
    document.addEventListener('visibilitychange', reconcileRoom);
    return () => {
      cancelled = true;
      if (reconciliationTimer !== null) window.clearInterval(reconciliationTimer);
      window.removeEventListener('focus', reconcileRoom);
      window.removeEventListener('online', reconcileRoom);
      document.removeEventListener('visibilitychange', reconcileRoom);
      if (channel) {
        const activeChannel = channel;
        channel = null;
        void supabase.removeChannel(activeChannel);
      }
    };
  }, [applyPlayerRealtimeChange, commitRoomSnapshot, currentPlayerId, gameRoom?.id, gameRoom?.status, loadHostJoinRequests, loadPlayers]);

  const roomIdForScheduleFallback = gameRoom?.id;
  const duelScheduleForFallback = gameRoom?.current_phase?.duel_schedule;

  // ── Fallback: fetch room data if duel_schedule is missing in playing state ──
  useEffect(() => {
    if (appState !== 'playing' || !roomIdForScheduleFallback || duelScheduleForFallback) return;
    supabase.from('game_rooms').select('*').eq('id', roomIdForScheduleFallback).maybeSingle().then(({ data }) => {
      if (data) setGameRoom(data);
    });
  }, [appState, roomIdForScheduleFallback, duelScheduleForFallback]);

  // ── Duel dialog triggers (from App.tsx) ──
  useEffect(() => {
    if (!gameRoom || !currentPlayer) return;
    const phase = gameRoom.current_phase;
    const actions = phase?.actions || [];
    const lastAction = actions.length > 0 ? actions[actions.length - 1] : null;
    if (gameRoom.status === 'duel') {
      const pair = getCurrentDuelPair(phase.duel_pairs || [], phase.pairs_resolved || []) || [];
      const roundIndex = phase.duel_round_index ?? 0;
      const duelStartKey = `${roundIndex}:${getPairKey(pair)}`;
      if (pair.includes(currentPlayer.id) && lastShownDuelStartKey !== duelStartKey) {
        const opponent = players.find(p => p.id === (pair[0] === currentPlayer.id ? pair[1] : pair[0]));
        showDialog({
          type: 'duel', title: 'DUEL START!',
          message: `You are dueling ${opponent?.player_name || 'your opponent'}. Reveal a card.`,
        });
        setLastShownDuelStartKey(duelStartKey);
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
  }, [gameRoom, gameRoom?.current_phase?.actions, gameRoom?.status, currentPlayer, currentPlayer?.id, players, lastShownDuelStartKey, lastShownDuelResultCount]);

  // ── Rehydrate currentPlayer (from App.tsx) ──
  useEffect(() => {
    if (!currentPlayer && currentPlayerId && players.length) {
      const me = players.find(p => p.id === currentPlayerId);
      if (me) setCurrentPlayer(me);
    }
  }, [players, currentPlayerId, currentPlayer]);

  // ── Game actions ──
  const handleCreateGame = async (playerName: string, roomName: string) => {
    if (!user) {
      setJoinError('Your session has expired. Sign in again before creating a room.');
      return;
    }
    const normalizedRoomName = roomName.trim();
    const normalizedPlayerName = playerName.trim();
    if (normalizedRoomName.length < 2 || normalizedRoomName.length > 40) {
      setJoinError('Room name must be between 2 and 40 characters.');
      return;
    }
    if (normalizedPlayerName.length < 2 || normalizedPlayerName.length > 30) {
      setJoinError('Player name must be between 2 and 30 characters.');
      return;
    }
    setJoinError('');
    let createdRoom: GameRoom | null = null;
    let createdPlayer: Player | null = null;
    for (let attempt = 0; attempt < 4 && !createdRoom; attempt += 1) {
      const { data, error } = await supabase.rpc('create_named_game_room', {
        p_room_code: generateRoomCode(),
        p_room_name: normalizedRoomName,
        p_player_name: normalizedPlayerName
      });
      if (error?.code === '23505') continue;
      if (error || !data?.room || !data?.player) {
        console.error('Error creating room:', error);
        const errorMessage = error?.message || '';
        if (error?.code === 'PGRST202' || error?.code === '42883') {
          setJoinError('Room creation is not installed in Supabase yet. Apply the latest database migrations, then try again.');
        } else if (error?.code === 'PGRST301' || /invalid api key|jwt/i.test(errorMessage)) {
          setJoinError('Supabase rejected the API key. Update NEXT_PUBLIC_SUPABASE_ANON_KEY with the current project key and restart the app.');
        } else {
          setJoinError(errorMessage || 'The room could not be created. Please try again.');
        }
        return;
      }
      createdRoom = data.room as GameRoom;
      createdPlayer = data.player as Player;
    }
    if (!createdRoom || !createdPlayer) {
      setJoinError('Could not generate a unique room code. Please try again.');
      return;
    }
    setCurrentPlayerId(createdPlayer.id);
    setGameRoom(createdRoom);
    setPlayers([createdPlayer]);
    setCurrentPlayer(createdPlayer);
    setHostJoinRequests([]);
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
        window.localStorage.removeItem(dismissedRoomStorageKey(room.id));
        if (room.status === 'waiting') {
          await supabase.from('players').update({ is_active: true }).eq('id', existingPlayer.id);
        }
        setGameRoom(room);
        setCurrentPlayerId(existingPlayer.id);
        const { data: playersData } = await supabase
          .from('players').select('*').eq('game_room_id', room.id).order('player_index', { ascending: true });
        if (playersData) {
          setPlayers(playersData);
          setCurrentPlayer(playersData.find((player) => player.id === existingPlayer.id) || existingPlayer);
        }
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

  const handleRequestRoomJoin = async (playerName: string, roomId: string): Promise<string | null> => {
    if (!user) return 'Please sign in again before requesting to join.';
    window.localStorage.removeItem(dismissedRoomStorageKey(roomId));
    const { error } = await supabase.rpc('request_room_join', {
      p_game_room_id: roomId,
      p_player_name: playerName.trim()
    });
    if (error) {
      console.warn('Could not send room join request:', error);
      return error.message || 'Could not send the request. Please try again.';
    }

    // Notify a host who is already in the waiting room even when Postgres
    // Changes is not enabled for game_join_requests in an older deployment.
    await broadcastRoomEvent(roomId, 'join_request_changed');

    await loadRoomBrowser();
    return null;
  };

  const handleEnterApprovedRoom = useCallback(async (requestId: string): Promise<string | null> => {
    if (!user) return 'Please sign in again before entering the room.';
    const { data: enteredRoom, error: enterRpcError } = await supabase.rpc('enter_approved_game_room', {
      p_request_id: requestId
    });
    if (!enterRpcError && enteredRoom?.room && enteredRoom?.player && enteredRoom?.players) {
      const enteredPlayers = enteredRoom.players as Player[];
      const enteredPlayer = enteredRoom.player as Player;
      const room = enteredRoom.room as GameRoom;
      window.localStorage.removeItem(dismissedRoomStorageKey(room.id));
      setGameRoom(room);
      setPlayers(enteredPlayers);
      setCurrentPlayerId(enteredPlayer.id);
      setCurrentPlayer(enteredPlayer);
      setHostJoinRequests([]);
      setAppState(room.status === 'waiting' ? 'waiting' : 'playing');
      await broadcastRoomEvent(room.id, 'player_presence_changed', {
        playerId: enteredPlayer.id,
        isActive: true
      });
      return null;
    }
    if (enterRpcError && enterRpcError.code !== 'PGRST202') {
      return enterRpcError.message || 'Could not enter the approved room.';
    }

    // Compatibility path until the presence migration is deployed.
    const { data: request, error: requestError } = await supabase
      .from('game_join_requests')
      .select('*')
      .eq('id', requestId)
      .eq('requester_user_id', user.id)
      .eq('status', 'approved')
      .maybeSingle();
    if (requestError || !request?.player_id) return 'This request is not approved yet.';
    window.localStorage.removeItem(dismissedRoomStorageKey(request.game_room_id));
    const { data: enteredPlayer, error: presenceError } = await supabase
      .from('players')
      .update({ is_active: true })
      .eq('id', request.player_id)
      .eq('user_id', user.id)
      .select('*')
      .maybeSingle();
    if (presenceError || !enteredPlayer) return presenceError?.message || 'Could not mark your player as present.';
    const [{ data: room, error: roomError }, { data: roomPlayers, error: playersError }] = await Promise.all([
      supabase.from('game_rooms').select('*').eq('id', request.game_room_id).maybeSingle(),
      supabase.from('players').select('*').eq('game_room_id', request.game_room_id).order('player_index', { ascending: true })
    ]);
    if (roomError || playersError || !room) return 'The room is no longer available.';
    const approvedPlayer = (roomPlayers || []).find((player) => player.id === request.player_id && player.user_id === user.id);
    if (!approvedPlayer) return 'Your approved player seat could not be found.';

    setGameRoom(room as GameRoom);
    setPlayers((roomPlayers || []) as Player[]);
    setCurrentPlayerId(approvedPlayer.id);
    setCurrentPlayer(approvedPlayer as Player);
    setHostJoinRequests([]);
    setAppState(room.status === 'waiting' ? 'waiting' : 'playing');
    await broadcastRoomEvent(room.id, 'player_presence_changed', {
      playerId: approvedPlayer.id,
      isActive: true
    });
    return null;
  }, [user]);

  useEffect(() => {
    if (!user || appState !== 'lobby') return;
    let cancelled = false;
    let inviteChannel: ReturnType<typeof supabase.channel> | null = null;
    const setupInviteSubscription = async () => {
      const topic = `user-room-invites:${user.id}`;
      const previousChannels = supabase
        .getChannels()
        .filter((existingChannel) => existingChannel.topic === `realtime:${topic}`);
      await Promise.allSettled(
        previousChannels.map((existingChannel) => supabase.removeChannel(existingChannel))
      );
      if (cancelled) return;

      const nextChannel = supabase
        .channel(topic)
        .on('broadcast', { event: 'join_request_changed' }, () => {
          void loadRoomBrowser();
        })
        .subscribe();
      if (cancelled) {
        void supabase.removeChannel(nextChannel);
        return;
      }
      inviteChannel = nextChannel;
    };

    void setupInviteSubscription();
    return () => {
      cancelled = true;
      if (inviteChannel) {
        const activeChannel = inviteChannel;
        inviteChannel = null;
        void supabase.removeChannel(activeChannel);
      }
    };
  }, [appState, loadRoomBrowser, user]);

  useEffect(() => {
    if (appState !== 'lobby') {
      autoEnteringRequestIdRef.current = '';
      return;
    }
    const approvedRequest = myJoinRequests.find((request) => request.status === 'approved' && request.player_id);
    if (!approvedRequest || autoEnteringRequestIdRef.current === approvedRequest.id) return;
    if (window.localStorage.getItem(dismissedRoomStorageKey(approvedRequest.game_room_id)) === 'true') return;
    autoEnteringRequestIdRef.current = approvedRequest.id;
    void handleEnterApprovedRoom(approvedRequest.id).then((error) => {
      if (error) {
        setJoinError(error);
        autoEnteringRequestIdRef.current = '';
      }
    });
  }, [appState, handleEnterApprovedRoom, myJoinRequests]);

  const handleRespondToJoinRequest = async (requestId: string, accept: boolean): Promise<string | null> => {
    if (!gameRoom || !user || currentPlayer?.id !== gameRoom.host_id) return 'Only the host can respond to requests.';
    const { data: respondedRequest, error } = await supabase.rpc('respond_to_room_join_request', {
      p_request_id: requestId,
      p_accept: accept
    });
    if (error) {
      console.warn('Could not respond to room join request:', error);
      return error.message || 'Could not update this request.';
    }
    const updatedRequest = respondedRequest as GameJoinRequest | null;
    if (accept && updatedRequest?.player_id) {
      const { error: presenceError } = await supabase
        .from('players')
        .update({ is_active: false })
        .eq('id', updatedRequest.player_id)
        .eq('game_room_id', gameRoom.id);
      if (presenceError) {
        console.warn('Could not hold the approved seat until the player enters:', presenceError);
        return presenceError.message || 'The seat was approved but its presence state could not be secured.';
      }
    }
    if (updatedRequest?.requester_user_id) {
      await broadcastUserEvent(updatedRequest.requester_user_id, 'join_request_changed', {
        requestId: updatedRequest.id,
        status: updatedRequest.status
      });
    }
    await Promise.all([loadPlayers(gameRoom.id), loadHostJoinRequests(gameRoom.id)]);
    return null;
  };

  const handleStartGame = async (): Promise<string | null> => {
    if (!gameRoom || currentPlayer?.id !== gameRoom.host_id) return 'Only the room host can start the game.';
    if (startGameInFlightRef.current) return 'The game is already starting.';
    startGameInFlightRef.current = true;
    try {
      const [
        { data: startRoom, error: startRoomError },
        { data: latestStartPlayers, error: startPlayersError }
      ] = await Promise.all([
        supabase.from('game_rooms').select('status').eq('id', gameRoom.id).maybeSingle(),
        supabase.from('players').select('*').eq('game_room_id', gameRoom.id).order('player_index', { ascending: true })
      ]);
      if (startRoomError || startPlayersError) {
        console.warn('Could not load a fresh room snapshot before starting:', startRoomError || startPlayersError);
        return 'Could not verify the room and players. Please try again.';
      }
      const startPlayers = ((latestStartPlayers as Player[] | null) || players).filter((player) => player.is_active);
      if (startRoom?.status !== 'waiting') return 'This game has already started.';
      if (startPlayers.length < 2 || startPlayers.length > 6) return 'The game needs between 2 and 6 active players.';
      const hands = dealCards(startPlayers.length);
      const duelSchedule = generateDuelSchedule(startPlayers.map((player) => player.id));
      const playableOpeningPairs = filterPlayableDuelPairs(
        duelSchedule[0] || [],
        startPlayers.map((player) => player.id)
      );
      const cardUpdateResults = await Promise.all(startPlayers.map((player, index) =>
        supabase
          .from('players')
          .update({ cards: hands[index] })
          .eq('id', player.id)
          .eq('game_room_id', gameRoom.id)
          .select('*')
          .maybeSingle()
      ));
      const failedCardUpdate = cardUpdateResults.find((result, index) =>
        Boolean(result.error)
        || !result.data
        || JSON.stringify(result.data.cards) !== JSON.stringify(hands[index])
      );
      if (failedCardUpdate) {
        console.warn('Could not persist all opening hands:', failedCardUpdate.error);
        return failedCardUpdate.error?.message
          ? `Could not deal cards: ${failedCardUpdate.error.message}`
          : 'Could not deal cards to every player. Check the players update policy in Supabase.';
      }
      const startedPlayers = cardUpdateResults.map((result) => result.data as Player);
      const newPhase = {
        round: 1, phase: 'transaction', currentPlayerIndex: 0,
        currentPlayerId: startPlayers[0]?.id,
        turnSequence: 0,
        actionRevision: 0,
        duel_schedule: duelSchedule, duel_round_index: 0,
        duel_pairs: playableOpeningPairs, pairs_resolved: [], actions: [], action_history: [], duel_results: []
      };
      const { data: startedRoom, error: startError } = await supabase.from('game_rooms').update({
        status: 'transaction_1', current_phase: newPhase
      }).eq('id', gameRoom.id).eq('status', 'waiting').select('*').maybeSingle();
      if (startError || !startedRoom) {
        console.warn('Could not transition the room into the game:', startError);
        return startError?.message || 'The room changed before the game could start. Please try again.';
      }
      setPlayers(startedPlayers);
      const startedCurrentPlayer = startedPlayers.find((player) => player.id === currentPlayer.id);
      if (startedCurrentPlayer) setCurrentPlayer(startedCurrentPlayer);
      setGameRoom(startedRoom as GameRoom);
      setAppState('playing');
      await broadcastRoomEvent(gameRoom.id, 'game_started');
      return null;
    } finally {
      startGameInFlightRef.current = false;
    }
  };

  const calculateBluffPenalty = (player: Player, multiplier: number = 1) => {
    const penaltyAmount = 100 * multiplier;
    if (canAffordFromTotal(player, penaltyAmount, { allowInsured: true })) {
      const penaltyState = payBank(player, penaltyAmount, { allowInsured: true });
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
    const updatedPlayer = { ...player, cards, is_active: cards.length > 0 };
    return { player: updatedPlayer, lostMoney: false, lostCard: true, lostCardType: removedCards[0] || null, eliminated: updatedPlayer.cards.length === 0, penaltyAmount };
  };

  const calculateRevealedCardReplacement = (player: Player, claimedCard: CardType, claimCount = 1) => {
    const availableCopies = countMatchingCards(player.cards || [], claimedCard);
    const cardsToReplace = Math.min(Math.max(claimCount, 1), availableCopies);
    if (cardsToReplace === 0) return { player, replacementCards: [] as CardType[] };
    const replacementCards = generateFreshCards(cardsToReplace);
    const nextCards = replaceClaimedCardsInHand(player.cards || [], claimedCard, replacementCards);
    const updatedPlayer = { ...player, cards: nextCards, is_active: nextCards.length > 0 };
    return { player: updatedPlayer, replacementCards };
  };

  const roomPlayers = players;

  const executeGameAction = async (action: any) => {
    if (!gameRoom || !currentPlayer) return;

    const getAvailableMoney = (player: Player) => getUninsuredMoney(player);

    const persistFinancialState = async (
      playerId: string,
      financialState: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
      expectedState?: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>
    ) => {
      let query = supabase.from('players').update({
        money: financialState.money,
        insurance_amount: financialState.insurance_amount,
        invested_amount: financialState.invested_amount
      }).eq('id', playerId);
      if (expectedState) {
        query = query
          .eq('money', expectedState.money)
          .eq('insurance_amount', expectedState.insurance_amount)
          .eq('invested_amount', expectedState.invested_amount);
      }
      const { data, error } = await query.select('id').maybeSingle();
      if (error) console.warn('Financial update failed:', error);
      return Boolean(data);
    };

    const getPlayablePairsForRound = (schedule: string[][][], roundIndex: number, roster: Player[]) =>
      filterPlayableDuelPairs(schedule[roundIndex] || [], roster.filter((player) => player.is_active).map((player) => player.id));

    const finalizeGameRoom = async (phase: any, actionsForFinish: any[]) => {
      const { data: latestRoomPlayers } = await supabase
        .from('players').select('*').eq('game_room_id', gameRoom.id);
      const finalRoster = ((latestRoomPlayers as Player[] | null) || players);
      const activeFinalists = finalRoster.filter((player) => player.is_active);
      const rankedPlayers = [...(activeFinalists.length > 0 ? activeFinalists : finalRoster)].sort(
        (a, b) => (b.money ?? 0) - (a.money ?? 0) || (a.player_index ?? 0) - (b.player_index ?? 0)
      );
      const finalWinner = rankedPlayers[0] || null;
      const hasGameFinishedAction = actionsForFinish.some((entry: any) => entry.type === 'game_finished');
      const finalActions = hasGameFinishedAction ? actionsForFinish : [...actionsForFinish, {
        type: 'game_finished', winnerId: finalWinner?.id ?? null, winnerName: finalWinner?.player_name ?? 'No Winner', winnerMoney: finalWinner?.money ?? 0
      }];
      const { data: finishedRoom, error: finishError } = await supabase.from('game_rooms').update({
        status: 'finished',
        current_phase: { ...phase, winner: finalWinner?.id ?? null, actions: finalActions },
        updated_at: new Date().toISOString()
      })
        .eq('id', gameRoom.id)
        .neq('status', 'finished')
        .select('*')
        .maybeSingle();
      if (finishError) {
        console.warn('Could not finish the game or update player stats:', finishError);
        return;
      }
      if (finishedRoom) {
        setGameRoom(finishedRoom as GameRoom);
        await Promise.all([
          loadAccountData(),
          broadcastRoomEvent(gameRoom.id, 'game_state_changed', {
            actionType: 'game_finished',
            winnerId: finalWinner?.id ?? null
          })
        ]);
      } else {
        // Another player may have committed the same final result first.
        const { data: existingFinishedRoom } = await supabase
          .from('game_rooms')
          .select('*')
          .eq('id', gameRoom.id)
          .eq('status', 'finished')
          .maybeSingle();
        if (existingFinishedRoom) {
          setGameRoom(existingFinishedRoom as GameRoom);
          await loadAccountData();
        }
      }
    };

    const advanceAfterDuelRound = async (
      phase: any,
      actionsAfterRound: any[],
      completedRoundIndex: number,
      expectedStatus = 'duel',
      expectedTurnSequence = phase.turnSequence ?? 0
    ) => {
      const schedule: string[][][] = phase.duel_schedule || [];
      const nextRoundIndex = completedRoundIndex + 1;
      if (nextRoundIndex >= schedule.length) { await finalizeGameRoom(phase, actionsAfterRound); return; }
      const { data: latestPlayersForRound } = await supabase
        .from('players').select('*').eq('game_room_id', gameRoom.id).order('player_index', { ascending: true });
      const latestRoster = (latestPlayersForRound as Player[] | null) || players;
      const nextActiveRoster = latestRoster.filter((player) => player.is_active);
      if (nextActiveRoster.length === 0) { await finalizeGameRoom(phase, actionsAfterRound); return; }
      const nextPairs = getPlayablePairsForRound(schedule, nextRoundIndex, latestRoster);
      await supabase.from('game_rooms').update({
        status: 'transaction_1',
        current_phase: {
          ...phase,
          round: nextRoundIndex + 1, phase: 'transaction', currentPlayerIndex: 0,
          currentPlayerId: nextActiveRoster[0]?.id,
          turnSequence: (phase.turnSequence ?? 0) + 1, actionRevision: 0,
          duel_schedule: schedule, duel_round_index: nextRoundIndex,
          duel_pairs: nextPairs, pairs_resolved: [], actions: actionsAfterRound
        }
      })
        .eq('id', gameRoom.id)
        .eq('status', expectedStatus)
        .contains('current_phase', { turnSequence: expectedTurnSequence });
    };

    const { data: freshRoom, error: freshRoomError } = await supabase
      .from('game_rooms').select('id, status, current_phase').eq('id', gameRoom.id).maybeSingle();
    if (freshRoomError || !freshRoom) {
      console.warn('Skipping action because the room could not be refreshed:', freshRoomError);
      return;
    }
    const freshStatus = freshRoom?.status || gameRoom.status;
    const freshPhase = freshRoom?.current_phase || gameRoom.current_phase || {};
    const { data: freshPlayersData } = await supabase
      .from('players')
      .select('*')
      .eq('game_room_id', gameRoom.id)
      .order('player_index', { ascending: true });
    // Deliberately shadow the React roster inside this action so validation,
    // balances, cards, and turn order all use one freshly loaded snapshot.
    const players = ((freshPlayersData as Player[] | null) || []).length > 0
      ? freshPlayersData as Player[]
      : roomPlayers;
    const actionPlayers = players.length > 0 ? players : [currentPlayer];
    const activeActionPlayers = actionPlayers.filter((player) => player.is_active);
    const phaseTurnPlayerId = freshPhase.currentPlayerId
      || activeActionPlayers[freshPhase.currentPlayerIndex || 0]?.id
      || null;
    const transactionActionTypes = new Set([
      'tax', 'insurance', 'bribe', 'lawsuit', 'steal', 'invest',
      'chicken_out', 'rearrange_fixtures'
    ]);
    const isTurnResumeAction = action.type === 'resume_turn';
    const requiredClaimCardByAction: Record<string, CardType> = {
      tax: 'K', insurance: '4', bribe: 'Q', lawsuit: 'A', steal: '7',
      invest: 'J', rearrange_fixtures: 'Q'
    };

    if (transactionActionTypes.has(action.type)) {
      if (!String(freshStatus).startsWith('transaction') || action.playerId !== phaseTurnPlayerId) return;
    }
    if (isTurnResumeAction && !String(freshStatus).startsWith('transaction')) return;
    if (action.type === 'duel_card' && freshStatus !== 'duel') return;
    const requiredClaimCard = requiredClaimCardByAction[action.type];
    if (requiredClaimCard && action.claimedCard !== requiredClaimCard) return;
    if (action.claimCount === 2 && (!action.claimedCard || !isDoubleClaimAllowed(action.claimedCard))) return;

    action = {
      ...action,
      actionId: action.actionId || crypto.randomUUID(),
      phaseStatus: freshStatus,
      turnSequence: freshPhase.turnSequence ?? 0,
      roundNumber: freshPhase.round ?? ((freshPhase.duel_round_index ?? 0) + 1),
      ...(action.type === 'duel_card' ? { roundIndex: freshPhase.duel_round_index ?? 0 } : {})
    };
    const existingActions = freshPhase.actions || [];
    const scopedExistingActions = existingActions.filter((entry: any) =>
      (entry.turnSequence ?? freshPhase.turnSequence ?? 0) === (freshPhase.turnSequence ?? 0) &&
      (entry.phaseStatus ?? freshStatus) === freshStatus
    );
    const repairCompletedAction = async (completedActionId: string, expectedCompletionType?: string) => {
      let completedAction: { action_data: any } | null = null;
      if (expectedCompletionType) {
        const { data } = await supabase
          .from('game_action_completions')
          .select('action_data')
          .eq('id', completedActionId)
          .eq('game_room_id', freshRoom.id)
          .eq('action_type', expectedCompletionType)
          .maybeSingle();
        completedAction = data;
      } else {
        const [completionResult, ordinaryActionResult] = await Promise.all([
          supabase
            .from('game_action_completions')
            .select('action_data')
            .eq('id', completedActionId)
            .eq('game_room_id', freshRoom.id)
            .maybeSingle(),
          supabase
            .from('game_actions')
            .select('action_data')
            .eq('id', completedActionId)
            .eq('game_room_id', freshRoom.id)
            .maybeSingle()
        ]);
        completedAction = completionResult.data || ordinaryActionResult.data;
      }
      if (!completedAction?.action_data) return false;
      if (scopedExistingActions.some((entry: any) => entry.actionId === completedActionId)) return true;

      // The financial/card side effect is already durable. Rebase the missing
      // phase entry instead of ever executing it a second time.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const { data: latestRoom } = await supabase
          .from('game_rooms')
          .select('status, current_phase')
          .eq('id', gameRoom.id)
          .maybeSingle();
        const latestPhase = latestRoom?.current_phase;
        if (
          !latestPhase ||
          latestRoom.status !== freshStatus ||
          (latestPhase.turnSequence ?? 0) !== (freshPhase.turnSequence ?? 0) ||
          (latestPhase.currentPlayerId ?? phaseTurnPlayerId) !== phaseTurnPlayerId
        ) return true;
        const latestActions = latestPhase.actions || [];
        if (latestActions.some((entry: any) => entry.actionId === completedActionId)) return true;
        const expectedRevision = latestPhase.actionRevision ?? 0;
        const expectedPhase: any = {
          turnSequence: latestPhase.turnSequence ?? 0,
          currentPlayerId: latestPhase.currentPlayerId ?? phaseTurnPlayerId
        };
        if (typeof latestPhase.actionRevision === 'number') expectedPhase.actionRevision = expectedRevision;
        const { data: repairedRoom } = await supabase.from('game_rooms').update({
          current_phase: {
            ...latestPhase,
            ...(completedAction.action_data.duelScheduleAfter
              ? { duel_schedule: completedAction.action_data.duelScheduleAfter }
              : {}),
            actions: [...latestActions, completedAction.action_data],
            actionRevision: expectedRevision + 1
          }
        })
          .eq('id', gameRoom.id)
          .eq('status', freshStatus)
          .contains('current_phase', expectedPhase)
          .select('id')
          .maybeSingle();
        if (repairedRoom) return true;
      }
      return true;
    };
    const actingPlayer = actionPlayers.find((player) => player.id === action.playerId);
    if (!actingPlayer || (!actingPlayer.is_active && !isTurnResumeAction)) return;
    if (requiredClaimCard && action.claimCount === 2 && (actingPlayer.cards?.length || 0) < 2) return;
    if (action.type === 'steal' && action.claimCount !== 1) return;
    if (transactionActionTypes.has(action.type) && scopedExistingActions.some((entry: any) =>
      transactionActionTypes.has(entry.type) && entry.playerId === phaseTurnPlayerId
    )) return;

    if (action.type === 'duel_card') {
      const activePair = getCurrentDuelPair(freshPhase.duel_pairs || [], freshPhase.pairs_resolved || []);
      const alreadySubmitted = scopedExistingActions.some((entry: any) =>
        entry.type === 'duel_card' &&
        entry.roundIndex === (freshPhase.duel_round_index ?? 0) &&
        entry.playerId === action.playerId
      );
      if (!activePair?.includes(action.playerId) || !actingPlayer.cards?.includes(action.card) || alreadySubmitted) return;
    }

    const latestScopedClaim = (type: string) =>
      [...scopedExistingActions].reverse().find((entry: any) => entry.type === type && entry.playerId === phaseTurnPlayerId);
    if (action.type === 'call_bluff') {
      const challengedClaim = action.context === 'block_tax'
        ? [...scopedExistingActions].reverse().find((entry: any) =>
            entry.type === 'block_tax' && entry.playerId === action.targetPlayerId
          )
        : [...scopedExistingActions].reverse().find((entry: any) =>
            entry.type === action.context && entry.playerId === action.targetPlayerId
          );
      if (!challengedClaim || action.playerId === action.targetPlayerId) return;
    }
    const isDirectTaxResponse = action.type === 'pay_tax' || action.type === 'block_tax' || (action.type === 'call_bluff' && action.context === 'tax');
    if (isDirectTaxResponse) {
      const taxClaim = latestScopedClaim('tax');
      const responsesAfterTax = taxClaim ? scopedExistingActions.slice(scopedExistingActions.indexOf(taxClaim) + 1) : [];
      const alreadyResponded = taxClaim && responsesAfterTax.some((entry: any) =>
        entry.playerId === action.playerId &&
        (entry.type === 'pay_tax' || entry.type === 'block_tax' || (entry.type === 'call_bluff' && entry.context === 'tax'))
      );
      if (!taxClaim || !(taxClaim.charges?.[action.playerId] > 0) || alreadyResponded) return;
      const hasUnresolvedBlock = responsesAfterTax.some((entry: any, blockIndex: number) =>
        entry.type === 'block_tax' && !responsesAfterTax.slice(blockIndex + 1).some((response: any) =>
          (response.type === 'call_bluff' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
          (response.type === 'ignore_block' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
          response.type === 'ignore_blocks'
        )
      );
      if (hasUnresolvedBlock) return;
      const respondedPlayerIds = new Set(
        responsesAfterTax
          .filter((entry: any) => entry.type === 'pay_tax' || entry.type === 'block_tax' || (entry.type === 'call_bluff' && entry.context === 'tax'))
          .map((entry: any) => entry.playerId)
      );
      const nextTaxResponder = actionPlayers
        .filter((player) => player.is_active && player.id !== taxClaim.playerId && (taxClaim.charges?.[player.id] || 0) > 0)
        .sort((first, second) => first.player_index - second.player_index)
        .find((player) => !respondedPlayerIds.has(player.id));
      if (nextTaxResponder?.id !== action.playerId) return;
      action.taxerId = taxClaim.playerId;
      action.claimActionId = taxClaim.actionId || taxClaim.ts || scopedExistingActions.indexOf(taxClaim);
      action.actionId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:tax-response:${action.claimActionId}:${action.playerId}`
      );
      if (await repairCompletedAction(action.actionId)) return;
      const responseLockId = await deterministicActionUuid(`${action.actionId}:lock`);
      const responseLockAcquired = await acquireActionLock({
        id: responseLockId,
        gameRoomId: freshRoom.id,
        playerId: action.playerId,
        actionType: 'tax_response_lock',
        actionData: {
          type: 'tax_response_lock',
          responseActionId: action.actionId,
          claimActionId: action.claimActionId,
          phaseStatus: freshStatus,
          turnSequence: freshPhase.turnSequence ?? 0,
          playerId: action.playerId
        }
      });
      if (!responseLockAcquired) return;
    }
    const isTaxBlockResolution =
      action.type === 'ignore_blocks' ||
      (action.type === 'ignore_block' && action.context === 'block_tax') ||
      (action.type === 'call_bluff' && action.context === 'block_tax');
    if (isTaxBlockResolution) {
      const taxClaim = latestScopedClaim('tax');
      const taxClaimIndex = taxClaim ? scopedExistingActions.indexOf(taxClaim) : -1;
      const responsesAfterTax = taxClaimIndex === -1 ? [] : scopedExistingActions.slice(taxClaimIndex + 1);
      const unresolvedBlock = [...responsesAfterTax].reverse().find((entry: any) => {
        if (entry.type !== 'block_tax') return false;
        const blockIndex = responsesAfterTax.indexOf(entry);
        return !responsesAfterTax.slice(blockIndex + 1).some((response: any) =>
          (response.type === 'call_bluff' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
          (response.type === 'ignore_block' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
          response.type === 'ignore_blocks'
        );
      });
      if (!taxClaim || !unresolvedBlock || action.playerId !== taxClaim.playerId) return;
      if (action.type !== 'ignore_blocks' && action.targetPlayerId !== unresolvedBlock.playerId) return;
      action.taxerId = taxClaim.playerId;
      action.claimActionId = unresolvedBlock.actionId || unresolvedBlock.ts || responsesAfterTax.indexOf(unresolvedBlock);
      action.actionId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:tax-block-resolution:${action.claimActionId}:${action.type}`
      );
      if (await repairCompletedAction(action.actionId)) return;
      const blockResolutionLockId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:tax-block-resolution:${action.claimActionId}`
      );
      if (!await acquireActionLock({
        id: blockResolutionLockId,
        gameRoomId: freshRoom.id,
        playerId: action.playerId,
        actionType: 'tax_block_resolution_lock',
        actionData: {
          type: 'tax_block_resolution_lock',
          actionId: action.actionId,
          claimActionId: action.claimActionId,
          phaseStatus: freshStatus,
          turnSequence: freshPhase.turnSequence ?? 0,
          playerId: action.playerId
        }
      })) return;
    }
    const simpleResolutionContext =
      action.type === 'ignore_insurance' ? 'insurance' :
      action.type === 'ignore_invest' ? 'invest' :
      action.type === 'ignore_bribe' ? 'bribe' :
      action.type === 'ignore_rearrange' ? 'rearrange_fixtures' :
      action.type === 'call_bluff' && ['insurance', 'invest', 'bribe', 'rearrange_fixtures'].includes(action.context) ? action.context :
      null;
    if (simpleResolutionContext) {
      const claim = latestScopedClaim(simpleResolutionContext);
      if (!claim) return;
      const claimIndex = scopedExistingActions.indexOf(claim);
      const responses = claimIndex === -1 ? [] : scopedExistingActions.slice(claimIndex + 1);
      const ignoreType = simpleResolutionContext === 'insurance'
        ? 'ignore_insurance'
        : simpleResolutionContext === 'invest'
          ? 'ignore_invest'
          : simpleResolutionContext === 'bribe'
            ? 'ignore_bribe'
            : 'ignore_rearrange';
      const alreadyResolved = responses.some((entry: any) =>
        (entry.type === 'call_bluff' && entry.context === simpleResolutionContext && typeof entry.wasCorrect !== 'undefined') ||
        entry.type === ignoreType
      );
      if (alreadyResolved) return;
      action.claimActionId = claim.actionId || claim.ts || claimIndex;
      action.actionId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:${simpleResolutionContext}-resolution:${action.claimActionId}:${action.playerId}:${action.type}`
      );
      if (await repairCompletedAction(action.actionId)) return;
      const resolutionLockId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:${simpleResolutionContext}-resolution:${action.claimActionId}`
      );
      if (!await acquireActionLock({
        id: resolutionLockId,
        gameRoomId: freshRoom.id,
        playerId: action.playerId,
        actionType: 'claim_resolution_lock',
        actionData: {
          type: 'claim_resolution_lock',
          actionId: action.actionId,
          claimActionId: action.claimActionId,
          context: simpleResolutionContext,
          phaseStatus: freshStatus,
          turnSequence: freshPhase.turnSequence ?? 0,
          playerId: action.playerId
        }
      })) return;
    }
    const isLawsuitResponse = action.type === 'ignore_lawsuit' || (action.type === 'call_bluff' && action.context === 'lawsuit');
    if (isLawsuitResponse) {
      const claim = latestScopedClaim('lawsuit');
      const targets: string[] = claim?.targetIds || (claim?.targetId ? [claim.targetId] : []);
      if (!claim || !targets.includes(action.playerId)) return;
      const claimIndex = scopedExistingActions.indexOf(claim);
      const responses = claimIndex === -1 ? [] : scopedExistingActions.slice(claimIndex + 1);
      if (responses.some((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && entry.wasCorrect === true)) return;
      const resolvedTargets = new Set(
        responses
          .filter((entry: any) => entry.type === 'ignore_lawsuit' || (entry.type === 'call_bluff' && entry.context === 'lawsuit' && typeof entry.wasCorrect !== 'undefined'))
          .map((entry: any) => entry.playerId)
      );
      const nextTargetId = targets.find((targetId) => !resolvedTargets.has(targetId));
      if (action.playerId !== nextTargetId) return;
      action.claimActionId = claim.actionId || claim.ts || claimIndex;
      action.actionId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:lawsuit-response:${action.claimActionId}:${action.playerId}:${action.type}`
      );
      if (await repairCompletedAction(action.actionId)) return;
      const resolutionLockId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:lawsuit-response:${action.claimActionId}:${action.playerId}`
      );
      if (!await acquireActionLock({
        id: resolutionLockId,
        gameRoomId: freshRoom.id,
        playerId: action.playerId,
        actionType: 'lawsuit_response_lock',
        actionData: {
          type: 'lawsuit_response_lock',
          actionId: action.actionId,
          claimActionId: action.claimActionId,
          phaseStatus: freshStatus,
          turnSequence: freshPhase.turnSequence ?? 0,
          playerId: action.playerId
        }
      })) return;
    }
    const isStealTargetResponse = action.type === 'accept_steal' || (action.type === 'call_bluff' && action.context === 'steal');
    if (isStealTargetResponse) {
      const claim = latestScopedClaim('steal');
      const targets: string[] = claim?.targetIds || (claim?.targetId ? [claim.targetId] : []);
      if (!claim || !targets.includes(action.playerId)) return;
      const claimIndex = scopedExistingActions.indexOf(claim);
      const responses = claimIndex === -1 ? [] : scopedExistingActions.slice(claimIndex + 1);
      if (responses.some((entry: any) =>
        (entry.type === 'accept_steal' && entry.playerId === action.playerId) ||
        (entry.type === 'call_bluff' && entry.context === 'steal' && entry.playerId === action.playerId)
      )) return;
      action.claimActionId = claim.actionId || claim.ts || claimIndex;
      action.actionId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:steal-response:${action.claimActionId}:${action.playerId}:${action.type}`
      );
      if (await repairCompletedAction(action.actionId)) return;
      const resolutionLockId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:steal-response:${action.claimActionId}:${action.playerId}`
      );
      if (!await acquireActionLock({
        id: resolutionLockId,
        gameRoomId: freshRoom.id,
        playerId: action.playerId,
        actionType: 'steal_response_lock',
        actionData: {
          type: 'steal_response_lock',
          actionId: action.actionId,
          claimActionId: action.claimActionId,
          phaseStatus: freshStatus,
          turnSequence: freshPhase.turnSequence ?? 0,
          playerId: action.playerId
        }
      })) return;
    }
    if (action.type === 'ignore_insurance' && !latestScopedClaim('insurance')) return;
    if (action.type === 'ignore_invest' && !latestScopedClaim('invest')) return;
    if (action.type === 'ignore_bribe' && !latestScopedClaim('bribe')) return;
    if (action.type === 'ignore_rearrange' && !latestScopedClaim('rearrange_fixtures')) return;
    if (action.type === 'ignore_blocks') {
      const taxClaim = latestScopedClaim('tax');
      const hasPendingBlock = taxClaim && scopedExistingActions.slice(scopedExistingActions.indexOf(taxClaim) + 1).some((entry: any) =>
        entry.type === 'block_tax' && entry.taxerId === taxClaim.playerId
      );
      if (!taxClaim || taxClaim.playerId !== action.playerId || !hasPendingBlock) return;
    }
    if (action.type === 'ignore_lawsuit') {
      const claim = latestScopedClaim('lawsuit');
      const targets: string[] = claim?.targetIds || (claim?.targetId ? [claim.targetId] : []);
      if (!claim || !targets.includes(action.playerId)) return;
      const responses = scopedExistingActions.slice(scopedExistingActions.indexOf(claim) + 1);
      if (responses.some((entry: any) =>
        (entry.type === 'ignore_lawsuit' && entry.playerId === action.playerId) ||
        (entry.type === 'call_bluff' && entry.context === 'lawsuit' && entry.playerId === action.playerId)
      )) return;
    }
    if (action.type === 'accept_steal') {
      const claim = latestScopedClaim('steal');
      const targets: string[] = claim?.targetIds || (claim?.targetId ? [claim.targetId] : []);
      if (!claim || !targets.includes(action.playerId)) return;
      action.thiefId = claim.playerId;
    }
    if (action.type === 'steal_confirm') {
      const claim = latestScopedClaim('steal');
      const responses = claim ? scopedExistingActions.slice(scopedExistingActions.indexOf(claim) + 1) : [];
      const accepted = responses.some((entry: any) => entry.type === 'accept_steal' && entry.playerId === claim?.targetId);
      const wrongBluff = responses.some((entry: any) => entry.type === 'call_bluff' && entry.context === 'steal' && entry.wasCorrect === false);
      const alreadyConfirmed = responses.some((entry: any) => entry.type === 'steal_confirm' && entry.playerId === action.playerId);
      if (!claim || action.playerId !== claim.playerId || alreadyConfirmed || (!accepted && !wrongBluff)) return;
      action.targetIds = claim.targetIds || (claim.targetId ? [claim.targetId] : []);
      action.targetId = action.targetIds[0] || null;
      action.claimActionId = claim.actionId || claim.ts || scopedExistingActions.indexOf(claim);
      action.actionId = await deterministicActionUuid(
        `${gameRoom.id}:${freshStatus}:${freshPhase.turnSequence ?? 0}:steal-confirm:${action.claimActionId}:${action.playerId}`
      );
      if (await repairCompletedAction(action.actionId)) return;
      const confirmationLockId = await deterministicActionUuid(`${action.actionId}:lock`);
      if (!await acquireActionLock({
        id: confirmationLockId,
        gameRoomId: freshRoom.id,
        playerId: action.playerId,
        actionType: 'steal_confirmation_lock',
        actionData: {
          type: 'steal_confirmation_lock',
          responseActionId: action.actionId,
          claimActionId: action.claimActionId,
          phaseStatus: freshStatus,
          turnSequence: freshPhase.turnSequence ?? 0,
          playerId: action.playerId
        }
      })) return;
    }
    if (transactionActionTypes.has(action.type)) {
      action.actionId = await deterministicActionUuid(
        `${gameRoom.id}:turn-action:${freshStatus}:${freshPhase.turnSequence ?? 0}:${phaseTurnPlayerId}`
      );
      if (await repairCompletedAction(action.actionId)) return;
      const turnActionLockId = await deterministicActionUuid(`${action.actionId}:lock`);
      const turnActionLockAcquired = await acquireActionLock({
        id: turnActionLockId,
        gameRoomId: freshRoom.id,
        playerId: action.playerId,
        actionType: 'turn_action_lock',
        actionData: {
          type: 'turn_action_lock',
          actionId: action.actionId,
          actionType: action.type,
          phaseStatus: freshStatus,
          turnSequence: freshPhase.turnSequence ?? 0,
          playerId: action.playerId
        }
      });
      if (!turnActionLockAcquired) return;
    }
    let newActions = isTurnResumeAction ? existingActions : [...existingActions];
    let modifiedPhaseForUpdate: any = null;
    let shouldPersistActionLog = !isTurnResumeAction;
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
      if (taxIdx === -1) return { actions, readyToAdvance: true };

      const taxAction = actions[taxIdx];
      const status = getTaxResolutionStatus(actions, taxIdx);
      if (!status.resolved) return { actions, readyToAdvance: false };

      const alreadySettled = status.afterTax.some((entry: any) =>
        entry.type === 'tax_collected' &&
        entry.taxerId === taxAction.playerId &&
        (entry.taxActionIndex === taxIdx || (entry.taxActionTs && taxAction.ts && entry.taxActionTs === taxAction.ts))
      );
      if (alreadySettled) return { actions, readyToAdvance: true };

      const collectedAmount = status.cancelled ? 0 : getResolvedTaxCollectionAmount(taxAction, status.afterTax);
      const settlementLockId = await deterministicActionUuid(
        `${gameRoom.id}:tax-settlement:${freshStatus}:${freshPhase.turnSequence ?? 0}:${taxAction.actionId || taxAction.ts || taxIdx}`
      );
      const settlementCompleteId = await deterministicActionUuid(`${settlementLockId}:complete`);
      const { data: completedSettlement } = await supabase
        .from('game_action_completions')
        .select('action_data')
        .eq('id', settlementCompleteId)
        .eq('game_room_id', freshRoom.id)
        .eq('action_type', 'tax_settlement_complete')
        .maybeSingle();
      if (completedSettlement?.action_data) {
        return { actions: mergeActionLists(actions, [completedSettlement.action_data]), readyToAdvance: true };
      }
      const settlementLockAcquired = await acquireActionLock({
        id: settlementLockId,
        gameRoomId: freshRoom.id,
        playerId: taxAction.playerId,
        actionType: 'tax_settlement_lock',
        actionData: {
          type: 'tax_settlement_lock',
          taxActionId: taxAction.actionId || null,
          phaseStatus: freshStatus,
          turnSequence: freshPhase.turnSequence ?? 0,
          taxerId: taxAction.playerId,
          amount: collectedAmount
        }
      });
      if (!settlementLockAcquired) return { actions, readyToAdvance: false };
      const taxCollectedAction = {
        type: 'tax_collected',
        actionId: `tax-collected:${taxAction.actionId || taxAction.ts || taxIdx}`,
        phaseStatus: freshStatus,
        turnSequence: freshPhase.turnSequence ?? 0,
        taxerId: taxAction.playerId,
        amount: collectedAmount,
        taxActionIndex: taxIdx,
        taxActionTs: taxAction.ts ?? null
      };
      const taxerUpdates: CompletionPlayerUpdate[] = [];
      if (collectedAmount > 0) {
        const fallbackTaxer = players.find((player) => player.id === taxAction.playerId);
        const latestTaxer = await getLatestFinancialState(taxAction.playerId, fallbackTaxer);
        if (!latestTaxer) return { actions, readyToAdvance: false };
        const taxerFinancialState = receiveFromBank(latestTaxer, collectedAmount);
        taxerUpdates.push({
          playerId: taxAction.playerId,
          expected: latestTaxer,
          next: taxerFinancialState
        });
      }
      const completionApplied = await applyGameActionCompletion({
        id: settlementCompleteId,
        gameRoomId: freshRoom.id,
        playerId: taxAction.playerId,
        actionType: 'tax_settlement_complete',
        actionData: taxCollectedAction,
        playerUpdates: taxerUpdates
      });
      if (!completionApplied) return { actions, readyToAdvance: false };
      return { actions: mergeActionLists(actions, [taxCollectedAction]), readyToAdvance: true };
    };

    const getComparableActionKey = (entry: any) => entry.actionId
      ? `action:${entry.actionId}`
      : [
      entry.type,
      entry.phaseStatus ?? '',
      entry.turnSequence ?? '',
      entry.playerId ?? '',
      entry.targetPlayerId ?? entry.targetId ?? '',
      Array.isArray(entry.targetIds) ? entry.targetIds.join(',') : '',
      entry.context ?? '',
      entry.taxerId ?? '',
      entry.claimedCard ?? '',
      entry.claimCount ?? '',
      entry.ts ?? entry.timestamp ?? ''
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

    // Investment entries are mutable during duel settlement: a resolved target is
    // removed while any stakes on later pairs remain. Treat the settled list as
    // authoritative for investments instead of reviving stale entries from the
    // room snapshot during a concurrent-safe merge.
    const mergeDuelSettlementActions = (baseActions: any[], settledActions: any[]) =>
      mergeActionLists(
        baseActions.filter((entry: any) => entry.type !== 'invest'),
        settledActions
      );

    const loadDurableTurnActions = async () => {
      const [ordinaryActionsResult, completionActionsResult] = await Promise.all([
        supabase
          .from('game_actions')
          .select('action_data')
          .eq('game_room_id', freshRoom.id),
        supabase
          .from('game_action_completions')
          .select('action_data')
          .eq('game_room_id', freshRoom.id)
      ]);
      return [...(completionActionsResult.data || []), ...(ordinaryActionsResult.data || [])]
        .map((row: any) => row.action_data)
        .filter((entry: any) =>
          [
            ...transactionActionTypes,
            'pay_tax', 'block_tax', 'call_bluff', 'ignore_block', 'ignore_blocks',
            'ignore_invest', 'ignore_insurance', 'ignore_bribe', 'ignore_rearrange',
            'ignore_lawsuit', 'accept_steal', 'steal_confirm'
          ].includes(entry?.type) &&
          entry?.phaseStatus === freshStatus &&
          entry?.turnSequence === (freshPhase.turnSequence ?? 0)
        );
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

      if (
        latestStatus !== freshStatus ||
        (latestPhase?.turnSequence ?? 0) !== (freshPhase?.turnSequence ?? 0) ||
        (latestPhase?.currentPlayerId ?? null) !== (freshPhase?.currentPlayerId ?? phaseTurnPlayerId)
      ) {
        return false;
      }
      const durableTurnActions = await loadDurableTurnActions();
      const rebasedLatestActions = mergeActionLists(latestActions, durableTurnActions);
      const existingActionKeys = new Set(existingActions.map((entry: any) => getActionMergeKey(entry)));
      const latestHasActionsOutsideSnapshot = rebasedLatestActions.some((entry: any) => !existingActionKeys.has(getActionMergeKey(entry)));
      if (rebasedLatestActions.length <= existingActions.length && !latestHasActionsOutsideSnapshot) return true;

      newActions = mergeActionLists(rebasedLatestActions, appendedActions);
      modifiedPhaseForUpdate = modifiedPhaseForUpdate
        ? { ...latestPhase, ...modifiedPhaseForUpdate, actions: newActions }
        : { ...latestPhase, actions: newActions };
      return true;
    };

    const persistPendingPhaseActions = async () => {
      let actionsToPersist = newActions;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const { data: latestRoom } = await supabase
          .from('game_rooms')
          .select('status, current_phase')
          .eq('id', gameRoom.id)
          .maybeSingle();
        const latestStatus = latestRoom?.status;
        const latestPhase = latestRoom?.current_phase;
        if (
          !latestPhase ||
          latestStatus !== freshStatus ||
          (latestPhase.turnSequence ?? 0) !== (freshPhase.turnSequence ?? 0) ||
          (latestPhase.currentPlayerId ?? null) !== (freshPhase.currentPlayerId ?? phaseTurnPlayerId)
        ) return false;

        const durableTurnActions = await loadDurableTurnActions();
        const mergedActions = mergeActionLists(
          mergeActionLists(latestPhase.actions || [], durableTurnActions),
          actionsToPersist
        );
        const expectedRevision = latestPhase.actionRevision ?? 0;
        const phaseForUpdate = modifiedPhaseForUpdate
          ? { ...latestPhase, ...modifiedPhaseForUpdate }
          : latestPhase;
        const expectedPhase: any = {
          turnSequence: latestPhase.turnSequence ?? 0,
          currentPlayerId: latestPhase.currentPlayerId ?? phaseTurnPlayerId
        };
        if (typeof latestPhase.actionRevision === 'number') expectedPhase.actionRevision = expectedRevision;
        const { data: persistedRoom } = await supabase.from('game_rooms').update({
          current_phase: {
            ...phaseForUpdate,
            actions: mergedActions,
            actionRevision: expectedRevision + 1
          }
        })
          .eq('id', gameRoom.id)
          .eq('status', freshStatus)
          .contains('current_phase', expectedPhase)
          .select('id')
          .maybeSingle();
        if (persistedRoom) {
          newActions = mergedActions;
          modifiedPhaseForUpdate = { ...phaseForUpdate, actions: mergedActions, actionRevision: expectedRevision + 1 };
          return true;
        }
        actionsToPersist = mergedActions;
      }
      return false;
    };

    const refundUnavailableDuelInvestments = async (actions: any[], playablePairs: string[][], roundIndex: number) => {
      const playableTargetIds = new Set(playablePairs.flat());
      const cancelledIds = new Set(
        actions
          .filter((entry: any) => entry.type === 'call_bluff' && entry.context === 'invest' && entry.wasCorrect === true && entry.cancelledClaimActionId)
          .map((entry: any) => entry.cancelledClaimActionId)
      );
      const refundsByInvestor = new Map<string, number>();
      actions.forEach((entry: any) => {
        if (entry.type !== 'invest' || entry.cancelled || cancelledIds.has(entry.actionId)) return entry;
        const investments = Array.isArray(entry.investments) && entry.investments.length > 0
          ? entry.investments
          : entry.targetId ? [{ targetId: entry.targetId, amount: entry.amount }] : [];
        const refundedAmount = investments
          .filter((investment: any) => !playableTargetIds.has(investment.targetId))
          .reduce((sum: number, investment: any) => sum + Math.max(Number(investment.amount) || 0, 0), 0);
        if (refundedAmount <= 0) return;
        refundsByInvestor.set(entry.playerId, (refundsByInvestor.get(entry.playerId) || 0) + refundedAmount);
      });

      const refundActions: any[] = [];
      const completedRefunds = new Map<string, number>();
      for (const [investorId, requestedRefund] of refundsByInvestor.entries()) {
        const completionId = await deterministicActionUuid(
          `${gameRoom.id}:investment-refund:${roundIndex}:${investorId}`
        );
        const { data: completedRefund } = await supabase
          .from('game_action_completions')
          .select('action_data')
          .eq('id', completionId)
          .eq('game_room_id', freshRoom.id)
          .eq('action_type', 'investment_refund_complete')
          .maybeSingle();
        let refundAction = completedRefund?.action_data || null;
        if (!refundAction) {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const fallbackInvestor = players.find((player) => player.id === investorId);
            const latestInvestor = await getLatestFinancialState(investorId, fallbackInvestor);
            if (!latestInvestor) break;
            const releasedState = releaseInvestment(latestInvestor, requestedRefund);
            if (releasedState.amount !== requestedRefund) break;
            const candidateRefundAction = {
              type: 'investment_refund',
              actionId: completionId,
              phaseStatus: freshStatus,
              turnSequence: freshPhase.turnSequence ?? 0,
              playerId: investorId,
              amount: releasedState.amount,
              reason: 'duelist_unavailable',
              roundIndex
            };
            const refundApplied = await applyGameActionCompletion({
              id: completionId,
              gameRoomId: freshRoom.id,
              playerId: investorId,
              actionType: 'investment_refund_complete',
              actionData: candidateRefundAction,
              playerUpdates: [{
                playerId: investorId,
                expected: latestInvestor,
                next: releasedState
              }]
            });
            if (refundApplied) {
              refundAction = candidateRefundAction;
              break;
            }
          }
        }
        const releasedAmount = Number(refundAction?.amount) || 0;
        if (!refundAction || releasedAmount !== requestedRefund) {
          throw new Error(`Could not safely refund investment for player ${investorId}`);
        }
        completedRefunds.set(investorId, releasedAmount);
        refundActions.push(refundAction);
      }

      const rewrittenActions = actions.map((entry: any) => {
        if (entry.type !== 'invest' || entry.cancelled || cancelledIds.has(entry.actionId) || !completedRefunds.has(entry.playerId)) return entry;
        const investments = Array.isArray(entry.investments) && entry.investments.length > 0
          ? entry.investments
          : entry.targetId ? [{ targetId: entry.targetId, amount: entry.amount }] : [];
        const validInvestments = investments.filter((investment: any) => playableTargetIds.has(investment.targetId));
        const refundedAmount = investments
          .filter((investment: any) => !playableTargetIds.has(investment.targetId))
          .reduce((sum: number, investment: any) => sum + Math.max(Number(investment.amount) || 0, 0), 0);
        if (refundedAmount <= 0) return entry;
        if (validInvestments.length === 0) {
          return {
            ...entry,
            cancelled: true,
            cancelReason: 'duelist_unavailable',
            refundedAmount,
            investments: [],
            targetIds: [],
            targetId: null,
            amount: 0
          };
        }
        return {
          ...entry,
          investments: validInvestments,
          targetIds: validInvestments.map((investment: any) => investment.targetId),
          targetId: validInvestments[0].targetId,
          amount: validInvestments.reduce((sum: number, investment: any) => sum + Math.max(Number(investment.amount) || 0, 0), 0),
          refundedAmount
        };
      });
      return [...rewrittenActions, ...refundActions];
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
      const lockId = await deterministicActionUuid(`${freshRoom.id}:call-bluff:${claimKey}`);
      return acquireActionLock({
        id: lockId,
        gameRoomId: freshRoom.id,
        playerId: bluffAction.playerId,
        actionType: 'call_bluff_lock',
        actionData: {
          type: 'call_bluff_lock',
          actionId: bluffAction.actionId,
          claimKey,
          callerId: bluffAction.playerId,
          targetPlayerId: bluffAction.targetPlayerId,
          context: bluffAction.context,
          taxerId: bluffAction.taxerId ?? null
        }
      });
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
          const insuranceAction = { ...action, claimedCard: action.claimedCard || '4', amount: nextFinancialState.amount, ts: Date.now() };
          const insuranceRecorded = await applyGameActionCompletion({
            id: action.actionId,
            gameRoomId: freshRoom.id,
            playerId: action.playerId,
            actionType: 'insurance_complete',
            actionData: insuranceAction,
            playerUpdates: [{
              playerId: action.playerId,
              expected: latestInsurerState,
              next: nextFinancialState
            }]
          });
          if (!insuranceRecorded) { shouldPersistActionLog = false; return; }
          shouldPersistActionLog = false;
          action = insuranceAction;
          newActions = [...existingActions, insuranceAction];
        }
        break;
      }
      case 'bribe': {
        const bribeTargetIds: string[] = Array.isArray(action.targetIds) && action.targetIds.length > 0 ? action.targetIds : action.targetId ? [action.targetId] : [];
        const uniqueBribeTargetIds = [...new Set(bribeTargetIds)];
        const bribeTargets = uniqueBribeTargetIds.map((playerId: string) => players.find((player) => player.id === playerId)).filter(Boolean) as Player[];
        const attacker = players.find(p => p.id === action.playerId);
        const latestAttacker = attacker ? await getLatestFinancialState(attacker.id, attacker) : null;
        const latestBribeTargets = await Promise.all(bribeTargets.map(async (target) => ({
          player: target,
          financial: await getLatestFinancialState(target.id, target)
        })));
        const bribeCost = action.claimCount === 2 ? 50 : 25;
        const isValidBribeSelection = action.claimCount === 2
          ? ((uniqueBribeTargetIds.length === 1 && latestBribeTargets.length === 1 && latestBribeTargets[0].player.id !== attacker?.id && (latestBribeTargets[0].financial?.insurance_amount || 0) >= 200) ||
              (uniqueBribeTargetIds.length === 2 && latestBribeTargets.length === 2 && latestBribeTargets.every((target) => target.player.id !== attacker?.id && (target.financial?.insurance_amount || 0) >= 100)))
          : (uniqueBribeTargetIds.length === 1 && latestBribeTargets.length === 1 && latestBribeTargets[0].player.id !== attacker?.id && (latestBribeTargets[0].financial?.insurance_amount || 0) >= 100);
        if (isValidBribeSelection && attacker && latestAttacker && canAffordFromTotal(latestAttacker as Player, bribeCost, { allowInsured: false })) {
          const bribeBreakdown: Record<string, number> = {};
          if (action.claimCount === 2) {
            if (uniqueBribeTargetIds.length === 1) { bribeBreakdown[latestBribeTargets[0].player.id] = Math.min(latestBribeTargets[0].financial?.insurance_amount || 0, 200); }
            else { for (const target of latestBribeTargets.slice(0, 2)) bribeBreakdown[target.player.id] = Math.min(target.financial?.insurance_amount || 0, 100); }
          } else { bribeBreakdown[latestBribeTargets[0].player.id] = Math.min(latestBribeTargets[0].financial?.insurance_amount || 0, 100); }
          const bribeUpdates: CompletionPlayerUpdate[] = [];
          for (const target of latestBribeTargets) {
            const removedInsurance = bribeBreakdown[target.player.id] || 0;
            if (removedInsurance > 0 && target.financial) {
              bribeUpdates.push({
                playerId: target.player.id,
                expected: target.financial,
                next: removeInsurance(target.financial, removedInsurance)
              });
            }
          }
          const attackerFinancialState = payBank(latestAttacker, bribeCost, { allowInsured: false });
          bribeUpdates.push({ playerId: attacker.id, expected: latestAttacker, next: attackerFinancialState });
          const bribeAction = { ...action, fee: bribeCost, bribeBreakdown, targetIds: uniqueBribeTargetIds, targetId: uniqueBribeTargetIds[0], targetPlayerName: bribeTargets.map((target) => target.player_name).join(', ') };
          const bribeRecorded = await applyGameActionCompletion({
            id: action.actionId,
            gameRoomId: freshRoom.id,
            playerId: attacker.id,
            actionType: 'bribe_complete',
            actionData: bribeAction,
            playerUpdates: bribeUpdates
          });
          if (!bribeRecorded) { shouldPersistActionLog = false; return; }
          shouldPersistActionLog = false;
          action = bribeAction;
          newActions = [...existingActions, bribeAction];
        } else { newActions = [...existingActions, action]; }
        break;
      }
      case 'lawsuit': {
        const lawsuitTargetIds: string[] = Array.isArray(action.targetIds) && action.targetIds.length > 0 ? action.targetIds : action.targetId ? [action.targetId] : [];
        const uniqueLawsuitTargetIds = [...new Set(lawsuitTargetIds)];
        const lawsuitTargets = uniqueLawsuitTargetIds.map((playerId: string) => players.find((player) => player.id === playerId)).filter(Boolean) as Player[];
        const lawyer = players.find(p => p.id === action.playerId);
        const latestLawyer = lawyer ? await getLatestFinancialState(lawyer.id, lawyer) : null;
        const filingFee = action.claimCount === 2 ? 50 : 25;
        const isValidLawsuitSelection = action.claimCount === 2
          ? ((uniqueLawsuitTargetIds.length === 1 && lawsuitTargets.length === 1) || (uniqueLawsuitTargetIds.length === 2 && lawsuitTargets.length === 2))
          : (uniqueLawsuitTargetIds.length === 1 && lawsuitTargets.length === 1);
        if (isValidLawsuitSelection && lawyer && latestLawyer && lawsuitTargets.every((target) => target.id !== lawyer.id) && canAffordFromTotal(latestLawyer as Player, filingFee, { allowInsured: false })) {
          const targetsAvailable = lawsuitTargets.map((target) => Math.max(getAvailableMoney(target), 0));
          if (targetsAvailable.some((amount) => amount <= 0)) {
            if (lawyer.id === currentPlayerId) showDialog({ type: 'lawsuit', title: 'LAWSUIT UNAVAILABLE', message: "No available balance can't file lawsuit", targetPlayer: lawsuitTargets.map((target) => target.player_name).join(', ') });
            newActions = [...existingActions]; break;
          }
          const lawyerFinancialState = payBank(latestLawyer, filingFee, { allowInsured: false });
          const lawsuitAction = { ...action, claimedCard: action.claimedCard || 'A', filingFee, targetIds: uniqueLawsuitTargetIds, targetId: uniqueLawsuitTargetIds[0], targetPlayerName: lawsuitTargets.map((target) => target.player_name).join(', '), lawyerPlayerName: lawyer.player_name, lawsuitPercent: action.claimCount === 2 ? (uniqueLawsuitTargetIds.length === 1 ? 75 : 50) : 50 };
          const lawsuitRecorded = await applyGameActionCompletion({
            id: action.actionId,
            gameRoomId: freshRoom.id,
            playerId: lawyer.id,
            actionType: 'lawsuit_complete',
            actionData: lawsuitAction,
            playerUpdates: [{
              playerId: lawyer.id,
              expected: latestLawyer,
              next: lawyerFinancialState
            }]
          });
          if (!lawsuitRecorded) { shouldPersistActionLog = false; return; }
          shouldPersistActionLog = false;
          action = lawsuitAction;
          newActions = [...existingActions, lawsuitAction];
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
          const involvedIds = [thief.id, ...stealTargets.map((target) => target.id)];
          const { data: latestStealPlayers } = await supabase
            .from('players')
            .select('*')
            .in('id', involvedIds);
          const latestById = new Map(((latestStealPlayers as Player[] | null) || []).map((player) => [player.id, player]));
          const latestThief = latestById.get(thief.id) || thief;
          const latestTargets = stealTargets.map((target) => latestById.get(target.id) || target);
          const combinedCards = [
            ...(latestThief.cards || []),
            ...latestTargets.flatMap((target) => target.cards || [])
          ];
          const availableCardCounts = new Map<CardType, number>();
          combinedCards.forEach((card) => availableCardCounts.set(card, (availableCardCounts.get(card) || 0) + 1));
          const selectedCardCounts = new Map<CardType, number>();
          (action.selectedCards as CardType[]).forEach((card) => selectedCardCounts.set(card, (selectedCardCounts.get(card) || 0) + 1));
          const selectionIsAvailable = [...selectedCardCounts.entries()].every(([card, count]) => (availableCardCounts.get(card) || 0) >= count);
          if (!selectionIsAvailable) { shouldPersistActionLog = false; break; }

          const replacementCardsByTarget: Record<string, CardType[]> = {};
          const stealUpdates: CompletionPlayerUpdate[] = [{
            playerId: latestThief.id,
            expected: { cards: latestThief.cards || [], is_active: latestThief.is_active },
            next: { cards: action.selectedCards as CardType[], is_active: true }
          }];
          for (const stealTarget of latestTargets) {
            const replacementsCount = Math.min(2, (stealTarget.cards?.length || 0));
            const freshCards = generateFreshCards(replacementsCount);
            replacementCardsByTarget[stealTarget.id] = freshCards;
            stealUpdates.push({
              playerId: stealTarget.id,
              expected: { cards: stealTarget.cards || [], is_active: stealTarget.is_active },
              next: { cards: freshCards, is_active: freshCards.length > 0 }
            });
          }
          const stealConfirmationAction = { ...action, targetIds: stealTargetIds, targetId: stealTargetIds[0], targetPlayerName: stealTargets.map((target) => target.player_name).join(', '), thiefPlayerName: thief.player_name, replacementCardsByTarget };
          const stealRecorded = await applyGameActionCompletion({
            id: action.actionId,
            gameRoomId: freshRoom.id,
            playerId: thief.id,
            actionType: 'steal_confirm_complete',
            actionData: stealConfirmationAction,
            playerUpdates: stealUpdates
          });
          if (!stealRecorded) { shouldPersistActionLog = false; return; }
          shouldPersistActionLog = false;
          action = stealConfirmationAction;
          if (stealTargetIds.includes(currentPlayerId)) showDialog({ type: 'steal', title: 'THEFT RESOLVED', message: `${thief.player_name} (${CARD_RULES['7'].name}) chose 2 cards to keep.`, targetPlayer: stealTargets.map((target) => target.player_name).join(', '), amount: action.selectedCards.length });
          newActions = [...existingActions, stealConfirmationAction];
        }
        break;
      }
      case 'invest': {
        const investor = players.find(p => p.id === action.playerId);
        const upcomingPairs = filterPlayableDuelPairs(
          getUpcomingDuelPairs({ status: freshStatus, current_phase: freshPhase } as GameRoom),
          activeActionPlayers.map((player) => player.id)
        );
        const validBetTargets = new Set(upcomingPairs.flat());
        const investments = Array.isArray(action.investments) && action.investments.length > 0
          ? action.investments
          : action.targetId ? [{ targetId: action.targetId, amount: Math.max(Math.floor(Number(action.amount) || 0), 0) }] : [];
        const normalizedInvestments = investments.map((investment: any) => ({ targetId: investment.targetId, amount: Math.max(Math.floor(Number(investment.amount) || 0), 0) }));
        const uniqueInvestmentTargetIds = [...new Set(normalizedInvestments.map((investment: any) => investment.targetId))];
        const requestedBet = investments.reduce((sum: number, investment: any) => sum + Math.max(Math.floor(Number(investment.amount) || 0), 0), 0);
        const validInvestCount = action.claimCount === 2 ? normalizedInvestments.length === 2 : normalizedInvestments.length === 1;
        const validUniqueTargets = uniqueInvestmentTargetIds.length === normalizedInvestments.length;
        const latestInvestor = investor ? await getLatestFinancialState(investor.id, investor) : null;
        if (investor && latestInvestor && requestedBet > 0 && validInvestCount && validUniqueTargets && normalizedInvestments.every((investment: any) => validBetTargets.has(investment.targetId) && investment.amount > 0) && canAffordFromTotal(latestInvestor as Player, requestedBet, { allowInsured: true })) {
          const investorFinancialState = reserveInvestment(latestInvestor, requestedBet, { allowInsured: true });
          const investmentAction = { ...action, type: 'invest', playerId: action.playerId, targetId: normalizedInvestments[0]?.targetId, targetIds: normalizedInvestments.map((investment: any) => investment.targetId), investments: normalizedInvestments, amount: investorFinancialState.amount, claimedCard: action.claimedCard || 'J', claimCount: action.claimCount || 1, roundIndex: freshPhase.duel_round_index ?? 0 };
          const investmentRecorded = await applyGameActionCompletion({
            id: action.actionId,
            gameRoomId: freshRoom.id,
            playerId: investor.id,
            actionType: 'invest_complete',
            actionData: investmentAction,
            playerUpdates: [{
              playerId: investor.id,
              expected: latestInvestor,
              next: investorFinancialState
            }]
          });
          if (!investmentRecorded) { shouldPersistActionLog = false; return; }
          shouldPersistActionLog = false;
          action = investmentAction;
          newActions = [...existingActions, investmentAction];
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
        const blocker = players.find((player) => player.id === action.playerId);
        if (!blocker) { shouldPersistActionLog = false; break; }
        const latestBlocker = await getLatestFinancialState(blocker.id, blocker);
        if (!latestBlocker) { shouldPersistActionLog = false; break; }
        const blockerPaymentState = payBank(latestBlocker, Math.max(Number(action.amountPaid) || 0, 0), { allowInsured: false });
        action = { ...action, amountPaid: blockerPaymentState.amount, amount: blockerPaymentState.amount };
        const blockRecorded = await applyGameActionCompletion({
          id: action.actionId,
          gameRoomId: freshRoom.id,
          playerId: blocker.id,
          actionType: 'block_tax_complete',
          actionData: action,
          playerUpdates: blockerPaymentState.amount > 0 ? [{
            playerId: blocker.id,
            expected: latestBlocker,
            next: blockerPaymentState
          }] : []
        });
        if (!blockRecorded) { shouldPersistActionLog = false; return; }
        shouldPersistActionLog = false;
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
        action = { ...action, playerId: payer.id, taxerId, amount: amountToPay };
        const paymentRecorded = await applyGameActionCompletion({
          id: action.actionId,
          gameRoomId: freshRoom.id,
          playerId: payer.id,
          actionType: 'pay_tax_complete',
          actionData: action,
          playerUpdates: amountToPay > 0 ? [{
            playerId: payer.id,
            expected: latestPayer || payer,
            next: paymentState
          }] : []
        });
        if (!paymentRecorded) { shouldPersistActionLog = false; return; }
        shouldPersistActionLog = false;
        newActions = [...newActions, action]; break;
      }
      case 'block_steal': newActions = [...existingActions, action]; break;
      case 'accept_steal': newActions = [...existingActions, action]; break;
      case 'ignore_block': newActions = [...existingActions, action]; break;
      case 'ignore_blocks': newActions = [...existingActions, action]; break;
      case 'ignore_invest': newActions = [...existingActions, action]; break;
      case 'ignore_insurance': newActions = [...existingActions, { ...action, context: 'insurance' }]; break;
      case 'ignore_bribe': newActions = [...existingActions, { ...action, context: 'bribe' }]; break;
      case 'ignore_rearrange': newActions = [...existingActions, { ...action, context: 'rearrange_fixtures' }]; break;
      case 'ignore_lawsuit': {
        const target = players.find(p => p.id === action.playerId);
        const lastLawsuit = [...existingActions].reverse().find((claim: any) => claim.type === 'lawsuit' && ((claim.targetId === action.playerId) || (claim.targetIds || []).includes(action.playerId)));
        if (target && lastLawsuit) {
          const latestTarget = await getLatestFinancialState(target.id, target);
          if (!latestTarget) { shouldPersistActionLog = false; break; }
          const vulnerable = Math.max(getAvailableMoney(latestTarget as Player), 0);
          const lawsuitPercent = lastLawsuit.lawsuitPercent || 50;
          const lawsuitAmount = Math.floor(vulnerable * (lawsuitPercent / 100));
          const targetFinancialState = payBank(latestTarget, lawsuitAmount, { allowInsured: false });
          const lawsuitResponseAction = { ...action, context: 'lawsuit', claimCount: lastLawsuit.claimCount || 1, lawsuitAmount: targetFinancialState.amount };
          const lawsuitResponseRecorded = await applyGameActionCompletion({
            id: action.actionId,
            gameRoomId: freshRoom.id,
            playerId: target.id,
            actionType: 'ignore_lawsuit_complete',
            actionData: lawsuitResponseAction,
            playerUpdates: targetFinancialState.amount > 0 ? [{
              playerId: target.id,
              expected: latestTarget,
              next: targetFinancialState
            }] : []
          });
          if (!lawsuitResponseRecorded) { shouldPersistActionLog = false; return; }
          shouldPersistActionLog = false;
          action = lawsuitResponseAction;
          if (target.id === currentPlayerId) showDialog({ type: 'lawsuit', title: 'LAWSUIT ACCEPTED', message: `You accepted the lawsuit and lost $${lawsuitAmount} (${lawsuitPercent}% of unsecured funds).`, targetPlayer: target.player_name, amount: lawsuitAmount });
          newActions = [...existingActions, lawsuitResponseAction];
        } else { newActions = [...existingActions, action]; }
        break;
      }
      case 'call_bluff': {
        let actionsBeforeBluffResolution = existingActions;
        if (freshStatus === 'duel' || freshPhase?.phase === 'duel') { shouldPersistActionLog = false; break; }
        const latestActionsForBluff = await getLatestPhaseActions();
        const bluffBaseActions = latestActionsForBluff.length >= existingActions.length ? latestActionsForBluff : existingActions;
        const challengedClaimIndex = getBluffClaimIndex(bluffBaseActions, action);
        const challengedClaim = challengedClaimIndex === -1 ? null : bluffBaseActions[challengedClaimIndex];
        if (!challengedClaim) { shouldPersistActionLog = false; break; }
        const authoritativeClaimedCard = challengedClaim.claimedCard as CardType | undefined;
        if (!authoritativeClaimedCard || !CARDS[authoritativeClaimedCard]) { shouldPersistActionLog = false; return; }
        action.claimedCard = authoritativeClaimedCard;
        action.claimedCount = Math.min(Math.max(Number(challengedClaim.claimCount ?? challengedClaim.claimedCount) || 1, 1), 2);
        if (!isDoubleClaimAllowed(authoritativeClaimedCard)) action.claimedCount = 1;
        if (action.context === 'tax') action.taxerId = challengedClaim.playerId;
        if (action.context === 'block_tax') {
          action.taxerId = challengedClaim.taxerId;
          action.blockedAmount = Math.max(Number(challengedClaim.blockedAmount) || 0, 0);
        }
        const claimIdentity = challengedClaim.actionId
          ?? challengedClaim.ts
          ?? `${freshStatus}:${freshPhase.turnSequence ?? 0}:${challengedClaimIndex}`;
        action.actionId = await deterministicActionUuid(
          `${freshRoom.id}:call-bluff-completion:${action.context}:${claimIdentity}`
        );
        if (await repairCompletedAction(action.actionId, 'call_bluff_complete')) return;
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
        const { data: latestBluffPlayers, error: latestBluffPlayersError } = await supabase
          .from('players')
          .select('*')
          .eq('game_room_id', freshRoom.id)
          .order('player_index', { ascending: true });
        if (latestBluffPlayersError || !latestBluffPlayers?.length) {
          shouldPersistActionLog = false;
          return;
        }
        const bluffRoster = latestBluffPlayers as Player[];
        const bluffer = bluffRoster.find(p => p.id === action.targetPlayerId);
        const caller = bluffRoster.find(p => p.id === action.playerId);
        const lastTax = getRelevantTaxAction(bluffBaseActions, action.taxerId || (action.context === 'tax' ? action.targetPlayerId : undefined));
        if (!caller || !bluffer || !bluffer.cards) { shouldPersistActionLog = false; return; }
        if (action.context === 'tax' && lastTax) action.taxerId = lastTax.playerId;

        type MutablePlayerState = Pick<Player, 'money' | 'insurance_amount' | 'invested_amount' | 'cards' | 'is_active'>;
        const snapshotMutableState = (player: Player): MutablePlayerState => ({
          money: player.money,
          insurance_amount: player.insurance_amount,
          invested_amount: player.invested_amount,
          cards: [...(player.cards || [])],
          is_active: player.is_active
        });
        const expectedById = new Map<string, MutablePlayerState>(
          bluffRoster.map((player) => [player.id, snapshotMutableState(player)])
        );
        const nextById = new Map<string, Player>(
          bluffRoster.map((player) => [player.id, { ...player, cards: [...(player.cards || [])] }])
        );
        const getStagedPlayer = (playerId: string) => nextById.get(playerId);
        const stagePlayer = (player: Player) => nextById.set(player.id, { ...player, cards: [...(player.cards || [])] });
        const statesMatch = (first: MutablePlayerState, second: MutablePlayerState) =>
          first.money === second.money &&
          first.insurance_amount === second.insurance_amount &&
          first.invested_amount === second.invested_amount &&
          first.is_active === second.is_active &&
          first.cards.length === second.cards.length &&
          first.cards.every((card, index) => card === second.cards[index]);
        const postCommitUi: Array<() => void> = [];
        let bluffDialogResult: {
          blufferName: string;
          callerName: string;
          wasCorrect: boolean;
          loserName: string;
          lostMoney: boolean;
          lostCard: boolean;
        } | null = null;

        const claimedCount = action.claimedCount || 1;
        const actualCount = countMatchingCards(bluffer.cards || [], action.claimedCard);
        if (actualCount >= claimedCount) {
          let callerState: Player = { ...(getStagedPlayer(caller.id) || caller) };
          let blufferState: Player = { ...(getStagedPlayer(bluffer.id) || bluffer) };
          if (action.context === 'lawsuit') {
            const activeLawsuit = [...bluffBaseActions].reverse().find((entry: any) => entry.type === 'lawsuit' && entry.playerId === bluffer.id && ((entry.targetIds || [entry.targetId]).includes(caller.id)));
            const vulnerable = Math.max(getAvailableMoney(callerState), 0);
            const lawsuitPercent = activeLawsuit?.lawsuitPercent || 50;
            const lawsuitAmount = Math.floor(vulnerable * (lawsuitPercent / 100));
            if (lawsuitAmount > 0) {
              const callerLawsuitState = payBank(callerState, lawsuitAmount, { allowInsured: false });
              callerState = { ...callerState, ...callerLawsuitState };
              stagePlayer(callerState);
            }
            action.lawsuitPercent = lawsuitPercent;
          }
          const callerPenalty = calculateBluffPenalty(callerState, 1);
          callerState = callerPenalty.player;
          stagePlayer(callerState);
          bluffDialogResult = { blufferName: bluffer.player_name, callerName: caller.player_name, wasCorrect: false, loserName: caller.player_name, lostMoney: callerPenalty.lostMoney, lostCard: callerPenalty.lostCard };
          action.penaltyPlayerId = caller.id; action.penaltyLostMoney = callerPenalty.lostMoney; action.penaltyLostCard = callerPenalty.lostCard; action.penaltyLostCardType = callerPenalty.lostCardType; action.eliminatedPlayerId = callerPenalty.eliminated ? caller.id : null;
          const replacementResult = calculateRevealedCardReplacement(blufferState, action.claimedCard, claimedCount);
          blufferState = replacementResult.player; action.replacementCards = replacementResult.replacementCards; action.revealedPlayerId = bluffer.id;
          stagePlayer(blufferState);
          if (action.context === 'tax' && lastTax && action.claimedCard === 'K') {
            const taxAmount = lastTax.charges?.[caller.id] || 0;
            if (taxAmount > 0) {
              const callerTaxState = payBank(callerState, taxAmount, { allowInsured: false });
              callerState = { ...callerState, ...callerTaxState };
              stagePlayer(callerState);
              action.taxPaidAmount = callerTaxState.amount;
              action.amount = callerTaxState.amount;
            }
            action.taxerId = lastTax.playerId;
          }
          if (action.context === 'block_tax' && lastTax && action.claimedCard === 'K') { action.taxerId = lastTax.playerId; action.blockSucceeded = true; }
          action.wasCorrect = false;
        } else {
          const penaltyMultiplier = (claimedCount === 2 && actualCount === 0) ? 2 : 1;
          let blufferState: Player = { ...(getStagedPlayer(bluffer.id) || bluffer) };
          let cancelledClaimFee = 0;
          if (action.context === 'bribe') {
            const activeBribe = [...bluffBaseActions].reverse().find((entry: any) =>
              entry.type === 'bribe' && entry.playerId === bluffer.id
            );
            if (activeBribe) {
              for (const [targetId, amount] of Object.entries(activeBribe.bribeBreakdown || {})) {
                const latestTarget = getStagedPlayer(targetId);
                if (!latestTarget) continue;
                const restoredInsurance = moveMoneyToInsurance(latestTarget, Math.max(Number(amount) || 0, 0));
                stagePlayer({ ...latestTarget, ...restoredInsurance });
              }
              cancelledClaimFee = Math.max(Number(activeBribe.fee) || 0, 0);
              action.bribeCancelled = true;
              action.cancelledClaimActionId = activeBribe.actionId || null;
            }
          }
          if (action.context === 'rearrange_fixtures') {
            const activeRearrange = [...bluffBaseActions].reverse().find((entry: any) =>
              entry.type === 'rearrange_fixtures' && entry.playerId === bluffer.id
            );
            const targetIds: string[] = activeRearrange?.targetIds || [];
            if (targetIds.length === 2) {
              const currentRoundIndex = freshPhase.duel_round_index ?? 0;
              const revertedSchedule = (freshPhase.duel_schedule || []).map((round: string[][], roundIndex: number) => {
                if (roundIndex <= currentRoundIndex) return round;
                return round.map(([firstId, secondId]: string[]) => [
                  firstId === targetIds[0] ? targetIds[1] : firstId === targetIds[1] ? targetIds[0] : firstId,
                  secondId === targetIds[0] ? targetIds[1] : secondId === targetIds[1] ? targetIds[0] : secondId
                ]);
              });
              modifiedPhaseForUpdate = { ...freshPhase, duel_schedule: revertedSchedule };
              action.duelScheduleAfter = revertedSchedule;
              cancelledClaimFee = Math.max(Number(activeRearrange.fee) || 0, 0);
              action.rearrangeCancelled = true;
              action.cancelledClaimActionId = activeRearrange.actionId || null;
            }
          }
          if (cancelledClaimFee > 0) {
            const refundedBlufferState = receiveFromBank(blufferState, cancelledClaimFee);
            blufferState = { ...blufferState, ...refundedBlufferState };
            stagePlayer(blufferState);
            action.refundAmount = cancelledClaimFee;
          }
          const blufferPenalty = calculateBluffPenalty(blufferState, penaltyMultiplier);
          blufferState = blufferPenalty.player;
          stagePlayer(blufferState);
          bluffDialogResult = { blufferName: bluffer.player_name, callerName: caller.player_name, wasCorrect: true, loserName: bluffer.player_name, lostMoney: blufferPenalty.lostMoney, lostCard: blufferPenalty.lostCard };
          action.penaltyPlayerId = bluffer.id; action.penaltyLostMoney = blufferPenalty.lostMoney; action.penaltyLostCard = blufferPenalty.lostCard; action.penaltyLostCardType = blufferPenalty.lostCardType; action.eliminatedPlayerId = blufferPenalty.eliminated ? bluffer.id : null; action.penaltyMultiplier = penaltyMultiplier;
          if (action.context === 'lawsuit') {
            action.lawsuitCancelled = true;
            const penText = penaltyMultiplier === 2 ? '$200' : '$100';
            if (caller.id === currentPlayerId) postCommitUi.push(() => showDialog({ type: 'lawsuit', title: 'LAWSUIT CANCELED', message: `You called ${bluffer.player_name}'s bluff. Lawsuit canceled; they pay ${penText} penalty.`, targetPlayer: caller.player_name, amount: blufferPenalty.lostMoney ? 100 * penaltyMultiplier : 0 }));
            if (bluffer.id === currentPlayerId) postCommitUi.push(() => showDialog({ type: 'lawsuit', title: 'BLUFF CALLED!', message: `${caller.player_name} called your bluff. Lawsuit canceled and ${penText} penalty applied.`, targetPlayer: bluffer.player_name, amount: blufferPenalty.lostMoney ? 100 * penaltyMultiplier : 0 }));
          }
          if (action.context === 'block_tax' && lastTax) {
            const blockedTaxAction = [...bluffBaseActions].reverse().find((entry: any) =>
              entry.type === 'block_tax' &&
              entry.playerId === bluffer.id &&
              (entry.taxerId ?? lastTax.playerId) === lastTax.playerId
            );
            const taxAmount = action.blockedAmount ?? blockedTaxAction?.blockedAmount ?? Math.max((lastTax.charges?.[bluffer.id] || 0) - (blockedTaxAction?.amountPaid || 0), 0);
            if (taxAmount > 0) {
              const blufferTaxState = payBank(blufferState, taxAmount, { allowInsured: false });
              blufferState = { ...blufferState, ...blufferTaxState };
              stagePlayer(blufferState);
              action.taxPaidAmount = blufferTaxState.amount;
              action.reappliedTaxAmount = blufferTaxState.amount;
            }
            action.taxerId = lastTax.playerId;
          }
          if (action.context === 'tax' && lastTax) {
            const durableTaxResponses = await loadDurableTurnActions();
            const taxActionsForRefund = mergeActionLists(bluffBaseActions, durableTaxResponses);
            const taxIndex = [...taxActionsForRefund].reduceRight((position: number, entry: any, index: number) =>
              position !== -1
                ? position
                : entry.type === 'tax' && entry.playerId === lastTax.playerId && (!lastTax.actionId || entry.actionId === lastTax.actionId)
                  ? index
                  : -1, -1);
            const paidByPlayer = new Map<string, number>();
            const responsesAfterTax = taxIndex === -1 ? [] : taxActionsForRefund.slice(taxIndex + 1);
            responsesAfterTax.forEach((response: any) => {
              let paidAmount = 0;
              if (response.type === 'pay_tax') paidAmount = Math.max(Number(response.amount) || 0, 0);
              if (response.type === 'block_tax') paidAmount = Math.max(Number(response.amountPaid) || 0, 0);
              if (response.type === 'call_bluff' && response.context === 'block_tax' && response.wasCorrect === true) {
                paidAmount = Math.max(Number(response.taxPaidAmount ?? response.reappliedTaxAmount) || 0, 0);
              }
              if (paidAmount > 0 && response.playerId) {
                paidByPlayer.set(response.playerId, (paidByPlayer.get(response.playerId) || 0) + paidAmount);
              }
            });
            const taxRefunds: Record<string, number> = {};
            for (const [payerId, refundAmount] of paidByPlayer.entries()) {
              const latestPayer = getStagedPlayer(payerId);
              if (!latestPayer) continue;
              const refundState = receiveFromBank(latestPayer, refundAmount);
              stagePlayer({ ...latestPayer, ...refundState });
              taxRefunds[payerId] = refundState.amount;
            }
            action.taxerId = lastTax.playerId;
            action.taxCancelled = true;
            action.taxRefunds = taxRefunds;
          }
          action.wasCorrect = true;
          if (action.context === 'steal' && action.claimedCard === '7') {
            action.stealCancelled = true;
            if (caller.id === currentPlayerId) postCommitUi.push(() => showDialog({ type: 'steal', title: 'STEAL CANCELED!', message: `You called ${bluffer.player_name}'s bluff. The steal is canceled.`, targetPlayer: caller.player_name }));
            if (bluffer.id === currentPlayerId) postCommitUi.push(() => showDialog({ type: 'steal', title: 'STEAL CANCELED!', message: `${caller.player_name} called your bluff. You can't steal their cards.`, targetPlayer: bluffer.player_name }));
          }
          if (action.context === 'invest' && action.claimedCard === 'J') {
            const investAction = [...bluffBaseActions].reverse().find((a) => a.type === 'invest' && a.playerId === bluffer.id);
            const releasedStake = investAction?.amount || 0;
            if (releasedStake > 0) {
              const releasedInvestmentState = releaseInvestment(blufferState, releasedStake);
              blufferState = { ...blufferState, ...releasedInvestmentState };
              stagePlayer(blufferState);
            }
            action.investCancelled = true; action.refundAmount = releasedStake; action.cancelledClaimActionId = investAction?.actionId || null;
            if (investAction) {
              actionsBeforeBluffResolution = bluffBaseActions.map((entry: any) =>
                entry === investAction ? { ...entry, cancelled: true, cancelledByActionId: action.actionId } : entry
              );
            }
            const penText = penaltyMultiplier === 2 ? '$200' : '$100';
            if (caller.id === currentPlayerId) postCommitUi.push(() => showDialog({ type: 'invest', title: 'INVESTMENT CANCELED!', message: `You called ${bluffer.player_name}'s bluff. Their investment was canceled.`, targetPlayer: caller.player_name, amount: releasedStake }));
            if (bluffer.id === currentPlayerId) postCommitUi.push(() => showDialog({ type: 'invest', title: 'BLUFF CALLED!', message: `${caller.player_name} called your bluff! You didn't have ${CARD_RULES.J.name}. Investment canceled and ${penText} penalty applied.`, targetPlayer: bluffer.player_name, amount: (blufferPenalty.lostMoney ? 100 * penaltyMultiplier : 0) }));
          }
          if (action.context === 'block_steal') {
            const stealAction = [...bluffBaseActions].reverse().find(a => a.type === 'steal' && a.playerId === caller.id && a.targetId === bluffer.id && a.claimedCard === '7');
            if (stealAction && caller.id === currentPlayerId) postCommitUi.push(() => setCardSelection({ action: 'steal_after_bluff', targetPlayer: bluffer.player_name, amount: 2 }));
          }
          if (action.context === 'insurance') {
            const insuranceAction = [...bluffBaseActions].reverse().find(a => a.type === 'insurance' && a.playerId === bluffer.id && a.claimedCard === '4');
            if (insuranceAction) {
              const insuranceAmount = insuranceAction.amount || 0;
              const removedInsuranceState = removeInsurance(blufferState, insuranceAmount);
              blufferState = { ...blufferState, ...removedInsuranceState };
              stagePlayer(blufferState);
              action.wasCorrect = true; action.insuranceCancelled = true; action.refundAmount = removedInsuranceState.amount;
              const penText = penaltyMultiplier === 2 ? '$200' : '$100';
              if (caller.id === currentPlayerId) postCommitUi.push(() => showDialog({ type: 'insurance', title: 'BLUFF CALLED!', message: `You called ${bluffer.player_name}'s bluff. They can't secure the money and lose ${penText}.`, targetPlayer: caller.player_name, amount: 100 * penaltyMultiplier }));
              if (bluffer.id === currentPlayerId) postCommitUi.push(() => showDialog({ type: 'insurance', title: 'BLUFF CALLED!', message: `${caller.player_name} called your bluff! You can't secure the money and lose ${penText} penalty.`, targetPlayer: bluffer.player_name, amount: blufferPenalty.lostMoney ? 100 * penaltyMultiplier : 0 }));
            }
          }
        }
        const playerUpdates: CompletionPlayerUpdate[] = [];
        for (const [playerId, nextPlayer] of nextById.entries()) {
          const expected = expectedById.get(playerId);
          if (!expected) continue;
          const next = snapshotMutableState(nextPlayer);
          if (!statesMatch(expected, next)) playerUpdates.push({ playerId, expected, next });
        }
        const bluffRecorded = await applyGameActionCompletion({
          id: action.actionId,
          gameRoomId: freshRoom.id,
          playerId: action.playerId,
          actionType: 'call_bluff_complete',
          actionData: action,
          playerUpdates
        });
        if (!bluffRecorded) { shouldPersistActionLog = false; return; }
        const { data: canonicalBluffRow } = await supabase
          .from('game_action_completions')
          .select('action_data')
          .eq('id', action.actionId)
          .eq('game_room_id', freshRoom.id)
          .eq('action_type', 'call_bluff_complete')
          .maybeSingle();
        if (!canonicalBluffRow?.action_data) { shouldPersistActionLog = false; return; }
        action = canonicalBluffRow.action_data;
        if (action.duelScheduleAfter) {
          modifiedPhaseForUpdate = { ...freshPhase, duel_schedule: action.duelScheduleAfter };
        }
        shouldPersistActionLog = false;
        if (bluffDialogResult) setBluffResultDialog(bluffDialogResult);
        postCommitUi.forEach((effect) => effect());
        newActions = [...actionsBeforeBluffResolution, action]; break;
      }
      case 'chicken_out': {
        const chickenPlayer = players.find(p => p.id === action.playerId);
        const latestChickenState = chickenPlayer ? await getLatestFinancialState(chickenPlayer.id, chickenPlayer) : null;
        if (chickenPlayer && latestChickenState) {
          const chickenFinancialState = receiveFromBank(latestChickenState, 25);
          const chickenAction = { ...action, amount: chickenFinancialState.amount };
          const chickenRecorded = await applyGameActionCompletion({
            id: action.actionId,
            gameRoomId: freshRoom.id,
            playerId: chickenPlayer.id,
            actionType: 'chicken_out_complete',
            actionData: chickenAction,
            playerUpdates: [{
              playerId: chickenPlayer.id,
              expected: latestChickenState,
              next: chickenFinancialState
            }]
          });
          if (!chickenRecorded) { shouldPersistActionLog = false; return; }
          shouldPersistActionLog = false;
          action = chickenAction;
          newActions = [...existingActions, chickenAction];
        }
        break;
      }
      case 'rearrange_fixtures': {
        const fixer = players.find(p => p.id === action.playerId);
        if (!fixer || action.claimedCard !== 'Q') { newActions = [...existingActions, action]; break; }
        const latestFixer = await getLatestFinancialState(fixer.id, fixer);
        const cost = action.claimCount === 2 ? 50 : 25;
        if (!latestFixer || !canAffordFromTotal(latestFixer as Player, cost, { allowInsured: false })) { newActions = [...existingActions, action]; break; }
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
        modifiedPhaseForUpdate = { ...freshPhase, duel_schedule: modifiedSchedule };
        const fixerFinancialState = payBank(latestFixer, cost, { allowInsured: false });
        const rearrangeAction = { ...action, fee: cost, targetIds, targetId: targetIds[0], targetPlayerName: targetIds.map(id => players.find(p => p.id === id)?.player_name || '').join(', '), duelScheduleAfter: modifiedSchedule };
        const rearrangeRecorded = await applyGameActionCompletion({
          id: action.actionId,
          gameRoomId: freshRoom.id,
          playerId: fixer.id,
          actionType: 'rearrange_fixtures_complete',
          actionData: rearrangeAction,
          playerUpdates: [{
            playerId: fixer.id,
            expected: latestFixer,
            next: fixerFinancialState
          }]
        });
        if (!rearrangeRecorded) { shouldPersistActionLog = false; return; }
        shouldPersistActionLog = false;
        action = rearrangeAction;
        newActions = [...existingActions, rearrangeAction];
        break;
      }
      case 'duel_card': {
        const duelPairs: string[][] = freshPhase.duel_pairs || freshPhase.duel_schedule?.[freshPhase.duel_round_index || 0] || [];
        const myPair = getCurrentDuelPair(duelPairs, freshPhase.pairs_resolved || []);
        if (!myPair?.includes(action.playerId)) { shouldPersistActionLog = false; break; }
        const roundIndex = freshPhase.duel_round_index ?? 0;
        const submissionId = await deterministicActionUuid(`${gameRoom.id}:duel:${roundIndex}:${action.playerId}`);
        action = { ...action, actionId: submissionId, roundIndex };
        const { error: submissionError } = await supabase.from('game_actions').insert({
          id: submissionId,
          game_room_id: freshRoom.id,
          player_id: action.playerId,
          action_type: 'duel_card',
          action_data: action
        });
        if (submissionError && submissionError.code !== '23505') {
          console.warn('Could not persist duel card submission:', submissionError);
          break;
        }
        shouldPersistActionLog = false;
        const { data: loggedDuelCards } = await supabase
          .from('game_actions')
          .select('action_data')
          .eq('game_room_id', freshRoom.id)
          .eq('action_type', 'duel_card');
        const durableRoundCards = (loggedDuelCards || [])
          .map((row: any) => row.action_data)
          .filter((entry: any) => entry.roundIndex === roundIndex);
        newActions = mergeActionLists(existingActions, durableRoundCards);
        const pairActions = newActions.filter((a: any) =>
          a.type === 'duel_card' &&
          (a.roundIndex ?? roundIndex) === roundIndex &&
          (a.playerId === myPair[0] || a.playerId === myPair[1])
        );
        const a1 = pairActions.find((a: any) => a.playerId === myPair[0]);
        const a2 = pairActions.find((a: any) => a.playerId === myPair[1]);
        if (!a1 || !a2) {
          const { data: latestWaitingRoom } = await supabase
            .from('game_rooms').select('status, current_phase').eq('id', gameRoom.id).maybeSingle();
          if (latestWaitingRoom?.status === 'duel' && (latestWaitingRoom.current_phase?.duel_round_index ?? 0) === roundIndex) {
            const mergedWaitingActions = mergeActionLists(latestWaitingRoom.current_phase?.actions || [], newActions);
            await supabase.from('game_rooms').update({
              current_phase: { ...latestWaitingRoom.current_phase, actions: mergedWaitingActions }
            })
              .eq('id', gameRoom.id)
              .eq('status', 'duel')
              .contains('current_phase', { turnSequence: latestWaitingRoom.current_phase?.turnSequence ?? 0 });
          }
          duelPhaseWasPersisted = true;
          break;
        }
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
          const settlementLockId = await deterministicActionUuid(
            `${gameRoom.id}:duel-settlement:${latestRoundBeforeDuelSettlement}:${currentPairKey}`
          );
          const settlementCompleteId = await deterministicActionUuid(`${settlementLockId}:complete`);
          const { data: completedDuelSettlement } = await supabase
            .from('game_action_completions')
            .select('action_data')
            .eq('id', settlementCompleteId)
            .eq('game_room_id', freshRoom.id)
            .eq('action_type', 'duel_settlement_complete')
            .maybeSingle();
          if (completedDuelSettlement?.action_data?.actions) {
            const completedActions = mergeDuelSettlementActions(
              latestPhaseBeforeDuelSettlement.actions || [],
              completedDuelSettlement.action_data.actions
            );
            const completedResolvedPairs = [...(latestPhaseBeforeDuelSettlement.pairs_resolved || [])];
            if (!completedResolvedPairs.some((pair: string[]) => getPairKey(pair) === currentPairKey)) {
              completedResolvedPairs.push(myPair);
            }
            const recoveredSequence = (latestPhaseBeforeDuelSettlement.turnSequence ?? 0) + 1;
            const recoveredPhase = {
              ...latestPhaseBeforeDuelSettlement,
              turnSequence: recoveredSequence,
              actionRevision: 0,
              actions: completedActions,
              pairs_resolved: completedResolvedPairs
            };
            const { data: recoveredRoom } = await supabase.from('game_rooms').update({ current_phase: recoveredPhase })
              .eq('id', gameRoom.id)
              .eq('status', 'duel')
              .contains('current_phase', { turnSequence: latestPhaseBeforeDuelSettlement.turnSequence ?? 0 })
              .select('id')
              .maybeSingle();
            duelPhaseWasPersisted = true;
            if (recoveredRoom) {
              const recoveredKeys = new Set(completedResolvedPairs.map((pair: string[]) => getPairKey(pair)));
              const allRecovered = duelPairs.every((pair: string[]) => recoveredKeys.has(getPairKey(pair)));
              if (allRecovered) {
                await advanceAfterDuelRound(recoveredPhase, completedActions, latestRoundBeforeDuelSettlement);
              }
            }
            break;
          }
          const settlementLockAcquired = await acquireActionLock({
            id: settlementLockId,
            gameRoomId: freshRoom.id,
            playerId: action.playerId,
            actionType: 'duel_settlement_lock',
          actionData: {
            type: 'duel_settlement_lock',
            pair: myPair,
            pairKey: currentPairKey,
            roundIndex: latestRoundBeforeDuelSettlement
          },
          ttlSeconds: 120
          });
          if (!settlementLockAcquired) {
            duelPhaseWasPersisted = true;
            break;
          }
          const completionExists = async (completionId: string, completionType: string) => {
            const { data } = await supabase
              .from('game_action_completions')
              .select('id')
              .eq('id', completionId)
              .eq('game_room_id', freshRoom.id)
              .eq('action_type', completionType)
              .maybeSingle();
            return Boolean(data);
          };
          const replaceRevealedCard = async (player: Player, revealedCard: string) => {
            const cardCompletionId = await deterministicActionUuid(`${settlementLockId}:card:${player.id}`);
            if (await completionExists(cardCompletionId, 'duel_card_replacement_complete')) return true;
            const { data: latestCardPlayer } = await supabase
              .from('players')
              .select('cards, is_active')
              .eq('id', player.id)
              .maybeSingle();
            const latestCards = (latestCardPlayer?.cards || []) as CardType[];
            const revealedIndex = latestCards.indexOf(revealedCard as CardType);
            if (revealedIndex < 0) return false;
            const replacement = generateFreshCards(1)[0];
            const newHand = [...latestCards];
            newHand[revealedIndex] = replacement;
            return applyGameActionCompletion({
              id: cardCompletionId,
              gameRoomId: freshRoom.id,
              playerId: player.id,
              actionType: 'duel_card_replacement_complete',
              actionData: {
                type: 'duel_card_replacement_complete',
                pairKey: currentPairKey,
                roundIndex: latestRoundBeforeDuelSettlement,
                playerId: player.id,
                revealedCard,
                replacement
              },
              playerUpdates: [{
                playerId: player.id,
                expected: { cards: latestCards, is_active: latestCardPlayer?.is_active ?? true },
                next: { cards: newHand, is_active: newHand.length > 0 }
              }]
            });
          };
          const settleInvestments = async (winnerId: string | null, loserId: string | null, isDraw: boolean) => {
            const cancelledInvestmentIds = new Set(
              newActions
                .filter((entry: any) => entry.type === 'call_bluff' && entry.context === 'invest' && entry.wasCorrect === true && entry.cancelledClaimActionId)
                .map((entry: any) => entry.cancelledClaimActionId)
            );
            const investActions = newActions.flatMap((entry: any) => {
              if (entry.type !== 'invest' || entry.cancelled || cancelledInvestmentIds.has(entry.actionId)) return [];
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
            for (const [investorId, agg] of Object.entries(byInvestor)) {
              investmentBonus += !isDraw ? agg.onWinner * 2 : 0;
              loserLostInvestment += isDraw ? agg.totalOnPair : agg.onLoser;
              const investorCompletionId = await deterministicActionUuid(`${settlementLockId}:investor:${investorId}`);
              if (!await completionExists(investorCompletionId, 'duel_investor_settlement_complete')) {
                const fallbackInvestor = players.find(p => p.id === investorId);
                const investor = await getLatestFinancialState(investorId, fallbackInvestor);
                if (!investor) return null;
                const releasedInvestmentState = releaseInvestment(investor, agg.totalOnPair);
                if (releasedInvestmentState.amount !== agg.totalOnPair) return null;
                let settledInvestorState = { ...investor, ...releasedInvestmentState };
                if (isDraw) { const drawLossState = payBank(settledInvestorState, agg.totalOnPair, { allowInsured: false }); settledInvestorState = { ...settledInvestorState, ...drawLossState }; }
                else {
                  if (agg.onLoser > 0) { const losingStakeState = payBank(settledInvestorState, agg.onLoser, { allowInsured: false }); settledInvestorState = { ...settledInvestorState, ...losingStakeState }; }
                  if (agg.onWinner > 0) { const winningBonusState = receiveFromBank(settledInvestorState, agg.onWinner); settledInvestorState = { ...settledInvestorState, ...winningBonusState }; }
                }
                const investorSettled = await applyGameActionCompletion({
                  id: investorCompletionId,
                  gameRoomId: freshRoom.id,
                  playerId: investorId,
                  actionType: 'duel_investor_settlement_complete',
                  actionData: {
                    type: 'duel_investor_settlement_complete',
                    pairKey: currentPairKey,
                    roundIndex: latestRoundBeforeDuelSettlement,
                    playerId: investorId,
                    totalOnPair: agg.totalOnPair,
                    onWinner: agg.onWinner,
                    onLoser: agg.onLoser,
                    isDraw
                  },
                  playerUpdates: [{
                    playerId: investorId,
                    expected: investor,
                    next: settledInvestorState
                  }]
                });
                if (!investorSettled) return null;
              }
            }

            if (winnerId && !isDraw) {
              const winnerCompletionId = await deterministicActionUuid(`${settlementLockId}:winner:${winnerId}`);
              if (!await completionExists(winnerCompletionId, 'duel_winner_payout_complete')) {
                const fallbackWinner = players.find((player) => player.id === winnerId);
                const latestWinner = await getLatestFinancialState(winnerId, fallbackWinner);
                if (!latestWinner) return null;
                const winnerFinancialState = receiveFromBank(latestWinner, 100);
                const winnerPaid = await applyGameActionCompletion({
                  id: winnerCompletionId,
                  gameRoomId: freshRoom.id,
                  playerId: winnerId,
                  actionType: 'duel_winner_payout_complete',
                  actionData: {
                    type: 'duel_winner_payout_complete',
                    pairKey: currentPairKey,
                    roundIndex: latestRoundBeforeDuelSettlement,
                    playerId: winnerId,
                    amount: 100
                  },
                  playerUpdates: [{
                    playerId: winnerId,
                    expected: latestWinner,
                    next: winnerFinancialState
                  }]
                });
                if (!winnerPaid) return null;
              }
            }

            // Remove only this pair's stakes; bets on later fixtures remain.
            newActions = newActions.flatMap((phaseAction: any) => {
              if (phaseAction.type !== 'invest') return [phaseAction];
              const phaseInvestments = Array.isArray(phaseAction.investments) && phaseAction.investments.length > 0
                ? phaseAction.investments : phaseAction.targetId ? [{ targetId: phaseAction.targetId, amount: phaseAction.amount }] : [];
              const remainingInvestments = phaseInvestments.filter((investment: any) => !pairTargets.includes(investment.targetId));
              if (remainingInvestments.length === 0) return [];
              return [{ ...phaseAction, targetId: remainingInvestments[0].targetId, targetIds: remainingInvestments.map((investment: any) => investment.targetId), investments: remainingInvestments, amount: remainingInvestments.reduce((sum: number, investment: any) => sum + Math.max(Number(investment.amount) || 0, 0), 0) }];
            });
            return { winnerGained: winnerId && !isDraw ? 100 : 0, investmentBonus, loserLostInvestment };
          };
          if (result && result.playerId && result.loserId) {
            const winnerPlayer = players.find(p => p.id === result.playerId)!;
            const loserPlayer = players.find(p => p.id === result.loserId)!;
            const winnerAction = a1.playerId === result.playerId ? a1 : a2;
            const loserAction = a1.playerId === result.loserId ? a1 : a2;
            const settlementSummary = await settleInvestments(winnerPlayer.id, loserPlayer.id, false);
            if (!settlementSummary || !await replaceRevealedCard(p1, a1.card) || !await replaceRevealedCard(p2, a2.card)) {
              duelPhaseWasPersisted = true;
              break;
            }
            setDuelResultDialog({ winnerName: winnerPlayer.player_name, loserName: loserPlayer.player_name, winnerCard: winnerAction.card, loserCard: loserAction.card, winnerGained: settlementSummary.winnerGained, investmentBonus: settlementSummary.investmentBonus, loserLostInvestment: settlementSummary.loserLostInvestment });
            newActions = [...newActions, { type: 'duel_result', actionId: crypto.randomUUID(), phaseStatus: 'duel', turnSequence: freshPhase.turnSequence ?? 0, pair: myPair, roundIndex: freshPhase.duel_round_index ?? 0, winnerId: winnerPlayer.id, loserId: loserPlayer.id, winnerName: winnerPlayer.player_name, loserName: loserPlayer.player_name, winnerCard: winnerAction.card, loserCard: loserAction.card, winnerGained: settlementSummary.winnerGained, investmentBonus: settlementSummary.investmentBonus, loserLostInvestment: settlementSummary.loserLostInvestment }];
          } else {
            const settlementSummary = await settleInvestments(null, null, true);
            if (!settlementSummary || !await replaceRevealedCard(p1, a1.card) || !await replaceRevealedCard(p2, a2.card)) {
              duelPhaseWasPersisted = true;
              break;
            }
            setDuelResultDialog({ winnerName: 'DRAW', loserName: 'DRAW', winnerCard: a1.card, loserCard: a2.card, winnerGained: settlementSummary.winnerGained, investmentBonus: settlementSummary.investmentBonus, loserLostInvestment: settlementSummary.loserLostInvestment });
            newActions = [...newActions, { type: 'duel_result', actionId: crypto.randomUUID(), phaseStatus: 'duel', turnSequence: freshPhase.turnSequence ?? 0, pair: myPair, roundIndex: freshPhase.duel_round_index ?? 0, winnerId: null, loserId: null, winnerName: 'DRAW', loserName: 'DRAW', winnerCard: a1.card, loserCard: a2.card, winnerGained: settlementSummary.winnerGained, investmentBonus: settlementSummary.investmentBonus, loserLostInvestment: settlementSummary.loserLostInvestment }];
          }
          const settlementCompleted = await applyGameActionCompletion({
            id: settlementCompleteId,
            gameRoomId: freshRoom.id,
            playerId: action.playerId,
            actionType: 'duel_settlement_complete',
            actionData: {
              type: 'duel_settlement_complete',
              pair: myPair,
              pairKey: currentPairKey,
              roundIndex: latestRoundBeforeDuelSettlement,
              actions: newActions
            }
          });
          if (!settlementCompleted) {
            duelPhaseWasPersisted = true;
            break;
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
          const mergedActions = mergeDuelSettlementActions(latestPhaseForDuelResolution.actions || [], newActions);
          const mergedResolved = [...(latestPhaseForDuelResolution.pairs_resolved || [])];
          resolved.forEach((pair: string[]) => {
            if (!mergedResolved.some((resolvedPair: string[]) => getPairKey(resolvedPair) === getPairKey(pair))) {
              mergedResolved.push(pair);
            }
          });
          const nextDuelSequence = (latestPhaseForDuelResolution.turnSequence ?? 0) + 1;
          const resolvedPhase = { ...latestPhaseForDuelResolution, turnSequence: nextDuelSequence, actionRevision: 0, actions: mergedActions, pairs_resolved: mergedResolved };
          const { data: persistedDuelResolution } = await supabase.from('game_rooms').update({ current_phase: resolvedPhase })
            .eq('id', gameRoom.id)
            .eq('status', 'duel')
            .contains('current_phase', { turnSequence: latestPhaseForDuelResolution.turnSequence ?? 0 })
            .select('id')
            .maybeSingle();
          duelPhaseWasPersisted = true;
          if (!persistedDuelResolution) break;
          const resolvedPairKeys = new Set(mergedResolved.map((pair: string[]) => getPairKey(pair)));
          const allResolved = duelPairs.every((pair: string[]) => resolvedPairKeys.has(getPairKey(pair)));
          if (allResolved) { const roundIndex = freshPhase.duel_round_index || 0; await advanceAfterDuelRound(resolvedPhase, mergedActions, roundIndex); }
        }
        break;
      }
    }

    if (isTurnResumeAction) {
      const durableTurnActions = await loadDurableTurnActions();
      newActions = mergeActionLists(existingActions, durableTurnActions);
      const recoveredSchedule = [...newActions].reverse().find((entry: any) => entry.duelScheduleAfter)?.duelScheduleAfter;
      if (recoveredSchedule) modifiedPhaseForUpdate = { ...freshPhase, duel_schedule: recoveredSchedule };
    }

    if (shouldPersistActionLog) {
      const durableAction = [...newActions].reverse().find((entry: any) => entry.actionId === action.actionId) || action;
      const { data: actionProjected, error: actionLogError } = await supabase.rpc('record_game_action_and_project', {
        p_action_id: action.actionId,
        p_game_room_id: freshRoom.id,
        p_player_id: durableAction.playerId || action.playerId,
        p_action_type: durableAction.type || action.type,
        p_action_data: durableAction
      });
      if (actionLogError) {
        const missingProjectionFunction = actionLogError.code === 'PGRST202' || actionLogError.code === '42883';
        if (!missingProjectionFunction) {
          console.warn('Could not record and share game action:', actionLogError);
          return;
        }
        // Compatibility for databases that have not applied the projection
        // migration yet. The normal phase-persistence path below still runs.
        const { error: fallbackActionLogError } = await supabase.from('game_actions').insert({
          id: action.actionId,
          game_room_id: freshRoom.id,
          player_id: durableAction.playerId || action.playerId,
          action_type: durableAction.type || action.type,
          action_data: durableAction
        });
        if (fallbackActionLogError && fallbackActionLogError.code !== '23505') {
          console.warn('Could not persist game action:', fallbackActionLogError);
          return;
        }
      } else if (actionProjected !== true) {
        console.warn('Game action was recorded but its response window had already closed.');
        return;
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
        'ignore_bribe',
        'ignore_rearrange',
        'ignore_lawsuit',
        'accept_steal',
        'steal_confirm',
      ]);
      if (action.type === 'chicken_out') return true;
      if (!freshPhase) return false;
      const activePlayers = players.filter(p => p.is_active);
      const currentTurnPlayerId = freshPhase.currentPlayerId
        || activePlayers[freshPhase.currentPlayerIndex || 0]?.id;
      const currentTurnSequence = freshPhase.turnSequence ?? 0;
      const isCurrentTurnAction = (entry: any) =>
        (entry.turnSequence ?? currentTurnSequence) === currentTurnSequence &&
        (entry.phaseStatus ?? freshStatus) === freshStatus;
      const newTurnActions = newActions.filter(isCurrentTurnAction);
      const existingTurnActions = existingActions.filter(isCurrentTurnAction);
      if (isTurnResumeAction && newTurnActions.some((entry: any) => entry.type === 'chicken_out' && entry.playerId === currentTurnPlayerId)) return true;
      const lastTaxIdx = [...newTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'tax' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastTaxIdx !== -1) {
        const previousLastTaxIdx = [...existingTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'tax' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasTaxResolvedBefore = previousLastTaxIdx !== -1 && getTaxResolutionStatus(existingTurnActions, previousLastTaxIdx).resolved;
        const taxResolution = getTaxResolutionStatus(newTurnActions, lastTaxIdx);
        if (!taxResolution.resolved) return false;
        return isTurnResumeAction || !wasTaxResolvedBefore;
      }
      const lastLawsuitIdx = [...newTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'lawsuit' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastLawsuitIdx !== -1) {
        const lastLawsuit = newTurnActions[lastLawsuitIdx];
        const lawsuitTargetIds: string[] = lastLawsuit.targetIds || (lastLawsuit.targetId ? [lastLawsuit.targetId] : []);
        const afterLawsuit = newTurnActions.slice(lastLawsuitIdx + 1);
        const previousLastLawsuitIdx = [...existingTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'lawsuit' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasLawsuitResolvedBefore = previousLastLawsuitIdx !== -1 ? (() => {
          const previousLawsuit = existingTurnActions[previousLastLawsuitIdx];
          const previousTargetIds: string[] = previousLawsuit.targetIds || (previousLawsuit.targetId ? [previousLawsuit.targetId] : []);
          const previousAfter = existingTurnActions.slice(previousLastLawsuitIdx + 1);
          const previousCancelled = previousAfter.some((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && entry.wasCorrect === true);
          const previousIgnored = new Set(previousAfter.filter((entry: any) => entry.type === 'ignore_lawsuit').map((entry: any) => entry.playerId));
          const previousWrongCalls = new Set(previousAfter.filter((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && entry.targetPlayerId === previousLawsuit.playerId && entry.wasCorrect === false).map((entry: any) => entry.playerId));
          return previousCancelled || previousTargetIds.every((targetId) => previousIgnored.has(targetId) || previousWrongCalls.has(targetId));
        })() : false;
        const lawsuitCancelledByBluff = afterLawsuit.some((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && entry.wasCorrect === true);
        const ignoredTargetIds = new Set(afterLawsuit.filter((entry: any) => entry.type === 'ignore_lawsuit').map((entry: any) => entry.playerId));
        const wrongBluffResolvedTargetIds = new Set(afterLawsuit.filter((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && entry.targetPlayerId === lastLawsuit.playerId && entry.wasCorrect === false).map((entry: any) => entry.playerId));
        const lawsuitResolved = lawsuitCancelledByBluff || lawsuitTargetIds.every((targetId) => ignoredTargetIds.has(targetId) || wrongBluffResolvedTargetIds.has(targetId));
        if (!lawsuitResolved) return false;
        if (isTurnResumeAction) return true;
        if ((action.type === 'call_bluff' && action.context === 'lawsuit') || action.type === 'ignore_lawsuit') return !wasLawsuitResolvedBefore;
      }
      const lastStealIdx = [...newTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'steal' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastStealIdx !== -1) {
        const lastSteal = newTurnActions[lastStealIdx];
        const stealTargetIds: string[] = lastSteal.targetIds || (lastSteal.targetId ? [lastSteal.targetId] : []);
        const afterSteal = newTurnActions.slice(lastStealIdx + 1);
        const previousLastStealIdx = [...existingTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'steal' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasStealResolvedBefore = previousLastStealIdx !== -1 ? (() => {
          const previousSteal = existingTurnActions[previousLastStealIdx];
          const previousTargetIds: string[] = previousSteal.targetIds || (previousSteal.targetId ? [previousSteal.targetId] : []);
          const previousAfter = existingTurnActions.slice(previousLastStealIdx + 1);
          const previousCorrectCall = previousAfter.some((a: any) => a.type === 'call_bluff' && a.context === 'steal' && previousTargetIds.includes(a.playerId) && a.targetPlayerId === previousSteal.playerId && a.wasCorrect === true);
          const previousConfirmed = previousAfter.some((a: any) => a.type === 'steal_confirm' && a.playerId === previousSteal.playerId && (a.targetIds || [a.targetId]).every((targetId: string) => previousTargetIds.includes(targetId)));
          return previousCorrectCall || previousConfirmed;
        })() : false;
        const wasCorrectStealBluffCalled = afterSteal.some((a: any) => a.type === 'call_bluff' && a.context === 'steal' && stealTargetIds.includes(a.playerId) && a.targetPlayerId === lastSteal.playerId && a.wasCorrect === true);
        const acceptedTargets = new Set(afterSteal.filter((entry: any) => entry.type === 'accept_steal' && (entry.thiefId === lastSteal.playerId || !entry.thiefId)).map((entry: any) => entry.playerId));
        const wasStealConfirmed = afterSteal.some((a: any) => a.type === 'steal_confirm' && a.playerId === lastSteal.playerId && (a.targetIds || [a.targetId]).every((targetId: string) => stealTargetIds.includes(targetId)));
        const stealResolved = wasCorrectStealBluffCalled || wasStealConfirmed || (stealTargetIds.length > 1 && acceptedTargets.size >= stealTargetIds.length && wasStealConfirmed);
        if (!stealResolved) return false;
        return (wasCorrectStealBluffCalled || wasStealConfirmed) && (isTurnResumeAction || !wasStealResolvedBefore);
      }
      const lastInvestIdx = [...newTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'invest' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastInvestIdx !== -1) {
        const afterInvest = newTurnActions.slice(lastInvestIdx + 1);
        const previousLastInvestIdx = [...existingTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'invest' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasInvestResolvedBefore = previousLastInvestIdx !== -1 && existingTurnActions.slice(previousLastInvestIdx + 1).some((a: any) => (a.type === 'call_bluff' && a.context === 'invest' && typeof a.wasCorrect !== 'undefined') || a.type === 'ignore_invest');
        const investResolved = afterInvest.some((a: any) => (a.type === 'call_bluff' && a.context === 'invest' && typeof a.wasCorrect !== 'undefined') || a.type === 'ignore_invest');
        if (!investResolved) return false;
        if (isTurnResumeAction) return true;
        if ((action.type === 'call_bluff' && action.context === 'invest') || action.type === 'ignore_invest') return !wasInvestResolvedBefore;
      }
      const lastInsuranceIdx = [...newTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'insurance' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
      if (lastInsuranceIdx !== -1) {
        const afterInsurance = newTurnActions.slice(lastInsuranceIdx + 1);
        const previousLastInsuranceIdx = [...existingTurnActions].reduceRight((pos: number, a: any, idx: number) => pos !== -1 ? pos : (a.type === 'insurance' && a.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const wasInsuranceResolvedBefore = previousLastInsuranceIdx !== -1 && existingTurnActions.slice(previousLastInsuranceIdx + 1).some((a: any) => (a.type === 'call_bluff' && a.context === 'insurance' && typeof a.wasCorrect !== 'undefined') || a.type === 'ignore_insurance');
        const insuranceResolved = afterInsurance.some((a: any) => (a.type === 'call_bluff' && a.context === 'insurance' && typeof a.wasCorrect !== 'undefined') || a.type === 'ignore_insurance');
        if (!insuranceResolved) return false;
        if (isTurnResumeAction) return true;
        if ((action.type === 'call_bluff' && action.context === 'insurance') || action.type === 'ignore_insurance') return !wasInsuranceResolvedBefore;
      }
      const simpleClaimResponses = [
        { claimType: 'bribe', ignoreType: 'ignore_bribe' },
        { claimType: 'rearrange_fixtures', ignoreType: 'ignore_rearrange' }
      ];
      for (const { claimType, ignoreType } of simpleClaimResponses) {
        const claimIdx = [...newTurnActions].reduceRight((pos: number, entry: any, idx: number) =>
          pos !== -1 ? pos : (entry.type === claimType && entry.playerId === currentTurnPlayerId) ? idx : -1, -1);
        if (claimIdx === -1) continue;
        const afterClaim = newTurnActions.slice(claimIdx + 1);
        const previousClaimIdx = [...existingTurnActions].reduceRight((pos: number, entry: any, idx: number) =>
          pos !== -1 ? pos : (entry.type === claimType && entry.playerId === currentTurnPlayerId) ? idx : -1, -1);
        const responseMatches = (entry: any) =>
          (entry.type === 'call_bluff' && entry.context === claimType && typeof entry.wasCorrect !== 'undefined') ||
          entry.type === ignoreType;
        const wasResolvedBefore = previousClaimIdx !== -1 && existingTurnActions.slice(previousClaimIdx + 1).some(responseMatches);
        const isResolved = afterClaim.some(responseMatches);
        if (!isResolved) return false;
        if (isTurnResumeAction) return true;
        if ((action.type === 'call_bluff' && action.context === claimType) || action.type === ignoreType) {
          return !wasResolvedBefore;
        }
      }
      if (responseActionTypes.has(action.type)) {
        if (action.playerId === currentTurnPlayerId) return true;
        return false;
      }
      if (isTurnResumeAction) return false;
      return action.playerId === currentTurnPlayerId;
    };

    const willAdvanceTurn = shouldAdvanceTurn();

    if (!willAdvanceTurn && newActions !== existingActions) {
      await persistPendingPhaseActions();
    }

    if (willAdvanceTurn) {
      const currentActivePlayers = players.filter(p => p.is_active);
      const currentIndex = freshPhase.currentPlayerIndex || 0;
      const currentTurnPlayerId = freshPhase.currentPlayerId
        || currentActivePlayers[currentIndex]?.id
        || action.playerId;
      const taxSettlement = await settleResolvedTaxCollection(currentTurnPlayerId, newActions);
      if (!taxSettlement.readyToAdvance) return;
      newActions = taxSettlement.actions;
      const { data: latestPlayersForTurn } = await supabase
        .from('players').select('*').eq('game_room_id', gameRoom.id).order('player_index', { ascending: true });
      const latestPlayersSnapshot = (latestPlayersForTurn as Player[] | null) || players;
      const latestActivePlayers = latestPlayersSnapshot.filter((player) => player.is_active);
      const phaseForAdvance = modifiedPhaseForUpdate || freshPhase;
      if (latestActivePlayers.length === 0) {
        await finalizeGameRoom(phaseForAdvance, newActions);
        return;
      }
      const advance = getTransactionTurnAdvance(
        freshStatus as 'transaction_1' | 'transaction_2',
        latestActivePlayers.map((player) => player.id),
        currentTurnPlayerId,
        currentIndex,
        latestPlayersSnapshot.map((player) => player.id)
      );
      if (!advance) return;
      const nextTurnSequence = (freshPhase.turnSequence ?? 0) + 1;
      const nextPlayerId = latestActivePlayers[advance.nextPlayerIndex]?.id;

      if (advance.nextStatus === 'duel') {
        const schedule = phaseForAdvance.duel_schedule && phaseForAdvance.duel_schedule.length > 0
          ? phaseForAdvance.duel_schedule : generateDuelSchedule(players.map((player) => player.id));
        const roundIndex = phaseForAdvance.duel_round_index ?? 0;
        const pairs = getPlayablePairsForRound(schedule, roundIndex, latestPlayersSnapshot);
        const transitionLockId = await deterministicActionUuid(`${gameRoom.id}:duel-transition:${roundIndex}`);
        const transitionLockAcquired = await acquireActionLock({
          id: transitionLockId,
          gameRoomId: freshRoom.id,
          playerId: currentTurnPlayerId,
          actionType: 'duel_transition_lock',
          actionData: {
            type: 'duel_transition_lock',
            roundIndex,
            phaseStatus: freshStatus,
            turnSequence: freshPhase.turnSequence ?? 0
          },
          ttlSeconds: 120
        });
        if (!transitionLockAcquired) return;
        newActions = await refundUnavailableDuelInvestments(newActions, pairs, roundIndex);
        if (pairs.length === 0) {
          await advanceAfterDuelRound({
            ...phaseForAdvance,
            actions: newActions,
            duel_schedule: schedule,
            duel_round_index: roundIndex,
            duel_pairs: pairs
          }, newActions, roundIndex, freshStatus, freshPhase.turnSequence ?? 0);
          return;
        }
        const duelStart = {
          type: 'duel_start',
          actionId: crypto.randomUUID(),
          phaseStatus: 'duel',
          turnSequence: nextTurnSequence,
          pairs,
          roundIndex
        };
        await supabase.from('game_rooms').update({
          status: 'duel',
          current_phase: {
            ...phaseForAdvance,
            phase: 'duel',
            round: phaseForAdvance.round ?? (roundIndex + 1),
            turnSequence: nextTurnSequence,
            actionRevision: 0,
            currentPlayerIndex: 0,
            currentPlayerId: null,
            duel_schedule: schedule,
            duel_round_index: roundIndex,
            duel_pairs: pairs,
            pairs_resolved: [],
            actions: [...newActions, duelStart]
          }
        })
          .eq('id', gameRoom.id)
          .eq('status', freshStatus)
          .contains('current_phase', { turnSequence: freshPhase.turnSequence ?? 0, currentPlayerId: phaseTurnPlayerId });
        return;
      }

      await supabase.from('game_rooms').update({
        status: advance.nextStatus,
        current_phase: {
          ...phaseForAdvance,
          round: phaseForAdvance.round ?? ((phaseForAdvance.duel_round_index ?? 0) + 1),
          phase: 'transaction',
          turnSequence: nextTurnSequence,
          actionRevision: 0,
          currentPlayerIndex: advance.nextPlayerIndex,
          currentPlayerId: nextPlayerId,
          actions: newActions
        }
      })
        .eq('id', gameRoom.id)
        .eq('status', freshStatus)
        .contains('current_phase', { turnSequence: freshPhase.turnSequence ?? 0, currentPlayerId: phaseTurnPlayerId });
    }
  };

  // ── UI Handlers (from GameBoard.tsx) ──
  const handleGameAction = async (action: any) => {
    if (!gameRoom || !action?.playerId) return;
    const phase = gameRoom.current_phase || {};
    const primaryActions = new Set([
      'tax', 'insurance', 'bribe', 'lawsuit', 'steal', 'invest',
      'chicken_out', 'rearrange_fixtures'
    ]);
    const responseGroup =
      action.type === 'pay_tax' || action.type === 'block_tax' ? 'tax-response' :
      action.type === 'ignore_insurance' ? 'insurance-response' :
      action.type === 'ignore_invest' ? 'invest-response' :
      action.type === 'ignore_bribe' ? 'bribe-response' :
      action.type === 'ignore_rearrange' ? 'rearrange-response' :
      action.type === 'ignore_lawsuit' ? 'lawsuit-response' :
      action.type === 'accept_steal' ? 'steal-response' :
      action.type === 'call_bluff' ? `${action.context || 'claim'}-response` :
      action.type;
    const actionWindow = [
      gameRoom.id,
      gameRoom.status,
      phase.round ?? '',
      phase.duel_round_index ?? '',
      phase.turnSequence ?? 0,
      primaryActions.has(action.type) ? 'turn-action' : responseGroup,
      action.playerId
    ].join(':');

    if (inFlightActionKeysRef.current.has(actionWindow)) return;
    inFlightActionKeysRef.current.add(actionWindow);
    try {
      await executeGameAction({ ...action, actionId: action.actionId || crypto.randomUUID() });
      const broadcastPromise = broadcastRoomEvent(gameRoom.id, 'game_state_changed', {
        actionType: action.type,
        playerId: action.playerId
      });
      const [{ data: refreshedRoom }] = await Promise.all([
        supabase
          .from('game_rooms')
          .select('*')
          .eq('id', gameRoom.id)
          .maybeSingle(),
        loadPlayers(gameRoom.id),
        broadcastPromise
      ]);
      if (refreshedRoom) commitRoomSnapshot(refreshedRoom as GameRoom);
    } finally {
      window.setTimeout(() => inFlightActionKeysRef.current.delete(actionWindow), 1500);
    }
  };
  handleGameActionRef.current = handleGameAction;

  const currentPhase = gameRoom?.status || '';
  const activePlayers = useMemo(() => players.filter((player) => player.is_active), [players]);
  const currentTurnPlayer = useMemo(
    () => activePlayers.find((player) => player.id === gameRoom?.current_phase?.currentPlayerId)
      || activePlayers[gameRoom?.current_phase?.currentPlayerIndex || 0],
    [activePlayers, gameRoom?.current_phase?.currentPlayerId, gameRoom?.current_phase?.currentPlayerIndex]
  );
  const isMyTurn = currentTurnPlayer?.id === currentPlayer?.id;
  const claimCards = useMemo(() => (currentPlayer?.cards || []).slice(0, 2), [currentPlayer?.cards]);
  const bluffCards = useMemo(
    () => (['K', 'Q', 'J', 'A', '7', '4'] as CardType[]).filter((type) => !claimCards.includes(type)),
    [claimCards]
  );
  const handCardsToShow = useMemo(
    () => currentPhase === 'duel' ? (currentPlayer?.cards || []) : handMode === 'claim' ? claimCards : bluffCards,
    [bluffCards, claimCards, currentPhase, currentPlayer?.cards, handMode]
  );
  const canDoubleClaim = claimedCard !== null
    && (currentPlayer?.cards?.length || 0) >= 2
    && isDoubleClaimAllowed(claimedCard);
  const upcomingDuelPairs = useMemo(
    () => getUpcomingDuelPairs(gameRoom || { current_phase: {} } as GameRoom),
    [gameRoom]
  );
  const upcomingDuelistIds = useMemo(() => new Set(upcomingDuelPairs.flat()), [upcomingDuelPairs]);
  const upcomingDuelists = useMemo(
    () => activePlayers.filter((player) => upcomingDuelistIds.has(player.id)),
    [activePlayers, upcomingDuelistIds]
  );
  const maxBetAmount = getSpendableMoney(currentPlayer || { money: 0, insurance_amount: 0, invested_amount: 0 } as Player, { allowInsured: true });

  const headerTurnLabel = currentPhase === 'finished' ? 'Game Over' : currentPhase === 'duel' ? 'Duel Phase' : isMyTurn ? 'Your Turn' : `${currentTurnPlayer?.player_name || 'Waiting'}'s Turn`;

  const storedPhaseActions = gameRoom?.current_phase?.actions ?? EMPTY_ACTIONS;
  const currentTurnSequence = gameRoom?.current_phase?.turnSequence ?? 0;
  const phaseActions = useMemo(() => currentPhase === 'duel'
    ? storedPhaseActions
    : storedPhaseActions.filter((entry: any) =>
        (entry.turnSequence ?? currentTurnSequence) === currentTurnSequence &&
        (entry.phaseStatus ?? currentPhase) === currentPhase
      ), [currentPhase, currentTurnSequence, storedPhaseActions]);

  const unresolvedInvestments = useMemo(() => {
    const cancelledInvestmentIds = new Set(
      storedPhaseActions
        .filter((action: any) => action.type === 'call_bluff' && action.context === 'invest' && action.wasCorrect === true && action.cancelledClaimActionId)
        .map((action: any) => action.cancelledClaimActionId)
    );
    return storedPhaseActions.flatMap((action: any) => {
      if (action.type !== 'invest' || action.cancelled || cancelledInvestmentIds.has(action.actionId)) return [];
      if (Array.isArray(action.investments) && action.investments.length > 0) return action.investments.map((investment: any) => ({ playerId: action.playerId, targetId: investment.targetId, amount: investment.amount }));
      if (action.targetId && action.amount) return [{ playerId: action.playerId, targetId: action.targetId, amount: action.amount }];
      return [];
    });
  }, [storedPhaseActions]);

  const latestDuelResult = useMemo(
    () => [...phaseActions].reverse().find((action: any) => action.type === 'duel_result') || null,
    [phaseActions]
  );
  const storedDuelSchedule = gameRoom?.current_phase?.duel_schedule;
  const currentDuelPairsForBoard = gameRoom?.current_phase?.duel_pairs;
  const hasStoredDuelSchedule = Boolean(storedDuelSchedule?.length);
  const duelSchedule = useMemo(() => {
    if (storedDuelSchedule?.length) return storedDuelSchedule;
    if (currentDuelPairsForBoard?.length) return [currentDuelPairsForBoard];
    return currentPhase !== 'waiting' && players.length >= 2
      ? generateDuelSchedule(players.map((player) => player.id))
      : [];
  }, [currentDuelPairsForBoard, currentPhase, players, storedDuelSchedule]);
  const currentDuelRoundIndex = gameRoom?.current_phase?.duel_round_index ?? 0;
  const resolvedPairKeys = useMemo(
    () => new Set(((gameRoom?.current_phase?.pairs_resolved || []) as string[][]).map((pair) => getPairKey(pair))),
    [gameRoom?.current_phase?.pairs_resolved]
  );
  const currentDuelPair = useMemo(() => getCurrentDuelPair(
    gameRoom?.current_phase?.duel_pairs || [],
    gameRoom?.current_phase?.pairs_resolved || []
  ), [
    gameRoom?.current_phase?.duel_pairs,
    gameRoom?.current_phase?.pairs_resolved
  ]);
  const activeDuelPairs = useMemo(() => currentDuelPair ? [currentDuelPair] : [], [currentDuelPair]);
  const currentDuelPairKey = currentDuelPair ? getPairKey(currentDuelPair) : '';
  const playerById = useMemo(
    () => new Map(players.map((player) => [player.id, player])),
    [players]
  );
  const insuredTotal = useMemo(
    () => players.reduce((sum, player) => sum + (player.insurance_amount || 0), 0),
    [players]
  );
  const { totalOpenBets, bettingSlots } = useMemo(() => {
    const betsByTarget = new Map<string, any[]>();
    let nextTotalOpenBets = 0;
    unresolvedInvestments.forEach((bet: any) => {
      nextTotalOpenBets += Number(bet.amount) || 0;
      const targetBets = betsByTarget.get(bet.targetId);
      if (targetBets) targetBets.push(bet);
      else betsByTarget.set(bet.targetId, [bet]);
    });
    return {
      totalOpenBets: nextTotalOpenBets,
      bettingSlots: players.map((player) => {
        const bets = betsByTarget.get(player.id) || [];
        const total = bets.reduce((sum: number, bet: any) => sum + (Number(bet.amount) || 0), 0);
        return { player, bets, total };
      })
    };
  }, [players, unresolvedInvestments]);

  const fixtureRounds = useMemo(() => duelSchedule.map((pairs: string[][], scheduleIndex: number) => {
    const roundIndex = hasStoredDuelSchedule ? scheduleIndex : currentDuelRoundIndex;
    const scheduledPlayerIds = new Set(pairs.flat());
    const skippedPlayers = players.filter((player) => !scheduledPlayerIds.has(player.id));
    return { roundIndex, pairs, skippedPlayers };
  }), [currentDuelRoundIndex, duelSchedule, hasStoredDuelSchedule, players]);

  const lastTaxIndex = phaseActions.reduce((pos: number, a: any, idx: number) => (a.type === 'tax' ? idx : pos), -1);
  const lastTaxAction = lastTaxIndex !== -1 ? phaseActions[lastTaxIndex] : null;
  const afterLastTax = useMemo(() => lastTaxIndex !== -1 ? phaseActions.slice(lastTaxIndex + 1) : [], [lastTaxIndex, phaseActions]);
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
  const hasOpenTaxBlock = afterLastTax.some((entry: any, blockIndex: number) =>
    entry.type === 'block_tax' && !afterLastTax.slice(blockIndex + 1).some((response: any) =>
      (response.type === 'call_bluff' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
      (response.type === 'ignore_block' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
      response.type === 'ignore_blocks'
    )
  );
  const taxRespondedPlayerIds = new Set(
    afterLastTax
      .filter((entry: any) => entry.type === 'pay_tax' || entry.type === 'block_tax' || (entry.type === 'call_bluff' && entry.context === 'tax'))
      .map((entry: any) => entry.playerId)
  );
  const nextTaxResponderId = lastTaxAction
    ? players
        .filter((player) => player.is_active && player.id !== lastTaxAction.playerId && (lastTaxAction.charges?.[player.id] || 0) > 0)
        .sort((first, second) => first.player_index - second.player_index)
        .find((player) => !taxRespondedPlayerIds.has(player.id))?.id || null
    : null;
  const showTaxResponse = lastTaxAction && !latestTaxCancelled && !hasOpenTaxBlock && currentPlayer?.id === nextTaxResponderId && !hasRespondedToLastTax && currentPhase !== 'duel';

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

    if (['invest', 'insurance', 'bribe', 'rearrange_fixtures'].includes(action.type)) {
      const ignoreActionType = action.type === 'invest'
        ? 'ignore_invest'
        : action.type === 'insurance'
          ? 'ignore_insurance'
          : action.type === 'bribe'
            ? 'ignore_bribe'
            : 'ignore_rearrange';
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
      return a.playerId !== currentPlayer?.id && currentPlayer?.id === nextTaxResponderId && !hasOpenTaxBlock && myCharge && !hasRespondedToThisTax;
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
    if (a.type === 'bribe' || a.type === 'rearrange_fixtures') {
      if (a.playerId === currentPlayer?.id) return false;
      const idx = phaseActions.findIndex((entry: any) => entry === a);
      const afterClaim = idx !== -1 ? phaseActions.slice(idx + 1) : [];
      const ignoreType = a.type === 'bribe' ? 'ignore_bribe' : 'ignore_rearrange';
      return !afterClaim.some((response: any) =>
        (response.type === 'call_bluff' && response.context === a.type && response.targetPlayerId === a.playerId) ||
        (response.type === ignoreType && response.playerId === currentPlayer?.id)
      );
    }
    if (a.type === 'lawsuit') {
      const targetIds: string[] = a.targetIds || (a.targetId ? [a.targetId] : []);
      const idx = phaseActions.findIndex((x: any) => x === a);
      const afterLawsuit = phaseActions.slice(idx + 1);
      const lawsuitCancelled = afterLawsuit.some((r: any) => r.type === 'call_bluff' && r.context === 'lawsuit' && r.targetPlayerId === a.playerId && r.wasCorrect === true);
      const resolvedTargetIds = new Set(
        afterLawsuit
          .filter((r: any) => (r.type === 'call_bluff' && r.context === 'lawsuit' && typeof r.wasCorrect !== 'undefined') || r.type === 'ignore_lawsuit')
          .map((r: any) => r.playerId)
      );
      const nextTargetId = targetIds.find((targetId) => !resolvedTargetIds.has(targetId));
      return currentPlayer?.id === nextTargetId && !lawsuitCancelled;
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
  const phaseTurnOwnerId = gameRoom?.current_phase?.currentPlayerId || currentTurnPlayer?.id;
  const hasSubmittedTurnAction = phaseActions.some((entry: any) =>
    ['tax', 'insurance', 'bribe', 'lawsuit', 'steal', 'invest', 'chicken_out', 'rearrange_fixtures'].includes(entry.type) &&
    entry.playerId === phaseTurnOwnerId
  );
  const canUseHandActions = isMyTurn && currentPhase !== 'duel' && currentPhase !== 'finished' && !showTaxResponse && !canCallBluff && !hasSubmittedTurnAction;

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

  // A durable response can be restored after its original room update failed.
  // Periodically ask the backend path to finish any now-resolved turn; it
  // performs no player side effects and all phase changes remain CAS guarded.
  useEffect(() => {
    if (!currentPhase.startsWith('transaction') || !currentPlayer?.id || !phaseTurnOwnerId) return;
    const resume = () => {
      handleGameActionRef.current({ type: 'resume_turn', playerId: currentPlayer.id });
    };
    const initialTimer = window.setTimeout(resume, 1000);
    const retryTimer = window.setInterval(resume, 5000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(retryTimer);
    };
  }, [currentPhase, currentPlayer?.id, currentTurnSequence, phaseTurnOwnerId]);

  // A disconnected player takes the normal free pass after one minute.
  // Every connected tab may schedule this; the deterministic turn lock lets only one commit it.
  useEffect(() => {
    if (!currentPhase.startsWith('transaction') || !currentTurnPlayer?.id || hasSubmittedTurnAction) return;
    const timer = setTimeout(() => {
      handleGameActionRef.current({ type: 'chicken_out', playerId: currentTurnPlayer.id });
    }, 60000);
    return () => clearTimeout(timer);
  }, [currentPhase, currentTurnPlayer?.id, hasSubmittedTurnAction]);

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
    const timer = setTimeout(() => { handleGameActionRef.current({ type: 'ignore_insurance', playerId: currentPlayer?.id }); }, 5000);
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
      handleGameActionRef.current({ type: 'ignore_insurance', playerId: currentPlayer.id });
    }, 5000);
    return () => clearTimeout(timer);
  }, [currentPhase, phaseActions, currentPlayer?.id]);

  // Give every claimed Bribesworth action a short bluff window, including fixture rearrangements.
  useEffect(() => {
    if (!callBluffContextAction || !['bribe', 'rearrange_fixtures'].includes(callBluffContextAction.type)) return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === callBluffContextAction);
    const afterAction = actionIndex !== -1 ? phaseActions.slice(actionIndex + 1) : [];
    const ignoreType = callBluffContextAction.type === 'bribe' ? 'ignore_bribe' : 'ignore_rearrange';
    const resolved = afterAction.some((entry: any) =>
      (entry.type === 'call_bluff' && entry.context === callBluffContextAction.type && typeof entry.wasCorrect !== 'undefined') ||
      entry.type === ignoreType
    );
    if (resolved) return;
    const timer = setTimeout(() => {
      handleGameActionRef.current({ type: ignoreType, playerId: currentPlayer?.id });
    }, 5000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  useEffect(() => {
    if (!currentPhase.startsWith('transaction') || !currentPlayer?.id) return;
    const ownClaim = [...phaseActions].reverse().find((entry: any) =>
      ['bribe', 'rearrange_fixtures'].includes(entry.type) && entry.playerId === currentPlayer.id
    );
    if (!ownClaim) return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === ownClaim);
    const afterAction = actionIndex !== -1 ? phaseActions.slice(actionIndex + 1) : [];
    const ignoreType = ownClaim.type === 'bribe' ? 'ignore_bribe' : 'ignore_rearrange';
    const resolved = afterAction.some((entry: any) =>
      (entry.type === 'call_bluff' && entry.context === ownClaim.type && typeof entry.wasCorrect !== 'undefined') ||
      entry.type === ignoreType
    );
    if (resolved) return;
    const timer = setTimeout(() => {
      handleGameActionRef.current({ type: ignoreType, playerId: currentPlayer.id });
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
    const timer = setTimeout(() => { handleGameActionRef.current({ type: 'ignore_invest', playerId: currentPlayer?.id }); }, 5000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  // The investor also closes an unchallenged claim so disconnected opponents cannot stall the turn.
  useEffect(() => {
    if (!currentPhase.startsWith('transaction') || !currentPlayer?.id) return;
    const ownInvestment = [...phaseActions].reverse().find((entry: any) => entry.type === 'invest' && entry.playerId === currentPlayer.id);
    if (!ownInvestment) return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === ownInvestment);
    const afterAction = actionIndex === -1 ? [] : phaseActions.slice(actionIndex + 1);
    if (afterAction.some((entry: any) =>
      (entry.type === 'call_bluff' && entry.context === 'invest' && typeof entry.wasCorrect !== 'undefined') ||
      entry.type === 'ignore_invest'
    )) return;
    const timer = setTimeout(() => {
      handleGameActionRef.current({ type: 'ignore_invest', playerId: currentPlayer.id });
    }, 5000);
    return () => clearTimeout(timer);
  }, [currentPhase, phaseActions, currentPlayer?.id]);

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
    const timer = setTimeout(() => { handleGameActionRef.current({ type: 'pay_tax', playerId: currentPlayer?.id }); }, 30000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  // Host-independent fallbacks keep multi-player tax interactions moving when a responder disconnects.
  useEffect(() => {
    if (!currentPhase.startsWith('transaction') || !lastTaxAction || latestTaxCancelled) return;
    const pendingBlock = afterLastTax.find((entry: any, blockIndex: number) => {
      if (entry.type !== 'block_tax') return false;
      return !afterLastTax.slice(blockIndex + 1).some((response: any) =>
        (response.type === 'call_bluff' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
        (response.type === 'ignore_block' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
        response.type === 'ignore_blocks'
      );
    });
    if (!pendingBlock) return;
    const timer = setTimeout(() => {
      handleGameActionRef.current({ type: 'ignore_blocks', playerId: lastTaxAction.playerId });
    }, 35000);
    return () => clearTimeout(timer);
  }, [currentPhase, lastTaxAction, latestTaxCancelled, afterLastTax]);

  useEffect(() => {
    if (!currentPhase.startsWith('transaction') || !lastTaxAction || latestTaxCancelled) return;
    const hasPendingBlock = afterLastTax.some((entry: any, blockIndex: number) =>
      entry.type === 'block_tax' && !afterLastTax.slice(blockIndex + 1).some((response: any) =>
        (response.type === 'call_bluff' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
        (response.type === 'ignore_block' && response.context === 'block_tax' && response.targetPlayerId === entry.playerId) ||
        response.type === 'ignore_blocks'
      )
    );
    if (hasPendingBlock) return;
    const respondedIds = new Set(
      afterLastTax
        .filter((entry: any) => entry.type === 'pay_tax' || entry.type === 'block_tax' || (entry.type === 'call_bluff' && entry.context === 'tax'))
        .map((entry: any) => entry.playerId)
    );
    const nextResponder = players
      .filter((player) => player.is_active && player.id !== lastTaxAction.playerId && (lastTaxAction.charges?.[player.id] || 0) > 0)
      .sort((first, second) => first.player_index - second.player_index)
      .find((player) => !respondedIds.has(player.id));
    if (!nextResponder) return;
    const timer = setTimeout(() => {
      handleGameActionRef.current({ type: 'pay_tax', playerId: nextResponder.id });
    }, 35000);
    return () => clearTimeout(timer);
  }, [currentPhase, lastTaxAction, latestTaxCancelled, afterLastTax, players]);

  // Auto-resolve tax blocks: if taxer hasn't responded to block_tax in 30s, auto-ignore_blocks
  useEffect(() => {
    if (pendingTaxBlocks.length === 0) return;
    const timer = setTimeout(() => { handleGameActionRef.current({ type: 'ignore_blocks', playerId: currentPlayer?.id }); }, 30000);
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
    const timer = setTimeout(() => { handleGameActionRef.current({ type: 'ignore_lawsuit', playerId: currentPlayer?.id }); }, 30000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  // Host-independent fallback for a disconnected lawsuit target.
  useEffect(() => {
    const lawsuit = [...phaseActions].reverse().find((entry: any) => entry.type === 'lawsuit' && entry.playerId === currentTurnPlayer?.id);
    if (!currentPhase.startsWith('transaction') || !lawsuit) return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === lawsuit);
    const afterAction = actionIndex === -1 ? [] : phaseActions.slice(actionIndex + 1);
    if (afterAction.some((entry: any) => entry.type === 'call_bluff' && entry.context === 'lawsuit' && entry.wasCorrect === true)) return;
    const targetIds: string[] = lawsuit.targetIds || (lawsuit.targetId ? [lawsuit.targetId] : []);
    const resolvedTargetIds = new Set(
      afterAction
        .filter((entry: any) => entry.type === 'ignore_lawsuit' || (entry.type === 'call_bluff' && entry.context === 'lawsuit' && typeof entry.wasCorrect !== 'undefined'))
        .map((entry: any) => entry.playerId)
    );
    const nextTargetId = targetIds.find((targetId) => !resolvedTargetIds.has(targetId));
    if (!nextTargetId) return;
    const timer = setTimeout(() => {
      handleGameActionRef.current({ type: 'ignore_lawsuit', playerId: nextTargetId });
    }, 35000);
    return () => clearTimeout(timer);
  }, [currentPhase, currentTurnPlayer?.id, phaseActions]);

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
    const timer = setTimeout(() => { handleGameActionRef.current({ type: 'accept_steal', playerId: currentPlayer?.id, thiefId: callBluffContextAction.playerId }); }, 30000);
    return () => clearTimeout(timer);
  }, [callBluffContextAction, phaseActions, currentPlayer?.id]);

  // If the thief disconnects after the target responds, keep two deterministic cards after the selection window.
  useEffect(() => {
    if (!currentPhase.startsWith('transaction')) return;
    const steal = [...phaseActions].reverse().find((entry: any) => entry.type === 'steal' && entry.playerId === currentTurnPlayer?.id);
    if (!steal) return;
    const actionIndex = phaseActions.findIndex((entry: any) => entry === steal);
    const afterSteal = actionIndex === -1 ? [] : phaseActions.slice(actionIndex + 1);
    if (afterSteal.some((entry: any) =>
      (entry.type === 'call_bluff' && entry.context === 'steal' && entry.wasCorrect === true) ||
      entry.type === 'steal_confirm'
    )) return;
    const responseReady = afterSteal.some((entry: any) =>
      entry.type === 'accept_steal' || (entry.type === 'call_bluff' && entry.context === 'steal' && entry.wasCorrect === false)
    );
    if (!responseReady) return;
    const thief = players.find((player) => player.id === steal.playerId);
    const targetIds: string[] = steal.targetIds || (steal.targetId ? [steal.targetId] : []);
    const targets = players.filter((player) => targetIds.includes(player.id));
    const cardPool = [...(thief?.cards || []), ...targets.flatMap((target) => target.cards || [])];
    if (!thief || targets.length === 0 || cardPool.length < 2) return;
    const timer = setTimeout(() => {
      handleGameActionRef.current({
        type: 'steal_confirm',
        playerId: thief.id,
        claimedCard: '7',
        targetId: targetIds[0],
        targetIds,
        selectedCards: cardPool.slice(0, 2)
      });
    }, 35000);
    return () => clearTimeout(timer);
  }, [currentPhase, currentTurnPlayer?.id, phaseActions, players]);

  // Auto-submit duel card: if in duel and haven't submitted in 30s, auto-pick random card
  useEffect(() => {
    if (currentPhase !== 'duel') return;
    const duelPairPlayerIds = currentDuelPairKey ? currentDuelPairKey.split('::') : [];
    if (!duelPairPlayerIds.includes(currentPlayer?.id || '')) return;
    const alreadySubmitted = phaseActions.some((a: any) =>
      a.type === 'duel_card' && a.roundIndex === currentDuelRoundIndex && a.playerId === currentPlayer?.id
    );
    if (alreadySubmitted) return;
    const otherPlayer = duelPairPlayerIds.find((id: string) => id !== currentPlayer?.id);
    if (!otherPlayer) return;
    const timer = setTimeout(() => {
      const myCards = currentPlayer?.cards || [];
      if (myCards.length === 0) return;
      const randomCard = myCards[Math.floor(Math.random() * myCards.length)];
      handleGameActionRef.current({ type: 'duel_card', playerId: currentPlayer?.id, card: randomCard });
    }, 30000);
    return () => clearTimeout(timer);
  }, [currentPhase, currentDuelPairKey, currentDuelRoundIndex, phaseActions, currentPlayer?.id, currentPlayer?.cards]);

  // Any connected client may provide a deterministic fallback card for a disconnected duelist.
  useEffect(() => {
    if (currentPhase !== 'duel' || !currentDuelPairKey) return;
    const pairIds = currentDuelPairKey.split('::');
    const missingPlayerId = pairIds.find((playerId) => !phaseActions.some((entry: any) =>
      entry.type === 'duel_card' && entry.roundIndex === currentDuelRoundIndex && entry.playerId === playerId
    ));
    if (!missingPlayerId) return;
    const missingPlayer = players.find((player) => player.id === missingPlayerId && player.is_active);
    const fallbackCard = missingPlayer?.cards?.[0];
    if (!missingPlayer || !fallbackCard) return;
    const timer = setTimeout(() => {
      handleGameActionRef.current({ type: 'duel_card', playerId: missingPlayer.id, card: fallbackCard });
    }, 35000);
    return () => clearTimeout(timer);
  }, [currentPhase, currentDuelPairKey, currentDuelRoundIndex, phaseActions, players]);

  // ── Sound effects triggers ──
  useEffect(() => {
    if (isMyTurn && currentPhase !== 'duel' && currentPhase !== 'finished') {
      sfx.playTurnStart();
    }
  }, [isMyTurn, currentPhase, sfx]);

  useEffect(() => {
    if (currentPhase === 'finished') {
      sfx.playGameOver();
    }
  }, [currentPhase, sfx]);

  useEffect(() => {
    if (bluffResultDialog) {
      if (bluffResultDialog.wasCorrect) sfx.playBluffCorrect();
      else sfx.playBluffWrong();
    }
  }, [bluffResultDialog, sfx]);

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
  }, [duelResultDialog, currentPlayer?.player_name, sfx]);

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
      ignore_bribe: 'cyan',
      ignore_rearrange: 'cyan',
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
      ignore_bribe: sfx.playNotification,
      ignore_rearrange: sfx.playNotification,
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
      ignore_bribe: 'Bribe allowed',
      ignore_rearrange: 'Fixture change allowed',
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
        message: `${actorName} ${getActionSummaryRef.current(activityAction)}`,
        tone: toneByType[activityAction.type] || 'cyan'
      });
      window.setTimeout(() => {
        setActivityCues((current) => current.filter((item) => item.id !== cueId));
      }, 4200);
    });
    if (cues.length > 0) {
      setActivityCues((current) => [...cues.reverse(), ...current].slice(0, 3));
    }
  }, [phaseActions, currentPlayer?.id, players, sfx]);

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
        if (claimedCard === '7' && claimCount === 1 && selectedTargetIds.length === 1) { handleGameAction({ type: 'steal', playerId: currentPlayer?.id, claimedCard, claimCount: 1, targetId: selectedTargetIds[0], targetIds: selectedTargetIds }); }
        break;
      case 'invest': {
        if (claimedCard === 'J' && selectedTargetIds.length === claimCount && selectedTargetIds.every((targetId) => upcomingDuelistIds.has(targetId))) {
          const normalizedPrimaryBet = Math.max(Math.floor(investAmount || 0), 0);
          const normalizedSecondaryBet = claimCount === 2 ? Math.max(Math.floor(secondaryInvestAmount || 0), 0) : 0;
          const investments = selectedTargetIds.map((targetId, index) => ({ targetId, amount: index === 0 ? normalizedPrimaryBet : normalizedSecondaryBet }));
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
    const isInPair = currentDuelPair?.includes(currentPlayer?.id || '') ?? false;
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
  }, [currentPhase, gameRoom?.current_phase?.duel_round_index, currentDuelPairKey]);

  const handleExit = useCallback(() => setShowExitModal(true), []);
  const handleConfirmExit = () => {
    if (gameRoom?.id) {
      window.localStorage.setItem(dismissedRoomStorageKey(gameRoom.id), 'true');
    }
    setShowExitModal(false);
    setShowActionModal(false);
    setShowBluffModal(false);
    setShowCardSelection(false);
    setShowCardLossSelection(false);
    setActiveDialog(null);
    setBluffResultDialog(null);
    setDuelResultDialog(null);
    setPendingAction(null);
    setClaimedCard(null);
    setCardLossContext(null);
    setSelectedTargetIds([]);
    setSelectedCardIndices([]);
    setAvailableCards([]);
    setStealTargetPlayer(null);
    setStealTargetIds([]);
    setStealClaimedCard(null);
    setSelectedDuelCard(null);
    setDuelCardConfirmed(false);
    setGameRoom(null);
    setPlayers([]);
    setCurrentPlayer(null);
    setCurrentPlayerId('');
    setHostJoinRequests([]);
    setAppState('lobby');
  };
  const handleSignOut = async () => {
    await supabase.auth.signOut({ scope: 'local' });
  };
  const closeDialog = () => setActiveDialog(null);
  const closeBluffResultDialog = () => setBluffResultDialog(null);
  const closeDuelResultDialog = () => setDuelResultDialog(null);

  const getPhaseDisplay = useCallback(() => {
    const roundNumber = gameRoom?.current_phase?.round ?? ((gameRoom?.current_phase?.duel_round_index ?? 0) + 1);
    switch (currentPhase) {
      case 'transaction_1': return `ROUND ${roundNumber} - TRANSACTION 1`;
      case 'transaction_2': return `ROUND ${roundNumber} - TRANSACTION 2`;
      case 'duel': {
        const roundIdx = (gameRoom?.current_phase?.duel_round_index ?? 0) + 1;
        const totalRounds = gameRoom?.current_phase?.duel_schedule?.length || (players.length - 1);
        const myPair = currentDuelPair?.includes(currentPlayer?.id || '') ? currentDuelPair : null;
        const opponentId = myPair ? (myPair[0] === currentPlayer?.id ? myPair[1] : myPair[0]) : null;
        const opponent = players.find(p => p.id === opponentId);
        const prefix = gameRoom?.current_phase?.tiebreaker ? 'TIE-BREAKER DUEL' : 'DUEL PHASE';
        return opponent ? `${prefix} R${roundIdx}/${totalRounds} - vs ${opponent.player_name}` : `${prefix} R${roundIdx}/${totalRounds}`;
      }
      case 'finished': return 'GAME OVER';
      default: return 'GAME';
    }
  }, [currentDuelPair, currentPhase, currentPlayer?.id, gameRoom?.current_phase, players]);

  const phaseAny = gameRoom?.current_phase as any;
  const persistedGameResult = currentPhase === 'finished'
    ? [...(phaseAny?.actions || [])].reverse().find((action: any) => action.type === 'game_finished')
    : null;
  const winnerPlayerName = currentPhase === 'finished'
    ? persistedGameResult?.winnerName
      || (phaseAny?.winner ? players.find((player) => player.id === phaseAny.winner)?.player_name : null)
      || null
    : null;

  const getActionPhaseLabel = useCallback((action: any) => {
    if (action?.type === 'game_finished') return 'GAME END';
    if (DUEL_ACTION_TYPES.has(action?.type)) return 'DUEL';
    if (gameRoom?.status === 'transaction_2') return 'TRANSACTION 2';
    return 'TRANSACTION 1';
  }, [gameRoom?.status]);

  const handleToggleRightSidebar = useCallback(() => {
    setRightSidebarOpen((current) => !current);
  }, []);

  const getActionSummary = useCallback((action: any) => {
    if (!action) return 'No action';
    if (action.type === 'game_finished') { const winner = action.winnerName || winnerPlayerName || 'No Winner'; return `Winner: ${winner}${typeof action.winnerMoney === 'number' ? ` with $${action.winnerMoney}` : ''}`; }
    if (action.type === 'tax') return `claimed ${CARD_RULES.K.name} and collected $${action.amount ?? 0} tax ($${action.taxPerPlayer ?? 25}/player)`;
    if (action.type === 'insurance') return `claimed ${CARD_RULES['4'].name} and insured $${action.amount ?? 100}`;
    if (action.type === 'bribe') return `claimed ${CARD_RULES.Q.name} against ${action.targetPlayerName || 'a player'}`;
    if (action.type === 'lawsuit') return `claimed ${CARD_RULES.A.name} against ${action.targetPlayerName || 'a player'}`;
    if (action.type === 'steal') {
      const targetNames = (action.targetIds || [action.targetId]).map((targetId: string) => playerById.get(targetId)?.player_name || 'a player').join(', ');
      return `claimed ${CARD_RULES['7'].name} against ${targetNames}`;
    }
    if (action.type === 'invest') {
      const betSummary = Array.isArray(action.investments) && action.investments.length > 0
        ? action.investments.map((investment: any) => `${playerById.get(investment.targetId)?.player_name || 'a duelist'} ($${investment.amount})`).join(', ')
        : `${playerById.get(action.targetId)?.player_name || 'a duelist'} ($${action.amount ?? 0})`;
      return `claimed ${CARD_RULES.J.name} and bet on ${betSummary}`;
    }
    if (action.type === 'chicken_out') return 'took a free pass for $25';
    if (action.type === 'duel_result') { const winner = action.winnerName || 'DRAW'; const loser = action.loserName || 'No Loser'; const investorBonus = (action.investmentBonus ?? 0) > 0 ? ` | Investors +$${action.investmentBonus}` : ''; return `${winner} defeated ${loser}${investorBonus}`; }
    if (action.type === 'duel_start') return `Duel round ${(action.roundIndex ?? 0) + 1} started`;
    if (action.type === 'call_bluff') {
      const targetName = playerById.get(action.targetPlayerId)?.player_name || 'a player';
      const callerName = playerById.get(action.playerId)?.player_name || 'Someone';
      if (action.wasCorrect) {
        const penText = action.penaltyMultiplier === 2 ? '$200/2 cards' : '$100/1 card';
        return `${callerName} correctly called ${targetName}'s bluff! ${targetName} pays ${penText}`;
      }
      return `${callerName} wrongly called ${targetName}'s bluff and pays $100`;
    }
    if (action.type === 'steal_confirm') return `kept cards from ${action.targetPlayerName || 'a player'}`;
    return String(action.type || '').split('_').join(' ');
  }, [playerById, winnerPlayerName]);
  getActionSummaryRef.current = getActionSummary;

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
    return <GameLobby
      onCreateGame={handleCreateGame}
      onJoinGame={handleJoinGame}
      onRequestJoin={handleRequestRoomJoin}
      onEnterApprovedRoom={handleEnterApprovedRoom}
      joinError={joinError}
      onClearJoinError={handleClearJoinError}
      defaultPlayerName={defaultName}
      userEmail={user.email || ''}
      stats={userStats}
      history={gameHistory}
      accountLoading={accountLoading}
      onRefreshAccount={loadAccountData}
      onSignOut={handleSignOut}
      availableRooms={availableRooms}
      joinRequests={myJoinRequests}
      roomsLoading={roomsLoading}
      onRefreshRooms={() => { void loadRoomBrowser(); }}
    />;
  }

  if (appState === 'waiting') {
    if (!gameRoom || !currentPlayer) return <div className="p-6 text-white">Loading room...</div>;
    return <WaitingRoom
      roomCode={gameRoom.code}
      roomName={gameRoom.room_name || `Room ${gameRoom.code}`}
      players={players}
      isHost={currentPlayer.id === gameRoom.host_id}
      onStartGame={handleStartGame}
      currentPlayerId={currentPlayer.id}
      joinRequests={hostJoinRequests}
      onRespondToJoinRequest={handleRespondToJoinRequest}
      onRefreshJoinRequests={async () => {
        await Promise.all([
          loadPlayers(gameRoom.id),
          loadHostJoinRequests(gameRoom.id)
        ]);
      }}
    />;
  }

  // Playing state
  if (!gameRoom || !currentPlayer) return <div className="p-6 text-white">Loading game...</div>;

  return (
    <div className="h-[100dvh] m-0 p-0 bg-gray-900 text-white">
      <div className="game-shell h-[100dvh] overflow-hidden flex flex-col m-0 p-0">

        {/* Desktop sidebar rail. Game info remains inline on smaller screens. */}
        <aside className="hidden xl:flex fixed left-0 top-0 h-full w-12 bg-slate-900/60 backdrop-blur-2xl border-r border-slate-800/30 flex-col z-40 items-center pt-4 shadow-[10px_0_30px_rgba(0,0,0,0.5)]">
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
        <div className={`min-h-0 w-full flex-1 pt-[52px] sm:pt-[56px] ${leftSidebarOpen ? 'xl:pl-80' : 'xl:pl-12'} ${rightSidebarOpen ? 'xl:pr-80' : 'xl:pr-12'} overflow-y-auto overflow-x-hidden flex flex-col`}>
          {/* Game Header */}
          <GameHeader
            room={gameRoom}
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
              duelPairs={activeDuelPairs}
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
            timerDuration={callBluffContextAction ? (['insurance', 'invest', 'bribe', 'rearrange_fixtures'].includes(callBluffContextAction.type) ? 5 : 30) : 0}
            onAction={handleGameAction}
            onShowBluffModal={() => { setPendingAction(callBluffContextAction); setShowBluffModal(true); }}
          />

          {/* Poker Table */}
          <PokerTable
            activePlayers={activePlayers}
            currentPlayer={currentPlayer}
            players={players}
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
          onToggle={handleToggleRightSidebar}
        />

        </div>
        {/* Hand Panel */}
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

      <GameEndOverlay
        show={currentPhase === 'finished'}
        winnerName={winnerPlayerName}
        currentPlayerName={currentPlayer.player_name}
        finalMoney={currentPlayer.money ?? 0}
        finishedAt={gameRoom.updated_at}
        onExit={handleConfirmExit}
      />
    </div>
  );
}
