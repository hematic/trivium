import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { newDb } from 'pg-mem';
import type pg from 'pg';
import { WebSocket } from 'ws';
import { Store } from './store.js';
import { createApplication } from './app.js';

test('admin, invitations, game roles and live answer privacy', async () => {
  const adapter = newDb().adapters.createPg();
  const pool: pg.Pool = new adapter.Pool();
  const store = new Store(pool);
  await store.init();
  await store.bootstrap('host', 'a sufficiently long password');
  const { app, attachWebSocket } = createApplication(store);
  const server = createServer(app);
  const wss = attachWebSocket(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const sockets: WebSocket[] = [];
  async function request(path: string, method = 'GET', body?: unknown, auth?: string) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const value: Record<string, unknown> = await response.json();
    return { status: response.status, value };
  }
  try {
    const login = await request('/api/login', 'POST', { username: 'host', password: 'a sufficiently long password' });
    assert.equal(login.status, 200);
    const hostToken = String(login.value.token);
    const invite = await request('/api/admin-invites', 'POST', {}, hostToken);
    const inviteToken = String(invite.value.token);
    assert.equal((await request('/api/accept-invite', 'POST', { token: inviteToken, username: 'other', password: 'another long password' })).status, 201);
    assert.equal((await request('/api/accept-invite', 'POST', { token: inviteToken, username: 'third', password: 'another long password' })).status, 400);
    const saved = await request('/api/boards', 'POST', {
      name: 'Board', board: { rounds: [{ categories: [{ name: 'Category', clues: [
        { id: 'one', value: 200, text: 'Public clue', media: [], answer: 'SECRET ANSWER', dailyDouble: false },
      ] }] }] },
    }, hostToken);
    assert.equal(saved.status, 200);
    const otherLogin = await request('/api/login', 'POST', { username: 'other', password: 'another long password' });
    const otherToken = String(otherLogin.value.token);
    assert.equal((await request(`/api/boards/${saved.value.id}`, 'GET', undefined, otherToken)).status, 404);
    const created = await request('/api/games', 'POST', { boardId: saved.value.id }, hostToken);
    assert.equal(created.status, 201);
    const gameId = String(created.value.id);
    assert.equal((await request(`/api/games/${gameId}`, 'GET', undefined, otherToken)).status, 403);
    const displayToken = String(created.value.displayToken);
    const joined = await request(`/api/games/${gameId}/join`, 'POST', { token: created.value.joinToken, name: 'Player' });
    assert.equal(joined.status, 201);
    const playerToken = String(joined.value.token);
    const playerId = String(joined.value.playerId);
    assert.equal((await request(`/api/games/${gameId}/start`, 'POST', { control: playerId }, playerToken)).status, 403);
    assert.equal((await request(`/api/games/${gameId}/start`, 'POST', { control: playerId }, hostToken)).status, 200);
    const display = new WebSocket(base.replace('http:', 'ws:') + '/ws');
    sockets.push(display);
    await new Promise<void>((resolve, reject) => {
      display.once('open', () => { display.send(JSON.stringify({ gameId, token: displayToken })); resolve(); });
      display.once('error', reject);
    });
    const first = await new Promise<string>((resolve, reject) => {
      display.once('message', data => resolve(data.toString()));
      display.once('error', reject);
    });
    assert.ok(!first.includes('SECRET ANSWER'));
    assert.equal((await request(`/api/games/${gameId}/command`, 'POST', { action: 'select', data: { id: '0:0' } }, displayToken)).status, 400);
    const update = new Promise<string>(resolve => display.once('message', data => resolve(data.toString())));
    assert.equal((await request(`/api/games/${gameId}/command`, 'POST', { action: 'select', data: { id: '0:0' } }, hostToken)).status, 200);
    const state = await update;
    assert.ok(state.includes('Public clue'));
    assert.ok(!state.includes('SECRET ANSWER'));
    assert.ok(!state.includes(hostToken));
    const host = await request(`/api/games/${gameId}`, 'GET', undefined, hostToken);
    assert.ok(JSON.stringify(host.value).includes('SECRET ANSWER'));
    const player = await request(`/api/games/${gameId}`, 'GET', undefined, playerToken);
    assert.ok(!JSON.stringify(player.value).includes('SECRET ANSWER'));
    const hostSocket = new WebSocket(base.replace('http:', 'ws:') + '/ws');
    sockets.push(hostSocket);
    await new Promise<void>((resolve, reject) => {
      hostSocket.once('open', () => { hostSocket.send(JSON.stringify({ gameId, token: hostToken })); resolve(); });
      hostSocket.once('error', reject);
    });
    await new Promise<void>(resolve => hostSocket.once('message', () => resolve()));
    assert.equal((await request(`/api/games/${gameId}/command`, 'POST', { action: 'open' }, hostToken)).status, 200);
    const paused = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Host disconnect did not pause the game')), 2000);
      display.on('message', function check(data) {
        const value = JSON.parse(data.toString());
        if (value.state?.game?.paused) {
          clearTimeout(timer);
          display.off('message', check);
          resolve();
        }
      });
    });
    hostSocket.close();
    await paused;
    assert.equal((await request(`/api/games/${gameId}/command`, 'POST', { action: 'buzz' }, playerToken)).status, 400);
  } finally {
    for (const socket of sockets) socket.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.end();
  }
});
