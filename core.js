import { randomUUID } from 'node:crypto'

export const PROJECTION_KEY = 'cssCompactBlocks'
export const COMPACT_BLOCK_KIND = 'css-compact-block'
export const PROMPT_KIND = 'css-compact-prompt'
export const BLOCKS_KIND = 'css-compact-blocks'
export const BLOCK_UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const CSS_COMPACT_PROMPT = [
  '上下文压缩已经完成。请立即调用 `css_compact`（无参数）登记本次压缩块，然后继续完成用户的请求。',
  '`css_compact` 会把本次压缩前的消息折叠为一个 <block>，并返回该块的 UUID、压缩时间、轮数和 token。',
].join('\n')

const EMPTY_STATE = Object.freeze({
  blocks: [],
  turnsBySeq: {},
  currentTurn: null,
  promptSent: {},
  blocksSent: {},
})

/** Fresh plain-JSON projection state. */
export function initialProjectionState() {
  return {
    blocks: [],
    turnsBySeq: {},
    currentTurn: null,
    promptSent: {},
    blocksSent: {},
  }
}

/** Whether a value is a canonical RFC 4122 version-4 UUID. */
export function isUuidV4(value) {
  return typeof value === 'string' && BLOCK_UUID_V4.test(value)
}

/** Return the public, compact block metadata map keyed by UUID. */
export function blockMap(blocks) {
  const map = {}
  for (const block of blocks) {
    map[block.uuid] = {
      compact_time: block.compact_time,
      round: block.round,
      used_token: block.used_token,
    }
  }
  return map
}

/** Return the public metadata for one block. */
export function blockMetadata(block) {
  return {
    uuid: block.uuid,
    compact_time: block.compact_time,
    round: block.round,
    used_token: block.used_token,
  }
}

/** Build a stable block from one committed compaction/summary event. */
export function makeBlockFromSummary(event, turnsBySeq) {
  const data = event.data
  const shadowedSeqs = Array.isArray(data.shadowedSeqs)
    ? data.shadowedSeqs.filter(seq => Number.isSafeInteger(seq) && seq >= 0)
    : []
  const turns = new Set()
  for (const seq of shadowedSeqs) {
    const turn = turnsBySeq[String(seq)]
    if (Number.isSafeInteger(turn)) turns.add(turn)
  }
  return {
    uuid: String(data.compactionId),
    compact_time: new Date(event.time).toISOString(),
    round: turns.size > 0 ? turns.size : (shadowedSeqs.length > 0 ? 1 : 0),
    used_token: Number.isFinite(data.shadowedTokenCount) ? data.shadowedTokenCount : 0,
    shadowedSeqs: [...shadowedSeqs],
    summarySeq: event.seq,
    checkpointSeq: null,
  }
}

/**
 * Pure projection transition. Unrelated events return the same state reference.
 * `turnsBySeq` is an internal fold index; `blocks` is the wire-visible value.
 */
export function applyProjection(state, event) {
  switch (event.type) {
    case 'turn/start':
      return { ...state, currentTurn: event.data.turn }
    case 'user/message': {
      const source = event.data?.source
      if (source?.kind === PROMPT_KIND && typeof source.compactionId === 'string') {
        return { ...state, promptSent: { ...state.promptSent, [source.compactionId]: true } }
      }
      if (source?.kind === BLOCKS_KIND && typeof source.compactionId === 'string') {
        return { ...state, blocksSent: { ...state.blocksSent, [source.compactionId]: true } }
      }
      if (source?.kind === 'compact-checkpoint' && typeof source.compactionId === 'string') {
        let changed = false
        const blocks = state.blocks.map((block) => {
          if (block.uuid !== source.compactionId || block.checkpointSeq === event.seq) return block
          changed = true
          return { ...block, checkpointSeq: event.seq }
        })
        return changed ? { ...state, blocks } : state
      }
      if (source?.kind === 'user' && Number.isSafeInteger(state.currentTurn)) {
        return {
          ...state,
          turnsBySeq: { ...state.turnsBySeq, [String(event.seq)]: state.currentTurn },
        }
      }
      return state
    }
    case 'assistant/message':
    case 'tool/result': {
      const turn = event.data?.turn
      if (!Number.isSafeInteger(turn)) return state
      return {
        ...state,
        turnsBySeq: { ...state.turnsBySeq, [String(event.seq)]: turn },
      }
    }
    case 'compaction/summary': {
      const block = makeBlockFromSummary(event, state.turnsBySeq)
      const existing = state.blocks.findIndex(item => item.uuid === block.uuid)
      const blocks = existing === -1
        ? [...state.blocks, block]
        : state.blocks.map((item, index) => index === existing ? block : item)
      return { ...state, blocks }
    }
    default:
      return state
  }
}

/** Build the post-compaction model instruction as a durable user-role context message. */
export function buildPromptMessage(block) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: CSS_COMPACT_PROMPT }],
    source: {
      kind: PROMPT_KIND,
      compactionId: block.uuid,
      form: 'notice',
      summary: 'Call css_compact after context compaction',
    },
  }
}

/** Build the JSON block-map message attached to the first step after a compaction. */
export function buildBlocksMessage(blocks, compactionId) {
  const json = JSON.stringify(blockMap(blocks))
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: json }],
    source: {
      kind: BLOCKS_KIND,
      compactionId,
      form: 'notice',
      summary: 'Existing css-compact blocks',
    },
  }
}

/** Flatten the searchable textual representation of one derived message. */
export function messageText(message) {
  const content = Array.isArray(message?.content) ? message.content : []
  const parts = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    if (block.type === 'text' || block.type === 'reasoning') {
      if (typeof block.text === 'string' && block.text.length > 0) parts.push(block.text)
    } else if (block.type === 'tool-call') {
      const name = typeof block.name === 'string' ? block.name : ''
      const args = typeof block.arguments === 'string' ? block.arguments : ''
      if (name || args) parts.push([name, args].filter(Boolean).join(' '))
    } else if (block.type === 'image') {
      parts.push('[image]')
    } else if (block.type === 'file') {
      parts.push(`[file: ${block.attachment?.name ?? 'attachment'}]`)
    }
  }
  return parts.join('\n')
}

/**
 * Search the original events represented by one block. Line numbers are
 * 1-based across the block; results are keyed by dense numeric strings.
 */
export async function findMatchesInBlock(session, block, query) {
  const seqs = Array.isArray(block?.shadowedSeqs) ? block.shadowedSeqs : []
  if (seqs.length === 0) return {}
  const min = Math.min(...seqs)
  const max = Math.max(...seqs)
  const events = await session.readEvents(min, max + 1)
  const bySeq = new Map(events.map(event => [event.seq, event]))
  const matches = {}
  let line = 0
  let index = 0
  for (const seq of seqs) {
    const event = bySeq.get(seq)
    if (event === undefined) continue
    const message = session.deriveEventMessage(event)
    if (message === null || message === undefined) continue
    const lines = messageText(message).split(/\r?\n/)
    for (const text of lines) {
      line += 1
      if (!text.includes(query)) continue
      matches[String(index++)] = {
        line,
        text,
        role: message.role,
        seq,
      }
    }
  }
  return matches
}

/** Format the exact uuid-not-found diagnostic. */
export function uuidNotFound(uuid) {
  return `404: uuid${uuid} not found.`
}

/** Format the exact query-not-found diagnostic. */
export function queryNotFound(uuid, query) {
  return `0: query${query} not found in uuid${uuid}`
}

/** Format a successful find_block_before result. */
export function foundMatches(matches) {
  return `0: ${JSON.stringify(matches)}`
}

/** Return the most recent block in a projection state. */
export function latestBlock(state) {
  return state.blocks.length > 0 ? state.blocks[state.blocks.length - 1] : undefined
}

export { EMPTY_STATE }
