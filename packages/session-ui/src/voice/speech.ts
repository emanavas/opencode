import { createSignal } from "solid-js"

export type VoiceSettings = {
  auto: boolean
  lang: string
  rate: number
  worker: string
}

const STORAGE_KEY = "opencode.voice"

const defaults = (): VoiceSettings => ({
  auto: false,
  lang: typeof navigator === "undefined" ? "en-US" : navigator.language || "en-US",
  rate: 1,
  worker: "/voice",
})

const load = (): VoiceSettings => {
  const fallback = defaults()

  if (typeof localStorage === "undefined") return fallback

  try {
    const raw = localStorage.getItem(STORAGE_KEY)

    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<VoiceSettings>

    return {
      auto: typeof parsed.auto === "boolean" ? parsed.auto : fallback.auto,
      lang: typeof parsed.lang === "string" && parsed.lang ? parsed.lang : fallback.lang,
      rate: typeof parsed.rate === "number" && parsed.rate > 0 ? parsed.rate : fallback.rate,
      worker: typeof parsed.worker === "string" && parsed.worker ? parsed.worker : fallback.worker,
    }
  } catch {
    return fallback
  }
}

const [settings, setSettings] = createSignal<VoiceSettings>(load())

export const voiceSettings = settings

export function updateVoiceSettings(patch: Partial<VoiceSettings>) {
  const next = { ...settings(), ...patch }
  setSettings(next)

  if (typeof localStorage === "undefined") return

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Storage can be unavailable in private windows; the session keeps the in-memory value.
  }
}

export function speechSupported() {
  if (typeof window === "undefined") return false
  return serverSpeechAvailable() || typeof speechSynthesis !== "undefined"
}

/** Resolves a worker path, or undefined when a relative worker cannot be reached from this page. */
export function workerEndpoint(path: string) {
  const worker = settings().worker.trim().replace(/\/+$/, "")

  if (!worker) return undefined
  if (/^https?:\/\//i.test(worker)) return `${worker}${path}`
  if (typeof location === "undefined") return undefined
  if (location.protocol !== "http:" && location.protocol !== "https:") return undefined

  return `${worker}${path}`
}

/** True when read-aloud should use the server packs instead of the browser voice. */
export function serverSpeechAvailable() {
  return workerEndpoint("/speak") !== undefined
}

export function dictationSupported() {
  if (typeof window === "undefined") return false

  return "SpeechRecognition" in window || "webkitSpeechRecognition" in window
}

export function pickVoice(lang: string) {
  if (typeof speechSynthesis === "undefined") return undefined
  const voices = speechSynthesis.getVoices()
  const lower = lang.toLowerCase()
  const base = lower.split("-")[0]

  return (
    voices.find((voice) => voice.lang.toLowerCase() === lower) ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith(base))
  )
}

/** Removes markdown noise so the synthesizer reads prose, not syntax. */
export function stripMarkdown(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_>|#]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Splits into speakable chunks, preferring sentence ends so long replies stay responsive. */
export function splitSentences(text: string, limit = 220) {
  const clean = stripMarkdown(text)

  if (!clean) return []
  const parts = clean.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) ?? [clean]
  const chunks: string[] = []

  const push = (value: string) => {
    const text = value.trim()

    if (!text) return

    if (text.length <= limit) {
      chunks.push(text)

      return
    }

    let line = ""

    for (const word of text.split(/\s+/)) {
      if (!line) {
        line = word
        continue
      }

      if ((line + " " + word).length <= limit) {
        line += " " + word
        continue
      }

      chunks.push(line)
      line = word
    }

    if (line) chunks.push(line)
  }

  let current = ""

  for (const part of parts) {
    if (!current) {
      current = part.trim()
      continue
    }

    if ((current + " " + part).length <= limit) {
      current += " " + part.trim()
      continue
    }

    push(current)
    current = part.trim()
  }

  push(current)

  return chunks
}

let player: HTMLAudioElement | undefined
let speech = 0

export function stopSpeaking() {
  speech += 1
  player?.pause()
  player = undefined
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel()
}

function playChunk(url: string, rate: number, token: number) {
  return new Promise<void>((resolve) => {
    if (token !== speech) {
      URL.revokeObjectURL(url)
      resolve()
      return
    }

    const element = new Audio(url)
    element.playbackRate = rate
    player = element
    const done = () => {
      URL.revokeObjectURL(url)
      if (player === element) player = undefined
      resolve()
    }

    element.onended = done
    element.onerror = done
    void element.play().catch(done)
  })
}

/** Reads each sentence from the server packs so every client shares the same voices. */
async function speakWithWorker(chunks: string[], lang: string, rate: number, token: number) {
  for (const chunk of chunks) {
    if (token !== speech) return
    const endpoint = workerEndpoint("/speak")

    if (!endpoint) return

    let response: Response

    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: chunk, lang }),
      })
    } catch {
      return
    }

    if (!response.ok || token !== speech) return
    const blob = await response.blob()

    if (token !== speech) return
    await playChunk(URL.createObjectURL(blob), rate, token)
  }
}

export function speak(text: string, lang = settings().lang, rate = settings().rate) {
  const chunks = splitSentences(text)

  if (!chunks.length) return false
  stopSpeaking()

  if (serverSpeechAvailable()) {
    void speakWithWorker(chunks, lang, rate, speech)
    return true
  }

  if (!speechSupported()) return false
  const voice = pickVoice(lang)

  for (const chunk of chunks) {
    const utterance = new SpeechSynthesisUtterance(chunk)
    utterance.lang = voice?.lang ?? lang

    if (voice) utterance.voice = voice
    utterance.rate = rate
    speechSynthesis.speak(utterance)
  }

  return true
}

type RecognitionResult = { isFinal: boolean; 0?: { transcript?: string } }

type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> }

type RecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start(): void
  stop(): void
  onresult: ((event: RecognitionEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onstart: (() => void) | null
  onend: (() => void) | null
}

/** Dictation uses the browser's speech service; audio never reaches the model provider. */
export function dictate(handlers: {
  onText: (text: string) => void
  onInterim?: (text: string) => void
  onState?: (state: "idle" | "listening" | "error") => void
  onError?: (error: string) => void
}) {
  if (!dictationSupported()) return undefined

  const Recognition =
    (window as unknown as { SpeechRecognition?: new () => RecognitionLike }).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: new () => RecognitionLike }).webkitSpeechRecognition

  if (!Recognition) return undefined

  const recognition = new Recognition()
  recognition.lang = settings().lang
  recognition.continuous = true
  recognition.interimResults = true

  recognition.onresult = (event) => {
    let interim = ""

    for (let index = event.resultIndex; index < event.results.length; index++) {
      const result = event.results[index]
      const transcript = result[0]?.transcript ?? ""

      if (result.isFinal) {
        const text = transcript.trim()

        if (text) handlers.onText(text)
        interim = ""
      } else {
        interim += transcript
      }
    }

    handlers.onInterim?.(interim)
  }

  recognition.onerror = (event) => {
    handlers.onState?.("error")
    handlers.onError?.(event.error)
  }

  recognition.onstart = () => handlers.onState?.("listening")
  recognition.onend = () => handlers.onState?.("idle")

  recognition.start()

  return recognition
}
