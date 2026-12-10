import type { Game, Player } from './engine.js';

type SharedState = {
  id: string;
  started: boolean;
  serverNow: number;
  players: Player[];
  maxPlayers: number;
  game: ReturnType<Game['publicState']> | null;
};

export type GameState = SharedState & (
  | { role: 'display' }
  | { role: 'player'; playerId: string; submittedWager: boolean; submittedResponse: boolean; responseReceived: boolean }
  | { role: 'host'; joinToken: string; displayToken: string; private: null | {
    answer: string | null;
    response: string | null;
    responseReceived: boolean;
    wager: number | null;
    finalAnswer: string | null;
    finalOrder: string[];
    finalEntries: { playerId: string; wager: number; response: string | null; judged: boolean }[];
  } }
);
