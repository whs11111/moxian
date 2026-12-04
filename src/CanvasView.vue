<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import Konva from 'konva'
import { makeNode, shapeAttrs } from './drawing'
import { clamp, isPath, newShape, objectsByLayer, type Point, type Project, type Shape, type Tool } from './project'
import { anchors, nearestGuide, type SnapTargets } from './snapping'
import { type snapSettings } from './preferences'

const props = defineProps<{
  project: Project
  tool: Tool
  selectedId: string | null
  activeLayerId: string
  snap: typeof snapSettings
}>()
const emit = defineEmits<{
  select: [id: string | null]
  insert: [shape: Shape]
  update: [shape: Shape]
  zoom: [value: number]
  cursor: [point: Point | null]
}>()

type TextShape = Extract<Shape, { kind: 'text' }>
type CanvasEvent = Konva.KonvaEventObject<PointerEvent>

const viewport = ref<HTMLElement>()
const surface = ref<HTMLDivElement>()
const topRuler = ref<HTMLCanvasElement>()
const leftRuler = ref<HTMLCanvasElement>()
const textInput = ref<HTMLTextAreaElement>()
const editing = shallowRef<TextShape>()
const text = ref('')
const zoom = ref(1)
const origin = ref<Point>({ x: 0, y: 0 })
const rulerSize = 20
let cursorInside = false
const space = ref(false)
const panning = ref(false)
const outsidePaper = ref(false)
let stage: Konva.Stage
let layer: Konva.Layer
let camera: Konva.Group
let paper: Konva.Rect
let objects: Konva.Group
let transformer: Konva.Transformer
let verticalGuide: Konva.Line
let horizontalGuide: Konva.Line
let observer: ResizeObserver
let fitMode = true
let rotationBase = 0
let panStart: { pointer: Point; origin: Point } | undefined
let pending: { start: Point; shape: Shape; node: Konva.Shape; targets?: SnapTargets } | undefined
let dragTargets: SnapTargets | undefined
const nodes = new Map<string, Konva.Shape>()
const minZoom = 0.08
const maxZoom = 4
const rotationCursor = 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M19 10a7 7 0 1 0-2 8M19 4v6h-6" fill="none" stroke="white" stroke-width="4"/><path d="M19 10a7 7 0 1 0-2 8M19 4v6h-6" fill="none" stroke="#0D99FF" stroke-width="2"/></svg>') + '") 12 12, grab'
const editableLayer = computed(() => props.project.layers.find((layer) =>
  layer.id === props.activeLayerId && layer.visible && !layer.locked))

const cursor = computed(() => {
  if (panning.value) return 'grabbing'
  if (space.value || props.tool === 'hand' || outsidePaper.value) return 'grab'
  if (!editableLayer.value && props.tool !== 'select') return 'not-allowed'
  if (props.tool === 'text') return 'text'
  return props.tool === 'select' ? 'default' : 'crosshair'
})

const editorStyle = computed(() => {
  const shape = editing.value
  if (!shape) return
  const node = nodes.get(shape.id)
  return {
    left: `${rulerSize + origin.value.x + shape.x * zoom.value}px`,
    top: `${rulerSize + origin.value.y + shape.y * zoom.value}px`,
    fontFamily: shape.fontFamily,
    fontSize: `${shape.fontSize * zoom.value}px`,
    width: `${Math.max(100, (node?.width() ?? 0) + 12) * zoom.value}px`,
    minHeight: `${Math.max(38, shape.fontSize * 1.25) * zoom.value}px`,
    color: shape.fill,
    transform: `rotate(${shape.rotation}deg) matrix(1, ${shape.skewY ?? 0}, ${shape.skewX ?? 0}, 1, 0, 0) scale(${shape.scaleX}, ${shape.scaleY})`,
  }
})

function drawRulers() {
  if (!stage) return
  const scale = zoom.value
  const magnitude = 10 ** Math.floor(Math.log10(80 / scale))
  const major = [1, 2, 5, 10].map((value) => value * magnitude).find((step) => step * scale >= 64)!
  const minor = major / 5
  const ratio = window.devicePixelRatio || 1
  const axes = [
    { canvas: topRuler.value, horizontal: true, length: stage.width(), offset: origin.value.x },
    { canvas: leftRuler.value, horizontal: false, length: stage.height(), offset: origin.value.y },
  ]
  for (const { canvas, horizontal, length, offset } of axes) {
    if (!canvas || length <= 0) continue
    const width = horizontal ? length : rulerSize
    const height = horizontal ? rulerSize : length
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    const context = canvas.getContext('2d')!
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.fillStyle = '#1E2024'
    context.fillRect(0, 0, width, height)
    context.strokeStyle = '#52565E'
    context.fillStyle = '#8C919B'
    context.font = '9px "DM Sans", sans-serif'
    context.textBaseline = 'middle'
    context.lineWidth = 1 / ratio
    const first = Math.ceil(-offset / scale / minor)
    const last = Math.floor((length - offset) / scale / minor)
    for (let index = first; index <= last; index += 1) {
      const world = index * minor
      const position = (Math.round((offset + world * scale) * ratio) + 0.5) / ratio
      const majorTick = index % 5 === 0
      const tickStart = majorTick ? 11 : 16
      context.beginPath()
      if (horizontal) {
        context.moveTo(position, tickStart)
        context.lineTo(position, rulerSize)
      } else {
        context.moveTo(tickStart, position)
        context.lineTo(rulerSize, position)
      }
      context.stroke()
      if (!majorTick) continue
      const label = String(Math.round(world))
      if (horizontal) context.fillText(label, position + 4, 7)
      else {
        context.save()
        context.translate(7, position - 4)
        context.rotate(-Math.PI / 2)
        context.fillText(label, 0, 0)
        context.restore()
      }
    }
  }
}

function updateCursor() {
  const pointer = stage.getPointerPosition()
  if (!cursorInside || !pointer) return
  const point = canvasPoint(pointer)
  emit('cursor', { x: Math.round(point.x), y: Math.round(point.y) })
}

function leaveCanvas() {
  cursorInside = false
  outsidePaper.value = false
  emit('cursor', null)
}

function syncSelection() {
  if (!stage) return
  const canSelect = props.tool === 'select' && !space.value
  const layers = new Map(props.project.layers.map((layer) => [layer.id, layer]))
  for (const shape of props.project.objects) {
    const node = nodes.get(shape.id)
    const layer = layers.get(shape.layerId)
    if (!node || !layer) continue
    node.visible(layer.visible && editing.value?.id !== shape.id)
    node.listening(!layer.locked && (canSelect || props.tool === 'text'))
    node.draggable(!layer.locked && canSelect)
  }
  const node = props.selectedId ? nodes.get(props.selectedId) : undefined
  const showHandles = canSelect && node && node.visible() && node.draggable() && !editing.value
  transformer.nodes(showHandles ? [node] : [])
  transformer.rotation(0)
  const selected = props.project.objects.find((shape) => shape.id === props.selectedId)
  transformer.resizeEnabled(selected?.kind !== 'text')
  const initialRotation = node?.rotation() ?? 0
  rotationBase = initialRotation
  updateRotationSnaps()
  transformer.forceUpdate()
}

function updateRotationSnaps(bypass = false) {
  transformer.rotationSnaps(props.snap.enabled && props.snap.rotation && !bypass
    ? [0, 90, 180, 270].map((angle) => angle - rotationBase) : [])
}

function syncProject() {
  if (!stage) return
  const { width, height, background, objects: shapes } = props.project
  paper.setAttrs({ width, height, fill: background })
  objects.clip({ x: 0, y: 0, width, height })
  const ids = new Set(shapes.map((shape) => shape.id))
  for (const [id, node] of nodes) {
    if (ids.has(id)) continue
    node.destroy()
    nodes.delete(id)
  }
  const grouped = objectsByLayer(props.project)
  for (const layer of props.project.layers) {
    for (const shape of grouped.get(layer.id) ?? []) {
      const existing = nodes.get(shape.id)
      const node = existing ?? makeNode(shape)
      if (existing) node.setAttrs(shapeAttrs(shape))
      else {
        nodes.set(shape.id, node)
        node.on('dragstart', () => { dragTargets = props.snap.enabled && props.snap.alignment ? collectTargets(node) : undefined })
        node.dragBoundFunc((position, event: PointerEvent) => snapDrag(node, position, event.altKey))
        node.on('dragend', () => {
          dragTargets = undefined
          clearGuides()
          updateTransform(node)
        })
        node.on('transformend', () => {
          updateTransform(node)
          transformer.rotation(0)
          transformer.forceUpdate()
        })
        objects.add(node)
      }
      node.moveToTop()
    }
  }
  syncSelection()
}

function collectTargets(exclude?: Konva.Shape) {
  const { width, height } = props.project
  const targets = anchors({ x: 0, y: 0, width, height })
  for (const node of nodes.values()) {
    if (!node.visible() || node === exclude) continue
    const box = node.getClientRect({ relativeTo: camera, skipStroke: true })
    if (box.x + box.width < 0 || box.x > width || box.y + box.height < 0 || box.y > height) continue
    const points = anchors(box)
    targets.x.push(...points.x.filter((value) => value >= 0 && value <= width))
    targets.y.push(...points.y.filter((value) => value >= 0 && value <= height))
  }
  return targets
}

function clearGuides() {
  verticalGuide?.hide()
  horizontalGuide?.hide()
}

function snapAxes(moving: SnapTargets, targets?: SnapTargets) {
  clearGuides()
  if (!props.snap.enabled || !props.snap.alignment || !targets) return { x: 0, y: 0 }
  const tolerance = props.snap.distance / zoom.value
  const x = nearestGuide(moving.x, targets.x, tolerance)
  const y = nearestGuide(moving.y, targets.y, tolerance)
  if (x) verticalGuide.points([x.stop, 0, x.stop, props.project.height]).show()
  if (y) horizontalGuide.points([0, y.stop, props.project.width, y.stop]).show()
  return { x: x?.shift ?? 0, y: y?.shift ?? 0 }
}

function snapPoint(point: Point, targets?: SnapTargets) {
  const shift = snapAxes({ x: [point.x], y: [point.y] }, targets)
  return { x: point.x + shift.x, y: point.y + shift.y }
}

function snapDrag(node: Konva.Shape, position: Point, bypass: boolean) {
  if (bypass || !dragTargets || !props.snap.enabled || !props.snap.alignment) {
    clearGuides()
    return position
  }
  const current = node.getAbsolutePosition()
  const bounds = node.getClientRect({ relativeTo: camera, skipStroke: true })
  const factor = zoom.value
  bounds.x += (position.x - current.x) / factor
  bounds.y += (position.y - current.y) / factor
  const shift = snapAxes(anchors(bounds), dragTargets)
  return { x: position.x + shift.x * factor, y: position.y + shift.y * factor }
}

function updateTransform(node: Konva.Shape) {
  const shape = props.project.objects.find((object) => object.id === node.id())
  if (!shape) return
  emit('update', {
    ...shape,
    x: node.x(),
    y: node.y(),
    rotation: node.rotation(),
    scaleX: clamp(node.scaleX(), 0.000001, 1e6),
    scaleY: clamp(node.scaleY(), 0.000001, 1e6),
    skewX: node.skewX(),
    skewY: node.skewY(),
  })
}

function applyCamera() {
  camera.setAttrs({ ...origin.value, scaleX: zoom.value, scaleY: zoom.value })
  transformer.forceUpdate()
  drawRulers()
  updateCursor()
}

function centerPaper() {
  origin.value = {
    x: (stage.width() - props.project.width * zoom.value) / 2,
    y: (stage.height() - props.project.height * zoom.value) / 2,
  }
  applyCamera()
}

function fit() {
  if (!stage || !stage.width() || !stage.height()) return
  fitMode = true
  const { width, height } = props.project
  const scale = Math.min((stage.width() - 104) / width, (stage.height() - 90) / height, 1)
  zoom.value = clamp(Math.floor(scale * 100) / 100, minZoom, maxZoom)
  centerPaper()
  emit('zoom', zoom.value)
}

function setZoom(value: number, anchor?: Point) {
  if (!stage || editing.value || pending) return
  const next = clamp(value, minZoom, maxZoom)
  if (next === zoom.value) return
  fitMode = false
  const at = anchor ?? { x: stage.width() / 2, y: stage.height() / 2 }
  const ratio = next / zoom.value
  origin.value = {
    x: at.x - (at.x - origin.value.x) * ratio,
    y: at.y - (at.y - origin.value.y) * ratio,
  }
  zoom.value = next
  applyCamera()
  emit('zoom', next)
}

function canvasPoint(pointer: Point): Point {
  return { x: (pointer.x - origin.value.x) / zoom.value, y: (pointer.y - origin.value.y) / zoom.value }
}

function startEditing(shape: TextShape) {
  editing.value = shape
  text.value = shape.text
  nextTick(() => {
    textInput.value?.focus()
    resizeTextInput()
  })
}

function resizeTextInput() {
  const input = textInput.value
  if (!input) return
  input.style.height = '0'
  input.style.height = `${input.scrollHeight}px`
}

function finishEditing(commit = true) {
  const shape = editing.value
  if (!shape) return
  editing.value = undefined
  if (!commit) return
  const value = text.value.trimEnd()
  const exists = nodes.has(shape.id)
  if (exists && value && value !== shape.text) emit('update', { ...shape, text: value })
  if (!exists && value) emit('insert', { ...shape, text: value })
}

function handleTextKey(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    finishEditing(false)
  } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    finishEditing()
  }
}

function pointerDown(event: CanvasEvent) {
  const pointer = stage.getPointerPosition()
  if (!pointer || pending || panStart) return
  if (event.target.findAncestor('Transformer')) return
  const position = canvasPoint(pointer)
  const outside = position.x < 0 || position.y < 0 || position.x > props.project.width || position.y > props.project.height
  if (event.evt.button === 1 || (event.evt.button === 0 && (space.value || props.tool === 'hand' || outside))) {
    event.evt.preventDefault()
    panStart = { pointer, origin: origin.value }
    panning.value = true
    fitMode = false
    return
  }
  if (event.evt.button !== 0 || props.tool === 'hand') return
  if (editing.value) finishEditing()

  const id = event.target.hasName('object') ? event.target.id() : null
  if (props.tool === 'select') {
    emit('select', id)
    return
  }
  if (props.tool === 'text' || !editableLayer.value) return

  const point = canvasPoint(pointer)
  const { width, height } = props.project
  if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) return
  const targets = props.snap.enabled && props.snap.alignment && props.tool !== 'pen' ? collectTargets() : undefined
  const start = snapPoint(point, event.evt.altKey ? undefined : targets)
  const shape = newShape(props.tool, start, editableLayer.value.id)
  const node = makeNode(shape)
  node.listening(false)
  objects.add(node)
  pending = { start, shape, node, targets }
}

function placeText(event: CanvasEvent) {
  if (props.tool !== 'text' || event.evt.button !== 0 || panStart || space.value) return
  const pointer = stage.getPointerPosition()
  if (!pointer) return
  const point = canvasPoint(pointer)
  const { width, height } = props.project
  if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) return
  const existing = props.project.objects.find((object) => object.id === event.target.id())
  if (existing?.kind === 'text') {
    startEditing(existing)
    return
  }
  if (!editableLayer.value) return
  const shape = newShape('text', point, editableLayer.value.id)
  if (shape.kind === 'text') startEditing(shape)
}

function pointerMove(bypassSnap: boolean, shiftKey = false) {
  const pointer = stage.getPointerPosition()
  if (!pointer) return
  const world = canvasPoint(pointer)
  outsidePaper.value = world.x < 0 || world.y < 0 || world.x > props.project.width || world.y > props.project.height
  if (panStart) {
    origin.value = {
      x: panStart.origin.x + pointer.x - panStart.pointer.x,
      y: panStart.origin.y + pointer.y - panStart.pointer.y,
    }
    applyCamera()
    return
  }
  if (!pending) return
  const { start, shape, node, targets } = pending
  const point = snapPoint(canvasPoint(pointer), bypassSnap ? undefined : targets)
  const x = clamp(point.x, 0, props.project.width)
  const y = clamp(point.y, 0, props.project.height)
  if (shape.kind === 'rect' || shape.kind === 'ellipse') {
    shape.x = Math.min(start.x, x)
    shape.y = Math.min(start.y, y)
    shape.width = Math.abs(x - start.x)
    shape.height = Math.abs(y - start.y)
  } else if (isPath(shape)) {
    const dx = x - start.x
    const dy = y - start.y
    if (shape.kind === 'line') {
      const constrained = shiftKey && props.snap.enabled && props.snap.lineDirection && !bypassSnap
      const raw = canvasPoint(pointer)
      const horizontal = Math.abs(raw.x - start.x) >= Math.abs(raw.y - start.y)
      shape.points = [0, 0, constrained && !horizontal ? 0 : dx, constrained && horizontal ? 0 : dy]
    } else {
      const previousX = shape.points.at(-2)!
      const previousY = shape.points.at(-1)!
      if (shape.points.length < 20000 && Math.hypot(dx - previousX, dy - previousY) * zoom.value >= 1) {
        shape.points = [...shape.points, dx, dy]
      }
    }
  }
  node.setAttrs(shapeAttrs(shape))
}

function cancelGesture() {
  panStart = undefined
  panning.value = false
  pending?.node.destroy()
  pending = undefined
  clearGuides()
}

function finishGesture(event: PointerEvent) {
  if (!pending && !panStart) return
  stage.setPointersPositions(event)
  pointerMove(event.altKey, event.shiftKey)
  const shape = pending?.shape
  cancelGesture()
  if (!shape) return
  if (isPath(shape)) {
    const hasLength = shape.points.some((value) => Math.abs(value) > 1)
    if (shape.kind === 'line' && !hasLength) return
    if (shape.kind === 'pen' && !hasLength) shape.points = [0, 0, 0.01, 0]
  } else if (shape.kind !== 'text' && (shape.width < 2 || shape.height < 2)) {
    return
  }
  emit('insert', shape)
}

function setSpace(event: KeyboardEvent, pressed: boolean) {
  if (event.code !== 'Space') return
  if (!pressed) {
    space.value = false
    return
  }
  if ((event.target as HTMLElement | null)?.closest('input, textarea, select, button')) return
  event.preventDefault()
  space.value = true
}

const onKeyDown = (event: KeyboardEvent) => {
  setSpace(event, true)
  if (pending) pointerMove(event.altKey, event.shiftKey)
  if (event.key === 'Alt') transformer.rotationSnaps([])
}
const onKeyUp = (event: KeyboardEvent) => {
  setSpace(event, false)
  if (pending) pointerMove(event.altKey, event.shiftKey)
  if (event.key === 'Alt') updateRotationSnaps()
}
const onBlur = () => { space.value = false; cancelGesture(); leaveCanvas() }

onMounted(() => {
  stage = new Konva.Stage({ container: surface.value! })
  layer = new Konva.Layer()
  camera = new Konva.Group()
  paper = new Konva.Rect({
    listening: false,
    stroke: '#41444A',
    strokeWidth: 1,
    strokeScaleEnabled: false,
    shadowColor: '#000000',
    shadowBlur: 16,
    shadowOpacity: 0.28,
    shadowOffsetY: 4,
  })
  objects = new Konva.Group()
  transformer = new Konva.Transformer({
    rotateEnabled: true,
    flipEnabled: false,
    ignoreStroke: false,
    useSingleNodeRotation: false,
    keepRatio: true,
    borderStroke: '#0D99FF',
    anchorStroke: '#0D99FF',
    anchorFill: '#FFFFFF',
    anchorSize: 7,
    rotateAnchorCursor: rotationCursor,
    rotationSnapTolerance: 3,
    rotateAnchorOffset: 22,
    padding: 3,
    anchorStyleFunc: (anchor) => {
      if (!anchor.hasName('rotater')) return
      anchor.setAttrs({ width: 20, height: 20, offsetX: 10, offsetY: 10 })
      anchor.sceneFunc((context, shape) => {
        context.beginPath()
        context.arc(10, 10, 9, 0, Math.PI * 2)
        context.fillStyle = '#FFFFFF'
        context.fill()
        context.strokeStyle = '#0D99FF'
        context.lineWidth = 1.6
        context.beginPath()
        context.arc(10, 10, 5, -Math.PI * 0.2, Math.PI * 1.55)
        context.stroke()
        context.beginPath()
        context.moveTo(11, 3)
        context.lineTo(11, 7)
        context.lineTo(7, 6)
        context.stroke()
      })
      anchor.hitFunc((context, shape) => {
        context.beginPath()
        context.rect(0, 0, 20, 20)
        context.fillStrokeShape(shape)
      })
    },
    boundBoxFunc: (previous, next) => {
      if ((previous.width >= 2 && next.width < 2) || (previous.height >= 2 && next.height < 2)) return previous
      return next
    },
  })
  const guideStyle = { listening: false, visible: false, stroke: '#0D99FF', strokeWidth: 1, strokeScaleEnabled: false, dash: [5, 4] }
  verticalGuide = new Konva.Line(guideStyle)
  horizontalGuide = new Konva.Line(guideStyle)
  camera.add(paper, objects, verticalGuide, horizontalGuide, transformer)
  layer.add(camera)
  stage.add(layer)
  stage.on('pointerdown', pointerDown)
  stage.on('pointermove', (event) => {
    cursorInside = true
    pointerMove(event.evt.altKey, event.evt.shiftKey)
    updateCursor()
  })
  stage.on('pointerleave', leaveCanvas)
  stage.on('pointerclick', placeText)
  stage.on('dblclick', (event) => {
    if (props.tool !== 'select') return
    const shape = props.project.objects.find((object) => object.id === event.target.id())
    if (shape?.kind === 'text') startEditing(shape)
  })
  stage.on('wheel', (event) => {
    event.evt.preventDefault()
    const factor = event.evt.deltaY < 0 ? 1.13 : 1 / 1.13
    setZoom(Math.round(zoom.value * factor * 100) / 100, stage.getPointerPosition() ?? undefined)
  })

  observer = new ResizeObserver(([entry]) => {
    stage.size({ width: entry.contentRect.width, height: entry.contentRect.height })
    if (fitMode) fit()
    else drawRulers()
  })
  observer.observe(surface.value!)
  syncProject()
  window.addEventListener('pointerup', finishGesture)
  window.addEventListener('pointercancel', cancelGesture)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  window.addEventListener('resize', drawRulers)
})

onBeforeUnmount(() => {
  observer.disconnect()
  stage.destroy()
  window.removeEventListener('pointerup', finishGesture)
  window.removeEventListener('pointercancel', cancelGesture)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
  window.removeEventListener('resize', drawRulers)
})

watch(() => props.project, syncProject)
watch(() => [props.project.width, props.project.height], () => {
  if (fitMode) fit()
})
watch(() => [props.selectedId, props.tool, editing.value, space.value], syncSelection)
watch(() => [props.snap.enabled, props.snap.alignment, props.snap.rotation, props.snap.distance], () => {
  clearGuides()
  syncSelection()
})

defineExpose({ fit, setZoom, finishEditing })
</script>

<template>
  <section ref="viewport" class="viewport" aria-label="绘图画布" :style="{ cursor }">
    <div ref="surface" class="canvas-surface"></div>
    <div class="artboard-label" :style="{ left: rulerSize + origin.x + 'px', top: rulerSize + origin.y - 22 + 'px' }">画布 ({{ project.width }} × {{ project.height }})</div>
    <canvas ref="topRuler" class="ruler ruler-top" aria-label="横向像素标尺"></canvas>
    <canvas ref="leftRuler" class="ruler ruler-left" aria-label="纵向像素标尺"></canvas>
    <div class="ruler-corner" aria-hidden="true"></div>
    <textarea
      v-if="editing"
      ref="textInput"
      v-model="text"
      class="canvas-text-input"
      aria-label="编辑画布文字"
      placeholder="输入文字"
      maxlength="5000"
      :style="editorStyle"
      @input="resizeTextInput"
      @blur="finishEditing()"
      @keydown="handleTextKey"
    ></textarea>
  </section>
</template>
