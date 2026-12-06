<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { swatches } from './project'
import { recentColors, rememberColor } from './preferences'

const props = defineProps<{ label: string; value: string; palette?: boolean }>()
const emit = defineEmits<{ change: [value: string]; begin: []; end: [] }>()
let initialColor: string | undefined

function beginPicker() {
  initialColor = props.value.toUpperCase()
  emit('begin')
}

function inputPicker(event: Event) {
  if (initialColor === undefined) beginPicker()
  emit('change', (event.target as HTMLInputElement).value.toUpperCase())
}

function applyColor(color: string) {
  emit('change', color.toUpperCase())
  rememberColor(color)
}

function finishPicker(event: Event) {
  const value = (event.target as HTMLInputElement).value.toUpperCase()
  if (initialColor !== undefined && value !== initialColor) applyColor(value)
  initialColor = undefined
  emit('end')
}

function updateHex(event: Event, previous: string) {
  const input = event.target as HTMLInputElement
  const raw = input.value.trim()
  const hex = raw.startsWith('#') ? raw : '#' + raw
  if (/^#[0-9a-f]{6}$/i.test(hex)) applyColor(hex)
  else input.value = previous.toUpperCase()
}
</script>

<template>
  <div class="color-setting">
    <span class="field-label">{{ label }}</span>
    <div class="color-input">
      <input type="color" :value="value" :aria-label="label"
        @focus="beginPicker"
        @input="inputPicker"
        @change="finishPicker"
        @blur="finishPicker"
      />
      <input type="text" spellcheck="false" :value="value.toUpperCase()" :aria-label="label + ' HEX'" maxlength="7" @change="updateHex($event, value)" @keydown.enter="($event.target as HTMLInputElement).blur()" />
    </div>
    <div v-if="palette" class="swatches" :aria-label="label + '预设色'">
      <button
        v-for="color in swatches"
        :key="color.value"
        type="button"
        class="swatch"
        :style="{ background: color.value, color: ['#FFFFFF', '#FFA500', '#FFFF00'].includes(color.value) ? '#191A1D' : 'white' }"
        :title="color.name + ' ' + color.value"
        :aria-label="label + ' ' + color.name + ' ' + color.value"
        :aria-pressed="color.value === value.toUpperCase()"
        @click="applyColor(color.value)"
      ><Check v-if="color.value === value.toUpperCase()" :size="12" :stroke-width="2.6" /></button>
    </div>
    <div v-if="recentColors.length" class="recent-colors">
      <span class="field-label">最近使用</span>
      <div class="swatches" :aria-label="label + '最近使用的颜色'">
        <button v-for="color in recentColors" :key="color" type="button" class="swatch"
          :style="{ background: color }" :title="color" :aria-label="label + '最近颜色 ' + color"
          @click="applyColor(color)"></button>
      </div>
    </div>
  </div>
</template>
