import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Debug environment variables
console.log('Supabase URL:', supabaseUrl ? 'Set' : 'Missing');
console.log('Supabase Anon Key:', supabaseAnonKey ? 'Set' : 'Missing');

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('Missing Supabase environment variables!');
  console.error('Please create a .env file with:');
  console.error('VITE_SUPABASE_URL=your_supabase_project_url');
  console.error('VITE_SUPABASE_ANON_KEY=your_supabase_anon_key');
}

export const SUPABASE_ENV_READY = !!supabaseUrl && !!supabaseAnonKey;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export type CardType = 'K' | 'Q' | 'J' | 'A' | '7' | '4';

export interface Card {
  type: CardType;
  name: string;
  description: string;
}

export const CARDS: Record<CardType, Card> = {
  'K': { type: 'K', name: 'SHARK', description: 'Tax all players $25 (can be blocked by another Shark)' },
  'Q': { type: 'Q', name: 'BRIBE', description: 'Break insurance ($25) or Match Fix duel' },
  'J': { type: 'J', name: 'BOOKIE', description: 'Invest any amount in duel outcomes' },
  'A': { type: 'A', name: 'LAWYER', description: 'Lawsuit for 50% of unprotected money ($25)' },
  '7': { type: '7', name: 'REBEL', description: 'Steal another player\'s hand' },
  '4': { type: '4', name: 'INSURER', description: 'Secure $100 from taxes and lawsuits' }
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
    // NEW: Pair-based duel scheduling
    duel_schedule?: string[][][];     // array of rounds; each round is array of [idA,idB]
    duel_round_index?: number;        // current round index (0-based)
    duel_pairs?: string[][];          // current round pairs
    pairs_resolved?: string[][];      // resolved pairs this round
    tiebreaker?: boolean;             // when true, duel is a tie-breaker among top players
    tie_group?: string[];             // ids in current tie group
    winner?: string;                  // winner player ID when game is finished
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
