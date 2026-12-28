export const PROJECTION_KEY = 'cssCompactBlocks'
export const COMPACT_BLOCK_KIND = 'css-compact-block'
export const BLOCK_UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Default and hard upper bound for the number of lines find_block_before returns. */
export const FIND_MATCH_DEFAULT_LIMIT = 50
export const FIND_MATCH_MAX_LIMIT = 200

const EMPTY_STATE = Object.freeze({
  blocks: [],
  turnsBySeq: {},
  currentTurn: null,
})

/** Fresh plain-JSON projection state. */
export function initialProjectionState() {
  return {
    blocks: [],
    turnsBySeq: {},
    currentTurn: null,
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

/** Clamp a requested match limit into the supported range. */
export function normalizeMatchLimit(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return FIND_MATCH_DEFAULT_LIMIT
  return Math.min(FIND_MATCH_MAX_LIMIT, Math.max(1, Math.trunc(number)))
}

/**
 * Search the original events represented by one block. Line numbers are
 * 1-based across the block; results are keyed by dense numeric strings and
 * capped at `limit` entries. `total` still counts every matching line.
 */
export async function findMatchesInBlock(session, block, query, limit = FIND_MATCH_DEFAULT_LIMIT) {
  const cap = normalizeMatchLimit(limit)
  const seqs = Array.isArray(block?.shadowedSeqs) ? block.shadowedSeqs : []
  if (seqs.length === 0) return { matches: {}, total: 0, truncated: false }
  const min = Math.min(...seqs)
  const max = Math.max(...seqs)
  const events = await session.readEvents(min, max + 1)
  const bySeq = new Map(events.map(event => [event.seq, event]))
  const matches = {}
  let line = 0
  let index = 0
  let total = 0
  for (const seq of seqs) {
    const event = bySeq.get(seq)
    if (event === undefined) continue
    const message = session.deriveEventMessage(event)
    if (message === null || message === undefined) continue
    const lines = messageText(message).split(/\r?\n/)
    for (const text of lines) {
      line += 1
      if (!text.includes(query)) continue
      total += 1
      if (index >= cap) continue
      matches[String(index++)] = {
        line,
        text,
        role: message.role,
        seq,
      }
    }
  }
  return { matches, total, truncated: total > index }
}

/** Format the exact uuid-not-found diagnostic. */
export function uuidNotFound(uuid) {
  return `404: uuid${uuid} not found.`
}

/** Format the exact query-not-found diagnostic. */
export function queryNotFound(uuid, query) {
  return `0: query${query} not found in uuid${uuid}`
}

/** Format a find_block_before result, appending a truncation notice when capped. */
export function foundMatches(matches, { truncated = false, total = 0, limit = FIND_MATCH_DEFAULT_LIMIT } = {}) {
  const json = JSON.stringify(matches)
  if (!truncated) return `0: ${json}`
  const shown = Object.keys(matches).length
  return `0: ${json}\nTruncated: showing ${shown} of ${total} matching lines (limit ${limit}, max ${FIND_MATCH_MAX_LIMIT}). Narrow the query or raise limit.`
}

export { EMPTY_STATE }
