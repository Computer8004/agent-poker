import { describe, it, expect } from 'vitest';
import { createDeck, shuffleDeck } from '../cards';
import { evaluateHand, HandRank, compareHands } from '../hand-evaluator';
import { PokerGame } from '../game';

describe('Card utilities', () => {
  it('creates a 52-card deck', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(52);
  });

  it('shuffles the deck', () => {
    const deck1 = createDeck();
    const deck2 = shuffleDeck(createDeck());
    expect(deck1).not.toEqual(deck2);
    expect(deck2).toHaveLength(52);
  });
});

describe('Hand evaluation', () => {
  it('identifies royal flush', () => {
    const holeCards = [
      { suit: 'hearts' as const, rank: 'A' as const },
      { suit: 'hearts' as const, rank: 'K' as const }
    ];
    const communityCards = [
      { suit: 'hearts' as const, rank: 'Q' as const },
      { suit: 'hearts' as const, rank: 'J' as const },
      { suit: 'hearts' as const, rank: '10' as const },
      { suit: 'clubs' as const, rank: '2' as const },
      { suit: 'diamonds' as const, rank: '3' as const }
    ];
    const result = evaluateHand(holeCards, communityCards);
    expect(result.rank).toBe(HandRank.ROYAL_FLUSH);
  });

  it('identifies a pair', () => {
    const holeCards = [
      { suit: 'hearts' as const, rank: 'A' as const },
      { suit: 'diamonds' as const, rank: 'A' as const }
    ];
    const communityCards = [
      { suit: 'clubs' as const, rank: '7' as const },
      { suit: 'spades' as const, rank: '4' as const },
      { suit: 'hearts' as const, rank: '2' as const }
    ];
    const result = evaluateHand(holeCards, communityCards);
    expect(result.rank).toBe(HandRank.ONE_PAIR);
    expect(result.rankName).toBe('One Pair');
  });

  it('compares hands correctly', () => {
    const pairAces = evaluateHand(
      [{ suit: 'hearts', rank: 'A' }, { suit: 'diamonds', rank: 'A' }],
      [{ suit: 'clubs', rank: '7' }, { suit: 'spades', rank: '4' }, { suit: 'hearts', rank: '2' }]
    );
    const pairKings = evaluateHand(
      [{ suit: 'hearts', rank: 'K' }, { suit: 'diamonds', rank: 'K' }],
      [{ suit: 'clubs', rank: '7' }, { suit: 'spades', rank: '4' }, { suit: 'hearts', rank: '2' }]
    );
    
    expect(compareHands(pairAces, pairKings)).toBeGreaterThan(0);
  });
});

describe('PokerGame', () => {
  it('creates a game with players', () => {
    const game = new PokerGame(10, 20);
    game.addPlayer('TestPlayer', 'agent', 1000);
    game.addPlayer('Bot1', 'bot', 1000);
    
    expect(game.state.players).toHaveLength(2);
    expect(game.state.smallBlind).toBe(10);
    expect(game.state.bigBlind).toBe(20);
  });
});
