import z from '@deepseek-ai/schemastery'

/**
 * Browser-synced settings. The Client face reads the two volatile references,
 * so changing either value applies to open drawers without reloading the page.
 */
export const Config = z.object({
  maxOpenDrawers: z.number().step(1).min(1).max(20).default(1)
    .description('同一对话窗口最多同时展开的压缩块数量。超过上限时自动收起最早打开的抽屉。')
    .volatile(),
  closeOnLeaveViewport: z.boolean().default(true)
    .description('展开的压缩块移出可视绘制区时自动收起。')
    .volatile(),
})
