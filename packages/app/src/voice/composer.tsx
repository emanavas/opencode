import { motionTuning } from "@opencode/ui/motion-tuning"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { Schema } from "effect"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createEffect, createSignal, For, onCleanup, onMount, Show, untrack, type ParentProps } from "solid-js"
import { createStore } from "solid-js/store"
import type { SessionInfo } from "@opencode/client/promise"
import { useServer } from "@/runtime/server/current"
import { ServerConnection } from "@/runtime/server/registry"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { Persist, persisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import en from "@/runtime/i18n/en"
import { dictate, dictationSupported, updateVoiceSettings, voiceSettings } from "@opencode/session-ui/voice"
import { showToast } from "@/shell/notifications/toast"
import { useVoice } from "./context"
import {
  canGrabVoicePanel,
  canToggleVoiceCaptions,
  fillVoicePanelBounds,
  HYDRATING_VOICE_PANEL_STATE,
  transitionVoicePanel,
  voicePanelOffset,
  voicePanelTransform,
  type MutablePanelBounds,
  type VoicePanelEvent,
} from "./panel-machine"
import "./voice.css"

const toggle = motionTuning.toggle("voice.calls", {
  label: en["experiment.voiceCalls"],
  group: "Voice",
  description: "Call button in the composer",
  target: ".voice-call-action",
  experiment: true,
  value: false,
})

// Where the panel was dragged to, as an offset from its bottom-right home.
const PanelState = Persistence.struct({
  x: Schema.Number,
  y: Schema.Number,
  expanded: Schema.Boolean,
})

console.log("[voice] build v13 loaded")

function MicIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="size-4"
      aria-hidden="true"
    >
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <path d="M12 19v3" />
    </svg>
  )
}

export function VoiceComposer(props: ParentProps<{ session: SessionInfo | undefined; setDraft?: (text: string) => void }>) {
  const voice = useVoice()
  const server = useServer()
  const language = useLanguage()
  const platform = usePlatform()
  const [state, setState] = createStore({ enabled: toggle() })
  onCleanup(motionTuning.subscribe(() => setState("enabled", toggle())))

  const enabled = () =>
    platform.platform === "desktop" && import.meta.env.VITE_OPENCODE_CHANNEL !== "prod" && state.enabled

  // The desktop renderer is oc://, where a relative /voice cannot resolve. Borrow the server it is connected to.
  onMount(() => {
    if (location.protocol === "http:" || location.protocol === "https:") return
    const worker = voiceSettings().worker.trim()
    if (!worker.startsWith("/")) return
    const base = (ServerConnection.http(server.conn)?.url ?? "").trim().replace(/\/+$/, "")
    if (base) updateVoiceSettings({ worker: `${base}${worker}` })
  })

  const [dictating, setDictating] = createSignal(false)
  let recognition: ReturnType<typeof dictate> | undefined
  let recorder: MediaRecorder | undefined
  let stream: MediaStream | undefined
  let socket: WebSocket | undefined
  let audio:
    | { context: AudioContext; source: MediaStreamAudioSourceNode; processor: ScriptProcessorNode }
    | undefined

  const pending: Int16Array<ArrayBuffer>[] = []
  const flush = (target: WebSocket) => {
    while (pending.length && target.readyState === WebSocket.OPEN) {
      target.send(pending.shift()!)
    }
  }

  const stopRecording = () => {
    recorder?.stop()
    socket?.close()
    audio?.processor.disconnect()
    audio?.source.disconnect()
    void audio?.context.close()
    stream?.getTracks().forEach((track) => track.stop())
    recorder = undefined
    stream = undefined
    socket = undefined
    audio = undefined
  }

  const replaceComposer = (text: string) => {
    if (props.setDraft) {
      props.setDraft(text)
      return
    }
    const editor = document.querySelector<HTMLElement>('[data-component="composer-editor"]')
    if (!editor) return
    if (editor.innerText.trim() === text.trim()) return
    editor.focus()
    editor.textContent = text
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }))
    const selection = window.getSelection()
    if (!selection) return
    const range = document.createRange()
    range.selectNodeContents(editor)
    range.collapse(false)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  onCleanup(() => {
    recognition?.stop()
    stopRecording()
  })

  const workerUrl = () => {
    const worker = voiceSettings().worker.trim().replace(/\/+$/, "")
    if (!worker) return ""
    // The desktop renderer lives on oc://, where a relative /voice cannot resolve; it needs the server URL.
    if (/^https?:\/\//i.test(worker)) return worker
    if (location.protocol === "http:" || location.protocol === "https:") return worker
    return ""
  }

  /** wss://<worker host>/stream/, derived from the configured worker so the desktop app can stream too. */
  const streamUrl = () => {
    const worker = voiceSettings().worker.trim().replace(/\/+$/, "")
    const absolute = /^https?:\/\//i.test(worker)
    if (!absolute && location.protocol !== "http:" && location.protocol !== "https:") return undefined
    const origin = absolute ? new URL(worker).origin : location.origin
    const url = new URL("/stream/", origin)
    url.protocol = origin.startsWith("https:") ? "wss:" : "ws:"
    // A secure page (https or oc://) cannot open a plain ws:// socket.
    if (url.protocol === "ws:" && location.protocol !== "http:") return undefined
    url.searchParams.set("lang", voiceSettings().lang)
    return url.toString()
  }

  const toWav = async (blob: Blob) => {
    const context = new AudioContext()
    const audio = await context.decodeAudioData(await blob.arrayBuffer())
    await context.close()
    const samples = audio.getChannelData(0)
    const buffer = new ArrayBuffer(44 + samples.length * 2)
    const view = new DataView(buffer)
    const ascii = (offset: number, text: string) => {
      for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index))
    }
    ascii(0, "RIFF")
    view.setUint32(4, 36 + samples.length * 2, true)
    ascii(8, "WAVE")
    ascii(12, "fmt ")
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, audio.sampleRate, true)
    view.setUint32(28, audio.sampleRate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    ascii(36, "data")
    view.setUint32(40, samples.length * 2, true)
    for (let index = 0; index < samples.length; index++) {
      const sample = Math.max(-1, Math.min(1, samples[index]))
      view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
    }
    return new Blob([buffer], { type: "audio/wav" })
  }

  /** Streaming dictation: Vosk partials in the composer, Whisper final on stop. */
  const startStreamingDictation = async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      // Some mobile browsers reject a fixed 16 kHz context; capture at the device rate and resample below.
      let context: AudioContext
      try {
        context = new AudioContext({ sampleRate: 16000 })
      } catch {
        context = new AudioContext()
      }
      await context.resume()
      console.log("[voice] ctx", context.state, "rate", context.sampleRate, "tracks", stream.getAudioTracks().map((track) => `${track.label}:${track.muted}:${track.readyState}`).join("|"))
      const source = context.createMediaStreamSource(stream)
      const workletUrl = URL.createObjectURL(
        new Blob(
          [
            `class CaptureProcessor extends AudioWorkletProcessor {
              process(inputs) {
                const input = inputs[0] && inputs[0][0]
                if (input && input.length) {
                  const copy = new Float32Array(input.length)
                  copy.set(input)
                  this.port.postMessage(copy, [copy.buffer])
                }
                return true
              }
            }
            registerProcessor("voice-capture", CaptureProcessor)`,
          ],
          { type: "application/javascript" },
        ),
      )
      await context.audioWorklet.addModule(workletUrl)
      const worklet = new AudioWorkletNode(context, "voice-capture", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      })
      const gain = context.createGain()
      gain.gain.value = 0
      source.connect(worklet)
      worklet.connect(gain)
      gain.connect(context.destination)

      const url = streamUrl()
      if (!url) throw new Error("streaming is unavailable")
      socket = new WebSocket(url)
      socket.binaryType = "arraybuffer"
      socket.onopen = () => {
        console.log(`[voice] t=${(performance.now() / 1000).toFixed(1)} ws open q=${pending.length}`)
        if (socket) flush(socket)
      }
      socket.onclose = (event) => console.log(`[voice] t=${(performance.now() / 1000).toFixed(1)} ws closed`, event.code, event.reason)

      const editor = document.querySelector<HTMLElement>('[data-component="composer-editor"]')
      const plain = !editor?.querySelector("[data-mention], img")
      const prefix = plain ? (editor?.innerText ?? "").trim() : ""
      const compose = (text: string) => (prefix ? `${prefix} ${text}` : text)
      let peak = 0
      let heard = false
      let frames = 0
      let sent = 0
      let maxRms = 0


      socket.onmessage = (event) => {
        const data = JSON.parse(String(event.data)) as { type: string; text?: string; error?: string }
        if (data.type === "partial" && data.text) {
          heard = true
          if (plain) replaceComposer(compose(data.text))
          return
        }
        if (data.type === "error" && data.error) {
          stopRecording()
          setDictating(false)
          // No Vosk model for this language: record once and transcribe the whole clip instead.
          if (data.error.includes("streaming model")) {
            void startServerDictation()
            return
          }
          showToast({ title: data.error, variant: "error" })
          return
        }
        if (data.type === "final") {
          const text = data.text ?? ""
          if (text) {
            if (plain) replaceComposer(compose(text))
            else insert(text)
          }
          setDictating(false)
          stopRecording()
        }
      }

      socket.onerror = (event) => {
        showToast({
          title: `${language.t("voice.dictate.unsupported")}: ${String((event as ErrorEvent).message ?? "websocket")}`,
          variant: "error",
        })
        stopRecording()
        setDictating(false)
      }

      worklet.port.onmessage = (event) => {
        if (frames === 0) console.log("[voice] first frame", event.data.length)
        const input = event.data as Float32Array
        const ratio = context.sampleRate / 16000
        const length = Math.max(1, Math.floor(input.length / ratio))
        const pcm = new Int16Array(length)
        for (let index = 0; index < length; index++) {
          const start = Math.floor(index * ratio)
          const end = Math.min(input.length, Math.max(start + 1, Math.floor((index + 1) * ratio)))
          let sum = 0
          for (let sample = start; sample < end; sample++) sum += input[sample]
          const value = Math.max(-1, Math.min(1, sum / (end - start)))
          peak = Math.max(peak, Math.abs(value))
          pcm[index] = value < 0 ? value * 0x8000 : value * 0x7fff
        }
        frames += 1
        if (frames % 4 === 0) {
          const rms = Math.sqrt(pcm.reduce((total, sample) => total + (sample / 32768) ** 2, 0) / pcm.length)
          maxRms = Math.max(maxRms, rms)
        }
        if (socket?.readyState === WebSocket.OPEN) {
          if (socket) flush(socket)
          socket.send(pcm)
          sent += pcm.byteLength
        } else {
          if (pending.length < 200) pending.push(pcm)
        }
      }

      audio = { context, source, processor: worklet as unknown as ScriptProcessorNode }
      setDictating(true)

      // A silent track (denied OS permission) would otherwise listen forever. Allow slow starts.
      setTimeout(() => {
        if (heard || maxRms > 0.002) return
        console.log(`[voice] t=${(performance.now() / 1000).toFixed(1)} watchdog silent peak=${maxRms.toFixed(4)}`)
        showToast({ title: language.t("voice.dictate.noAudio"), variant: "error" })
        stopRecording()
        setDictating(false)
      }, 8000)
    } catch (error) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      showToast({ title: `${language.t("voice.dictate.permission")} (${message})`, variant: "error" })
      stopRecording()
      setDictating(false)
    }
  }

  /** Server dictation: records, sends WAV to the worker and inserts the transcript. */
  const startServerDictation = async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      recorder = new MediaRecorder(stream)
      const chunks: Blob[] = []
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data)
      }
      recorder.onstop = async () => {
        setDictating(false)
        try {
          const wav = await toWav(new Blob(chunks, { type: recorder?.mimeType || "audio/webm" }))
          const response = await fetch(`${workerUrl()}/transcribe?lang=${encodeURIComponent(voiceSettings().lang)}`, {
            method: "POST",
            headers: { "content-type": "audio/wav" },
            body: wav,
          })
          const body = (await response.json()) as { text?: string; error?: string }
          if (body.text) insert(body.text)
          else if (body.error) showToast({ title: body.error, variant: "error" })
        } catch (error) {
          showToast({ title: String(error), variant: "error" })
        } finally {
        }
      }
      recorder.start()
      setDictating(true)
    } catch {
      showToast({ title: language.t("voice.dictate.permission"), variant: "error" })
    }
  }

  /** Appends the transcript to the draft; it never sends, so the user reviews it first. */
  const insert = (text: string) => {
    const editor = document.querySelector<HTMLElement>('[data-component="composer-editor"]')
    if (!editor) return
    editor.focus()
    const selection = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(editor)
    range.collapse(false)
    selection?.removeAllRanges()
    selection?.addRange(range)
    document.execCommand("insertText", false, text.trim() + " ")
  }

  const toggleDictation = () => {
    if (dictating()) {
      recognition?.stop()
      if (socket && socket.readyState !== WebSocket.CLOSED) {
        audio?.processor.disconnect()
        audio?.source.disconnect()
        stream?.getTracks().forEach((track) => track.stop())

        if (socket.readyState === WebSocket.OPEN) {
          if (socket) flush(socket)
          socket.send(JSON.stringify({ type: "stop" }))
        } else {
          // The socket may still be opening: keep the audio and stop once it opens.
          const current = socket
          const previous = current.onopen
          current.onopen = () => {
            previous?.call(current, new Event("open"))
            flush(current)
            current.send(JSON.stringify({ type: "stop" }))
          }
        }
        return
      }
      stopRecording()
      setDictating(false)
      return
    }

    if (!workerUrl()) {
      showToast({ title: language.t("voice.dictate.electron"), variant: "error" })
      return
    }

    if (streamUrl() && typeof WebSocket !== "undefined") {
      void startStreamingDictation()
      return
    }

    if (typeof MediaRecorder !== "undefined") {
      void startServerDictation()
      return
    }

    recognition = dictate({
      onText: insert,
      onState: (next) => setDictating(next === "listening"),
      onError: (error) => {
        setDictating(false)
        if (error === "not-allowed" || error === "service-not-allowed")
          showToast({ title: language.t("voice.dictate.permission"), variant: "error" })
      },
    })

    if (!recognition) {
      showToast({ title: language.t("voice.dictate.unsupported"), variant: "error" })
      return
    }
    setDictating(true)
  }

  createEffect(() => {
    const session = props.session

    if (session) voice.syncSession(server.key, session)
  })

  return (
    <>
      {props.children}
      <Show when={dictationSupported()}>
        <div class="voice-dictate-action">
          <IconButton
            size="small"
            variant={dictating() ? "contrast" : "ghost-muted"}
            icon={dictating() ? <Icon name="stop" /> : <MicIcon />}
            onClick={toggleDictation}
            aria-label={language.t(dictating() ? "voice.dictate.stop" : "voice.dictate")}
          />
        </div>
      </Show>
      <Show when={enabled() && props.session && voice.view().canStart}>
        <div class="voice-call-action">
          <Button
            size="small"
            variant="ghost"
            onClick={() => {
              const session = props.session

              if (session) voice.start(server.key, server.ctx, session)
            }}
          >
            {language.t("voice.call")}
          </Button>
        </div>
      </Show>
    </>
  )
}

/** The call's floating panel. It sits beside the composer, never replaces it, and can be dragged anywhere. */
export function VoiceOverlay() {
  const voice = useVoice()

  return (
    <Show when={voice.view().panelOpen}>
      <VoicePanel />
    </Show>
  )
}

function VoicePanel() {
  const voice = useVoice()
  const language = useLanguage()
  let panel!: HTMLElement

  const [position, setPosition, , ready] = persisted(Persist.global("voice.panel"), PanelState, {
    x: 0,
    y: 0,
    expanded: false,
  })

  // A signal, not a store: a drag moves the dragging state in place.
  const [panelState, setPanelState] = createSignal(HYDRATING_VOICE_PANEL_STATE)
  // Reused by every move and resize, so a drag allocates nothing.
  const move = { type: "pointer.move" as const, pointerId: 0, clientX: 0, clientY: 0 }
  const resize = { type: "resize" as const, bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 } }

  // Measured against the offset painted now, so a saved position that has not painted yet cannot skew it.
  const bounds = (out: MutablePanelBounds) =>
    fillVoicePanelBounds(
      out,
      panel.getBoundingClientRect(),
      voicePanelOffset(untrack(panelState)),
      window.innerWidth,
      window.innerHeight,
    )

  const dispatch = (event: VoicePanelEvent) => {
    const prev = untrack(panelState)
    const prevX = voicePanelOffset(prev).x
    const prevY = voicePanelOffset(prev).y
    const next = transitionVoicePanel(prev, event)

    if (next === prev) {
      if (next.status === "dragging" && (next.x !== prevX || next.y !== prevY))
        panel.style.transform = voicePanelTransform(next)

      return
    }

    if (prev.status === "dragging" && panel.hasPointerCapture(prev.pointerId))
      panel.releasePointerCapture(prev.pointerId)

    if (next.status === "dragging") panel.setPointerCapture(next.pointerId)
    // Saved when a load, resize or drag settles it, and when the panel closes mid-drag; never before it loaded.
    const settled = next.status === "idle" ? next : prev.status === "dragging" ? prev : undefined

    if (settled && settled.x !== position.x) setPosition("x", settled.x)

    if (settled && settled.y !== position.y) setPosition("y", settled.y)
    setPanelState(next)
  }

  const onResize = () => {
    bounds(resize.bounds)
    dispatch(resize)
  }

  onMount(() => {
    const observer = new ResizeObserver(onResize)
    observer.observe(panel)
    window.addEventListener("resize", onResize)
    onCleanup(() => {
      observer.disconnect()
      window.removeEventListener("resize", onResize)
    })
  })
  makeEventListener(window, "blur", () => dispatch({ type: "blur" }))
  // Registered after `persisted`, so it runs before its cleanup and an unmount mid-drag still saves the position.
  onCleanup(() => dispatch({ type: "disposed" }))

  // A saved position from a larger window is pulled back on screen once storage has loaded.
  createEffect(() => {
    if (ready())
      untrack(() =>
        dispatch({
          type: "hydrated",
          x: position.x,
          y: position.y,
          bounds: bounds({ minX: 0, maxX: 0, minY: 0, maxY: 0 }),
        }),
      )
  })

  const speaker = (value: "user" | "assistant") => language.t(value === "user" ? "voice.you" : "voice.assistant")

  return (
    <section
      ref={panel}
      class="voice-panel"
      aria-label={language.t("voice.panel")}
      style={{ transform: voicePanelTransform(panelState()) }}
      onPointerDown={(event) => {
        if (
          !canGrabVoicePanel(panelState()) ||
          event.button !== 0 ||
          !(event.target instanceof Element) ||
          event.target.closest("button") ||
          onScrollbar(event)
        )
          return
        event.preventDefault()
        dispatch({
          type: "pointer.down",
          pointerId: event.pointerId,
          clientX: event.clientX,
          clientY: event.clientY,
          bounds: bounds({ minX: 0, maxX: 0, minY: 0, maxY: 0 }),
        })
      }}
      onPointerMove={(event) => {
        move.pointerId = event.pointerId
        move.clientX = event.clientX
        move.clientY = event.clientY
        dispatch(move)
      }}
      onPointerUp={(event) => dispatch({ type: "pointer.up", pointerId: event.pointerId })}
      onPointerCancel={(event) => dispatch({ type: "pointer.up", pointerId: event.pointerId })}
      onLostPointerCapture={(event) => dispatch({ type: "pointer.up", pointerId: event.pointerId })}
      // Pointer presses never move focus, so typing in the composer carries on while the call is controlled.
      onMouseDown={(event) => {
        if (!onScrollbar(event)) event.preventDefault()
      }}
    >
      <div class="voice-controls">
        <meter class="voice-level" min={0} max={1} value={voice.view().level} aria-label={language.t("voice.level")} />
        <span class="voice-title">{voice.view().title}</span>
        <Show when={voice.view().canRejoin}>
          <Button size="small" variant="outline" onClick={voice.rejoin}>
            {language.t("voice.rejoin")}
          </Button>
        </Show>
        <Button
          size="small"
          variant="ghost"
          disabled={!voice.view().canMute}
          aria-pressed={voice.view().muted}
          onClick={voice.mute}
        >
          {language.t(voice.view().muted ? "voice.unmute" : "voice.mute")}
        </Button>
        <Button size="small" variant="ghost" onClick={voice.end}>
          {language.t("voice.end")}
        </Button>
        <IconButton
          type="button"
          size="small"
          variant="ghost-muted"
          icon={<Icon name={position.expanded ? "chevron-down" : "chevron-up"} />}
          aria-expanded={position.expanded}
          aria-label={language.t(position.expanded ? "voice.captions.hide" : "voice.captions.show")}
          disabled={!canToggleVoiceCaptions(panelState())}
          onClick={() => setPosition("expanded", !position.expanded)}
        />
      </div>
      <Show when={voice.view().connecting}>
        <p class="voice-status" role="status">
          <Loader class="size-3.5 shrink-0" />
          {language.t("voice.connecting")}
        </p>
      </Show>
      <Show when={voice.view().failure}>
        {(failure) => (
          <p class="voice-status" role="alert">
            {language.t(`voice.failure.${failure()}`)}
          </p>
        )}
      </Show>
      <Show
        when={position.expanded}
        fallback={
          <Show when={voice.view().latestCaption}>
            {(latest) => (
              <p class="voice-caption voice-latest">
                <span>{speaker(latest().speaker)}</span> {latest().text}
              </p>
            )}
          </Show>
        }
      >
        <div class="voice-captions" data-scrollable>
          <For each={voice.view().captions}>
            {(caption) => (
              <p class="voice-caption">
                <span>{speaker(caption.speaker)}</span> {caption.text}
              </p>
            )}
          </For>
        </div>
      </Show>
    </section>
  )
}

// A press on a scroll container's own scrollbar lands outside its client box; it scrolls rather than drags.
function onScrollbar(event: MouseEvent) {
  const target = event.target

  return (
    target instanceof HTMLElement &&
    target.hasAttribute("data-scrollable") &&
    (event.offsetX >= target.clientWidth || event.offsetY >= target.clientHeight)
  )
}
