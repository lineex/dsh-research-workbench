import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {
  clearSavedGoalDraft,
  normalizeProjectRootIdentity,
  goalDraftBelongsToProject,
  pendingGoalDraft,
  selectGoalDraftForProject,
  storeGoalDraft,
} from '../src/core/goal-drafts.js'
import { createRequestGeneration } from '../src/core/request-generation.js'

const source = await fs.readFile(new URL('../src/WorkbenchPanel.js', import.meta.url), 'utf8')

function matchingBrace(text, open) {
  let depth = 0
  let quote = ''
  let escaped = false
  let lineComment = false
  let blockComment = false
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i]
    const next = text[i + 1]
    if (lineComment) {
      if (ch === '\n') lineComment = false
      continue
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false
        i += 1
      }
      continue
    }
    if (quote) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === quote) quote = ''
      continue
    }
    if (ch === '/' && next === '/') {
      lineComment = true
      i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      blockComment = true
      i += 1
      continue
    }
    if (ch === '`') {
      // Template literals in these handlers only occur in expressions passed
      // to helpers; retaining the scanner's ordinary quote behavior is enough
      // for the handler bodies used by this verifier.
      quote = ch
      continue
    }
    if (ch === '\'' || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  throw new Error(`unbalanced handler body at ${open}`)
}

/** Extract the production arrow-function body, not a copied test implementation. */
function extractHandler(name) {
  const marker = `const ${name} =`
  const markerAt = source.indexOf(marker)
  assert.notEqual(markerAt, -1, `production handler ${name} must exist`)
  const arrowAt = source.indexOf('=>', markerAt + marker.length)
  assert.notEqual(arrowAt, -1, `${name} must be an arrow handler`)
  const bodyAt = source.indexOf('{', arrowAt + 2)
  assert.notEqual(bodyAt, -1, `${name} must have a block body`)
  const bodyEnd = matchingBrace(source, bodyAt)
  const prefix = source.slice(markerAt + marker.length, bodyAt)
  const asyncAt = prefix.indexOf('async')
  const functionStart = asyncAt >= 0 ? markerAt + marker.length + asyncAt : markerAt + marker.length
  return source.slice(functionStart, bodyEnd + 1).trim()
}

function compileHandler(name, env) {
  const expression = extractHandler(name)
  const keys = Object.keys(env)
  // The function is the exact production handler expression with its lexical
  // dependencies supplied by the harness. No handler logic is duplicated here.
  return Function(...keys, `return (${expression})`)(...keys.map((key) => env[key]))
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setter(state, key) {
  return (value) => {
    state[key] = typeof value === 'function' ? value(state[key]) : value
  }
}

function sameProjectRoot(left, right) {
  const a = normalizeProjectRootIdentity(left)
  const b = normalizeProjectRootIdentity(right)
  return Boolean(a && b && a === b)
}

const noOp = () => {}
const hostMessage = (value) => value && value.message ? String(value.message) : ''
const networkMessage = (value) => value && value.message ? String(value.message) : String(value || 'network error')

function baseEnv(overrides = {}) {
  const state = {
    goalOpen: false,
    goalDraft: { card: {}, layers: [] },
    goalMeta: { goal: '', missing: [], falsifiable: false, loaded: false },
    fileModal: null,
    goalBusy: false,
    error: '',
    toast: '',
    results: null,
    resultsLoading: false,
    resultsError: '',
    content: null,
    contentLoading: false,
    contentError: '',
    fishbone: null,
    fishboneLoading: false,
    fishboneError: '',
    zoteroData: null,
    zoteroLoading: false,
    zoteroError: '',
    leaderLog: null,
    leaderLogLoading: false,
    leaderLogError: '',
    selectedModule: null,
    selectedRib: null,
    sessionFocus: '',
    actionSessionLabels: {},
    ribWorkData: null,
    sessionView: null,
    sessionDraft: '',
    sessionSending: false,
    mainlinePlan: null,
    mainlineBusy: false,
    busy: '',
    middleTab: '',
  }
  const goalDraftRef = { current: { project: '', draft: state.goalDraft, dirty: false } }
  const goalDraftCacheRef = { current: new Map() }
  const currentRootRef = { current: 'A' }
  const alive = { current: true }
  const env = {
    state,
    rootPath: 'A',
    goalMeta: state.goalMeta,
    goalDraft: state.goalDraft,
    busy: state.busy,
    goalBusy: state.goalBusy,
    currentRootRef,
    alive,
    sameProjectRoot,
    normalizeProjectRootIdentity,
    goalDraftRef,
    goalDraftCacheRef,
    goalDraftBelongsToProject,
    pendingGoalDraft,
    selectGoalDraftForProject,
    storeGoalDraft,
    clearSavedGoalDraft,
    projectContextVersion: { current: 0 },
    goalSaveInFlightRef: { current: new Set() },
    goalCardRequestGate: { current: createRequestGeneration() },
    goalSaveRequestGate: { current: createRequestGeneration() },
    mainlineRequestGate: { current: createRequestGeneration() },
    resultsRequestGate: { current: createRequestGeneration() },
    contentRequestGate: { current: createRequestGeneration() },
    fishboneRequestGate: { current: createRequestGeneration() },
    zoteroRequestGate: { current: createRequestGeneration() },
    leaderLogRequestGate: { current: createRequestGeneration() },
    refreshDataRequestGate: { current: createRequestGeneration() },
    sessionRequestId: { current: 0 },
    ribWorkRequestId: { current: 0 },
    mainlineRequestRef: { current: null },
    setGoalOpen: setter(state, 'goalOpen'),
    setGoalDraft: setter(state, 'goalDraft'),
    setGoalMeta: setter(state, 'goalMeta'),
    setFileModal: setter(state, 'fileModal'),
    setGoalBusy: setter(state, 'goalBusy'),
    setError: setter(state, 'error'),
    setToast: setter(state, 'toast'),
    setResults: setter(state, 'results'),
    setResultsLoading: setter(state, 'resultsLoading'),
    setResultsError: setter(state, 'resultsError'),
    setContent: setter(state, 'content'),
    setContentLoading: setter(state, 'contentLoading'),
    setContentError: setter(state, 'contentError'),
    setFishbone: setter(state, 'fishbone'),
    setFishboneLoading: setter(state, 'fishboneLoading'),
    setFishboneError: setter(state, 'fishboneError'),
    setZoteroData: setter(state, 'zoteroData'),
    setZoteroLoading: setter(state, 'zoteroLoading'),
    setZoteroError: setter(state, 'zoteroError'),
    setLeaderLog: setter(state, 'leaderLog'),
    setLeaderLogLoading: setter(state, 'leaderLogLoading'),
    setLeaderLogError: setter(state, 'leaderLogError'),
    setSelectedModule: setter(state, 'selectedModule'),
    setSelectedRib: setter(state, 'selectedRib'),
    setSessionFocus: setter(state, 'sessionFocus'),
    setActionSessionLabels: setter(state, 'actionSessionLabels'),
    actionSessionsRef: { current: new Map() },
    nodeLineageRef: { current: {} },
    lineageFingerprintRef: { current: {} },
    setRibWorkData: setter(state, 'ribWorkData'),
    setSessionView: setter(state, 'sessionView'),
    setSessionDraft: setter(state, 'sessionDraft'),
    setSessionSending: setter(state, 'sessionSending'),
    setMainlinePlan: setter(state, 'mainlinePlan'),
    setMainlineBusy: setter(state, 'mainlineBusy'),
    setBusy: setter(state, 'busy'),
    setMiddleTab: setter(state, 'middleTab'),
    hostMessage,
    networkMessage,
    fetchGoalCard: async () => ({ ok: true, card: {}, layers: [], goal: '' }),
    postGoalCard: async () => ({ ok: true, goal: '', goalSynced: false }),
    refreshStateAndData: async (...args) => noOp(...args),
    ...overrides,
  }
  return env
}

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
}

async function testProjectRootIdentityBoundaries() {
  assert.notEqual(
    normalizeProjectRootIdentity('/data/StudyA'),
    normalizeProjectRootIdentity('/data/studya'),
    'POSIX project roots must remain case-sensitive',
  )
  assert.equal(
    normalizeProjectRootIdentity('C:\\StudyA\\'),
    normalizeProjectRootIdentity('c:/studya'),
    'Windows drive roots should be case-insensitive',
  )
  assert.equal(
    normalizeProjectRootIdentity('\\\\SERVER\\Share\\StudyA'),
    normalizeProjectRootIdentity('//server/share/studya/'),
    'UNC roots should be case-insensitive',
  )
  const cache = new Map()
  const upper = { project: '/data/StudyA', draft: { card: { question: 'upper' }, layers: [] }, dirty: true }
  const lower = { project: '/data/studya', draft: { card: { question: 'lower' }, layers: [] }, dirty: true }
  storeGoalDraft(cache, upper)
  storeGoalDraft(cache, lower)
  assert.equal(cache.size, 2, 'POSIX case variants must use separate draft-cache entries')
  assert.equal(pendingGoalDraft(cache, '/data/StudyA'), upper)
  assert.equal(pendingGoalDraft(cache, '/data/studya'), lower)

  const env = baseEnv({
    rootPath: '/data/studya',
    currentRootRef: { current: '/data/studya' },
    goalDraftRef: { current: upper },
    goalMeta: { goal: 'upper', missing: [], falsifiable: true, loaded: true },
  })
  let postCount = 0
  env.postGoalCard = async () => {
    postCount += 1
    return { ok: true, goal: 'should not happen' }
  }
  await compileHandler('saveGoalCard', env)({ syncGoal: true })
  assert.equal(postCount, 0, 'POSIX case variant draft must not POST to another project')
  assert.match(env.state.error, /不匹配/)
}

async function testGoalOpenCloseAndProjectSwitch() {
  const closedA = deferred()
  const lateA = deferred()
  const b = deferred()
  let aCalls = 0
  const env = baseEnv({
    fetchGoalCard: (target) => target === 'A'
      ? (++aCalls === 1 ? closedA.promise : lateA.promise)
      : b.promise,
  })
  const open = compileHandler('openGoalCard', env)
  const close = compileHandler('closeGoalCard', env)
  const reset = compileHandler('resetGoalEditorContext', env)

  const first = open()
  assert.equal(env.state.goalOpen, true)
  close()
  closedA.resolve({ ok: true, card: { question: 'stale A' }, layers: [], goal: 'A goal' })
  await first
  assert.notEqual(env.state.goalDraft.card.question, 'stale A', 'closed editor must ignore its late response')
  assert.equal(env.state.goalBusy, false)

  // Start a second A request, then navigate through the empty hub to B before
  // the A response arrives. The old A response must not hydrate B.
  const secondA = open()
  env.currentRootRef.current = ''
  // 动作入口会话属于旧项目：切项目时必须清掉聚焦与标签，避免恢复出旧项目的讨论。
  env.state.sessionFocus = 'action:goal-discussion'
  env.state.actionSessionLabels = { 'goal-discussion': '研究目标讨论' }
  env.actionSessionsRef.current.set('action:goal-discussion', { label: '研究目标讨论' })
  env.nodeLineageRef.current['module:M10'] = 'A 的旧主支谱系'
  env.lineageFingerprintRef.current['branch:M10/B10-01'] = 'fp-a'
  reset()
  assert.equal(env.state.sessionFocus, '', '切换项目必须清空动作入口会话聚焦')
  assert.deepEqual(env.state.actionSessionLabels, {}, '切换项目必须清空动作入口标签')
  assert.equal(env.actionSessionsRef.current.size, 0, '切换项目必须清空动作入口上下文缓存')
  assert.deepEqual(env.nodeLineageRef.current, {}, '切换项目必须清空递归谱系缓存（否则会把旧项目上下文注入新项目）')
  assert.deepEqual(env.lineageFingerprintRef.current, {}, '切换项目必须清空谱系指纹（否则新项目首次注入被当成未变化）')
  env.currentRootRef.current = 'B'
  const openB = compileHandler('openGoalCard', { ...env, rootPath: 'B' })
  const secondB = openB()
  lateA.resolve({ ok: true, card: { question: 'late A after hub' }, layers: [], goal: 'late A' })
  await flush()
  assert.notEqual(env.state.goalDraft.card.question, 'late A after hub')
  b.resolve({ ok: true, card: { question: 'fresh B' }, layers: [], goal: 'B goal' })
  await Promise.all([secondA, secondB])
  assert.equal(env.state.goalDraft.card.question, 'fresh B', 'B response should win after A→hub→B')
  assert.equal(env.state.goalMeta.goal, 'B goal')
}

async function testSaveIsolationAndNewerDraft() {
  const save = deferred()
  const env = baseEnv({ rootPath: 'B' })
  env.currentRootRef.current = 'B'
  env.goalDraftRef.current = {
    project: 'A',
    draft: { card: { question: 'A draft' }, layers: [] },
    dirty: true,
  }
  let postCount = 0
  env.postGoalCard = async () => {
    postCount += 1
    return save.promise
  }
  const saveHandler = compileHandler('saveGoalCard', env)
  await saveHandler({ syncGoal: true })
  assert.equal(postCount, 0, 'a draft from A must not POST while B is active')
  assert.match(env.state.error, /不匹配/)

  const post = deferred()
  const d1 = { card: { question: 'B v1' }, layers: [] }
  const d2 = { card: { question: 'B v2' }, layers: [] }
  env.goalDraftRef.current = { project: 'B', draft: d1, dirty: true }
  env.goalDraftCacheRef.current.set('b', env.goalDraftRef.current)
  env.postGoalCard = async () => post.promise
  const saving = compileHandler('saveGoalCard', env)({ syncGoal: false, toast: false })
  env.goalDraftRef.current = { project: 'B', draft: d2, dirty: true }
  env.goalDraftCacheRef.current.set('b', env.goalDraftRef.current)
  post.resolve({ ok: true, goal: 'saved v1', goalSynced: false, missing: [], falsifiable: true })
  await saving
  assert.equal(env.goalDraftRef.current.draft, d2, 'save completion must not replace a newer edit')
  assert.equal(env.goalDraftRef.current.dirty, true, 'newer edit must remain dirty')
  assert.equal(env.goalDraftCacheRef.current.get('b').draft, d2)
}

async function testLatestGoalDraftLoadedGuard() {
  const draft = { card: { question: 'dirty but not loaded' }, layers: [] }
  let goalPosts = 0
  let planPosts = 0
  const env = baseEnv({
    rootPath: 'B',
    currentRootRef: { current: 'B' },
    goalMeta: { goal: 'old persisted goal', missing: [], falsifiable: true, loaded: false },
    goalDraftRef: { current: { project: 'B', draft, dirty: true } },
    postGoalCard: async () => {
      goalPosts += 1
      return { ok: true, goal: 'must not save' }
    },
    postMainlinePlan: async () => {
      planPosts += 1
      return { ok: true, run: { id: 'must-not-start' } }
    },
    mainlineRequestRef: { current: null },
    mainlinePlan: null,
  })
  const saveLatest = compileHandler('saveLatestGoalDraft', env)
  const direct = await saveLatest('B')
  assert.equal(direct.ok, false, 'dirty draft without loaded goal metadata must not report save success')
  assert.equal(goalPosts, 0, 'unloaded dirty draft must not be POSTed as if current')

  env.saveLatestGoalDraft = saveLatest
  const runPlan = compileHandler('runMainlinePlan', env)
  await runPlan({ target: 'B', feedback: '', previous: null })
  assert.equal(planPosts, 0, 'mainline planning must not proceed with an unloaded dirty goal')
  assert.match(env.state.mainlinePlan.error, /目标|加载|保存|loaded|未/, 'planning should expose the blocked draft state')
}

const loaderSpecs = [
  ['loadResults', 'fetchResults', 'setResults', 'setResultsError', 'setResultsLoading', 'results'],
  ['loadContent', 'fetchContent', 'setContent', 'setContentError', 'setContentLoading', 'content'],
  ['loadFishbone', 'fetchFishbone', 'setFishbone', 'setFishboneError', 'setFishboneLoading', 'fishbone'],
  ['loadLeaderLog', 'fetchLeaderLog', 'setLeaderLog', 'setLeaderLogError', 'setLeaderLogLoading', 'leaderLog'],
]

async function testLoaderSpec(spec) {
  const [name, fetchName, setDataName, setErrorName, setLoadingName, stateKey] = spec
  const first = deferred()
  const second = deferred()
  let call = 0
  const env = baseEnv({
    [fetchName]: (target) => target === 'A' ? (++call === 1 ? first.promise : second.promise) : second.promise,
  })
  env.currentRootRef.current = 'A'
  const handler = compileHandler(name, env)
  const p1 = handler('A')
  const p2 = handler('A')
  first.resolve({ ok: true, value: 'stale A' })
  await flush()
  assert.equal(env.state[`${stateKey}Loading`], true, `${name}: stale finally must not clear newer loading`)
  second.resolve({ ok: true, value: 'fresh A' })
  await Promise.all([p1, p2])
  assert.equal(env.state[stateKey].value, 'fresh A', `${name}: latest same-project response must win`)
  assert.equal(env.state[`${stateKey}Loading`], false, `${name}: latest response owns loading=false`)

  const crossA = deferred()
  const crossB = deferred()
  env[fetchName] = (target) => target === 'A' ? crossA.promise : crossB.promise
  env.currentRootRef.current = 'A'
  const crossHandler = compileHandler(name, env)
  const old = crossHandler('A')
  env.currentRootRef.current = 'B'
  const fresh = crossHandler('B')
  crossA.resolve({ ok: true, value: 'late A' })
  await flush()
  assert.equal(env.state[`${stateKey}Loading`], true, `${name}: late A must not finish B loading`) 
  crossB.resolve({ ok: true, value: 'fresh B' })
  await Promise.all([old, fresh])
  assert.equal(env.state[stateKey].value, 'fresh B', `${name}: cross-project late response must be ignored`)
  assert.equal(env.state[`${stateKey}Loading`], false)
}

async function testZoteroOrdering() {
  const first = deferred()
  const second = deferred()
  let call = 0
  const env = baseEnv({
    fetchZotero: (target) => target === 'A' ? (++call === 1 ? first.promise : second.promise) : second.promise,
  })
  env.currentRootRef.current = 'A'
  const load = compileHandler('loadZotero', env)
  const p1 = load('A', 'r1', '', false)
  const p2 = load('A', 'r2', '', false)
  first.resolve({ ok: true, value: 'stale A' })
  await flush()
  assert.equal(env.state.zoteroLoading, true)
  second.resolve({ ok: true, value: 'fresh A' })
  await Promise.all([p1, p2])
  assert.equal(env.state.zoteroData.value, 'fresh A')
  assert.equal(env.state.zoteroLoading, false)

  const crossA = deferred()
  const crossB = deferred()
  env.fetchZotero = (target) => target === 'A' ? crossA.promise : crossB.promise
  env.currentRootRef.current = 'A'
  const loadCross = compileHandler('loadZotero', env)
  const old = loadCross('A', 'r1', '', false)
  env.currentRootRef.current = 'B'
  const fresh = loadCross('B', 'r2', '', false)
  crossA.resolve({ ok: true, value: 'late A' })
  await flush()
  assert.equal(env.state.zoteroLoading, true)
  crossB.resolve({ ok: true, value: 'fresh B' })
  await Promise.all([old, fresh])
  assert.equal(env.state.zoteroData.value, 'fresh B')
  assert.equal(env.state.zoteroLoading, false)
}

async function testNativeDiscussionStaleContext() {
  const goalSession = deferred()
  const goalActions = []
  const goalEnv = baseEnv({
    rootPath: 'A',
    currentRootRef: { current: 'A' },
    projectContextVersion: { current: 0 },
    goalMeta: { project: 'A', goal: 'A goal', missing: [], falsifiable: true, loaded: true },
    goalDraft: { card: { question: 'A question', title: 'A draft' }, layers: [] },
    fishbone: { head: { title: 'A project' } },
    server: { project: { title: 'A project' } },
    buildGoalDiscussionPrompt: () => 'A prompt',
    openActionSession: async (actionId) => {
      goalActions.push(actionId)
      return goalSession.promise
    },
  })
  const startGoal = compileHandler('startGoalDiscussion', goalEnv)
  const goalRun = startGoal()
  goalEnv.currentRootRef.current = 'B'
  goalEnv.projectContextVersion.current += 1
  goalEnv.currentRootRef.current = 'A'
  goalEnv.projectContextVersion.current += 1
  goalSession.resolve('session-A')
  await goalRun
  assert.equal(goalEnv.state.toast, '', 'stale goal discussion must not toast after A→B→A')
  assert.equal(goalEnv.state.fileModal, null, 'stale goal discussion must not fall back to a file prompt')
  assert.deepEqual(goalActions, ['goal-discussion'], '研究目标讨论必须使用自己的 action 会话键')

  const mainlineSession = deferred()
  const mainlineActions = []
  let fallbackCount = 0
  const mainlineEnv = baseEnv({
    rootPath: 'A',
    currentRootRef: { current: 'A' },
    projectContextVersion: { current: 0 },
    goalMeta: { project: 'A', goal: 'A goal', missing: [], falsifiable: true, loaded: true },
    goalDraft: { card: { question: 'A question', title: 'A draft' }, layers: [] },
    fishbone: { head: { title: 'A project' } },
    server: { project: { title: 'A project' } },
    conversationNode: { id: 'goal' },
    hostService: {},
    canStartChat: true,
    buildMainlineDiscussionPrompt: () => 'A mainline prompt',
    getKnownModules: () => [],
    getKnownBranches: () => [],
    openActionSession: async (actionId) => {
      mainlineActions.push(actionId)
      return mainlineSession.promise
    },
    openMainlinePlan: () => { fallbackCount += 1 },
  })
  const startMainline = compileHandler('startMainlineNativeDiscussion', mainlineEnv)
  const mainlineRun = startMainline()
  mainlineEnv.currentRootRef.current = 'B'
  mainlineEnv.projectContextVersion.current += 1
  mainlineEnv.currentRootRef.current = 'A'
  mainlineEnv.projectContextVersion.current += 1
  mainlineSession.resolve('session-A')
  await mainlineRun
  assert.equal(mainlineEnv.state.toast, '', 'stale mainline discussion must not toast after A→B→A')
  assert.equal(fallbackCount, 0, 'stale mainline discussion must not open fallback planning')
  assert.deepEqual(mainlineActions, ['mainline-plan'], 'AI 主线讨论必须使用自己的 action 会话键')
}

async function testOpenSessionContextRaces() {
  const oldGet = deferred()
  const freshGet = deferred()
  const events = []
  let activeSession = ''
  const hostService = {
    ctx: {
      sessions: {
        list: { getSnapshot: () => ({ byId: { 'old-A': {}, 'new-A': {} } }) },
      },
    },
    commit: async (mutate) => mutate({ sessionBindings: {}, recentSessions: {} }),
    showSession: async (sessionId) => {
      events.push(['show', sessionId])
      activeSession = sessionId
    },
    currentSession: () => activeSession,
  }
  let getCalls = 0
  const boundEnv = baseEnv({
    rootPath: 'A',
    currentRootRef: { current: 'A' },
    projectContextVersion: { current: 0 },
    switchingSessionFor: { current: null },
    hostService,
    getWorkbenchId: () => 'workbench-test',
    refreshHostSession: () => events.push(['refresh']),
    injectTextToComposer: (text, sessionId) => {
      events.push(['inject', sessionId, text])
      return true
    },
    discoverSessionCreator: () => [],
    postRibOp: async (request) => {
      events.push(['rib', request.op, request.key, request.sessionId])
      if (request.op === 'session-get') return (++getCalls === 1 ? oldGet.promise : freshGet.promise)
      throw new Error(`unexpected rib operation: ${request.op}`)
    },
  })
  const openBound = compileHandler('openSessionForNode', boundEnv)
  const old = openBound('goal', { label: '目标', alwaysInject: true, contextText: 'old A context' })
  boundEnv.currentRootRef.current = 'B'
  boundEnv.projectContextVersion.current += 1
  boundEnv.currentRootRef.current = 'A'
  boundEnv.projectContextVersion.current += 1
  const fresh = openBound('goal', { label: '目标', alwaysInject: true, contextText: 'fresh A context' })
  oldGet.resolve({ ok: true, sessionId: 'old-A' })
  await old
  assert.equal(boundEnv.state.toast, '', 'stale bound session-get must not toast')
  assert.equal(events.some((event) => event[1] === 'old-A'), false, 'stale bound response must not reveal/bind/inject old session')
  freshGet.resolve({ ok: true, sessionId: 'new-A' })
  const freshResult = await fresh
  assert.equal(freshResult, 'new-A', 'new generation should continue after old finally')
  assert.equal(events.some((event) => event[0] === 'show' && event[1] === 'new-A'), true)
  assert.equal(events.some((event) => event[0] === 'inject' && event[1] === 'new-A'), true)

  const unboundGet = deferred()
  const unboundEvents = []
  let createCalls = 0
  const unboundEnv = baseEnv({
    rootPath: 'A',
    currentRootRef: { current: 'A' },
    projectContextVersion: { current: 0 },
    switchingSessionFor: { current: null },
    hostService: {
      ensureSession: async () => {
        createCalls += 1
        return { id: 'created-old' }
      },
    },
    refreshHostSession: () => unboundEvents.push('refresh'),
    injectTextToComposer: () => {
      unboundEvents.push('inject')
      return true
    },
    discoverSessionCreator: () => [],
    postRibOp: async (request) => {
      unboundEvents.push([request.op, request.key, request.sessionId])
      return unboundGet.promise
    },
  })
  const openUnbound = compileHandler('openSessionForNode', unboundEnv)
  const unbound = openUnbound('goal', { label: '目标', alwaysInject: true, contextText: 'stale context' })
  unboundEnv.currentRootRef.current = 'B'
  unboundEnv.projectContextVersion.current += 1
  unboundGet.resolve({ ok: false })
  await unbound
  assert.equal(createCalls, 0, 'stale unbound response must not create a session')
  assert.deepEqual(unboundEvents, [['session-get', 'goal', undefined]], 'stale unbound response must stop before bind/reveal/inject')
  assert.equal(unboundEnv.state.toast, '', 'stale unbound response must not toast')

  const normalGet = deferred()
  const legacyGet = deferred()
  const legacyEvents = []
  const legacyEnv = baseEnv({
    rootPath: 'A',
    currentRootRef: { current: 'A' },
    projectContextVersion: { current: 0 },
    switchingSessionFor: { current: null },
    hostService: {},
    injectTextToComposer: () => {
      legacyEvents.push('inject')
      return true
    },
    discoverSessionCreator: () => [],
    postRibOp: async (request) => {
      legacyEvents.push([request.op, request.key, request.sessionId])
      if (request.op !== 'session-get') throw new Error(`unexpected operation ${request.op}`)
      return request.key === 'branch:module/rib' ? normalGet.promise : legacyGet.promise
    },
  })
  const openLegacy = compileHandler('openSessionForNode', legacyEnv)
  const legacy = openLegacy('branch:module/rib', { label: '分支', alwaysInject: true, contextText: 'legacy context' })
  normalGet.resolve({ ok: false })
  await flush()
  legacyEnv.currentRootRef.current = 'B'
  legacyEnv.projectContextVersion.current += 1
  legacyGet.resolve({ ok: true, sessionId: 'legacy-old' })
  await legacy
  assert.deepEqual(legacyEvents, [
    ['session-get', 'branch:module/rib', undefined],
    ['session-get', 'branch:rib', undefined],
  ], 'stale legacy response must stop before migration bind/reveal/inject')
  assert.equal(legacyEnv.state.toast, '', 'stale legacy response must not toast')
}

async function testMainlinePromptIsolation() {
  const prompts = []
  const env = baseEnv({
    rootPath: 'B',
    currentRootRef: { current: 'B' },
    goalMeta: { goal: 'A private goal', missing: [], falsifiable: true, loaded: true },
    goalDraft: { card: { question: 'A stale question' }, layers: [] },
    conversationNode: { id: 'goal' },
    hostService: {},
    canStartChat: true,
    busy: '',
    goalBusy: false,
    fishbone: { head: { title: 'B project' } },
    server: { project: { title: 'B project', goal: 'B server goal' } },
    getKnownModules: () => [],
    getKnownBranches: () => [],
    buildMainlineDiscussionPrompt: (value) => {
      prompts.push(value)
      return JSON.stringify(value)
    },
    openActionSession: async (_actionId, options) => options,
    openMainlinePlan: noOp,
  })
  const start = compileHandler('startMainlineNativeDiscussion', env)
  await start()
  assert.equal(prompts.length, 1)
  assert.notEqual(prompts[0].goal, 'A private goal', 'mainline prompt must not use another project goal')
  assert.notEqual(prompts[0].goal, 'A stale question')
}

await testProjectRootIdentityBoundaries()
await testGoalOpenCloseAndProjectSwitch()
await testSaveIsolationAndNewerDraft()
await testLatestGoalDraftLoadedGuard()
for (const spec of loaderSpecs) await testLoaderSpec(spec)
await testZoteroOrdering()
await testNativeDiscussionStaleContext()
await testOpenSessionContextRaces()
await testMainlinePromptIsolation()

console.log('verify-project-isolation: production handler race/isolation checks passed')
