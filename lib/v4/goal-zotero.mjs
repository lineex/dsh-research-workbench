/**
 * v4 自动驾驶 — 保留能力：好问题卡（八层假设审计）与 Zotero 本地文献。
 *
 * 目标要求「保留 Zotero 与目标卡」。v3 里它们只是界面功能（`/goal-card`、
 * `/zotero`、`/zotero-op` 路由 + 面板弹窗），AI 摸不到；v4 要把它们变成
 * 模型可调用的能力，否则「流程交给 AI」就断在立项审计和文献支撑这两步。
 *
 * 与 engine 同样的分工：这里只做纯业务读写，不依赖 Cordis ctx。
 * 目标卡文件格式与 v3 完全一致（control/rdw-goal-card.json），面板/旧接口照常可读。
 */

import fs from 'node:fs'
import { dirname, join } from 'node:path'
import * as engine from './engine.mjs'

/* --------------------------------------------------------------- 目标卡 */

const GOAL_CARD_FILE = 'rdw-goal-card.json'

/** 好问题卡的字段（顺序即 UI 顺序，与 v3 一致）。 */
export const GOAL_FIELDS = [
  ['title', '课题标题'],
  ['question', '要回答的研究问题'],
  ['whyMatters', '为什么重要'],
  ['assumptionChallenged', '挑战了什么默认假设'],
  ['hypotheses', '竞争性解释（至少两条）'],
  ['discriminatingTest', '能区分这些解释的检验'],
  ['falsifier', '什么观测会推翻当前假设'],
  ['pilot', '先导验证方式'],
  ['resources', '所需数据与资源'],
  ['reviewerRisk', '审稿人最可能质疑什么'],
  ['nextAction', '下一步动作'],
]

/** 八层框架（-3..5），用于假设审计。 */
export const THINKING_LAYERS = [
  { id: '-3', name: '几何维度', ask: '研究对象是几维的？（0维单值 / 1维轨迹 / 2维分布 / 3维联合 / 关系维）' },
  { id: '-2', name: '参照系', ask: '假设了什么是静止的？（对照组 / 基线 / 自然病程）' },
  { id: '-1', name: '端点动力学', ask: '端点本身在做什么运动？（开放 / 闭合 / 混沌 / 异质）' },
  { id: '0', name: '端点结构', ask: '起终点怎么设定？time zero 在哪？' },
  { id: '1', name: '默认态', ask: '假设了什么不需要解释？' },
  { id: '2', name: '度量', ask: '在哪个「距离」下找最优？（哪个 endpoint 说了算）' },
  { id: '3', name: '导数阶', ask: '原因作用在哪一阶？（水平 / 变化率 / 加速度）' },
  { id: '4', name: '时间角色', ask: '时间是什么？（背景 / 优化对象 / 因果方向 / 关系相位）' },
  { id: '5', name: '观察窗口', ask: '时间的哪段看不见？（随访损失 / 截尾 / 泛化）' },
]

function goalCardPath(root) {
  return join(root, 'control', GOAL_CARD_FILE)
}

/** 读目标卡（不存在返回空骨架，不报错）。 */
export function readGoalCard({ root } = {}) {
  const abs = engine.requireRoot(root)
  let data = null
  try {
    data = JSON.parse(fs.readFileSync(goalCardPath(abs), 'utf8'))
  } catch {
    data = null
  }
  const card = data && data.card && typeof data.card === 'object' && !Array.isArray(data.card) ? data.card : {}
  const layers = Array.isArray(data && data.layers) ? data.layers : []
  const state = JSON.parse(fs.readFileSync(join(abs, 'control', 'PROJECT_STATE.json'), 'utf8'))
  const goal = (state.project && state.project.goal) || ''
  const filled = GOAL_FIELDS.filter(([key]) => String(card[key] || '').trim()).length
  return {
    ok: true,
    filled,
    total: GOAL_FIELDS.length,
    complete: filled >= GOAL_FIELDS.length - 2,
    card: Object.fromEntries(GOAL_FIELDS.map(([key, label]) => [key, { label, value: String(card[key] || '') }])),
    layers: THINKING_LAYERS.map((layer) => {
      const hit = layers.find((item) => String(item && item.id) === layer.id)
      return { id: layer.id, name: layer.name, ask: layer.ask, answer: String((hit && hit.answer) || '') }
    }),
    goalSummary: engine.clip(goal, 600),
    updatedAt: (data && data.updatedAt) || null,
  }
}

/** 把好问题卡压成 project.goal 的一句话（与 v3 composeGoalFromCard 同一规则）。 */
function composeGoal(card, fallback) {
  const question = String(card.question || '').trim()
  const falsifier = String(card.falsifier || '').trim()
  const parts = []
  if (question) parts.push(question)
  if (falsifier) parts.push(`推翻条件：${falsifier}`)
  const composed = parts.join('；')
  if (composed) return composed
  return String(card.title || '').trim() || fallback || ''
}

/**
 * 写目标卡（部分更新，未提供的字段保持原值）。
 * 同时把「问题 + 推翻条件」回写 PROJECT_STATE.json 的 goal —— 这是立项审计的落点。
 */
export async function writeGoalCard({ root, card = {}, layers = [], syncGoal = true } = {}) {
  const abs = engine.requireRoot(root)
  const file = goalCardPath(abs)
  let previous = { version: 2, card: {}, layers: [] }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object') previous = { ...previous, ...parsed }
  } catch {
    /* 首次创建 */
  }
  const nextCard = { ...(previous.card || {}) }
  let touched = 0
  for (const [key] of GOAL_FIELDS) {
    if (!(key in card)) continue
    const value = String(card[key] ?? '').trim()
    if (value.length > 4000) engine.fail('E_PARAM', `${key} 最多 4000 字`)
    nextCard[key] = value
    if (value) touched += 1
  }
  const nextLayers = Array.isArray(previous.layers) ? [...previous.layers] : []
  for (const item of Array.isArray(layers) ? layers : []) {
    if (!item || item.id === undefined) continue
    const id = String(item.id)
    if (!THINKING_LAYERS.some((layer) => layer.id === id)) engine.fail('E_PARAM', `未知框架层 id：${id}`)
    const answer = String(item.answer ?? '').trim()
    const index = nextLayers.findIndex((entry) => String(entry && entry.id) === id)
    if (index >= 0) nextLayers[index] = { id, answer }
    else nextLayers.push({ id, answer })
  }

  const state = JSON.parse(fs.readFileSync(join(abs, 'control', 'PROJECT_STATE.json'), 'utf8'))
  const fallbackGoal = (state.project && state.project.goal) || ''
  const composed = composeGoal(nextCard, fallbackGoal)
  const data = {
    version: 2,
    card: nextCard,
    layers: nextLayers,
    updatedAt: new Date().toISOString(),
    goal: composed || null,
  }
  fs.mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)

  if (syncGoal && composed) await engine.writeGoal({ root: abs, goal: composed })
  const filled = GOAL_FIELDS.filter(([key]) => String(nextCard[key] || '').trim()).length
  return {
    ok: true,
    updated: touched,
    filled,
    total: GOAL_FIELDS.length,
    goalSummary: engine.clip(composed, 600),
    missing: GOAL_FIELDS.filter(([key]) => !String(nextCard[key] || '').trim()).map(([key, label]) => ({ key, label })),
  }
}

/* --------------------------------------------------------------- Zotero */

const ZOTERO_DEFAULT_BASE = 'http://127.0.0.1:23119'
const ZOTERO_TIMEOUT_MS = 12_000
const ZOTERO_KEY_RE = /^[A-Z0-9]{8}$/

function zoteroBase() {
  const raw = process.env.RDW_ZOTERO_BASE || ZOTERO_DEFAULT_BASE
  return raw.replace(/\/+$/, '')
}

/** 调 Zotero 本地只读 API；不可用时抛可读错误（AI 据此告知用户「先启动 Zotero」）。 */
async function zoteroFetch(pathAndQuery) {
  const url = `${zoteroBase()}${pathAndQuery}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ZOTERO_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) {
      engine.fail('E_ZOTERO', `Zotero 本地 API 返回 ${response.status}`, '确认 Zotero 已启动且「允许本机其它应用通讯」已开启')
    }
    return await response.json()
  } catch (error) {
    if (error && error.name === 'RdError') throw error
    engine.fail(
      'E_ZOTERO',
      `连不上 Zotero 本地 API（${zoteroBase()}）：${String((error && error.message) || error).slice(0, 200)}`,
      '先启动 Zotero 桌面版，再重试；不需要联网',
    )
  } finally {
    clearTimeout(timer)
  }
}

/** 本分支已挂载的 Zotero 条目（读 control/rdw-rib-meta.json）。 */
function mountedOf(root, moduleId, branchId) {
  let meta = {}
  try {
    meta = JSON.parse(fs.readFileSync(join(root, 'control', 'rdw-rib-meta.json'), 'utf8'))
  } catch {
    meta = {}
  }
  const entry = (meta.ribs || {})[branchId] || {}
  return {
    itemKeys: Array.isArray(entry.itemKeys) ? entry.itemKeys : [],
    collectionKey: typeof entry.collectionKey === 'string' ? entry.collectionKey : '',
  }
}

/** 搜索本地 Zotero 文库（题录）。 */
export async function searchZotero({ root, query = '', limit = 10 } = {}) {
  engine.requireRoot(root)
  const q = String(query || '').trim()
  if (!q) engine.fail('E_PARAM', 'query 不能为空')
  const max = Math.min(Math.max(Number(limit) || 10, 1), 30)
  const items = await zoteroFetch(`/api/users/0/items?q=${encodeURIComponent(q)}&limit=${max}&format=json`)
  const list = (Array.isArray(items) ? items : []).slice(0, max).map((item) => {
    const data = (item && item.data) || {}
    return {
      key: String(data.key || (item && item.key) || ''),
      title: engine.oneLine(data.title || '', 120),
      creators: engine.oneLine(
        (Array.isArray(data.creators) ? data.creators : [])
          .map((creator) => creator.lastName || creator.name || '')
          .filter(Boolean)
          .join(', '),
        80,
      ),
      year: String((data.date || '').slice(0, 4)),
      doi: String(data.DOI || ''),
      itemType: String(data.itemType || ''),
    }
  })
  return { ok: true, query: q, count: list.length, items: list }
}

/** 列出本地 Zotero 合集（可把整套合集挂到分支）。 */
export async function listZoteroCollections({ root } = {}) {
  engine.requireRoot(root)
  const collections = await zoteroFetch('/api/users/0/collections?format=json')
  const list = (Array.isArray(collections) ? collections : []).slice(0, 60).map((item) => {
    const data = (item && item.data) || {}
    return { key: String(data.key || (item && item.key) || ''), name: engine.oneLine(data.name || '', 80) }
  })
  return { ok: true, count: list.length, collections: list }
}

/**
 * 把文献挂到分支 / 从分支移除。
 * 只读写 `control/rdw-rib-meta.json`（与 v3 面板同一文件、同一字段），
 * 不动 Zotero 本身 —— 纯只读引用。
 */
export function mountZotero({ root, module, branch, itemKeys = [], collectionKey = '', remove = false } = {}) {
  const abs = engine.requireRoot(root)
  const moduleId = String(module || '').trim()
  const branchId = String(branch || '').trim()
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9_])?$/.test(moduleId)) engine.fail('E_PARAM', 'module 非法')
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9_])?$/.test(branchId)) engine.fail('E_PARAM', 'branch 非法')
  const state = JSON.parse(fs.readFileSync(join(abs, 'control', 'PROJECT_STATE.json'), 'utf8'))
  const found = (state.branches || []).find((item) => item.id === branchId && item.module === moduleId)
  if (!found) engine.fail('E_PARAM', `分支未注册：${moduleId}/${branchId}`)

  const keys = (Array.isArray(itemKeys) ? itemKeys : []).map((key) => String(key).trim().toUpperCase()).filter(Boolean)
  for (const key of keys) {
    if (!ZOTERO_KEY_RE.test(key)) engine.fail('E_PARAM', `条目 key 格式非法：${key}（应为 8 位大写字母数字）`)
  }
  const collection = String(collectionKey || '').trim().toUpperCase()
  if (collection && !ZOTERO_KEY_RE.test(collection)) engine.fail('E_PARAM', `合集 key 格式非法：${collection}`)

  const file = join(abs, 'control', 'rdw-rib-meta.json')
  let meta = {}
  try {
    meta = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    meta = {}
  }
  if (!meta.ribs || typeof meta.ribs !== 'object') meta.ribs = {}
  const entry = { ...(meta.ribs[branchId] || {}) }

  if (remove) {
    const existing = new Set(Array.isArray(entry.itemKeys) ? entry.itemKeys : [])
    for (const key of keys) existing.delete(key)
    entry.itemKeys = [...existing]
    if (collection && entry.collectionKey === collection) entry.collectionKey = ''
    else if (!collection && keys.length === 0) {
      entry.itemKeys = []
      entry.collectionKey = ''
    }
  } else {
    const existing = new Set(Array.isArray(entry.itemKeys) ? entry.itemKeys : [])
    for (const key of keys) existing.add(key)
    entry.itemKeys = [...existing]
    if (collection) entry.collectionKey = collection
  }

  const empty = (!entry.itemKeys || entry.itemKeys.length === 0) && !entry.collectionKey
  if (empty) delete meta.ribs[branchId]
  else meta.ribs[branchId] = entry

  fs.writeFileSync(file, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  const mounted = mountedOf(abs, moduleId, branchId)
  return {
    ok: true,
    module: moduleId,
    branch: branchId,
    mount: { itemKeys: mounted.itemKeys, collectionKey: mounted.collectionKey, count: mounted.itemKeys.length },
  }
}

/** 读分支已挂载的文献 key（供分支提示词引用）。 */
export function readMounted({ root, module, branch } = {}) {
  const abs = engine.requireRoot(root)
  const mounted = mountedOf(abs, String(module || ''), String(branch || ''))
  return { ok: true, module: String(module || ''), branch: String(branch || ''), ...mounted }
}