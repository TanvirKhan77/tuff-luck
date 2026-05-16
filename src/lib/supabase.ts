import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('Missing Supabase environment variables!');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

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
  host_id: string;
  status: 'waiting' | 'transaction_1' | 'transaction_2' | 'duel' | 'finished';
  current_phase: {
    round?: number;
    phase?: string;
    currentPlayerIndex?: number;
    duelists?: string[];
    actions?: any[];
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

export interface GameAction {
  id: string;
  game_room_id: string;
  player_id: string;
  action_type: string;
  action_data: any;
  created_at: string;
}
