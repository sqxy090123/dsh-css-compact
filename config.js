import z from '@deepseek-ai/schemastery'

/**
 * Browser-synced settings. The Client face reads the two volatile references,
 * so changing either value applies to open drawers without reloading the page.
 */
export const Config = z.object({
  maxOpenDrawers: z.number().step(1).min(1).max(20).default(1)
    .description('同一对话窗口最多同时展开的压缩块数量（1–20）/ Maximum open drawers per conversation (1–20).')
    .volatile(),
  closeOnLeaveViewport: z.boolean().default(true)
    .description('展开的压缩块整体移出可视绘制区时自动收起 / Collapse an open block when the whole block leaves the viewport.')
    .volatile(),
})
