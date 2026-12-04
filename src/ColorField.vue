<script setup lang="ts">
import { Check } from 'lucide-vue-next'
import { swatches } from './project'

defineProps<{ label: string; value: string; palette?: boolean }>()
const emit = defineEmits<{ change: [value: string] }>()

function updateHex(event: Event, previous: string) {
  const input = event.target as HTMLInputElement
  const raw = input.value.trim()
  const hex = raw.startsWith('#') ? raw : '#' + raw
  if (/^#[0-9a-f]{6}$/i.test(hex)) emit('change', hex.toUpperCase())
  else input.value = previous.toUpperCase()
}
</script>

<template>
  <div class="color-setting">
    <span class="field-label">{{ label }}</span>
    <div class="color-input">
      <input type="color" :value="value" :aria-label="label" @change="emit('change', ($event.target as HTMLInputElement).value.toUpperCase())" />
      <input type="text" spellcheck="false" :value="value.toUpperCase()" :aria-label="label + ' HEX'" maxlength="7" @change="updateHex($event, value)" @keydown.enter="($event.target as HTMLInputElement).blur()" />
    </div>
    <div v-if="palette" class="swatches" :aria-label="label + '预设色'">
      <button
        v-for="color in swatches"
        :key="color"
        type="button"
        class="swatch"
        :style="{ background: color, color: ['#E9F3EB', '#FFFFFF', '#F5B570', '#E0A0A1'].includes(color) ? '#233C31' : 'white' }"
        :aria-label="label + ' ' + color"
        :aria-pressed="color === value.toUpperCase()"
        @click="emit('change', color)"
      ><Check v-if="color === value.toUpperCase()" :size="12" :stroke-width="2.6" /></button>
    </div>
  </div>
</template>
