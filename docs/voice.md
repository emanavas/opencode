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
2. **Read aloud**: an audio action on each assistant text part, plus auto-read when a reply finishes.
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

## Settings

`Settings → Voice & audio`:

| Setting | Meaning |
| --- | --- |
| Worker | Worker URL. `/voice` works out of the box when the worker is proxied next to the app. |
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
- The streaming worker buffers PCM in memory, capped at 120 seconds, and clears it after the final pass.
- The web UI requires HTTPS and microphone permission. The desktop app should use Hex, since Electron may not grant microphone access to the embedded page.
- Pack downloads are SHA-256 verified.

## Verification

- Typecheck: 2,569 files, no errors.
- Unit tests for sentence chunking and pack install/hash validation: 6 passing.
- Real audio round trip on the NAS: Piper generates Spanish WAV, Whisper/Hex transcribes it back with the same words.
- End-to-end with Chromium's fake microphone: partial text grows without duplication, and the final pass replaces it with punctuated text.

## Screenshots

### Composer

The microphone sits next to Send; partial text appears in the draft.

![Composer with the dictation microphone](assets/voice-composer.png)

### Voice settings

Worker, language, auto-read and the language pack catalog with installed state.

![Voice & audio settings](assets/voice-settings.png)

## Limitations

- No TUI support.
- Streaming partials currently use a Spanish Vosk model; other languages use the same worker but need their own streaming pack.
- Electron does not reliably grant microphone access to the embedded page; use Hex on desktop.

## Try it

1. Run `opencode-voice-local` and its streaming service on your server.
2. Serve this branch's web build.
3. Open it, set **Worker** to `/voice`, pick your language and install its pack.
4. Press the microphone next to Send, speak, then stop.

## Next step

Open a PR with this scope once design review approves it: app + session-ui voice module, i18n, settings page and the worker as an optional companion service.
