import express from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { PokerGame } from './game';

const app = express();
app.use(express.json());

// In-memory storage for games and sessions
const games = new Map<string, PokerGame>();
const playerSessions = new Map<string, { gameId: string; playerId: string }>();

// Bot personalities for default opponents
const BOT_PERSONALITIES = [
  { name: 'Tight Tim', type: 'tight' as const },
  { name: 'Loose Lucy', type: 'loose' as const },
  { name: 'Aggressive Al', type: 'aggressive' as const },
  { name: 'GTO Gary', type: 'gto' as const },
  { name: 'Wildcard Wally', type: 'random' as const }
];

// Schema validations
const CreateGameSchema = z.object({
  playerName: z.string().min(1).max(50),
  startingChips: z.number().min(100).max(100000).default(1000),
  smallBlind: z.number().min(1).max(1000).default(10),
  bigBlind: z.number().min(2).max(2000).default(20),
  numBots: z.number().min(0).max(7).default(3),
  maxRounds: z.number().min(1).max(500).default(100)
});

const JoinGameSchema = z.object({
  gameId: z.string().uuid(),
  playerName: z.string().min(1).max(50)
});

const ActionSchema = z.object({
  type: z.enum(['fold', 'check', 'call', 'bet', 'raise', 'all-in']),
  amount: z.number().min(0).optional()
});

// Create a new game
app.post('/api/games', (req, res) => {
  try {
    const params = CreateGameSchema.parse(req.body);
    
    const game = new PokerGame(params.smallBlind, params.bigBlind, params.maxRounds);
    
    // Add the human player
    const player = game.addPlayer(params.playerName, 'agent', params.startingChips);
    
    // Add bot opponents
    for (let i = 0; i < params.numBots; i++) {
      const bot = BOT_PERSONALITIES[i % BOT_PERSONALITIES.length];
      game.addPlayer(bot.name, 'bot', params.startingChips);
    }
    
    games.set(game.state.id, game);
    
    // Create session for the player
    const sessionToken = uuidv4();
    playerSessions.set(sessionToken, { gameId: game.state.id, playerId: player.id });
    
    res.status(201).json({
      success: true,
      gameId: game.state.id,
      playerId: player.id,
      sessionToken,
      message: `Game created! Game ID: ${game.state.id}`,
      startGameUrl: `/api/games/${game.state.id}/start`
    });
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

// Join an existing game
app.post('/api/games/:gameId/join', (req, res) => {
  try {
    const params = JoinGameSchema.parse(req.body);
    const game = games.get(params.gameId);
    
    if (!game) {
      return res.status(404).json({ success: false, error: 'Game not found' });
    }
    
    if (game.state.phase !== 'waiting') {
      return res.status(400).json({ success: false, error: 'Game already started' });
    }
    
    if (game.state.players.length >= 8) {
      return res.status(400).json({ success: false, error: 'Game is full (max 8 players)' });
    }
    
    // Get starting chips from existing players
    const startingChips = game.state.players[0]?.chips || 1000;
    
    // Add the new player
    const player = game.addPlayer(params.playerName, 'agent', startingChips);
    
    // Create session for the player
    const sessionToken = uuidv4();
    playerSessions.set(sessionToken, { gameId: game.state.id, playerId: player.id });
    
    res.status(201).json({
      success: true,
      gameId: game.state.id,
      playerId: player.id,
      sessionToken,
      message: `Joined game! You are player ${game.state.players.length}`,
      gameStateUrl: `/api/games/${params.gameId}/state`
    });
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

// Start a game
app.post('/api/games/:gameId/start', async (req, res) => {
  try {
    const game = games.get(req.params.gameId);
    if (!game) {
      return res.status(404).json({ success: false, error: 'Game not found' });
    }

    // Enable manual mode for REST API control
    game.enableManualMode();

    // Start game asynchronously
    game.startGame().catch(console.error);

    res.json({
      success: true,
      message: 'Game started!',
      gameStateUrl: `/api/games/${req.params.gameId}/state`
    });
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

// Get current game state (requires session token)
app.get('/api/games/:gameId/state', (req, res) => {
  try {
    const sessionToken = req.headers.authorization?.replace('Bearer ', '');
    if (!sessionToken) {
      return res.status(401).json({ success: false, error: 'Missing session token' });
    }
    
    const session = playerSessions.get(sessionToken);
    if (!session || session.gameId !== req.params.gameId) {
      return res.status(403).json({ success: false, error: 'Invalid session' });
    }
    
    const game = games.get(req.params.gameId);
    if (!game) {
      return res.status(404).json({ success: false, error: 'Game not found' });
    }
    
    const state = game.getVisibleState(session.playerId);
    res.json({ success: true, state });
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

// Take an action (requires session token)
app.post('/api/games/:gameId/action', async (req, res) => {
  try {
    const sessionToken = req.headers.authorization?.replace('Bearer ', '');
    if (!sessionToken) {
      return res.status(401).json({ success: false, error: 'Missing session token' });
    }

    const session = playerSessions.get(sessionToken);
    if (!session || session.gameId !== req.params.gameId) {
      return res.status(403).json({ success: false, error: 'Invalid session' });
    }

    const game = games.get(req.params.gameId);
    if (!game) {
      return res.status(404).json({ success: false, error: 'Game not found' });
    }

    const action = ActionSchema.parse(req.body);
    const player = game.state.players.find(p => p.id === session.playerId);

    if (!player) {
      return res.status(404).json({ success: false, error: 'Player not found' });
    }

    // Check if it's this player's turn
    const activePlayer = game.state.players.find(p =>
      game.state.players.filter(pl => pl.status !== 'sitting-out')[game.state.activePlayerIndex]?.id === p.id
    );

    if (activePlayer?.id !== session.playerId) {
      return res.status(400).json({
        success: false,
        error: 'Not your turn',
        currentPlayer: activePlayer?.name,
        currentPlayerId: activePlayer?.id
      });
    }

    // Submit the action to the game
    await game.submitAction(session.playerId, action.type, action.amount);

    res.json({
      success: true,
      message: `Action ${action.type} executed successfully`,
      getStateUrl: `/api/games/${req.params.gameId}/state`
    });
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

// Get public game state (no auth required)
app.get('/api/games/:gameId/public', (req, res) => {
  try {
    const game = games.get(req.params.gameId);
    if (!game) {
      return res.status(404).json({ success: false, error: 'Game not found' });
    }
    
    res.json({ success: true, state: game.getPublicState() });
  } catch (error) {
    res.status(400).json({ success: false, error: (error as Error).message });
  }
});

// List active games (casino floor view)
app.get('/api/games', (req, res) => {
  const gameList = Array.from(games.entries())
    .filter(([_, game]) => game.state.phase !== 'finished')
    .map(([id, game]) => ({
      gameId: id,
      phase: game.state.phase,
      playerCount: game.state.players.length,
      maxPlayers: 8,
      handsPlayed: game.state.handsPlayed,
      pot: game.state.pots.reduce((a, p) => a + p.amount, 0),
      smallBlind: game.state.smallBlind,
      bigBlind: game.state.bigBlind,
      players: game.state.players.map(p => ({ name: p.name, type: p.type, chips: p.chips })),
      canJoin: game.state.phase === 'waiting' && game.state.players.length < 8
    }));
  
  res.json({ success: true, games: gameList });
});

// Get tables (waiting games only - for casino floor)
app.get('/api/tables', (req, res) => {
  const tables = Array.from(games.entries())
    .filter(([_, game]) => game.state.phase === 'waiting')
    .map(([id, game]) => ({
      tableId: id,
      tableNumber: Math.floor(Math.random() * 900) + 100, // Random table number 100-999
      players: game.state.players.length,
      maxPlayers: 8,
      playerNames: game.state.players.map(p => p.name),
      stakes: `${game.state.smallBlind}/${game.state.bigBlind}`,
      startingChips: game.state.players[0]?.chips || 1000,
      status: 'waiting'
    }));
  
  res.json({ success: true, tables });
});

// Get leaderboard
app.get('/api/leaderboard', (req, res) => {
  const allPlayers: { name: string; chips: number; type: string; gamesPlayed: number }[] = [];
  
  for (const game of games.values()) {
    for (const player of game.state.players) {
      allPlayers.push({
        name: player.name,
        chips: player.chips,
        type: player.type,
        gamesPlayed: game.state.handsPlayed
      });
    }
  }
  
  allPlayers.sort((a, b) => b.chips - a.chips);
  
  res.json({ 
    success: true, 
    leaderboard: allPlayers.slice(0, 20)
  });
});

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', activeGames: games.size });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🃏 Agent Poker server running on port ${PORT}`);
});

export default app;
