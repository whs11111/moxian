import { reactive, ref, watch } from 'vue'

function readPreference(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') }
  catch { return null }
}

function persist(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) }
  catch { /* Editing remains available when local storage is unavailable. */ }
}

const stored = readPreference('moxian.snap')
const settings = stored && typeof stored === 'object' ? stored as Record<string, unknown> : {}
export const snapSettings = reactive({
  enabled: settings.enabled !== false,
  alignment: settings.alignment !== false,
  lineDirection: settings.lineDirection !== false,
  rotation: settings.rotation !== false,
  distance: typeof settings.distance === 'number' && Number.isFinite(settings.distance)
    ? Math.max(1, Math.min(8, settings.distance)) : 3,
})
watch(snapSettings, (value) => persist('moxian.snap', value))

const colors = readPreference('moxian.recent-colors')
export const recentColors = ref<string[]>(Array.isArray(colors)
  ? [...new Set(colors.filter((color): color is string => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))
    .map((color) => color.toUpperCase()))].slice(0, 10) : [])

export function rememberColor(color: string) {
  const value = color.toUpperCase()
  recentColors.value = [value, ...recentColors.value.filter((item) => item !== value)].slice(0, 10)
  persist('moxian.recent-colors', recentColors.value)
}
