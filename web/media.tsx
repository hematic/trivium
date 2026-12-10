import { useState } from 'react';
import type { Media } from '../src/game/engine.js';
import { youtubeEmbed } from '../src/game/schema.js';

export function MediaView({ media }: { media: Media[] }) {
  const [failed, setFailed] = useState<string[]>([]);
  return <div className="media">
    {media.map((item, index) => {
      const key = `${index}-${item.url}`;
      if (failed.includes(key)) return <p role="alert" key={key}>Could not load {item.kind}: {item.url}</p>;
      const fail = () => setFailed(previous => [...previous, key]);
      if (item.kind === 'image') return <img key={key} src={item.url} alt="Clue media" onError={fail} />;
      if (item.kind === 'audio') return <audio key={key} controls preload="none" src={item.url} onError={fail}>Audio is not supported.</audio>;
      if (item.kind === 'video') return <video key={key} controls preload="none" src={item.url} onError={fail}>Video is not supported.</video>;
      const url = youtubeEmbed(item.url);
      return url
        ? <iframe key={key} title="YouTube clue" src={url} allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
        : <p key={key} role="alert">Unsupported YouTube URL</p>;
    })}
  </div>;
}

export function MediaEditor({ value, onChange }: { value: Media[]; onChange: (value: Media[]) => void }) {
  function update(index: number, patch: Partial<Media>) {
    onChange(value.map((item, i) => i === index ? { ...item, ...patch } : item));
  }
  return <div className="media-editor">
    {value.map((item, index) => <div className="row" key={index}>
      <label>Media type <select value={item.kind} onChange={event => update(index, { kind: event.target.value as Media['kind'] })}>
        <option value="image">Image</option><option value="audio">Audio</option><option value="video">Video</option><option value="youtube">YouTube</option>
      </select></label>
      <label>URL <input type="url" value={item.url} onChange={event => update(index, { url: event.target.value })} /></label>
      <button type="button" className="secondary" onClick={() => onChange(value.filter((_, i) => i !== index))}>Remove media</button>
    </div>)}
    <button type="button" className="secondary" onClick={() => onChange([...value, { kind: 'image', url: '' }])}>Add media URL</button>
    {value.some(item => item.url) && <details><summary>Preview media</summary><MediaView media={value.filter(item => item.url)} /></details>}
  </div>;
}
