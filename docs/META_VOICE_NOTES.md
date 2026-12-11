# Meta voice notes

This branch is based on Evolution API 2.3.8. The base64 format detection adapts
upstream PR #2810 by KainanP (commits 872ef5cc and 73c7f73b).

POST /message/sendWhatsAppAudio/:instance sends verified Ogg/Opus buffers as
voice notes. Both base64 and multipart uploads set the correct MIME type and
filename before upload, then include audio.voice=true in the Meta request.
Valid Opus bypasses the MP3 converter because conversion would remove the voice
format. Identified malformed Ogg and non-Opus Ogg are rejected before upload.
The detector validates the first Ogg page and complete Opus identification header;
it does not replace a full media decoder. MP3, URL and converter behavior remains
compatible with the existing endpoint.

POST /message/sendMedia/:instance continues to send ordinary media, including
ordinary audio. Only microphone recordings should use the dedicated audio route.
Audio messages do not support captions. Quoted message IDs remain supported.

## Validation

Use Node.js 24, install dependencies, and generate the Prisma client before tests:

    npm ci
    DATABASE_PROVIDER=postgresql npm run db:generate
    CACHE_REDIS_ENABLED=false CACHE_LOCAL_ENABLED=false npm run test:meta-audio
    npm run build

Prisma generation does not apply migrations or connect to the database.
The Docker builder runs the audio tests after generation and before compilation.
Tests use synthetic media headers and mocked HTTP, with no Meta credentials.
The Node test runner force-exit option preserves failures without leaving imported
application timers running.

## Local Docker deployment

    docker build -t assessoria/evolution-api:2.3.8-meta-voice-notes .

Keep credentials in an external environment file. Pin the built image ID or digest
in the deployment override and keep the previous 2.3.8 image for rollback.
The runtime retains the original 2.3.8 entrypoint and database schema.
Deployment and lab configuration stay outside the Helpdesk repository.

Run the integration check inside the built container connected to Wapit:

    docker cp test/whatsapp-business-audio.docker.mjs evolution:/tmp/meta-audio-check.mjs
    docker exec -e META_AUDIO_TEST_INSTANCE=your-simulator-instance -e META_AUDIO_TEST_NUMBER=your-simulator-number evolution node /tmp/meta-audio-check.mjs

Replace evolution with the container name. The check requires WA_BUSINESS_URL to
point to the wapit hostname, uses synthetic audio, and sends messages only to the
provided simulator number. It covers base64 and multipart voice notes, quoted
replies, ordinary audio, rejected Vorbis and truncated Ogg. A real Meta account is
still required to verify the final WhatsApp client presentation.
