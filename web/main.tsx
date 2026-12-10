import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Board } from '../src/game/engine.js';
import { api, message } from './api.js';
import { Editor } from './editor.js';
import { LiveScreen } from './game.js';
import './style.css';

type BoardSummary = { id: string; name: string };
type BoardData = { id: string; name: string; data: Board };
type GameSummary = { id: string; phase: string; players: number };
const initialToken = new URLSearchParams(location.hash.slice(1)).get('token');
const initialInvite = new URLSearchParams(location.hash.slice(1)).get('invite');
const initialResume = new URLSearchParams(location.hash.slice(1)).get('resume');
if (initialInvite) sessionStorage.setItem('trivium-admin-invite', initialInvite);
const inviteToken = initialInvite ?? sessionStorage.getItem('trivium-admin-invite');
if (initialToken || initialInvite || initialResume) history.replaceState(null, '', location.pathname + location.search);

function Authentication({ invite, onLogin, onAccepted }: { invite: string | null; onLogin: (token: string) => void; onAccepted: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [registered, setRegistered] = useState(false);
  return <main className="narrow panel">
    <h1>Trivium</h1>
    <h2>{invite && !registered ? 'Accept administrator invitation' : 'Administrator sign in'}</h2>
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      setError('');
      if (invite && !registered) {
        api('/accept-invite', 'POST', { token: invite, username, password })
          .then(() => { sessionStorage.removeItem('trivium-admin-invite'); setRegistered(true); onAccepted(); }).catch(error => setError(message(error)));
      } else {
        api<{ token: string }>('/login', 'POST', { username, password })
          .then(result => onLogin(result.token)).catch(error => setError(message(error)));
      }
    }}>
      {registered && <p>Account created. Sign in to continue.</p>}
      <label>Username <input autoComplete="username" required value={username} onChange={e => setUsername(e.target.value)} /></label>
      <label>Password <input type="password" autoComplete={invite && !registered ? 'new-password' : 'current-password'} required value={password} onChange={e => setPassword(e.target.value)} /></label>
      <button>{invite && !registered ? 'Create account' : 'Sign in'}</button>
    </form>
    {error && <p role="alert" className="error">{error}</p>}
  </main>;
}

function Dashboard({ token, logout }: { token: string; logout: () => void }) {
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [games, setGames] = useState<GameSummary[]>([]);
  const [editing, setEditing] = useState<BoardData | 'new' | null>(null);
  const [selected, setSelected] = useState('');
  const [maxPlayers, setMaxPlayers] = useState(3);
  const [buzzMs, setBuzzMs] = useState(5000);
  const [responseMs, setResponseMs] = useState(5000);
  const [earlyLockoutMs, setEarlyLockoutMs] = useState(250);
  const [finalWagerMs, setFinalWagerMs] = useState(30000);
  const [finalResponseMs, setFinalResponseMs] = useState(30000);
  const [invite, setInvite] = useState('');
  const [error, setError] = useState('');
  const refresh = () => Promise.all([
    api<BoardSummary[]>('/boards', 'GET', undefined, token),
    api<GameSummary[]>('/games', 'GET', undefined, token),
  ]).then(([nextBoards, nextGames]) => { setBoards(nextBoards); setGames(nextGames); })
    .catch(reason => setError(message(reason)));
  useEffect(() => { void refresh(); }, [token]);
  function run(action: () => Promise<unknown>) {
    setError('');
    void action().catch(reason => setError(message(reason)));
  }
  if (editing) return <main className="page"><Editor
    {...(editing === 'new' ? {} : { initial: editing })}
    cancel={() => setEditing(null)}
    save={async (id, name, board) => {
      await api(id ? `/boards/${id}` : '/boards', id ? 'PUT' : 'POST', { name, board }, token);
      setEditing(null);
      await refresh();
    }}
  /></main>;
  return <main className="page">
    <header className="row between"><div><h1>Trivium</h1><p>Administrator</p></div><button className="secondary" onClick={logout}>Sign out</button></header>
    {error && <p role="alert" className="error">{error}</p>}
    <section className="panel stack">
      <div className="row between"><h2>Boards</h2><button onClick={() => setEditing('new')}>Create board</button></div>
      {boards.length === 0 && <p>No boards yet. Create one to start a game.</p>}
      {boards.map(board => <div className="row between" key={board.id}>
        <strong>{board.name}</strong>
        <button className="secondary" onClick={() => run(async () => setEditing(await api<BoardData>(`/boards/${board.id}`, 'GET', undefined, token)))}>Edit</button>
      </div>)}
    </section>
    <section className="panel stack">
      <h2>Start a game</h2>
      <form className="stack" onSubmit={event => {
        event.preventDefault();
        run(async () => {
          const result = await api<{ id: string }>('/games', 'POST', {
            boardId: selected || boards[0]?.id, maxPlayers,
            timers: { buzzMs, responseMs, earlyLockoutMs, finalWagerMs, finalResponseMs },
          }, token);
          location.href = `/game/${result.id}/host`;
        });
      }}>
        <label>Board <select value={selected || boards[0]?.id || ''} onChange={e => setSelected(e.target.value)}>
          {boards.map(board => <option value={board.id} key={board.id}>{board.name}</option>)}
        </select></label>
        <label>Maximum players <input type="number" min="1" max="30" value={maxPlayers} onChange={e => setMaxPlayers(Number(e.target.value))} /></label>
        <details><summary>Timers (milliseconds)</summary>
          <label>Buzz window <input type="number" min="1000" max="600000" value={buzzMs} onChange={e => setBuzzMs(Number(e.target.value))} /></label>
          <label>Response window <input type="number" min="1000" max="600000" value={responseMs} onChange={e => setResponseMs(Number(e.target.value))} /></label>
          <label>Early-buzz lockout <input type="number" min="0" max="10000" value={earlyLockoutMs} onChange={e => setEarlyLockoutMs(Number(e.target.value))} /></label>
          <label>Final wager window <input type="number" min="1000" max="600000" value={finalWagerMs} onChange={e => setFinalWagerMs(Number(e.target.value))} /></label>
          <label>Final response window <input type="number" min="1000" max="600000" value={finalResponseMs} onChange={e => setFinalResponseMs(Number(e.target.value))} /></label>
        </details>
        <button disabled={!boards.length}>Create lobby</button>
      </form>
    </section>
    <section className="panel stack">
      <h2>Active games</h2>
      {games.length === 0 && <p>No active games.</p>}
      {games.map(game => <div className="row between" key={game.id}>
        <span>{game.players} players · {game.phase}</span>
        <div className="row">
          <a className="button secondary" href={`/game/${game.id}/host`}>Open host</a>
          <button className="danger" onClick={() => {
            if (confirm('End this game? Players will be disconnected.')) run(async () => { await api(`/games/${game.id}`, 'DELETE', undefined, token); await refresh(); });
          }}>End</button>
        </div>
      </div>)}
    </section>
    <section className="panel stack">
      <h2>Invite another administrator</h2>
      <p>Invitations expire after seven days and can be used once.</p>
      <button className="secondary" onClick={() => run(async () => {
        const result = await api<{ token: string }>('/admin-invites', 'POST', {}, token);
        setInvite(`${location.origin}/#invite=${result.token}`);
      })}>Generate invitation</button>
      {invite && <label>Invitation link <input readOnly value={invite} onFocus={e => e.currentTarget.select()} /></label>}
    </section>
  </main>;
}

function Join({ id, invitation, joined }: { id: string; invitation: string | null; joined: (value: string) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  return <main className="narrow panel">
    <h1>Join Trivium</h1>
    {!invitation ? <p role="alert">This link does not contain a player invitation.</p> : <form className="stack" onSubmit={event => {
      event.preventDefault();
      api<{ token: string }>(`/games/${id}/join`, 'POST', { token: invitation, name })
        .then(result => joined(result.token)).catch(reason => setError(message(reason)));
    }}>
      <label>Your name <input required maxLength={40} value={name} onChange={e => setName(e.target.value)} /></label>
      <button>Join game</button>
    </form>}
    {error && <p role="alert" className="error">{error}</p>}
  </main>;
}

function App() {
  const match = location.pathname.match(/^\/game\/([0-9a-f-]+)\/(host|play|display)$/);
  const gameId = match?.[1];
  const view = match?.[2];
  const [adminToken, setAdminToken] = useState(() => sessionStorage.getItem('trivium-admin') ?? '');
  const [pendingInvite, setPendingInvite] = useState(inviteToken);
  const [gameToken, setGameToken] = useState(() => {
    if (!gameId || !view || view === 'host') return '';
    const key = `trivium-${view}-${gameId}`;
    if (view === 'display' && initialToken) sessionStorage.setItem(key, initialToken);
    if (view === 'play' && initialResume) sessionStorage.setItem(key, initialResume);
    if (view === 'play' && initialToken) sessionStorage.setItem(`trivium-invite-${gameId}`, initialToken);
    return sessionStorage.getItem(key) ?? '';
  });
  const setAdmin = (value: string) => { sessionStorage.setItem('trivium-admin', value); setAdminToken(value); };
  if (gameId && view === 'host' && adminToken) return <LiveScreen id={gameId} token={adminToken} leave={() => { location.href = '/'; }} />;
  if (gameId && view === 'play' && !gameToken) return <Join id={gameId} invitation={initialToken ?? sessionStorage.getItem(`trivium-invite-${gameId}`)} joined={value => {
    sessionStorage.removeItem(`trivium-invite-${gameId}`);
    sessionStorage.setItem(`trivium-play-${gameId}`, value);
    setGameToken(value);
  }} />;
  if (gameId && view === 'display' && !gameToken) return <main className="narrow panel"><h1>Display link is invalid</h1><p>Open the complete display link from the host page.</p></main>;
  if (gameId && view !== 'host' && gameToken) return <LiveScreen id={gameId} token={gameToken} leave={() => { location.href = '/'; }} />;
  if (!adminToken) return <Authentication invite={pendingInvite} onLogin={setAdmin} onAccepted={() => setPendingInvite(null)} />;
  if (gameId && view === 'host') return <LiveScreen id={gameId} token={adminToken} leave={() => { location.href = '/'; }} />;
  return <Dashboard token={adminToken} logout={() => {
    void api('/logout', 'POST', {}, adminToken).catch(reason => console.error(reason)).finally(() => {
      sessionStorage.removeItem('trivium-admin');
      setAdminToken('');
    });
  }} />;
}

createRoot(document.getElementById('root')!).render(<App />);
