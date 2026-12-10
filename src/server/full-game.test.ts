import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { newBoard } from '../game/template.js';
import { LiveGame, type Role } from './live.js';

test('complete default two-round game with Daily Doubles and Final', () => {
  const board = newBoard(2, 6, 5);
  for (const [roundIndex, round] of board.rounds.entries()) {
    for (const [categoryIndex, category] of round.categories.entries()) {
      category.name = `Category ${roundIndex}-${categoryIndex}`;
      for (const clue of category.clues) {
        clue.text = 'A public clue';
        clue.answer = 'A private answer';
      }
    }
  }
  board.final = { category: 'Final category', text: 'Final clue', answer: 'Final answer', media: [] };
  const live = new LiveGame('owner', board, 3,
    { buzzMs: 5000, responseMs: 5000, earlyLockoutMs: 250, finalWagerMs: 30000, finalResponseMs: 30000 });
  const one = live.join(live.joinToken, 'One');
  const two = live.join(live.joinToken, 'Two');
  live.join(live.joinToken, 'Three');
  live.start(one.playerId);
  const host: Role = { kind: 'host' };
  const player: Role = { kind: 'player', playerId: one.playerId };
  let now = Date.now();
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 6; c++) {
      for (let q = 0; q < 5; q++) {
        live.command(host, 'select', { id: `${c}:${q}` }, now++);
        if (live.game?.phase === 'daily-wager') {
          live.command({ kind: 'player', playerId: live.game.control }, 'wager', { value: 5 }, now++);
        }
        live.command(host, 'open', {}, now++);
        if (live.game?.phase === 'buzzing') live.command(player, 'buzz', {}, now++);
        live.command(host, 'rule', { correct: true }, now++);
      }
    }
    if (r === 0) live.command(host, 'advance', { control: two.playerId }, now++);
  }
  const expectedBoardScore = board.rounds.flatMap(round => round.categories.flatMap(category => category.clues))
    .reduce((total, clue) => total + (clue.dailyDouble ? 5 : clue.value), 0);
  assert.equal(live.game?.players.reduce((total, item) => total + item.score, 0), expectedBoardScore);
  const firstScore = live.game?.players[0]?.score;
  assert.ok(firstScore);
  live.command(host, 'advance', { control: two.playerId }, now++);
  assert.equal(live.game?.phase, 'final-wager');
  live.command(player, 'final-wager', { value: 100 }, now++);
  assert.ok(!JSON.stringify(live.state({ kind: 'display' })).includes('Final answer'));
  live.command(host, 'final-reveal', {}, now++);
  live.command(player, 'final-response', { response: 'What is it?' }, now++);
  live.command(host, 'final-close', {}, now++);
  live.command(host, 'final-judge', { playerId: one.playerId, correct: true }, now++);
  assert.equal(live.game?.players[0]?.score, firstScore + 100);
  assert.equal(live.game?.winner, one.playerId);
  assert.equal(live.game?.phase, 'complete');
  live.dispose();
});
