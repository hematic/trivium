import { useEffect, useState } from 'react';
import type { GameState } from '../src/game/types.js';
import type { FinalClue } from '../src/game/engine.js';
import { api, message } from './api.js';
import { MediaView } from './media.js';

type PublicGame = NonNullable<GameState['game']>;

function useLive(id: string, token: string) {
  const [state, setState] = useState<GameState | null>(null);
  const [status, setStatus] = useState('Connecting');
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    let active = true;
    let retry: ReturnType<typeof setTimeout>;
    let socket: WebSocket | undefined;
    const connect = () => {
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`);
      socket.onopen = () => socket?.send(JSON.stringify({ gameId: id, token }));
      socket.onmessage = event => {
        try {
          const payload: { type: string; state: GameState } = JSON.parse(String(event.data));
          if (payload.type !== 'state') return;
          setOffset(payload.state.serverNow - Date.now());
          setState(payload.state);
          setStatus('Connected');
        } catch {
          setStatus('Invalid server message');
        }
      };
      socket.onerror = () => setStatus('Connection error');
      socket.onclose = () => {
        if (!active) return;
        setStatus('Disconnected; reconnecting');
        retry = setTimeout(connect, 1500);
      };
    };
    api<GameState>(`/games/${id}`, 'GET', undefined, token)
      .then(value => {
        if (!active) return;
        setState(value);
        setOffset(value.serverNow - Date.now());
        connect();
      })
      .catch(error => { if (active) setStatus(message(error)); });
    return () => { active = false; clearTimeout(retry); socket?.close(); };
  }, [id, token]);
  return { state, status, offset };
}

function Clock({ deadline, paused, offset }: { deadline: number | null; paused: boolean; offset: number }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick(value => value + 1), 200);
    return () => clearInterval(timer);
  }, []);
  if (paused) return <strong>Paused</strong>;
  return deadline === null ? null : <strong aria-label="Time remaining">{Math.max(0, Math.ceil((deadline - Date.now() - offset) / 1000))}s</strong>;
}

function Scores({ state }: { state: GameState }) {
  return <div className="scores">{state.players.map(player => <div key={player.id} className={state.game?.control === player.id ? 'score active' : 'score'}>
    <strong>{player.name}</strong><span>${player.score.toLocaleString()}</span>
    {state.game?.control === player.id && <small>Control</small>}
    {state.game?.responder === player.id && <small>Answering</small>}
  </div>)}</div>;
}

function BoardView({ game, select }: { game: PublicGame; select?: (id: string) => void }) {
  return <div className="board" style={{ gridTemplateColumns: `repeat(${game.categories.length}, minmax(100px, 1fr))` }}>
    {game.categories.map((category, i) => <div className="board-column" key={i}>
      <div className="category">{category.name}</div>
      {category.clues.map(clue => <button key={clue.id} className="cell" disabled={clue.used || !select || game.phase !== 'board' || game.paused}
        onClick={() => select?.(clue.id)} aria-label={`${category.name}, ${clue.value} dollars${clue.used ? ', played' : ''}`}>
        {clue.used ? '' : `$${clue.value}`}
      </button>)}
    </div>)}
  </div>;
}

function GameView({ state, offset, select }: { state: GameState; offset: number; select?: (id: string) => void }) {
  const game = state.game;
  if (!game) return <><h2>Waiting for the host to start</h2><Scores state={state} /></>;
  const playerName = (id: string | null) => state.players.find(player => player.id === id)?.name ?? 'Unknown';
  return <>
    <div className="row between"><h2>Round {game.roundIndex + 1}</h2><Clock deadline={game.deadline} paused={game.paused} offset={offset} /></div>
    <Scores state={state} />
    {game.phase === 'board' && <BoardView game={game} select={select} />}
    {game.phase === 'daily-wager' && <div className="clue"><h2>Daily Double</h2><p>{playerName(game.control)} is wagering.</p></div>}
    {game.clue && <div className="clue">
      {game.dailyDouble && <h2>Daily Double</h2>}
      {game.clue.category && <h2>Tiebreaker: {game.clue.category}</h2>}
      <p>{game.clue.text}</p><MediaView media={game.clue.media} />
    </div>}
    {game.final && <div className="clue">
      <h2>Final: {game.final.category}</h2>
      {'text' in game.final && <><p>{game.final.text}</p><MediaView media={game.final.media ?? []} /></>}
      {game.finalReveals.map(entry => <p key={entry.playerId}>{playerName(entry.playerId)}: {entry.response ?? '(no response)'} — wager ${entry.wager}</p>)}
    </div>}
    {game.phase === 'tiebreak-ready' && <div className="clue"><h2>Tiebreaker</h2><p>Waiting for the next clue.</p></div>}
    {game.phase === 'complete' && <div className="clue"><h2>Game over</h2><p>{game.winner ? `${playerName(game.winner)} wins!` : 'No winner.'}</p></div>}
  </>;
}

export function LiveScreen({ id, token, leave }: { id: string; token: string; leave: () => void }) {
  const { state, status, offset } = useLive(id, token);
  const [error, setError] = useState('');
  const [control, setControl] = useState('');
  const [value, setValue] = useState('');
  const [response, setResponse] = useState('');
  const [extraClue, setExtraClue] = useState<FinalClue>({ category: '', text: '', media: [], answer: '' });
  const [showExtra, setShowExtra] = useState(false);
  useEffect(() => {
    setValue('');
    setResponse('');
  }, [state?.game?.phase, state?.game?.clue?.text]);
  async function command(action: string, data: Record<string, unknown> = {}) {
    setError('');
    try { await api(`/games/${id}/command`, 'POST', { action, data }, token); }
    catch (error) { setError(message(error)); }
  }
  async function start() {
    setError('');
    try { await api(`/games/${id}/start`, 'POST', { control: control || state?.players[0]?.id }, token); }
    catch (error) { setError(message(error)); }
  }
  if (!state) return <main className="page"><p>{status}</p><button onClick={leave}>Back</button></main>;
  const game = state.game;
  const host = state.role === 'host' ? state : null;
  const player = state.role === 'player' ? state : null;
  const connected = status === 'Connected';
  const origin = location.origin;
  const playerLink = host ? `${origin}/game/${id}/play#token=${host.joinToken}` : '';
  const displayLink = host ? `${origin}/game/${id}/display#token=${host.displayToken}` : '';
  const nextFinalId = host?.private?.finalOrder.find(id => host.private?.finalEntries.some(entry => entry.playerId === id && !entry.judged));
  const finalEntry = host?.private?.finalEntries.find(entry => entry.playerId === nextFinalId);
  const byId = (playerId: string) => state.players.find(item => item.id === playerId)?.name ?? 'Unknown';
  const lowest = Math.min(...state.players.map(item => item.score));
  const eligible = state.players.filter(item => item.score === lowest);
  const nextControl = eligible.some(item => item.id === control) ? control : eligible[0]?.id ?? '';
  return <main className={state.role === 'display' ? 'page display-page' : 'page'}>
    {state.role !== 'display' && <header className="row between">
      <div><h1>Trivium</h1><p>{state.role === 'host' ? 'Host controls' : 'Player'} · {status}</p></div>
      <button className="secondary" onClick={leave}>Leave</button>
    </header>}
    {state.role === 'display' && <div className="display-status">{status !== 'Connected' && status}</div>}
    {error && <p className="error" role="alert">{error}</p>}
    {host && <section className="panel stack">
      <h2>Share this game</h2>
      <label>Player invitation <input readOnly value={playerLink} onFocus={e => e.currentTarget.select()} /></label>
      <label>Display link <input readOnly value={displayLink} onFocus={e => e.currentTarget.select()} /></label>
      <p>Open the display in a separate window for screen sharing. Keep this host page private.</p>
      <a className="button secondary" href={displayLink} target="_blank" rel="noopener noreferrer">Open display</a>
      {!state.started && <>
        <p>{state.players.length} / {state.maxPlayers} players joined</p>
        <label>First player in control <select value={control || state.players[0]?.id || ''} onChange={e => setControl(e.target.value)}>
          {state.players.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <button disabled={!connected || !state.players.length} onClick={start}>Start game</button>
      </>}
    </section>}
    <section className="game-screen"><GameView state={state} offset={offset} select={host && connected ? clueId => void command('select', { id: clueId }) : undefined} /></section>
    {host && game && <section className="panel stack">
      <h2>Host controls</h2>
      <p>Judge both correctness and question phrasing. In the first round, you may prompt a player to rephrase.</p>
      <div className="row">
        {game.paused ? <button disabled={!connected} onClick={() => void command('resume')}>Resume</button>
          : <button disabled={!connected || game.phase === 'complete'} onClick={() => void command('pause')}>Pause</button>}
        <span>Phase: {game.phase}</span>
      </div>
      {game.deadline !== null && <button className="secondary" disabled={!connected || game.paused} onClick={() => void command('skip-timer')}>End timer now</button>}
      {game.phase === 'board' && game.categories.every(category => category.clues.every(clue => clue.used)) && <>
        <label>Lowest-scoring player to start the next round <select value={nextControl} onChange={e => setControl(e.target.value)}>
          {eligible.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <button disabled={!connected || game.paused} onClick={() => void command('advance', { control: nextControl })}>Finish round</button>
      </>}
      {game.phase === 'reading' && <button disabled={!connected || game.paused} onClick={() => void command('open')}>
        {game.dailyDouble ? 'Start response timer' : 'Open buzzing'}
      </button>}
      {host.private?.answer && <p><strong>Correct response (private):</strong> {host.private.answer}</p>}
      {game.phase === 'answering' && <>
        <p>{game.responder ? `${byId(game.responder)} is answering.` : ''}</p>
        {host.private?.response && <p>Typed response: {host.private.response}</p>}
        {!host.private?.responseReceived && <button disabled={!connected || game.paused} onClick={() => void command('spoken', { playerId: game.responder })}>Spoken response received</button>}
        <div className="row">
          <button disabled={!connected || game.paused} onClick={() => void command('rule', { correct: true })}>Correct</button>
          <button className="danger" disabled={!connected || game.paused} onClick={() => void command('rule', { correct: false })}>Incorrect</button>
        </div>
      </>}
      {game.phase === 'final-wager' && <>
        <p>{host.private?.finalEntries.length ?? 0} wagers received. Players without a wager will not participate.</p>
        <button disabled={!connected || game.paused} onClick={() => void command('final-reveal')}>Lock wagers and reveal Final</button>
      </>}
      {game.phase === 'final-response' && <button disabled={!connected || game.paused} onClick={() => void command('final-close')}>Close responses when all are submitted</button>}
      {game.phase === 'final-judging' && finalEntry && <>
        <p>Correct response (private): {host.private?.finalAnswer}</p>
        <p>{byId(finalEntry.playerId)}: {finalEntry.response ?? '(no response)'} — wager ${finalEntry.wager}</p>
        <div className="row">
          <button disabled={!connected || game.paused || finalEntry.response === null} onClick={() => void command('final-judge', { playerId: finalEntry.playerId, correct: true })}>Correct and reveal</button>
          <button className="danger" disabled={!connected || game.paused} onClick={() => void command('final-judge', { playerId: finalEntry.playerId, correct: false })}>Incorrect and reveal</button>
        </div>
      </>}
      {game.phase === 'tiebreak-ready' && <>
        <button disabled={!connected || game.paused} onClick={() => void command('tiebreak')}>Show next tiebreaker</button>
        <button className="secondary" onClick={() => setShowExtra(!showExtra)}>Add another tiebreaker</button>
        {showExtra && <div className="stack">
          <label>Category <input value={extraClue.category} onChange={e => setExtraClue({ ...extraClue, category: e.target.value })} /></label>
          <label>Clue <textarea value={extraClue.text} onChange={e => setExtraClue({ ...extraClue, text: e.target.value })} /></label>
          <label>Correct response <input value={extraClue.answer} onChange={e => setExtraClue({ ...extraClue, answer: e.target.value })} /></label>
          <button onClick={() => void command('add-tiebreaker', { clue: extraClue })}>Add clue</button>
        </div>}
      </>}
    </section>}
    {player && <section className="panel">
      <details>
        <summary>Private reconnect link</summary>
        <p>Save this link to reclaim your player if this tab is lost. Anyone with it can act as you.</p>
        <input aria-label="Private reconnect link" readOnly value={`${origin}/game/${id}/play#resume=${token}`} onFocus={e => e.currentTarget.select()} />
      </details>
    </section>}
    {player && game && <section className="panel stack">
      <h2>Your controls</h2>
      {['reading', 'buzzing'].includes(game.phase) && !game.dailyDouble &&
        <button className="buzzer" disabled={!connected || game.paused} onClick={() => void command('buzz')}>Buzz!</button>}
      {game.phase === 'daily-wager' && game.control === player.playerId && <form onSubmit={e => { e.preventDefault(); void command('wager', { value: Number(value) }); }}>
        <label>Daily Double wager ($5–${Math.max(state.players.find(item => item.id === player.playerId)?.score ?? 0, ...game.categories.flatMap(category => category.clues.map(clue => clue.value)))})
          <input type="number" min="5" max={Math.max(state.players.find(item => item.id === player.playerId)?.score ?? 0, ...game.categories.flatMap(category => category.clues.map(clue => clue.value)))} required value={value} onChange={e => setValue(e.target.value)} /></label>
        <button disabled={!connected || game.paused}>Submit wager</button>
      </form>}
      {game.phase === 'answering' && game.responder === player.playerId && !player.responseReceived && <form onSubmit={e => { e.preventDefault(); void command('response', { response }); }}>
        <p>Respond in the form of a question. Answer aloud in your call, or enter a response below.</p>
        <label>Typed response <input required value={response} onChange={e => setResponse(e.target.value)} /></label>
        <button disabled={!connected || game.paused}>Submit response</button>
      </form>}
      {game.phase === 'answering' && game.responder === player.playerId && player.responseReceived && <p>Response received; waiting for the host.</p>}
      {game.phase === 'final-wager' && state.players.some(item => item.id === player.playerId && item.score > 0) && !player.submittedWager && <form onSubmit={e => { e.preventDefault(); void command('final-wager', { value: Number(value) }); }}>
        <label>Private Final wager <input type="number" min="0" max={state.players.find(item => item.id === player.playerId)?.score} required value={value} onChange={e => setValue(e.target.value)} /></label>
        <button disabled={!connected || game.paused}>Lock wager</button>
      </form>}
      {game.phase === 'final-response' && player.submittedWager && !player.submittedResponse && <form onSubmit={e => { e.preventDefault(); void command('final-response', { response }); }}>
        <p>Respond in the form of a question.</p>
        <label>Private Final response <input required value={response} onChange={e => setResponse(e.target.value)} /></label>
        <button disabled={!connected || game.paused}>Lock response</button>
      </form>}
      {player.submittedWager && game.phase === 'final-wager' && <p>Wager locked.</p>}
      {player.submittedResponse && game.phase === 'final-response' && <p>Response locked.</p>}
    </section>}
  </main>;
}
