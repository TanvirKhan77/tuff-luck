import type { CardType, GameRoom, Player } from './supabase';

export interface CardRule {
    name: string;
    deckCount: number;
    summary: string;
    singleAction: string;
    doubleAction: string;
    blockText?: string;
    maxClaimCount?: 1 | 2;
    ui: {
        actionLabel: string;
        targetPrompt?: string;
        blockLabel?: string;
        acceptLabel?: string;
    };
}

export const CARD_RULES: Record<CardType, CardRule> = {
    'K': {
        name: 'Count Taxula',
        deckCount: 4,
        summary: 'Charge every other player $25 tax.',
        singleAction: 'Claim this card to charge $25 tax per other player. Targets may claim Count Taxula to block the tax.',
        doubleAction: 'Claim two Count Taxulas to charge $50 tax per other player. A single Count Taxula only blocks half of a double tax.',
        blockText: 'Claim Count Taxula to block tax payments.',
        ui: {
            actionLabel: 'Collect $25 Tax Per Player',
            blockLabel: 'Block Count Taxula'
        }
    },
    'Q': {
        name: 'Lady Bribesworth',
        deckCount: 4,
        summary: 'Pay $25 to remove $100 of insured money.',
        singleAction: 'Claim this card to bribe $25 to the bank and remove $100 of a player\'s insured stack.',
        doubleAction: 'Claim two Lady Bribesworths to bribe $50 and remove $200 from one player or $100 from each of two players.',
        ui: {
            actionLabel: 'Bribe Away $100 Insurance',
            targetPrompt: 'Select a player whose insurance you want to remove:'
        }
    },
    'J': {
        name: 'Parlay DuPont',
        deckCount: 4,
        summary: 'Bet on an upcoming duel.',
        singleAction: 'Claim this card to place one bet on a player in the upcoming duel round.',
        doubleAction: 'Claim two Parlay DuPonts to place two separate bets on the upcoming duel round.',
        ui: {
            actionLabel: 'Place $100 Bet',
            targetPrompt: 'Select a duelist to back in the upcoming round:'
        }
    },
    'A': {
        name: 'Crude Law',
        deckCount: 2,
        summary: 'Pay $25 to force a player to lose 50% of uninsured money.',
        singleAction: 'Claim this card to pay $25 to the bank and file one lawsuit against a player.',
        doubleAction: 'Claim two Crude Laws to file two lawsuits, or hit one player for a 75% uninsured-money penalty.',
        ui: {
            actionLabel: 'File Lawsuit $25',
            targetPrompt: 'Select a player to sue:'
        }
    },
    '7': {
        name: 'Captain Rosebeard',
        deckCount: 3,
        maxClaimCount: 1,
        summary: 'Seize another player\'s hand and keep any two cards.',
        singleAction: 'Claim this card to seize one player\'s hand, then keep any two cards from the four-card pool.',
        doubleAction: 'Captain Rosebeard is limited to a single claim and can seize only one hand per turn.',
        ui: {
            actionLabel: 'Seize Hand',
            targetPrompt: 'Select a player whose hand you want to seize:',
            acceptLabel: 'Accept Hand Seizure'
        }
    },
    '4': {
        name: 'Merchantstein',
        deckCount: 3,
        summary: 'Insure $100 from your stack.',
        singleAction: 'Claim this card to insure $100 in the bank. Insured money is protected from taxes and lawsuits.',
        doubleAction: 'Claim two Merchantsteins to insure $200 in the bank.',
        ui: {
            actionLabel: 'Insure $100'
        }
    }
};

export function isDoubleClaimAllowed(cardType: CardType): boolean {
    return (CARD_RULES[cardType].maxClaimCount ?? 2) === 2;
}

export type TransactionStatus = 'transaction_1' | 'transaction_2';

export interface TransactionTurnAdvance {
    nextPlayerIndex: number;
    nextStatus: TransactionStatus | 'duel';
    wrapped: boolean;
}

/**
 * Resolve the next seat from a freshly sorted active roster. The current
 * player's id is preferred over a positional index so eliminations cannot
 * silently change whose turn is being completed.
 */
export function getTransactionTurnAdvance(
    status: TransactionStatus,
    activePlayerIds: string[],
    currentPlayerId: string,
    fallbackIndex = 0,
    stableSeatOrderIds: string[] = activePlayerIds
): TransactionTurnAdvance | null {
    if (activePlayerIds.length === 0) return null;

    const currentIndex = activePlayerIds.indexOf(currentPlayerId);
    const normalizedFallback = Math.max(fallbackIndex, 0);
    let nextPlayerIndex: number;
    let wrapped: boolean;

    if (currentIndex !== -1) {
        nextPlayerIndex = (currentIndex + 1) % activePlayerIds.length;
        wrapped = nextPlayerIndex === 0;
    } else {
        // Multiple people may be eliminated while a multi-player response is
        // resolving. Locate the successor in the immutable seat order instead
        // of applying an old positional index to the now-shrunken active list.
        const stableCurrentIndex = stableSeatOrderIds.indexOf(currentPlayerId);
        let successorIndex = -1;
        let successorWrapped = false;
        if (stableCurrentIndex !== -1) {
            for (let offset = 1; offset <= stableSeatOrderIds.length; offset += 1) {
                const rawIndex = stableCurrentIndex + offset;
                const candidateId = stableSeatOrderIds[rawIndex % stableSeatOrderIds.length];
                const activeIndex = activePlayerIds.indexOf(candidateId);
                if (activeIndex === -1) continue;
                successorIndex = activeIndex;
                successorWrapped = rawIndex >= stableSeatOrderIds.length;
                break;
            }
        }
        nextPlayerIndex = successorIndex === -1
            ? normalizedFallback % activePlayerIds.length
            : successorIndex;
        wrapped = successorIndex === -1
            ? normalizedFallback >= activePlayerIds.length
            : successorWrapped;
    }

    return {
        nextPlayerIndex,
        nextStatus: wrapped
            ? (status === 'transaction_1' ? 'transaction_2' : 'duel')
            : status,
        wrapped
    };
}

export function getCurrentDuelPair(pairs: string[][], resolvedPairs: string[][]): string[] | null {
    const resolvedKeys = new Set(resolvedPairs.map(getPairKey));
    return pairs.find((pair) => pair.length === 2 && !resolvedKeys.has(getPairKey(pair))) ?? null;
}

const CARD_ORDER: CardType[] = ['K', 'Q', 'J', 'A', '7', '4'];

function createDeck(): CardType[] {
    return CARD_ORDER.flatMap((cardType) => Array(CARD_RULES[cardType].deckCount).fill(cardType));
}

export interface FinancialState {
    money: number;
    insurance_amount: number;
    invested_amount: number;
}

export interface FinancialChange extends FinancialState {
    amount: number;
    insuredUsed: number;
}

function getNormalizedFinancialState(player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>): FinancialState {
    const money = Math.max(player.money ?? 0, 0);
    const invested_amount = Math.max(Math.min(player.invested_amount ?? 0, money), 0);
    const insurance_amount = Math.max(Math.min(player.insurance_amount ?? 0, money - invested_amount), 0);

    return {
        money,
        insurance_amount,
        invested_amount
    };
}

export function getUninsuredMoney(player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>): number {
    const { money, insurance_amount, invested_amount } = getNormalizedFinancialState(player);
    return Math.max(money - insurance_amount - invested_amount, 0);
}

export function getSpendableMoney(
    player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
    options?: { allowInsured?: boolean }
): number {
    const { money, invested_amount } = getNormalizedFinancialState(player);
    if (options?.allowInsured === false) {
        return getUninsuredMoney(player);
    }

    return Math.max(money - invested_amount, 0);
}

export function getUpcomingDuelPairs(
    room: Pick<GameRoom, 'status' | 'current_phase'>
): string[][] {
    if (room.status === 'duel') {
        return room.current_phase?.duel_pairs || [];
    }

    if (room.current_phase?.duel_pairs?.length) {
        return room.current_phase.duel_pairs;
    }

    const schedule = room.current_phase?.duel_schedule || [];
    const roundIndex = room.current_phase?.duel_round_index ?? 0;
    return schedule[roundIndex] || [];
}

export function getPairKey(pair: string[]): string {
    return [...pair].sort().join('::');
}

export function filterPlayableDuelPairs(
    pairs: string[][],
    activePlayerIds: string[]
): string[][] {
    const activeSet = new Set(activePlayerIds);

    return pairs.filter(
        (pair) =>
            pair.length === 2 &&
            activeSet.has(pair[0]) &&
            activeSet.has(pair[1])
    );
}

export function canAffordFromTotal(
    player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
    amount: number,
    options?: { allowInsured?: boolean }
): boolean {
    return getSpendableMoney(player, options) >= Math.max(amount, 0);
}

export function payBank(
    player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
    amount: number,
    options?: { allowInsured?: boolean }
): FinancialChange {
    const { money, insurance_amount, invested_amount } = getNormalizedFinancialState(player);
    const requestedAmount = Math.max(amount, 0);
    const uninsuredBefore = Math.max(money - insurance_amount - invested_amount, 0);
    const maxPayable = options?.allowInsured === false
        ? uninsuredBefore
        : Math.max(money - invested_amount, 0);
    const paidAmount = Math.min(requestedAmount, maxPayable);
    const insuredUsed = options?.allowInsured === false
        ? 0
        : Math.max(paidAmount - uninsuredBefore, 0);

    return {
        money: money - paidAmount,
        insurance_amount: Math.max(insurance_amount - insuredUsed, 0),
        invested_amount,
        amount: paidAmount,
        insuredUsed
    };
}

export function receiveFromBank(
    player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
    amount: number
): FinancialChange {
    const { money, insurance_amount, invested_amount } = getNormalizedFinancialState(player);
    const receivedAmount = Math.max(amount, 0);

    return {
        money: money + receivedAmount,
        insurance_amount,
        invested_amount,
        amount: receivedAmount,
        insuredUsed: 0
    };
}

export function moveMoneyToInsurance(
    player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
    amount: number
): FinancialChange {
    const { money, insurance_amount, invested_amount } = getNormalizedFinancialState(player);
    const transferable = Math.min(Math.max(amount, 0), getUninsuredMoney(player));

    return {
        money,
        insurance_amount: insurance_amount + transferable,
        invested_amount,
        amount: transferable,
        insuredUsed: 0
    };
}

export function removeInsurance(
    player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
    amount: number
): FinancialChange {
    const { money, insurance_amount, invested_amount } = getNormalizedFinancialState(player);
    const removable = Math.min(Math.max(amount, 0), insurance_amount);

    return {
        money,
        insurance_amount: insurance_amount - removable,
        invested_amount,
        amount: removable,
        insuredUsed: 0
    };
}

export function reserveInvestment(
    player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
    amount: number,
    options?: { allowInsured?: boolean }
): FinancialChange {
    const { money, insurance_amount, invested_amount } = getNormalizedFinancialState(player);
    const requestedAmount = Math.max(amount, 0);
    const uninsuredBefore = Math.max(money - insurance_amount - invested_amount, 0);
    const maxReservable = options?.allowInsured === true
        ? Math.max(money - invested_amount, 0)
        : uninsuredBefore;
    const reservedAmount = Math.min(requestedAmount, maxReservable);
    const insuredUsed = options?.allowInsured === true
        ? Math.max(reservedAmount - uninsuredBefore, 0)
        : 0;

    return {
        money,
        insurance_amount: Math.max(insurance_amount - insuredUsed, 0),
        invested_amount: invested_amount + reservedAmount,
        amount: reservedAmount,
        insuredUsed
    };
}

export function releaseInvestment(
    player: Pick<Player, 'money' | 'insurance_amount' | 'invested_amount'>,
    amount: number
): FinancialChange {
    const { money, insurance_amount, invested_amount } = getNormalizedFinancialState(player);
    const releasedAmount = Math.min(Math.max(amount, 0), invested_amount);

    return {
        money,
        insurance_amount,
        invested_amount: invested_amount - releasedAmount,
        amount: releasedAmount,
        insuredUsed: 0
    };
}

export function replaceClaimedCardInHand(cards: CardType[], claimedCard: CardType, replacementCard: CardType): CardType[] {
    const replaceIndex = cards.indexOf(claimedCard);
    if (replaceIndex === -1) {
        return [...cards];
    }

    const nextCards = [...cards];
    nextCards[replaceIndex] = replacementCard;
    return nextCards;
}

export function countMatchingCards(cards: CardType[], cardType: CardType): number {
    return cards.filter((card) => card === cardType).length;
}

export function replaceClaimedCardsInHand(
    cards: CardType[],
    claimedCard: CardType,
    replacementCards: CardType[]
): CardType[] {
    if (!replacementCards.length) {
        return [...cards];
    }

    const nextCards = [...cards];
    let replacementIndex = 0;

    for (let index = 0; index < nextCards.length; index += 1) {
        if (nextCards[index] === claimedCard && replacementIndex < replacementCards.length) {
            nextCards[index] = replacementCards[replacementIndex];
            replacementIndex += 1;
        }
    }

    return nextCards;
}

export function removeCardAtIndex(cards: CardType[], index: number): { cards: CardType[]; removedCard: CardType | null } {
    if (index < 0 || index >= cards.length) {
        return { cards: [...cards], removedCard: null };
    }

    const nextCards = cards.filter((_, currentIndex) => currentIndex !== index);
    return {
        cards: nextCards,
        removedCard: cards[index] ?? null
    };
}

export function removeOneCardForPenalty(cards: CardType[]): { cards: CardType[]; removedCard: CardType | null } {
    if (!cards.length) {
        return { cards: [], removedCard: null };
    }

    return removeCardAtIndex(cards, cards.length - 1);
}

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
    const deck = createDeck();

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
    const deck = createDeck();

    // Proper Fisher-Yates shuffle algorithm
    const shuffled = [...deck];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    // Return the requested number of cards
    return shuffled.slice(0, count);
}

export function determineDuelWinner(duelActions: { card: CardType; playerId: string }[]): { playerId: string, loserId: string } | null {
    if (duelActions.length !== 2) return null;

    const [a1, a2] = duelActions;
    const outcome = getDuelWinner(a1.card, a2.card);

    if (outcome === 'player1') {
        return { playerId: a1.playerId, loserId: a2.playerId };
    }
    if (outcome === 'player2') {
        return { playerId: a2.playerId, loserId: a1.playerId };
    }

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
