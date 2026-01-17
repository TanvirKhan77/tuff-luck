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
    const deck: CardType[] = [
        'K', 'K', 'K', 'K',
        'Q', 'Q', 'Q', 'Q',
        'J', 'J', 'J', 'J',
        'A', 'A',
        '7', '7', '7',
        '4', '4', '4'
    ];

    // Proper Fisher-Yates shuffle algorithm
    const shuffled = [...deck];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const hands: CardType[][] = Array(playerCount).fill(null).map(() => []);

    for (let p = 0; p < playerCount; p++) {
        hands[p].push(shuffled[p * 2]);
        hands[p].push(shuffled[p * 2 + 1]);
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

export function generateFreshCards(count: number): CardType[] {
    // Create a full deck
    const deck: CardType[] = [
        'K', 'K', 'K', 'K',
        'Q', 'Q', 'Q', 'Q',
        'J', 'J', 'J', 'J',
        'A', 'A',
        '7', '7', '7',
        '4', '4', '4'
    ];

    // Proper Fisher-Yates shuffle algorithm
    const shuffled = [...deck];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    // Return the requested number of cards
    return shuffled.slice(0, count);
}

export function determineDuelWinner(duelActions: { card: CardType; playerId: string }[], players: any[]): { playerId: string, loserId: string } | null {
    if (duelActions.length !== 2) return null;

    const [a1, a2] = duelActions;
    const outcome = getDuelWinner(a1.card, a2.card);

    if (outcome === 'player1') {
        return { playerId: a1.playerId, loserId: a2.playerId };
    }
    if (outcome === 'player2') {
        return { playerId: a2.playerId, loserId: a1.playerId };
    }
    // tie
    // Card hierarchy: K beats Q, Q beats J, J beats K, A beats all (except 4), 4 draws with all (except 7), 7 beats 4
    const beats: Record<CardType, CardType[]> = {
        'K': ['Q'],
        'Q': ['J'], 
        'J': ['K'],
        'A': ['K', 'Q', 'J', '7'],
        '7': ['4'],
        '4': []
    };

    // Find the winner by comparing all cards
    return null;
}

// NEW: Round-robin pair generator (circle method)
export function generateDuelSchedule(playerIds: string[]): string[][][] {
    const ids = [...playerIds];
    const n = ids.length;
    const rounds: string[][][] = [];

    // Handle odd number: add a bye (null)
    const hasBye = n % 2 !== 0;
    const list = hasBye ? [...ids, '__BYE__'] : ids;
    const m = list.length;

    // Split into two halves
    const fixed = list[0];
    const rot = list.slice(1);

    const getPairsForRound = (roundArr: string[]): string[][] => {
        const left = [fixed, ...roundArr.slice(0, (m / 2) - 1)];
        const right = roundArr.slice((m / 2) - 1).reverse();
        const pairs: string[][] = [];
        for (let i = 0; i < left.length; i++) {
            const a = left[i];
            const b = right[i];
            if (a !== '__BYE__' && b !== '__BYE__') {
                pairs.push([a, b]);
            }
        }
        return pairs;
    };

    let current = [...rot];
    const totalRounds = hasBye ? m - 1 : m - 1; // always n-1 rounds

    for (let r = 0; r < totalRounds; r++) {
        rounds.push(getPairsForRound(current));
        // rotate
        current = [current[current.length - 1], ...current.slice(0, current.length - 1)];
    }
    return rounds;
}
