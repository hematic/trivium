import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseBoard, youtubeEmbed } from './schema.js';

test('accepts combined clue media and validates provider URLs', () => {
  const parsed = parseBoard({ rounds: [{ categories: [{ name: 'Media', clues: [{
    id: 'one', value: 200, text: 'Question', answer: 'Answer', dailyDouble: false,
    media: [
      { kind: 'image', url: 'https://example.test/image.png' },
      { kind: 'audio', url: 'https://example.test/sound.mp3' },
      { kind: 'video', url: 'https://example.test/video.mp4' },
      { kind: 'youtube', url: 'https://youtu.be/abcdefghijk' },
    ],
  }] }] }] });
  assert.equal(parsed.rounds[0]?.categories[0]?.clues[0]?.media.length, 4);
  assert.equal(youtubeEmbed('https://www.youtube.com/watch?v=abcdefghijk'), 'https://www.youtube-nocookie.com/embed/abcdefghijk');
  assert.equal(youtubeEmbed('https://youtube.com.evil.test/watch?v=abcdefghijk'), null);
  assert.equal(youtubeEmbed('javascript:alert(1)'), null);
  assert.throws(() => parseBoard({ rounds: [{ categories: [{ name: 'Bad', clues: [{
    id: 'one', value: 200, text: '', answer: 'Answer', dailyDouble: false, media: [{ kind: 'image', url: 'javascript:alert(1)' }],
  }] }] }] }));
});

test('rejects duplicate clue identifiers and incomplete clues', () => {
  const clue = { id: 'same', value: 200, text: 'Question', answer: 'Answer', dailyDouble: false, media: [] };
  assert.throws(() => parseBoard({ rounds: [{ categories: [{ name: 'Category', clues: [clue, clue] }] }] }));
  assert.throws(() => parseBoard({ rounds: [{ categories: [{ name: 'Category', clues: [{ ...clue, text: '' }] }] }] }));
});
