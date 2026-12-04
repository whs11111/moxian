<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  ArrowDownToLine, ArrowUpRight, ChevronDown, Circle, CircleHelp, Copy, FilePlus2, FolderOpen,
  Hand, Layers2, Maximize, Minus, MousePointer2, Pencil, Plus, Redo2, Scan, Slash, Square,
  Trash2, Type, Undo2, X,
} from 'lucide-vue-next'
import CanvasView from './CanvasView.vue'
import ColorField from './ColorField.vue'
import { blankProject, clamp, fontNames, fonts, parseProject, shapeNames, type Project, type Shape, type Tool } from './project'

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

const selected = computed(() => project.value.objects.find((object) => object.id === selectedId.value))
const dirty = computed(() => project.value !== saved.value)
const title = computed(() => file.value?.name.replace(/\.(moxian|json)$/i, '') || '未命名图稿')
const selectedTool = computed(() => tools.find((item) => item.id === tool.value)!)

watch(title, (value) => { document.title = `${value} · 墨线` }, { immediate: true })

function notify(value: string, error = false) {
  clearTimeout(messageTimer)
  message.value = value
  messageIsError.value = error
  messageTimer = setTimeout(() => { message.value = '' }, error ? 6500 : 2400)
}

function commit(next: Project) {
  past.value = [...past.value.slice(-59), project.value]
  future.value = []
  project.value = next
}

function select(id: string | null) {
  selectedId.value = id
}

function chooseTool(value: Tool) {
  canvas.value?.finishEditing()
  tool.value = value
  if (value !== 'select') select(null)
}

function insert(shape: Shape) {
  commit({ ...project.value, objects: [...project.value.objects, shape] })
  select(shape.id)
  tool.value = 'select'
}

function update(shape: Shape) {
  commit({
    ...project.value,
    objects: project.value.objects.map((object) => object.id === shape.id ? shape : object),
  })
}

function updateSelected(fields: Record<string, number | string>) {
  if (!selected.value) return
  const object = selected.value
  if (Object.entries(fields).every(([key, value]) => object[key as keyof Shape] === value)) return
  update({ ...object, ...fields })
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
  insert({ ...source, id: crypto.randomUUID(), x, y })
}

function restore(snapshot: Project) {
  project.value = snapshot
  if (!selected.value) select(null)
}

function undo() {
  canvas.value?.finishEditing()
  const previous = past.value.at(-1)
  if (!previous) return
  future.value = [...future.value, project.value]
  past.value = past.value.slice(0, -1)
  restore(previous)
}

function redo() {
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

async function fileAction(action: 'open' | 'new' | 'save' | 'saveAs' | 'close') {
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

function onKeyDown(event: KeyboardEvent) {
  if (event.isComposing || busy.value) return
  const key = event.key.toLowerCase()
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
  window.desktop.onCloseRequest(() => { void fileAction('close') })
})

onBeforeUnmount(() => {
  clearTimeout(messageTimer)
  window.removeEventListener('keydown', onKeyDown)
})
</script>

<template>
  <div class="window">
    <header class="titlebar">
      <div class="brand">
        <div class="brand-icon"><Slash :size="20" :stroke-width="3.6" /></div>
        <strong>墨线</strong>
        <span class="brand-caption">矢量绘图</span>
      </div>
      <div class="document-title" :title="title">
        <span>{{ title }}</span>
        <span v-if="dirty" class="dirty-dot" title="有未保存的更改"></span>
      </div>
    </header>

    <nav class="command-bar" aria-label="工程操作">
      <div class="command-group">
        <button class="command primary" :disabled="busy" title="新建 (Ctrl+N)" @click="fileAction('new')"><FilePlus2 :size="16" />新建</button>
        <button class="command" :disabled="busy" title="打开 (Ctrl+O)" @click="fileAction('open')"><FolderOpen :size="17" />打开</button>
        <button class="command" :disabled="busy" title="保存 (Ctrl+S)" @click="fileAction('save')"><ArrowDownToLine :size="16" />保存</button>
        <button class="icon-button save-as" :disabled="busy" title="另存为 (Ctrl+Shift+S)" aria-label="另存为" @click="fileAction('saveAs')"><ChevronDown :size="15" /></button>
      </div>
      <div class="command-group history">
        <button class="icon-button" :disabled="busy || past.length === 0" title="撤销 (Ctrl+Z)" aria-label="撤销" @click="undo"><Undo2 :size="17" /></button>
        <button class="icon-button" :disabled="busy || future.length === 0" title="重做 (Ctrl+Y)" aria-label="重做" @click="redo"><Redo2 :size="17" /></button>
      </div>
      <div class="command-spacer"></div>
      <button class="command help-trigger" :aria-expanded="showHelp" @click="showHelp = !showHelp"><CircleHelp :size="16" />快捷键</button>
    </nav>

    <main class="editor" :inert="busy">
      <aside class="toolbox" aria-label="绘图工具">
        <h2>绘图工具</h2>
        <button
          v-for="item in tools"
          :key="item.id"
          class="tool"
          :class="{ 'is-active': tool === item.id, 'tool-divider': item.id === 'line' }"
          :aria-pressed="tool === item.id"
          :title="item.label + ' (' + item.key + ')'"
          @click="chooseTool(item.id)"
        >
          <component :is="item.icon" :size="18" :stroke-width="1.8" />
          <span>{{ item.label }}</span><kbd>{{ item.key }}</kbd>
        </button>
        <div class="toolbox-foot">
          <Hand :size="15" />
          <div><b>空格 + 拖动</b><span>临时平移画布</span></div>
        </div>
      </aside>

      <div class="workbench">
        <div class="workbench-header">
          <span><Scan :size="14" />画布</span>
          <button class="fit-button" title="适合窗口 (Ctrl+0)" @click="canvas?.fit()"><Maximize :size="13" />适合窗口</button>
        </div>
        <CanvasView
          ref="canvas"
          :project="project"
          :tool="tool"
          :selected-id="selectedId"
          @select="select"
          @insert="insert"
          @update="update"
          @zoom="zoom = $event"
        />
        <div v-if="message" class="toast" :class="{ 'toast-error': messageIsError }" role="status">{{ message }}</div>
      </div>

      <aside class="inspector" aria-label="属性面板">
        <div class="inspector-heading">
          <h2>属性</h2>
          <button v-if="selected" class="icon-button" title="返回画布属性" aria-label="返回画布属性" @click="select(null)"><X :size="15" /></button>
          <span v-else class="panel-icon"><Layers2 :size="16" /></span>
        </div>

        <template v-if="selected">
          <div class="object-heading">
            <component :is="tools.find((item) => item.id === selected?.kind)?.icon" :size="17" />
            <strong>{{ shapeNames[selected.kind] }}</strong>
            <div class="command-spacer"></div>
            <button class="icon-button" aria-label="复制对象" title="复制 (Ctrl+C)" @click="copy"><Copy :size="14" /></button>
            <button class="icon-button destructive" aria-label="删除对象" title="删除 (Delete)" @click="remove"><Trash2 :size="15" /></button>
          </div>

          <section class="property-section">
            <h3>位置与角度</h3>
            <div class="field-row">
              <label class="number-field"><span>X</span><input type="number" aria-label="X 坐标" :value="Number(selected.x.toFixed(1))" @change="updateNumber($event, 'x', selected.x, -4096, 4096)" /></label>
              <label class="number-field"><span>Y</span><input type="number" aria-label="Y 坐标" :value="Number(selected.y.toFixed(1))" @change="updateNumber($event, 'y', selected.y, -4096, 4096)" /></label>
            </div>
            <label class="stacked-field"><span class="field-label">旋转角度</span><div class="number-field"><input type="number" aria-label="旋转角度" :value="Number(selected.rotation.toFixed(1))" @change="updateNumber($event, 'rotation', selected.rotation, -360, 360)" /><span>°</span></div></label>
          </section>

          <section v-if="selected.kind === 'text'" class="property-section">
            <h3>文字样式</h3>
            <label class="stacked-field">
              <span class="field-label">字体</span>
              <select :value="selected.fontFamily" @change="updateSelected({ fontFamily: ($event.target as HTMLSelectElement).value })">
                <option v-for="(font, index) in fonts" :key="font" :value="font">{{ fontNames[index] }}</option>
              </select>
            </label>
            <label class="stacked-field"><span class="field-label">字号</span><div class="number-field"><input type="number" aria-label="字号" min="6" max="200" :value="selected.fontSize" @change="updateNumber($event, 'fontSize', selected.fontSize, 6, 200, true)" /><span>px</span></div></label>
            <ColorField label="文字颜色" :value="selected.fill" palette @change="updateSelected({ fill: $event })" />
          </section>
          <section v-else class="property-section">
            <h3>外观</h3>
            <ColorField v-if="'fill' in selected" label="填充" :value="selected.fill" palette @change="updateSelected({ fill: $event })" />
            <ColorField label="描边" :value="selected.stroke" :palette="!('fill' in selected)" @change="updateSelected({ stroke: $event })" />
            <label class="stacked-field"><span class="field-label">线宽</span><div class="number-field"><input type="number" aria-label="线宽" min="1" max="40" :value="selected.strokeWidth" @change="updateNumber($event, 'strokeWidth', selected.strokeWidth, 1, 40, true)" /><span>px</span></div></label>
          </section>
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
            <ColorField label="背景色" :value="project.background" palette @change="setBackground" />
          </section>
          <div class="inspector-hint"><MousePointer2 :size="15" /><span>选中图形后，可在此调整样式。</span></div>
        </template>
      </aside>
    </main>

    <footer class="statusbar">
      <div class="status-tool"><component :is="selectedTool.icon" :size="14" /><b>{{ selectedTool.label }}</b></div>
      <span class="status-hint">{{ hints[tool] }}</span>
      <span class="command-spacer"></span>
      <span class="object-count">{{ project.objects.length }} 个对象</span>
      <div class="zoom-controls" aria-label="画布缩放">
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
          <div><dt>缩放 / 适合窗口</dt><dd><kbd>滚轮</kbd><kbd>Ctrl+0</kbd></dd></div>
        </dl>
        <div class="help-footer"><ArrowUpRight :size="13" />工具栏右侧标有各绘图工具的快捷键</div>
      </section>
    </div>
  </div>
</template>
