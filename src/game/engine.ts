export type Player = { id: string; name: string; score: number };
export type Media = { kind: 'image' | 'audio' | 'video' | 'youtube'; url: string };
export type Clue = {
  id: string;
  value: number;
  text: string;
  media: Media[];
  answer: string;
  dailyDouble: boolean;
};
export type Category = { name: string; clues: Clue[] };
export type Round = { categories: Category[] };
export type FinalClue = { category: string; text: string; media: Media[]; answer: string };
export type Board = { rounds: Round[]; final?: FinalClue; tiebreakers?: FinalClue[] };
export type Phase = 'board' | 'daily-wager' | 'reading' | 'buzzing' | 'answering' |
  'final-wager' | 'final-response' | 'final-judging' | 'tiebreak-ready' | 'complete';
type FinalEntry = { wager: number; response: string | null; judged: boolean };

export class GameError extends Error {}

function requireRule(condition: unknown, message: string): asserts condition {
  if (!condition) throw new GameError(message);
}

/**
 * The server owns this state; clients must receive a role-specific projection.
 */
export class Game {
  readonly board: Board;
  readonly players: Player[];
  readonly used = new Set<string>();
  readonly attempted = new Set<string>();
  readonly lockouts = new Map<string, number>();
  roundIndex = 0;
  control: string;
  phase: Phase = 'board';
  clue: Clue | null = null;
  responder: string | null = null;
  response: string | null = null;
  responseReceived = false;
  wager: number | null = null;
  deadline: number | null = null;
  finalEntries = new Map<string, FinalEntry>();
  finalOrder: string[] = [];
  tiedPlayers: string[] = [];
  winner: string | null = null;
  paused = false;
  private remaining: number | null = null;
  private tiebreaker = false;
  private tiebreakCategory: string | null = null;

  constructor(board: Board, players: Player[], control: string, readonly options = {
    buzzMs: 5000,
    responseMs: 5000,
    earlyLockoutMs: 250,
    finalWagerMs: 30000,
    finalResponseMs: 30000,
  }) {
    requireRule(board.rounds.length > 0, 'At least one round is required');
    requireRule(players.length > 0 && players.every(p => p.id && p.name.trim() && Number.isSafeInteger(p.score)) &&
      new Set(players.map(p => p.id)).size === players.length, 'Players must have unique IDs, names and valid scores');
    requireRule(players.some(p => p.id === control), 'Control must belong to a player');
    requireRule(Object.values(options).every(n => Number.isSafeInteger(n) && n >= 0), 'Invalid timer');
    const clues = board.rounds.flatMap(r => r.categories.flatMap(c => c.clues));
    requireRule(board.rounds.every(r => r.categories.length > 0 && r.categories.every(c => c.name.trim() && c.clues.length > 0)), 'Rounds and categories must not be empty');
    requireRule(clues.every(c => c.id && Number.isSafeInteger(c.value) && c.value > 0 && c.answer.trim()), 'Invalid clue');
    requireRule(new Set(clues.map(c => c.id)).size === clues.length, 'Clue IDs must be unique');
    this.board = structuredClone(board);
    this.players = structuredClone(players);
    this.control = control;
  }

  select(id: string): void {
    requireRule(this.phase === 'board', 'Cannot select a clue now');
    const clue = this.board.rounds[this.roundIndex]?.categories.flatMap(c => c.clues).find(c => c.id === id);
    requireRule(clue && !this.used.has(id), 'Clue is not available');
    this.clue = clue;
    this.used.add(id);
    this.attempted.clear();
    this.lockouts.clear();
    this.responder = null;
    this.response = null;
    this.responseReceived = false;
    this.wager = null;
    this.phase = clue.dailyDouble ? 'daily-wager' : 'reading';
  }

  placeWager(playerId: string, value: number): void {
    requireRule(this.phase === 'daily-wager' && playerId === this.control, 'Cannot wager now');
    const player = this.player(playerId);
    const round = this.board.rounds[this.roundIndex];
    requireRule(round, 'Round not found');
    const ceiling = Math.max(player.score, ...round.categories.flatMap(c => c.clues.map(clue => clue.value)));
    requireRule(Number.isSafeInteger(value) && value >= 5 && value <= ceiling, 'Wager is outside the permitted range');
    this.wager = value;
    this.responder = playerId;
    this.phase = 'reading';
  }

  open(now: number): void {
    requireRule(this.phase === 'reading', 'Clue is not ready');
    if (this.clue?.dailyDouble) {
      this.phase = 'answering';
      this.deadline = now + this.options.responseMs;
    } else {
      this.phase = 'buzzing';
      this.deadline = now + this.options.buzzMs;
    }
  }

  buzz(playerId: string, now: number): boolean {
    this.player(playerId);
    if (this.phase === 'reading' && !this.clue?.dailyDouble) {
      this.lockouts.set(playerId, now + this.options.earlyLockoutMs);
      return false;
    }
    if (this.phase !== 'buzzing' || this.deadline === null || now >= this.deadline ||
        this.attempted.has(playerId) || (this.tiebreaker && !this.tiedPlayers.includes(playerId)) ||
        now < (this.lockouts.get(playerId) ?? 0)) return false;
    this.responder = playerId;
    this.phase = 'answering';
    this.deadline = now + this.options.responseMs;
    return true;
  }

  rule(correct: boolean, now: number): void {
    requireRule(this.phase === 'answering' && this.responder && this.clue, 'No response to judge');
    requireRule(this.responseReceived || (this.deadline !== null && now < this.deadline), 'Response time has expired');
    this.adjudicate(correct, now);
  }

  receiveResponse(playerId: string, response: string | null, now: number): void {
    requireRule(this.phase === 'answering' && playerId === this.responder && !this.responseReceived,
      'Player cannot submit a response');
    requireRule(this.deadline !== null && now < this.deadline, 'Response time has expired');
    requireRule(response === null || response.trim().length > 0, 'Response cannot be empty');
    this.response = response?.trim() ?? null;
    this.responseReceived = true;
    this.deadline = null;
  }

  private adjudicate(correct: boolean, now: number): void {
    requireRule(this.phase === 'answering' && this.responder && this.clue, 'No response to judge');
    const player = this.player(this.responder);
    if (this.tiebreaker) {
      this.attempted.add(player.id);
      if (correct) {
        this.winner = player.id;
        this.clue = null;
        this.responder = null;
        this.deadline = null;
        this.tiebreaker = false;
        this.phase = 'complete';
      } else if (this.attempted.size < this.tiedPlayers.length) {
        this.responder = null;
        this.response = null;
        this.responseReceived = false;
        this.phase = 'buzzing';
        this.deadline = now + this.options.buzzMs;
      } else {
        this.finishClue();
      }
      return;
    }
    const amount = this.clue.dailyDouble ? this.wager : this.clue.value;
    requireRule(amount !== null, 'Wager missing');
    const updatedScore = player.score + (correct ? amount : -amount);
    requireRule(Number.isSafeInteger(updatedScore), 'Score exceeds the supported range');
    player.score = updatedScore;
    this.attempted.add(player.id);
    if (correct) this.control = player.id;
    if (!correct && !this.clue.dailyDouble && this.attempted.size < this.players.length) {
      this.responder = null;
      this.response = null;
      this.responseReceived = false;
      this.phase = 'buzzing';
      this.deadline = now + this.options.buzzMs;
    } else {
      this.finishClue();
    }
  }

  expire(now: number, force = false): void {
    requireRule(this.deadline !== null && (force || now >= this.deadline), 'Timer has not expired');
    if (this.phase === 'answering') this.adjudicate(false, now);
    else if (this.phase === 'buzzing') this.finishClue();
    else if (this.phase === 'final-wager') this.revealFinal(now);
    else if (this.phase === 'final-response') this.finishFinalResponses(now, force);
    else throw new GameError('No timer is active');
  }

  advanceRound(control: string, now = Date.now()): void {
    requireRule(this.phase === 'board', 'Cannot advance now');
    const round = this.board.rounds[this.roundIndex];
    requireRule(round && round.categories.every(c => c.clues.every(clue => this.used.has(clue.id))), 'Round is not finished');
    const next = this.roundIndex + 1;
    if (next >= this.board.rounds.length) {
      if (this.board.final && this.players.some(p => p.score > 0)) {
        this.phase = 'final-wager';
        this.deadline = now + this.options.finalWagerMs;
      }
      else this.finishGame();
      return;
    }
    const player = this.player(control);
    requireRule(player.score === Math.min(...this.players.map(p => p.score)), 'The lowest-scoring player must start');
    this.roundIndex = next;
    this.control = control;
  }

  finalWager(playerId: string, value: number, now = Date.now()): void {
    requireRule(this.phase === 'final-wager', 'Final wagers are not open');
    requireRule(this.deadline !== null && now < this.deadline, 'Final wagering time has expired');
    const player = this.player(playerId);
    requireRule(player.score > 0, 'Player is not eligible for Final');
    requireRule(!this.finalEntries.has(playerId), 'Wager already submitted');
    requireRule(Number.isSafeInteger(value) && value >= 0 && value <= player.score, 'Wager is outside the permitted range');
    this.finalEntries.set(playerId, { wager: value, response: null, judged: false });
  }

  revealFinal(now: number): void {
    requireRule(this.phase === 'final-wager', 'Final cannot be revealed now');
    this.finalOrder = this.players.filter(p => this.finalEntries.has(p.id))
      .sort((a, b) => a.score - b.score).map(p => p.id);
    if (this.finalOrder.length === 0) {
      this.finishGame();
      return;
    }
    this.phase = 'final-response';
    this.deadline = now + this.options.finalResponseMs;
  }

  finalResponse(playerId: string, response: string, now: number): void {
    requireRule(this.phase === 'final-response' && this.deadline !== null && now < this.deadline, 'Final responses are not open');
    const entry = this.finalEntries.get(playerId);
    requireRule(entry && entry.response === null, 'Player cannot submit a response');
    requireRule(response.trim().length > 0, 'Response cannot be empty');
    entry.response = response.trim();
  }

  finishFinalResponses(now: number, force = false): void {
    requireRule(this.phase === 'final-response', 'Final responses are not open');
    requireRule(this.deadline !== null &&
      (force || now >= this.deadline || [...this.finalEntries.values()].every(entry => entry.response !== null)),
    'Players still have time to respond');
    this.phase = 'final-judging';
    this.deadline = null;
  }

  judgeFinal(playerId: string, correct: boolean): void {
    requireRule(this.phase === 'final-judging', 'Final judging is not open');
    const next = this.finalOrder.find(id => !this.finalEntries.get(id)?.judged);
    requireRule(next === playerId, 'Final responses must be judged in order');
    const entry = this.finalEntries.get(playerId);
    requireRule(entry, 'Wager not found');
    requireRule(!correct || entry.response !== null, 'A missing response is incorrect');
    const player = this.player(playerId);
    const updatedScore = player.score + (correct ? entry.wager : -entry.wager);
    requireRule(Number.isSafeInteger(updatedScore), 'Score exceeds the supported range');
    player.score = updatedScore;
    entry.judged = true;
    if (this.finalOrder.every(id => this.finalEntries.get(id)?.judged)) this.finishGame();
  }

  startTiebreaker(clue: Clue, category: string | null = null): void {
    requireRule(this.phase === 'tiebreak-ready', 'A tiebreaker is not needed');
    requireRule(clue.id && clue.answer.trim() && !clue.dailyDouble, 'Invalid tiebreaker clue');
    this.clue = structuredClone(clue);
    this.tiebreaker = true;
    this.tiebreakCategory = category;
    this.attempted.clear();
    this.lockouts.clear();
    this.response = null;
    this.responseReceived = false;
    this.phase = 'reading';
  }

  pause(now: number): void {
    requireRule(!this.paused, 'Game is already paused');
    this.remaining = this.deadline === null ? null : Math.max(0, this.deadline - now);
    this.deadline = null;
    this.paused = true;
  }

  resume(now: number): void {
    requireRule(this.paused, 'Game is not paused');
    this.deadline = this.remaining === null ? null : now + this.remaining;
    this.remaining = null;
    this.paused = false;
    this.lockouts.clear();
  }

  publicState() {
    const round = this.board.rounds[this.roundIndex];
    const activeClue = this.clue && this.phase !== 'daily-wager'
      ? { text: this.clue.text, media: structuredClone(this.clue.media), value: this.clue.value, category: this.tiebreakCategory }
      : null;
    const final = this.board.final && ['final-wager', 'final-response', 'final-judging', 'complete'].includes(this.phase)
      ? {
          category: this.board.final.category,
          ...(this.phase !== 'final-wager' && this.finalOrder.length > 0
            ? { text: this.board.final.text, media: structuredClone(this.board.final.media) }
            : {}),
        }
      : null;
    return {
      phase: this.phase,
      paused: this.paused,
      roundIndex: this.roundIndex,
      players: structuredClone(this.players),
      control: this.control,
      responder: this.responder,
      winner: this.winner,
      tiedPlayers: [...this.tiedPlayers],
      deadline: this.deadline,
      categories: round?.categories.map((category, c) => ({
        name: category.name,
        clues: category.clues.map((clue, q) => ({ id: `${c}:${q}`, value: clue.value, used: this.used.has(clue.id) })),
      })) ?? [],
      clue: activeClue,
      dailyDouble: this.clue?.dailyDouble === true,
      final,
      finalReveals: this.finalOrder.flatMap(id => {
        const entry = this.finalEntries.get(id);
        return entry?.judged ? [{ playerId: id, wager: entry.wager, response: entry.response }] : [];
      }),
    };
  }

  private player(id: string): Player {
    const player = this.players.find(p => p.id === id);
    requireRule(player, 'Unknown player');
    return player;
  }

  private finishClue(): void {
    this.phase = this.tiebreaker ? 'tiebreak-ready' : 'board';
    this.tiebreaker = false;
    this.tiebreakCategory = null;
    this.clue = null;
    this.responder = null;
    this.response = null;
    this.responseReceived = false;
    this.deadline = null;
  }

  private finishGame(): void {
    this.deadline = null;
    const high = Math.max(...this.players.map(player => player.score));
    this.tiedPlayers = high > 0 ? this.players.filter(player => player.score === high).map(player => player.id) : [];
    if (this.tiedPlayers.length > 1) this.phase = 'tiebreak-ready';
    else {
      this.winner = this.tiedPlayers[0] ?? null;
      this.phase = 'complete';
    }
  }
}
