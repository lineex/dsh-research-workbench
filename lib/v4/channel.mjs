/**
 * v4 Bot 通道（借鉴 MyAgents 的 Channel / IM 能力，按本项目边界收窄）。
 *
 * 目标：让研究者**在消息软件里继续操作研究项目**，而不是把工作台搬进 IM：
 *   - Telegram 内置（长轮询，不需要公网回调）；
 *   - 通用 Webhook（飞书/钉钉/自建平台都能转发进来）；
 *   - 私聊/群聊白名单 + 可选 Webhook 令牌，未授权消息一律不执行；
 *   - 命令走现有 v4 引擎（状态、待办、记想法、接受/驳回、问 Agent），
 *     不新造一套状态机，也不绕过人工确认。
 *
 * 安全边界（必须保留）：
 *   1. 只有白名单 chatId 或带正确 token 的请求才会被处理；
 *   2. /accept /reject 仍是**人**在 IM 里明确发的命令，记录 by=`bot:<platform>:<chatId>`；
 *   3. /ask 会创建/复用一个原生 DSH 会话并等待回复，超时如实返回；
 *   4. 配置里的 bot token 只在磁盘上保存，接口一律返回掩码。
 *
 * 依赖注入：sessionController 通过 sessions.mjs 的 setSessionService 注入，
 * 这里只读已注入的句柄；没有它时 /ask 明确降级，不假装成功。
 */

import fs from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import * as engine from './engine.mjs'
import { sessionService } from './sessions.mjs'

const CONFIG_VERSION = 1
const MAX_MESSAGES = 200
const MAX_REPLY = 3500
const ASK_TIMEOUT_MS = 180_000

/** DSH home（与 host.js 一致，支持 DSH_HOME 覆盖）。 */
function dshHome() {
  const override = process.env.DSH_HOME
  if (typeof override === 'string' && override.length > 0) return resolve(override)
  return join(homedir(), '.dsh')
}

/** Bot 配置文件：放在用户目录，不写进研究项目（避免 token 被提交）。 */
export function channelConfigPath() {
  return join(dshHome(), 'research-dag-workbench', 'channel.json')
}

/** 最近消息日志（JSONL）。 */
function channelLogPath() {
  return join(dshHome(), 'research-dag-workbench', 'channel-messages.jsonl')
}

/** 默认配置。 */
export function defaultChannelConfig() {
  return {
    version: CONFIG_VERSION,
    enabled: false,
    project: '',
    telegram: { token: '', chatIds: [], offset: 0 },
    webhook: { token: '' },
    sessions: {},
    updatedAt: '',
  }
}

/** 读配置；损坏/缺失时回默认值（不抛）。 */
export function readChannelConfig() {
  try {
    const file = channelConfigPath()
    if (!fs.existsSync(file)) return defaultChannelConfig()
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const base = defaultChannelConfig()
    return {
      ...base,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
      telegram: { ...base.telegram, ...(parsed && parsed.telegram ? parsed.telegram : {}) },
      webhook: { ...base.webhook, ...(parsed && parsed.webhook ? parsed.webhook : {}) },
      sessions: parsed && parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
    }
  } catch {
    return defaultChannelConfig()
  }
}

/** 原子写配置；尽量收紧权限（Windows 上 chmod 可能无效，失败忽略）。 */
export function writeChannelConfig(next) {
  const file = channelConfigPath()
  fs.mkdirSync(dirname(file), { recursive: true })
  const body = { ...defaultChannelConfig(), ...(next || {}), version: CONFIG_VERSION, updatedAt: new Date().toISOString() }
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
  try {
    fs.chmodSync(file, 0o600)
  } catch {
    /* ignore */
  }
  return body
}

/** 掩码：只保留尾部 4 位，接口/日志都不返回完整 token。 */
export function maskSecret(value) {
  const text = typeof value === 'string' ? value : ''
  if (!text) return ''
  if (text.length <= 4) return '****'
  return `****${text.slice(-4)}`
}

/** 把配置变成可安全返回给前端的快照。 */
export function publicChannelConfig(config) {
  const cfg = config && typeof config === 'object' ? config : readChannelConfig()
  return {
    version: cfg.version || CONFIG_VERSION,
    enabled: cfg.enabled === true,
    project: typeof cfg.project === 'string' ? cfg.project : '',
    telegram: {
      configured: Boolean(cfg.telegram && cfg.telegram.token),
      tokenMasked: maskSecret(cfg.telegram && cfg.telegram.token),
      chatIds: Array.isArray(cfg.telegram && cfg.telegram.chatIds) ? cfg.telegram.chatIds.map(String) : [],
      polling: telegramState.running,
      lastError: telegramState.lastError || '',
    },
    webhook: {
      configured: Boolean(cfg.webhook && cfg.webhook.token),
      tokenMasked: maskSecret(cfg.webhook && cfg.webhook.token),
    },
    sessions: Object.keys(cfg.sessions || {}).length,
    updatedAt: cfg.updatedAt || '',
  }
}

/** 追加一条消息日志（限长，失败忽略）。 */
export function appendChannelMessage(entry) {
  try {
    const file = channelLogPath()
    fs.mkdirSync(dirname(file), { recursive: true })
    const row = {
      at: new Date().toISOString(),
      platform: String((entry && entry.platform) || ''),
      chatId: String((entry && entry.chatId) || ''),
      direction: (entry && entry.direction) === 'out' ? 'out' : 'in',
      command: String((entry && entry.command) || ''),
      text: engine.clip(String((entry && entry.text) || ''), 600, ''),
    }
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`, 'utf8')
  } catch {
    /* 日志失败不影响主流程 */
  }
}

/** 最近消息（新的在前，最多 limit 条）。 */
export function recentChannelMessages(limit = 30) {
  const max = Number.isFinite(Number(limit)) ? Math.max(1, Math.min(MAX_MESSAGES, Number(limit))) : 30
  try {
    const file = channelLogPath()
    if (!fs.existsSync(file)) return []
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
    return lines.slice(-max).reverse().map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    }).filter(Boolean)
  } catch {
    return []
  }
}

/** 命令解析：/status、/tasks、/note 文本、/accept HANDOFF 理由…… */
export function parseCommand(text) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (!raw) return { name: '', args: [], raw: '' }
  if (!raw.startsWith('/')) return { name: 'ask', args: [raw], raw }
  const firstSpace = raw.search(/\s/)
  const head = (firstSpace === -1 ? raw : raw.slice(0, firstSpace)).slice(1).toLowerCase()
  const rest = firstSpace === -1 ? '' : raw.slice(firstSpace + 1).trim()
  const args = rest ? rest.split(/\s+/) : []
  return { name: head, args, rest, raw }
}

/** 白名单校验：Telegram 用 chatId；Webhook 用 token。 */
export function authorizeInbound(config, { platform, chatId, token } = {}) {
  const cfg = config && typeof config === 'object' ? config : readChannelConfig()
  if (platform === 'telegram') {
    const ids = Array.isArray(cfg.telegram && cfg.telegram.chatIds) ? cfg.telegram.chatIds.map(String) : []
    if (ids.length === 0) return { ok: false, reason: '尚未配置 Telegram 允许的 chatId' }
    if (!ids.includes(String(chatId))) return { ok: false, reason: `chatId ${chatId} 不在白名单` }
    return { ok: true }
  }
  const expected = cfg.webhook && cfg.webhook.token ? String(cfg.webhook.token) : ''
  if (!expected) return { ok: false, reason: '尚未配置 Webhook 令牌' }
  if (String(token || '') !== expected) return { ok: false, reason: 'Webhook 令牌不正确' }
  return { ok: true }
}

/** Telegram update → 统一入站消息。 */
export function normalizeTelegramUpdate(update) {
  const msg = update && (update.message || update.edited_message)
  if (!msg || !msg.chat) return null
  const text = typeof msg.text === 'string' ? msg.text : ''
  if (!text.trim()) return null
  return {
    platform: 'telegram',
    chatId: String(msg.chat.id),
    chatType: msg.chat.type || 'private',
    text,
    messageId: msg.message_id,
  }
}

/**
 * 通用 Webhook 归一化：支持
 *   - 直接 JSON：{ platform, chatId, text, token }
 *   - 飞书事件：{ challenge } 或 { event: { message: { chat_id, content } } }
 *   - 钉钉：{ text: { content } } 或 { msgtype, text }
 * @returns {{challenge?:string, message?:object}}
 */
export function normalizeWebhook(body) {
  const data = body && typeof body === 'object' ? body : {}
  if (typeof data.challenge === 'string') return { challenge: data.challenge }
  // 飞书 v2 事件
  const feishu = data.event && data.event.message
  if (feishu && typeof feishu === 'object') {
    let text = ''
    try {
      const content = typeof feishu.content === 'string' ? JSON.parse(feishu.content) : feishu.content
      text = content && typeof content.text === 'string' ? content.text : ''
    } catch {
      text = ''
    }
    return {
      message: {
        platform: 'feishu',
        chatId: String(feishu.chat_id || (data.event && data.event.sender && data.event.sender.sender_id && data.event.sender.sender_id.open_id) || ''),
        text,
      },
    }
  }
  // 钉钉
  if (data.text && typeof data.text === 'object' && typeof data.text.content === 'string') {
    return { message: { platform: 'dingtalk', chatId: String(data.chatId || data.senderId || 'dingtalk'), text: data.text.content } }
  }
  if (typeof data.text === 'string') {
    return {
      message: {
        platform: String(data.platform || 'webhook'),
        chatId: String(data.chatId || 'webhook'),
        text: data.text,
      },
    }
  }
  return {}
}

/** 会话键：同一个 Bot 的每个聊天复用同一段 Agent 会话。 */
function sessionKeyOf(platform, chatId) {
  return `${platform}:${chatId}`
}

/** 从 wait() 输出里取最后一条 assistant 文本。 */
export function lastAssistantText(output) {
  const records = output && Array.isArray(output.records) ? output.records : []
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i]
    const event = record && record.event ? record.event : record
    if (!event || event.type !== 'assistant/message') continue
    const blocks = Array.isArray(event.content) ? event.content : []
    const text = blocks
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
      .trim()
    if (text) return engine.clip(text, MAX_REPLY, '回复')
  }
  return ''
}

/** 问 Agent：复用/创建该聊天的原生会话，等待回复。没有 sessionController 时明确降级。 */
async function askAgent({ root, platform, chatId, question, config }) {
  const service = sessionService(null)
  if (!service) {
    return { reply: '当前宿主没有提供 sessionController，无法在 IM 里调用 Agent；请在工作台里处理。', degraded: true }
  }
  const key = sessionKeyOf(platform, chatId)
  let sessionId = config.sessions && config.sessions[key] ? String(config.sessions[key]) : ''
  try {
    if (!sessionId) {
      const created = await service.create({ cwd: root })
      sessionId = created && (created.sessionId || created.id) ? String(created.sessionId || created.id) : ''
      if (!sessionId) throw new Error('sessionController.create 未返回 sessionId')
      const next = { ...config, sessions: { ...(config.sessions || {}), [key]: sessionId } }
      writeChannelConfig(next)
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS)
    try {
      const prompted = await service.prompt(
        {
          requestId: `rdw-bot-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`,
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: question }],
        },
        controller.signal,
      )
      if (prompted && prompted.accepted === false) throw new Error('会话拒绝接受消息')
      const waited = await service.wait({ sessionId, timeoutMs: ASK_TIMEOUT_MS }, controller.signal)
      const reply = lastAssistantText(waited && waited.output)
      if (!reply) return { reply: 'Agent 本轮没有返回文本；可能仍在运行或需要输入，请打开对应会话查看。', degraded: true }
      return { reply }
    } finally {
      clearTimeout(timer)
    }
  } catch (error) {
    return {
      reply: `IM 调用 Agent 失败：${String((error && error.message) || error).slice(0, 300)}`,
      degraded: true,
    }
  }
}

/** 命令执行：返回 {reply, degraded?}。 */
export async function dispatchCommand({ root, platform, chatId, text, config } = {}) {
  const cfg = config && typeof config === 'object' ? config : readChannelConfig()
  const project = root || cfg.project
  const parsed = parseCommand(text)
  const name = parsed.name
  const reply = (body) => ({ reply: engine.clip(String(body || ''), MAX_REPLY, '回复') })
  if (!name) return reply('用法：/help 查看命令。')

  if (name === 'help' || name === 'start') {
    return reply(
      [
        '可用命令：',
        '/status — 项目状态摘要',
        '/tasks — 需要你处理的交接/结果',
        '/note <文字> — 记一条想法',
        '/ask <问题> — 让 Agent 回答（会调用模型）',
        '/accept <交接路径> [理由] — 接受并回连',
        '/reject <交接路径> <理由> — 驳回',
        '/project — 查看当前项目',
        '直接发文字（不带 /）等同于 /ask。',
      ].join('\n'),
    )
  }
  if (!project) return reply('还没有绑定项目：请在工作台「Bot 通道」里选择项目。')

  if (name === 'project') {
    return reply(`当前项目：${project}`)
  }
  if (name === 'status') {
    const summary = await engine.readSummary({ root: project })
    const counts = summary && summary.counts ? summary.counts : {}
    return reply(
      [
        `项目：${summary && summary.project && summary.project.title ? summary.project.title : project}`,
        `阶段：${(summary && summary.state && summary.state.phase) || '未设置'}`,
        `交接：草稿 ${counts.draft || 0} / 待确认 ${counts.provisional || 0} / 已回连 ${counts.accepted || 0} / 驳回 ${counts.rejected || 0}`,
        `下一步：${(summary && summary.state && summary.state.next) || '未设置'}`,
      ].join('\n'),
    )
  }
  if (name === 'tasks') {
    const pending = await engine.listPending({ root: project })
    const items = pending && Array.isArray(pending.items) ? pending.items : []
    if (items.length === 0) return reply('当前没有待你处理的交接。')
    return reply(
      ['待你处理：', ...items.slice(0, 8).map((item) => `• ${item.path || item.handoff || item.id || '交接'}`)].join('\n'),
    )
  }
  if (name === 'note') {
    const body = parsed.rest || ''
    if (!body) return reply('用法：/note <要记的想法>')
    const idea = engine.writeIdea({ root: project, text: body, tag: 'im' })
    return reply(`已记录想法${idea && idea.path ? `：${idea.path}` : ''}`)
  }
  if (name === 'ask') {
    const question = parsed.name === 'ask' ? parsed.rest : parsed.raw
    if (!question) return reply('用法：/ask <问题>')
    const result = await askAgent({ root: project, platform, chatId, question, config: cfg })
    return result
  }
  if (name === 'accept' || name === 'reject') {
    const handoff = parsed.args[0] || ''
    const reason = parsed.name === 'accept'
      ? (parsed.args.slice(1).join(' ') || 'IM 接受')
      : parsed.args.slice(1).join(' ')
    if (!handoff) return reply(`用法：/${name} <交接路径>${name === 'reject' ? ' <理由>' : ' [理由]'}`)
    if (name === 'reject' && !reason) return reply('驳回必须写理由：/reject <交接路径> <理由>')
    try {
      if (name === 'accept') {
        await engine.acceptAndGraft({ root: project, handoff, reason })
        return reply(`已接受并回连：${handoff}`)
      }
      await engine.rejectHandoff({ root: project, handoff, reason })
      return reply(`已驳回：${handoff}\n理由：${reason}`)
    } catch (error) {
      return reply(`操作失败：${String((error && error.message) || error).slice(0, 300)}`)
    }
  }
  return reply(`未知命令：/${name}。发送 /help 查看可用命令。`)
}

/* ------------------------------ Telegram 轮询 ------------------------------ */

const telegramState = { running: false, lastError: '', controller: null }

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms))
}

/** 发一条 Telegram 消息。 */
export async function sendTelegram(token, chatId, text) {
  if (!token || !chatId || !text) return false
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: engine.clip(text, 3900, '') }),
    })
    const data = await res.json().catch(() => null)
    return Boolean(data && data.ok)
  } catch (error) {
    telegramState.lastError = String((error && error.message) || error)
    return false
  }
}

/** 启动 Telegram 长轮询（幂等；配置不完整则不启动）。 */
export function startTelegramPolling() {
  stopTelegramPolling()
  const cfg = readChannelConfig()
  const token = cfg.telegram && cfg.telegram.token ? String(cfg.telegram.token) : ''
  if (!cfg.enabled || !token) return false
  const controller = new AbortController()
  telegramState.controller = controller
  telegramState.running = true
  telegramState.lastError = ''
  void (async () => {
    let offset = Number(cfg.telegram.offset) || 0
    while (!controller.signal.aborted) {
      try {
        const res = await fetch(
          `https://api.telegram.org/bot${token}/getUpdates?timeout=25&offset=${offset}`,
          { signal: controller.signal },
        )
        const data = await res.json().catch(() => null)
        if (!data || data.ok !== true) {
          telegramState.lastError = data && data.description ? String(data.description) : 'Telegram getUpdates 失败'
          await sleep(5000)
          continue
        }
        for (const update of data.result || []) {
          offset = Number(update.update_id) + 1
          const message = normalizeTelegramUpdate(update)
          if (!message) continue
          const fresh = readChannelConfig()
          const auth = authorizeInbound(fresh, { platform: 'telegram', chatId: message.chatId })
          if (!auth.ok) {
            appendChannelMessage({ ...message, direction: 'in', command: 'denied', text: `${message.text}（${auth.reason}）` })
            continue
          }
          appendChannelMessage({ ...message, direction: 'in', command: parseCommand(message.text).name })
          const result = await dispatchCommand({
            root: fresh.project,
            platform: 'telegram',
            chatId: message.chatId,
            text: message.text,
            config: fresh,
          })
          appendChannelMessage({ ...message, direction: 'out', command: parseCommand(message.text).name, text: result.reply })
          await sendTelegram(token, message.chatId, result.reply)
        }
        if (offset > 0) {
          const latest = readChannelConfig()
          writeChannelConfig({ ...latest, telegram: { ...latest.telegram, offset } })
        }
      } catch (error) {
        if (controller.signal.aborted) break
        telegramState.lastError = String((error && error.message) || error)
        await sleep(5000)
      }
    }
  })()
  return true
}

/** 停止轮询。 */
export function stopTelegramPolling() {
  if (telegramState.controller) {
    try {
      telegramState.controller.abort()
    } catch {
      /* ignore */
    }
  }
  telegramState.controller = null
  telegramState.running = false
}

/** 保存配置并按需重启轮询。 */
export function setChannelConfig(patch) {
  const current = readChannelConfig()
  const next = {
    ...current,
    ...(patch && typeof patch === 'object' ? patch : {}),
    telegram: { ...current.telegram, ...(patch && patch.telegram ? patch.telegram : {}) },
    webhook: { ...current.webhook, ...(patch && patch.webhook ? patch.webhook : {}) },
    sessions: patch && patch.sessions && typeof patch.sessions === 'object' ? patch.sessions : current.sessions,
  }
  // 前端传空字符串 = 保留原 token（掩码输入不会回传明文）
  if (patch && patch.telegram && patch.telegram.token === '') next.telegram.token = current.telegram.token
  if (patch && patch.webhook && patch.webhook.token === '') next.webhook.token = current.webhook.token
  const saved = writeChannelConfig(next)
  if (saved.enabled) startTelegramPolling()
  else stopTelegramPolling()
  return saved
}

/** 本地测试：不经过平台，直接执行一条命令。 */
export async function testChannelCommand(text, { root } = {}) {
  const cfg = readChannelConfig()
  const result = await dispatchCommand({
    root: root || cfg.project,
    platform: 'local-test',
    chatId: 'local-test',
    text,
    config: cfg,
  })
  appendChannelMessage({ platform: 'local-test', chatId: 'local-test', direction: 'in', command: parseCommand(text).name, text })
  appendChannelMessage({ platform: 'local-test', chatId: 'local-test', direction: 'out', command: parseCommand(text).name, text: result.reply })
  return result
}

/** 入站 Webhook 处理（含飞书 challenge 回显）。 */
export async function handleChannelWebhook(body) {
  const cfg = readChannelConfig()
  const normalized = normalizeWebhook(body)
  if (normalized.challenge !== undefined) return { challenge: normalized.challenge }
  const message = normalized.message
  if (!message || !message.text) return { ok: false, code: 'E_MESSAGE', message: '没有可处理的消息文本' }
  const auth = authorizeInbound(cfg, {
    platform: message.platform,
    chatId: message.chatId,
    token: body && body.token,
  })
  if (!auth.ok) return { ok: false, code: 'E_AUTH', message: auth.reason }
  appendChannelMessage({ ...message, direction: 'in', command: parseCommand(message.text).name })
  const result = await dispatchCommand({
    root: cfg.project,
    platform: message.platform,
    chatId: message.chatId,
    text: message.text,
    config: cfg,
  })
  appendChannelMessage({ ...message, direction: 'out', command: parseCommand(message.text).name, text: result.reply })
  return { ok: true, reply: result.reply }
}

/** 状态汇总（供 /v4/channel 与界面）。 */
export function channelStatus() {
  const cfg = readChannelConfig()
  return {
    ok: true,
    config: publicChannelConfig(cfg),
    messages: recentChannelMessages(30),
    capabilities: {
      telegram: true,
      webhook: true,
      ask: Boolean(sessionService(null)),
    },
  }
}
