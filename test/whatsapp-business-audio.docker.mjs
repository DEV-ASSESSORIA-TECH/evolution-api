import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

assert.equal(new URL(process.env.WA_BUSINESS_URL).hostname, 'wapit', 'Run only against the local Wapit simulator');
const instance = process.env.META_AUDIO_TEST_INSTANCE;
const number = process.env.META_AUDIO_TEST_NUMBER;
assert.ok(instance && number, 'Set META_AUDIO_TEST_INSTANCE and META_AUDIO_TEST_NUMBER');
const directory = mkdtempSync(join(tmpdir(), 'meta-voice-'));
const endpoint = 'http://127.0.0.1:8080/message/';

async function send(route, data, status = 201) {
  const response = await fetch(endpoint + route + '/' + encodeURIComponent(instance), {
    method: 'POST',
    headers: { apikey: process.env.AUTHENTICATION_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ number, ...data }),
  });
  const result = await response.json();
  assert.equal(response.status, status, route + ': unexpected HTTP status');
  return result;
}

try {
  const media = {};
  for (const [name, codec] of [
    ['opus', 'libopus'],
    ['vorbis', 'libvorbis'],
  ]) {
    const path = join(directory, name + '.ogg');
    execFileSync('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=600:duration=0.25',
      '-ar',
      '48000',
      '-ac',
      '1',
      '-c:a',
      codec,
      path,
    ]);
    media[name] = readFileSync(path);
  }
  const voice = await send('sendWhatsAppAudio', { audio: media.opus.toString('base64') });
  assert.equal(voice.message.audioMessage.voice, true);
  assert.equal(voice.message.audioMessage.mimetype, 'audio/ogg; codecs=opus');
  assert.match(voice.message.audioMessage.fileName, /\.ogg$/);
  const quoted = await send('sendWhatsAppAudio', {
    audio: media.opus.toString('base64'),
    quoted: { key: { id: voice.key.id } },
  });
  assert.equal(quoted.message.audioMessage.voice, true);
  assert.equal(quoted.message.contextInfo.stanzaId, voice.key.id);

  const form = new FormData();
  form.set('number', number);
  form.set('file', new Blob([media.opus], { type: 'application/octet-stream' }), 'recording.bin');
  const response = await fetch(endpoint + 'sendWhatsAppAudio/' + encodeURIComponent(instance), {
    method: 'POST',
    headers: { apikey: process.env.AUTHENTICATION_API_KEY },
    body: form,
  });
  const multipart = await response.json();
  assert.equal(response.status, 201, 'Multipart voice upload');
  assert.equal(multipart.message.audioMessage.voice, true);
  assert.equal(multipart.message.audioMessage.mimetype, 'audio/ogg; codecs=opus');

  const ordinary = await send('sendMedia', {
    mediatype: 'audio',
    mimetype: 'audio/ogg; codecs=opus',
    fileName: 'attachment.ogg',
    media: media.opus.toString('base64'),
  });
  assert.equal(ordinary.message.audioMessage.voice, undefined);
  await send('sendWhatsAppAudio', { audio: media.vorbis.toString('base64') }, 400);
  await send('sendWhatsAppAudio', { audio: media.opus.subarray(0, 30).toString('base64') }, 400);
  console.log('PASS: base64 voice, quoted voice, multipart voice, ordinary media, rejected Vorbis and truncated Ogg');
} finally {
  rmSync(directory, { recursive: true });
}
