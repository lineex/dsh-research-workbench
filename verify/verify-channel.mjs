#!/usr/bin/env node
/**
 * Bot 通道（借鉴 MyAgents Channel）门禁。
 *
 * 覆盖不依赖网络/平台的部分：
 *   1. 命令解析：/status、/note 文本、直接发文字 = /ask；
 *   2. 白名单：未配置 chatId 拒绝、不在名单拒绝、命中放行；Webhook 令牌校验；
 *   3. token 掩码：接口/状态里绝不能出现明文；
 *   4. Telegram / 飞书 / 钉钉 / 通用 JSON 归一化；
 *   5. 配置读写：默认值、原子写、掩码快照；
 *   6. 关键安全语义：接受/驳回必须带交接路径（驳回还必须带理由）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'rdw-channel-'))
process.env.DSH_HOME = tempHome

const channel = await import('../lib/v4/channel.mjs')

/* ------------------------------ 1. 命令解析 ------------------------------ */

assert.deepEqual(channel.parseCommand('/status'), { name: 'status', args: [], rest: '', raw: '/status' })
assert.deepEqual(channel.parseCommand('  /note  记录一个想法  ').name, 'note')
assert.equal(channel.parseCommand('/note 记录一个想法').rest, '记录一个想法', '命令参数必须保留原文（含中文/空格）')
assert.equal(channel.parseCommand('直接问一句').name, 'ask', '不带 / 的文字按 /ask 处理')
assert.deepEqual(channel.parseCommand('/accept modules/M10/handoffs/HANDOFF-x.md 可以').args, [
  'modules/M10/handoffs/HANDOFF-x.md',
  '可以',
])
assert.equal(channel.parseCommand('   ').name, '')

/* ------------------------------ 2. 白名单 ------------------------------ */

const emptyConfig = channel.defaultChannelConfig()
assert.equal(channel.authorizeInbound(emptyConfig, { platform: 'telegram', chatId: '1' }).ok, false, '未配置 chatId 必须拒绝')
assert.match(channel.authorizeInbound(emptyConfig, { platform: 'telegram', chatId: '1' }).reason, /chatId/)

const cfgWithIds = {
  ...emptyConfig,
  telegram: { token: 't', chatIds: ['100', '200'] },
  webhook: { token: 'secret' },
}
assert.equal(channel.authorizeInbound(cfgWithIds, { platform: 'telegram', chatId: '100' }).ok, true)
assert.equal(channel.authorizeInbound(cfgWithIds, { platform: 'telegram', chatId: 200 }).ok, true, '数字 chatId 也要匹配')
assert.equal(channel.authorizeInbound(cfgWithIds, { platform: 'telegram', chatId: '999' }).ok, false, '不在白名单必须拒绝')
assert.equal(channel.authorizeInbound(cfgWithIds, { platform: 'feishu', chatId: 'x', token: 'secret' }).ok, true)
assert.equal(channel.authorizeInbound(cfgWithIds, { platform: 'feishu', chatId: 'x', token: 'wrong' }).ok, false)
assert.equal(channel.authorizeInbound(emptyConfig, { platform: 'feishu', chatId: 'x', token: '' }).ok, false, '没配 Webhook 令牌必须拒绝')

/* ------------------------------ 3. 掩码 ------------------------------ */

assert.equal(channel.maskSecret(''), '')
assert.equal(channel.maskSecret('abc'), '****')
assert.equal(channel.maskSecret('1234567890:AAHfake-token'), '****oken')
assert.ok(!channel.maskSecret('1234567890:AAHfake-token').includes('AAH'), '掩码不能泄露中段')

const savedConfig = channel.writeChannelConfig({
  enabled: true,
  project: '/tmp/project',
  telegram: { token: '1234567890:AAHfake-token', chatIds: ['100'], offset: 0 },
  webhook: { token: 'hook-secret' },
})
const publicCfg = channel.publicChannelConfig(savedConfig)
assert.equal(publicCfg.telegram.configured, true)
assert.ok(!JSON.stringify(publicCfg).includes('AAHfake'), '公开快照不能包含明文 Telegram token')
assert.ok(!JSON.stringify(publicCfg).includes('hook-secret'), '公开快照不能包含明文 Webhook token')
assert.equal(publicCfg.telegram.tokenMasked, '****oken')
assert.deepEqual(publicCfg.telegram.chatIds, ['100'])
assert.equal(publicCfg.enabled, true)
assert.equal(publicCfg.project, '/tmp/project')

// 配置文件落在用户目录，不写研究项目
const cfgPath = channel.channelConfigPath()
assert.ok(cfgPath.startsWith(tempHome), '配置必须落在 DSH home')
assert.ok(fs.existsSync(cfgPath), '配置应已落盘')
const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
assert.equal(onDisk.telegram.token, '1234567890:AAHfake-token', '磁盘上保留明文供轮询使用')
assert.ok(onDisk.updatedAt, '写配置要带 updatedAt')

// 读回一致；损坏文件回默认值
assert.equal(channel.readChannelConfig().telegram.chatIds[0], '100')
fs.writeFileSync(cfgPath, '{ broken json', 'utf8')
const recovered = channel.readChannelConfig()
assert.equal(recovered.enabled, false, '损坏配置必须回默认值，不能抛')
assert.deepEqual(recovered.telegram.chatIds, [])

/* --------------------------- 4. 平台归一化 --------------------------- */

const tg = channel.normalizeTelegramUpdate({ update_id: 1, message: { message_id: 9, chat: { id: 123, type: 'private' }, text: '/status' } })
assert.deepEqual(tg, { platform: 'telegram', chatId: '123', chatType: 'private', text: '/status', messageId: 9 })
assert.equal(channel.normalizeTelegramUpdate({ message: { chat: { id: 1 }, text: '' } }), null, '没有文本的更新忽略')

const feishu = channel.normalizeWebhook({ event: { message: { chat_id: 'oc_1', content: JSON.stringify({ text: '/tasks' }) } } })
assert.equal(feishu.message.platform, 'feishu')
assert.equal(feishu.message.chatId, 'oc_1')
assert.equal(feishu.message.text, '/tasks')

const ding = channel.normalizeWebhook({ text: { content: '/status' }, senderId: 'ding-1' })
assert.equal(ding.message.platform, 'dingtalk')
assert.equal(ding.message.text, '/status')

assert.deepEqual(channel.normalizeWebhook({ challenge: 'abc' }), { challenge: 'abc' }, '飞书 challenge 必须原样回显')
const generic = channel.normalizeWebhook({ platform: 'webhook', chatId: 'c1', text: '/note 你好' })
assert.equal(generic.message.chatId, 'c1')
assert.equal(generic.message.text, '/note 你好')

/* --------------------------- 5. 命令安全语义 --------------------------- */

const noProject = await channel.dispatchCommand({ root: '', text: '/status', platform: 'local', chatId: 'x', config: emptyConfig })
assert.match(noProject.reply, /还没有绑定项目/, '没有项目时必须明确提示，而不是假装成功')

const help = await channel.dispatchCommand({ root: '', text: '/help', platform: 'local', chatId: 'x', config: emptyConfig })
assert.match(help.reply, /\/status/, '/help 必须列出可用命令')
assert.match(help.reply, /\/accept/, '帮助里要说明接受命令')
assert.match(help.reply, /\/reject/, '帮助里要说明驳回命令')

// 驳回必须写理由（与人工弹窗同一边界）
const rejectNoReason = await channel.dispatchCommand({
  root: '/tmp/none',
  text: '/reject modules/M10/handoffs/HANDOFF-x.md',
  platform: 'local',
  chatId: 'x',
  config: emptyConfig,
})
assert.match(rejectNoReason.reply, /理由/, '驳回没有理由必须拒绝执行')

const unknown = await channel.dispatchCommand({ root: '/tmp/none', text: '/wat', platform: 'local', chatId: 'x', config: emptyConfig })
assert.match(unknown.reply, /未知命令/)

/* --------------------------- 6. Webhook 鉴权 --------------------------- */

const badHook = await channel.handleChannelWebhook({ platform: 'feishu', chatId: 'c1', text: '/status', token: 'bad' })
assert.equal(badHook.ok, false)
assert.equal(badHook.code, 'E_AUTH')

const challenge = await channel.handleChannelWebhook({ challenge: 'ping' })
assert.equal(challenge.challenge, 'ping', 'challenge 不应要求鉴权（平台握手）')

console.log(
  'Channel checks passed: command parsing, chatId/token allowlist, token masking, Telegram/Feishu/DingTalk normalization, config persistence, reject-requires-reason, webhook auth.',
)
