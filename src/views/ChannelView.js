/**
 * 研究项目 DAG 工作台 — Bot 通道（IM）视图。
 *
 * 借鉴 MyAgents 的 Channel 能力，但按本项目边界收窄：
 *   - Telegram 内置（长轮询，不需要公网回调）；
 *   - 通用 Webhook（飞书/钉钉/自建平台转发）；
 *   - 白名单 + 令牌；配置保存在用户目录，不写研究项目；
 *   - 命令走现有 v4 引擎：状态/待办/记想法/接受/驳回/问 Agent。
 *
 * 这是「操作入口」不是「另一个聊天客户端」：消息进来后由宿主执行命令，
 * 结果回到 IM；不改变工作台里的人工确认边界。
 */
import { STYLES } from '../core/constants.js'

const CARD = STYLES.card
const ROW = STYLES.row
const CHIP = STYLES.chip
const MUTED = STYLES.muted
const BUTTON = STYLES.button
const PRIMARY = STYLES.primaryButton
const INPUT = STYLES.input
const TEXTAREA = STYLES.textarea
const SECTION = STYLES.sectionTitle
const MONO = STYLES.mono

function badge(text, tone) {
  const color = tone === 'ok'
    ? 'var(--rdw-st-accepted)'
    : tone === 'warn'
      ? 'var(--rdw-st-provisional)'
      : 'var(--rdw-organic-ink-3)'
  return {
    padding: '2px 8px',
    borderRadius: 'var(--rdw-r-pebble-sm)',
    fontSize: 11,
    fontWeight: 600,
    color,
    background: 'color-mix(in srgb, currentColor 10%, transparent)',
    border: '1px solid color-mix(in srgb, currentColor 26%, transparent)',
  }
}

/**
 * @param {object} h React.createElement
 * @param {object} props
 */
export function renderChannelView(h, props) {
  const options = props && typeof props === 'object' ? props : {}
  const channel = options.channel && typeof options.channel === 'object' ? options.channel : null
  const config = channel && channel.config ? channel.config : {}
  const messages = channel && Array.isArray(channel.messages) ? channel.messages : []
  const form = options.form && typeof options.form === 'object' ? options.form : {}
  const call = (fn, ...args) => {
    if (typeof fn === 'function') fn(...args)
  }

  if (!channel) {
    return h(
      'div',
      { style: { ...CARD, padding: 16 } },
      h('div', { style: { fontWeight: 700, marginBottom: 6 } }, '🤖 Bot 通道'),
      h('div', { style: MUTED }, options.loading ? '正在读取通道配置…' : '尚未读取通道状态；打开此页会自动加载。'),
      options.error ? h('div', { style: { ...MUTED, color: 'var(--rdw-st-rejected)', marginTop: 6 } }, options.error) : null,
    )
  }

  const telegram = config.telegram || {}
  const webhook = config.webhook || {}
  const enabled = config.enabled === true
  const online = Boolean(telegram.polling)

  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 } },

    // 状态头
    h(
      'div',
      { style: { ...CARD, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 } },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
        h('div', { style: { fontWeight: 700, fontSize: 14 } }, '🤖 Bot 通道（IM）'),
        h('span', { style: badge(enabled ? '已启用' : '未启用', enabled ? 'ok' : 'muted') }, enabled ? '已启用' : '未启用'),
        h('span', { style: badge(online ? 'Telegram 在线' : 'Telegram 未连接', online ? 'ok' : 'warn') }, online ? 'Telegram 在线' : 'Telegram 未连接'),
        h('span', { style: badge(`已绑定会话 ${config.sessions || 0}`, 'muted') }, `已绑定会话 ${config.sessions || 0}`),
      ),
      h(
        'div',
        { style: MUTED },
        '借鉴 MyAgents Channel：在 Telegram / 飞书 / 钉钉里继续操作研究项目。只读状态、待办、记想法、接受/驳回、问 Agent；配置保存在用户目录（不写研究项目），命令不会绕过人工确认。',
      ),
      telegram.lastError
        ? h('div', { style: { ...MUTED, color: 'var(--rdw-st-rejected)' } }, `Telegram 最近错误：${telegram.lastError}`)
        : null,
    ),

    // 配置
    h(
      'div',
      { style: { ...CARD, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 } },
      h('div', { style: SECTION }, '连接配置'),
      h(
        'label',
        { style: { ...ROW, gap: 8, alignItems: 'center' } },
        h('input', {
          type: 'checkbox',
          checked: enabled,
          onChange: (e) => call(options.onForm, { enabled: e && e.target ? e.target.checked : false }),
        }),
        h('span', null, '启用 Bot 通道（启用后按下面的 Telegram 配置启动长轮询）'),
      ),
      h(
        'div',
        { style: { ...ROW, gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
        h('span', { style: { width: 120, ...MUTED } }, 'Telegram Token'),
        h('input', {
          style: { ...INPUT, flex: '1 1 320px', minWidth: 220 },
          type: 'password',
          placeholder: telegram.configured ? `已保存（${telegram.tokenMasked}）；留空保持不变` : '粘贴 BotFather 给的 token',
          value: form.token || '',
          onChange: (e) => call(options.onForm, { token: e && e.target ? e.target.value : '' }),
        }),
      ),
      h(
        'div',
        { style: { ...ROW, gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
        h('span', { style: { width: 120, ...MUTED } }, '允许的 chatId'),
        h('input', {
          style: { ...INPUT, flex: '1 1 320px', minWidth: 220 },
          placeholder: '逗号分隔，例如 123456789,-1001234567890；只有这些聊天能发命令',
          value: form.chatIds || '',
          onChange: (e) => call(options.onForm, { chatIds: e && e.target ? e.target.value : '' }),
        }),
      ),
      h(
        'div',
        { style: { ...ROW, gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
        h('span', { style: { width: 120, ...MUTED } }, 'Webhook 令牌'),
        h('input', {
          style: { ...INPUT, flex: '1 1 320px', minWidth: 220 },
          type: 'password',
          placeholder: webhook.configured ? `已保存（${webhook.tokenMasked}）；留空保持不变` : '飞书/钉钉/自建平台转发时校验的 token',
          value: form.webhookToken || '',
          onChange: (e) => call(options.onForm, { webhookToken: e && e.target ? e.target.value : '' }),
        }),
      ),
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        h('button', { type: 'button', style: PRIMARY, disabled: Boolean(options.busy), onClick: () => call(options.onSave) }, options.busy ? '保存中…' : '保存配置'),
        h('button', { type: 'button', style: BUTTON, disabled: Boolean(options.busy), onClick: () => call(options.onRestart) }, '重启轮询'),
      ),
      h('div', { style: { ...MUTED, fontSize: 11.5 } },
        'Webhook 地址：POST <当前工作台地址>/research-workbench/v4/channel/webhook，body 支持 {platform,chatId,text,token}；飞书 challenge 会原样回显。'),
    ),

    // 测试命令
    h(
      'div',
      { style: { ...CARD, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 } },
      h('div', { style: SECTION }, '本地测试（不经过 IM 平台）'),
      h('textarea', {
        style: { ...TEXTAREA, minHeight: 56 },
        value: options.testText || '',
        placeholder: '例如 /status、/tasks、/note 记一条想法、/ask 这个项目下一步做什么？',
        onChange: (e) => call(options.onTestText, e && e.target ? e.target.value : ''),
      }),
      h(
        'div',
        { style: { display: 'flex', gap: 8, alignItems: 'center' } },
        h('button', {
          type: 'button',
          style: PRIMARY,
          disabled: Boolean(options.testBusy),
          onClick: () => call(options.onTest),
        }, options.testBusy ? '执行中…' : '执行测试命令'),
        h('span', { style: MUTED }, '只执行命令，不会真的发到 Telegram。'),
      ),
      options.testReply
        ? h(
            'pre',
            {
              style: {
                margin: 0,
                padding: '8px 10px',
                borderRadius: 'var(--rdw-r-pebble-sm)',
                background: 'var(--rdw-fill-quat)',
                border: '1px solid var(--rdw-warm-line-2)',
                fontSize: 12,
                lineHeight: 1.55,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
                maxHeight: 220,
                overflow: 'auto',
              },
            },
            options.testReply,
          )
        : null,
    ),

    // 命令说明
    h(
      'div',
      { style: { ...CARD, padding: '12px 14px' } },
      h('div', { style: SECTION }, 'IM 里可用的命令'),
      h('div', { style: { ...MUTED, lineHeight: 1.8 } },
        '/status 项目状态摘要 · /tasks 待处理交接 · /note <文字> 记想法 · /ask <问题> 让 Agent 回答（会调用模型） · /accept <交接> [理由] 接受并回连 · /reject <交接> <理由> 驳回 · 直接发文字等同于 /ask。',
      ),
    ),

    // 最近消息
    h(
      'div',
      { style: { ...CARD, padding: '12px 14px' } },
      h('div', { style: SECTION }, `最近消息（${messages.length}）`),
      messages.length === 0
        ? h('div', { style: MUTED }, '还没有消息。配置并启用 Telegram，或先用上面的「本地测试」发一条命令。')
        : h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 260, overflow: 'auto' } },
            ...messages.slice(0, 20).map((message, index) =>
              h(
                'div',
                {
                  key: `msg-${index}-${message.at || ''}`,
                  style: {
                    display: 'flex',
                    gap: 8,
                    alignItems: 'baseline',
                    padding: '4px 6px',
                    borderRadius: 6,
                    background: message.direction === 'out' ? 'var(--rdw-fill-quat)' : 'transparent',
                  },
                },
                h('span', { style: { ...MONO, fontSize: 10.5, color: 'var(--rdw-organic-ink-3)', flex: '0 0 auto' } },
                  `${message.platform || ''} ${message.direction === 'out' ? '→' : '←'} ${message.chatId || ''}`),
                h('span', { style: { fontSize: 12, minWidth: 0, overflowWrap: 'anywhere' } }, message.text || ''),
              ),
            ),
          ),
    ),
  )
}
