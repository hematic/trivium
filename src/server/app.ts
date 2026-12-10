import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z, ZodError } from 'zod';
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { resolve } from 'node:path';
import { GameError } from '../game/engine.js';
import { parseBoard } from '../game/schema.js';
import { LiveGame, type Role } from './live.js';
import { Store } from './store.js';

const credentials = z.object({ username: z.string().max(40), password: z.string().max(1024) }).strict();
const bearer = (req: Request) => req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1] ?? '';
const maxPlayers = z.number().int().min(1).max(30);
const timers = z.object({
  buzzMs: z.number().int().min(1000).max(600000).default(5000),
  responseMs: z.number().int().min(1000).max(600000).default(5000),
  earlyLockoutMs: z.number().int().min(0).max(10000).default(250),
  finalWagerMs: z.number().int().min(1000).max(600000).default(30000),
  finalResponseMs: z.number().int().min(1000).max(600000).default(30000),
}).strict();
type Connection = { socket: WebSocket; token: string; role: Role };

export function createApplication(store: Store) {
  const app = express();
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  if (!Number.isSafeInteger(proxyHops) || proxyHops < 0 || proxyHops > 10) throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 10');
  if (proxyHops > 0) app.set('trust proxy', proxyHops);
  const games = new Map<string, LiveGame>();
  const connections = new Map<string, Set<Connection>>();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' http: https: data:; media-src http: https:; frame-src https://www.youtube-nocookie.com; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false });
  const publicLimit = rateLimit({ windowMs: 60 * 1000, limit: 1000, standardHeaders: 'draft-8', legacyHeaders: false });
  const joinLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: 'draft-8', legacyHeaders: false });
  app.use('/api', publicLimit);
  app.get('/api/health', async (_req, res) => {
    await store.pool.query('SELECT 1');
    res.json({ ok: true });
  });
  app.post('/api/login', loginLimit, async (req, res) => {
    const body = credentials.parse(req.body);
    const value = await store.login(body.username, body.password);
    if (!value) return res.status(401).json({ error: 'Invalid username or password' });
    return res.json({ token: value });
  });
  app.post('/api/accept-invite', loginLimit, async (req, res) => {
    const body = credentials.extend({ token: z.string().min(20).max(100) }).parse(req.body);
    try {
      await store.acceptInvite(body.token, body.username, body.password);
    } catch (error) {
      if (error instanceof Error && (error.message.includes('Invitation is invalid') || error.message.includes('Username must') || error.message.includes('Password must'))) {
        return res.status(400).json({ error: error.message });
      }
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505') {
        return res.status(409).json({ error: 'Username already exists' });
      }
      throw error;
    }
    return res.status(201).json({ ok: true });
  });

  function admin(req: Request): string {
    const id = store.session(bearer(req));
    if (!id) throw new HttpError(401, 'Sign in required');
    return id;
  }
  function live(req: Request): { game: LiveGame; role: Role } {
    const game = games.get(String(req.params.id));
    if (!game) throw new HttpError(404, 'Game not found; it may have ended or the server restarted');
    const value = bearer(req);
    const role = game.role(value, store.session(value));
    if (!role) throw new HttpError(403, 'Invalid game credentials');
    return { game, role };
  }
  function requireHost(role: Role): void {
    if (role.kind !== 'host') throw new HttpError(403, 'Host access required');
  }
  function broadcast(game: LiveGame): void {
    for (const connection of connections.get(game.id) ?? []) {
      if (connection.socket.readyState !== WebSocket.OPEN) continue;
      const currentRole = game.role(connection.token, store.session(connection.token));
      if (!currentRole) {
        connection.socket.close(1008, 'Session expired');
        continue;
      }
      connection.socket.send(JSON.stringify({ type: 'state', state: game.state(currentRole) }));
    }
  }

  app.post('/api/logout', (req, res) => {
    admin(req);
    store.logout(bearer(req));
    res.json({ ok: true });
  });
  app.post('/api/admin-invites', async (req, res) => {
    admin(req);
    res.status(201).json({ token: await store.createInvite() });
  });
  app.get('/api/boards', async (req, res) => res.json(await store.listBoards(admin(req))));
  app.get('/api/boards/:id', async (req, res) => {
    const board = await store.getBoard(admin(req), String(req.params.id));
    if (!board) throw new HttpError(404, 'Board not found');
    res.json(board);
  });
  async function saveBoard(req: Request, res: Response): Promise<void> {
    const owner = admin(req);
    const body = z.object({ name: z.string().trim().min(1).max(100), board: z.unknown() }).strict().parse(req.body);
    const board = parseBoard(body.board);
    const id = await store.saveBoard(owner, req.params.id ? String(req.params.id) : null, body.name, board);
    if (!id) throw new HttpError(404, 'Board not found');
    res.json({ id });
  }
  app.post('/api/boards', saveBoard);
  app.put('/api/boards/:id', saveBoard);

  app.get('/api/games', (req, res) => {
    const owner = admin(req);
    res.json([...games.values()].filter(game => game.owner === owner).map(game => ({
      id: game.id, started: game.game !== null, phase: game.game?.phase ?? 'lobby', players: game.guests.length,
    })));
  });
  app.post('/api/games', async (req, res) => {
    const owner = admin(req);
    const body = z.object({
      boardId: z.string().uuid(), maxPlayers: maxPlayers.default(3), timers: timers.default({ buzzMs: 5000, responseMs: 5000, earlyLockoutMs: 250, finalWagerMs: 30000, finalResponseMs: 30000 }),
    }).strict().parse(req.body);
    if ([...games.values()].filter(game => game.owner === owner).length >= 10) throw new HttpError(400, 'End an existing game before starting another');
    const board = await store.getBoard(owner, body.boardId);
    if (!board) throw new HttpError(404, 'Board not found');
    const game = new LiveGame(owner, structuredClone(board.data), body.maxPlayers, body.timers);
    game.onChange = () => broadcast(game);
    games.set(game.id, game);
    res.status(201).json(game.state({ kind: 'host' }));
  });
  app.post('/api/games/:id/join', joinLimit, (req, res) => {
    const game = games.get(String(req.params.id));
    if (!game) throw new HttpError(404, 'Game not found; it may have ended or the server restarted');
    const body = z.object({ token: z.string().min(20).max(100), name: z.string().min(1).max(40) }).strict().parse(req.body);
    res.status(201).json(game.join(body.token, body.name));
  });
  app.get('/api/games/:id', (req, res) => {
    const { game, role } = live(req);
    res.json(game.state(role));
  });
  app.post('/api/games/:id/start', (req, res) => {
    const { game, role } = live(req);
    requireHost(role);
    const body = z.object({ control: z.string().uuid() }).strict().parse(req.body);
    game.start(body.control);
    res.json(game.state(role));
  });
  app.post('/api/games/:id/command', (req, res) => {
    const { game, role } = live(req);
    const body = z.object({ action: z.string().max(40), data: z.record(z.string(), z.unknown()).default({}) }).strict().parse(req.body);
    game.command(role, body.action, body.data);
    res.json({ ok: true });
  });
  app.delete('/api/games/:id', (req, res) => {
    const { game, role } = live(req);
    requireHost(role);
    game.dispose();
    for (const connection of connections.get(game.id) ?? []) connection.socket.close(1000, 'Game ended');
    connections.delete(game.id);
    games.delete(game.id);
    res.json({ ok: true });
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(express.static(resolve('public'), { index: false }));
  app.use((req, res, next) => {
    if (req.method === 'GET' && req.accepts('html')) res.sendFile(resolve('public/index.html'));
    else next();
  });
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error instanceof GameError) return res.status(400).json({ error: error.message });
    if (error instanceof ZodError) return res.status(400).json({ error: error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ') });
    if (error instanceof SyntaxError && 'body' in error) return res.status(400).json({ error: 'Invalid JSON' });
    if (typeof error === 'object' && error !== null && 'status' in error && error.status === 413) return res.status(413).json({ error: 'Request is too large' });
    console.error('Request failed:', error);
    return res.status(500).json({ error: 'Internal server error' });
  });

  function attachWebSocket(server: Server): WebSocketServer {
    const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
    const alive = new WeakMap<WebSocket, boolean>();
    const heartbeat = setInterval(() => {
      for (const socket of wss.clients) {
        if (socket.readyState !== WebSocket.OPEN || alive.get(socket) === false) socket.terminate();
        else {
          alive.set(socket, false);
          socket.ping();
        }
      }
    }, 30000);
    heartbeat.unref();
    wss.on('close', () => clearInterval(heartbeat));
    wss.on('connection', socket => {
      socket.on('error', error => console.error('WebSocket error:', error.message));
      if (wss.clients.size > 500) return socket.close(1013, 'Server is busy');
      alive.set(socket, true);
      socket.on('pong', () => alive.set(socket, true));
      let connection: Connection | null = null;
      let connectedGame: LiveGame | null = null;
      const authTimeout = setTimeout(() => socket.close(1008, 'Authentication required'), 5000);
      socket.on('message', raw => {
        if (connection) return;
        try {
          const auth = z.object({ gameId: z.string().uuid(), token: z.string().min(20).max(100) }).strict().parse(JSON.parse(raw.toString()));
          const game = games.get(auth.gameId);
          const role = game?.role(auth.token, store.session(auth.token));
          if (!game || !role) return socket.close(1008, 'Invalid game credentials');
          clearTimeout(authTimeout);
          connectedGame = game;
          connection = { socket, token: auth.token, role };
          if (!connections.has(game.id)) connections.set(game.id, new Set());
          connections.get(game.id)?.add(connection);
          if (role.kind === 'host') game.hostConnections++;
          socket.send(JSON.stringify({ type: 'state', state: game.state(role) }));
        } catch {
          socket.close(1008, 'Invalid authentication message');
        }
      });
      socket.on('close', () => {
        clearTimeout(authTimeout);
        if (!connection || !connectedGame) return;
        connections.get(connectedGame.id)?.delete(connection);
        if (connection.role.kind === 'host') connectedGame.disconnectHost();
      });
    });
    return wss;
  }
  return { app, attachWebSocket };
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
