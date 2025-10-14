import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export type CardType = 'K' | 'Q' | 'J' | 'A' | '7' | '4';

export interface Card {
  type: CardType;
  name: string;
  description: string;
}

export const CARDS: Record<CardType, Card> = {
  'K': { type: 'K', name: 'SHARK', description: 'Tax all players $25' },
  'Q': { type: 'Q', name: 'PIMP', description: 'Bribe, Bank, or Match Fix' },
  'J': { type: 'J', name: 'BOOKIE', description: 'Invest in duel outcomes' },
  'A': { type: 'A', name: 'LAWYER', description: 'Lawsuit for 50% of target\'s money' },
  '7': { type: '7', name: 'ANARCHIST', description: 'Steal another player\'s hand' },
  '4': { type: '4', name: 'INSURANCE', description: 'Insure yourself for $100' }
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
