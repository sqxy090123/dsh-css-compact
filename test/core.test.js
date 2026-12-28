import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  FIND_MATCH_DEFAULT_LIMIT,
  FIND_MATCH_MAX_LIMIT,
  PROJECTION_KEY,
  applyProjection,
  findMatchesInBlock,
  foundMatches,
  initialProjectionState,
  isUuidV4,
  messageText,
  normalizeMatchLimit,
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

function searchSession(entries) {
  const events = new Map(entries)
  return {
    async readEvents() {
      return [...events.values()]
    },
    deriveEventMessage(event) {
      return event.type === 'user/message' ? event.data : event.data.message
    },
  }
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
  assert.equal(block.summarySeq, 6)
  assert.equal(block.checkpointSeq, null)
})

test('ignores unrelated events without replacing state', () => {
  const state = initialProjectionState()
  const next = applyProjection(state, { type: 'step/start', seq: 0, time: 1, data: { turn: 1, step: 1 } })
  assert.equal(next, state)
})

test('tracks the checkpoint position on the block', () => {
  const id = randomUUID()
  let state = feed([
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    userEvent(1, 'question'),
    assistantEvent(2, 1, 'answer'),
    summaryEvent(3, id, [1, 2], 50),
  ])
  state = applyProjection(state, userEvent(4, 'summary', {
    kind: 'compact-checkpoint',
    compactionId: id,
  }))
  assert.equal(state.blocks[0].checkpointSeq, 4)
  assert.equal(state.blocks[0].round, 1)
  // Ordinary user messages never move the checkpoint.
  state = applyProjection(state, userEvent(5, 'next question'))
  assert.equal(state.blocks[0].checkpointSeq, 4)
})

test('searches original folded messages and reports exact line numbers', async () => {
  const session = searchSession([
    [1, userEvent(1, 'hello\nneedle here')],
    [2, assistantEvent(2, 1, 'other\nneedle again')],
  ])
  const result = await findMatchesInBlock(session, { shadowedSeqs: [1, 2] }, 'needle')
  assert.deepEqual(result, {
    matches: {
      0: { line: 2, text: 'needle here', role: 'user', seq: 1 },
      1: { line: 4, text: 'needle again', role: 'assistant', seq: 2 },
    },
    total: 2,
    truncated: false,
  })
  assert.deepEqual(await findMatchesInBlock(session, { shadowedSeqs: [1, 2] }, 'absent'), {
    matches: {},
    total: 0,
    truncated: false,
  })
  assert.equal(foundMatches(result.matches), `0: ${JSON.stringify(result.matches)}`)
  assert.equal(uuidNotFound('abc'), '404: uuidabc not found.')
  assert.equal(queryNotFound('abc', 'needle'), '0: queryneedle not found in uuidabc')
})

test('caps returned matching lines and reports truncation', async () => {
  const session = searchSession([
    [1, userEvent(1, 'needle one\nneedle two\nneedle three')],
  ])
  const result = await findMatchesInBlock(session, { shadowedSeqs: [1] }, 'needle', 2)
  assert.equal(Object.keys(result.matches).length, 2)
  assert.equal(result.total, 3)
  assert.equal(result.truncated, true)
  const text = foundMatches(result.matches, { truncated: true, total: result.total, limit: 2 })
  assert.match(text, /^0: \{/)
  assert.match(text, /Truncated: showing 2 of 3 matching lines \(limit 2, max 200\)/)
})

test('normalizes the match limit into the supported range', () => {
  assert.equal(normalizeMatchLimit(undefined), FIND_MATCH_DEFAULT_LIMIT)
  assert.equal(normalizeMatchLimit(0), 1)
  assert.equal(normalizeMatchLimit(999), FIND_MATCH_MAX_LIMIT)
  assert.equal(normalizeMatchLimit('12'), 12)
  assert.equal(normalizeMatchLimit('abc'), FIND_MATCH_DEFAULT_LIMIT)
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

test('registers get_all_blocks and find_block_before and never injects prompt messages', async () => {
  const id = randomUUID()
  const state = feed([
    { type: 'turn/start', seq: 0, time: 1000, data: { turn: 1 } },
    userEvent(1, 'needle question'),
    assistantEvent(2, 1, 'answer'),
    summaryEvent(3, id, [1, 2], 50, 2000),
  ])
  const tools = new Map()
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
    on() {
      throw new Error('css-compact must not listen for agent/pre-step')
    },
  }
  await apply(ctx)
  assert.deepEqual([...tools.keys()], ['get_all_blocks', 'find_block_before'])

  const session = searchSession([
    [1, userEvent(1, 'needle question')],
    [2, assistantEvent(2, 1, 'answer')],
  ])
  const exec = { agent: { session } }
  const all = tools.get('get_all_blocks')
  const listed = JSON.parse(await all.execute({}, exec))
  assert.deepEqual(listed, {
    [id]: {
      compact_time: new Date(2000).toISOString(),
      round: 1,
      used_token: 50,
    },
  })
  assert.equal(await all.execute({}, {}), '{}')

  const tool = tools.get('find_block_before')
  const found = await tool.execute({ uuid: id, query: 'needle' }, exec)
  assert.equal(found, `0: ${JSON.stringify({ 0: { line: 1, text: 'needle question', role: 'user', seq: 1 } })}`)
  assert.equal(await tool.execute({ uuid: id, query: 'absent' }, exec), queryNotFound(id, 'absent'))
  assert.equal(await tool.execute({ uuid: 'missing', query: 'x' }, exec), uuidNotFound('missing'))
  assert.equal(await tool.execute({ uuid: id, query: 'needle', limit: 0 }, exec), `400: limit must be an integer between 1 and ${FIND_MATCH_MAX_LIMIT}.`)
  assert.equal(await tool.execute({ uuid: id, query: 'needle', limit: 500 }, exec), `400: limit must be an integer between 1 and ${FIND_MATCH_MAX_LIMIT}.`)
  const capped = await tool.execute({ uuid: id, query: 'needle', limit: 1 }, exec)
  assert.equal(capped, `0: ${JSON.stringify({ 0: { line: 1, text: 'needle question', role: 'user', seq: 1 } })}`)
})
