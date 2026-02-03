import { Card, Rank, getRankValue } from './cards';

// Hand rankings from lowest to highest
export enum HandRank {
  HIGH_CARD = 1,
  ONE_PAIR = 2,
  TWO_PAIR = 3,
  THREE_OF_A_KIND = 4,
  STRAIGHT = 5,
  FLUSH = 6,
  FULL_HOUSE = 7,
  FOUR_OF_A_KIND = 8,
  STRAIGHT_FLUSH = 9,
  ROYAL_FLUSH = 10
}

export interface HandResult {
  rank: HandRank;
  rankName: string;
  values: number[]; // Kickers, sorted by importance
  cards: Card[]; // The 5 cards making the hand
}

function countRanks(cards: Card[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const card of cards) {
    const val = getRankValue(card.rank);
    counts.set(val, (counts.get(val) || 0) + 1);
  }
  return counts;
}

function getSuits(cards: Card[]): Map<string, number> {
  const suits = new Map<string, number>();
  for (const card of cards) {
    suits.set(card.suit, (suits.get(card.suit) || 0) + 1);
  }
  return suits;
}

function isFlush(cards: Card[]): { isFlush: boolean; suitCards?: Card[] } {
  const suits = getSuits(cards);
  for (const [suit, count] of suits) {
    if (count >= 5) {
      const suitCards = cards.filter(c => c.suit === suit).sort((a, b) => getRankValue(b.rank) - getRankValue(a.rank));
      return { isFlush: true, suitCards };
    }
  }
  return { isFlush: false };
}

function isStraight(sortedValues: number[]): { isStraight: boolean; highCard?: number } {
  // Remove duplicates and sort descending
  const unique = [...new Set(sortedValues)].sort((a, b) => b - a);
  
  // Check for 5-high straight (A-2-3-4-5)
  if (unique.includes(14) && unique.includes(5) && unique.includes(4) && unique.includes(3) && unique.includes(2)) {
    if (!unique.includes(6)) { // Make sure it's not part of a higher straight
      return { isStraight: true, highCard: 5 };
    }
  }
  
  // Check for normal straights
  for (let i = 0; i <= unique.length - 5; i++) {
    if (unique[i] - unique[i + 4] === 4) {
      return { isStraight: true, highCard: unique[i] };
    }
  }
  
  return { isStraight: false };
}

export function evaluateHand(holeCards: Card[], communityCards: Card[]): HandResult {
  const allCards = [...holeCards, ...communityCards];
  const sortedCards = [...allCards].sort((a, b) => getRankValue(b.rank) - getRankValue(a.rank));
  const sortedValues = sortedCards.map(c => getRankValue(c.rank));
  const rankCounts = countRanks(allCards);
  
  // Build arrays for different count categories
  const quads: number[] = [];
  const trips: number[] = [];
  const pairs: number[] = [];
  const singles: number[] = [];
  
  for (const [val, count] of rankCounts) {
    if (count === 4) quads.push(val);
    else if (count === 3) trips.push(val);
    else if (count === 2) pairs.push(val);
    else singles.push(val);
  }
  
  quads.sort((a, b) => b - a);
  trips.sort((a, b) => b - a);
  pairs.sort((a, b) => b - a);
  singles.sort((a, b) => b - a);
  
  // Check for straight flush
  const flushCheck = isFlush(allCards);
  if (flushCheck.isFlush && flushCheck.suitCards) {
    const straightCheck = isStraight(flushCheck.suitCards.map(c => getRankValue(c.rank)));
    if (straightCheck.isStraight) {
      const highCard = straightCheck.highCard!;
      if (highCard === 14) {
        return {
          rank: HandRank.ROYAL_FLUSH,
          rankName: 'Royal Flush',
          values: [14],
          cards: flushCheck.suitCards.filter(c => [10, 11, 12, 13, 14].includes(getRankValue(c.rank)))
        };
      }
      return {
        rank: HandRank.STRAIGHT_FLUSH,
        rankName: 'Straight Flush',
        values: [highCard],
        cards: flushCheck.suitCards.slice(0, 5)
      };
    }
  }
  
  // Four of a kind
  if (quads.length > 0) {
    const kicker = singles[0] || pairs[0] || trips[0];
    return {
      rank: HandRank.FOUR_OF_A_KIND,
      rankName: 'Four of a Kind',
      values: [quads[0], kicker],
      cards: sortedCards.filter(c => getRankValue(c.rank) === quads[0] || getRankValue(c.rank) === kicker).slice(0, 5)
    };
  }
  
  // Full house
  if (trips.length > 0 && pairs.length > 0) {
    return {
      rank: HandRank.FULL_HOUSE,
      rankName: 'Full House',
      values: [trips[0], pairs[0]],
      cards: sortedCards.filter(c => getRankValue(c.rank) === trips[0] || getRankValue(c.rank) === pairs[0]).slice(0, 5)
    };
  }
  if (trips.length >= 2) {
    return {
      rank: HandRank.FULL_HOUSE,
      rankName: 'Full House',
      values: [trips[0], trips[1]],
      cards: sortedCards.filter(c => getRankValue(c.rank) === trips[0] || getRankValue(c.rank) === trips[1]).slice(0, 5)
    };
  }
  
  // Flush
  if (flushCheck.isFlush && flushCheck.suitCards) {
    const flushCards = flushCheck.suitCards.slice(0, 5);
    return {
      rank: HandRank.FLUSH,
      rankName: 'Flush',
      values: flushCards.map(c => getRankValue(c.rank)),
      cards: flushCards
    };
  }
  
  // Straight
  const straightCheck = isStraight(sortedValues);
  if (straightCheck.isStraight) {
    const straightValues: number[] = [];
    if (straightCheck.highCard === 5) {
      straightValues.push(5, 4, 3, 2, 14); // 5-high straight uses Ace as 1
    } else {
      for (let v = straightCheck.highCard!; v > straightCheck.highCard! - 5; v--) {
        straightValues.push(v);
      }
    }
    const straightCards: Card[] = [];
    for (const val of straightValues) {
      const card = sortedCards.find(c => getRankValue(c.rank) === val);
      if (card) straightCards.push(card);
    }
    return {
      rank: HandRank.STRAIGHT,
      rankName: 'Straight',
      values: [straightCheck.highCard!],
      cards: straightCards
    };
  }
  
  // Three of a kind
  if (trips.length > 0) {
    const kickers = singles.slice(0, 2);
    return {
      rank: HandRank.THREE_OF_A_KIND,
      rankName: 'Three of a Kind',
      values: [trips[0], ...kickers],
      cards: sortedCards.filter(c => getRankValue(c.rank) === trips[0] || kickers.includes(getRankValue(c.rank))).slice(0, 5)
    };
  }
  
  // Two pair
  if (pairs.length >= 2) {
    const kicker = singles[0] || pairs[2] || 0;
    return {
      rank: HandRank.TWO_PAIR,
      rankName: 'Two Pair',
      values: [pairs[0], pairs[1], kicker],
      cards: sortedCards.filter(c => getRankValue(c.rank) === pairs[0] || getRankValue(c.rank) === pairs[1] || getRankValue(c.rank) === kicker).slice(0, 5)
    };
  }
  
  // One pair
  if (pairs.length === 1) {
    const kickers = singles.slice(0, 3);
    return {
      rank: HandRank.ONE_PAIR,
      rankName: 'One Pair',
      values: [pairs[0], ...kickers],
      cards: sortedCards.filter(c => getRankValue(c.rank) === pairs[0] || kickers.includes(getRankValue(c.rank))).slice(0, 5)
    };
  }
  
  // High card
  return {
    rank: HandRank.HIGH_CARD,
    rankName: 'High Card',
    values: singles.slice(0, 5),
    cards: sortedCards.slice(0, 5)
  };
}

export function compareHands(hand1: HandResult, hand2: HandResult): number {
  if (hand1.rank !== hand2.rank) {
    return hand1.rank - hand2.rank;
  }
  for (let i = 0; i < Math.max(hand1.values.length, hand2.values.length); i++) {
    const v1 = hand1.values[i] || 0;
    const v2 = hand2.values[i] || 0;
    if (v1 !== v2) return v1 - v2;
  }
  return 0;
}
