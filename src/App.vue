<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, ArrowUpRight, ChevronDown, Circle, Copy, FilePlus2, FolderOpen,
  Hand, Layers2, Magnet, Maximize, Minus, MousePointer2, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Redo2, Slash, Square,
  Settings2, Trash2, Type, Undo2, X,
} from 'lucide-vue-next'
import CanvasView from './CanvasView.vue'
import ColorField from './ColorField.vue'
import LayerPanel from './LayerPanel.vue'
import { snapSettings } from './preferences'
import { exportImage, type ImageFormat } from './exportImage'
import { blankProject, clamp, fontNames, fonts, newLayer, parseProject, shapeNames, type Layer, type Point, type Project, type Shape, type Tool } from './project'

const tools = [
  { id: 'select', label: '选择', icon: MousePointer2, key: 'V' },
  { id: 'hand', label: '平移', icon: Hand, key: 'H' },
  { id: 'line', label: '直线', icon: Slash, key: 'L' },
  { id: 'rect', label: '矩形', icon: Square, key: 'R' },
  { id: 'ellipse', label: '椭圆', icon: Circle, key: 'O' },
  { id: 'pen', label: '画笔', icon: Pencil, key: 'P' },
  { id: 'text', label: '文字', icon: Type, key: 'T' },
] as const

const hints: Record<Tool, string> = {
  select: '单击选择对象，拖动手柄缩放或旋转',
  hand: '拖动画布以平移',
  line: '在画布上按住并拖动，绘制直线',
  rect: '在画布上按住并拖动，绘制矩形',
  ellipse: '在画布上按住并拖动，绘制椭圆',
  pen: '在画布上按住并拖动，自由绘制',
  text: '单击画布输入文字，Ctrl+Enter 完成',
}

const canvas = ref<InstanceType<typeof CanvasView>>()
const project = shallowRef<Project>(blankProject())
const saved = shallowRef(project.value)
const past = shallowRef<Project[]>([])
const future = shallowRef<Project[]>([])
const selectedId = ref<string | null>(null)
const activeLayerId = ref(project.value.layers[0].id)
const fileMenu = ref<HTMLDetailsElement>()
const snapMenu = ref<HTMLDetailsElement>()
const cursorPosition = shallowRef<Point | null>(null)
const snap = snapSettings
const layersCollapsed = ref(false)
const tool = ref<Tool>('select')
const file = ref<ProjectFile | null>(null)
const zoom = ref(1)
const busy = ref(false)
const showHelp = ref(false)
const message = ref('')
const messageIsError = ref(false)
const copied = shallowRef<Shape>()
let messageTimer: ReturnType<typeof setTimeout>
let pasteCount = 0
let colorEditStart: Project | undefined

const activeLayer = computed(() => project.value.layers.find((layer) => layer.id === activeLayerId.value) ?? project.value.layers.at(-1)!)
const editableLayers = computed(() => project.value.layers.filter((layer) => layer.visible && !layer.locked))
const selected = computed(() => {
  const object = project.value.objects.find((item) => item.id === selectedId.value)
  return object && editableLayers.value.some((layer) => layer.id === object.layerId) ? object : undefined
})
const selectedLayerObjects = computed(() => project.value.objects.filter((object) => object.layerId === selected.value?.layerId))
const selectedOrder = computed(() => selectedLayerObjects.value.findIndex((object) => object.id === selectedId.value))
const canMoveForward = computed(() => selectedOrder.value >= 0 && selectedOrder.value < selectedLayerObjects.value.length - 1)
const canMoveBackward = computed(() => selectedOrder.value > 0)
const dirty = computed(() => project.value !== saved.value)
const title = computed(() => file.value?.name.replace(/\.(moxian|json)$/i, '') || '未命名图稿')
const selectedTool = computed(() => tools.find((item) => item.id === tool.value)!)
const statusHint = computed(() => {
  if (tool.value === 'select' || tool.value === 'hand') return hints[tool.value]
  if (!activeLayer.value.visible) return '当前图层已隐藏，请显示图层或切换图层。'
  if (activeLayer.value.locked) return '当前图层已锁定，请解锁图层或切换图层。'
  return hints[tool.value]
})

watch(title, (value) => { document.title = `${value} · 墨线` }, { immediate: true })

function notify(value: string, error = false) {
  clearTimeout(messageTimer)
  message.value = value
  messageIsError.value = error
  messageTimer = setTimeout(() => { message.value = '' }, error ? 6500 : 2400)
}

function commit(next: Project) {
  if (!colorEditStart) past.value = [...past.value.slice(-59), project.value]
  future.value = []
  restore(next)
}

function beginColorEdit() {
  colorEditStart ??= project.value
}

function endColorEdit() {
  const start = colorEditStart
  colorEditStart = undefined
  if (start && start !== project.value) past.value = [...past.value.slice(-59), start]
}

function select(id: string | null) {
  selectedId.value = id
  if (selected.value) activeLayerId.value = selected.value.layerId
}

function selectLayer(id: string) {
  canvas.value?.finishEditing()
  activeLayerId.value = id
  if (selected.value?.layerId !== id) select(null)
}

function createLayer() {
  canvas.value?.finishEditing()
  const { layers } = project.value
  const names = new Set(layers.map((layer) => layer.name))
  let number = layers.length + 1
  while (names.has(`图层 ${number}`)) number += 1
  const layer = newLayer(`图层 ${number}`)
  commit({ ...project.value, layers: [...layers, layer] })
  selectLayer(layer.id)
}

function updateLayer(id: string, fields: Partial<Pick<Layer, 'name' | 'locked' | 'visible'>>) {
  canvas.value?.finishEditing()
  const { layers } = project.value
  const current = layers.find((layer) => layer.id === id)
  if (!current || Object.entries(fields).every(([key, value]) => current[key as keyof Layer] === value)) return
  commit({ ...project.value, layers: layers.map((layer) => layer.id === id ? { ...layer, ...fields } : layer) })
}

function moveLayer(direction: 1 | -1) {
  const layers = [...project.value.layers]
  const index = layers.findIndex((layer) => layer.id === activeLayerId.value)
  const target = index + direction
  if (index < 0 || target < 0 || target >= layers.length) return
  const [layer] = layers.splice(index, 1)
  layers.splice(target, 0, layer)
  commit({ ...project.value, layers })
}

function removeLayer() {
  const { layers, objects } = project.value
  if (layers.length < 2) return
  const id = activeLayerId.value
  commit({
    ...project.value,
    layers: layers.filter((layer) => layer.id !== id),
    objects: objects.filter((object) => object.layerId !== id),
  })
}

function chooseTool(value: Tool) {
  canvas.value?.finishEditing()
  tool.value = value
  if (value !== 'select') select(null)
}

function insert(shape: Shape) {
  if (!editableLayers.value.some((layer) => layer.id === shape.layerId)) {
    notify('请选择可见且未锁定的图层。', true)
    return
  }
  commit({ ...project.value, objects: [...project.value.objects, shape] })
  select(shape.id)
  tool.value = 'select'
}

function update(shape: Shape) {
  const current = project.value.objects.find((object) => object.id === shape.id)
  if (!current || !editableLayers.value.some((layer) => layer.id === current.layerId) ||
      !editableLayers.value.some((layer) => layer.id === shape.layerId) ||
      Object.entries(shape).every(([key, value]) => Object.is(current[key as keyof Shape], value))) return
  commit({
    ...project.value,
    objects: project.value.objects.map((object) => object.id === shape.id ? shape : object),
  })
}

function updateSelected(fields: Record<string, number | string>) {
  if (!selected.value) return
  const object = selected.value
  if (Object.entries(fields).every(([key, value]) => object[key as keyof Shape] === value)) return
  const fontTransform = object.kind === 'text' && 'fontSize' in fields ? { scaleX: 1, scaleY: 1, skewX: 0, skewY: 0 } : {}
  update({ ...object, ...fields, ...fontTransform })
}

function updateNumber(event: Event, key: string, previous: number, min: number, max: number, whole = false) {
  const input = event.target as HTMLInputElement
  const parsed = input.valueAsNumber
  if (!Number.isFinite(parsed)) {
    input.value = String(previous)
    return
  }
  const value = clamp(whole ? Math.round(parsed) : parsed, min, max)
  input.value = String(value)
  if (value === previous) return
  if (key === 'width' || key === 'height') commit({ ...project.value, [key]: value })
  else updateSelected({ [key]: value })
}

function setBackground(background: string) {
  if (background !== project.value.background) commit({ ...project.value, background })
}

function remove() {
  if (!selected.value) return
  commit({ ...project.value, objects: project.value.objects.filter((object) => object.id !== selectedId.value) })
  select(null)
}

function arrangeObject(action: 'forward' | 'backward' | 'front' | 'back') {
  const shape = selected.value
  if (!shape) return
  const ordered = [...selectedLayerObjects.value]
  const index = selectedOrder.value
  const targets = { forward: index + 1, backward: index - 1, front: ordered.length - 1, back: 0 }
  const target = clamp(targets[action], 0, ordered.length - 1)
  if (index < 0 || index === target) return
  const [object] = ordered.splice(index, 1)
  ordered.splice(target, 0, object)
  const objects = [...project.value.objects]
  const positions = objects.flatMap((item, position) => item.layerId === shape.layerId ? [position] : [])
  positions.forEach((position, order) => { objects[position] = ordered[order] })
  endColorEdit()
  commit({ ...project.value, objects })
}

function copy() {
  if (!selected.value) return
  copied.value = selected.value
  pasteCount = 0
  notify('已复制对象')
}

function paste() {
  if (!copied.value) return
  pasteCount += 1
  const offset = 18 * pasteCount
  const source = copied.value
  const { width, height } = project.value
  const x = clamp(source.x + offset, 8, width - 18)
  const y = clamp(source.y + offset, 8, height - 18)
  insert({ ...source, id: crypto.randomUUID(), layerId: activeLayerId.value, x, y })
}

function restore(snapshot: Project) {
  project.value = snapshot
  select(selected.value?.id ?? null)
  if (!snapshot.layers.some((layer) => layer.id === activeLayerId.value)) {
    activeLayerId.value = snapshot.layers.at(-1)!.id
  }
}

function undo() {
  endColorEdit()
  canvas.value?.finishEditing()
  const previous = past.value.at(-1)
  if (!previous) return
  future.value = [...future.value, project.value]
  past.value = past.value.slice(0, -1)
  restore(previous)
}

function redo() {
  endColorEdit()
  canvas.value?.finishEditing()
  const next = future.value.at(-1)
  if (!next) return
  past.value = [...past.value, project.value]
  future.value = future.value.slice(0, -1)
  restore(next)
}

function replaceProject(next: Project, source: ProjectFile | null) {
  project.value = next
  saved.value = next
  file.value = source
  activeLayerId.value = (next.layers.filter((layer) => layer.visible && !layer.locked).at(-1) ?? next.layers.at(-1)!).id
  past.value = []
  future.value = []
  select(null)
  tool.value = 'select'
  canvas.value?.fit()
}

async function saveProject(saveAs = false) {
  const snapshot = project.value
  const output = await window.desktop.save(JSON.stringify(snapshot, null, 2), file.value?.path ?? null, saveAs)
  if (!output) return false
  file.value = output
  saved.value = snapshot
  notify('工程已保存')
  return true
}

async function confirmChanges() {
  if (!dirty.value) return true
  const choice = await window.desktop.confirmChanges()
  if (choice === 'save') return saveProject()
  return choice === 'discard'
}

async function exportToFile(format: ImageFormat) {
  if (busy.value) return
  canvas.value?.finishEditing()
  busy.value = true
  try {
    const bytes = await exportImage(project.value, format)
    const output = await window.desktop.exportImage(format, bytes, file.value?.name ?? null)
    if (output) notify(`已导出 ${output.name}`)
  } catch (error) {
    const details = error instanceof Error ? error.message.replace(/^.*?Error: /, '') : ''
    notify(details || '图像导出失败，请重试。', true)
  } finally {
    busy.value = false
  }
}

async function fileAction(action: 'open' | 'new' | 'save' | 'saveAs' | 'close') {
  endColorEdit()
  if (fileMenu.value) fileMenu.value.open = false
  if (busy.value) return
  canvas.value?.finishEditing()
  busy.value = true
  try {
    if (action === 'save' || action === 'saveAs') {
      await saveProject(action === 'saveAs')
      return
    }
    if (!await confirmChanges()) return
    if (action === 'close') {
      window.desktop.close()
      return
    }
    if (action === 'new') {
      replaceProject(blankProject(), null)
      return
    }
    const input = await window.desktop.open()
    if (!input) return
    try {
      replaceProject(parseProject(input.content), { name: input.name, path: input.path })
      notify('工程已打开')
    } catch {
      notify('无法读取此工程，请选择有效的墨线工程文件。', true)
    }
  } catch (error) {
    const details = error instanceof Error ? error.message.replace(/^.*?Error: /, '') : ''
    notify(details || '文件操作失败，请重试。', true)
  } finally {
    busy.value = false
  }
}

function adjustZoom(factor: number) {
  canvas.value?.setZoom(Math.round(zoom.value * factor * 100) / 100)
}

function closeMenu(event: PointerEvent) {
  if (fileMenu.value && !fileMenu.value.contains(event.target as Node)) fileMenu.value.open = false
  if (snapMenu.value && !snapMenu.value.contains(event.target as Node)) snapMenu.value.open = false
}

function onKeyDown(event: KeyboardEvent) {
  if (event.isComposing || busy.value) return
  const key = event.key.toLowerCase()
  if (key === 'escape' && snapMenu.value?.open) {
    snapMenu.value.open = false
    return
  }
  if (key === 'escape' && fileMenu.value?.open) {
    fileMenu.value.open = false
    fileMenu.value.querySelector('summary')?.focus()
    return
  }
  if (event.ctrlKey || event.metaKey) {
    const actions = {
      s: () => fileAction(event.shiftKey ? 'saveAs' : 'save'),
      o: () => fileAction('open'),
      n: () => fileAction('new'),
    }
    const action = actions[key as keyof typeof actions]
    if (action) {
      event.preventDefault()
      if (!event.repeat) void action()
      return
    }
  }
  if (key === 'escape' && showHelp.value) {
    showHelp.value = false
    return
  }
  if ((event.target as HTMLElement | null)?.closest('input, select, textarea')) return
  if (event.ctrlKey || event.metaKey) {
    const actions = { c: copy, v: paste, z: event.shiftKey ? redo : undo, y: redo, '0': () => canvas.value?.fit() }
    const action = actions[key as keyof typeof actions]
    if (action) {
      event.preventDefault()
      if (!event.repeat) action()
    }
    return
  }
  if (event.altKey) return
  const direction = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key]
  if (direction && selected.value && !showHelp.value && !fileMenu.value?.open) {
    event.preventDefault()
    const step = event.shiftKey ? 10 : 1
    updateSelected({ x: selected.value.x + direction[0] * step, y: selected.value.y + direction[1] * step })
    return
  }
  const nextTool = tools.find((item) => item.key.toLowerCase() === key)
  if (nextTool) chooseTool(nextTool.id)
  if (key === 'escape') {
    chooseTool('select')
    select(null)
  }
  if (key === 'delete' || key === 'backspace') {
    event.preventDefault()
    remove()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('pointerdown', closeMenu)
  window.desktop.onCloseRequest(() => { void fileAction('close') })
})

onBeforeUnmount(() => {
  clearTimeout(messageTimer)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('pointerdown', closeMenu)
})
</script>

<template>
  <div class="window">
    <header class="titlebar">
      <div class="brand">
        <div class="brand-icon"><Slash :size="15" :stroke-width="3" /></div>
        <strong>墨线</strong>
      </div>
      <details ref="fileMenu" class="file-menu">
        <summary class="menu-trigger">文件<ChevronDown :size="11" /></summary>
        <div class="file-menu-items" aria-label="文件操作">
          <button aria-label="新建" :disabled="busy" @click="fileAction('new')"><FilePlus2 :size="14" /><span>新建</span><kbd>Ctrl+N</kbd></button>
          <button aria-label="打开" :disabled="busy" @click="fileAction('open')"><FolderOpen :size="14" /><span>打开</span><kbd>Ctrl+O</kbd></button>
          <div class="menu-divider"></div>
          <button aria-label="保存" :disabled="busy" @click="fileAction('save')"><ArrowDownToLine :size="14" /><span>保存</span><kbd>Ctrl+S</kbd></button>
          <button aria-label="另存为" :disabled="busy" @click="fileAction('saveAs')"><ArrowUpRight :size="14" /><span>另存为</span><kbd>Ctrl+Shift+S</kbd></button>
        </div>
      </details>
      <button class="menu-trigger" :aria-expanded="showHelp" title="快捷键帮助" @click="showHelp = !showHelp">帮助</button>
    </header>

    <nav class="command-bar" aria-label="工程操作">
      <div class="command-group history">
        <button class="icon-button" :disabled="busy || past.length === 0" title="撤销 (Ctrl+Z)" aria-label="撤销" @click="undo"><Undo2 :size="15" /></button>
        <button class="icon-button" :disabled="busy || future.length === 0" title="重做 (Ctrl+Y)" aria-label="重做" @click="redo"><Redo2 :size="15" /></button>
      </div>
      <div class="document-title" :title="title + '.moxian'">
        <span>{{ title }}.moxian</span>
        <span v-if="dirty" class="dirty-dot" title="有未保存的更改"></span>
      </div>
      <div class="command-group output-tools">
        <button class="command snap-button" :aria-pressed="snap.enabled" title="吸附总开关；按住 Alt 临时跳过" @click="snap.enabled = !snap.enabled"><Magnet :size="14" />吸附</button>
        <details ref="snapMenu" class="snap-settings">
          <summary class="icon-button" aria-label="吸附设置" title="吸附设置"><Settings2 :size="14" /></summary>
          <div class="snap-settings-panel">
            <strong>吸附设置</strong>
            <label><input v-model="snap.enabled" type="checkbox" />启用吸附</label>
            <label><input v-model="snap.alignment" type="checkbox" />对象与画布对齐</label>
            <label><input v-model="snap.lineDirection" type="checkbox" />Shift 约束水平 / 垂直直线</label>
            <label><input v-model="snap.rotation" type="checkbox" />旋转吸附到 0° / 90° / 180° / 270°</label>
            <label class="snap-distance">对齐距离<input v-model.number="snap.distance" type="range" min="1" max="8" step="1" aria-label="对齐吸附距离" /><span>{{ snap.distance }}px</span></label>
            <small>按住 Alt 临时跳过吸附，设置自动保留。</small>
          </div>
        </details>
        <button class="command export-button" :disabled="busy" title="导出 PNG" aria-label="导出 PNG" @click="exportToFile('png')">导出 PNG</button>
        <button class="command export-button" :disabled="busy" title="导出 SVG" aria-label="导出 SVG" @click="exportToFile('svg')">导出 SVG</button>
      </div>
    </nav>

    <main class="editor" :class="{ 'layers-collapsed': layersCollapsed }" :inert="busy">
      <aside class="toolbox" aria-label="绘图工具">
        <button
          v-for="item in tools"
          :key="item.id"
          class="tool"
          :class="{ 'is-active': tool === item.id, 'tool-divider': item.id === 'line' }"
          :aria-pressed="tool === item.id"
          :aria-label="item.label"
          :title="item.label + ' (' + item.key + ')'"
          @click="chooseTool(item.id)"
        >
          <component :is="item.icon" :size="18" :stroke-width="1.8" />
          <kbd>{{ item.key }}</kbd>
        </button>
      </aside>

      <aside class="layers-sidebar" aria-label="图层面板">
        <div class="sidebar-heading">
          <h2 v-show="!layersCollapsed"><Layers2 :size="14" />图层</h2>
          <button
            class="icon-button layers-toggle"
            :title="layersCollapsed ? '展开图层栏' : '收起图层栏'"
            :aria-label="layersCollapsed ? '展开图层栏' : '收起图层栏'"
            :aria-expanded="!layersCollapsed"
            aria-controls="layer-panel-content"
            @click="layersCollapsed = !layersCollapsed"
          >
            <PanelLeftOpen v-if="layersCollapsed" :size="15" />
            <PanelLeftClose v-else :size="15" />
          </button>
        </div>
        <div v-show="!layersCollapsed" id="layer-panel-content" class="layer-panel-content">
          <LayerPanel
            :layers="project.layers"
            :objects="project.objects"
            :active-id="activeLayer.id"
            @create="createLayer"
            @select="selectLayer"
            @update="updateLayer"
            @move="moveLayer"
            @remove="removeLayer"
          />
        </div>
      </aside>

      <div class="workbench">
        <CanvasView
          ref="canvas"
          :project="project"
          :tool="tool"
          :active-layer-id="activeLayer.id"
          :snap="snap"
          :selected-id="selectedId"
          @select="select"
          @insert="insert"
          @update="update"
          @zoom="zoom = $event"
          @cursor="cursorPosition = $event"
        />
        <div v-if="message" class="toast" :class="{ 'toast-error': messageIsError }" role="status">{{ message }}</div>
      </div>

      <aside class="inspector" aria-label="属性面板">
        <div class="inspector-heading">
          <h2>属性</h2>
          <button v-if="selected" class="icon-button" title="返回画布属性" aria-label="返回画布属性" @click="select(null)"><X :size="14" /></button>
        </div>

        <template v-if="selected">
          <div class="object-heading">
            <component :is="tools.find((item) => item.id === selected?.kind)?.icon" :size="17" />
            <strong>{{ shapeNames[selected.kind] }}</strong>
            <div class="command-spacer"></div>
            <button class="icon-button" aria-label="复制对象" title="复制 (Ctrl+C)" @click="copy"><Copy :size="14" /></button>
            <button class="icon-button destructive" aria-label="删除对象" title="删除 (Delete)" @click="remove"><Trash2 :size="15" /></button>
          </div>

          <section class="property-section" aria-label="对象叠放顺序">
            <h3>排列</h3>
            <div class="object-order-controls">
              <button class="command" :disabled="!canMoveForward" title="在当前图层中上移一层" @click="arrangeObject('forward')"><ArrowUp :size="14" />上移一层</button>
              <button class="command" :disabled="!canMoveBackward" title="在当前图层中下移一层" @click="arrangeObject('backward')"><ArrowDown :size="14" />下移一层</button>
              <button class="command" :disabled="!canMoveForward" title="移到当前图层最前面" @click="arrangeObject('front')"><ArrowUpToLine :size="14" />置顶</button>
              <button class="command" :disabled="!canMoveBackward" title="移到当前图层最后面" @click="arrangeObject('back')"><ArrowDownToLine :size="14" />置底</button>
            </div>
          </section>

          <section class="property-section">
            <h3>变换</h3>
            <div class="field-row">
              <label class="number-field"><span>X</span><input type="number" aria-label="X 坐标" :value="Number(selected.x.toFixed(1))" @change="updateNumber($event, 'x', selected.x, -4096, 4096)" /></label>
              <label class="number-field"><span>Y</span><input type="number" aria-label="Y 坐标" :value="Number(selected.y.toFixed(1))" @change="updateNumber($event, 'y', selected.y, -4096, 4096)" /></label>
            </div>
            <label class="stacked-field"><span class="field-label">旋转角度</span><div class="number-field"><input type="number" aria-label="旋转角度" :value="Number(selected.rotation.toFixed(1))" @change="updateNumber($event, 'rotation', selected.rotation, -360, 360)" /><span>°</span></div></label>
            <label class="stacked-field">
              <span class="field-label">所属图层</span>
              <select aria-label="所属图层" :value="selected.layerId" @change="updateSelected({ layerId: ($event.target as HTMLSelectElement).value })">
                <option v-for="layer in editableLayers" :key="layer.id" :value="layer.id">{{ layer.name }}</option>
              </select>
            </label>
          </section>

          <section v-if="selected.kind === 'text'" class="property-section">
            <h3>文字</h3>
            <label class="stacked-field">
              <span class="field-label">字体</span>
              <select :value="selected.fontFamily" @change="updateSelected({ fontFamily: ($event.target as HTMLSelectElement).value })">
                <option v-for="(font, index) in fonts" :key="font" :value="font">{{ fontNames[index] }}</option>
              </select>
            </label>
            <label class="stacked-field"><span class="field-label">字号</span><div class="number-field"><input type="number" aria-label="字号" min="6" max="200" :value="selected.fontSize" @change="updateNumber($event, 'fontSize', selected.fontSize, 6, 200, true)" /><span>px</span></div></label>
            <ColorField @begin="beginColorEdit" @end="endColorEdit" label="文字颜色" :value="selected.fill" palette @change="updateSelected({ fill: $event })" />
          </section>
          <template v-else>
          <section v-if="'fill' in selected" class="property-section">
            <h3>填充</h3>
            <ColorField @begin="beginColorEdit" @end="endColorEdit" label="填充颜色" :value="selected.fill" palette @change="updateSelected({ fill: $event })" />
          </section>
          <section class="property-section">
            <h3>描边</h3>
            <ColorField @begin="beginColorEdit" @end="endColorEdit" label="描边颜色" :value="selected.stroke" :palette="!('fill' in selected)" @change="updateSelected({ stroke: $event })" />
            <label class="stacked-field"><span class="field-label">线宽</span><div class="number-field"><input type="number" aria-label="线宽" min="1" max="40" :value="selected.strokeWidth" @change="updateNumber($event, 'strokeWidth', selected.strokeWidth, 1, 40, true)" /><span>px</span></div></label>
          </section>
          </template>
        </template>

        <template v-else>
          <section class="property-section paper-section">
            <h3>画布尺寸</h3>
            <div class="field-row">
              <label class="stacked-field"><span class="field-label">宽度</span><div class="number-field"><input type="number" aria-label="宽度" min="200" max="4096" :value="project.width" @change="updateNumber($event, 'width', project.width, 200, 4096, true)" /><span>px</span></div></label>
              <label class="stacked-field"><span class="field-label">高度</span><div class="number-field"><input type="number" aria-label="高度" min="200" max="4096" :value="project.height" @change="updateNumber($event, 'height', project.height, 200, 4096, true)" /><span>px</span></div></label>
            </div>
          </section>
          <section class="property-section">
            <h3>画布外观</h3>
            <ColorField @begin="beginColorEdit" @end="endColorEdit" label="背景色" :value="project.background" palette @change="setBackground" />
          </section>
          <div class="inspector-hint"><MousePointer2 :size="15" /><span>选中图形后，可在此调整样式。</span></div>
        </template>
      </aside>
    </main>

    <footer class="statusbar">
      <div class="status-tool"><component :is="selectedTool.icon" :size="14" /><b>{{ selectedTool.label }}</b></div>
      <span class="status-hint">{{ statusHint }}</span>
      <span class="command-spacer"></span>
      <span class="cursor-position" aria-label="画布坐标">X {{ cursorPosition?.x ?? '—' }}<span>Y {{ cursorPosition?.y ?? '—' }}</span><span class="coordinate-unit">px</span></span>
      <span class="active-layer-status" :title="'当前图层 ' + activeLayer.name"><Layers2 :size="13" /><span>{{ activeLayer.name }}</span></span>
      <span class="object-count">{{ project.objects.length }} 个对象</span>
      <div class="zoom-controls" aria-label="画布缩放">
        <button class="icon-button" title="适合窗口 (Ctrl+0)" aria-label="适合窗口" @click="canvas?.fit()"><Maximize :size="12" /></button>
        <button class="icon-button" title="缩小画布" aria-label="缩小画布" @click="adjustZoom(0.8)"><Minus :size="15" /></button>
        <button class="zoom-value" title="实际大小 (100%)" @click="canvas?.setZoom(1)">{{ Math.round(zoom * 100) }}%</button>
        <button class="icon-button" title="放大画布" aria-label="放大画布" @click="adjustZoom(1.25)"><Plus :size="15" /></button>
      </div>
    </footer>

    <div v-if="showHelp" class="help-scrim" @click.self="showHelp = false">
      <section class="help-card" role="dialog" aria-modal="true" aria-label="快捷键">
        <div class="help-heading"><h2>快捷键</h2><button class="icon-button" aria-label="关闭快捷键" @click="showHelp = false"><X :size="17" /></button></div>
        <dl>
          <div><dt>新建 / 打开 / 保存</dt><dd><kbd>Ctrl+N</kbd><kbd>Ctrl+O</kbd><kbd>Ctrl+S</kbd></dd></div>
          <div><dt>另存为</dt><dd><kbd>Ctrl+Shift+S</kbd></dd></div>
          <div><dt>撤销 / 重做</dt><dd><kbd>Ctrl+Z</kbd><kbd>Ctrl+Y</kbd></dd></div>
          <div><dt>复制 / 粘贴</dt><dd><kbd>Ctrl+C</kbd><kbd>Ctrl+V</kbd></dd></div>
          <div><dt>删除对象</dt><dd><kbd>Delete</kbd></dd></div>
          <div><dt>平移画布</dt><dd><kbd>空格 + 拖动</kbd></dd></div>
          <div><dt>临时关闭吸附</dt><dd><kbd>Alt + 拖动</kbd></dd></div>
          <div><dt>缩放 / 适合窗口</dt><dd><kbd>滚轮</kbd><kbd>Ctrl+0</kbd></dd></div>
        </dl>
        <div class="help-footer"><ArrowUpRight :size="13" />将鼠标移到左侧工具图标上可查看名称与快捷键</div>
      </section>
    </div>
  </div>
</template>

