const fs = require('node:fs')
const file = 'src/WorkbenchPanel.js'
let text = fs.readFileSync(file, 'utf8')

const startMarker = '    /**\n     * 当前选中节点对应的会话引用（SessionReference）。'
const endMarker = '    }, [injectedConversationNode, injected.renderSlot, injected.SessionProvider, activeSessionReference])'
const start = text.indexOf(startMarker)
const end = text.indexOf(endMarker)
if (start < 0 || end < 0) throw new Error(`markers not found start=${start} end=${end}`)

const replacement = `    /**
     * 中栏原生会话 —— 单一事实来源：**宿主的「当前会话」**。
     *
     * 前一版用「面板 retain 节点会话 + SessionProvider 显式绑定」，
     * 同时点节点又去切宿主会话，两条并行事实来源 → 会话不同步。
     *
     * 现在只保留一条链路：
     *   点节点 → ensureNodeSession（复用/新建 + 注入递归上下文 + 落盘绑定）
     *          → uiWorkspace.openSession(sessionId) 切宿主当前会话
     *   中栏   → 渲染 session-maybe 槽位，永远跟随宿主当前会话
     */
    const selectedNodeKey = React.useMemo(() => {
      if (selectedRib && selectedModule) return \`branch:\${selectedModule}/\${selectedRib}\`
      if (selectedModule === '__goal__') return 'goal'
      if (selectedModule) return \`module:\${selectedModule}\`
      return ''
    }, [selectedRib, selectedModule])

    const conversationNode = React.useMemo(() => {
      if (injectedConversationNode) return injectedConversationNode
      const renderSlot = injected.renderSlot
      if (typeof renderSlot !== 'function') return null
      try {
        return renderSlot('workbench.conversation.current', {})
      } catch {
        return null
      }
    }, [injectedConversationNode, injected.renderSlot])`

text = text.slice(0, start) + replacement + text.slice(end + endMarker.length)
fs.writeFileSync(file, text, 'utf8')
console.log('replaced', end - start, 'chars')
