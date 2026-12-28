import {
  PROJECTION_KEY,
  applyProjection,
  blockMap,
  blockMetadata,
  buildBlocksMessage,
  buildPromptMessage,
  findMatchesInBlock,
  foundMatches,
  initialProjectionState,
  latestBlock,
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
  },
  required: ['uuid', 'query'],
  additionalProperties: false,
}

const CSS_COMPACT_DESCRIPTION = [
  'Call immediately after context compaction to register and fold the latest compacted span as a <block>.',
  'Takes no arguments and returns the block UUID, compact time, round count, and token count.',
  'Calling it again is idempotent and returns the latest block.',
].join(' ')

const GET_ALL_BLOCKS_DESCRIPTION = [
  'Return all existing <block> metadata for this conversation as a JSON object keyed by UUID.',
  'Each value has compact_time, round, and used_token.',
].join(' ')

const FIND_BLOCK_BEFORE_DESCRIPTION = [
  'Search the original messages folded into one <block> for an exact substring.',
  'Returns lines with line, text, role, and seq. A missing UUID returns 404: uuid<uuid> not found.',
  'A missing query returns 0: query<query> not found in uuid<uuid>.',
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
    name: 'css_compact',
    host: 'independent',
    description: CSS_COMPACT_DESCRIPTION,
    parameters: NO_PARAMETERS,
    output: STRING_OUTPUT,
    isConcurrencySafe: () => true,
    async execute(_args, exec) {
      const session = sessionOf(exec)
      if (session === undefined) return '404: no conversation found.'
      const block = latestBlock(projection.stateOf(session))
      if (block === undefined) return '404: no compaction found in this conversation.'
      return JSON.stringify(blockMetadata(block))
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
      const session = sessionOf(exec)
      if (session === undefined) return uuidNotFound(uuid)
      const state = projection.stateOf(session)
      const block = state.blocks.find(item => item.uuid === uuid)
      if (block === undefined) return uuidNotFound(uuid)
      const matches = await findMatchesInBlock(session, block, query)
      if (Object.keys(matches).length === 0) return queryNotFound(uuid, query)
      return foundMatches(matches)
    },
  })

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    const session = payload?.agent?.session
    if (session === undefined) return decision
    const state = projection.stateOf(session)
    if (state.blocks.length === 0) return decision

    const pendingPrompt = state.blocks.find(block => state.promptSent[block.uuid] !== true)
    const pendingBlocks = state.blocks.some(block => state.blocksSent[block.uuid] !== true)
    if (pendingPrompt === undefined && !pendingBlocks) return decision

    const injected = []
    if (pendingPrompt !== undefined) injected.push(buildPromptMessage(pendingPrompt))
    if (pendingBlocks) injected.push(buildBlocksMessage(state.blocks, latestBlock(state).uuid))
    return {
      ...decision,
      messages: [...injected, ...decision.messages],
    }
  })
}
