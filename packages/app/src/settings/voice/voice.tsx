import { Component, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { TextInput } from "@opencode/ui/text-input"
import { useLanguage } from "@/runtime/i18n/language"
import { SettingsRow } from "@/settings/row"
import { pickVoice, serverSpeechAvailable, speechSupported, updateVoiceSettings, voiceSettings } from "@opencode/session-ui/voice"
import "@/settings/settings.css"

type PackInfo = {
  id: string
  kind: "stt" | "tts"
  language: string
  name: string
  license: string
  size: number
  installed: boolean
  state: { status: "idle" | "installing" | "installed" | "error"; received: number; total: number; error?: string }
}

const languages = [
  { id: "en-US", label: "English" },
  { id: "es-ES", label: "Español" },
  { id: "zh-CN", label: "中文" },
  { id: "hi-IN", label: "हिन्दी" },
  { id: "fr-FR", label: "Français" },
  { id: "ar-SA", label: "العربية" },
  { id: "pt-BR", label: "Português" },
  { id: "ru-RU", label: "Русский" },
  { id: "de-DE", label: "Deutsch" },
  { id: "ja-JP", label: "日本語" },
]

const rates = [0.8, 1, 1.2, 1.5].map((value) => ({ id: String(value), label: `${value}×` }))

const VOICE_BUILD = "v13"

const megabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`

export const SettingsVoice: Component = () => {
  const language = useLanguage()
  const settings = voiceSettings

  const [worker, setWorker] = createSignal(settings().worker)
  const [packs, setPacks] = createSignal<PackInfo[]>([])
  const [unreachable, setUnreachable] = createSignal(false)
  let timer: ReturnType<typeof setInterval> | undefined

  const base = () => worker().trim().replace(/\/+$/, "")

  const refresh = async () => {
    if (!base()) return
    try {
      const response = await fetch(`${base()}/packs`)
      if (!response.ok) throw new Error(String(response.status))
      const body = (await response.json()) as { packs: PackInfo[] }
      setPacks(body.packs)
      setUnreachable(false)
    } catch {
      setUnreachable(true)
    }
  }

  const poll = (id: string) => {
    if (timer) clearInterval(timer)
    timer = setInterval(async () => {
      await refresh()
      const pack = packs().find((item) => item.id === id)
      if (pack?.installed || pack?.state.status === "error") {
        if (timer) clearInterval(timer)
        timer = undefined
      }
    }, 1500)
  }

  const install = async (id: string) => {
    await fetch(`${base()}/packs/install`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    }).catch(() => setUnreachable(true))
    poll(id)
  }

  onMount(() => void refresh())
  onCleanup(() => {
    if (timer) clearInterval(timer)
  })

  const packState = (pack: PackInfo) => {
    if (pack.state.status === "installing") {
      const percent = pack.state.total ? Math.round((pack.state.received / pack.state.total) * 100) : 0
      return <span class="text-12-regular text-v2-text-text-muted">{language.t("settings.voice.packs.downloading", { percent })}</span>
    }
    if (pack.state.status === "error") {
      return <span class="text-12-regular text-v2-text-text-muted">{language.t("settings.voice.packs.failed")}</span>
    }
    if (pack.installed) return <span class="text-12-regular text-v2-text-text-muted">✓</span>
    return (
      <Button size="small" variant="ghost" onClick={() => void install(pack.id)}>
        {language.t("settings.voice.packs.download")}
      </Button>
    )
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.tab.voice")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.voice.description")} · build {VOICE_BUILD}</span>
          </div>
        </div>
      </div>

      <div class="settings-tab-body settings-tab-body--sectioned">
        <SettingsRow
          title={language.t("settings.voice.worker.title")}
          description={language.t("settings.voice.worker.description")}
        >
          <div class="flex items-center gap-2">
            <TextInput
              appearance="small"
              placeholder={language.t("settings.voice.worker.placeholder")}
              value={worker()}
              onInput={(event) => {
                setWorker(event.currentTarget.value)
                updateVoiceSettings({ worker: event.currentTarget.value })
              }}
            />
            <Button size="small" variant="ghost" onClick={() => void refresh()}>
              {language.t("settings.voice.worker.refresh")}
            </Button>
          </div>
        </SettingsRow>

        <Show when={unreachable()}>
          <SettingsRow
            title={language.t("settings.voice.packs.unreachable")}
            description={language.t("settings.voice.worker.description")}
          >
            <span />
          </SettingsRow>
        </Show>

        <SettingsRow
          title={language.t("settings.voice.engine.title")}
          description={language.t("settings.voice.engine.description")}
        >
          <span class="text-12-regular text-v2-text-text-muted">
            {language.t(
              serverSpeechAvailable()
                ? "settings.voice.engine.server"
                : speechSupported()
                  ? "settings.voice.engine.device"
                  : "settings.voice.engine.unavailable",
            )}
          </span>
        </SettingsRow>

        <SettingsRow
          title={language.t("settings.voice.language.title")}
          description={language.t("settings.voice.language.description")}
        >
          <Select
            options={languages}
            current={languages.find((item) => item.id === settings().lang) ?? languages[0]}
            value={(option) => option.id}
            label={(option) => option.label}
            onSelect={(option) => option && updateVoiceSettings({ lang: option.id })}
            placement="bottom-end"
            gutter={6}
          />
        </SettingsRow>

        <SettingsRow
          title={language.t("settings.voice.auto.title")}
          description={language.t("settings.voice.auto.description")}
        >
          <Switch checked={settings().auto} onChange={(value) => updateVoiceSettings({ auto: value })} />
        </SettingsRow>

        <SettingsRow
          title={language.t("settings.voice.rate.title")}
          description={language.t("settings.voice.rate.description")}
        >
          <Select
            options={rates}
            current={rates.find((item) => item.id === String(settings().rate)) ?? rates[1]}
            value={(option) => option.id}
            label={(option) => option.label}
            onSelect={(option) => option && updateVoiceSettings({ rate: Number(option.id) })}
            placement="bottom-end"
            gutter={6}
          />
        </SettingsRow>
      </div>

      <div class="settings-tab-body settings-tab-body--sectioned">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h3 class="settings-tab-title">{language.t("settings.voice.packs.title")}</h3>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.voice.packs.description")}</span>
          </div>
        </div>

        <Show
          when={packs().length > 0}
          fallback={
            <For each={languages}>
              {(item) => (
                <SettingsRow
                  title={item.label}
                  description={
                    pickVoice(item.id)
                      ? language.t("settings.voice.packs.installed")
                      : language.t("settings.voice.packs.serverRequired")
                  }
                >
                  {pickVoice(item.id) ? <span class="text-12-regular text-v2-text-text-muted">✓</span> : <span />}
                </SettingsRow>
              )}
            </For>
          }
        >
          <For each={packs()}>
            {(pack) => (
              <SettingsRow title={pack.name} description={`${megabytes(pack.size)} · ${pack.license}`}>
                {packState(pack)}
              </SettingsRow>
            )}
          </For>
        </Show>
      </div>
    </>
  )
}
