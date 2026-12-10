import type { Board } from './engine.js';

export function newBoard(rounds: number, categories: number, rows: number): Board {
  return {
    rounds: Array.from({ length: rounds }, (_, r) => {
      const positions = Array.from({ length: categories * rows }, (_, index) => index);
      for (let i = positions.length - 1; i > 0; i--) {
        const selected = crypto.getRandomValues(new Uint32Array(1))[0]! % (i + 1);
        [positions[i], positions[selected]] = [positions[selected]!, positions[i]!];
      }
      const doubles = new Set(positions.slice(0, r === 0 ? 1 : 2));
      return { categories: Array.from({ length: categories }, (_, c) => ({
        name: '',
        clues: Array.from({ length: rows }, (_, q) => ({
          id: `r${r}-c${c}-q${q}`,
          value: 200 * (r + 1) * (q + 1),
          text: '',
          media: [],
          answer: '',
          dailyDouble: doubles.has(c * rows + q),
        })),
      })) };
    }),
    final: { category: '', text: '', media: [], answer: '' },
    tiebreakers: [],
  };
}
