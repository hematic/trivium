import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Game, GameError, type Board } from './engine.js';

const board: Board = {
  rounds: [{
    categories: [{
      name: 'Category',
      clues: [
        { id: 'a', value: 200, text: 'Clue', media: [], answer: 'Answer', dailyDouble: false },
        { id: 'b', value: 1000, text: 'Secret', media: [], answer: 'Answer', dailyDouble: true },
      ],
    }],
  }],
};
const players = [
  { id: 'one', name: 'One', score: 0 },
  { id: 'two', name: 'Two', score: 0 },
];

test('early lockout, first buzz, incorrect response and rebuzz', () => {
  const game = new Game(board, players, 'one');
  game.select('a');
  assert.equal(game.buzz('one', 100), false);
  game.open(200);
  assert.equal(game.buzz('one', 300), false);
  assert.equal(game.buzz('two', 300), true);
  assert.equal(game.buzz('one', 351), false);
  game.rule(false, 400);
  assert.equal(game.buzz('two', 401), false);
  assert.equal(game.buzz('one', 401), true);
  game.rule(true, 402);
  assert.deepEqual(game.players.map(p => p.score), [200, -200]);
  assert.equal(game.control, 'one');
  assert.equal(game.phase, 'board');
});

test('Daily Double wager limits and no rebound', () => {
  const game = new Game(board, players, 'one');
  game.select('b');
  assert.throws(() => game.placeWager('two', 5), GameError);
  assert.throws(() => game.placeWager('one', 1001), GameError);
  assert.throws(() => game.placeWager('one', 4), GameError);
  game.placeWager('one', 1000);
  game.open(0);
  game.rule(false, 1);
  assert.equal(game.players[0]?.score, -1000);
  assert.equal(game.phase, 'board');
});

test('expired response is incorrect and expired buzz leaves control unchanged', () => {
  const game = new Game(board, players, 'one');
  game.select('a');
  game.open(0);
  assert.equal(game.buzz('two', 1), true);
  assert.throws(() => game.expire(5000), GameError);
  game.expire(5001);
  assert.equal(game.players[1]?.score, -200);
  game.expire(10001);
  assert.equal(game.control, 'one');
  assert.equal(game.phase, 'board');
});

test('board is snapshotted and reused clues cannot be selected', () => {
  const source = structuredClone(board);
  const game = new Game(source, players, 'one');
  source.rounds[0]!.categories[0]!.clues[0]!.answer = 'Changed';
  game.select('a');
  assert.equal(game.clue?.answer, 'Answer');
  game.open(0);
  game.expire(5000);
  assert.throws(() => game.select('a'), GameError);
});

test('Final wagers and responses are constrained and judged in score order', () => {
  const game = new Game({
    rounds: [{ categories: [{ name: 'Only', clues: [
      { id: 'a', value: 200, text: 'Clue', media: [], answer: 'Answer', dailyDouble: false },
    ] }] }],
    final: { category: 'Final', text: 'Clue', media: [], answer: 'Answer' },
  }, [{ id: 'one', name: 'One', score: 1000 }, { id: 'two', name: 'Two', score: 500 }], 'one');
  game.select('a');
  game.open(0);
  game.expire(5000);
  game.advanceRound('one');
  assert.equal(game.phase, 'final-wager');
  assert.throws(() => game.finalWager('two', 501), GameError);
  game.finalWager('one', 1000);
  game.finalWager('two', 250);
  assert.throws(() => game.finalWager('two', 0), GameError);
  game.revealFinal(6000);
  game.finalResponse('one', 'What is it?', 6001);
  assert.throws(() => game.finalResponse('two', 'Late', 36000), GameError);
  game.expire(36000);
  assert.throws(() => game.judgeFinal('one', true), GameError);
  assert.throws(() => game.judgeFinal('two', true), GameError);
  game.judgeFinal('two', false);
  game.judgeFinal('one', true);
  assert.deepEqual(game.players.map(p => p.score), [2000, 250]);
  assert.equal(game.phase, 'complete');
});

test('late regular responses cannot be ruled correct', () => {
  const game = new Game(board, players, 'one');
  game.select('a');
  game.open(0);
  game.buzz('two', 1);
  assert.throws(() => game.rule(true, 5001), GameError);
  game.expire(5001);
  assert.equal(game.players[1]?.score, -200);
});

test('a response received in time can be judged after the response window', () => {
  const game = new Game(board, players, 'one');
  game.select('a');
  game.open(0);
  game.buzz('two', 1);
  game.receiveResponse('two', 'What is it?', 5000);
  assert.throws(() => game.receiveResponse('two', 'Another answer', 5000), GameError);
  assert.throws(() => game.expire(5001), GameError);
  game.rule(true, 6000);
  assert.equal(game.players[1]?.score, 200);
});

test('a first-place tie requires a tiebreaker and excludes non-tied players', () => {
  const game = new Game({
    rounds: [{ categories: [{ name: 'Only', clues: [
      { id: 'a', value: 200, text: 'Clue', media: [], answer: 'Answer', dailyDouble: false },
    ] }] }],
  }, [
    { id: 'one', name: 'One', score: 100 },
    { id: 'two', name: 'Two', score: 100 },
    { id: 'three', name: 'Three', score: 50 },
  ], 'one');
  game.select('a');
  game.open(0);
  game.expire(5000);
  game.advanceRound('one');
  assert.equal(game.phase, 'tiebreak-ready');
  game.startTiebreaker({ id: 'tie', value: 1, text: 'Tie', media: [], answer: 'Answer', dailyDouble: false });
  game.open(5001);
  assert.equal(game.buzz('three', 5002), false);
  assert.equal(game.buzz('one', 5002), true);
  game.rule(false, 5003);
  assert.equal(game.buzz('two', 5004), true);
  game.rule(true, 5005);
  assert.equal(game.winner, 'two');
  assert.equal(game.phase, 'complete');
  assert.deepEqual(game.players.map(player => player.score), [100, 100, 50]);
});

test('Final wagering expires, excludes non-wagering players and times out missing answers', () => {
  const game = new Game({
    rounds: [{ categories: [{ name: 'Only', clues: [
      { id: 'a', value: 200, text: 'Clue', media: [], answer: 'Answer', dailyDouble: false },
    ] }] }],
    final: { category: 'Final', text: 'Clue', media: [], answer: 'Answer' },
  }, [{ id: 'one', name: 'One', score: 100 }, { id: 'two', name: 'Two', score: 200 }], 'one');
  game.select('a');
  game.open(0);
  game.expire(5000);
  game.advanceRound('one', 5000);
  game.finalWager('one', 50, 5001);
  assert.throws(() => game.finalWager('two', 10, 35000), GameError);
  game.expire(35000);
  assert.deepEqual(game.finalOrder, ['one']);
  game.expire(65000);
  game.judgeFinal('one', false);
  assert.deepEqual(game.players.map(player => player.score), [50, 200]);
  assert.equal(game.winner, 'two');
});

test('public state omits answer keys, hidden Daily Doubles and private Final submissions', () => {
  const game = new Game({
    rounds: [{ categories: [{ name: 'Only', clues: [
      { id: 'secret-id', value: 200, text: 'clue text', media: [], answer: 'SECRET ANSWER', dailyDouble: true },
    ] }] }],
    final: { category: 'Final', text: 'FINAL SECRET CLUE', media: [], answer: 'FINAL SECRET ANSWER' },
  }, [{ id: 'one', name: 'One', score: 1000 }], 'one');
  let state = JSON.stringify(game.publicState());
  assert.ok(!state.includes('SECRET ANSWER'));
  assert.ok(!state.includes('clue text'));
  assert.ok(!state.includes('FINAL SECRET CLUE'));
  assert.ok(!state.includes('"dailyDouble":true'));
  game.select('secret-id');
  state = JSON.stringify(game.publicState());
  assert.ok(state.includes('"dailyDouble":true'));
  assert.ok(!state.includes('clue text'));
  game.placeWager('one', 5);
  assert.ok(JSON.stringify(game.publicState()).includes('clue text'));
  game.open(0);
  game.rule(true, 1);
  game.advanceRound('one');
  game.finalWager('one', 827);
  state = JSON.stringify(game.publicState());
  assert.ok(!state.includes('827'));
  assert.ok(!state.includes('FINAL SECRET CLUE'));
  game.revealFinal(10);
  game.finalResponse('one', 'PRIVATE RESPONSE', 11);
  state = JSON.stringify(game.publicState());
  assert.ok(state.includes('FINAL SECRET CLUE'));
  assert.ok(!state.includes('PRIVATE RESPONSE'));
  assert.ok(!state.includes('FINAL SECRET ANSWER'));
});
