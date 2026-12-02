# Voice for OpenCode: dictation and read-aloud without a provider key

## Goal

Make it possible to use OpenCode from a browser or the desktop app and:

- **dictate into the prompt**, with partial text appearing while you speak;
- **hear the final answer read aloud**, on demand or automatically;
- install **language packs on the server**, so every client shares the same voices and configuration.

No OpenAI, xAI or Gemini key is required. The browser never sends audio to the model provider.

## Why this is needed

- The composer is a rich `contenteditable`; Android Gboard voice typing is unavailable there ([#57740](https://github.com/anomalyco/opencode/issues/57740)).
- The existing voice calls depend on realtime provider keys and are hidden behind an experiment.
- There is no first-party way to read assistant responses aloud.

## What this branch adds

1. **Streaming dictation**: a microphone button next to Send. Partial text replaces itself in the draft, never appends duplicates.
2. **Read aloud from the server packs**: an audio action on each assistant text part, plus auto-read when a reply finishes. The browser voice is only a fallback when no worker is configured.
3. **Voice settings**: worker URL, language, speech rate, auto-read and language packs.
4. **A local voice worker** ([opencode-voice-local](https://github.com/emanavas/opencode-voice-local)) with downloadable packs: Vosk for partials, Whisper or Hex/Parakeet for the final pass, and Piper for speech synthesis.

## Architecture

```text
Browser / desktop client
   ├─ microphone capture (AudioWorklet, PCM 16 kHz)
   ├─ WebSocket /stream        → Vosk partials (< 1 s)
   ├─ draft state update       → partial text in the prompt
   └─ stop                     → Whisper / Hex final transcription
                                    │
OpenCode server (NAS)                ▼
   ├─ opencode-voice-local (worker)
   │    ├─ /stream  : Vosk partials, buffered PCM
   │    ├─ /transcribe : Whisper base / Hex Parakeet
   │    ├─ /speak     : Piper WAV
   │    └─ /packs     : catalog, SHA-256 verified installs
   └─ language packs stored on the server
```

The UI writes the draft through the composer model, not by editing the DOM, so partial updates are atomic and do not fight the IME.

Read aloud calls `/voice/speak` sentence by sentence, so audio starts after the first sentence instead of waiting for the whole reply.

## Settings

`Settings → Voice & audio`:

| Setting | Meaning |
| --- | --- |
| Worker | Worker URL. `/voice` works out of the box when the worker is proxied next to the app. The desktop app needs the absolute URL, e.g. `https://your-server/voice`. |
| Engine | Device (browser) or server worker. |
| Language | Dictation and read-aloud locale. |
| Read replies automatically | Speak each final response once. |
| Speech rate | 0.8×, 1×, 1.2×, 1.5×. |
| Language packs | Catalog with size, license, installed state and a Download button. |

## Language packs

The worker generates its catalog from real Hugging Face metadata: the LFS oid is the SHA-256, and sidecar files are downloaded and hashed. Every install verifies size and hash before the atomic rename.

- TTS voices: `en-US`, `es-ES`, `zh-CN`, `hi-IN`, `fr-FR`, `ar-SA`, `pt-BR`, `ru-RU`, `de-DE`, `ja-JP`.
- STT models: Whisper turbo, small and base; Hex/Parakeet v3 is optional.
- Each pack includes its license and a link to the upstream model card.

## Privacy and security

- Audio goes to your own server only. It never reaches the model provider.
- Read aloud also fetches audio from your own worker, so replies are not sent to a cloud TTS.
- The streaming worker buffers PCM in memory, capped at 120 seconds, and clears it after the final pass.
- The web UI requires HTTPS and microphone permission. The desktop app already allows audio capture for its own renderer, but it must be built from this branch and pointed at an absolute worker URL.
- Pack downloads are SHA-256 verified.

## Verification

- Typecheck: 2,569 files, no errors.
- Unit tests for sentence chunking and pack install/hash validation: 6 passing.
- Real audio round trip on the NAS: Piper generates Spanish WAV, Whisper/Hex transcribes it back with the same words.
- End-to-end with a real Piper clip as the microphone input: partial text replaces itself without duplication, and the final pass replaces it with punctuated text.

```text
hola esto es
hola esto es una prueba de
hola esto es una prueba de dictado en tiempo
hola esto es una prueba de dictado en tiempo real
```

- Read aloud issues `POST /voice/speak` with the configured worker, not the browser voice.

## Screenshots

### Composer

The microphone sits next to Send; partial text appears in the draft.

![Composer with the dictation microphone](assets/voice-composer.png)

### Voice settings

Worker, language, auto-read and the language pack catalog with installed state.

![Voice & audio settings](assets/voice-settings.png)

## Limitations

- No TUI support.
- Streaming partials currently use a Spanish Vosk model. Other languages still dictate: the UI falls back to recording the clip and transcribing it with Whisper.
- The desktop app ships its own copy of the UI, so the official build does not include this feature. Build the desktop app from this branch and set the absolute worker URL.

## Desktop

The desktop app renders the same UI, so nothing extra is needed code-wise. Two things matter:

- Build the desktop app from this branch; the official installer bundles its own UI.
- Set **Worker** to the absolute server URL (`https://your-server/voice`). The renderer runs on `oc://`, where a relative `/voice` cannot resolve.

When the worker is absolute, dictation streams over `wss://your-server/stream/` and read aloud plays the installed packs. Without it, dictation falls back to the browser engine and read aloud uses the system voice.

## Try it

1. Run `opencode-voice-local` and its streaming service on your server.
2. Serve this branch's web build.
3. Open it, set **Worker** to `/voice`, pick your language and install its pack.
4. Press the microphone next to Send, speak, then stop.

## Next step

Open a PR with this scope once design review approves it: app + session-ui voice module, i18n, settings page and the worker as an optional companion service.
