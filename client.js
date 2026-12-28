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

    const TRANSLATIONS = {
      en: {
        label: 'Compacted conversation',
        expand: 'Expand compacted conversation',
        collapse: 'Collapse compacted conversation',
        details: 'Conversation inside this block',
        emptyDetails: 'The original messages for this block are not loaded in this view.',
        noDetails: 'No details',
        closeDrawer: 'Collapse',
        image: '[image]',
        file: '[file: {name}]',
        attachment: 'attachment',
        round: '{count} rounds',
        tokens: '{count} tokens',
        uuid: 'UUID',
        reasoning: 'Reasoning',
        toolCall: 'Tool call',
        error: 'Error',
        'role.user': 'You',
        'role.assistant': 'Assistant',
        'role.tool': 'Tool',
        'role.context': 'Context',
        'role.error': 'Error',
        'role.other': 'Detail',
      },
      zh: {
        label: '已压缩对话',
        expand: '展开已压缩对话',
        collapse: '收起已压缩对话',
        details: '此块内的对话细节',
        emptyDetails: '当前视图尚未加载此块内的原始消息。',
        noDetails: '无细节',
        closeDrawer: '收起',
        image: '[图片]',
        file: '[文件：{name}]',
        attachment: '附件',
        round: '{count} 轮',
        tokens: '{count} tokens',
        uuid: 'UUID',
        reasoning: '推理',
        toolCall: '工具调用',
        error: '错误',
        'role.user': '你',
        'role.assistant': '助手',
        'role.tool': '工具',
        'role.context': '上下文',
        'role.error': '错误',
        'role.other': '细节',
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
          closeOnLeaveViewport: readSetting(config, 'closeOnLeaveViewport', true) !== false,
        }
      }

      function makeSnapshot(openOrder) {
        return Object.freeze({
          openOrder: Object.freeze([...openOrder]),
          maxOpenDrawers: settings.maxOpenDrawers,
          closeOnLeaveViewport: settings.closeOnLeaveViewport,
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
          || next.closeOnLeaveViewport !== settings.closeOnLeaveViewport
        settings = next
        defaultSnapshot = makeSnapshot([])
        if (!changed) return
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
        return {
          key: context.key,
          kind: NODE_KIND,
          id: context.id,
          target: 'chat',
          anchorSeq: summary.seq,
          location,
          visibility: 'visible',
          data: {
            uuid: state.compactionId,
            compact_time: new Date(summary.time).toISOString(),
            used_token: Number.isFinite(data.shadowedTokenCount) ? data.shadowedTokenCount : 0,
            shadowedSeqs,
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
    }

    function shadowedRange(shadowedSeqs) {
      if (!Array.isArray(shadowedSeqs)) return null
      let min = Number.POSITIVE_INFINITY
      let max = Number.NEGATIVE_INFINITY
      for (const seq of shadowedSeqs) {
        if (!Number.isSafeInteger(seq) || seq < 0) continue
        if (seq < min) min = seq
        if (seq > max) max = seq
      }
      return min === Number.POSITIVE_INFINITY ? null : { min, max }
    }

    function computeHiddenKeys(order, nodes, shadowedSeqs) {
      if (!Array.isArray(order) || nodes === undefined) return []
      const range = shadowedRange(shadowedSeqs)
      if (range === null) return []
      const hidden = []
      for (const key of order) {
        const node = nodes.get(key)
        if (node === undefined) continue
        // Keep older <block> rows visible so repeated compactions form a stack.
        if (node.kind === NODE_KIND || node.visibility === 'hidden') continue
        if (node.anchorSeq >= range.min && node.anchorSeq <= range.max) hidden.push(key)
      }
      return hidden
    }

    /** Return the loaded Chat nodes that belong to a block, in transcript order. */
    function collectBlockNodes(order, nodes, shadowedSeqs) {
      if (!Array.isArray(order) || nodes === undefined) return []
      const range = shadowedRange(shadowedSeqs)
      if (range === null) return []
      const result = []
      for (const key of order) {
        const node = nodes.get(key)
        if (node === undefined || node.kind === NODE_KIND || node.visibility === 'hidden') continue
        if (node.kind === 'turn-process' || node.kind === 'turn-tail') continue
        if (node.anchorSeq >= range.min && node.anchorSeq <= range.max) result.push(node)
      }
      return result
    }

    function truncateText(text, max = 4000) {
      const value = String(text ?? '')
      return value.length > max ? `${value.slice(0, max)}\n…` : value
    }

    function prettyJson(value) {
      try {
        const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
        return truncateText(text ?? '')
      } catch {
        return String(value)
      }
    }

    function textStyle(extra) {
      return {
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 'var(--dsh-content-font-size-secondary, 13px)',
        lineHeight: '20px',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        ...extra,
      }
    }

    function codeStyle() {
      return {
        margin: 0,
        padding: '8px',
        borderRadius: 'var(--dsw-radius-sm, 6px)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
        fontFamily: 'var(--ds-font-family-code)',
        fontSize: '12px',
        lineHeight: '18px',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        maxHeight: '240px',
        overflow: 'auto',
      }
    }

    function renderContentList(blocks, t, keyPrefix) {
      if (!Array.isArray(blocks)) return []
      const out = []
      blocks.forEach((block, index) => {
        if (block === null || block === undefined) return
        if (typeof block === 'string') {
          out.push(h('div', { key: `${keyPrefix}-${index}`, style: textStyle() }, block))
          return
        }
        const type = block.type ?? block.kind
        if (type === 'text') {
          const text = typeof block.text === 'string' ? truncateText(block.text, 20000) : ''
          if (text !== '') out.push(h('div', { key: `${keyPrefix}-${index}`, style: textStyle() }, text))
          return
        }
        if (type === 'reasoning') {
          const text = typeof block.text === 'string' ? truncateText(block.text, 20000) : ''
          out.push(h('div', { key: `${keyPrefix}-${index}`, style: textStyle({ color: 'var(--dsw-alias-label-secondary)' }) },
            h('span', { style: { fontWeight: 600 } }, `${safeT(t, 'reasoning')}: `),
            text))
          return
        }
        if (type === 'tool-call') {
          const text = [block.name, block.argsRaw ?? block.arguments].filter(Boolean).join('\n')
          out.push(h('pre', { key: `${keyPrefix}-${index}`, style: codeStyle() }, text || safeT(t, 'toolCall')))
          return
        }
        if (type === 'image') {
          out.push(h('div', { key: `${keyPrefix}-${index}`, style: textStyle({ color: 'var(--dsw-alias-label-secondary)' }) }, safeT(t, 'image')))
          return
        }
        if (type === 'file') {
          const name = block.attachment?.name ?? block.name ?? safeT(t, 'attachment')
          out.push(h('div', { key: `${keyPrefix}-${index}`, style: textStyle({ color: 'var(--dsw-alias-label-secondary)' }) }, safeT(t, 'file', { name })))
          return
        }
        out.push(h('pre', { key: `${keyPrefix}-${index}`, style: codeStyle() }, prettyJson(block)))
      })
      return out
    }

    function renderToolRoot(root, t, keyPrefix) {
      if (root === null || typeof root !== 'object') return []
      const out = []
      const name = typeof root.name === 'string' && root.name !== '' ? root.name : safeT(t, 'toolCall')
      const isResult = root.kind === 'tool-result'
      const status = isResult ? (root.isError ? safeT(t, 'error') : '') : ''
      out.push(h('div', {
        key: `${keyPrefix}-head`,
        style: textStyle({ fontWeight: 600, color: 'var(--dsw-alias-label-primary)' }),
      }, [name, status].filter(Boolean).join(' · ')))
      let args = root.argsRaw ?? root.call?.argsRaw
      if ((args === undefined || args === '') && root.args !== null && typeof root.args === 'object') {
        if (Array.isArray(root.args.chunks)) args = root.args.chunks.join('')
        else if (root.args.object !== null && typeof root.args.object === 'object') {
          try { args = JSON.stringify(root.args.object, null, 2) } catch { args = '' }
        }
      }
      if (typeof args === 'string' && args !== '') {
        out.push(h('pre', { key: `${keyPrefix}-args`, style: codeStyle() }, truncateText(args)))
      }
      if (isResult) {
        out.push(...renderContentList(root.content, t, `${keyPrefix}-content`))
        if (root.isError && root.error?.reason) {
          out.push(h('div', { key: `${keyPrefix}-error`, style: textStyle({ color: 'var(--dsw-alias-state-error-primary)' }) }, String(root.error.reason)))
        }
      }
      if (Array.isArray(root.subCalls)) {
        root.subCalls.forEach((sub, index) => {
          out.push(...renderToolRoot(sub, t, `${keyPrefix}-sub-${index}`))
        })
      }
      return out
    }

    function renderNodeDetail(node, index, t) {
      const data = node?.data !== null && typeof node?.data === 'object' ? node.data : {}
      let role = 'other'
      let body = []
      switch (node?.kind) {
        case 'user':
        case 'steering':
          role = 'user'
          body = renderContentList(data.content, t, `node-${index}`)
          break
        case 'assistant-step':
          role = 'assistant'
          body = renderContentList(data.blocks, t, `node-${index}`)
          break
        case 'context':
        case 'turn-trigger':
          role = 'context'
          body = renderContentList(data.content ?? data.message?.content, t, `node-${index}`)
          break
        case 'system-prompt':
          role = 'context'
          body = typeof data.text === 'string'
            ? [h('div', { key: `node-${index}-text`, style: textStyle() }, truncateText(data.text, 20000))]
            : renderContentList(data.message?.content, t, `node-${index}`)
          break
        case 'tool-call':
          role = 'tool'
          body = renderToolRoot(data.root, t, `node-${index}`)
          break
        case 'turn-error':
          role = 'error'
          body = [h('div', { key: `node-${index}-message`, style: textStyle() }, String(data.message || data.code || safeT(t, 'error')))]
          break
        case 'command':
        case 'command-input': {
          role = 'context'
          const text = [data.name, data.args].filter(value => typeof value === 'string' && value !== '').join(' ')
          body = [h('pre', { key: `node-${index}-command`, style: codeStyle() }, text || prettyJson(data))]
          break
        }
        case 'compaction':
        case 'manual-compaction':
          role = 'context'
          body = [h('div', { key: `node-${index}-compaction`, style: textStyle({ color: 'var(--dsw-alias-label-secondary)' }) }, prettyJson(data))]
          break
        default:
          body = [h('pre', { key: `node-${index}-raw`, style: codeStyle() }, prettyJson(data))]
          break
      }
      if (body.length === 0) {
        body = [h('div', { key: `node-${index}-empty`, style: textStyle({ color: 'var(--dsw-alias-label-secondary)' }) }, safeT(t, 'noDetails'))]
      }
      return h('div', {
        key: `detail-${index}`,
        'data-css-compact-detail': node?.kind ?? 'unknown',
        style: { display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 },
      },
      h('div', {
        style: {
          color: 'var(--dsw-alias-label-secondary)',
          fontSize: '11px',
          lineHeight: '16px',
          fontWeight: 600,
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
        },
      }, safeT(t, `role.${role}`)),
      ...body)
    }

    function formatTime(value) {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value ?? '')
      try {
        return new Intl.DateTimeFormat(undefined, {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).format(date)
      } catch {
        return date.toISOString()
      }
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
          transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
        },
      }, h('path', {
        d: 'M6 3.5 10.5 8 6 12.5',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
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
      return function CssCompactBlockRow({ node, t, useChat, useProjection, sessionId }) {
        const data = node && node.data ? node.data : {}
        const uuid = data.uuid
        const sessionKey = typeof sessionId === 'string' && sessionId !== '' ? sessionId : 'default'
        const snapshot = useDrawerSnapshot(controller, sessionKey)
        const open = snapshot.openOrder.includes(uuid)
        const block = useProjection(PROJECTION_KEY, blocks => (
          Array.isArray(blocks) ? blocks.find(item => item.uuid === uuid) : undefined
        ))
        const order = useChat(snapshotValue => snapshotValue.order)
        const nodes = useChat(snapshotValue => snapshotValue.nodes)
        const hiddenKeys = computeHiddenKeys(order, nodes, data.shadowedSeqs)
        const selector = hiddenKeys
          .map(key => `[data-chat-node-key="${escapeAttribute(key)}"]`)
          .join(',')
        const blockSelector = `[data-css-compact-block="${escapeAttribute(uuid)}"]`
        const styleText = [
          selector === '' ? '' : `${selector}{display:none!important}`,
          `${blockSelector} .css-compact-header:hover{background:var(--dsw-alias-bg-layer-2)}`,
          `${blockSelector} .css-compact-header:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}`,
          `${blockSelector} .css-compact-header:active{background:var(--dsw-alias-bg-layer-2)}`,
          `${blockSelector} .css-compact-close:hover{background:var(--dsw-alias-bg-layer-2)}`,
          `${blockSelector} .css-compact-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}`,
          `${blockSelector} [data-css-compact-drawer]:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}`,
        ].filter(Boolean).join('\n')

        const blockRef = React.useRef(null)
        React.useEffect(() => {
          if (!open || !snapshot.closeOnLeaveViewport) return undefined
          const element = blockRef.current
          if (element === null || typeof IntersectionObserver !== 'function') return undefined
          let disposed = false
          const observer = new IntersectionObserver((entries) => {
            if (disposed) return
            const entry = entries[entries.length - 1]
            if (entry !== undefined && !entry.isIntersecting) {
              controller.close(sessionKey, uuid)
            }
          }, { threshold: 0 })
          observer.observe(element)
          return () => {
            disposed = true
            observer.disconnect()
          }
        }, [open, snapshot.closeOnLeaveViewport, controller, sessionKey, uuid])

        React.useEffect(() => () => {
          controller.close(sessionKey, uuid)
        }, [controller, sessionKey, uuid])

        const compactTime = block?.compact_time ?? data.compact_time
        const round = block?.round ?? 0
        const usedToken = block?.used_token ?? data.used_token ?? 0
        const headerAriaLabel = [
          safeT(t, open ? 'collapse' : 'expand'),
          safeT(t, 'label'),
          formatTime(compactTime),
          safeT(t, 'round', { count: round }),
          safeT(t, 'tokens', { count: usedToken }),
          `UUID ${String(uuid ?? '')}`,
        ].join(', ')
        const reactId = typeof React.useId === 'function' ? React.useId() : null
        const panelId = reactId === null
          ? `css-compact-drawer-${String(uuid ?? '').replace(/[^a-zA-Z0-9_-]/g, '-')}`
          : `css-compact-drawer-${String(reactId).replace(/[^a-zA-Z0-9_-]/g, '')}`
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
          'aria-controls': panelId,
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
            outline: 'none',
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

        const details = open ? collectBlockNodes(order, nodes, data.shadowedSeqs) : []
        const panelHeader = h('div', {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          },
        },
        h('span', {
          style: {
            color: 'var(--dsw-alias-label-secondary)',
            fontSize: '12px',
            lineHeight: '18px',
            fontWeight: 600,
          },
        }, safeT(t, 'details')),
        h('button', {
          type: 'button',
          className: 'css-compact-close',
          'aria-label': safeT(t, 'collapse'),
          onClick: () => controller.close(sessionKey, uuid),
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '2px 8px',
            border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: 'var(--dsw-radius-sm, 6px)',
            background: 'transparent',
            color: 'var(--dsw-alias-label-secondary)',
            font: 'inherit',
            fontSize: '12px',
            lineHeight: '18px',
            cursor: 'pointer',
          },
        }, safeT(t, 'closeDrawer')))
        const panel = open ? h('div', {
          id: panelId,
          role: 'region',
          'aria-label': safeT(t, 'details'),
          'data-css-compact-drawer': uuid,
          tabIndex: 0,
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            maxHeight: '60vh',
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            padding: '10px 12px 12px',
            borderTop: '1px solid var(--dsw-alias-border-l1)',
            background: 'var(--dsw-alias-bg-base)',
          },
        }, panelHeader, details.length > 0
          ? details.map((detailNode, index) => renderNodeDetail(detailNode, index, t))
          : h('div', {
            style: textStyle({ color: 'var(--dsw-alias-label-secondary)' }),
          }, safeT(t, 'emptyDetails'))) : null

        return h(React.Fragment, null,
          h('style', { 'data-css-compact-style': uuid }, styleText),
          h('div', {
            ref: blockRef,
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
          }, header, panel))
      }
    }

    return {
      inject: ['slots', 'uiConversation', 'locale'],
      apply(ctx, config) {
        const controller = createDrawerController(config)
        for (const key of ['maxOpenDrawers', 'closeOnLeaveViewport']) {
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
      },
    }
  },
})
