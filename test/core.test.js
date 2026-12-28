import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  PROJECTION_KEY,
  applyProjection,
  blockMap,
  blockMetadata,
  buildBlocksMessage,
  buildPromptMessage,
  findMatchesInBlock,
  initialProjectionState,
  isUuidV4,
  messageText,
  queryNotFound,
  uuidNotFound,
} from '../core.js'
import { apply } from '../host.js'

function userEvent(seq, text, source = { kind: 'user' }, time = 1000 + seq) {
  return {
    type: 'user/message',
    seq,
    time,
    data: {
      id: `user-${seq}`,
      role: 'user',
      content: [{ type: 'text', text }],
      source,
    },
  }
}

function assistantEvent(seq, turn, text, time = 1000 + seq) {
  return {
    type: 'assistant/message',
    seq,
    time,
    data: {
      turn,
      step: 1,
      message: {
        id: `assistant-${seq}`,
        role: 'assistant',
        content: [{ type: 'text', text }],
        source: { kind: 'model', provider: 'test', model: 'test' },
      },
    },
  }
}

function summaryEvent(seq, id, shadowedSeqs, tokens, time = 1000 + seq) {
  return {
    type: 'compaction/summary',
    seq,
    time,
    data: {
      compactionId: id,
      summary: [{ type: 'text', text: 'summary' }],
      shadowedRange: { start: shadowedSeqs[0], end: shadowedSeqs.at(-1) },
      shadowedSeqs,
      shadowedTokenCount: tokens,
      provider: 'test',
      model: 'test',
    },
  }
}

function feed(events) {
  let state = initialProjectionState()
  for (const event of events) state = applyProjection(state, event)
  return state
}

test('projects a compaction block with v4 UUID, time, rounds and token count', () => {
  const id = randomUUID()
  const state = feed([
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    userEvent(1, 'first question'),
    assistantEvent(2, 1, 'first answer'),
    { type: 'turn/start', seq: 3, time: 1003, data: { turn: 2 } },
    userEvent(4, 'second question'),
    assistantEvent(5, 2, 'second answer'),
    summaryEvent(6, id, [1, 2, 4, 5], 1234, 2006),
  ])
  assert.equal(state.blocks.length, 1)
  const block = state.blocks[0]
  assert.equal(block.uuid, id)
  assert.equal(isUuidV4(block.uuid), true)
  assert.equal(block.compact_time, new Date(2006).toISOString())
  assert.equal(block.round, 2)
  assert.equal(block.used_token, 1234)
  assert.deepEqual(block.shadowedSeqs, [1, 2, 4, 5])
  assert.deepEqual(blockMetadata(block), {
    uuid: id,
    compact_time: new Date(2006).toISOString(),
    round: 2,
    used_token: 1234,
  })
})

test('ignores unrelated events without replacing state', () => {
  const state = initialProjectionState()
  const next = applyProjection(state, { type: 'step/start', seq: 0, time: 1, data: { turn: 1, step: 1 } })
  assert.equal(next, state)
})

test('tracks injected prompt and block JSON messages and checkpoint position', () => {
  const id = randomUUID()
  let state = feed([
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    userEvent(1, 'question'),
    assistantEvent(2, 1, 'answer'),
    summaryEvent(3, id, [1, 2], 50),
  ])
  const prompt = buildPromptMessage(state.blocks[0])
  state = applyProjection(state, userEvent(4, prompt.content[0].text, prompt.source))
  assert.equal(state.promptSent[id], true)
  assert.equal(state.blocksSent[id], undefined)

  const blocks = buildBlocksMessage(state.blocks, id)
  state = applyProjection(state, userEvent(5, blocks.content[0].text, blocks.source))
  assert.equal(state.blocksSent[id], true)

  state = applyProjection(state, userEvent(6, 'summary', {
    kind: 'compact-checkpoint',
    compactionId: id,
  }))
  assert.equal(state.blocks[0].checkpointSeq, 6)
  assert.equal(state.blocks[0].round, 1)
})

test('builds the exact public block map and JSON context', () => {
  const id = randomUUID()
  const state = feed([
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    userEvent(1, 'question'),
    assistantEvent(2, 1, 'answer'),
    summaryEvent(3, id, [1, 2], 50, 2000),
  ])
  assert.deepEqual(blockMap(state.blocks), {
    [id]: {
      compact_time: new Date(2000).toISOString(),
      round: 1,
      used_token: 50,
    },
  })
  const message = buildBlocksMessage(state.blocks, id)
  assert.equal(message.source.kind, 'css-compact-blocks')
  assert.equal(message.source.compactionId, id)
  assert.equal(message.content[0].text, JSON.stringify(blockMap(state.blocks)))
  const prompt = buildPromptMessage(state.blocks[0])
  assert.match(prompt.content[0].text, /css_compact/)
  assert.equal(prompt.source.compactionId, id)
})

test('searches original folded messages and reports exact line numbers', async () => {
  const events = new Map([
    [1, userEvent(1, 'hello\nneedle here')],
    [2, assistantEvent(2, 1, 'other\nneedle again')],
  ])
  const session = {
    async readEvents() {
      return [...events.values()]
    },
    deriveEventMessage(event) {
      return event.type === 'user/message' ? event.data : event.data.message
    },
  }
  const matches = await findMatchesInBlock(session, { shadowedSeqs: [1, 2] }, 'needle')
  assert.deepEqual(matches, {
    0: { line: 2, text: 'needle here', role: 'user', seq: 1 },
    1: { line: 4, text: 'needle again', role: 'assistant', seq: 2 },
  })
  assert.deepEqual(await findMatchesInBlock(session, { shadowedSeqs: [1, 2] }, 'absent'), {})
  assert.equal(uuidNotFound('abc'), '404: uuidabc not found.')
  assert.equal(queryNotFound('abc', 'needle'), '0: queryneedle not found in uuidabc')
})

test('flattens text, reasoning, tool calls and attachments for search', () => {
  const text = messageText({
    content: [
      { type: 'reasoning', text: 'thinking' },
      { type: 'text', text: 'answer' },
      { type: 'tool-call', name: 'read', arguments: '{"path":"a.txt"}' },
      { type: 'image' },
      { type: 'file', attachment: { name: 'report.pdf' } },
    ],
  })
  assert.equal(text, 'thinking\nanswer\nread {"path":"a.txt"}\n[image]\n[file: report.pdf]')
})

test('registers tools and injects prompt plus blocks JSON once after compaction', async () => {
  const id = randomUUID()
  let state = feed([
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    userEvent(1, 'question'),
    assistantEvent(2, 1, 'answer'),
    summaryEvent(3, id, [1, 2], 50, 2000),
  ])
  const tools = new Map()
  let preStep
  const ctx = {
    effect(fn) {
      return fn()
    },
    sessionProjections: {
      async register(definition) {
        assert.equal(definition.key, PROJECTION_KEY)
        return {
          stateOf() {
            return state
          },
        }
      },
    },
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
    on(name, listener) {
      if (name === 'agent/pre-step') preStep = listener
      return () => {}
    },
  }
  await apply(ctx)
  assert.deepEqual([...tools.keys()].sort(), ['css_compact', 'find_block_before', 'get_all_blocks'])

  const exec = { agent: { session: {} } }
  assert.deepEqual(JSON.parse(await tools.get('css_compact').execute({}, exec)), {
    uuid: id,
    compact_time: new Date(2000).toISOString(),
    round: 1,
    used_token: 50,
  })
  assert.deepEqual(JSON.parse(await tools.get('get_all_blocks').execute({}, exec)), {
    [id]: {
      compact_time: new Date(2000).toISOString(),
      round: 1,
      used_token: 50,
    },
  })

  const decision = await preStep({
    agent: { session: {} },
    messages: [],
  }, async () => ({ kind: 'enter', messages: [], startsRequestSeries: true }))
  assert.equal(decision.kind, 'enter')
  assert.equal(decision.startsRequestSeries, true)
  assert.equal(decision.messages.length, 2)
  assert.equal(decision.messages[0].source.kind, 'css-compact-prompt')
  assert.equal(decision.messages[1].source.kind, 'css-compact-blocks')
  assert.deepEqual(JSON.parse(decision.messages[1].content[0].text), {
    [id]: {
      compact_time: new Date(2000).toISOString(),
      round: 1,
      used_token: 50,
    },
  })

  state = applyProjection(state, userEvent(4, decision.messages[0].content[0].text, decision.messages[0].source))
  state = applyProjection(state, userEvent(5, decision.messages[1].content[0].text, decision.messages[1].source))
  const second = await preStep({
    agent: { session: {} },
    messages: [],
  }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(second.messages.length, 0)
})
