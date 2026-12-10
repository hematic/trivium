import { z } from 'zod';
import type { Board } from './engine.js';

const shortText = z.string().trim().min(1).max(200);
const bodyText = z.string().trim().max(10000);

export function youtubeEmbed(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
    let id: string | null = null;
    if (parsed.hostname === 'youtu.be') id = parsed.pathname.slice(1);
    if (parsed.hostname === 'www.youtube.com' || parsed.hostname === 'youtube.com') {
      if (parsed.pathname === '/watch') id = parsed.searchParams.get('v');
      else if (parsed.pathname.startsWith('/embed/')) id = parsed.pathname.slice(7);
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
  } catch {
    return null;
  }
}

const media = z.object({
  kind: z.enum(['image', 'audio', 'video', 'youtube']),
  url: z.string().max(2048).refine(value => {
    try {
      const url = new URL(value);
      return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Media URLs must be HTTP(S) URLs without credentials'),
}).strict().refine(value => value.kind !== 'youtube' || youtubeEmbed(value.url) !== null, 'Unsupported YouTube URL');

const clue = z.object({
  id: shortText,
  value: z.number().int().min(5).max(100000000),
  text: bodyText,
  media: z.array(media).max(10),
  answer: shortText,
  dailyDouble: z.boolean(),
}).strict().refine(value => value.text.length > 0 || value.media.length > 0, 'Clue needs text or media');

export const finalClueSchema = z.object({
  category: shortText,
  text: bodyText,
  media: z.array(media).max(10),
  answer: shortText,
}).strict().refine(value => value.text.length > 0 || value.media.length > 0, 'Clue needs text or media');

export const boardSchema = z.object({
  rounds: z.array(z.object({
    categories: z.array(z.object({
      name: shortText,
      clues: z.array(clue).min(1).max(20),
    }).strict()).min(1).max(20),
  }).strict()).min(1).max(10),
  final: finalClueSchema.optional(),
  tiebreakers: z.array(finalClueSchema).max(50).optional(),
}).strict().superRefine((board, context) => {
  const ids = board.rounds.flatMap(round => round.categories.flatMap(category => category.clues.map(item => item.id)));
  if (new Set(ids).size !== ids.length) {
    context.addIssue({ code: 'custom', message: 'Clue IDs must be unique' });
  }
});

export function parseBoard(value: unknown): Board {
  const parsed = boardSchema.parse(value);
  return {
    rounds: parsed.rounds,
    ...(parsed.final ? { final: parsed.final } : {}),
    ...(parsed.tiebreakers ? { tiebreakers: parsed.tiebreakers } : {}),
  };
}
