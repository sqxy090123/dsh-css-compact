import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

let hookState = []
let pendingEffects = []
let lastCleanups = []
const observers = []

class FakeIntersectionObserver {
  constructor(callback, options) {
    this.callback = callback
    this.options = options
    this.elements = []
    this.disconnected = false
    observers.push(this)
  }

  observe(element) {
    this.elements.push(element)
  }

  disconnect() {
    this.disconnected = true
  }

  emit(isIntersecting) {
    this.callback([{ isIntersecting, target: this.elements[0] }])
  }
}

const React = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    const element = { type, props: props ?? {}, children }
    const ref = element.props.ref
    if (ref !== null && typeof ref === 'object') {
      ref.current = element
      delete element.props.ref
    }
    return element
  },
  useRef(initial) {
    const index = hookState.index++
    if (!(index in hookState.values)) hookState.values[index] = { current: initial }
    return hookState.values[index]
  },
  useEffect(effect) {
    pendingEffects.push(effect)
  },
  useSyncExternalStore(_subscribe, getSnapshot) {
    return getSnapshot()
  },
}

function renderComponent(component, props) {
  hookState = { values: [], index: 0 }
  pendingEffects = []
  const tree = component(props)
  const cleanups = []
  for (const effect of pendingEffects) {
    const cleanup = effect()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  lastCleanups = cleanups
  return tree
}

let capturedModule
globalThis.window = {
  __ModuleLoader__: {
    load(module) {
      capturedModule = module
    },
  },
}
globalThis.IntersectionObserver = FakeIntersectionObserver

await import('../client.js')

const plugin = capturedModule.factory((name) => {
  if (name === 'react') return React
  throw new Error(`unexpected module ${name}`)
})

function configRefs(values = {}) {
  const refs = {}
  for (const key of ['maxOpenDrawers', 'closeOnLeaveViewport']) {
    let value = values[key]
    const listeners = new Set()
    refs[key] = {
      get: () => value,
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      set(next) {
        value = next
        for (const listener of [...listeners]) listener()
      },
    }
  }
  return refs
}

function createHarness(config) {
  let definition
  let component
  const ctx = {
    effect(fn) {
      return fn()
    },
    locale: {
      register() {
        return () => {}
      },
    },
    uiConversation: {
      events: {
        register(value) {
          definition = value
          return () => {}
        },
      },
    },
    slots: {
      inject(_name, callback) {
        return callback()
      },
      register(options, value) {
        assert.equal(options.key, 'css-compact-block')
        component = value
        return () => {}
      },
    },
  }
  plugin.apply(ctx, config)
  return { definition, component }
}

function buildNode(uuid, shadowedSeqs, definition) {
  const start = {
    type: 'compaction/start',
    seq: 10,
    time: 1000,
    data: { compactionId: uuid, turn: 1 },
  }
  const summary = {
    type: 'compaction/summary',
    seq: 11,
    time: 2000,
    data: {
      compactionId: uuid,
      summary: [{ type: 'text', text: 'summary' }],
      shadowedRange: { start: shadowedSeqs[0], end: shadowedSeqs.at(-1) },
      shadowedSeqs,
      shadowedTokenCount: 50,
      provider: 'test',
      model: 'test',
    },
  }
  let state = definition.start({}, { event: start })
  state = definition.update({ state }, { event: summary })
  return definition.buildViewNode({
    key: `css-compact-block${uuid}`,
    kind: 'css-compact-block',
    id: uuid,
    state,
    start: { event: start, location: { kind: 'session' } },
    matches: [{ event: start }, { event: summary }],
  })
}

function makeNodes() {
  return new Map([
    ['k-user', {
      kind: 'user',
      anchorSeq: 1,
      data: { content: [{ type: 'text', text: 'hello from user' }] },
    }],
    ['k-assistant', {
      kind: 'assistant-step',
      anchorSeq: 2,
      data: {
        blocks: [
          { kind: 'text', text: 'assistant reply' },
          { kind: 'tool-call', name: 'read_file', argsRaw: '{"path":"README.md"}' },
        ],
      },
    }],
    ['k-tool', {
      kind: 'tool-call',
      anchorSeq: 3,
      data: {
        root: {
          kind: 'tool-result',
          name: 'read_file',
          argsRaw: '{"path":"README.md"}',
          content: [{ type: 'text', text: 'tool output' }],
          isError: false,
          subCalls: [],
        },
      },
    }],
    ['k-system', {
      kind: 'system-prompt',
      anchorSeq: 4,
      data: { text: 'system prompt detail' },
    }],
    ['k-outside', {
      kind: 'user',
      anchorSeq: 9,
      data: { content: [{ type: 'text', text: 'outside block' }] },
    }],
    ['k-old-block', {
      kind: 'css-compact-block',
      anchorSeq: 2,
      data: { uuid: 'old-block', shadowedSeqs: [1] },
    }],
  ])
}

function renderBlock(component, definition, uuid, shadowedSeqs, options = {}) {
  const node = options.node ?? buildNode(uuid, shadowedSeqs, definition)
  const nodes = options.nodes ?? makeNodes()
  const order = options.order ?? [...nodes.keys()]
  const projection = options.projection ?? [{
    uuid,
    compact_time: new Date(2000).toISOString(),
    round: 2,
    used_token: 50,
  }]
  return renderComponent(component, {
    node,
    t: key => key,
    sessionId: options.sessionId ?? 'session-1',
    useProjection(_key, selector) {
      return selector(projection)
    },
    useChat(selector) {
      return selector({ order, nodes })
    },
  })
}

function headerOf(tree) {
  return tree.children[1].children[0]
}

function panelOf(tree) {
  return tree.children[1].children[1]
}

function styleOf(tree) {
  return tree.children[0].children[0]
}

test('registers the Chat block definition and renderer', () => {
  const { definition, component } = createHarness()
  assert.equal(definition.kind, 'css-compact-block')
  assert.equal(typeof component, 'function')
  assert.equal(typeof definition.match, 'function')
})

test('renders block metadata and CSS hiding selectors for shadowed nodes only', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness()
  const node = buildNode(uuid, [1, 2, 3], definition)
  assert.equal(node.data.uuid, uuid)
  assert.equal(node.data.round, undefined)
  assert.equal(node.data.used_token, 50)
  assert.deepEqual(node.data.shadowedSeqs, [1, 2, 3])

  const tree = renderBlock(component, definition, uuid, [1, 2, 3], { node })
  const style = styleOf(tree)
  assert.match(style, /\[data-chat-node-key="k-user"\]/)
  assert.match(style, /\[data-chat-node-key="k-assistant"\]/)
  assert.match(style, /\[data-chat-node-key="k-tool"\]/)
  assert.doesNotMatch(style, /k-outside/)
  assert.doesNotMatch(style, /k-old-block/)
  assert.match(style, /display:none!important/)
  const header = headerOf(tree)
  assert.equal(header.props['aria-expanded'], false)
  assert.equal(header.props['aria-controls'], `css-compact-drawer-${uuid}`)
  assert.equal(panelOf(tree), null)
  assert.equal(tree.children[1].props['data-css-compact-block'], uuid)
  assert.equal(tree.children[1].props['data-css-compact-open'], 'false')
  assert.equal(JSON.stringify(tree).includes(uuid), true)
  assert.equal(JSON.stringify(tree).includes('50'), true)
})

test('emits no hide rule when a block has no shadowed nodes', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness()
  const tree = renderBlock(component, definition, uuid, [], { nodes: new Map() })
  assert.doesNotMatch(styleOf(tree), /display:none/)
  assert.equal(headerOf(tree).props['aria-expanded'], false)
})

test('clicking a block opens its drawer and renders the original message details', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness()
  let tree = renderBlock(component, definition, uuid, [1, 2, 3])
  headerOf(tree).props.onClick()
  tree = renderBlock(component, definition, uuid, [1, 2, 3])

  const header = headerOf(tree)
  assert.equal(header.props['aria-expanded'], true)
  assert.match(header.props['aria-label'], /Collapse compacted conversation/)
  assert.match(header.props['aria-label'], new RegExp(uuid))
  assert.match(header.props['aria-label'], /2 rounds/)
  assert.match(header.props['aria-label'], /50 tokens/)
  const panel = panelOf(tree)
  assert.equal(panel.type, 'div')
  assert.equal(panel.props.role, 'region')
  assert.equal(panel.props['data-css-compact-drawer'], uuid)
  assert.equal(panel.props.tabIndex, 0)
  const closeButton = panel.children[0].children[1]
  assert.equal(closeButton.props.className, 'css-compact-close')
  const details = JSON.stringify(panel)
  assert.match(details, /hello from user/)
  assert.match(details, /assistant reply/)
  assert.match(details, /read_file/)
  assert.match(details, /tool output/)
  assert.doesNotMatch(details, /outside block/)
  // The original Chat nodes stay hidden; details are rendered only inside the drawer.
  assert.match(styleOf(tree), /\[data-chat-node-key="k-user"\]/)
  assert.match(styleOf(tree), /display:none!important/)

  closeButton.props.onClick()
  tree = renderBlock(component, definition, uuid, [1, 2, 3])
  assert.equal(headerOf(tree).props['aria-expanded'], false)
  assert.equal(panelOf(tree), null)
})

test('default limit allows one open drawer and a new one closes the oldest', () => {
  const { definition, component } = createHarness(configRefs())
  const a = randomUUID()
  const b = randomUUID()
  const nodes = makeNodes()
  const renderAll = () => ({
    a: renderBlock(component, definition, a, [1], { nodes, sessionId: 's' }),
    b: renderBlock(component, definition, b, [2], { nodes, sessionId: 's' }),
  })
  let trees = renderAll()
  headerOf(trees.a).props.onClick()
  trees = renderAll()
  assert.equal(headerOf(trees.a).props['aria-expanded'], true)

  headerOf(trees.b).props.onClick()
  trees = renderAll()
  assert.equal(headerOf(trees.a).props['aria-expanded'], false)
  assert.equal(panelOf(trees.a), null)
  assert.equal(headerOf(trees.b).props['aria-expanded'], true)
})

test('maxOpenDrawers uses FIFO eviction when opening past the limit', () => {
  const { definition, component } = createHarness(configRefs({ maxOpenDrawers: 2 }))
  const a = randomUUID()
  const b = randomUUID()
  const c = randomUUID()
  const nodes = makeNodes()
  const renderAll = () => ({
    a: renderBlock(component, definition, a, [1], { nodes, sessionId: 's' }),
    b: renderBlock(component, definition, b, [2], { nodes, sessionId: 's' }),
    c: renderBlock(component, definition, c, [3], { nodes, sessionId: 's' }),
  })
  let trees = renderAll()
  headerOf(trees.a).props.onClick()
  trees = renderAll()
  headerOf(trees.b).props.onClick()
  trees = renderAll()
  assert.equal(headerOf(trees.a).props['aria-expanded'], true)
  assert.equal(headerOf(trees.b).props['aria-expanded'], true)
  assert.notEqual(headerOf(trees.a).props['aria-label'], headerOf(trees.b).props['aria-label'])
  assert.match(headerOf(trees.a).props['aria-label'], new RegExp(a))
  assert.match(headerOf(trees.b).props['aria-label'], new RegExp(b))

  headerOf(trees.c).props.onClick()
  trees = renderAll()
  assert.equal(headerOf(trees.a).props['aria-expanded'], false)
  assert.equal(headerOf(trees.b).props['aria-expanded'], true)
  assert.equal(headerOf(trees.c).props['aria-expanded'], true)
  assert.equal(panelOf(trees.a), null)
  assert.notEqual(panelOf(trees.b), null)
  assert.notEqual(panelOf(trees.c), null)
})

test('an opened drawer closes when the whole block leaves the viewport', () => {
  observers.length = 0
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs({ closeOnLeaveViewport: true }))
  let tree = renderBlock(component, definition, uuid, [1])
  headerOf(tree).props.onClick()
  tree = renderBlock(component, definition, uuid, [1])
  assert.equal(headerOf(tree).props['aria-expanded'], true)
  assert.equal(observers.length, 1)
  const observer = observers[0]
  assert.equal(observer.options.threshold, 0)
  assert.equal(observer.elements[0].props['data-css-compact-block'], uuid)

  observer.emit(false)
  tree = renderBlock(component, definition, uuid, [1])
  assert.equal(headerOf(tree).props['aria-expanded'], false)
  assert.equal(panelOf(tree), null)
})

test('closeOnLeaveViewport can be disabled', () => {
  observers.length = 0
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs({ closeOnLeaveViewport: false }))
  let tree = renderBlock(component, definition, uuid, [1])
  headerOf(tree).props.onClick()
  tree = renderBlock(component, definition, uuid, [1])
  assert.equal(headerOf(tree).props['aria-expanded'], true)
  assert.equal(observers.length, 0)
})

test('renders system-prompt text details', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness()
  let tree = renderBlock(component, definition, uuid, [4])
  headerOf(tree).props.onClick()
  tree = renderBlock(component, definition, uuid, [4])
  const details = JSON.stringify(panelOf(tree))
  assert.match(details, /system prompt detail/)
})

test('live maxOpenDrawers changes trim the oldest open drawer', () => {
  const config = configRefs({ maxOpenDrawers: 2 })
  const { definition, component } = createHarness(config)
  const a = randomUUID()
  const b = randomUUID()
  const nodes = makeNodes()
  const renderAll = () => ({
    a: renderBlock(component, definition, a, [1], { nodes, sessionId: 's' }),
    b: renderBlock(component, definition, b, [2], { nodes, sessionId: 's' }),
  })
  let trees = renderAll()
  headerOf(trees.a).props.onClick()
  trees = renderAll()
  headerOf(trees.b).props.onClick()
  trees = renderAll()
  assert.equal(headerOf(trees.a).props['aria-expanded'], true)
  assert.equal(headerOf(trees.b).props['aria-expanded'], true)

  config.maxOpenDrawers.set(1)
  trees = renderAll()
  assert.equal(headerOf(trees.a).props['aria-expanded'], false)
  assert.equal(headerOf(trees.b).props['aria-expanded'], true)
})

test('unmounting a block closes its drawer', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness()
  let tree = renderBlock(component, definition, uuid, [1])
  headerOf(tree).props.onClick()
  tree = renderBlock(component, definition, uuid, [1])
  assert.equal(headerOf(tree).props['aria-expanded'], true)
  const cleanups = [...lastCleanups]
  for (const cleanup of cleanups) cleanup()
  tree = renderBlock(component, definition, uuid, [1])
  assert.equal(headerOf(tree).props['aria-expanded'], false)
})
