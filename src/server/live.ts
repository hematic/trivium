import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { Game, GameError, type Board, type Clue, type Player } from '../game/engine.js';
import { finalClueSchema } from '../game/schema.js';
import type { GameState } from '../game/types.js';

export const token = () => randomBytes(32).toString('base64url');
export const tokenHash = (value: string) => createHash('sha256').update(value).digest('hex');
export type Timers = { buzzMs: number; responseMs: number; earlyLockoutMs: number; finalWagerMs: number; finalResponseMs: number };
type Guest = { id: string; name: string; tokenHash: string };
export type Role = { kind: 'host' } | { kind: 'display' } | { kind: 'player'; playerId: string };

export class LiveGame {
  readonly id = randomUUID();
  readonly joinToken = token();
  readonly displayToken = token();
  readonly guests: Guest[] = [];
  game: Game | null = null;
  hostConnections = 0;
  private timeout: ReturnType<typeof setTimeout> | null = null;
  private tiebreakIndex = 0;
  private disposed = false;
  onChange: () => void = () => {};

  constructor(
    readonly owner: string,
    readonly board: Board,
    readonly maxPlayers: number,
    readonly timers: Timers,
  ) {}

  join(invite: string, name: string): { playerId: string; token: string } {
    if (invite !== this.joinToken) throw new GameError('Invalid invitation');
    if (this.game) throw new GameError('Game already started');
    if (this.guests.length >= this.maxPlayers) throw new GameError('Game is full');
    const clean = name.trim();
    if (!clean || clean.length > 40) throw new GameError('Name must be between 1 and 40 characters');
    if (this.guests.some(player => player.name.toLowerCase() === clean.toLowerCase())) throw new GameError('Name is already in use');
    const playerToken = token();
    const playerId = randomUUID();
    this.guests.push({ id: playerId, name: clean, tokenHash: tokenHash(playerToken) });
    this.changed();
    return { playerId, token: playerToken };
  }

  role(value: string, adminId: string | null): Role | null {
    if (adminId === this.owner) return { kind: 'host' };
    if (value === this.displayToken) return { kind: 'display' };
    const guest = this.guests.find(player => player.tokenHash === tokenHash(value));
    return guest ? { kind: 'player', playerId: guest.id } : null;
  }

  start(control: string): void {
    if (this.game) throw new GameError('Game already started');
    if (this.guests.length < 1) throw new GameError('At least one player must join');
    const players: Player[] = this.guests.map(player => ({ id: player.id, name: player.name, score: 0 }));
    this.game = new Game(this.board, players, control, this.timers);
    this.changed();
  }

  state(role: Role): GameState {
    const common = {
      id: this.id,
      started: this.game !== null,
      serverNow: Date.now(),
      players: this.game?.players ?? this.guests.map(p => ({ id: p.id, name: p.name, score: 0 })),
      maxPlayers: this.maxPlayers,
      game: this.game?.publicState() ?? null,
    };
    if (role.kind === 'player') {
      const entry = this.game?.finalEntries.get(role.playerId);
      return { ...common, role: 'player' as const, playerId: role.playerId,
        submittedWager: entry !== undefined, submittedResponse: entry?.response !== null && entry?.response !== undefined,
        responseReceived: this.game?.responder === role.playerId && this.game.responseReceived };
    }
    if (role.kind === 'display') return { ...common, role: 'display' as const };
    return {
      ...common,
      role: 'host' as const,
      joinToken: this.joinToken,
      displayToken: this.displayToken,
      private: this.game ? {
        answer: this.game.phase === 'daily-wager' ? null : this.game.clue?.answer ?? null,
        response: this.game.response,
        responseReceived: this.game.responseReceived,
        wager: this.game.wager,
        finalAnswer: this.game.board.final?.answer ?? null,
        finalOrder: this.game.finalOrder,
        finalEntries: [...this.game.finalEntries].map(([playerId, entry]) => ({ playerId, ...entry })),
      } : null,
    };
  }

  command(role: Role, name: string, data: Record<string, unknown>, now = Date.now()): void {
    const game = this.game;
    if (!game) throw new GameError('Game has not started');
    try {
      if (!game.paused && game.deadline !== null && now >= game.deadline) game.expire(now);
      if (name === 'pause' && role.kind === 'host') game.pause(now);
      else if (name === 'resume' && role.kind === 'host') game.resume(now);
      else {
        if (game.paused) throw new GameError('Game is paused');
        if (role.kind === 'host') this.hostCommand(game, name, data, now);
        else if (role.kind === 'player') this.playerCommand(game, role.playerId, name, data, now);
        else throw new GameError('Display cannot control the game');
      }
    } finally {
      this.changed();
    }
  }

  disconnectHost(): void {
    if (this.disposed) return;
    this.hostConnections = Math.max(0, this.hostConnections - 1);
    if (this.hostConnections === 0 && this.game && !this.game.paused && this.game.phase !== 'complete') {
      const now = Date.now();
      if (this.game.deadline !== null && now >= this.game.deadline) this.game.expire(now);
      this.game.pause(now);
      this.changed();
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timeout) clearTimeout(this.timeout);
    this.timeout = null;
    this.onChange = () => {};
  }

  private hostCommand(game: Game, name: string, data: Record<string, unknown>, now: number): void {
    switch (name) {
      case 'select': {
        const match = /^(\d+):(\d+)$/.exec(text(data.id));
        if (!match) throw new GameError('Invalid clue position');
        const clue = game.board.rounds[game.roundIndex]?.categories[Number(match[1])]?.clues[Number(match[2])];
        if (!clue) throw new GameError('Clue not found');
        game.select(clue.id);
        break;
      }
      case 'open': game.open(now); break;
      case 'spoken': game.receiveResponse(text(data.playerId), null, now); break;
      case 'rule': game.rule(bool(data.correct), now); break;
      case 'advance': game.advanceRound(text(data.control), now); break;
      case 'skip-timer': game.expire(now, true); break;
      case 'final-reveal': game.revealFinal(now); break;
      case 'final-close': game.finishFinalResponses(now); break;
      case 'final-judge': game.judgeFinal(text(data.playerId), bool(data.correct)); break;
      case 'add-tiebreaker': {
        if (game.phase !== 'tiebreak-ready') throw new GameError('A tiebreaker is not needed');
        const clue = finalClueSchema.parse(data.clue);
        this.board.tiebreakers ??= [];
        if (this.board.tiebreakers.length >= 50) throw new GameError('Too many tiebreaker clues');
        this.board.tiebreakers.push(clue);
        break;
      }
      case 'tiebreak': {
        const item = this.board.tiebreakers?.[this.tiebreakIndex];
        if (!item) throw new GameError('No tiebreaker clues remain; add one before starting the game');
        const clue: Clue = { id: `tiebreak-${this.tiebreakIndex}`, value: 0, text: item.text, media: item.media, answer: item.answer, dailyDouble: false };
        game.startTiebreaker(clue, item.category);
        this.tiebreakIndex++;
        break;
      }
      default: throw new GameError('Unknown host command');
    }
  }

  private playerCommand(game: Game, playerId: string, name: string, data: Record<string, unknown>, now: number): void {
    switch (name) {
      case 'buzz':
        if (!game.buzz(playerId, now)) throw new GameError('Buzz not accepted');
        break;
      case 'wager': game.placeWager(playerId, number(data.value)); break;
      case 'response': game.receiveResponse(playerId, text(data.response), now); break;
      case 'final-wager': game.finalWager(playerId, number(data.value), now); break;
      case 'final-response': game.finalResponse(playerId, text(data.response), now); break;
      default: throw new GameError('Unknown player command');
    }
  }

  private changed(): void {
    if (this.timeout) clearTimeout(this.timeout);
    this.timeout = null;
    if (this.game && !this.game.paused && this.game.deadline !== null) {
      const delay = Math.max(0, this.game.deadline - Date.now());
      this.timeout = setTimeout(() => {
        if (this.game?.deadline !== null && this.game?.deadline !== undefined && !this.game.paused) {
          const now = Date.now();
          if (now >= this.game.deadline) this.game.expire(now);
          this.changed();
        }
      }, delay);
      this.timeout.unref();
    }
    this.onChange();
  }
}

function text(value: unknown): string {
  if (typeof value !== 'string' || value.length > 10000) throw new GameError('Expected text');
  return value;
}
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new GameError('Expected a whole number');
  return value;
}
function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new GameError('Expected true or false');
  return value;
}
