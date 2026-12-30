// Run: npm run test:meta-audio
// Importing the service needs a generated Prisma client (npm run db:generate).
import '../src/api/server.module';

import { BusinessStartupService } from '../src/api/integrations/channel/meta/whatsapp.business.service';
import { detectAudioType } from '../src/utils/detectAudioType';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Synthetic headers only: enough bytes for the magic numbers, no real audio.
// First Ogg page: 27-byte header ending in the segment count, a one-entry segment table, then the codec header.
const oggPage = (packet: Buffer) =>
  Buffer.concat([
    Buffer.from('OggS', 'latin1'),
    Buffer.from([0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, packet.length]),
    packet,
    Buffer.alloc(32),
  ]);
const opusHead = Buffer.concat([Buffer.from('OpusHead', 'latin1'), Buffer.from([1, 1]), Buffer.alloc(9)]);
const oggOpus = oggPage(opusHead);
const oggVorbis = oggPage(Buffer.concat([Buffer.from([1]), Buffer.from('vorbis', 'latin1'), Buffer.alloc(23)]));
const mp3Id3 = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([4, 0, 0, 0, 0, 0, 0]), Buffer.alloc(32)]);
const mp3Frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(32)]);
const aacAdts = Buffer.concat([Buffer.from([0xff, 0xf1, 0x50, 0x80]), Buffer.alloc(32)]);
const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A ', 'latin1'), Buffer.alloc(32)]);
const amr = Buffer.concat([Buffer.from('#!AMR\n', 'latin1'), Buffer.alloc(32)]);

function fakeService() {
  const uploads: any[] = [];
  const self = {
    configService: { get: () => ({}) },
    logger: { verbose: () => undefined },
    getIdMedia: async (media: any) => {
      uploads.push({ ...media });
      return 'media-id';
    },
  };
  return { self, uploads };
}

describe('BusinessStartupService.processAudio (base64, no audio converter)', () => {
  it('uploads Ogg/Opus voice notes as audio/ogg with the opus codec, not audio/mpeg', async () => {
    const { self, uploads } = fakeService();
    const result = await BusinessStartupService.prototype.processAudio.call(
      self,
      oggOpus.toString('base64'),
      '+55 11 90000-0000',
      undefined,
    );

    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].mimetype, 'audio/ogg; codecs=opus');
    assert.match(uploads[0].fileName, /\.ogg$/);
    assert.equal(result.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(result.id, 'media-id');
  });

  it('rejects non-Opus or truncated Ogg before uploading', async () => {
    for (const data of [oggVorbis, oggOpus.subarray(0, 30), Buffer.from('OggS')]) {
      const { self, uploads } = fakeService();
      await assert.rejects(
        BusinessStartupService.prototype.processAudio.call(self, data.toString('base64'), '5511900000000', undefined),
      );
      assert.equal(uploads.length, 0);
    }
  });

  it('keeps MP3 uploads as audio/mpeg', async () => {
    const { self, uploads } = fakeService();
    const result = await BusinessStartupService.prototype.processAudio.call(
      self,
      mp3Id3.toString('base64'),
      '5511900000000',
      undefined,
    );

    assert.equal(uploads[0].mimetype, 'audio/mpeg');
    assert.match(uploads[0].fileName, /\.mp3$/);
    assert.equal(result.mimetype, 'audio/mpeg');
  });
});

describe('detectAudioType', () => {
  it('recognises the containers accepted by the Cloud API', () => {
    assert.deepEqual(detectAudioType(oggOpus), { mimetype: 'audio/ogg; codecs=opus', extension: 'ogg' });
    assert.deepEqual(detectAudioType(mp3Id3), { mimetype: 'audio/mpeg', extension: 'mp3' });
    assert.deepEqual(detectAudioType(mp3Frame), { mimetype: 'audio/mpeg', extension: 'mp3' });
    assert.deepEqual(detectAudioType(aacAdts), { mimetype: 'audio/aac', extension: 'aac' });
    assert.deepEqual(detectAudioType(m4a), { mimetype: 'audio/mp4', extension: 'm4a' });
    assert.deepEqual(detectAudioType(amr), { mimetype: 'audio/amr', extension: 'amr' });
  });

  it('only treats Ogg as supported when the first page carries OpusHead', () => {
    assert.equal(detectAudioType(oggVorbis), null);
    assert.equal(detectAudioType(oggOpus.subarray(0, 30)), null);
  });

  it('falls back to audio/mpeg for unknown or empty input', () => {
    assert.deepEqual(detectAudioType(Buffer.from('hello world')), { mimetype: 'audio/mpeg', extension: 'mp3' });
    assert.deepEqual(detectAudioType(Buffer.alloc(0)), { mimetype: 'audio/mpeg', extension: 'mp3' });
  });
});

describe('Meta voice-note payloads', () => {
  function service() {
    const result: any = Object.create(BusinessStartupService.prototype);
    result.logger = { verbose() {}, error() {}, log() {}, warn() {} };
    result.configService = { get: () => ({ API_URL: 'https://converter.invalid' }) };
    result.getIdMedia = async () => 'media-id';
    result.sent = [];
    result.post = async (payload: unknown) => {
      result.sent.push(payload);
      throw new Error('Stop before network');
    };
    return result;
  }

  it('sends verified Opus with voice:true and keeps quoted replies', async () => {
    const instance = service();
    await assert.rejects(
      instance.audioWhatsapp({
        number: '5511900000000',
        audio: oggOpus.toString('base64'),
        quoted: { key: { id: 'quoted-id' } },
      }),
    );
    assert.deepEqual(instance.sent[0].audio, { id: 'media-id', voice: true });
    assert.deepEqual(instance.sent[0].context, { message_id: 'quoted-id' });
  });

  it('valid Opus bypasses a configured MP3 converter and supports multipart buffers', async () => {
    const instance = service();
    let uploaded: any;
    instance.getIdMedia = async (media: any, multipart: boolean) => {
      uploaded = { media, multipart };
      return 'media-id';
    };
    const file = { buffer: oggOpus, originalname: 'recording.webm', mimetype: 'application/octet-stream' };
    const result = await instance.processAudio('', '5511900000000', file);
    assert.equal(result.voice, true);
    assert.equal(uploaded.multipart, true);
    assert.equal(uploaded.media.mimetype, 'audio/ogg; codecs=opus');
    assert.equal(uploaded.media.media.mimetype, 'audio/ogg; codecs=opus');
    assert.match(uploaded.media.media.originalname, /\.ogg$/);
  });

  it('sendMedia remains an ordinary audio message', async () => {
    const instance = service();
    await assert.rejects(
      instance.mediaMessage({
        number: '5511900000000',
        media: oggOpus.toString('base64'),
        mediatype: 'audio',
        mimetype: 'audio/ogg',
        fileName: 'recording.ogg',
      }),
    );
    assert.deepEqual(instance.sent[0].audio, { id: 'media-id' });
  });

  it('MP3 keeps its previous ordinary-audio behavior', async () => {
    const instance = service();
    instance.configService = { get: () => ({}) };
    await assert.rejects(instance.audioWhatsapp({ number: '5511900000000', audio: mp3Id3.toString('base64') }));
    assert.deepEqual(instance.sent[0].audio, { id: 'media-id' });
  });

  it('accepts list rows without a description', async () => {
    const instance = service();
    const rows = [
      { title: 'One', rowId: 'one' },
      { title: 'Two', rowId: 'two', description: 'Second' },
    ];
    await assert.rejects(
      instance.listMessage({ number: '5511900000000', title: 'Menu', sections: [{ title: 'Options', rows }] }),
    );
    const sent = JSON.parse(JSON.stringify(instance.sent[0].interactive.action.sections[0].rows));
    assert.deepEqual(sent, [
      { title: 'One', id: 'one' },
      { title: 'Two', id: 'two', description: 'Second' },
    ]);
  });

  it('sends a footer only when the list defines one', async () => {
    const sections = [{ title: 'Options', rows: [{ title: 'One', rowId: 'one' }] }];
    for (const footerText of [undefined, 'Footer']) {
      const instance = service();
      await assert.rejects(instance.listMessage({ number: '5511900000000', title: 'Menu', footerText, sections }));
      const sent = JSON.parse(JSON.stringify(instance.sent[0].interactive));
      assert.deepEqual(sent.footer, footerText && { text: footerText });
      assert.equal(sent.header.text, 'Menu');
    }
  });
});
