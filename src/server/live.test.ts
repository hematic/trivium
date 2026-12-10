import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { LiveGame } from './live.js';

test('reconnect credentials are individual and host disconnect pauses the timer', () => {
  const game = new LiveGame('owner', { rounds: [{ categories: [{ name: 'Category', clues: [
    { id: 'SECRET-ANSWER', value: 200, text: 'Clue', media: [], answer: 'SECRET-ANSWER', dailyDouble: false },
  ] }] }] }, 2, { buzzMs: 5000, responseMs: 5000, earlyLockoutMs: 250, finalWagerMs: 30000, finalResponseMs: 30000 });
  const one = game.join(game.joinToken, 'One');
  const two = game.join(game.joinToken, 'Two');
  assert.deepEqual(game.role(one.token, null), { kind: 'player', playerId: one.playerId });
  assert.deepEqual(game.role(two.token, null), { kind: 'player', playerId: two.playerId });
  assert.equal(game.role(game.joinToken, null), null);
  game.start(one.playerId);
  const host = { kind: 'host' } as const;
  game.command(host, 'select', { id: '0:0' });
  game.command(host, 'open', {});
  assert.ok(!JSON.stringify(game.state({ kind: 'display' })).includes('SECRET-ANSWER'));
  game.hostConnections = 1;
  game.disconnectHost();
  assert.equal(game.game?.paused, true);
  assert.throws(() => game.command({ kind: 'player', playerId: one.playerId }, 'buzz', {}), /paused/);
  game.command(host, 'resume', {});
  assert.equal(game.game?.paused, false);
  assert.equal(typeof game.game?.deadline, 'number');
  game.dispose();
});
