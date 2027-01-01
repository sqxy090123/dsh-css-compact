window.__ModuleLoader__.load({
  id: 'dsh-css-compact',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'css-compact'
    const NODE_KIND = 'css-compact-block'
    const PROJECTION_KEY = 'cssCompactBlocks'
    const CHECKPOINT_KIND = 'compact-checkpoint'
    const MAX_DRAWERS = 20
    const ROW_CONFIG_KEY = 'dsh-css-compact#css-compact'

    const TRANSLATIONS = {
      en: {
        label: 'Compacted conversation',
        expand: 'Expand compacted conversation',
        collapse: 'Collapse compacted conversation',
        round: '{count} rounds',
        tokens: '{count} tokens',
        uuid: 'UUID',
        settingsSummary: 'Maximum open drawers per conversation: {count}.',
        settingsLabel: 'Maximum open drawers per conversation',
        settingsHint: 'Whole number from 1 to 20, default 1. The change applies immediately to open conversations; no page refresh needed.',
        settingsSave: 'Save',
        settingsSaving: 'Saving…',
        settingsSaved: 'Saved.',
        settingsReset: 'Reset to default',
        settingsResetDone: 'Reset to the default value.',
        settingsInvalid: 'Enter a whole number between 1 and 20.',
        settingsFailed: 'The Host did not accept the value; nothing was saved.',
        settingsLoading: 'Loading…',
        settingsUnavailable: 'Settings are not available in this profile.',
        settingsReadOnly: 'This profile stores configuration read-only.',
      },
      zh: {
        label: '已压缩对话',
        expand: '展开已压缩对话',
        collapse: '收起已压缩对话',
        round: '{count} 轮',
        tokens: '{count} tokens',
        uuid: 'UUID',
        settingsSummary: '同一对话窗口最多同时展开 {count} 个抽屉。',
        settingsLabel: '同一对话窗口最多同时展开的压缩块数',
        settingsHint: '1–20 的整数，默认 1。修改后立即对已打开的对话生效，无需刷新页面。',
        settingsSave: '保存',
        settingsSaving: '保存中…',
        settingsSaved: '已保存。',
        settingsReset: '恢复默认',
        settingsResetDone: '已恢复默认值。',
        settingsInvalid: '请输入 1 到 20 之间的整数。',
        settingsFailed: 'Host 没有接受这个值，未保存。',
        settingsLoading: '加载中…',
        settingsUnavailable: '当前 profile 无法编辑该设置。',
        settingsReadOnly: '当前 profile 的配置为只读。',
      },
    }

    function safeT(t, key, params) {
      try {
        const value = t(key, params)
        if (typeof value === 'string' && value !== key) return value
      } catch {
        // Fall through to the built-in dictionary.
      }
      const template = TRANSLATIONS.en[key] ?? key
      if (params === undefined) return template
      return template.replace(/\{(\w+)\}/g, (match, name) => (
        name in params ? String(params[name]) : match
      ))
    }

    function normalizeMaxOpenDrawers(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return 1
      return Math.min(MAX_DRAWERS, Math.max(1, Math.trunc(number)))
    }

    function readSetting(config, key, fallback) {
      const field = config?.[key]
      if (field !== null && typeof field === 'object' && typeof field.get === 'function') {
        const value = field.get()
        return value === undefined ? fallback : value
      }
      return field === undefined ? fallback : field
    }

    /**
     * In-memory drawer state. It is scoped to one conversation (sessionId), so
     * the FIFO limit counts only drawers in that conversation window.
     */
    function createDrawerController(config) {
      const sessions = new Map()
      let settings = readSettings()

      function readSettings() {
        return {
          maxOpenDrawers: normalizeMaxOpenDrawers(readSetting(config, 'maxOpenDrawers', 1)),
        }
      }

      function makeSnapshot(openOrder) {
        return Object.freeze({
          openOrder: Object.freeze([...openOrder]),
          maxOpenDrawers: settings.maxOpenDrawers,
        })
      }

      let defaultSnapshot = makeSnapshot([])

      function ensure(sessionId) {
        let state = sessions.get(sessionId)
        if (state === undefined) {
          state = { openOrder: [], listeners: new Set(), snapshot: defaultSnapshot }
          sessions.set(sessionId, state)
        }
        return state
      }

      function notify(state) {
        for (const listener of [...state.listeners]) {
          try {
            listener()
          } catch {
            // A renderer that has already unmounted must not block the others.
          }
        }
      }

      function replaceOpenOrder(sessionId, nextOpenOrder) {
        const state = ensure(sessionId)
        const same = nextOpenOrder.length === state.openOrder.length
          && nextOpenOrder.every((uuid, index) => uuid === state.openOrder[index])
        if (same) return
        state.openOrder = nextOpenOrder
        state.snapshot = makeSnapshot(nextOpenOrder)
        notify(state)
      }

      function subscribe(sessionId, listener) {
        const state = ensure(sessionId)
        state.listeners.add(listener)
        return () => {
          state.listeners.delete(listener)
          if (state.listeners.size === 0) sessions.delete(sessionId)
        }
      }

      function getSnapshot(sessionId) {
        return sessions.get(sessionId)?.snapshot ?? defaultSnapshot
      }

      function refreshSettings() {
        const next = readSettings()
        const changed = next.maxOpenDrawers !== settings.maxOpenDrawers
        settings = next
        if (!changed) return
        defaultSnapshot = makeSnapshot([])
        for (const [sessionId, state] of sessions) {
          let openOrder = state.openOrder
          if (openOrder.length > settings.maxOpenDrawers) {
            openOrder = openOrder.slice(openOrder.length - settings.maxOpenDrawers)
          }
          state.openOrder = openOrder
          state.snapshot = makeSnapshot(openOrder)
          notify(state)
        }
      }

      function open(sessionId, uuid) {
        if (typeof uuid !== 'string' || uuid === '') return
        refreshSettings()
        const state = ensure(sessionId)
        const next = state.openOrder.filter(item => item !== uuid)
        while (next.length >= settings.maxOpenDrawers) next.shift()
        next.push(uuid)
        replaceOpenOrder(sessionId, next)
      }

      function close(sessionId, uuid) {
        const state = sessions.get(sessionId)
        if (state === undefined || !state.openOrder.includes(uuid)) return
        replaceOpenOrder(sessionId, state.openOrder.filter(item => item !== uuid))
      }

      function toggle(sessionId, uuid) {
        if (isOpen(sessionId, uuid)) close(sessionId, uuid)
        else open(sessionId, uuid)
      }

      function isOpen(sessionId, uuid) {
        return sessions.get(sessionId)?.openOrder.includes(uuid) === true
      }

      return { subscribe, getSnapshot, open, close, toggle, isOpen, refreshSettings }
    }

    function compactionIdOf(event) {
      if (event.type === 'user/message') {
        const source = event.data && event.data.source
        if (source && source.kind === CHECKPOINT_KIND && typeof source.compactionId === 'string') {
          return source.compactionId
        }
        return null
      }
      if (event.type === 'compaction/start'
        || event.type === 'compaction/summary'
        || event.type === 'compaction/end') {
        const id = event.data && event.data.compactionId
        return typeof id === 'string' && id !== '' ? id : null
      }
      return null
    }

    function stateFromEvent(event, previous) {
      const id = compactionIdOf(event)
      if (id === null) return previous
      const state = previous ?? {
        compactionId: id,
        summary: null,
        checkpoint: null,
        ended: null,
      }
      if (event.type === 'compaction/summary') {
        return { ...state, summary: event }
      }
      if (event.type === 'user/message') {
        return { ...state, checkpoint: event }
      }
      if (event.type === 'compaction/end') {
        return { ...state, ended: event }
      }
      return state
    }

    const blockDefinition = {
      kind: NODE_KIND,
      target: 'chat',
      match(event) {
        const id = compactionIdOf(event)
        if (id === null) return null
        const role = event.type === 'compaction/end' ? 'update' : 'start'
        return { id, role, exclusive: true }
      },
      start(_context, match) {
        return stateFromEvent(match.event, undefined)
      },
      update(context, match) {
        return stateFromEvent(match.event, context.state)
      },
      buildViewNode(context) {
        const state = context.state
        if (state === undefined || state.summary === null) return null
        const summary = state.summary
        const data = summary.data
        const shadowedSeqs = Array.isArray(data.shadowedSeqs)
          ? data.shadowedSeqs.filter(seq => Number.isSafeInteger(seq) && seq >= 0)
          : []
        const location = context.start?.location
          ?? context.matches?.[0]?.location
          ?? { kind: 'unresolved' }
        let firstShadowed = Number.POSITIVE_INFINITY
        for (const seq of shadowedSeqs) {
          if (seq < firstShadowed) firstShadowed = seq
        }
        if (Number.isSafeInteger(data.shadowedRange?.start) && data.shadowedRange.start < firstShadowed) {
          firstShadowed = data.shadowedRange.start
        }
        const compactTime = new Date(summary.time)
        return {
          key: context.key,
          kind: NODE_KIND,
          id: context.id,
          target: 'chat',
          // Place the UUID-bearing block row just before the first shadowed row
          // so the revealed native rows render BELOW the header, inside the block.
          // While collapsed those rows take no space, so the header stays adjacent
          // to the native compaction marker.
          anchorSeq: Number.isFinite(firstShadowed) ? firstShadowed - 0.1 : summary.seq,
          location,
          visibility: 'visible',
          data: {
            uuid: state.compactionId,
            compact_time: Number.isNaN(compactTime.getTime()) ? '' : compactTime.toISOString(),
            used_token: Number.isFinite(data.shadowedTokenCount) ? data.shadowedTokenCount : 0,
            shadowedSeqs,
            shadowedRange: Number.isSafeInteger(data.shadowedRange?.start)
              && Number.isSafeInteger(data.shadowedRange?.end)
              ? { start: data.shadowedRange.start, end: data.shadowedRange.end }
              : null,
            summarySeq: summary.seq,
            checkpointSeq: state.checkpoint?.seq ?? null,
          },
        }
      },
    }

    function escapeAttribute(value) {
      return String(value)
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\r/g, '\\d ')
        .replace(/\n/g, '\\a ')
        .replace(/\f/g, '\\c ')
    }

    // Compaction markers stay visible next to each block header.
    const COMPACTION_MARKER_KINDS = new Set(['manual-compaction', 'compaction'])

    /** Numeric span covered by a block: shadowed seqs plus the durable shadowed range. */
    function shadowedRange(shadowedSeqs, shadowedRangeValue) {
      let min = Number.POSITIVE_INFINITY
      let max = Number.NEGATIVE_INFINITY
      if (Array.isArray(shadowedSeqs)) {
        for (const seq of shadowedSeqs) {
          if (!Number.isSafeInteger(seq) || seq < 0) continue
          if (seq < min) min = seq
          if (seq > max) max = seq
        }
      }
      const start = shadowedRangeValue?.start
      const end = shadowedRangeValue?.end
      if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end >= start) {
        if (start < min) min = start
        if (end > max) max = end
      }
      return min === Number.POSITIVE_INFINITY ? null : { min, max }
    }

    /** Span hidden by one block payload. */
    function blockRange(data) {
      return shadowedRange(data?.shadowedSeqs, data?.shadowedRange)
    }

    /** Rows anchored before the summary belong to this block when they trail a compacted Turn. */
    function blockLimit(data) {
      return Number.isSafeInteger(data?.summarySeq) ? data.summarySeq : Number.POSITIVE_INFINITY
    }

    function inRange(seq, range) {
      return range !== null && seq >= range.min && seq <= range.max
    }

    /** Turn coordinates of one Chat node, when its location is a Turn or Step. */
    function nodeTurn(node) {
      const location = node?.location
      if (location === undefined || location === null) return null
      if ((location.kind === 'step' || location.kind === 'turn') && location.turn !== undefined) return location.turn
      return null
    }

    /** Whether a Turn contributed any event to a block's shadowed span. */
    function turnIsCompacted(turn, range) {
      if (turn === null || turn === undefined || range === null) return false
      const start = turn.start?.seq
      if (!Number.isSafeInteger(start)) return false
      const end = Number.isSafeInteger(turn.end?.seq) ? turn.end.seq : Number.POSITIVE_INFINITY
      return start <= range.max && end >= range.min
    }

    /**
     * Whether one Chat node is part of a block. Besides rows inside the shadowed
     * span this includes the trailing rows of the compacted Turns (workspace
     * change cards, the Turn footer) that sit between the last shadowed event
     * and the compaction summary. Nothing anchored at or after the summary is
     * claimed, so later Turns of the same conversation stay untouched.
     */
    function belongsToBlock(node, range, limit) {
      if (inRange(node.anchorSeq, range)) return true
      return node.anchorSeq < limit && turnIsCompacted(nodeTurn(node), range)
    }

    function computeHiddenKeys(order, nodes, data, openBlocks = []) {
      if (!Array.isArray(order) || nodes === undefined) return []
      const range = blockRange(data)
      if (range === null) return []
      const limit = blockLimit(data)
      const hidden = []
      for (const key of order) {
        const node = nodes.get(key)
        if (node === undefined) continue
        // Keep older <block> rows and compaction markers visible.
        if (node.kind === NODE_KIND || node.visibility === 'hidden') continue
        if (COMPACTION_MARKER_KINDS.has(node.kind)) continue
        // An open drawer keeps its native rows visible even when another
        // closed block's span overlaps them.
        if (openBlocks.some(open => belongsToBlock(node, open.range, open.limit))) continue
        if (belongsToBlock(node, range, limit)) hidden.push(key)
      }
      return hidden
    }

    /** Return the loaded Chat node keys that belong to a block, in transcript order. */
    function collectBlockKeys(order, nodes, data) {
      if (!Array.isArray(order) || nodes === undefined) return []
      const range = blockRange(data)
      if (range === null) return []
      const limit = blockLimit(data)
      const result = []
      for (const key of order) {
        const node = nodes.get(key)
        if (node === undefined || node.kind === NODE_KIND || node.visibility === 'hidden') continue
        if (COMPACTION_MARKER_KINDS.has(node.kind)) continue
        if (belongsToBlock(node, range, limit)) result.push(key)
      }
      return result
    }

    /** Spans of every currently open drawer in this conversation. */
    function rangesOfOpenBlocks(order, nodes, openOrder) {
      if (!Array.isArray(order) || nodes === undefined || !Array.isArray(openOrder) || openOrder.length === 0) return []
      const wanted = new Set(openOrder)
      const ranges = []
      for (const key of order) {
        const node = nodes.get(key)
        if (node === undefined || node.kind !== NODE_KIND || !wanted.has(node.data?.uuid)) continue
        const range = blockRange(node.data)
        if (range !== null) ranges.push({ range, limit: blockLimit(node.data) })
      }
      return ranges
    }

    const EMPTY_MEMBERS = Object.freeze([])

    /**
     * Step-process groups render their header outside any node-keyed row, so a
     * closed block has to hide a whole group whose member rows are all hidden.
     * Returns the group records (key and members) so a caller can pick which
     * block's stylesheet carries the group rule.
     */
    function hiddenGroupsOf(groupedView, entries, hiddenKeys) {
      if (groupedView === undefined || groupedView === null || !Array.isArray(entries)) return []
      const hidden = hiddenKeys instanceof Set ? hiddenKeys : new Set(hiddenKeys)
      const result = []
      for (const entry of entries) {
        if (entry === undefined || entry === null || entry.kind !== 'group') continue
        let group
        try {
          group = groupedView.groupSource(entry.key)?.getSnapshot?.()
        } catch {
          group = undefined
        }
        const members = group && Array.isArray(group.members) ? group.members : EMPTY_MEMBERS
        if (members.length === 0) continue
        if (members.every(member => hidden.has(member.key))) result.push({ key: entry.key, members })
      }
      return result
    }

    /** Identity of each group's member array; a membership change replaces the array. */
    function groupMemberArrays(groupedView, entries) {
      const result = []
      if (groupedView === undefined || groupedView === null || !Array.isArray(entries)) return result
      for (const entry of entries) {
        if (entry === undefined || entry === null || entry.kind !== 'group') continue
        let group
        try {
          group = groupedView.groupSource(entry.key)?.getSnapshot?.()
        } catch {
          group = undefined
        }
        result.push(group && Array.isArray(group.members) ? group.members : EMPTY_MEMBERS)
      }
      return result
    }

    function sameMemberArrays(left, right) {
      if (left.length !== right.length) return false
      for (let index = 0; index < left.length; index += 1) {
        if (left[index] !== right[index]) return false
      }
      return true
    }

    /**
     * Identity of the live node store's cached array. DSH's ChatNodeStore
     * mutates in place and keeps `order` unchanged when members do not move,
     * so this array is the cheap freshness signal: it is replaced whenever a
     * node is replaced (content, anchor, kind, visibility or location).
     */
    function nodeValues(nodes) {
      if (nodes === undefined || nodes === null || typeof nodes.values !== 'function') return undefined
      const values = nodes.values()
      return Array.isArray(values) ? values : undefined
    }

    /** Non-subscribing selector used when the conversation standard hook is absent. */
    function useNoConversation(selector) {
      return selector(undefined)
    }

    const EMPTY_NODE_STORE = Object.freeze({ get: () => undefined })

    /** Non-subscribing selector used when the session Chat hook is absent. */
    function useNoChat(selector) {
      return selector({ order: [], nodes: EMPTY_NODE_STORE })
    }

    let cachedTimeFormatter

    function formatTime(value) {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value ?? '')
      try {
        if (cachedTimeFormatter === undefined) {
          cachedTimeFormatter = new Intl.DateTimeFormat(undefined, {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
          })
        }
        return cachedTimeFormatter.format(date)
      } catch {
        return date.toISOString()
      }
    }

    function buildStyleText(uuid, hiddenKeys, contentKeys, hiddenGroupKeys) {
      const hideSelector = hiddenKeys
        .map(key => `[data-chat-node-key="${escapeAttribute(key)}"]`)
        .concat(hiddenGroupKeys.map(key => `[data-chat-group-key="${escapeAttribute(key)}"]`))
        .join(',')
      const contentSelector = contentKeys
        .map(key => `[data-chat-node-key="${escapeAttribute(key)}"]`)
        .join(',')
      const blockSelector = `[data-css-compact-block="${escapeAttribute(uuid)}"]`
      return [
        hideSelector === '' ? '' : `${hideSelector}{display:none!important}`,
        // Open drawers reuse the native Chat renderers. Only rows near the
        // viewport are laid out and painted; off-screen rows stay skipped.
        contentSelector === '' ? '' : `${contentSelector}{content-visibility:auto;contain-intrinsic-size:auto 120px}`,
        `${blockSelector} .css-compact-header:hover{background:var(--dsw-alias-bg-layer-2)}`,
        `${blockSelector} .css-compact-header:focus-visible{outline:2px solid var(--dsw-alias-brand-primary, currentColor);outline-offset:-2px}`,
        `${blockSelector} .css-compact-header:active{background:var(--dsw-alias-bg-layer-2)}`,
      ].filter(Boolean).join('\n')
    }

    // One hide plan per chat snapshot, shared by every block row in that
    // snapshot. Without this each block row recomputes its own ranges, hidden
    // keys and CSS text, which multiplies work by the number of blocks.
    const sessionPlanCache = new WeakMap()

    function buildSessionPlan(order, nodes, openOrder, groupedView, groupedEntries) {
      const openSet = new Set(Array.isArray(openOrder) ? openOrder : [])
      const blocks = []
      for (const key of order) {
        const node = nodes.get(key)
        if (node !== undefined && node.kind === NODE_KIND) blocks.push({ uuid: node.data?.uuid, data: node.data })
      }
      const openRanges = []
      for (const block of blocks) {
        if (!openSet.has(block.uuid)) continue
        const range = blockRange(block.data)
        if (range !== null) openRanges.push({ range, limit: blockLimit(block.data) })
      }
      const hiddenByUuid = new Map()
      const contentByUuid = new Map()
      const hiddenUnion = new Set()
      const ownerByHiddenKey = new Map()
      for (const block of blocks) {
        const range = blockRange(block.data)
        const hidden = []
        const content = []
        if (range !== null) {
          const limit = blockLimit(block.data)
          for (const key of order) {
            const node = nodes.get(key)
            if (node === undefined || node.kind === NODE_KIND || node.visibility === 'hidden') continue
            if (COMPACTION_MARKER_KINDS.has(node.kind)) continue
            if (!belongsToBlock(node, range, limit)) continue
            content.push(key)
            let covered = false
            for (const openRange of openRanges) {
              if (belongsToBlock(node, openRange.range, openRange.limit)) {
                covered = true
                break
              }
            }
            if (covered) continue
            hidden.push(key)
            hiddenUnion.add(key)
            if (!ownerByHiddenKey.has(key)) ownerByHiddenKey.set(key, block.uuid)
          }
        }
        hiddenByUuid.set(block.uuid, hidden)
        contentByUuid.set(block.uuid, content)
      }
      // A group header is hidden once, from the union of every block's hidden
      // rows, so two blocks that each hide half of a group hide the header too.
      const groupKeysByUuid = new Map()
      for (const group of hiddenGroupsOf(groupedView, groupedEntries, hiddenUnion)) {
        let owner
        for (const member of group.members) {
          owner = ownerByHiddenKey.get(member.key)
          if (owner !== undefined) break
        }
        if (owner === undefined) owner = blocks[0]?.uuid
        if (owner === undefined) continue
        const list = groupKeysByUuid.get(owner)
        if (list === undefined) groupKeysByUuid.set(owner, [group.key])
        else list.push(group.key)
      }
      const styleByUuid = new Map()
      for (const block of blocks) {
        const open = openSet.has(block.uuid)
        styleByUuid.set(block.uuid, buildStyleText(
          block.uuid,
          hiddenByUuid.get(block.uuid) ?? [],
          open ? (contentByUuid.get(block.uuid) ?? []) : [],
          groupKeysByUuid.get(block.uuid) ?? [],
        ))
      }
      return styleByUuid
    }

    function sessionStyleText(order, nodes, openOrder, groupedView, groupedEntries, uuid, open, data) {
      if (Array.isArray(order) && nodes !== undefined) {
        const values = nodeValues(nodes)
        const groupMembers = groupMemberArrays(groupedView, groupedEntries)
        if (values !== undefined) {
          const entry = sessionPlanCache.get(order)
          if (entry !== undefined
            && entry.nodes === nodes
            && entry.values === values
            && entry.openOrder === openOrder
            && entry.groupedView === groupedView
            && entry.groupedEntries === groupedEntries
            && sameMemberArrays(entry.groupMembers, groupMembers)) {
            const cached = entry.styleByUuid.get(uuid)
            if (cached !== undefined) return cached
          } else {
            const styleByUuid = buildSessionPlan(order, nodes, openOrder, groupedView, groupedEntries)
            sessionPlanCache.set(order, {
              nodes,
              values,
              openOrder,
              groupedView,
              groupedEntries,
              groupMembers,
              styleByUuid,
            })
            const cached = styleByUuid.get(uuid)
            if (cached !== undefined) return cached
          }
        } else {
          // Without a live values() array identity there is no cheap freshness
          // signal, so skip the cache instead of risking a stale plan.
          const styleByUuid = buildSessionPlan(order, nodes, openOrder, groupedView, groupedEntries)
          const cached = styleByUuid.get(uuid)
          if (cached !== undefined) return cached
        }
      }
      // Fallback for a block row that is not present in the current order/nodes.
      const openRanges = rangesOfOpenBlocks(order, nodes, openOrder)
      if (open) {
        const currentRange = blockRange(data)
        if (currentRange !== null) openRanges.push({ range: currentRange, limit: blockLimit(data) })
      }
      const hiddenKeys = computeHiddenKeys(order, nodes, data, openRanges)
      const contentKeys = open ? collectBlockKeys(order, nodes, data) : []
      return buildStyleText(
        uuid,
        hiddenKeys,
        contentKeys,
        hiddenGroupsOf(groupedView, groupedEntries, hiddenKeys).map(group => group.key),
      )
    }

    function BlockIcon() {
      return h('svg', {
        width: 'calc(14px + var(--dsh-content-font-delta, 0px))',
        height: 'calc(14px + var(--dsh-content-font-delta, 0px))',
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': true,
        style: { flex: 'none' },
      },
      h('rect', {
        x: 2.5,
        y: 2.5,
        width: 11,
        height: 4,
        rx: 1.2,
        stroke: 'currentColor',
        strokeWidth: 1.2,
      }),
      h('rect', {
        x: 2.5,
        y: 9.5,
        width: 11,
        height: 4,
        rx: 1.2,
        stroke: 'currentColor',
        strokeWidth: 1.2,
      }))
    }

    function ChevronIcon({ open }) {
      return h('svg', {
        width: 'calc(14px + var(--dsh-content-font-delta, 0px))',
        height: 'calc(14px + var(--dsh-content-font-delta, 0px))',
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': true,
        style: {
          flex: 'none',
          transition: 'transform 120ms ease',
          transform: open ? 'rotate(-90deg)' : 'rotate(0deg)',
        },
      }, h('path', {
        d: 'M6 3.5 10.5 8 6 12.5',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    // ---- Plugins page: row configuration (plugins.row.config) ----------------

    const settingsStyles = {
      page: { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '10px', maxWidth: '520px' },
      label: { color: 'var(--dsw-alias-label-primary)', fontSize: '13px', fontWeight: 500 },
      input: {
        width: '96px',
        boxSizing: 'border-box',
        padding: '6px 10px',
        borderRadius: '6px',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
      },
      hint: { margin: 0, color: 'var(--dsw-alias-label-caption)', fontSize: '12px', lineHeight: 1.5 },
      error: { margin: 0, color: 'var(--dsw-alias-state-error-primary)', fontSize: '12px', lineHeight: 1.5 },
      success: { margin: 0, color: 'var(--dsw-alias-state-success-primary)', fontSize: '12px', lineHeight: 1.5 },
      actions: { display: 'flex', gap: '8px' },
      button: {
        padding: '5px 14px',
        borderRadius: '6px',
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-button-primary-fill)',
        color: '#ffffff',
        fontSize: '13px',
      },
      buttonSecondary: {
        padding: '5px 14px',
        borderRadius: '6px',
        cursor: 'pointer',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
      },
    }

    /**
     * Write one maxOpenDrawers value through the page's Host-owned form.
     * @returns {{ ok: true, value: number } | { ok: false, reason: string }}
     */
    async function saveMaxOpenDrawers(form, rawValue) {
      const parsed = Number(String(rawValue ?? '').trim())
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_DRAWERS) {
        return { ok: false, reason: 'invalid' }
      }
      if (form === undefined || form === null || typeof form.mutate !== 'function') {
        return { ok: false, reason: 'unavailable' }
      }
      try {
        const accepted = await form.mutate(
          [{ op: 'set', path: ['maxOpenDrawers'], value: parsed }],
          form.state && form.state.revision,
        )
        return accepted === true ? { ok: true, value: parsed } : { ok: false, reason: 'refused' }
      } catch {
        return { ok: false, reason: 'failed' }
      }
    }

    /** Undo a user override so the value falls back to the composition default. */
    async function resetMaxOpenDrawers(form) {
      if (form === undefined || form === null || typeof form.mutate !== 'function') {
        return { ok: false, reason: 'unavailable' }
      }
      try {
        const accepted = await form.mutate(
          [{ op: 'unset', path: ['maxOpenDrawers'] }],
          form.state && form.state.revision,
        )
        return accepted === true ? { ok: true } : { ok: false, reason: 'refused' }
      } catch {
        return { ok: false, reason: 'failed' }
      }
    }

    function isOverridden(snapshot) {
      const user = snapshot && snapshot.user
      return user !== null && typeof user === 'object'
        && Object.prototype.hasOwnProperty.call(user, 'maxOpenDrawers')
    }

    function SettingsPage({ view, form, t }) {
      const snapshot = form && form.state ? form.state : undefined
      const accepted = snapshot !== undefined && snapshot.status === 'ready'
        ? normalizeMaxOpenDrawers(snapshot.value && snapshot.value.maxOpenDrawers)
        : 1
      const [draft, setDraft] = React.useState(String(accepted))
      const [notice, setNotice] = React.useState(null)
      const [saving, setSaving] = React.useState(false)

      React.useEffect(() => {
        setDraft(String(accepted))
      }, [accepted])

      if (view === 'summary') {
        return h('span', { 'data-css-compact-settings-summary': true },
          safeT(t, 'settingsSummary', { count: accepted }))
      }
      if (snapshot === undefined) {
        return h('p', { style: settingsStyles.hint, 'data-css-compact-settings': 'unavailable' },
          safeT(t, 'settingsUnavailable'))
      }
      if (snapshot.status === 'loading') {
        return h('p', { style: settingsStyles.hint, 'data-css-compact-settings': 'loading' },
          safeT(t, 'settingsLoading'))
      }
      if (snapshot.status === 'unavailable') {
        return h('p', { style: settingsStyles.hint, 'data-css-compact-settings': 'unavailable' },
          safeT(t, 'settingsUnavailable'))
      }

      const overridden = isOverridden(snapshot)
      const disabled = snapshot.writable !== true || saving

      const submit = async () => {
        if (disabled) return
        setSaving(true)
        setNotice(null)
        const result = await saveMaxOpenDrawers(form, draft)
        setSaving(false)
        if (result.ok) {
          setDraft(String(result.value))
          setNotice('saved')
        } else {
          setNotice(result.reason)
        }
      }

      const reset = async () => {
        if (disabled || !overridden) return
        setSaving(true)
        setNotice(null)
        const result = await resetMaxOpenDrawers(form)
        setSaving(false)
        setNotice(result.ok ? 'reset' : result.reason)
      }

      const noteText = notice === null ? null
        : notice === 'saved' ? safeT(t, 'settingsSaved')
          : notice === 'reset' ? safeT(t, 'settingsResetDone')
            : notice === 'invalid' ? safeT(t, 'settingsInvalid')
              : notice === 'unavailable' ? safeT(t, 'settingsUnavailable')
                : safeT(t, 'settingsFailed')
      const noteStyle = notice === 'saved' || notice === 'reset'
        ? settingsStyles.success
        : settingsStyles.error

      return h('div', { style: settingsStyles.page, 'data-css-compact-settings': 'page' },
        h('label', { htmlFor: 'css-compact-max-open-drawers', style: settingsStyles.label },
          safeT(t, 'settingsLabel')),
        h('input', {
          id: 'css-compact-max-open-drawers',
          type: 'number',
          min: 1,
          max: MAX_DRAWERS,
          step: 1,
          value: draft,
          disabled,
          'aria-describedby': 'css-compact-max-open-drawers-hint',
          style: settingsStyles.input,
          onChange: event => { setDraft(event.target.value); setNotice(null) },
          onKeyDown: event => { if (event.key === 'Enter') void submit() },
        }),
        h('p', { id: 'css-compact-max-open-drawers-hint', style: settingsStyles.hint },
          safeT(t, 'settingsHint')),
        snapshot.writable !== true
          ? h('p', { style: settingsStyles.hint }, safeT(t, 'settingsReadOnly'))
          : null,
        noteText === null ? null : h('p', { style: noteStyle, role: 'status' }, noteText),
        h('div', { style: settingsStyles.actions },
          h('button', {
            type: 'button',
            disabled,
            style: settingsStyles.button,
            onClick: () => { void submit() },
          }, saving ? safeT(t, 'settingsSaving') : safeT(t, 'settingsSave')),
          overridden ? h('button', {
            type: 'button',
            disabled,
            style: settingsStyles.buttonSecondary,
            onClick: () => { void reset() },
          }, safeT(t, 'settingsReset')) : null))
    }

    function useDrawerSnapshot(controller, sessionId) {
      const ref = React.useRef(null)
      if (ref.current === null
        || ref.current.controller !== controller
        || ref.current.sessionId !== sessionId) {
        ref.current = {
          controller,
          sessionId,
          subscribe: listener => controller.subscribe(sessionId, listener),
          getSnapshot: () => controller.getSnapshot(sessionId),
        }
      }
      return React.useSyncExternalStore(
        ref.current.subscribe,
        ref.current.getSnapshot,
        ref.current.getSnapshot,
      )
    }

    function makeBlockRow(controller) {
      return function CssCompactBlockRow({ node, t, useChat, useProjection, sessionId, useConversation }) {
        const data = node && node.data ? node.data : {}
        const uuid = data.uuid
        const sessionKey = typeof sessionId === 'string' && sessionId !== '' ? sessionId : 'default'
        const useConv = typeof useConversation === 'function' ? useConversation : useNoConversation
        const useChatHook = typeof useChat === 'function' ? useChat : useNoChat
        const groupedView = useConv(snapshotValue => {
          const views = snapshotValue && snapshotValue.views
          return views && typeof views.grouped === 'function' ? views.grouped('chat') : undefined
        })
        const groupedEntries = useConv(snapshotValue => {
          const views = snapshotValue && snapshotValue.views
          const grouped = views && typeof views.grouped === 'function' ? views.grouped('chat') : undefined
          return grouped ? grouped.entries : undefined
        })
        const snapshot = useDrawerSnapshot(controller, sessionKey)
        const open = snapshot.openOrder.includes(uuid)
        const block = useProjection(PROJECTION_KEY, blocks => (
          Array.isArray(blocks) ? blocks.find(item => item.uuid === uuid) : undefined
        ))
        const order = useChatHook(snapshotValue => snapshotValue.order)
        const nodes = useChatHook(snapshotValue => snapshotValue.nodes)
        const styleText = sessionStyleText(
          order, nodes, snapshot.openOrder, groupedView, groupedEntries, uuid, open, data,
        )

        // Group membership updates (a member joining or leaving a step-process
        // group) can arrive without a new order array; subscribe to every group.
        const groupKeys = React.useMemo(() => {
          const keys = []
          if (Array.isArray(groupedEntries)) {
            for (const entry of groupedEntries) {
              if (entry !== undefined && entry !== null && entry.kind === 'group') keys.push(entry.key)
            }
          }
          return keys
        }, [groupedEntries])
        const groupKeySignature = React.useMemo(() => groupKeys.join('\u0001'), [groupKeys])
        const groupKeysRef = React.useRef(groupKeys)
        groupKeysRef.current = groupKeys
        const [, bumpGroupRevision] = React.useState(0)
        React.useEffect(() => {
          if (groupedView === undefined || groupedView === null || !Array.isArray(groupedEntries)) return undefined
          const disposers = []
          for (const key of groupKeysRef.current) {
            let source
            try {
              source = groupedView.groupSource(key)
            } catch {
              source = undefined
            }
            if (source !== undefined && source !== null && typeof source.subscribe === 'function') {
              const dispose = source.subscribe(bumpGroupRevision)
              if (typeof dispose === 'function') disposers.push(dispose)
            }
          }
          return () => {
            for (const dispose of disposers) {
              try {
                dispose()
              } catch {
                // A disposed group source must not break the row.
              }
            }
          }
        }, [groupedView, groupKeySignature])

        // An opened drawer stays open until the reader closes it, opens more
        // drawers than maxOpenDrawers allows, or leaves the conversation.
        // Scrolling the block out of the viewport no longer closes it.
        React.useEffect(() => () => {
          controller.close(sessionKey, uuid)
        }, [controller, sessionKey, uuid])

        const compactTime = block?.compact_time ?? data.compact_time
        const round = block?.round ?? 0
        const usedToken = block?.used_token ?? data.used_token ?? 0
        const headerAriaLabel = [
          safeT(t, open ? 'collapse' : 'expand'),
          formatTime(compactTime),
          safeT(t, 'round', { count: round }),
          safeT(t, 'tokens', { count: usedToken }),
          `UUID ${String(uuid ?? '')}`,
        ].join(', ')
        const fieldStyle = {
          color: 'var(--dsw-alias-label-secondary)',
          fontSize: 'var(--dsh-content-font-size-secondary, 13px)',
          lineHeight: '20px',
          whiteSpace: 'nowrap',
        }
        const separatorStyle = {
          width: '3px',
          height: '3px',
          flex: 'none',
          borderRadius: '50%',
          background: 'var(--dsw-alias-border-l2)',
        }

        const header = h('button', {
          type: 'button',
          'data-css-compact-header': uuid,
          'aria-expanded': open,
          'aria-label': headerAriaLabel,
          onClick: () => controller.toggle(sessionKey, uuid),
          className: 'css-compact-header',
          style: {
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            width: '100%',
            minWidth: 0,
            boxSizing: 'border-box',
            padding: '8px 10px',
            margin: 0,
            border: 0,
            background: 'transparent',
            color: 'inherit',
            font: 'inherit',
            textAlign: 'left',
            cursor: 'pointer',
          },
        },
        h('span', {
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--dsw-alias-brand-primary)',
          },
        }, h(BlockIcon)),
        h('span', {
          style: {
            ...fieldStyle,
            color: 'var(--dsw-alias-label-primary)',
            fontWeight: 500,
          },
        }, safeT(t, 'label')),
        h('span', { 'aria-hidden': true, style: separatorStyle }),
        h('span', { style: fieldStyle, title: String(compactTime ?? '') }, formatTime(compactTime)),
        h('span', { 'aria-hidden': true, style: separatorStyle }),
        h('span', { style: fieldStyle }, safeT(t, 'round', { count: round })),
        h('span', { 'aria-hidden': true, style: separatorStyle }),
        h('span', { style: fieldStyle }, safeT(t, 'tokens', { count: usedToken })),
        h('span', { 'aria-hidden': true, style: separatorStyle }),
        h('code', {
          title: safeT(t, 'uuid'),
          style: {
            color: 'var(--dsw-alias-label-secondary)',
            fontFamily: 'var(--ds-font-family-code)',
            fontSize: '11px',
            lineHeight: '18px',
            overflowWrap: 'anywhere',
            userSelect: 'all',
          },
        }, String(uuid ?? '')),
        h('span', {
          style: {
            display: 'inline-flex',
            marginLeft: 'auto',
            color: 'var(--dsw-alias-label-secondary)',
          },
        }, h(ChevronIcon, { open })))

        return h(React.Fragment, null,
          h('style', { 'data-css-compact-style': uuid }, styleText),
          h('div', {
            'data-css-compact-block': uuid,
            'data-css-compact-open': open ? 'true' : 'false',
            role: 'group',
            'aria-label': safeT(t, 'label'),
            style: {
              display: 'flex',
              flexDirection: 'column',
              width: '100%',
              minWidth: 0,
              boxSizing: 'border-box',
              border: '1px solid var(--dsw-alias-border-l1)',
              borderRadius: 'var(--dsw-radius-md)',
              background: 'var(--dsw-alias-bg-layer-1)',
              color: 'var(--dsw-alias-label-secondary)',
              overflow: 'hidden',
            },
          }, header))
      }
    }

    return {
      inject: ['slots', 'uiConversation', 'locale'],
      SettingsPage,
      saveMaxOpenDrawers,
      resetMaxOpenDrawers,
      ROW_CONFIG_KEY,
      apply(ctx, config) {
        const controller = createDrawerController(config)
        for (const key of ['maxOpenDrawers']) {
          const field = config?.[key]
          if (field !== null && typeof field === 'object' && typeof field.subscribe === 'function') {
            ctx.effect(
              () => field.subscribe(() => controller.refreshSettings()),
              `css-compact: config ${key}`,
            )
          }
        }
        for (const [locale, dict] of Object.entries(TRANSLATIONS)) {
          try {
            ctx.effect(
              () => ctx.locale.register(NS, locale, dict),
              `css-compact: locale ${locale}`,
            )
          } catch {
            // safeT falls back to the built-in English dictionary.
          }
        }
        ctx.effect(
          () => ctx.uiConversation.events.register(blockDefinition),
          'css-compact: conversation block definition',
        )
        ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
          name: 'conversation.chat.node',
          key: NODE_KIND,
          locale: NS,
        }, makeBlockRow(controller)))
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: ROW_CONFIG_KEY,
          locale: NS,
        }, SettingsPage))
      },
    }
  },
})
