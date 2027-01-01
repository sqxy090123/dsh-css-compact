import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

let hookState = []
let pendingEffects = []
let lastCleanups = []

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
  useState(initial) {
    const index = hookState.index++
    if (!(index in hookState.values)) hookState.values[index] = typeof initial === 'function' ? initial() : initial
    const setter = next => {
      hookState.values[index] = typeof next === 'function' ? next(hookState.values[index]) : next
    }
    return [hookState.values[index], setter]
  },
  useEffect(effect) {
    pendingEffects.push(effect)
  },
  useMemo(compute) {
    return compute()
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

await import('../client.js')

const plugin = capturedModule.factory((name) => {
  if (name === 'react') return React
  throw new Error(`unexpected module ${name}`)
})

function configRefs(values = {}) {
  const refs = {}
  for (const key of ['maxOpenDrawers']) {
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
  let settingsComponent
  let settingsOptions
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
        if (options.name === 'plugins.row.config') {
          assert.equal(options.key, 'dsh-css-compact#css-compact')
          assert.equal(options.locale, 'css-compact')
          settingsComponent = value
          settingsOptions = options
        } else {
          assert.equal(options.key, 'css-compact-block')
          component = value
        }
        return () => {}
      },
    },
  }
  plugin.apply(ctx, config)
  return { definition, component, settingsComponent, settingsOptions }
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
      data: { blocks: [{ kind: 'text', text: 'assistant reply' }] },
    }],
    ['k-tool', {
      kind: 'tool-call',
      anchorSeq: 3,
      data: { root: { kind: 'tool-result', name: 'read_file', content: [], isError: false, subCalls: [] } },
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
    useConversation: options.useConversation,
  })
}

function blockOf(tree) {
  return tree.children[1]
}

function headerOf(tree) {
  return blockOf(tree).children[0]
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

function walkNodes(node, visit) {
  if (node === null || node === undefined || typeof node !== 'object') return
  visit(node)
  if (Array.isArray(node.children)) {
    for (const child of node.children) walkNodes(child, visit)
  }
}

function nodesOf(tree, predicate) {
  const found = []
  walkNodes(tree, node => { if (predicate(node)) found.push(node) })
  return found
}

function settingsForm(overrides = {}) {
  const state = {
    status: 'ready',
    value: { maxOpenDrawers: 3 },
    base: { maxOpenDrawers: 1 },
    user: { maxOpenDrawers: 3 },
    revision: 5,
    writable: true,
    ...overrides.state,
  }
  return {
    state,
    mutate: overrides.mutate ?? (async () => true),
  }
}

test('registers the row configuration page for the Plugins page', () => {
  const { settingsComponent, settingsOptions } = createHarness()
  assert.equal(typeof settingsComponent, 'function')
  assert.equal(settingsOptions.name, 'plugins.row.config')
  assert.equal(settingsOptions.key, 'dsh-css-compact#css-compact')
})

test('renders the settings form with the accepted value, a save and a reset control', () => {
  const { settingsComponent } = createHarness()
  const t = key => key
  const summary = renderComponent(settingsComponent, { view: 'summary', form: settingsForm(), t })
  assert.equal(summary.type, 'span')

  const tree = renderComponent(settingsComponent, { view: 'page', form: settingsForm(), t })
  assert.equal(tree.props['data-css-compact-settings'], 'page')
  const input = nodesOf(tree, node => node.type === 'input')[0]
  assert.equal(input.props.type, 'number')
  assert.equal(input.props.value, '3')
  assert.equal(input.props.min, 1)
  assert.equal(input.props.max, 20)
  assert.equal(input.props.step, 1)
  const buttons = nodesOf(tree, node => node.type === 'button')
  assert.equal(buttons.length, 2)
  assert.equal(buttons[0].children[0], 'Save')
  assert.equal(buttons[1].children[0], 'Reset to default')

  const noOverride = settingsForm({ state: { user: {} } })
  const plain = renderComponent(settingsComponent, { view: 'page', form: noOverride, t })
  assert.equal(nodesOf(plain, node => node.type === 'button').length, 1)
})

test('clicking Save submits the edited value through the Host form', async () => {
  const { settingsComponent } = createHarness()
  const calls = []
  const form = settingsForm({
    mutate: async (ops, revision) => {
      calls.push({ ops, revision })
      return true
    },
  })
  const tree = renderComponent(settingsComponent, { view: 'page', form, t: key => key })
  const save = nodesOf(tree, node => node.type === 'button')[0]
  save.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], {
    ops: [{ op: 'set', path: ['maxOpenDrawers'], value: 3 }],
    revision: 5,
  })
})

test('disables editing when the profile is read-only', () => {
  const { settingsComponent } = createHarness()
  const tree = renderComponent(settingsComponent, {
    view: 'page',
    form: settingsForm({ state: { writable: false } }),
    t: key => key,
  })
  assert.equal(nodesOf(tree, node => node.type === 'input')[0].props.disabled, true)
  for (const button of nodesOf(tree, node => node.type === 'button')) {
    assert.equal(button.props.disabled, true)
  }
})

test('saveMaxOpenDrawers validates input and reports Host outcomes', async () => {
  const calls = []
  const form = {
    state: { revision: 11 },
    mutate: async (ops, revision) => {
      calls.push({ ops, revision })
      return true
    },
  }
  assert.deepEqual(await plugin.saveMaxOpenDrawers(form, '4'), { ok: true, value: 4 })
  assert.deepEqual(calls[0], {
    ops: [{ op: 'set', path: ['maxOpenDrawers'], value: 4 }],
    revision: 11,
  })
  for (const bad of ['0', '21', '1.5', 'abc', '', ' 2 1 ']) {
    assert.deepEqual(await plugin.saveMaxOpenDrawers(form, bad), { ok: false, reason: 'invalid' })
  }
  assert.equal(calls.length, 1)
  assert.deepEqual(
    await plugin.saveMaxOpenDrawers({ ...form, mutate: async () => false }, '2'),
    { ok: false, reason: 'refused' },
  )
  assert.deepEqual(
    await plugin.saveMaxOpenDrawers({ ...form, mutate: async () => { throw new Error('boom') } }, '2'),
    { ok: false, reason: 'failed' },
  )
  assert.deepEqual(await plugin.saveMaxOpenDrawers(undefined, '2'), { ok: false, reason: 'unavailable' })
})

test('resetMaxOpenDrawers clears the user override', async () => {
  const calls = []
  const form = {
    state: { revision: 3 },
    mutate: async (ops, revision) => {
      calls.push({ ops, revision })
      return true
    },
  }
  assert.deepEqual(await plugin.resetMaxOpenDrawers(form), { ok: true })
  assert.deepEqual(calls[0], {
    ops: [{ op: 'unset', path: ['maxOpenDrawers'] }],
    revision: 3,
  })
  assert.deepEqual(await plugin.resetMaxOpenDrawers(null), { ok: false, reason: 'unavailable' })
})

test('places the block header before its first native row and hides the range while closed', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness()
  const node = buildNode(uuid, [1, 2, 3], definition)
  assert.equal(node.data.uuid, uuid)
  assert.equal(node.data.round, undefined)
  assert.equal(node.data.used_token, 50)
  assert.deepEqual(node.data.shadowedSeqs, [1, 2, 3])
  // The header must sort before every shadowed row so revealed rows render
  // below it (inside the block) rather than above it.
  assert.equal(node.anchorSeq, 0.9)
  assert.ok(node.anchorSeq < 1)

  const tree = renderBlock(component, definition, uuid, [1, 2, 3], { node })
  const style = styleOf(tree)
  assert.match(style, /\[data-chat-node-key="k-user"\]/)
  assert.match(style, /\[data-chat-node-key="k-assistant"\]/)
  assert.match(style, /\[data-chat-node-key="k-tool"\]/)
  assert.doesNotMatch(style, /k-outside/)
  assert.doesNotMatch(style, /k-old-block/)
  assert.match(style, /display:none!important/)
  assert.doesNotMatch(style, /content-visibility:auto/)
  const header = headerOf(tree)
  assert.equal(header.props['aria-expanded'], false)
  assert.equal(blockOf(tree).props['data-css-compact-open'], 'false')
  assert.equal(blockOf(tree).children.length, 1)
  assert.equal(JSON.stringify(tree).includes(uuid), true)
  assert.equal(JSON.stringify(tree).includes('50'), true)
})

test('opening a block reveals native Chat rows with off-screen rendering skipped', () => {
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
  assert.equal(blockOf(tree).props['data-css-compact-open'], 'true')
  assert.equal(blockOf(tree).children.length, 1)

  const style = styleOf(tree)
  assert.doesNotMatch(style, /display:none!important/)
  const contentRule = style.split('\n')[0]
  assert.match(contentRule, /content-visibility:auto;contain-intrinsic-size:auto 120px/)
  assert.match(contentRule, /k-user/)
  assert.match(contentRule, /k-assistant/)
  assert.match(contentRule, /k-tool/)
  assert.doesNotMatch(contentRule, /k-system/)
  assert.doesNotMatch(contentRule, /k-outside/)
  assert.doesNotMatch(contentRule, /k-old-block/)

  headerOf(tree).props.onClick()
  tree = renderBlock(component, definition, uuid, [1, 2, 3])
  assert.equal(headerOf(tree).props['aria-expanded'], false)
  assert.match(styleOf(tree), /display:none!important/)
  assert.doesNotMatch(styleOf(tree), /content-visibility:auto/)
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
  assert.match(styleOf(trees.a), /display:none!important/)
  assert.equal(headerOf(trees.b).props['aria-expanded'], true)
  assert.match(styleOf(trees.b), /content-visibility:auto/)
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

  headerOf(trees.c).props.onClick()
  trees = renderAll()
  assert.equal(headerOf(trees.a).props['aria-expanded'], false)
  assert.equal(headerOf(trees.b).props['aria-expanded'], true)
  assert.equal(headerOf(trees.c).props['aria-expanded'], true)
  assert.match(styleOf(trees.b), /content-visibility:auto/)
  assert.match(styleOf(trees.c), /content-visibility:auto/)
})

test('an overlapping closed block keeps the open drawer native rows visible', () => {
  const { definition, component } = createHarness(configRefs())
  const a = randomUUID()
  const b = randomUUID()
  const nodes = makeNodes()
  nodes.set('block-a', { kind: 'css-compact-block', anchorSeq: 0.9, data: { uuid: a, shadowedSeqs: [1, 2] } })
  nodes.set('block-b', { kind: 'css-compact-block', anchorSeq: 1.9, data: { uuid: b, shadowedSeqs: [2, 3] } })
  const renderAll = () => ({
    a: renderBlock(component, definition, a, [1, 2], { nodes, sessionId: 's' }),
    b: renderBlock(component, definition, b, [2, 3], { nodes, sessionId: 's' }),
  })
  let trees = renderAll()
  headerOf(trees.b).props.onClick()
  trees = renderAll()
  assert.equal(headerOf(trees.b).props['aria-expanded'], true)
  assert.equal(headerOf(trees.a).props['aria-expanded'], false)
  // A is closed, but row 2 belongs to B's open range and must stay visible.
  const closedRule = styleOf(trees.a).split('\n').find(line => line.includes('display:none!important')) ?? ''
  assert.match(closedRule, /k-user/)
  assert.doesNotMatch(closedRule, /k-assistant/)
  const openRule = styleOf(trees.b).split('\n')[0]
  assert.match(openRule, /k-assistant/)
  assert.match(openRule, /k-tool/)
  assert.match(openRule, /content-visibility:auto/)
})

test('an opened drawer stays open when the block leaves the viewport', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs())
  let tree = renderBlock(component, definition, uuid, [1])
  headerOf(tree).props.onClick()
  tree = renderBlock(component, definition, uuid, [1])
  assert.equal(headerOf(tree).props['aria-expanded'], true)
  // The plugin installs no viewport observer, so scrolling the block away (or
  // any focus change outside the drawer) cannot collapse it.
  tree = renderBlock(component, definition, uuid, [1])
  assert.equal(headerOf(tree).props['aria-expanded'], true)
  assert.equal(blockOf(tree).props['data-css-compact-open'], 'true')
})

test('a system-prompt row is included in the native reveal range', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness()
  let tree = renderBlock(component, definition, uuid, [4])
  headerOf(tree).props.onClick()
  tree = renderBlock(component, definition, uuid, [4])
  const contentRule = styleOf(tree).split('\n')[0]
  assert.match(contentRule, /k-system/)
  assert.match(contentRule, /content-visibility:auto/)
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

test('hides trailing rows of the compacted turn and keeps compaction markers', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs())
  const nodes = makeNodes()
  const turnOne = { turn: 1, start: { seq: 1 }, end: { seq: 9 } }
  const turnTwo = { turn: 2, start: { seq: 12 }, end: { seq: 20 } }
  nodes.set('k-turn-tail', { kind: 'turn-tail', anchorSeq: 9.1, location: { kind: 'turn', turn: turnOne }, data: {} })
  nodes.set('k-workspace', { kind: 'workspace-changes', anchorSeq: 9, location: { kind: 'step', turn: turnOne }, data: {} })
  nodes.set('k-marker', { kind: 'manual-compaction', anchorSeq: 8, data: {} })
  nodes.set('k-later-turn', { kind: 'user', anchorSeq: 12, location: { kind: 'step', turn: turnTwo }, data: {} })
  const tree = renderBlock(component, definition, uuid, [1, 2, 3], { nodes })
  const style = styleOf(tree)
  assert.match(style, /\[data-chat-node-key="k-turn-tail"\]/)
  assert.match(style, /\[data-chat-node-key="k-workspace"\]/)
  assert.doesNotMatch(style, /k-marker/)
  assert.doesNotMatch(style, /k-later-turn/)
  assert.match(style, /display:none!important/)
})

test('opening a block reveals its trailing turn rows', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs())
  const nodes = makeNodes()
  const turnOne = { turn: 1, start: { seq: 1 }, end: { seq: 9 } }
  nodes.set('k-turn-tail', { kind: 'turn-tail', anchorSeq: 9.1, location: { kind: 'turn', turn: turnOne }, data: {} })
  let tree = renderBlock(component, definition, uuid, [1, 2, 3], { nodes })
  headerOf(tree).props.onClick()
  tree = renderBlock(component, definition, uuid, [1, 2, 3], { nodes })
  const contentRule = styleOf(tree).split('\n')[0]
  assert.match(contentRule, /k-turn-tail/)
  assert.match(contentRule, /content-visibility:auto/)
})

test('hides a step-process group whose members are all hidden', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs())
  const nodes = makeNodes()
  const groups = new Map([
    ['g-hidden', {
      key: 'g-hidden',
      members: [{ kind: 'node', key: 'k-assistant' }, { kind: 'node', key: 'k-tool' }],
      data: {},
    }],
    ['g-visible', {
      key: 'g-visible',
      members: [{ kind: 'node', key: 'k-assistant' }, { kind: 'node', key: 'k-outside' }],
      data: {},
    }],
  ])
  const groupedView = {
    entries: [
      { kind: 'node', key: 'k-user' },
      { kind: 'group', key: 'g-hidden' },
      { kind: 'group', key: 'g-visible' },
      { kind: 'node', key: 'k-outside' },
    ],
    groupSource: key => ({
      getSnapshot: () => groups.get(key),
      subscribe: () => () => {},
    }),
  }
  const tree = renderBlock(component, definition, uuid, [1, 2, 3], {
    nodes,
    useConversation: selector => selector({
      views: { grouped: target => (target === 'chat' ? groupedView : undefined) },
    }),
  })
  const style = styleOf(tree)
  assert.match(style, /\[data-chat-group-key="g-hidden"\]/)
  assert.doesNotMatch(style, /g-visible/)
})

test('opening a block keeps its process groups visible', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs())
  const nodes = makeNodes()
  const groups = new Map([
    ['g-all', {
      key: 'g-all',
      members: [{ kind: 'node', key: 'k-assistant' }, { kind: 'node', key: 'k-tool' }],
      data: {},
    }],
  ])
  const groupedView = {
    entries: [{ kind: 'group', key: 'g-all' }, { kind: 'node', key: 'k-outside' }],
    groupSource: key => ({
      getSnapshot: () => groups.get(key),
      subscribe: () => () => {},
    }),
  }
  const render = () => renderBlock(component, definition, uuid, [1, 2, 3], {
    nodes,
    useConversation: selector => selector({
      views: { grouped: target => (target === 'chat' ? groupedView : undefined) },
    }),
  })
  let tree = render()
  assert.match(styleOf(tree), /\[data-chat-group-key="g-all"\]/)
  headerOf(tree).props.onClick()
  tree = render()
  assert.doesNotMatch(styleOf(tree), /\[data-chat-group-key="g-all"\]/)
  assert.match(styleOf(tree), /\[data-chat-node-key="k-assistant"\].*content-visibility:auto/)
})

test('refreshes the shared hide plan when the live node store changes in place', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs())
  const node = buildNode(uuid, [1, 2, 3], definition)
  const map = makeNodes()
  map.delete('k-old-block')
  map.set('block-main', node)
  const order = [...map.keys()]
  let values = null
  const store = {
    get: key => map.get(key),
    values: () => {
      if (values === null) values = [...map.values()]
      return values
    },
    invalidate: () => { values = null },
  }
  const render = () => renderBlock(component, definition, uuid, [1, 2, 3], { node, nodes: store, order })
  let tree = render()
  assert.match(styleOf(tree), /\[data-chat-node-key="k-user"\]/)
  map.set('k-user', { ...map.get('k-user'), anchorSeq: 9 })
  store.invalidate()
  tree = render()
  assert.doesNotMatch(styleOf(tree), /\[data-chat-node-key="k-user"\]/)
})

test('hides a process group when two blocks together hide all its members', () => {
  const a = randomUUID()
  const b = randomUUID()
  const { definition, component } = createHarness(configRefs())
  const nodeA = buildNode(a, [1], definition)
  const nodeB = buildNode(b, [2, 3], definition)
  const nodes = makeNodes()
  nodes.delete('k-old-block')
  nodes.set('block-a', nodeA)
  nodes.set('block-b', nodeB)
  const order = [...nodes.keys()]
  const groups = new Map([
    ['g-split', {
      key: 'g-split',
      members: [{ kind: 'node', key: 'k-user' }, { kind: 'node', key: 'k-assistant' }],
      data: {},
    }],
  ])
  const groupedView = {
    entries: [{ kind: 'group', key: 'g-split' }, { kind: 'node', key: 'k-outside' }],
    groupSource: key => ({ getSnapshot: () => groups.get(key), subscribe: () => () => {} }),
  }
  const useConversation = selector => selector({
    views: { grouped: target => (target === 'chat' ? groupedView : undefined) },
  })
  const treeA = renderBlock(component, definition, a, [1], { node: nodeA, nodes, order, useConversation })
  const treeB = renderBlock(component, definition, b, [2, 3], { node: nodeB, nodes, order, useConversation })
  const combined = styleOf(treeA) + '\n' + styleOf(treeB)
  assert.match(combined, /\[data-chat-group-key="g-split"\]/)
  assert.match(styleOf(treeA), /\[data-chat-node-key="k-user"\]/)
  assert.match(styleOf(treeB), /\[data-chat-node-key="k-assistant"\]/)
})

test('refreshes the hide plan when a group changes members without new entries', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs())
  const node = buildNode(uuid, [1, 2, 3], definition)
  const nodes = makeNodes()
  nodes.delete('k-old-block')
  nodes.set('block-main', node)
  const order = [...nodes.keys()]
  const groups = new Map([
    ['g-one', {
      key: 'g-one',
      members: [{ kind: 'node', key: 'k-assistant' }, { kind: 'node', key: 'k-outside' }],
      data: {},
    }],
  ])
  const groupedView = {
    entries: [{ kind: 'group', key: 'g-one' }],
    groupSource: key => ({ getSnapshot: () => groups.get(key), subscribe: () => () => {} }),
  }
  const useConversation = selector => selector({
    views: { grouped: target => (target === 'chat' ? groupedView : undefined) },
  })
  const render = () => renderBlock(component, definition, uuid, [1, 2, 3], { node, nodes, order, useConversation })
  let tree = render()
  assert.doesNotMatch(styleOf(tree), /g-one/)
  groups.set('g-one', {
    key: 'g-one',
    members: [{ kind: 'node', key: 'k-assistant' }, { kind: 'node', key: 'k-tool' }],
    data: {},
  })
  tree = render()
  assert.match(styleOf(tree), /\[data-chat-group-key="g-one"\]/)
})

test('keeps the keyboard focus ring on the block header', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs())
  const tree = renderBlock(component, definition, uuid, [1, 2, 3])
  const header = headerOf(tree)
  assert.equal(header.props.style.outline, undefined)
  assert.match(styleOf(tree), /\.css-compact-header:focus-visible\{outline:2px solid/)
  assert.match(styleOf(tree), /var\(--dsw-alias-brand-primary, currentColor\)/)
  assert.equal(header.props['aria-label'].includes('label'), false)
})

test('tolerates an invalid summary timestamp in the block node', () => {
  const { definition } = createHarness(configRefs())
  const uuid = randomUUID()
  const start = { type: 'compaction/start', seq: 10, time: 1000, data: { compactionId: uuid, turn: 1 } }
  const summary = {
    type: 'compaction/summary',
    seq: 11,
    time: 'not-a-date',
    data: {
      compactionId: uuid,
      summary: [{ type: 'text', text: 's' }],
      shadowedSeqs: [1],
      shadowedRange: { start: 1, end: 1 },
      shadowedTokenCount: 5,
    },
  }
  let state = definition.start({}, { event: start })
  state = definition.update({ state }, { event: summary })
  const node = definition.buildViewNode({
    key: `k-${uuid}`,
    kind: 'css-compact-block',
    id: uuid,
    state,
    start: { event: start, location: { kind: 'session' } },
    matches: [{ event: start }, { event: summary }],
  })
  assert.equal(node.data.compact_time, '')
})

test('recomputes the hide plan when the node store has no values() array', () => {
  const uuid = randomUUID()
  const { definition, component } = createHarness(configRefs())
  const node = buildNode(uuid, [1, 2, 3], definition)
  const nodes = makeNodes()
  nodes.delete('k-old-block')
  nodes.set('block-main', node)
  const order = [...nodes.keys()]
  const render = () => renderBlock(component, definition, uuid, [1, 2, 3], { node, nodes, order })
  let tree = render()
  assert.match(styleOf(tree), /\[data-chat-node-key="k-user"\]/)
  nodes.set('k-user', { ...nodes.get('k-user'), anchorSeq: 9 })
  tree = render()
  assert.doesNotMatch(styleOf(tree), /\[data-chat-node-key="k-user"\]/)
})
