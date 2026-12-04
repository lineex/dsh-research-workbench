#!/usr/bin/env node
/** Focused UI regressions for goal-card mounting and pending-result actions. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { renderFishboneView } from '../src/views/FishboneView.js'
import { renderResultsView } from '../src/views/ResultsView.js'
import {
  clearSavedGoalDraft,
  goalDraftBelongsToProject,
  normalizeProjectRootIdentity,
  pendingGoalDraft,
  projectRootIdentityChanged,
  selectGoalDraftForProject,
  storeGoalDraft,
} from '../src/core/goal-drafts.js'
import { createRequestGeneration } from '../src/core/request-generation.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const panelSource = fs.readFileSync(path.join(here, '..', 'src', 'WorkbenchPanel.js'), 'utf8')
assert.notEqual(normalizeProjectRootIdentity('/data/StudyA'), normalizeProjectRootIdentity('/data/studya'), 'POSIX project roots are case-sensitive')
assert.equal(normalizeProjectRootIdentity('C:\\Research\\StudyA'), normalizeProjectRootIdentity('c:/research/studya'), 'Windows drive paths are case-insensitive')
assert.equal(normalizeProjectRootIdentity('C:'), normalizeProjectRootIdentity('c:'), 'Windows bare drive roots are case-insensitive')
assert.equal(normalizeProjectRootIdentity('\\\\Server\\Share\\StudyA'), normalizeProjectRootIdentity('\\\\server\\share\\studya'), 'Windows UNC paths are case-insensitive')
assert.notEqual(normalizeProjectRootIdentity('//server/share/StudyA'), normalizeProjectRootIdentity('//server/share/studya'), 'POSIX double-slash roots remain case-sensitive')

function h(type, props, ...children) {
  return {
    type,
    props: props || {},
    children: children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false),
  }
}

function walk(node, visitor) {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visitor)
    return
  }
  if (!node || typeof node !== 'object') return
  visitor(node)
  if (node.children) walk(node.children, visitor)
}

function findNode(root, predicate) {
  let found = null
  walk(root, (node) => {
    if (!found && predicate(node)) found = node
  })
  return found
}

// The Workbench must pass the stateful editor into the rendered fishbone stage,
// not merely create a detached React element.
assert.match(panelSource, /const goalCardNode = goalOpen[\s\S]*?const fishboneCommonProps = \{\s*goalCardNode,/, 'WorkbenchPanel should pass the open editor node into FishboneView')
assert.match(panelSource, /projectRootIdentityChanged\(previousRoot, nextRoot\)[\s\S]*?resetGoalEditorContext\(\)/, 'every identity transition, including an empty-root transition, should reset project UI context')
assert.match(panelSource, /goalCardRequestGate\.current\.begin\(\)[\s\S]*?goalCardRequestGate\.current\.isCurrent\(requestId\)/, 'goal-card loads should reject stale request generations')
assert.match(panelSource, /goalDraftBelongsToProject\(entry, target\)[\s\S]*?postGoalCard\(/, 'saving should verify draft ownership before POST')
assert.match(panelSource, /currentGoalMeta = goalDraftBelongsToProject\(\{ project: goalMeta\.project \}, target\)/, 'mainline prompt metadata should be scoped to its project')
assert.match(panelSource, /goalDraftRef\.current = \{ project: '', draft: \{ card: \{\}, layers: \[\] \}, dirty: false \}/, 'project reset should clear rendered goal state without clearing the per-project cache')

let editorOpened = false
const fishboneProps = {
  mode: 'stage',
  fishbone: {
    head: { title: 'Example', goal: 'Test a falsifiable research question' },
    spine: [],
    ribs: [],
    totals: {},
  },
  onOpenGoalCard: () => { editorOpened = true },
}
const initialStage = renderFishboneView(h, fishboneProps)
const goalTile = findNode(initialStage, (node) => node.props && node.props.className === 'rdw-goal-card')
assert.ok(goalTile && typeof goalTile.props.onClick === 'function', 'goal tile should have an interactive open handler')
assert.equal(findNode(initialStage, (node) => node.props && node.props.className === 'rdw-goal-editor-pane'), null, 'editor should be closed before the goal click')
goalTile.props.onClick()
assert.equal(editorOpened, true, 'clicking the goal tile should open the goal editor')
const goalEditor = h('div', { className: 'rdw-goal-card-view' }, 'goal editor')
const openedStage = renderFishboneView(h, Object.assign({}, fishboneProps, { goalCardNode: goalEditor }))
const goalPane = findNode(openedStage, (node) => node.props && node.props.className === 'rdw-pane-middle rdw-pane-focus rdw-goal-editor-pane')
assert.ok(goalPane, 'open editor should replace the visible middle-pane conversation area')
assert.ok(findNode(goalPane, (node) => node === goalEditor), 'goal editor node should be mounted inside the middle pane')
const goalRightPane = findNode(openedStage, (node) => node.props && node.props.className === 'rdw-pane right rdw-goal-context-pane')
assert.ok(goalRightPane, 'goal editing should show contextual help rather than the branch result inspector')
assert.equal(findNode(goalRightPane, (node) => node.type === 'button'), null, 'goal edit mode must not expose branch merge actions')

// The goal editor is a view over the panel-owned draft. Closing/reopening must
// preserve unsaved text for this project, while a successful save clears only
// the exact version that was persisted (not a newer edit made in flight).
const goalDraftCache = new Map()
const projectDraft = { project: 'C:/project-a', draft: { card: { question: 'draft question' }, layers: [] }, dirty: true }
storeGoalDraft(goalDraftCache, projectDraft)
assert.equal(pendingGoalDraft(goalDraftCache, 'C:/project-a'), projectDraft, 'dirty draft should be available when editor reopens')
assert.equal(pendingGoalDraft(goalDraftCache, 'C:/project-b'), null, 'draft cache must be scoped to its project')
const newerDraft = { card: { question: 'newer edit' }, layers: [] }
storeGoalDraft(goalDraftCache, { ...projectDraft, draft: newerDraft })
assert.equal(clearSavedGoalDraft(goalDraftCache, 'C:/project-a', projectDraft.draft), false, 'saving an older snapshot must not clear newer edits')
assert.equal(pendingGoalDraft(goalDraftCache, 'C:/project-a').draft, newerDraft, 'newer edit remains cached')
assert.equal(clearSavedGoalDraft(goalDraftCache, 'C:/project-a', newerDraft), true, 'saved current draft should clear from cache')
assert.equal(pendingGoalDraft(goalDraftCache, 'C:/project-a'), null, 'saved draft is no longer pending')

assert.equal(normalizeProjectRootIdentity(' C:\\Research\\Project-A\\ '), 'c:/research/project-a', 'project identities should normalize case, separators, whitespace, and trailing slashes')
assert.equal(projectRootIdentityChanged('C:/Project-A/', 'c:\\project-a'), false, 'canonical equivalent roots should retain the same identity')
assert.equal(projectRootIdentityChanged('', 'C:/Project-A'), true, 'empty-root to project transition must be detected')
const slashCache = new Map()
const slashDraft = { project: 'C:\\Research\\Project-A\\', draft: { card: { question: 'preserve me' }, layers: [] }, dirty: true }
storeGoalDraft(slashCache, slashDraft)
assert.equal(pendingGoalDraft(slashCache, 'c:/research/project-a'), slashDraft, 'normalized cache keys should restore drafts across equivalent root spellings')
assert.equal(clearSavedGoalDraft(slashCache, 'c:/research/project-a/', slashDraft.draft), true, 'save completion should clear the normalized cache key')
assert.equal(goalDraftBelongsToProject({ project: 'C:/project-a/' }, 'c:\\PROJECT-A'), true, 'draft ownership should use canonical project identity')
const remoteDraft = { card: { question: 'server snapshot' }, layers: [] }
const oldCapturedDraft = { project: 'C:/project-a', draft: { card: { question: 'old captured draft' }, layers: [] }, dirty: true }
const newerLiveDraft = { project: 'C:/project-a', draft: { card: { question: 'new edit' }, layers: [] }, dirty: true }
assert.equal(selectGoalDraftForProject(null, oldCapturedDraft, remoteDraft, 'C:/project-a').draft.card.question, 'old captured draft', 'live unsaved draft should beat remote data')
assert.equal(selectGoalDraftForProject(null, { ...newerLiveDraft, project: 'C:/project-b' }, remoteDraft, 'C:/project-a').draft, remoteDraft, 'another project live draft must never leak into this project')
assert.equal(selectGoalDraftForProject(null, null, remoteDraft, 'C:/project-a').draft, remoteDraft, 'without a live or cached draft, the latest server snapshot wins rather than stale captured state')

// A deferred response from an earlier open must not apply after close/reopen.
const requestGate = createRequestGeneration()
const staleRequest = requestGate.begin()
let releaseStaleResponse
const staleResponse = new Promise((resolve) => { releaseStaleResponse = resolve })
const appliedResponses = []
const applyStale = async () => {
  const result = await staleResponse
  if (requestGate.isCurrent(staleRequest)) appliedResponses.push(result)
}
const staleApplyPromise = applyStale()
requestGate.invalidate()
requestGate.begin()
releaseStaleResponse('old response')
await staleApplyPromise
assert.deepEqual(appliedResponses, [], 'deferred response after close/reopen should be discarded')

const handoffPath = 'modules/M10/handoffs/HANDOFF-analysis-v1.md'
let selectedPath = ''
let actionPayload = null
const resultsTree = renderResultsView(h, {
  project: { exists: true, title: 'Example', accepted: [] },
  resultsAvailable: true,
  results: {
    ok: true,
    attention: [],
    pending: [{ path: handoffPath, module: 'M10', stream: 'analysis', version: 1, question: 'Does the result hold?' }],
    results: [],
    modules: [],
    counts: {},
  },
  detail: null,
  onSelect: (selected) => { selectedPath = selected },
  onAction: (payload) => { actionPayload = payload },
})
const reviewButton = findNode(resultsTree, (node) => node.type === 'button' && node.children.includes('逐项审阅'))
assert.ok(reviewButton && typeof reviewButton.props.onClick === 'function', 'pending item should expose the individual review action')
reviewButton.props.onClick()
assert.equal(selectedPath, handoffPath, 'individual review should request that handoff from the caller')
assert.equal(findNode(resultsTree, (node) => node.type === 'button' && node.children.includes('接受')), null, 'no decision control should appear before the caller loads a handoff detail')

// Simulate the caller updating detail state after the selection callback and
// rendering again, matching the actual select -> fetch -> detail -> action flow.
const reviewedTree = renderResultsView(h, {
  project: { exists: true, title: 'Example', accepted: [] },
  resultsAvailable: true,
  results: {
    ok: true,
    attention: [],
    pending: [{ path: handoffPath, module: 'M10', stream: 'analysis', version: 1, question: 'Does the result hold?' }],
    results: [],
    modules: [],
    counts: {},
  },
  detail: selectedPath === handoffPath ? { path: handoffPath, data: { frontmatter: { status: 'PROVISIONAL' }, body: 'Result body' } } : null,
  onSelect: (selected) => { selectedPath = selected },
  onAction: (payload) => { actionPayload = payload },
})
const acceptButton = findNode(reviewedTree, (node) => node.type === 'button' && node.children.includes('接受'))
assert.ok(acceptButton && typeof acceptButton.props.onClick === 'function', 'loaded PROVISIONAL detail should expose accept for an explicit caller decision')
acceptButton.props.onClick()
assert.deepEqual(actionPayload, { action: 'accept', handoff: handoffPath }, 'detail action should reach the caller for explicit handling')

console.log('UI regression checks passed: goal editor context and drafts; pending review selection and action forwarding.')
