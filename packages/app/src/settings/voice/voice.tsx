import { Component, For } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { useLanguage } from "@/runtime/i18n/language"
import { SettingsRow } from "@/settings/row"
import { pickVoice, speechSupported, updateVoiceSettings, voiceSettings } from "@opencode/session-ui/voice"
import "@/settings/settings.css"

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

export const SettingsVoice: Component = () => {
  const language = useLanguage()
  const settings = voiceSettings

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.tab.voice")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.voice.description")}</span>
          </div>
        </div>
      </div>

      <div class="settings-tab-body settings-tab-body--sectioned">
        <SettingsRow
          title={language.t("settings.voice.engine.title")}
          description={language.t("settings.voice.engine.description")}
        >
          <span class="text-12-regular text-v2-text-text-muted">
            {language.t(speechSupported() ? "settings.voice.engine.device" : "settings.voice.engine.unavailable")}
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
              {pickVoice(item.id) ? (
                <span class="text-12-regular text-v2-text-text-muted">✓</span>
              ) : (
                <Button size="small" variant="ghost" disabled>
                  {language.t("settings.voice.packs.download")}
                </Button>
              )}
            </SettingsRow>
          )}
        </For>
      </div>
    </>
  )
}
