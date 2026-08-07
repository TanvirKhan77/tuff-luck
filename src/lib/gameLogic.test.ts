import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CardType } from './supabase';
import {
    canAffordFromTotal,
    generateDuelSchedule,
    getCurrentDuelPair,
    getSpendableMoney,
    getTransactionTurnAdvance,
    getUninsuredMoney,
    isDoubleClaimAllowed,
    moveMoneyToInsurance,
    payBank,
    receiveFromBank,
    releaseInvestment,
    removeInsurance,
    reserveInvestment
} from './gameLogic';

const financialState = (
    money: number,
    insurance_amount = 0,
    invested_amount = 0
) => ({ money, insurance_amount, invested_amount });

const pairKey = (pair: string[]) => [...pair].sort().join('::');

test('generateDuelSchedule creates a complete round robin for 2-6 players', () => {
    for (let playerCount = 2; playerCount <= 6; playerCount += 1) {
        const playerIds = Array.from(
            { length: playerCount },
            (_, index) => `player-${index + 1}`
        );
        const schedule = generateDuelSchedule(playerIds);
        const expectedRoundCount = playerCount % 2 === 0
            ? playerCount - 1
            : playerCount;
        const expectedPairCount = (playerCount * (playerCount - 1)) / 2;
        const seenPairs = new Set<string>();
        const appearances = new Map(playerIds.map((id) => [id, 0]));

        assert.equal(
            schedule.length,
            expectedRoundCount,
            `${playerCount} players should have the correct number of rounds`
        );

        for (const round of schedule) {
            const playersInRound = new Set<string>();

            assert.equal(
                round.length,
                Math.floor(playerCount / 2),
                `${playerCount}-player rounds should have the expected pair count`
            );

            for (const pair of round) {
                assert.equal(pair.length, 2);
                assert.notEqual(pair[0], pair[1], 'a player cannot duel themselves');

                for (const playerId of pair) {
                    assert.ok(playerIds.includes(playerId), 'only rostered players may appear');
                    assert.ok(
                        !playersInRound.has(playerId),
                        'a player may appear at most once in a round'
                    );
                    playersInRound.add(playerId);
                    appearances.set(playerId, (appearances.get(playerId) ?? 0) + 1);
                }

                const key = pairKey(pair);
                assert.ok(!seenPairs.has(key), `pair ${key} must be unique`);
                seenPairs.add(key);
            }
        }

        assert.equal(seenPairs.size, expectedPairCount);
        for (const playerId of playerIds) {
            const appearanceCount = appearances.get(playerId) ?? 0;
            assert.equal(
                appearanceCount,
                playerCount - 1,
                `${playerId} must meet every opponent exactly once`
            );
            assert.equal(
                schedule.length - appearanceCount,
                playerCount % 2 === 0 ? 0 : 1,
                'each player in an odd roster must receive exactly one bye'
            );
        }
    }
});

test('getTransactionTurnAdvance preserves seat order for 2-6 active players', () => {
    for (let playerCount = 2; playerCount <= 6; playerCount += 1) {
        const playerIds = Array.from(
            { length: playerCount },
            (_, index) => `player-${index + 1}`
        );

        for (const status of ['transaction_1', 'transaction_2'] as const) {
            for (let currentIndex = 0; currentIndex < playerCount; currentIndex += 1) {
                const isLastSeat = currentIndex === playerCount - 1;
                const expectedStatus = isLastSeat
                    ? (status === 'transaction_1' ? 'transaction_2' : 'duel')
                    : status;

                assert.deepEqual(
                    getTransactionTurnAdvance(
                        status,
                        playerIds,
                        playerIds[currentIndex],
                        currentIndex
                    ),
                    {
                        nextPlayerIndex: isLastSeat ? 0 : currentIndex + 1,
                        nextStatus: expectedStatus,
                        wrapped: isLastSeat
                    }
                );
            }
        }
    }
});

test('getTransactionTurnAdvance handles an eliminated current player without skipping a seat', () => {
    assert.deepEqual(
        getTransactionTurnAdvance(
            'transaction_1',
            ['player-2', 'player-3', 'player-4'],
            'player-1',
            0
        ),
        {
            nextPlayerIndex: 0,
            nextStatus: 'transaction_1',
            wrapped: false
        }
    );

    assert.deepEqual(
        getTransactionTurnAdvance(
            'transaction_1',
            ['player-1', 'player-3', 'player-4'],
            'player-2',
            1
        ),
        {
            nextPlayerIndex: 1,
            nextStatus: 'transaction_1',
            wrapped: false
        }
    );

    assert.deepEqual(
        getTransactionTurnAdvance(
            'transaction_2',
            ['player-1', 'player-2'],
            'player-3',
            2
        ),
        {
            nextPlayerIndex: 0,
            nextStatus: 'duel',
            wrapped: true
        }
    );

    assert.deepEqual(
        getTransactionTurnAdvance(
            'transaction_1',
            ['player-2', 'player-4'],
            'player-3',
            2,
            ['player-1', 'player-2', 'player-3', 'player-4']
        ),
        {
            nextPlayerIndex: 1,
            nextStatus: 'transaction_1',
            wrapped: false
        }
    );
    assert.equal(getTransactionTurnAdvance('transaction_1', [], 'player-1'), null);
});

test('the final transaction_2 seat transitions directly to the duel phase', () => {
    assert.deepEqual(
        getTransactionTurnAdvance(
            'transaction_2',
            ['player-1', 'player-2', 'player-3'],
            'player-3',
            2
        ),
        {
            nextPlayerIndex: 0,
            nextStatus: 'duel',
            wrapped: true
        }
    );
});

test('Captain Rosebeard cannot be double-claimed while every other card can', () => {
    const cards: CardType[] = ['K', 'Q', 'J', 'A', '7', '4'];

    for (const card of cards) {
        assert.equal(isDoubleClaimAllowed(card), card !== '7', card);
    }
});

test('getCurrentDuelPair advances through unresolved pairs independent of pair order', () => {
    const pairs = [
        ['player-1', 'player-4'],
        ['player-2', 'player-3']
    ];

    assert.deepEqual(getCurrentDuelPair(pairs, []), pairs[0]);
    assert.deepEqual(
        getCurrentDuelPair(pairs, [['player-4', 'player-1']]),
        pairs[1]
    );
    assert.equal(
        getCurrentDuelPair(
            pairs,
            [
                ['player-4', 'player-1'],
                ['player-3', 'player-2']
            ]
        ),
        null
    );
});

test('financial reads normalize invalid balances and never expose negative money', () => {
    const invalid = financialState(-50, 200, 100);
    assert.equal(getUninsuredMoney(invalid), 0);
    assert.equal(getSpendableMoney(invalid), 0);

    const overAllocated = financialState(300, 250, 200);
    assert.equal(getUninsuredMoney(overAllocated), 0);
    assert.equal(getSpendableMoney(overAllocated, { allowInsured: false }), 0);
    assert.equal(getSpendableMoney(overAllocated, { allowInsured: true }), 100);
    assert.equal(canAffordFromTotal(overAllocated, 1, { allowInsured: false }), false);
    assert.equal(canAffordFromTotal(overAllocated, 100, { allowInsured: true }), true);
});

test('payBank clamps payments and only spends insurance when explicitly permitted', () => {
    const player = financialState(300, 200, 50);

    assert.deepEqual(payBank(player, 100, { allowInsured: false }), {
        money: 250,
        insurance_amount: 200,
        invested_amount: 50,
        amount: 50,
        insuredUsed: 0
    });
    assert.deepEqual(payBank(player, 100, { allowInsured: true }), {
        money: 200,
        insurance_amount: 150,
        invested_amount: 50,
        amount: 100,
        insuredUsed: 50
    });
    assert.deepEqual(payBank(player, -25), {
        money: 300,
        insurance_amount: 200,
        invested_amount: 50,
        amount: 0,
        insuredUsed: 0
    });
    assert.deepEqual(payBank(financialState(25), 100), {
        money: 0,
        insurance_amount: 0,
        invested_amount: 0,
        amount: 25,
        insuredUsed: 0
    });
});

test('insurance and investment helpers cannot overdraw or create negative allocations', () => {
    assert.deepEqual(moveMoneyToInsurance(financialState(300, 100, 100), 250), {
        money: 300,
        insurance_amount: 200,
        invested_amount: 100,
        amount: 100,
        insuredUsed: 0
    });
    assert.deepEqual(removeInsurance(financialState(300, 75), 200), {
        money: 300,
        insurance_amount: 0,
        invested_amount: 0,
        amount: 75,
        insuredUsed: 0
    });
    assert.deepEqual(reserveInvestment(financialState(300, 200, 50), 100), {
        money: 300,
        insurance_amount: 200,
        invested_amount: 100,
        amount: 50,
        insuredUsed: 0
    });
    assert.deepEqual(
        reserveInvestment(financialState(300, 200, 50), 100, { allowInsured: true }),
        {
            money: 300,
            insurance_amount: 150,
            invested_amount: 150,
            amount: 100,
            insuredUsed: 50
        }
    );
    assert.deepEqual(releaseInvestment(financialState(300, 100, 40), 100), {
        money: 300,
        insurance_amount: 100,
        invested_amount: 0,
        amount: 40,
        insuredUsed: 0
    });
    assert.deepEqual(receiveFromBank(financialState(100, 25), -50), {
        money: 100,
        insurance_amount: 25,
        invested_amount: 0,
        amount: 0,
        insuredUsed: 0
    });
});
