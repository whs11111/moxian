<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { ChevronDown, ChevronUp, Eye, EyeOff, Layers2, Lock, LockOpen, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import type { Layer, Shape } from './project'

const props = defineProps<{ layers: Layer[]; objects: Shape[]; activeId: string }>()
const emit = defineEmits<{
  create: []
  select: [id: string]
  update: [id: string, fields: Partial<Pick<Layer, 'name' | 'locked' | 'visible'>>]
  move: [direction: 1 | -1]
  remove: []
}>()

const activeIndex = computed(() => props.layers.findIndex((layer) => layer.id === props.activeId))
const displayLayers = computed(() => [...props.layers].reverse())
const counts = computed(() => {
  const byLayer = new Map<string, number>()
  for (const object of props.objects) byLayer.set(object.layerId, (byLayer.get(object.layerId) ?? 0) + 1)
  return byLayer
})
const editingId = ref<string>()
const draftName = ref('')
const editor = ref<HTMLUListElement>()

async function editName(layer: Layer) {
  finishRename()
  emit('select', layer.id)
  draftName.value = layer.name
  editingId.value = layer.id
  await nextTick()
  editor.value?.querySelector('input')?.select()
}

function finishRename(confirm = true) {
  const id = editingId.value
  if (!id) return
  editingId.value = undefined
  const name = draftName.value.trim()
  if (confirm && name) emit('update', id, { name })
}
</script>

<template>
  <section class="layers-panel" aria-label="图层列表">
    <div class="layers-toolbar">
      <span>{{ layers.length }} 个图层</span>
      <button class="icon-button layer-add" title="新建图层" aria-label="新建图层" @click="emit('create')"><Plus :size="16" /></button>
    </div>
    <div class="layer-stack">
      <ul ref="editor" class="layers-list">
        <li v-for="layer in displayLayers" :key="layer.id" class="layer-row" :class="{ 'layer-active': layer.id === activeId, 'layer-hidden': !layer.visible }">
          <Layers2 :size="16" class="layer-icon" />
          <input
            v-if="editingId === layer.id"
            v-model="draftName"
            type="text"
            aria-label="图层名称"
            maxlength="80"
            @blur="finishRename()"
            @keydown.enter.stop.prevent="finishRename()"
            @keydown.esc.stop.prevent="finishRename(false)"
          />
          <button
            v-else
            class="layer-name"
            :aria-current="layer.id === activeId ? 'true' : undefined"
            :title="layer.name + ' · ' + (counts.get(layer.id) ?? 0) + ' 个对象'"
            @click="emit('select', layer.id)"
            @dblclick="editName(layer)"
          ><span>{{ layer.name }}</span></button>
          <button
            class="icon-button layer-rename"
            :aria-label="'重命名 ' + layer.name"
            :title="'重命名 ' + layer.name"
            @click="editName(layer)"
          ><Pencil :size="13" /></button>
          <small class="layer-count" :title="(counts.get(layer.id) ?? 0) + ' 个对象'">{{ counts.get(layer.id) ?? 0 }}</small>
          <button
            class="icon-button"
            :aria-label="(layer.visible ? '隐藏 ' : '显示 ') + layer.name"
            :title="layer.visible ? '隐藏图层' : '显示图层'"
            @click="emit('update', layer.id, { visible: !layer.visible })"
          ><Eye v-if="layer.visible" :size="15" /><EyeOff v-else :size="15" /></button>
          <button
            class="icon-button"
            :aria-label="(layer.locked ? '解锁 ' : '锁定 ') + layer.name"
            :title="layer.locked ? '解锁图层' : '锁定图层'"
            :class="{ 'layer-locked': layer.locked }"
            @click="emit('update', layer.id, { locked: !layer.locked })"
          ><Lock v-if="layer.locked" :size="14" /><LockOpen v-else :size="14" /></button>
        </li>
      </ul>
      <div class="layers-actions" aria-label="图层操作">
        <button class="icon-button" :disabled="activeIndex >= layers.length - 1" title="上移图层" aria-label="上移图层" @click="emit('move', 1)"><ChevronUp :size="17" /></button>
        <button class="icon-button" :disabled="activeIndex <= 0" title="下移图层" aria-label="下移图层" @click="emit('move', -1)"><ChevronDown :size="17" /></button>
        <span class="command-spacer"></span>
        <button class="icon-button destructive" :disabled="layers.length < 2" title="删除图层及图层内的对象（可撤销）" aria-label="删除图层" @click="emit('remove')"><Trash2 :size="15" /></button>
      </div>
    </div>
  </section>
</template>
