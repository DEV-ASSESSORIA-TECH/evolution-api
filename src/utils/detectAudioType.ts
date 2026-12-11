export type AudioType = { mimetype: string; extension: string };

const MPEG: AudioType = { mimetype: 'audio/mpeg', extension: 'mp3' };

// Ogg page header: 'OggS', version, header type, granule (8), serial (4), sequence (4), CRC (4), segment count.
const OGG_PAGE_HEADER_SIZE = 27;

/**
 * Whether an Ogg stream carries Opus: the first page of an Ogg/Opus stream holds only the
 * identification header, which starts with the 'OpusHead' magic right after the segment table.
 */
function isOggOpus(buffer: Buffer): boolean {
  if (buffer.length < OGG_PAGE_HEADER_SIZE || buffer[4] !== 0 || !(buffer[5] & 2)) return false;
  const segments = buffer[26];
  const start = OGG_PAGE_HEADER_SIZE + segments;
  if (!segments || buffer.length < start) return false;

  let packetLength = 0;
  let complete = false;
  let pageLength = 0;
  for (let index = 0; index < segments; index++) {
    const size = buffer[OGG_PAGE_HEADER_SIZE + index];
    pageLength += size;
    if (!complete) {
      packetLength += size;
      complete = size < 255;
    }
  }
  if (!complete || packetLength < 19 || buffer.length < start + pageLength) return false;
  if (buffer.toString('latin1', start, start + 8) !== 'OpusHead') return false;
  const version = buffer[start + 8];
  const channels = buffer[start + 9];
  const mapping = buffer[start + 18];
  if (!version || version > 15 || !channels) return false;
  return mapping === 0 ? channels <= 2 && packetLength === 19 : packetLength >= 21 + channels;
}

// An identified Ogg stream must contain a complete Opus identification packet.
// Unknown non-Ogg content retains the previous MPEG fallback.
export function detectAudioType(buffer: Buffer): AudioType | null {
  if (!buffer || buffer.length < 4) return MPEG;

  if (buffer.toString('latin1', 0, 4) === 'OggS') {
    return isOggOpus(buffer) ? { mimetype: 'audio/ogg; codecs=opus', extension: 'ogg' } : null;
  }

  if (buffer.toString('latin1', 0, 5) === '#!AMR') {
    return { mimetype: 'audio/amr', extension: 'amr' };
  }

  if (buffer.length >= 8 && buffer.toString('latin1', 4, 8) === 'ftyp') {
    return { mimetype: 'audio/mp4', extension: 'm4a' };
  }

  if (buffer.toString('latin1', 0, 3) === 'ID3') return MPEG;

  // ADTS (raw AAC): 12-bit sync word plus layer bits 00; MPEG audio frames use layer bits != 00.
  if (buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0) {
    return { mimetype: 'audio/aac', extension: 'aac' };
  }

  return MPEG;
}
