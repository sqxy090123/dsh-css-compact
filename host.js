import {
  FIND_MATCH_DEFAULT_LIMIT,
  FIND_MATCH_MAX_LIMIT,
  PROJECTION_KEY,
  applyProjection,
  blockMap,
  findMatchesInBlock,
  foundMatches,
  initialProjectionState,
  queryNotFound,
  uuidNotFound,
} from './core.js'

export const inject = ['tools', 'sessionProjections']

const passthroughSchema = {
  parse(value) {
    return value
  },
  safeParse(value) {
    return { success: true, data: value }
  },
}

const STRING_OUTPUT = {
  schema: { type: 'string' },
  render(_args, value) {
    return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]
  },
}

const NO_PARAMETERS = {
  type: 'object',
  properties: {},
  additionalProperties: false,
}

const FIND_PARAMETERS = {
  type: 'object',
  properties: {
    uuid: {
      type: 'string',
      description: 'The v4 UUID shown by a <block>.',
    },
    query: {
      type: 'string',
      description: 'Exact, case-sensitive single-line substring to look for in that block.',
    },
    limit: {
      type: 'integer',
      minimum: 1,
      maximum: FIND_MATCH_MAX_LIMIT,
      description: `Maximum number of matching lines to return (default ${FIND_MATCH_DEFAULT_LIMIT}, max ${FIND_MATCH_MAX_LIMIT}).`,
    },
  },
  required: ['uuid', 'query'],
  additionalProperties: false,
}

const FIND_BLOCK_BEFORE_DESCRIPTION = [
  'Search the original messages folded into one <block> for an exact substring.',
  'Call this first whenever the user refers to earlier conversation content that may have been compacted or is only available as a summary: do not rely on memory or the summary alone, look up the original messages.',
  'Call get_all_blocks first to obtain the <block> UUIDs of this conversation, then pass the matching uuid and a query.',
  'Returns lines with line, text, role, and seq, capped at limit matching lines (default 50, max 200).',
  'A missing UUID returns 404: uuid<uuid> not found.',
  'A missing query returns 0: query<query> not found in uuid<uuid>.',
].join(' ')

const GET_ALL_BLOCKS_DESCRIPTION = [
  'List every <block> in this conversation as a JSON object keyed by UUID, each value having compact_time, round, and used_token.',
  'Call this first whenever earlier conversation content may have been compacted and you need to inspect the original messages: it gives you the block UUIDs required by find_block_before.',
  'Returns {} when nothing has been compacted yet.',
].join(' ')

function sessionOf(exec) {
  return exec?.agent?.session
}

function registerTool(ctx, tool) {
  return ctx.effect(() => ctx.tools.register(tool), `css-compact: tool ${tool.name}`)
}

export async function apply(ctx) {
  const projection = await ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateVersion: 1,
    stateSchema: passthroughSchema,
    init: initialProjectionState,
    apply: applyProjection,
    wire: {
      viewSchema: passthroughSchema,
      view: state => state.blocks,
      summary: false,
    },
  })

  registerTool(ctx, {
    name: 'get_all_blocks',
    host: 'independent',
    description: GET_ALL_BLOCKS_DESCRIPTION,
    parameters: NO_PARAMETERS,
    output: STRING_OUTPUT,
    isConcurrencySafe: () => true,
    async execute(_args, exec) {
      const session = sessionOf(exec)
      if (session === undefined) return JSON.stringify({})
      return JSON.stringify(blockMap(projection.stateOf(session).blocks))
    },
  })

  registerTool(ctx, {
    name: 'find_block_before',
    host: 'independent',
    description: FIND_BLOCK_BEFORE_DESCRIPTION,
    parameters: FIND_PARAMETERS,
    output: STRING_OUTPUT,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const uuid = args?.uuid
      const query = args?.query
      if (typeof uuid !== 'string' || typeof query !== 'string') {
        return '400: uuid and query must be strings.'
      }
      const requested = args?.limit
      if (requested !== undefined
        && (!Number.isSafeInteger(requested) || requested < 1 || requested > FIND_MATCH_MAX_LIMIT)) {
        return `400: limit must be an integer between 1 and ${FIND_MATCH_MAX_LIMIT}.`
      }
      const limit = requested === undefined ? FIND_MATCH_DEFAULT_LIMIT : requested
      const session = sessionOf(exec)
      if (session === undefined) return uuidNotFound(uuid)
      const state = projection.stateOf(session)
      const block = state.blocks.find(item => item.uuid === uuid)
      if (block === undefined) return uuidNotFound(uuid)
      const result = await findMatchesInBlock(session, block, query, limit)
      if (result.total === 0) return queryNotFound(uuid, query)
      return foundMatches(result.matches, { truncated: result.truncated, total: result.total, limit })
    },
  })
}
