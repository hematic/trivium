import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { newBoard } from './template.js';

test('default grid uses standard dimensions, values, Daily Doubles and Final', () => {
  const board = newBoard(2, 6, 5);
  assert.equal(board.rounds.length, 2);
  assert.ok(board.final);
  for (const [index, round] of board.rounds.entries()) {
    assert.equal(round.categories.length, 6);
    for (const category of round.categories) {
      assert.equal(category.clues.length, 5);
      assert.deepEqual(category.clues.map(clue => clue.value),
        [200, 400, 600, 800, 1000].map(value => value * (index + 1)));
    }
    assert.equal(round.categories.flatMap(category => category.clues).filter(clue => clue.dailyDouble).length, index + 1);
  }
});

test('custom grid supports three rounds and small dimensions', () => {
  const board = newBoard(3, 1, 2);
  assert.deepEqual(board.rounds.map(round => round.categories.length), [1, 1, 1]);
  assert.deepEqual(board.rounds.map(round => round.categories[0]?.clues.length), [2, 2, 2]);
  assert.deepEqual(board.rounds.map(round => round.categories[0]?.clues.filter(clue => clue.dailyDouble).length), [1, 2, 2]);
});
