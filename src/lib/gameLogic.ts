import { CardType } from './supabase';

export function getDuelWinner(card1: CardType, card2: CardType): 'player1' | 'player2' | 'tie' {
  if (card1 === card2) return 'tie';

  const wins: Record<CardType, CardType[]> = {
    'K': ['Q', '7'],
    'Q': ['J', '7'],
    'J': ['K', '7'],
    'A': ['K', 'Q', 'J', '7'],
    '7': ['4'],
    '4': []
  };

  const ties: Record<CardType, CardType[]> = {
    'K': ['4'],
    'Q': ['4'],
    'J': ['4'],
    'A': ['4'],
    '7': [],
    '4': ['K', 'Q', 'J', 'A']
  };

  if (wins[card1].includes(card2)) return 'player1';
  if (wins[card2].includes(card1)) return 'player2';
  if (ties[card1].includes(card2) || ties[card2].includes(card1)) return 'tie';

  return 'tie';
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

export function dealCards(playerCount: number): CardType[][] {
  const deck: CardType[] = ['K', 'Q', 'J', 'A', '7', '4'];
  const hands: CardType[][] = Array(playerCount).fill(null).map(() => []);

  for (let i = 0; i < 4; i++) {
    for (let p = 0; p < playerCount; p++) {
      const randomIndex = Math.floor(Math.random() * deck.length);
      hands[p].push(deck[randomIndex]);
    }
  }

  return hands;
}

export function getCardColor(cardType: CardType): string {
  const colors: Record<CardType, string> = {
    'K': 'from-red-600 to-red-800',
    'Q': 'from-pink-600 to-pink-800',
    'J': 'from-green-600 to-green-800',
    'A': 'from-slate-700 to-slate-900',
    '7': 'from-orange-600 to-orange-800',
    '4': 'from-blue-600 to-blue-800'
  };
  return colors[cardType];
}

export function getCardIcon(cardType: CardType): string {
  const icons: Record<CardType, string> = {
    'K': '♔',
    'Q': '♕',
    'J': '♗',
    'A': '⚖',
    '7': '⚡',
    '4': '🛡'
  };
  return icons[cardType];
}
