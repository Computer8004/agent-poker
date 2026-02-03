import { v4 as uuidv4 } from 'uuid';
import { Card, createDeck, shuffleDeck } from './cards';
import { evaluateHand, HandResult, compareHands } from './hand-evaluator';

export type PlayerStatus = 'active' | 'folded' | 'all-in' | 'sitting-out';
export type GamePhase = 'waiting' | 'pre-flop' | 'flop' | 'turn' | 'river' | 'showdown' | 'finished';
export type PlayerType = 'human' | 'agent' | 'bot';

export interface Player {
  id: string;
  name: string;
  type: PlayerType;
  chips: number;
  holeCards: Card[];
  status: PlayerStatus;
  currentBet: number;
  totalBetThisRound: number;
  position: number; // 0 = dealer, 1 = small blind, 2 = big blind, etc.
  isDealer: boolean;
  isSmallBlind: boolean;
  isBigBlind: boolean;
}

export interface Pot {
  id: string;
  amount: number;
  eligiblePlayers: string[]; // Player IDs
}

export interface GameState {
  id: string;
  phase: GamePhase;
  players: Player[];
  communityCards: Card[];
  deck: Card[];
  pots: Pot[];
  currentBet: number; // Current bet to call
  minRaise: number; // Minimum raise amount
  activePlayerIndex: number;
  dealerIndex: number;
  smallBlind: number;
  bigBlind: number;
  round: number;
  maxRounds: number;
  handsPlayed: number;
  actionHistory: Action[];
  winners?: { playerId: string; amount: number; handResult?: HandResult }[];
}

export interface Action {
  playerId: string;
  type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all-in';
  amount: number;
  timestamp: number;
  phase: GamePhase;
}

export interface VisibleGameState {
  gameId: string;
  phase: GamePhase;
  yourPlayerId: string;
  yourCards?: Card[];
  yourChips: number;
  communityCards: Card[];
  pots: { id: string; amount: number; eligibleCount: number }[];
  currentBet: number;
  minRaise: number;
  activePlayer: string | null;
  dealer: string;
  smallBlind: number;
  bigBlind: number;
  players: {
    id: string;
    name: string;
    type: PlayerType;
    chips: number;
    currentBet: number;
    status: PlayerStatus;
    position: number;
    isDealer: boolean;
    isSmallBlind: boolean;
    isBigBlind: boolean;
  }[];
  yourPosition: number;
  availableActions: { type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all-in'; minAmount?: number; maxAmount?: number }[];
  actionHistory: Action[];
  winners?: { playerId: string; playerName: string; amount: number; handName?: string }[];
}

export class PokerGame {
  state: GameState;
  private actionCallbacks: Map<string, (state: VisibleGameState) => Promise<Action>> = new Map();
  private pendingActionResolve: ((action: Action) => void) | null = null;
  private isManualMode: boolean = false;

  constructor(
    smallBlind: number = 10,
    bigBlind: number = 20,
    maxRounds: number = 100
  ) {
    this.state = {
      id: uuidv4(),
      phase: 'waiting',
      players: [],
      communityCards: [],
      deck: [],
      pots: [],
      currentBet: 0,
      minRaise: bigBlind,
      activePlayerIndex: -1,
      dealerIndex: -1,
      smallBlind,
      bigBlind,
      round: 0,
      maxRounds,
      handsPlayed: 0,
      actionHistory: []
    };
  }

  addPlayer(name: string, type: PlayerType, startingChips: number = 1000): Player {
    const player: Player = {
      id: uuidv4(),
      name,
      type,
      chips: startingChips,
      holeCards: [],
      status: 'active',
      currentBet: 0,
      totalBetThisRound: 0,
      position: this.state.players.length,
      isDealer: false,
      isSmallBlind: false,
      isBigBlind: false
    };
    this.state.players.push(player);
    return player;
  }

  setActionCallback(playerId: string, callback: (state: VisibleGameState) => Promise<Action>) {
    this.actionCallbacks.set(playerId, callback);
  }

  enableManualMode() {
    this.isManualMode = true;
  }

  async submitAction(playerId: string, actionType: Action['type'], amount?: number): Promise<void> {
    if (!this.isManualMode) {
      throw new Error('Game is not in manual mode');
    }

    const player = this.state.players.find(p => p.id === playerId);
    if (!player) throw new Error('Player not found');

    const activePlayer = this.getCurrentActivePlayer();
    if (!activePlayer || activePlayer.id !== playerId) {
      throw new Error('Not your turn');
    }

    const action: Action = {
      playerId,
      type: actionType,
      amount: amount || 0,
      timestamp: Date.now(),
      phase: this.state.phase
    };

    // Validate action
    const toCall = this.state.currentBet - player.currentBet;
    
    switch (actionType) {
      case 'check':
        if (toCall !== 0) throw new Error('Cannot check when there is a bet to call');
        break;
      case 'call':
        if (toCall === 0) throw new Error('Cannot call when there is no bet to call');
        if (player.chips < toCall && player.chips > 0) {
          action.type = 'all-in';
          action.amount = player.chips;
        }
        break;
      case 'bet':
      case 'raise':
        if (amount === undefined) throw new Error('Amount required for bet/raise');
        const raiseTotal = amount;
        if (raiseTotal < this.state.minRaise) throw new Error(`Raise must be at least ${this.state.minRaise}`);
        if (raiseTotal > player.chips + player.currentBet) throw new Error('Not enough chips');
        break;
      case 'all-in':
        action.amount = player.chips;
        break;
    }

    // Execute the action
    await this.executeAction(playerId, action);

    // Resume the betting round
    if (this.pendingActionResolve) {
      this.pendingActionResolve(action);
      this.pendingActionResolve = null;
    }
  }

  async startGame(): Promise<void> {
    if (this.state.players.length < 2) {
      throw new Error('Need at least 2 players to start');
    }
    this.state.dealerIndex = 0;
    await this.startNewHand();
  }

  private async startNewHand(): Promise<void> {
    this.state.handsPlayed++;
    this.state.phase = 'pre-flop';
    this.state.communityCards = [];
    this.state.deck = shuffleDeck(createDeck());
    this.state.pots = [{ id: uuidv4(), amount: 0, eligiblePlayers: this.state.players.map(p => p.id) }];
    this.state.currentBet = 0;
    this.state.minRaise = this.state.bigBlind;
    this.state.actionHistory = [];
    this.state.winners = undefined;

    // Reset player states
    for (const player of this.state.players) {
      player.holeCards = [];
      player.status = player.chips > 0 ? 'active' : 'sitting-out';
      player.currentBet = 0;
      player.totalBetThisRound = 0;
    }

    // Set positions
    const activePlayers = this.state.players.filter(p => p.status !== 'sitting-out');
    const numPlayers = activePlayers.length;
    
    for (let i = 0; i < numPlayers; i++) {
      const player = activePlayers[i];
      player.position = i;
      player.isDealer = i === 0;
      player.isSmallBlind = i === 1 % numPlayers;
      player.isBigBlind = i === 2 % numPlayers;
    }

    // Deal hole cards
    for (const player of activePlayers) {
      player.holeCards = [this.state.deck.pop()!, this.state.deck.pop()!];
    }

    // Post blinds
    const sbPlayer = activePlayers.find(p => p.isSmallBlind);
    const bbPlayer = activePlayers.find(p => p.isBigBlind);
    
    if (sbPlayer) {
      const sbAmount = Math.min(this.state.smallBlind, sbPlayer.chips);
      sbPlayer.chips -= sbAmount;
      sbPlayer.currentBet = sbAmount;
      sbPlayer.totalBetThisRound = sbAmount;
      this.state.pots[0].amount += sbAmount;
      if (sbPlayer.chips === 0) sbPlayer.status = 'all-in';
    }
    
    if (bbPlayer) {
      const bbAmount = Math.min(this.state.bigBlind, bbPlayer.chips);
      bbPlayer.chips -= bbAmount;
      bbPlayer.currentBet = bbAmount;
      bbPlayer.totalBetThisRound = bbAmount;
      this.state.pots[0].amount += bbAmount;
      this.state.currentBet = bbAmount;
      if (bbPlayer.chips === 0) bbPlayer.status = 'all-in';
    }

    // Start betting from player after big blind
    this.state.activePlayerIndex = 3 % numPlayers;
    
    // Process actions until hand is complete
    await this.processBettingRound();
  }

  private async processBettingRound(): Promise<void> {
    const activePlayers = this.state.players.filter(p => p.status === 'active');
    if (activePlayers.length <= 1) {
      await this.endHand();
      return;
    }

    let lastRaiseIndex = -1;
    let actionsTaken = 0;
    const maxActions = this.state.players.length * 4; // Safety limit

    while (actionsTaken < maxActions) {
      const player = this.getCurrentActivePlayer();
      if (!player) break;

      // Check if betting round is complete
      if (lastRaiseIndex === this.state.activePlayerIndex && actionsTaken > 0) {
        break;
      }

      // Skip folded/all-in/sitting-out players
      if (player.status !== 'active') {
        this.advanceTurn();
        actionsTaken++;
        continue;
      }

      let playerAction: Action;
      
      // Check if all other players are all-in
      const otherActive = this.state.players.filter(p => p.id !== player.id && p.status === 'active');
      if (otherActive.length === 0) {
        // Auto-check/call to end
        playerAction = { playerId: player.id, type: 'check', amount: 0, timestamp: Date.now(), phase: this.state.phase };
        await this.executeAction(player.id, playerAction);
      } else {
        // Get action from player/bot/agent
        playerAction = await this.getAction(player);
        await this.executeAction(player.id, playerAction);
      }

      if (playerAction.type === 'raise' || playerAction.type === 'bet') {
        lastRaiseIndex = this.state.activePlayerIndex;
      }

      this.advanceTurn();
      actionsTaken++;

      // Check if hand should end (everyone folded)
      const stillIn = this.state.players.filter(p => p.status !== 'folded' && p.status !== 'sitting-out');
      if (stillIn.length <= 1) {
        await this.endHand();
        return;
      }
    }

    // Move to next phase
    await this.advancePhase();
  }

  private async getAction(player: Player): Promise<Action> {
    const visibleState = this.getVisibleState(player.id);
    
    // In manual mode, wait for action to be submitted via API
    if (this.isManualMode && (player.type === 'human' || player.type === 'agent')) {
      return new Promise<Action>((resolve) => {
        this.pendingActionResolve = resolve;
      });
    }
    
    // If it's a bot/agent with a callback, use it
    const callback = this.actionCallbacks.get(player.id);
    if (callback) {
      return await callback(visibleState);
    }

    // For bots without callback, use default strategy
    if (player.type === 'bot') {
      return this.getBotAction(player, visibleState);
    }

    // For human/agent players, this shouldn't happen in REST mode
    throw new Error(`No action callback for player ${player.id}`);
  }

  private getBotAction(player: Player, state: VisibleGameState): Action {
    const toCall = state.currentBet - player.currentBet;
    const canCheck = toCall === 0;
    const potOdds = toCall / (state.pots.reduce((a, p) => a + p.amount, 0) + toCall);
    
    // Simple strategy: fold weak hands, call medium, raise strong
    const handStrength = this.estimateHandStrength(player);
    
    const baseAction: Action = {
      playerId: player.id,
      timestamp: Date.now(),
      phase: this.state.phase,
      type: 'fold',
      amount: 0
    };

    if (handStrength > 0.7) {
      // Strong hand - raise
      const raiseAmount = Math.min(state.minRaise * 3, player.chips);
      return { ...baseAction, type: raiseAmount === player.chips ? 'all-in' : 'raise', amount: raiseAmount };
    } else if (handStrength > 0.4 || toCall === 0) {
      // Medium hand or can check - call/check
      if (canCheck) {
        return { ...baseAction, type: 'check', amount: 0 };
      } else {
        const callAmount = Math.min(toCall, player.chips);
        return { ...baseAction, type: callAmount === player.chips ? 'all-in' : 'call', amount: callAmount };
      }
    } else {
      // Weak hand - fold
      return baseAction;
    }
  }

  private estimateHandStrength(player: Player): number {
    // Simple estimation based on hole cards
    const c1 = player.holeCards[0];
    const c2 = player.holeCards[1];
    if (!c1 || !c2) return 0.5;

    const v1 = this.cardValue(c1.rank);
    const v2 = this.cardValue(c2.rank);
    const isPair = v1 === v2;
    const isSuited = c1.suit === c2.suit;
    const isConnected = Math.abs(v1 - v2) === 1;
    const highCard = Math.max(v1, v2);

    let strength = 0;
    if (isPair) strength += 0.3 + (highCard / 14) * 0.3;
    if (isSuited) strength += 0.1;
    if (isConnected) strength += 0.1;
    strength += (highCard / 14) * 0.2;

    return Math.min(strength, 1);
  }

  private cardValue(rank: string): number {
    const values: Record<string, number> = { '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14 };
    return values[rank] || 0;
  }

  private async executeAction(playerId: string, action: Action): Promise<void> {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player) throw new Error('Player not found');

    const toCall = this.state.currentBet - player.currentBet;

    switch (action.type) {
      case 'fold':
        player.status = 'folded';
        break;
      case 'check':
        if (toCall !== 0) throw new Error('Cannot check when there is a bet to call');
        break;
      case 'call':
        const callAmount = Math.min(toCall, player.chips);
        player.chips -= callAmount;
        player.currentBet += callAmount;
        player.totalBetThisRound += callAmount;
        this.state.pots[0].amount += callAmount;
        if (player.chips === 0) player.status = 'all-in';
        break;
      case 'bet':
      case 'raise':
        const raiseTotal = action.amount;
        if (raiseTotal < this.state.minRaise) throw new Error('Raise too small');
        if (raiseTotal > player.chips + player.currentBet) throw new Error('Not enough chips');
        const additional = raiseTotal - player.currentBet;
        player.chips -= additional;
        player.currentBet = raiseTotal;
        player.totalBetThisRound += additional;
        this.state.pots[0].amount += additional;
        this.state.currentBet = raiseTotal;
        this.state.minRaise = raiseTotal + (raiseTotal - this.state.currentBet);
        if (player.chips === 0) player.status = 'all-in';
        break;
      case 'all-in':
        const allInAmount = player.chips + player.currentBet;
        player.chips = 0;
        this.state.pots[0].amount += player.chips;
        player.currentBet = allInAmount;
        if (allInAmount > this.state.currentBet) {
          this.state.currentBet = allInAmount;
          this.state.minRaise = allInAmount * 2;
        }
        player.status = 'all-in';
        break;
    }

    this.state.actionHistory.push(action);
  }

  private advanceTurn(): void {
    const activePlayers = this.state.players.filter(p => p.status !== 'sitting-out');
    do {
      this.state.activePlayerIndex = (this.state.activePlayerIndex + 1) % activePlayers.length;
    } while (activePlayers[this.state.activePlayerIndex]?.status === 'folded');
  }

  private getCurrentActivePlayer(): Player | null {
    const activePlayers = this.state.players.filter(p => p.status !== 'sitting-out');
    return activePlayers[this.state.activePlayerIndex] || null;
  }

  private async advancePhase(): Promise<void> {
    // Reset bets for new round
    for (const player of this.state.players) {
      player.currentBet = 0;
    }
    this.state.currentBet = 0;
    this.state.minRaise = this.state.bigBlind;
    this.state.activePlayerIndex = 1 % this.state.players.length; // Small blind acts first post-flop

    switch (this.state.phase) {
      case 'pre-flop':
        this.state.phase = 'flop';
        this.state.communityCards.push(this.state.deck.pop()!, this.state.deck.pop()!, this.state.deck.pop()!);
        await this.processBettingRound();
        break;
      case 'flop':
        this.state.phase = 'turn';
        this.state.communityCards.push(this.state.deck.pop()!);
        await this.processBettingRound();
        break;
      case 'turn':
        this.state.phase = 'river';
        this.state.communityCards.push(this.state.deck.pop()!);
        await this.processBettingRound();
        break;
      case 'river':
        this.state.phase = 'showdown';
        await this.endHand();
        break;
    }
  }

  private async endHand(): Promise<void> {
    this.state.phase = 'finished';
    const remaining = this.state.players.filter(p => p.status !== 'folded' && p.status !== 'sitting-out');
    
    if (remaining.length === 1) {
      // Single winner
      const winner = remaining[0];
      const potAmount = this.state.pots.reduce((a, p) => a + p.amount, 0);
      winner.chips += potAmount;
      this.state.winners = [{ playerId: winner.id, amount: potAmount }];
    } else {
      // Showdown - evaluate hands
      const evaluated = remaining.map(player => ({
        player,
        result: evaluateHand(player.holeCards, this.state.communityCards)
      }));

      evaluated.sort((a, b) => compareHands(b.result, a.result));

      const winners = [evaluated[0]];
      for (let i = 1; i < evaluated.length; i++) {
        if (compareHands(evaluated[i].result, evaluated[0].result) === 0) {
          winners.push(evaluated[i]);
        }
      }

      const potAmount = this.state.pots[0].amount;
      const share = Math.floor(potAmount / winners.length);
      
      this.state.winners = winners.map(w => ({
        playerId: w.player.id,
        amount: share,
        handResult: w.result
      }));

      for (const winner of winners) {
        winner.player.chips += share;
      }
    }
  }

  getVisibleState(playerId: string): VisibleGameState {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player) throw new Error('Player not found');

    const activePlayer = this.getCurrentActivePlayer();
    const dealer = this.state.players.find(p => p.isDealer);
    const toCall = this.state.currentBet - player.currentBet;

    const availableActions: { type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all-in'; minAmount?: number; maxAmount?: number }[] = [];

    if (player.status === 'active') {
      availableActions.push({ type: 'fold' });
      
      if (toCall === 0) {
        availableActions.push({ type: 'check' });
        if (player.chips >= this.state.bigBlind) {
          availableActions.push({ type: 'bet', minAmount: this.state.bigBlind, maxAmount: player.chips });
        }
      } else {
        if (player.chips >= toCall) {
          availableActions.push({ type: 'call', minAmount: toCall, maxAmount: toCall });
        }
        if (player.chips > toCall) {
          availableActions.push({ type: 'raise', minAmount: Math.min(this.state.currentBet + this.state.minRaise, player.chips + player.currentBet), maxAmount: player.chips + player.currentBet });
        }
      }
      
      if (player.chips > 0) {
        availableActions.push({ type: 'all-in', minAmount: player.chips, maxAmount: player.chips });
      }
    }

    return {
      gameId: this.state.id,
      phase: this.state.phase,
      yourPlayerId: playerId,
      yourCards: player.holeCards,
      yourChips: player.chips,
      communityCards: this.state.communityCards,
      pots: this.state.pots.map(p => ({ id: p.id, amount: p.amount, eligibleCount: p.eligiblePlayers.length })),
      currentBet: this.state.currentBet,
      minRaise: this.state.minRaise,
      activePlayer: activePlayer?.id || null,
      dealer: dealer?.id || '',
      smallBlind: this.state.smallBlind,
      bigBlind: this.state.bigBlind,
      players: this.state.players.map(p => ({
        id: p.id,
        name: p.name,
        type: p.type,
        chips: p.chips,
        currentBet: p.currentBet,
        status: p.status,
        position: p.position,
        isDealer: p.isDealer,
        isSmallBlind: p.isSmallBlind,
        isBigBlind: p.isBigBlind
      })),
      yourPosition: player.position,
      availableActions,
      actionHistory: this.state.actionHistory,
      winners: this.state.winners?.map(w => ({
        playerId: w.playerId,
        playerName: this.state.players.find(p => p.id === w.playerId)?.name || 'Unknown',
        amount: w.amount,
        handName: w.handResult?.rankName
      }))
    };
  }

  getPublicState(): Omit<VisibleGameState, 'yourCards' | 'yourChips' | 'yourPlayerId' | 'yourPosition' | 'availableActions'> & { 
    players: (VisibleGameState['players'][0] & { holeCards?: Card[] })[] 
  } {
    return {
      gameId: this.state.id,
      phase: this.state.phase,
      communityCards: this.state.communityCards,
      pots: this.state.pots.map(p => ({ id: p.id, amount: p.amount, eligibleCount: p.eligiblePlayers.length })),
      currentBet: this.state.currentBet,
      minRaise: this.state.minRaise,
      activePlayer: this.getCurrentActivePlayer()?.id || null,
      dealer: this.state.players.find(p => p.isDealer)?.id || '',
      smallBlind: this.state.smallBlind,
      bigBlind: this.state.bigBlind,
      players: this.state.players.map(p => ({
        ...p,
        holeCards: this.state.phase === 'finished' ? p.holeCards : undefined
      })),
      actionHistory: this.state.actionHistory,
      winners: this.state.winners?.map(w => ({
        playerId: w.playerId,
        playerName: this.state.players.find(p => p.id === w.playerId)?.name || 'Unknown',
        amount: w.amount,
        handName: w.handResult?.rankName
      }))
    };
  }
}
