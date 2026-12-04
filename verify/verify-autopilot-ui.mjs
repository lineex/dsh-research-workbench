#!/usr/bin/env node
/** Regression checks for bridge completion recovery and goal-selection actions. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { renderFishboneView } from '../src/views/FishboneView.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const panelSource = fs.readFileSync(path.join(here, '..', 'src', 'WorkbenchPanel.js'), 'utf8')

function h(type, props, ...children) {
  return { type, props: props || {}, children: children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false) }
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

// Execute the production runBridge closure with injected side effects so the
// regression test covers actual status handling rather than a reimplementation.
const functionStart = panelSource.indexOf('const runBridge = async (action, extra) => {')
const functionEnd = panelSource.indexOf('\n\n    const publishProject', functionStart)
assert.ok(functionStart >= 0 && functionEnd > functionStart, 'runBridge source should be extractable for focused testing')
const bridgeExpression = panelSource.slice(functionStart, functionEnd).trim().replace(/^const runBridge = /, '')
const dependencies = [
  'rootPath', 'setError', 'setBusy', 'postBridge', 'alive', 'hostMessage', 'setRun',
  'settleRun', 'refreshStateAndData', 'loadRuns', 'networkMessage',
]
const createBridgeRunner = new Function(...dependencies, `return (${bridgeExpression})`)

async function runBridgeCase(settledRun, initialRun = { id: 'run-123', status: 'running' }) {
  const calls = { errors: [], busy: [], runs: [], refreshes: [], loadedRuns: 0, ticks: [] }
  const runner = createBridgeRunner(
    '/project',
    (message) => calls.errors.push(message),
    (value) => calls.busy.push(value),
    async () => ({ ok: true, run: initialRun }),
    { current: true },
    (payload) => payload && payload.message ? payload.message : '',
    (run) => calls.runs.push(run),
    async (id, onTick) => {
      calls.pollId = id
      onTick({ id, status: 'running', stdout: 'tick' })
      return settledRun
    },
    async (target) => calls.refreshes.push(target),
    async () => { calls.loadedRuns += 1 },
    (problem) => String(problem),
  )
  const result = await runner('publish')
  return { result, calls }
}

const success = await runBridgeCase({ id: 'run-123', status: 'succeeded' })
assert.equal(success.result.ok, true, 'only a succeeded bridge run should return ok=true')
assert.equal(success.calls.runs[0].id, 'run-123', 'the initial run identity must be stored before polling')
assert.equal(success.calls.pollId, 'run-123', 'polling should use the initial run id')
assert.equal(success.calls.runs.at(-1).status, 'succeeded', 'terminal success should replace the running record')
assert.deepEqual(success.calls.refreshes, ['/project'], 'completed bridge run should refresh project data')
assert.equal(success.calls.loadedRuns, 1, 'completed bridge run should refresh run history')

const failed = await runBridgeCase({ id: 'run-123', status: 'failed', stderr: 'remote rejected' })
assert.equal(failed.result.ok, false, 'failed bridge run must not return success')
assert.match(failed.calls.errors.at(-1), /网络操作失败.*remote rejected/, 'failed run should surface its error')

const timedOut = await runBridgeCase({ id: 'run-123', status: 'running' })
assert.equal(timedOut.result.ok, false, 'a still-running bridge run must not return success')
assert.equal(timedOut.result.run.id, 'run-123', 'running run identity should be returned for recovery')
assert.match(timedOut.calls.errors.at(-1), /结果尚未确认.*run-123.*检查运行记录/, 'running result should tell the researcher where to recover')

const lostPoll = await runBridgeCase(null)
assert.equal(lostPoll.result.ok, false, 'a failed poll must not return success')
assert.equal(lostPoll.result.run.id, 'run-123', 'poll failure should retain the first run id')
assert.match(lostPoll.calls.errors.at(-1), /结果尚未确认.*run-123.*检查运行记录/, 'poll failure should show the recovery instruction')

const noRun = await runBridgeCase(null, null)
assert.equal(noRun.result.ok, false, 'an accepted bridge response without a run cannot be reported as completed')
assert.match(noRun.calls.errors.at(-1), /结果尚未确认.*检查运行记录/, 'missing run should remain explicitly unconfirmed')
assert.match(panelSource, /if \(result && result\.ok\) setToast\('已发布到项目网络'\)/, 'publish success toast must remain gated on the runBridge success result')

// The selected goal is not a branch: its three-pane right inspector must not
// show a dead graft CTA. A real branch continues to provide that CTA.
const targetProps = {
  mode: 'stage',
  fishbone: { head: { title: 'Example', goal: 'A test goal' }, spine: [], ribs: [], totals: {} },
  selectedModule: '__goal__',
}
const goalStage = renderFishboneView(h, targetProps)
assert.equal(findNode(goalStage, (node) => node.type === 'button' && node.children.includes('审核与合并设计')), null, 'goal selection must hide the branch-only review/graft CTA')

const branchStage = renderFishboneView(h, {
  mode: 'stage',
  fishbone: {
    head: { title: 'Example', goal: 'A test goal' },
    spine: [{ id: 'M10', name: 'Analysis' }],
    ribs: [{ id: 'B10-01', module: 'M10', name: 'Evidence review', status: 'PROVISIONAL' }],
    totals: {},
  },
  selectedModule: 'M10',
  selectedRib: 'B10-01',
})
assert.ok(findNode(branchStage, (node) => node.type === 'button' && node.children.includes('审核与合并设计')), 'real branch selection should retain the review/graft CTA')

console.log('Autopilot UI regression checks passed: bridge run outcomes/recovery; goal selection hides branch merge action.')
