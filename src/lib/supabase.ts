import { createBrowserClient } from '@supabase/ssr';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables!');
}

export const supabase = createBrowserClient(supabaseUrl, supabaseAnonKey, {
  isSingleton: true,
});

export type CardType = 'K' | 'Q' | 'J' | 'A' | '7' | '4';

export interface Card {
  type: CardType;
  name: string;
  description: string;
}

export const CARDS: Record<CardType, Card> = {
  'K': { type: 'K', name: 'Count Taxula', description: 'Charge every other player $25 tax.' },
  'Q': { type: 'Q', name: 'Lady Bribesworth', description: 'Pay $25 to remove $100 of insured money.' },
  'J': { type: 'J', name: 'Parlay DuPont', description: 'Bet on an upcoming duel.' },
  'A': { type: 'A', name: 'Crude Law', description: 'Pay $25 to force a player to lose 50% of uninsured money.' },
  '7': { type: '7', name: 'Captain Rosebeard', description: 'Seize another player\'s hand and keep any two cards.' },
  '4': { type: '4', name: 'Merchantstein', description: 'Insure $100 from your stack.' }
};

export interface Player {
  id: string;
  user_id?: string | null;
  game_room_id: string;
  player_name: string;
  player_index: number;
  money: number;
  cards: CardType[];
  is_active: boolean;
  insurance_amount: number;
  invested_amount: number;
  has_one_card_penalty: boolean;
  created_at: string;
}

export interface GameRoom {
  id: string;
  code: string;
  room_name: string;
  host_id: string;
  status: 'waiting' | 'transaction_1' | 'transaction_2' | 'duel' | 'finished';
  current_phase: {
    round?: number;
    phase?: string;
    currentPlayerIndex?: number;
    currentPlayerId?: string;
    turnSequence?: number;
    actionRevision?: number;
    duelists?: string[];
    actions?: any[];
    action_history?: any[];
    duel_results?: any[];
    duel_schedule?: string[][][];
    duel_round_index?: number;
    duel_pairs?: string[][];
    pairs_resolved?: string[][];
    tiebreaker?: boolean;
    tie_group?: string[];
  };
  pot: number;
  created_at: string;
  updated_at: string;
}

export interface AvailableRoom {
  id: string;
  code: string;
  room_name: string;
  host_name: string;
  player_count: number;
  created_at: string;
  belongs_to_current_user?: boolean;
}

export interface GameJoinRequest {
  id: string;
  game_room_id: string;
  requester_user_id: string;
  player_name: string;
  status: 'pending' | 'approved' | 'rejected';
  player_id: string | null;
  requested_at: string;
  responded_at: string | null;
  updated_at: string;
  room_name?: string;
  room_code?: string;
}

export interface GameAction {
  id: string;
  game_room_id: string;
  player_id: string;
  action_type: string;
  action_data: any;
  created_at: string;
}

export interface Profile {
  id: string;
  display_name: string;
  created_at: string;
  updated_at: string;
}

export interface UserStats {
  user_id: string;
  games_played: number;
  wins: number;
  losses: number;
  total_final_money: number;
  best_final_money: number;
  last_played_at: string | null;
  updated_at: string;
}

export interface GameHistory {
  id: string;
  game_room_id: string;
  user_id: string;
  room_code: string;
  player_name: string;
  placement: number;
  final_money: number;
  is_winner: boolean;
  player_count: number;
  played_at: string;
}
