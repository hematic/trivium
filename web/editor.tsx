import { useState } from 'react';
import type { Board, FinalClue } from '../src/game/engine.js';
import { newBoard } from '../src/game/template.js';
import { MediaEditor } from './media.js';

const blankFinal = (): FinalClue => ({ category: '', text: '', media: [], answer: '' });

function FinalEditor({ value, onChange }: { value: FinalClue; onChange: (value: FinalClue) => void }) {
  return <div className="stack">
    <label>Category <input value={value.category} onChange={e => onChange({ ...value, category: e.target.value })} /></label>
    <label>Clue text <textarea value={value.text} onChange={e => onChange({ ...value, text: e.target.value })} /></label>
    <MediaEditor value={value.media} onChange={media => onChange({ ...value, media })} />
    <label>Correct response (private) <input value={value.answer} onChange={e => onChange({ ...value, answer: e.target.value })} /></label>
  </div>;
}

export function Editor({ initial, save, cancel }: {
  initial?: { id: string; name: string; data: Board };
  save: (id: string | null, name: string, board: Board) => Promise<void>;
  cancel: () => void;
}) {
  const [rounds, setRounds] = useState(2);
  const [categories, setCategories] = useState(6);
  const [rows, setRows] = useState(5);
  const [name, setName] = useState(initial?.name ?? '');
  const [board, setBoard] = useState<Board | null>(initial?.data ?? null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  function edit(fn: (copy: Board) => void) {
    setBoard(previous => {
      if (!previous) return previous;
      const copy = structuredClone(previous);
      fn(copy);
      return copy;
    });
  }
  return <section className="panel">
    <div className="row between"><h2>{initial ? 'Edit board' : 'Create board'}</h2><button className="secondary" onClick={cancel}>Back</button></div>
    {!board ? <form onSubmit={event => {
      event.preventDefault();
      if (![rounds, categories, rows].every(value => Number.isInteger(value) && value >= 1) ||
          rounds > 10 || categories > 20 || rows > 20) {
        setError('Choose 1–10 rounds and 1–20 categories and clues.');
        return;
      }
      setError('');
      setBoard(newBoard(rounds, categories, rows));
    }} className="stack">
      <p>Choose the size of each round. You can edit values and Daily Double positions after creating the grid.</p>
      <label>Rounds <input type="number" min="1" max="10" value={rounds} onChange={e => setRounds(Number(e.target.value))} /></label>
      <label>Categories per round <input type="number" min="1" max="20" value={categories} onChange={e => setCategories(Number(e.target.value))} /></label>
      <label>Clues per category <input type="number" min="1" max="20" value={rows} onChange={e => setRows(Number(e.target.value))} /></label>
      <button>Create grid</button>
    </form> : <form onSubmit={event => {
      event.preventDefault();
      setError('');
      setSaving(true);
      save(initial?.id ?? null, name, board).catch(reason => setError(reason instanceof Error ? reason.message : String(reason))).finally(() => setSaving(false));
    }} className="stack">
      <label>Board name <input required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
      <p>Enter each clue and its correct response. A clue can use text, media or both; Daily Double positions stay private.</p>
      {board.rounds.map((round, r) => <section key={r} className="editor-round">
        <h3>Round {r + 1}</h3>
        {round.categories.map((category, c) => <details key={c}>
          <summary>{category.name || `Category ${c + 1}`} ({category.clues.length} clues)</summary>
          <label>Category name <input value={category.name} onChange={e => edit(copy => { copy.rounds[r]!.categories[c]!.name = e.target.value; })} /></label>
          {category.clues.map((clue, q) => <div key={clue.id} className="editor-clue stack">
            <h4>Clue {q + 1}</h4>
            <label>Value <input type="number" value={clue.value} onChange={e => edit(copy => { copy.rounds[r]!.categories[c]!.clues[q]!.value = Number(e.target.value); })} /></label>
            <label>Clue text <textarea value={clue.text} onChange={e => edit(copy => { copy.rounds[r]!.categories[c]!.clues[q]!.text = e.target.value; })} /></label>
            <MediaEditor value={clue.media} onChange={media => edit(copy => { copy.rounds[r]!.categories[c]!.clues[q]!.media = media; })} />
            <label>Correct response (private) <input value={clue.answer} onChange={e => edit(copy => { copy.rounds[r]!.categories[c]!.clues[q]!.answer = e.target.value; })} /></label>
            <label className="check"><input type="checkbox" checked={clue.dailyDouble} onChange={e => edit(copy => { copy.rounds[r]!.categories[c]!.clues[q]!.dailyDouble = e.target.checked; })} /> Daily Double</label>
          </div>)}
        </details>)}
      </section>)}
      <section>
        <label className="check"><input type="checkbox" checked={!!board.final} onChange={e => edit(copy => {
          if (e.target.checked) copy.final = blankFinal(); else delete copy.final;
        })} /> Play a Final round</label>
        {board.final && <FinalEditor value={board.final} onChange={value => edit(copy => { copy.final = value; })} />}
      </section>
      <section>
        <h3>Tiebreaker clues</h3>
        {(board.tiebreakers ?? []).map((clue, i) => <details key={i}>
          <summary>{clue.category || `Tiebreaker ${i + 1}`}</summary>
          <FinalEditor value={clue} onChange={value => edit(copy => { copy.tiebreakers![i] = value; })} />
          <button type="button" className="secondary" onClick={() => edit(copy => { copy.tiebreakers!.splice(i, 1); })}>Remove tiebreaker</button>
        </details>)}
        <button type="button" className="secondary" onClick={() => edit(copy => { (copy.tiebreakers ??= []).push(blankFinal()); })}>Add tiebreaker</button>
      </section>
      <button disabled={saving}>{saving ? 'Saving…' : 'Save board'}</button>
    </form>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}
