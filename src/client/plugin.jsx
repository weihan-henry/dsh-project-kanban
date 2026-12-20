import { h } from './react-shim.js'
import { KanbanPane } from './KanbanPane.jsx'

const TAB_ID = 'dsh-project-kanban:board'
const TAB_KIND = 'project-kanban'
const TAB_TITLE = '项目看板'
const TAB_DESCRIPTION = '按当前工作目录追踪任务：五列可横向滚动的看板、子卡与依赖、框选引用到聊天'

function TabIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" style={{ display: 'block' }}>
      <rect x="2.4" y="3" width="4.3" height="14" rx="1.4" fill="currentColor" />
      <rect x="7.85" y="3" width="4.3" height="14" rx="1.4" fill="currentColor" opacity=".66" />
      <rect x="13.3" y="3" width="4.3" height="14" rx="1.4" fill="currentColor" opacity=".4" />
    </svg>
  )
}

export function createPlugin(React) {
  return {
    // `sessions` is declared here because the quote action resolves the main
    // chat's Session scope through the public client sessions service.
    inject: ['slots', 'sessions'],
    apply(ctx) {
      let nativeDispose = null
      let bsbReady = false
      let fallbackTimer = null

      const BsbBoardTab = (props) => h(KanbanPane, {
        appCtx: ctx,
        tabCtx: props?.ctx,
        sessionId: props?.scope?.sessionId,
        active: props?.visible !== false,
      })

      const NativeBoardTab = (props) => h(KanbanPane, {
        appCtx: ctx,
        tabCtx: props?.ctx,
        sessionId: props?.sessionId,
        active: props?.visible !== false,
      })

      function registerNative(attempt = 0) {
        if (nativeDispose !== null || bsbReady) return
        const disposers = []
        try {
          const registry = ctx.get?.('sidebarRightTabs') ?? ctx.sidebarRightTabs
          if (typeof registry?.register !== 'function') return
          const offType = registry.register({
            id: TAB_ID,
            kind: TAB_KIND,
            title: () => TAB_TITLE,
            guide: [{
              id: 'board',
              order: 55,
              title: () => TAB_TITLE,
              description: () => TAB_DESCRIPTION,
              icon: TabIcon,
            }],
          })
          if (typeof offType === 'function') disposers.push(offType)
          if (typeof ctx.slots?.inject === 'function' && typeof ctx.slots?.register === 'function') {
            const offBody = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab',
              key: TAB_ID,
            }, NativeBoardTab))
            if (typeof offBody === 'function') disposers.push(offBody)
          }
        } catch (error) {
          console.warn('[dsh-project-kanban] native right-sidebar tab registration failed:', error)
        }
        if (disposers.length === 0) {
          // The native registry may still be activating on a cold boot; retry
          // briefly instead of losing the only fallback entry point.
          if (attempt < 12) {
            fallbackTimer = window.setTimeout(() => {
              fallbackTimer = null
              registerNative(attempt + 1)
            }, 600)
          }
          return
        }
        nativeDispose = () => {
          for (const dispose of disposers.reverse()) {
            try { dispose() } catch { /* already disposed */ }
          }
        }
      }

      // Primary path: better-sidebar's public tab registry. Optional injection
      // means the plugin still activates when better-sidebar is absent.
      ctx.inject(['betterSidebar'], (scoped) => {
        bsbReady = true
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer)
          fallbackTimer = null
        }
        if (nativeDispose !== null) {
          const dispose = nativeDispose
          nativeDispose = null
          dispose()
        }
        scoped.effect(() => scoped.betterSidebar.registerTab({
          id: TAB_ID,
          title: () => TAB_TITLE,
          description: () => TAB_DESCRIPTION,
          icon: size => h(TabIcon, { size }),
          order: 45,
          single: true,
          component: BsbBoardTab,
        }), 'project-kanban: better-sidebar tab')
      })

      // Fallback path: if better-sidebar never provides its client service,
      // register through DSH's native right-sidebar tab registry.
      fallbackTimer = window.setTimeout(() => {
        fallbackTimer = null
        registerNative()
      }, 700)

      ctx.effect(() => () => {
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer)
          fallbackTimer = null
        }
        if (nativeDispose !== null) {
          const dispose = nativeDispose
          nativeDispose = null
          dispose()
        }
      }, 'project-kanban: tab registration cleanup')
    },
  }
}
