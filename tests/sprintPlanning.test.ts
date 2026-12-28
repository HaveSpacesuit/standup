import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import type { WorkItemPatch } from '../src/ado/workItemPatch.ts'

// sprintPlanning.ts imports its siblings without file extensions, so Vite loads it rather than Node directly.
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const {
  createMemberLookup,
  getCommitmentRate,
  getDefaultPlanningSprint,
  getFillCandidates,
  getPlanningSprints,
  getSprintPattern,
  getSprintSignal,
  getWorkloadStatus,
  measureCommitment,
  measureDeveloperHistory,
  planSprint,
  resolveItemDeveloper,
  suggestCommitmentFill,
  summarizeBaseline,
} = await server.ssrLoadModule('/src/features/standup/utils/sprintPlanning.ts')
const { describeHeadStart, selectScheduledItems } = await server.ssrLoadModule('/src/features/standup/components/sprintPlanningDisplay.ts')
const { commitBugsToSprint } = await server.ssrLoadModule('/src/features/standup/utils/sprintCommitmentWrites.ts')
const { projectCarryOver } = await server.ssrLoadModule('/src/features/standup/utils/sprintCarryOver.ts')
const { createHeadStartEstimator } = await server.ssrLoadModule('/src/features/standup/utils/sprintHeadStart.ts')
const { getSprintWindow, classifyRetrospectiveItem } = await server.ssrLoadModule('/src/features/standup/utils/sprintRetrospective.ts')

const ADA = { id: 'a', displayName: 'Ada', uniqueName: 'ada@example.com' }
const BO = { id: 'b', displayName: 'Bo', uniqueName: 'bo@example.com' }
const QA = { id: 'q', displayName: 'Quinn', uniqueName: 'quinn@example.com' }
const MEMBERS = [ADA, BO, QA]
const memberFor = createMemberLookup(MEMBERS)
const isTester = (member: unknown) => member === QA

/** A retrospective item with only what the planning model reads. */
function item(fields: Record<string, unknown>) {
  return { id: 1, title: 't', workItemType: 'Bug', state: 'Done', planned: true, outcome: 'completed', assignmentTrail: [], ...fields }
}

function sprint(name: string, startDate: string, finishDate: string, items: unknown[]) {
  return { sprint: { name, path: `Proj\\${name}`, startDate, finishDate }, kickoffAt: 0, closeAt: 0, items, unreadItemIds: [] }
}

test('measures the kickoff plan completed, counting weekend QA and leaving out work done before kickoff', () => {
  const commitment = measureCommitment([
    item({ plannedEffort: 8, outcome: 'completed' }),
    item({ plannedEffort: 5, outcome: 'carried-over', weekendDoneAt: 1 }),
    item({ plannedEffort: 7, outcome: 'carried-over' }),
    item({ plannedEffort: 3, outcome: 'already-done' }),
    item({ plannedEffort: 2, outcome: 'between-sprints' }),
    item({ outcome: 'completed' }),
    item({ planned: false, effort: 13, outcome: 'completed' }),
  ])
  assert.deepEqual(commitment, { committed: 20, completed: 13, formal: 8, weekend: 5, unestimated: 1 })

  const share = (completed: number, committed: number) => ({ committed, completed, formal: completed, weekend: 0, unestimated: 0 })
  assert.equal(getCommitmentRate([share(6, 10), share(0, 0), share(8, 10), share(9, 10)]), 0.8)
  assert.equal(getCommitmentRate([share(0, 0)]), null)
})

test('credits the newest team developer on the trail, never a tester', () => {
  assert.equal(resolveItemDeveloper({ assignmentTrail: [ADA, BO, QA] }, memberFor, isTester).member, BO)
  assert.equal(resolveItemDeveloper({ assignmentTrail: [{ displayName: 'Ada' }] }, memberFor, isTester).member, ADA)
  assert.deepEqual(resolveItemDeveloper({ assignmentTrail: [ADA, { displayName: 'Contractor' }] }, memberFor, isTester), { member: ADA, name: 'Ada' })
  assert.deepEqual(resolveItemDeveloper({ assignmentTrail: [{ displayName: 'Contractor' }, QA] }, memberFor, isTester), { name: 'Contractor' })
  assert.deepEqual(resolveItemDeveloper({ assignmentTrail: [QA] }, memberFor, isTester), {})
})

test("counts each developer's days worked and effort delivered from their first credited sprint", () => {
  const developerOf = (entry: { assignmentTrail: unknown[] }) => resolveItemDeveloper(entry, memberFor, isTester).member
  const histories = measureDeveloperHistory([
    {
      // Second sprint: Ada out one day on top of the team's day off.
      retrospective: sprint('Sprint 2', '2025-03-17', '2025-03-28', [
        item({ effort: 5, assignmentTrail: [ADA] }),
        item({ effort: 3, assignmentTrail: [BO, QA] }),
        item({ effort: 8, outcome: 'carried-over', weekendDoneAt: 1, assignmentTrail: [BO] }),
        item({ effort: 13, outcome: 'carried-over', assignmentTrail: [BO] }),
      ]),
      daysOff: { teamDays: ['2025-03-21'], members: [{ identity: ADA, days: ['2025-03-24'] }] },
    },
    {
      // First sprint: Bo has nothing credited, so his history starts in Sprint 2.
      retrospective: sprint('Sprint 1', '2025-03-03', '2025-03-14', [item({ effort: 20, assignmentTrail: [ADA] })]),
      daysOff: null,
    },
  ], [ADA, BO], developerOf)

  assert.deepEqual(histories.get(ADA), { daysWorked: 18, delivered: 25, sprints: 2 })
  assert.deepEqual(histories.get(BO), { daysWorked: 9, delivered: 11, sprints: 1 })
})

test('forecasts each developer from effort per day worked times their days in the planned sprint', () => {
  const plan = planSprint({
    developers: [ADA, BO],
    histories: new Map([[ADA, { daysWorked: 72, delivered: 408, sprints: 5 }]]),
    // Three weeks: 15 weekdays, less a team day and one of Ada's.
    sprint: { startDate: '2025-03-03', finishDate: '2025-03-21' },
    daysOff: { teamDays: ['2025-03-10'], members: [{ identity: ADA, days: ['2025-03-12'] }] },
    commitmentRate: 0.8,
    scheduled: [
      { id: 1, title: 'a', status: 'New', effort: 20, assignedTo: ADA },
      { id: 2, title: 'b', status: 'New', effort: 5, assignedTo: BO },
      { id: 3, title: 'c', status: 'New', effort: 3, assignedTo: QA },
      { id: 4, title: 'd', status: 'New' },
    ],
    memberFor,
  })

  const [ada, bo] = plan.rows
  assert.equal(ada.available, 13)
  assert.equal(ada.forecast.toFixed(2), '73.67')
  assert.equal(ada.allowance.toFixed(2), '58.93')
  assert.equal(bo.available, 14)
  assert.equal(bo.forecast, null, 'Bo has scheduled work but no history to forecast from')
  assert.equal(plan.goal, 58)
  assert.equal(plan.load, 28)
  assert.deepEqual(plan.otherItems.map((entry: { id: number }) => entry.id), [3, 4], "QA's and unassigned work count in the total but no developer's bar")
  assert.equal(plan.otherLoad, 3)
  assert.equal(plan.gap, 30)
  assert.equal(plan.unestimated, 1)
  assert.equal(plan.developerDays, 13)
  assert.equal(getWorkloadStatus(ada), 'room')
  assert.equal(getWorkloadStatus(bo), 'unknown')
  assert.equal(getWorkloadStatus({ available: 0, allowance: 0, load: 0 }), 'out')
  assert.equal(getWorkloadStatus({ available: 5, allowance: 10, load: 9.6 }), 'at')
  assert.equal(getWorkloadStatus({ available: 5, allowance: 10, load: 11 }), 'above')
})

const bug = (id: number, effort: number | undefined, extra: Record<string, unknown> = {}) =>
  ({ id, title: `Bug ${id}`, effort, sprint: { kind: 'backlog', label: 'Backlog' }, workItemUrl: '', ...extra })

const active = { ...sprint('Current', '2025-03-03', '2025-03-14', []).sprint, timeFrame: 'current' }
const upcoming = { ...sprint('Next', '2025-03-17', '2025-03-28', []).sprint, timeFrame: 'future' }
const projectionArgs = {
  source: { ...getSprintWindow(active), sprint: active, items: [item({ id: 3, planned: false, assignmentTrail: [BO, QA] })], unreadItemIds: [] },
  current: [
    { id: 1, effort: 200, state: 'Done', iterationPath: active.path },
    { id: 2, effort: 150, state: 'Active', iterationPath: active.path, assignedTo: ADA },
    { id: 3, effort: 120, state: 'Ready for testing', iterationPath: active.path, assignedTo: QA },
    { id: 4, effort: 30, state: 'New', iterationPath: active.path },
    { id: 5, effort: 240, state: 'New', iterationPath: upcoming.path, assignedTo: ADA },
    { id: 6, effort: 15, state: 'New', iterationPath: active.path, tags: ['hidden'] },
    { id: -1, kind: 'pull-request', effort: 1, state: 'New', iterationPath: active.path },
  ],
  members: MEMBERS, memberFor, isTester, testingStates: ['Ready for Testing'], tagRules: [{ id: 'hide', tag: 'hidden', action: 'unlisted' }],
  daysOff: null, baseline: [], now: new Date(2025, 2, 10),
}

test('80% projected leaves 100 points for carry-over without changing commitment or double-counting scheduled items', () => {
  const carryOver = projectCarryOver(projectionArgs)
  assert.equal(carryOver.projectedPercent, 80)
  assert.equal(carryOver.reserve, 100)
  assert.equal(carryOver.tentative, false)
  assert.equal(carryOver.byDeveloper.get(BO), 40, 'testing work follows the last developer')
  const args = {
    sprint: upcoming, developers: [ADA, BO], memberFor, commitmentRate: 0.8, daysOff: null, carryOver,
    histories: new Map([[ADA, { daysWorked: 10, delivered: 375 }], [BO, { daysWorked: 10, delivered: 125 }]]),
    scheduled: [projectionArgs.current[4]],
  }
  const plan = planSprint(args)
  assert.equal(plan.goal, 400)
  assert.equal(plan.load, 240)
  assert.equal(plan.flexible, 100)
  assert.equal(plan.gap, 60)
  assert.equal(getWorkloadStatus(plan.rows[0]), 'at')
  assert.equal(plan.rows[1].items.length, 0, 'projected work is not editable scheduled work')
  const fill = suggestCommitmentFill([bug(8, 61), bug(9, 60)], plan, { kind: 'balance' }, new Set(), memberFor)
  assert.equal(fill.used, 60)
  assert.equal(fill.picks[0].owner, BO)
  const excluded = planSprint({ ...args, excluded: new Set([BO]) })
  assert.equal(excluded.rows.length, 1)
  assert.equal(excluded.reserve, 100, 'excluded and unassigned work still count at team level')
  assert.equal(excluded.gap, -40)
  const early = projectCarryOver({ ...projectionArgs, now: new Date(2025, 2, 5), current: projectionArgs.current.slice(1) })
  assert.equal(early.tentative, true)
  assert.equal(planSprint({ ...args, carryOver: early }).gap, -140)
  const tooSoon = projectCarryOver({ ...projectionArgs, now: new Date(2025, 2, 3, 15) })
  assert.equal(tooSoon.status, 'unavailable')
  assert.equal(planSprint({ ...args, carryOver: tooSoon }).gap, 160)
  const off = projectCarryOver({ ...projectionArgs, daysOff: { teamDays: ['2025-03-12'], members: [] } })
  assert.equal(off.reserve, 140, 'a day off ahead reduces the current sprint projection')
})

function historicalSprint(month: string, start: number, carried: boolean) {
  const day = (offset: number) => `${month}-${String(start + offset).padStart(2, '0')}`
  const iteration = sprint(month, day(0), day(11), []).sprint
  const scope = {
    areaPath: 'Proj', workItemTypes: ['bug'], nextSprint: { ...upcoming, startDate: day(14) },
    statesByType: { bug: [{ name: 'Done', category: 'Completed' }] },
  }
  const rev = (offset: number, fields: Record<string, unknown>) => ({
    fields: Object.fromEntries(Object.entries({ ...fields, 'System.ChangedDate': `${day(offset)}T12:00:00` })
      .map(([name, newValue]) => [name, { newValue }])),
  })
  const created = (effort: number, state: string) => rev(-1, {
    'System.State': state, 'System.IterationPath': iteration.path, 'System.AreaPath': 'Proj',
    'System.WorkItemType': 'Bug', 'Microsoft.VSTS.Scheduling.Effort': effort,
  })
  const transfer = rev(11, { 'System.IterationPath': upcoming.path })
  const weekend = rev(12, { 'System.State': 'Done' })
  const items = [
    classifyRetrospectiveItem(1, [created(10, 'Active'), rev(3, { 'System.State': 'Done' })], iteration, scope),
    classifyRetrospectiveItem(2, [created(10, 'Active'), rev(9, { 'Microsoft.VSTS.Scheduling.Effort': 99 }), transfer, ...(carried ? [] : [weekend])], iteration, scope),
    classifyRetrospectiveItem(3, [created(20, 'Ready for testing'), transfer, ...(carried ? [weekend] : [])], iteration, scope),
    classifyRetrospectiveItem(4, [created(70, 'New'), rev(2, { 'System.IterationPath': upcoming.path })], iteration, scope),
  ]
  return { retrospective: { sprint: iteration, ...getSprintWindow(iteration), items, unreadItemIds: new Array<number>() }, daysOff: null }
}

test('replays the same weekday fraction, correcting by stage only after improvement on later sprints', () => {
  const first = historicalSprint('2024-12', 2, true)
  const second = historicalSprint('2025-01', 6, true)
  const third = historicalSprint('2025-02', 3, true)
  const baseline = [third, second, first]
  const args = {
    ...projectionArgs, baseline,
    current: projectionArgs.current.slice(0, 3).map((card, i) => ({ ...card, effort: [10, 10, 20][i] })),
  }
  const result = projectCarryOver(args)
  assert.equal(result.raw, 20)
  assert.equal(result.calibrated, true)
  assert.equal(result.reserve, 10, 'only active work carried over; weekend QA was done before kickoff')
  assert.equal(result.byDeveloper.get(ADA), 10)
  assert.equal(result.byDeveloper.has(BO), false)
  assert.deepEqual(result.checks.map(({ raw, adjusted, actual }: Record<string, number>) => [raw, adjusted, actual]), [
    [20, null, 10], [20, 10, 10], [20, 10, 10],
  ], 'neither the later estimate of 99 nor an already moved item changes the checkpoint')
  const reversed = projectCarryOver({ ...args, baseline: [first, historicalSprint('2025-01', 6, false), third] })
  assert.equal(reversed.checks[1].adjusted, 10, 'the second sprint cannot inform its own prediction')
  assert.equal(reversed.calibrated, false)
  assert.equal(reversed.reserve, 20)
  first.retrospective.unreadItemIds.push(1)
  assert.equal(projectCarryOver(args).calibrated, false, 'incomplete history cannot supply the second comparison')
})

const noDaysOff = { teamDays: [], members: [] }
const statesByType = { bug: [
  { name: 'Done', category: 'Completed' }, { name: 'Dropped', category: 'Removed' },
  { name: 'Implementing', category: 'InProgress' }, { name: 'Ready for review', category: 'Resolved' },
] }

/** Half the fresh points and all the review points finish. Added work contributes only to throughput. */
function kickoffHistory(added = [20, 20, 20, 20, 20], stage = 'In Code Review', earlyStarts = [10, 10, 20, 30, 30]) {
  return earlyStarts.map((early, i) => {
    const date = (offset: number) => new Date(Date.UTC(2025, 0, 6 + 7 * i + offset)).toISOString().slice(0, 10)
    const iteration = sprint(`S${i + 1}`, date(0), date(4), []).sprint
    const scope = { areaPath: 'Proj', workItemTypes: ['bug'], statesByType }
    const change = (offset: number, fields: Record<string, unknown>) => ({
      fields: Object.fromEntries(Object.entries({ ...fields, 'System.ChangedDate': `${date(offset)}T12:00:00` })
        .map(([name, newValue]) => [name, { newValue }])),
    })
    const card = (id: number, effort: number, state: string, done = true, planned = true) => classifyRetrospectiveItem(id, [
      change(planned ? -1 : 1, {
        'System.IterationPath': iteration.path, 'System.AreaPath': 'Proj', 'System.WorkItemType': 'Bug',
        'System.State': state, 'System.AssignedTo': ADA, 'Microsoft.VSTS.Scheduling.Effort': effort,
      }),
      change(2, { 'System.State': done ? 'Done' : 'In Code Review' }),
    ], iteration, scope)
    const items = [card(1, 10, 'New'), card(2, 10, 'New', false), card(3, early, stage), card(4, added[i], stage, true, false)]
    return { retrospective: { sprint: iteration, ...getSprintWindow(iteration), items, unreadItemIds: new Array<number>() }, daysOff: noDaysOff }
  })
}

function headStartPlan(baseline: ReturnType<typeof kickoffHistory>, overrides: Record<string, unknown> = {}, evidence: typeof baseline | null = baseline) {
  const developers = [ADA, BO]
  const developerOf = (entry: { assignmentTrail: unknown[] }) => resolveItemDeveloper(entry, memberFor, isTester).member
  return planSprint({
    sprint: upcoming, developers, memberFor, commitmentRate: 0.9, daysOff: noDaysOff,
    histories: measureDeveloperHistory(baseline, developers, developerOf),
    estimateHeadStart: createHeadStartEstimator({
      baseline: evidence ?? baseline, historyPending: evidence === null, developers, developerOf, statesByType, testingStates: ['Ready for testing'],
      tagRules: [{ id: 'review', tag: 'pull request', action: 'Review' }, { id: 'hide', tag: 'hidden', action: 'unlisted' }],
    }),
    scheduled: [
      { id: 1, workItemType: 'Bug', effort: 80, assignedTo: ADA, state: 'In Code Review' },
      { id: 2, workItemType: 'Bug', effort: 15, assignedTo: ADA, state: 'New' },
    ],
    ...overrides,
  })
}

test('Head start frees only the extra delivery above a normal kickoff, including in the developer bar and backlog budget', () => {
  const carryOver = { status: 'ready', reserve: 5, byDeveloper: new Map([[ADA, 5]]) }
  const plan = headStartPlan(kickoffHistory().reverse(), { carryOver })
  assert.equal(plan.capacity, 100)
  assert.equal(plan.goal, 90)
  assert.equal(plan.load, 95, 'the scheduled total and estimates stay intact')
  assert.equal(plan.headStart.advantage, 40, '80 review points × (100% delivered in review − 50% when new)')
  assert.equal(plan.headStart.usual, 20, 'the last five sprints averaged 10 points of advantage per five working days')
  assert.equal(plan.headStart.credit, 20)
  assert.equal(plan.remaining, 75)
  assert.equal(plan.gap, 10)
  assert.equal(getWorkloadStatus(plan.rows[0]), 'near')
  const fill = suggestCommitmentFill([bug(9, 11), bug(10, 10)], plan, { kind: 'balance' }, new Set(), memberFor)
  assert.equal(fill.used, 10)
  assert.equal(fill.picks[0].owner, ADA)
  assert.deepEqual(selectScheduledItems(plan, { kind: 'underway' }).map(({ effort }: { effort: number }) => effort), [80])
  const usual = headStartPlan(kickoffHistory(), { scheduled: [{ id: 3, effort: 40, state: 'Active', tags: ['pull request'] }] })
  assert.equal(usual.headStart.credit, 0, 'ordinary early starts are already reflected in historical throughput')
  const shorter = headStartPlan(kickoffHistory(), { daysOff: { teamDays: [upcoming.startDate], members: [] } })
  assert.equal(shorter.capacity, 90)
  assert.equal(shorter.headStart.usual, 18)
})

test('Head start replays only earlier history and leaves work at full effort without better delivery forecasts', () => {
  const flat = headStartPlan(kickoffHistory([20, 20, 10, 0, 0]))
  assert.equal(flat.headStart.checks[0].forecast, 40)
  assert.equal(flat.headStart.checks[0].adjusted, 45, 'the third sprint cannot train its own prediction')
  assert.equal(flat.headStart.checks[0].actual, 40)
  assert.equal(flat.headStart.credit, 0)
  assert.equal(flat.remaining, flat.load)
  const incomplete = kickoffHistory().slice(0, 4)
  incomplete[2].retrospective.unreadItemIds.push(5)
  const sparse = headStartPlan(incomplete)
  assert.equal(sparse.headStart.checks.length, 1)
  assert.equal(sparse.headStart.credit, 0)
  assert.match(describeHeadStart(sparse.headStart), /In review: 1 of 2 required forecast comparisons/)
  const current = headStartPlan(kickoffHistory(), { sprint: active })
  assert.equal(current.headStart, null, 'progress after kickoff is not a head start')
})

test('Head start distinguishes missing kickoff observations from missing later comparisons', () => {
  const history = kickoffHistory()
  const one = headStartPlan(history.slice(0, 1))
  assert.match(describeHeadStart(one.headStart), /Unstarted work at kickoff: 1 of 2 required sprints/)
  const scheduled = [{ id: 1, state: 'Active', effort: 36 }, { id: 2, state: 'Active', effort: 20 }]
  const missing = headStartPlan(history, { scheduled })
  assert.equal(missing.remaining, 56)
  assert.match(describeHeadStart(missing.headStart), /In development at kickoff: 0 of 2 required sprints/)

  const mixed = headStartPlan(kickoffHistory([20, 20, 10, 0, 0], 'Active'), {
    scheduled: [...scheduled, { id: 3, state: 'In Code Review', effort: 10 }],
  })
  assert.match(describeHeadStart(mixed.headStart), /In review at kickoff: 0 of 2 required sprints/)
  assert.doesNotMatch(describeHeadStart(mixed.headStart), /In development:/, 'a failed comparison is not a missing one')
})

test('older kickoffs can validate Head start without changing the five-sprint pace used to replay a forecast', () => {
  const history = kickoffHistory(Array(8).fill(20), 'In Code Review', [5, 5, 10, 10, 10, 10, 10, 30])
  const recent = headStartPlan(history.slice(-5))
  assert.equal(recent.headStart.credit, 0)
  const extended = headStartPlan(history.slice(-5), {}, history)
  assert.equal(extended.capacity, recent.capacity)
  assert.equal(extended.goal, recent.goal)
  assert.equal(extended.headStart.sprintCount, 8)
  assert.equal(extended.headStart.checks.at(-1).forecast, 40, 'the two oldest 35-point sprints no longer set the pace')
  assert.ok(extended.headStart.credit > 0)
})

test('Head start does not spend a provisional credit while earlier history is pending', () => {
  const pending = headStartPlan(kickoffHistory(), {}, null)
  assert.match(describeHeadStart(pending.headStart), /Counted in full while we check earlier sprints/)
  assert.equal(pending.remaining, pending.load)
  assert.equal(pending.rows[0].headStart, 0)
  assert.equal(pending.gap, -5, 'a temporary discount cannot create room for backlog work')
})

test('Head start follows live stages and QA rules, without discounting hidden, unestimated or unsupported work', () => {
  const history = kickoffHistory(undefined, 'Ready for testing')
  const work = [
    { id: 1, state: 'Ready for Testing', effort: 80, assignedTo: QA },
    { id: 2, state: 'Active', effort: 4, assignedTo: ADA },
    { id: 3, state: 'Ready for testing', effort: 20, tags: ['hidden'] },
    { id: 4, state: 'Ready for testing' },
  ]
  const plan = headStartPlan(history, { scheduled: work })
  assert.equal(plan.headStart.credit, 20)
  assert.equal(plan.headStart.byItem.get(2), 0, 'development cannot borrow testing results')
  assert.equal(plan.rows[0].headStart, 0, 'QA-owned work changes the team budget, not an unrelated developer’s share')
  assert.equal(plan.unestimated, 1)
  assert.equal(plan.otherLoad, 100)
  assert.equal(plan.remaining, 84)
  const after = headStartPlan(history, { scheduled: work.slice(2) })
  assert.equal(after.headStart, null)
  assert.equal(after.remaining, 20)
})

test('Head start recognizes custom workflow states but does not free space for excluded developers or missing availability', () => {
  const history = kickoffHistory(undefined, 'Implementing')
  const scheduled = [
    { id: 1, workItemType: 'Bug', state: 'Active', effort: 80, assignedTo: ADA },
    { id: 2, workItemType: 'Bug', state: 'Implementing', effort: 50, assignedTo: BO },
  ]
  const plan = headStartPlan(history, { scheduled, excluded: new Set([BO]) })
  assert.equal(plan.headStart.credit, 20)
  assert.deepEqual([...plan.headStart.byItem.keys()], [1])
  assert.equal(plan.remaining, 110, 'the excluded developer’s work is still counted in full')
  const unknownDays = headStartPlan(history, { scheduled, daysOff: null })
  assert.equal(unknownDays.headStart.credit, 0)
  assert.equal(unknownDays.remaining, 130)
})

test('successful review forecasts cannot validate a newly observed development stage', () => {
  const history = kickoffHistory()
  for (const { retrospective } of history.slice(-2)) {
    const review = retrospective.items[2]
    retrospective.items.push({
      ...review, id: 5, effort: 5, plannedEffort: 5,
      forecastHistory: [{ at: retrospective.kickoffAt, value: { state: 'Active', tags: '', effort: 5 } }],
    })
  }
  const activeWork = { id: 1, workItemType: 'Bug', state: 'Active', effort: 80, assignedTo: ADA }
  const reviewWork = { id: 2, workItemType: 'Bug', state: 'Ready for review', effort: 80, assignedTo: ADA }
  const activeOnly = headStartPlan(history, { scheduled: [activeWork] })
  assert.equal(activeOnly.headStart.credit, 0, 'two recent starts provide a rate, but no later sprints tested it')
  assert.match(describeHeadStart(activeOnly.headStart), /In development: 0 of 2 required forecast comparisons/)
  const mixed = headStartPlan(history, { scheduled: [activeWork, reviewWork] })
  assert.equal(mixed.headStart.byItem.get(1), 0)
  assert.ok(mixed.headStart.byItem.get(2) > 0, 'review has its own tested history')
})

test('Scheduled work uses Quick assign priority across assignees without filtering the plan', () => {
  const plan = planSprint({
    developers: [ADA, BO], excluded: new Set([BO]), histories: new Map(),
    sprint: upcoming, daysOff: null, commitmentRate: 1, memberFor,
    scheduled: [
      { id: 2, workItemType: 'Product Backlog Item', effort: 8, assignedTo: ADA, state: 'Committed' },
      { id: 3, workItemType: 'Bug', effort: 16, tags: ['attention needed'] },
      { id: 4, workItemType: 'Product Backlog Item', effort: 40 },
      { id: 1, workItemType: 'Bug', effort: 16, severity: '4 - Low', priority: 4, assignedTo: BO },
      { id: 5, workItemType: 'Bug', effort: 8, severity: '1 - Critical', priority: 1, assignedTo: ADA },
      { id: 6, workItemType: 'Product Backlog Item', effort: 0 },
      { id: 7, workItemType: 'Task', effort: 50 },
      { id: 8, workItemType: 'Bug', effort: 4, severity: '4 - Low', priority: 4 },
    ],
  })
  const ids = (kind: 'all' | 'other') => selectScheduledItems(plan, { kind }).map(({ id }: { id: number }) => id)
  assert.deepEqual(ids('all'), [4, 2, 6, 3, 5, 8, 1, 7])
  assert.equal(ids('other')[0], 1, 'Unassigned and others still puts work needing reassignment first')
})

test('offers estimated bugs from the backlog or ended sprints', () => {
  const candidates = getFillCandidates([
    bug(1, 3),
    bug(2, undefined),
    bug(3, 2, { sprint: { kind: 'past', label: 'Sprint 4 · ended' } }),
    bug(4, 2, { sprint: { kind: 'current', label: 'This sprint' } }),
    bug(5, 2, { sprint: { kind: 'future', label: 'Sprint 9' } }),
    bug(6, 2, { sprint: { kind: 'unknown', label: 'Other team' } }),
    bug(7, 2, { iterationPath: 'Proj\\Sprint 6' }),
  ], 'proj\\sprint 6')
  assert.deepEqual(candidates.map((candidate: { id: number }) => candidate.id), [1, 3])
})

test('fills the gap in value order, giving each bug to whoever has room', () => {
  const plan = {
    gap: 12,
    excluded: new Set(),
    rows: [
      { member: ADA, allowance: 10, load: 4 },
      { member: BO, allowance: 6, load: 0 },
    ],
  }
  const candidates = [bug(1, 5, { assignedTo: ADA }), bug(2, 8), bug(3, 4), bug(4, 2), bug(5, 2)]

  const balanced = suggestCommitmentFill(candidates, plan, { kind: 'balance' }, new Set(), memberFor)
  const summary = (rows: Array<{ bug: { id: number }; status: string; owner?: { displayName: string } }>) =>
    rows.map((row) => `${row.bug.id}:${row.status}${row.owner ? `:${row.owner.displayName}` : ''}`)
  // Bug 1 stays with its assignee; bug 2 is bigger than what's left; Bo has more room relative to his share for bug 3,
  // and is the only one with room for bug 4; bug 5 no longer fits the gap, so the list ends at bug 4.
  assert.deepEqual(summary(balanced.rows), ['1:picked:Ada', '2:too-big', '3:picked:Bo', '4:picked:Bo'])
  assert.equal(balanced.used, 11)
  assert.equal(balanced.left, 1)

  const skipping = suggestCommitmentFill(candidates, plan, { kind: 'balance' }, new Set([1]), memberFor)
  assert.deepEqual(summary(skipping.rows), ['1:skipped', '2:no-fit', '3:picked:Bo', '4:picked:Ada', '5:picked:Ada'])

  const forBo = suggestCommitmentFill(candidates, plan, { kind: 'member', member: BO }, new Set(), memberFor)
  assert.deepEqual(summary(forBo.picks), ['1:picked:Bo'])

  const unchanged = suggestCommitmentFill(candidates, plan, { kind: 'keep' }, new Set(), memberFor)
  assert.deepEqual(summary(unchanged.picks), ['1:picked', '3:picked', '4:picked'])
  assert.equal(unchanged.picks[0].bug.assignedTo, ADA)
})

test('excluding a developer removes their capacity, not their scheduled effort, and never adds to their work', () => {
  const args = {
    developers: [ADA, BO],
    histories: new Map([
      [ADA, { daysWorked: 10, delivered: 25, sprints: 1 }],
      [BO, { daysWorked: 10, delivered: 40, sprints: 1 }],
    ]),
    sprint: { startDate: '2025-03-03', finishDate: '2025-03-14' },
    daysOff: null, commitmentRate: 0.8, memberFor,
    scheduled: [{ id: 1, effort: 5, assignedTo: { id: BO.id } }, { id: 2, effort: 2, assignedTo: QA }, { id: 3 }],
  }
  const plan = planSprint({ ...args, excluded: new Set([BO]) })
  assert.equal(plan.capacity, 25)
  assert.equal(plan.developerDays, 10)
  assert.equal(plan.load, 7)
  assert.equal(plan.gap, 13)
  assert.deepEqual([...plan.reassignIds], [1])
  assert.deepEqual(plan.otherItems, args.scheduled)
  assert.deepEqual(plan.rows.map((row: { member: typeof ADA }) => row.member), [ADA])
  const bugs = [bug(4, 8, { assignedTo: BO }), bug(5, 3)]
  const fill = (kind: string, member?: typeof BO) => suggestCommitmentFill(bugs, plan, { kind, member }, new Set(), memberFor)
  assert.equal(fill('balance').picks[0].owner, ADA)
  assert.equal(fill('member', BO).picks.length, 0)
  assert.deepEqual(fill('keep').picks.map(({ bug }: { bug: { id: number } }) => bug.id), [5])
  const restored = planSprint(args)
  assert.equal(restored.capacity, 65)
  assert.equal(restored.load, plan.load)
  assert.equal(restored.reassignIds.size, 0)
})

test('flags sprints where additions and carry-over both ran high, or the plan looked light', () => {
  const retro = (name: string, start: string, added: number, carried: number, addedEffort: number) => sprint(name, start, start, [
    ...Array.from({ length: added }, (_, index) => item({ id: 100 + index, planned: false, effort: index === 0 ? addedEffort : 0 })),
    ...Array.from({ length: carried }, (_, index) => item({ id: 200 + index, outcome: 'carried-over', plannedEffort: 1 })),
    item({ id: 1, effort: 10, plannedEffort: 10 }),
  ])
  const signals = [
    retro('S1', '2025-01-06', 2, 2, 2),
    retro('S2', '2025-01-20', 3, 3, 3),
    retro('S3', '2025-02-03', 2, 2, 2),
  ].map(getSprintSignal)
  const summary = summarizeBaseline(signals)
  assert.equal(summary.medianAdded, 2)
  assert.equal(summary.medianCarried, 2)

  assert.equal(getSprintPattern(getSprintSignal(retro('S4', '2025-02-17', 5, 4, 2)), summary), 'stretched')
  assert.equal(getSprintPattern(getSprintSignal(retro('S4', '2025-02-17', 2, 1, 12)), summary), 'underfilled')
  assert.equal(getSprintPattern(signals[0], summary), 'typical')
})

test('plans the next sprint unless the current one has only just started', () => {
  const iterations = [
    { name: 'S1', path: 'P\\S1', timeFrame: 'past', startDate: '2025-03-03', finishDate: '2025-03-21' },
    { name: 'S2', path: 'P\\S2', timeFrame: 'current', startDate: '2025-03-24', finishDate: '2025-04-11' },
    { name: 'S4', path: 'P\\S4', timeFrame: 'future', startDate: '2025-04-28', finishDate: '2025-05-16' },
    { name: 'S3', path: 'P\\S3', timeFrame: 'future', startDate: '2025-04-14', finishDate: '2025-05-02' },
    { name: 'Later', path: 'P\\Later', timeFrame: 'future' },
  ]
  const sprints = getPlanningSprints(iterations)
  assert.deepEqual(sprints.map((option: { name: string }) => option.name), ['S2', 'S3', 'S4'])
  // Monday and Tuesday of the current sprint still count as planning it; Wednesday moves on to the next.
  assert.equal(getDefaultPlanningSprint(sprints, new Date(2025, 2, 25)).name, 'S2')
  assert.equal(getDefaultPlanningSprint(sprints, new Date(2025, 2, 26)).name, 'S3')
})

async function renderHook<T>(t: TestContext, read: () => T) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const { createRoot } = await import('react-dom/client')
  let current: T
  function Harness() {
    current = read()
    return null
  }
  const root = createRoot(dom.window.document.createElement('div'))
  t.after(async () => {
    await act(() => root.unmount())
    dom.window.close()
    for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) Reflect.deleteProperty(globalThis, key)
  })
  const render = async () => act(async () => root.render(createElement(Harness)))
  await render()
  return { get current() { return current }, render }
}

test('developer choices are local to a team and sprint, survive renaming, and can be restored', async (t) => {
  const { useSprintPlanningExclusions } = await server.ssrLoadModule('/src/features/standup/hooks/useSprintPlanningExclusions.ts')
  let team = 'blue'
  let target = { id: 'one', path: 'Proj\\One' }
  const hook = await renderHook(t, () => useSprintPlanningExclusions(team, target))
  await act(async () => { assert.equal(hook.current.save(new Set([BO.id])), null) })
  team = 'green'
  await hook.render()
  assert.equal(hook.current.ids.size, 0)
  team = 'blue'
  target = { id: 'two', path: 'Proj\\Two' }
  await hook.render()
  assert.equal(hook.current.ids.size, 0)
  target = { id: 'one', path: 'Proj\\Renamed' }
  await hook.render()
  assert.deepEqual([...hook.current.ids], [BO.id])
  await act(async () => { assert.equal(hook.current.save(new Set()), null) })
  assert.equal(window.localStorage.length, 0)
})

test('only the immediate next plan reads carry-over and a transfer replaces projected work, including on Undo and refresh', async (t) => {
  const { useSprintPlanningData } = await server.ssrLoadModule('/src/features/standup/hooks/useSprintPlanningData.ts')
  const later = { ...sprint('Later', '2025-03-31', '2025-04-11', []).sprint, timeFrame: 'future' }
  const workItemUrl = 'https://dev.azure.com/org/Proj/_workitems/edit/1'
  const card = { id: 1, title: 'Fix', iterationPath: active.path, workItemType: 'Bug', workItemUrl, effort: 12, tags: [], state: 'New' }
  let publish: (patch: WorkItemPatch) => void
  let unavailable = false
  const readScope = t.mock.fn(async () => {
    if (unavailable) throw new Error('No kickoff snapshot')
    return { startItemIds: [1], removedItems: [] }
  })
  const args = {
    team: { id: 'team', orgName: 'org', projectName: 'Proj', areaPath: 'Proj' }, patConfigured: true, targetPath: upcoming.path,
    workItemTypes: ['Bug'], qaOptions: { testers: ['Quinn'], stateGroups: null },
    queryEngine: {
      getTeamIterations: async () => [active, later, upcoming],
      getTeamMembers: async () => MEMBERS,
      getProjectWorkItemStatesByType: async () => ({}),
      getSprintScopeChanges: readScope,
      getWorkItemUpdates: async () => [{ fields: {
        'System.ChangedDate': { newValue: '2025-03-01T10:00:00' }, 'System.IterationPath': { newValue: active.path },
        'System.State': { newValue: 'New' }, 'System.WorkItemType': { newValue: 'Bug' }, 'System.AreaPath': { newValue: 'Proj' },
      } }],
      getWorkItemsForCurrentAndNextIteration: async (_team: unknown, _signal: unknown, options: { includeIterationPaths: string[] }) =>
        options.includeIterationPaths.includes(active.path) ? [card] : [],
      getSprintDaysOffForCalendar: async () => ({ teamDays: [], members: [] }),
      subscribeWorkItemPatches: (listener: typeof publish) => { publish = listener; return () => undefined },
    },
  }
  const hook = await renderHook(t, () => useSprintPlanningData(args))
  const amounts = () => {
    const projection = projectCarryOver({
      ...projectionArgs, source: hook.current.forecastSource.retrospective, current: hook.current.forecastItems,
    })
    return [projection.status === 'ready' ? projection.reserve : projection.reason, hook.current.scheduled.value.items.length]
  }
  const move = (iterationPath: string) => act(async () => publish({ id: 1, workItemUrl, fields: { ...card, iterationPath } }))
  assert.equal(hook.current.daysOff.byPath.has(active.path), true)
  assert.deepEqual(amounts(), [12, 0])
  await move(upcoming.path)
  assert.deepEqual(amounts(), ['There is no estimated effort in the current sprint.', 1])
  await move(active.path)
  assert.deepEqual(amounts(), [12, 0])
  card.effort = 8
  await act(async () => hook.current.refreshScheduled())
  assert.deepEqual(amounts(), [8, 0])
  unavailable = true
  await act(async () => hook.current.refreshScheduled())
  assert.equal(hook.current.forecastSource.status, 'error')
  assert.equal(hook.current.scheduled.status, 'ready')
  for (const target of [later, active]) {
    args.targetPath = target.path
    await hook.render()
    assert.equal(hook.current.forecastSource, null)
  }
  assert.equal(readScope.mock.callCount(), 3)
})

test('reads only the latest five finished sprints and reconciles scheduled edits, rollback and Undo', async (t) => {
  const { useSprintPlanningData } = await server.ssrLoadModule('/src/features/standup/hooks/useSprintPlanningData.ts')
  const past = ['01', '02', '03', '04', '05', '06'].map((month) => ({
    ...sprint(month, `2025-${month}-01`, `2025-${month}-21`, []).sprint, timeFrame: 'past',
  }))
  const target = { ...sprint('Next', '2025-07-01', '2025-07-21', []).sprint, timeFrame: 'future' }
  const workItemUrl = 'https://dev.azure.com/org/Proj/_workitems/edit/42'
  const fields = { title: 'Fix', iterationPath: target.path, state: 'New', tags: [], effort: 3 }
  const scheduled = [{ id: 42, workItemUrl, workItemType: 'Bug', ...fields }]
  let inSprint = true
  let publish: (patch: WorkItemPatch) => void
  const history = t.mock.fn(async (_team: unknown, sprint: typeof target) => ({ sprint, items: [], unreadItemIds: [] }))
  const args = {
    team: { id: 'team', orgName: 'org', projectName: 'Proj' }, patConfigured: true, targetPath: target.path,
    workItemTypes: [], qaOptions: { testers: ['Quinn'], stateGroups: null },
    queryEngine: {
      getTeamIterations: async () => [past[4], target, ...past.slice(0, 4), past[5]],
      getTeamMembers: async () => MEMBERS,
      getProjectWorkItemStatesByType: async () => ({ bug: [{ name: 'Done', category: 'Completed' }] }),
      getSprintRetrospective: history,
      getWorkItemsForCurrentAndNextIteration: async () => inSprint ? scheduled : [],
      getSprintDaysOffForCalendar: async () => ({ teamDays: [], members: [] }),
      subscribeWorkItemPatches: (listener: typeof publish) => { publish = listener; return () => undefined },
    },
  }
  const hook = await renderHook(t, () => useSprintPlanningData(args))
  assert.deepEqual(history.mock.calls.map((call) => call.arguments[1].name), ['06', '05', '04', '03', '02'])
  const items = () => hook.current.scheduled.value.items
  const patch = async (changes: Partial<WorkItemPatch['fields']>, preview = false) =>
    act(async () => publish({ id: 42, workItemUrl, fields: { ...fields, ...changes }, preview }))
  await patch({ effort: 8, assignedTo: BO })
  assert.equal(items()[0].effort, 8)
  assert.equal(items()[0].assignedTo, BO)
  await patch({ iterationPath: 'Proj' }, true)
  assert.equal(items().length, 0)
  await patch({ effort: 8, assignedTo: BO }, true)
  assert.equal(items()[0].effort, 8, 'a failed move restores the row')
  await patch({ iterationPath: 'Proj' })
  assert.equal(items().length, 0)
  await patch({})
  assert.equal(items()[0].id, 42, 'Undo restores a confirmed move')
  await patch({ state: 'Done' })
  assert.equal(items().length, 0, 'a conflict returning a completed item removes it')
  inSprint = false
  await act(async () => hook.current.refreshScheduled())
  inSprint = true
  await patch({})
  assert.equal(items()[0].id, 42, 'a confirmed move into this sprint rechecks membership even after refreshing the list')
})

test('Head start reads up to ten earlier sprints separately, skips incomplete ones and can retry them', async (t) => {
  const { useSprintPlanningData } = await server.ssrLoadModule('/src/features/standup/hooks/useSprintPlanningData.ts')
  const past = Array.from({ length: 16 }, (_, i) => {
    const date = new Date(Date.UTC(2024, 0, 1 + i * 7)).toISOString().slice(0, 10)
    return { ...sprint(`S${i}`, date, date, []).sprint, timeFrame: 'past' }
  })
  let missingCalendar = true
  const reads = t.mock.fn(async (_team: unknown, sprint: typeof upcoming, _neighbors: unknown, options: { forceRefresh: boolean }) => ({
    sprint, items: [], unreadItemIds: sprint.name === 'S3' && !options.forceRefresh ? [42] : [],
  }))
  const args = {
    team: { id: 'team', projectName: 'Proj' }, patConfigured: true, targetPath: upcoming.path,
    workItemTypes: ['Bug'], qaOptions: { testers: ['Quinn'], stateGroups: null },
    queryEngine: {
      getTeamIterations: async () => [upcoming, ...past],
      getTeamMembers: async () => MEMBERS,
      getProjectWorkItemStatesByType: async () => ({}),
      getSprintRetrospective: reads,
      getWorkItemsForCurrentAndNextIteration: async () => [{ id: 1, iterationPath: upcoming.path, state: 'Active', effort: 56 }],
      getSprintDaysOffForCalendar: async (_team: unknown, sprint: typeof upcoming) => {
        if (sprint.name === 'S6' && missingCalendar) throw new Error('Unavailable')
        return noDaysOff
      },
    },
  }
  const hook = await renderHook(t, () => useSprintPlanningData(args))
  const recent = hook.current.baselineEntries
  assert.equal(hook.current.baselineComplete, true)
  assert.equal(reads.mock.callCount(), 5, 'the initial plan does not wait for older history')
  await act(async () => {
    const cancel = hook.current.loadHeadStartHistory()
    cancel()
  })
  assert.equal(hook.current.headStartHistory, null)
  assert.equal(reads.mock.callCount(), 5, 'leaving the plan during a calendar read stops the older requests')
  await act(async () => { hook.current.loadHeadStartHistory() })
  assert.equal(hook.current.headStartHistory.sprints.length, 8)
  assert.equal(hook.current.headStartHistory.skipped.length, 2)
  assert.deepEqual(hook.current.daysOff.missing, [], 'older gaps do not affect the five-sprint availability report')
  missingCalendar = false
  await act(async () => hook.current.retryHeadStartHistory())
  await act(async () => { hook.current.loadHeadStartHistory() })
  assert.deepEqual(hook.current.headStartHistory.sprints.map((entry: { retrospective: { sprint: typeof upcoming } }) => entry.retrospective.sprint.name),
    ['S10', 'S9', 'S8', 'S7', 'S6', 'S5', 'S4', 'S3', 'S2', 'S1'])
  assert.equal(hook.current.baselineEntries, recent)
  assert.equal(reads.mock.calls.some(({ arguments: [, sprint] }) => sprint.name === 'S0'), false)
  await act(async () => hook.current.refreshScheduled())
  assert.equal(hook.current.loadHeadStartHistory, null, 'editing or refreshing the plan reuses the finished history')
})

test('refreshing availability rereads both sprints, reports incomplete days off, and recovers without reloading history', async (t) => {
  const { useSprintPlanningData } = await server.ssrLoadModule('/src/features/standup/hooks/useSprintPlanningData.ts')
  const past = { ...sprint('S1', '2025-03-03', '2025-03-21', []).sprint, timeFrame: 'past' }
  const future = { ...sprint('S2', '2025-03-24', '2025-04-11', []).sprint, timeFrame: 'future' }
  let unavailable = false
  const history = t.mock.fn(async () => ({ sprint: past, items: [], unreadItemIds: [] }))
  const args = {
    team: { id: 'team', projectName: 'Proj' }, patConfigured: true, targetPath: future.path,
    workItemTypes: [], qaOptions: { testers: ['Quinn'], stateGroups: null },
    queryEngine: {
      getTeamIterations: async () => [past, future],
      getTeamMembers: async () => MEMBERS,
      getProjectWorkItemStatesByType: async () => ({}),
      getSprintRetrospective: history,
      getWorkItemsForCurrentAndNextIteration: async () => [],
      getSprintDaysOffForCalendar: async (_team: unknown, iteration: typeof past, options: { forceRefresh: boolean }) => {
        if (unavailable && iteration === future) throw new Error('Capacity unavailable')
        return { teamDays: options.forceRefresh ? [iteration.startDate] : [], members: [] }
      },
    },
  }
  const hook = await renderHook(t, () => useSprintPlanningData(args))
  assert.deepEqual(hook.current.targetDaysOff.teamDays, [])
  unavailable = true
  await act(async () => hook.current.reloadDaysOff())
  assert.equal(hook.current.targetDaysOff, null)
  assert.deepEqual(hook.current.daysOff.missing, ['S2'])
  assert.deepEqual(hook.current.daysOff.byPath.get(past.path).teamDays, [past.startDate])
  unavailable = false
  await act(async () => hook.current.reloadDaysOff())
  assert.deepEqual(hook.current.targetDaysOff.teamDays, [future.startDate])
  assert.deepEqual(hook.current.daysOff.missing, [])
  assert.equal(history.mock.callCount(), 1)
})

test('confirmation rechecks the previewed effort and assignee even when only the sprint would be written', async (t) => {
  const { AdoQueryEngine } = await server.ssrLoadModule('/src/ado/queryEngine.ts')
  const writes: Array<{ id: number; body: unknown }> = []
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const id = Number(url.pathname.split('/').at(-1))
    const saving = init.method === 'PATCH'
    if (saving) writes.push({ id, body: JSON.parse(String(init.body)) })
    return Response.json({
      id, rev: saving ? 5 : 4,
      fields: {
        'System.State': 'New',
        'System.IterationPath': saving ? 'P\\S3' : 'P',
        'System.AssignedTo': id === 6 ? { id: 'other', displayName: 'Ada' } : id >= 4 ? ADA : BO,
        'Microsoft.VSTS.Scheduling.Effort': id === 5 ? 8 : 3,
      },
    })
  })
  const preview = (id: number, assignedTo?: typeof ADA) => bug(id, 3, { iterationPath: 'P', state: 'New', assignedTo })
  const result = await commitBugsToSprint(new AdoQueryEngine('nonfunctional-test-token'), { orgName: 'o', projectName: 'p' }, [
    { bug: preview(1, ADA), owner: ADA },
    { bug: preview(2) },
    { bug: preview(3, ADA), owner: BO },
    { bug: preview(4, ADA), owner: ADA },
    { bug: preview(5, ADA) },
    { bug: bug(6, 3, { iterationPath: 'P', state: 'New', assignedTo: { id: 'a', displayName: 'Ada' } }) },
  ], 'P\\S3')

  assert.deepEqual(writes, [{ id: 4, body: [
    { op: 'test', path: '/rev', value: 4 },
    { op: 'add', path: '/fields/System.IterationPath', value: 'P\\S3' },
  ] }])
  assert.deepEqual(result.committed, [4])
  assert.deepEqual(result.failed.map(({ id }: { id: number }) => id), [1, 2, 3, 5, 6])
  for (const failure of result.failed) assert.match(failure.message, failure.id === 5 ? /Effort changed/ : /Assigned to changed/)
})

test('only committed bugs can be undone, restoring the fields the commit wrote', async () => {
  const { WorkItemNotSavedError } = await server.ssrLoadModule('/src/ado/workItemUpdateApi.ts')
  const calls: unknown[] = []
  const engine = {
    updateWorkItem: async (_team: unknown, id: number, changes: unknown, expected: unknown, options: unknown) => {
      calls.push({ id, changes, expected, options })
      if (id === 3) throw new WorkItemNotSavedError()
      if (id === 1 && (changes as { iterationPath: string }).iterationPath === 'P') throw new Error('Sprint changed')
    },
  }
  const bug = (id: number, fields: Record<string, unknown> = {}) => ({ id, title: 't', state: 'New', iterationPath: 'P', workItemUrl: '', ...fields })
  const { undo, ...outcome } = await commitBugsToSprint(engine, { orgName: 'o', projectName: 'p' }, [
    { bug: bug(1, { assignedTo: ADA }), owner: ADA },
    { bug: bug(2), owner: BO },
    { bug: bug(5, { iterationPath: undefined }) },
    { bug: bug(3) },
    { bug: bug(4) },
  ], 'P\\S3')

  assert.deepEqual(outcome, {
    committed: [1, 2],
    failed: [{ id: 5, message: '#5 has no iteration to move it from, so it was left as it is.' }, { id: 3, message: new WorkItemNotSavedError().message }],
    skipped: [4],
  })
  assert.deepEqual(calls.slice(0, 2), [
    {
      id: 1,
      changes: { iterationPath: 'P\\S3' },
      expected: { iterationPath: 'P', assignedTo: ADA, state: 'New', effort: undefined },
      options: { preconditions: { requireUnchanged: true }, bulk: true },
    },
    {
      id: 2,
      changes: { iterationPath: 'P\\S3', assignedTo: { id: 'b', displayName: 'Bo', uniqueName: 'bo@example.com', imageUrl: undefined } },
      expected: { iterationPath: 'P', assignedTo: undefined, state: 'New', effort: undefined },
      options: { preconditions: { requireUnchanged: true }, bulk: true },
    },
  ])
  await assert.rejects(undo, /Could not undo 1 of 2 changes.*#1: Sprint changed/)
  assert.deepEqual(calls.slice(3), [
    { id: 1, changes: { iterationPath: 'P' }, expected: { iterationPath: 'P\\S3' }, options: { bulk: true } },
    {
      id: 2,
      changes: { iterationPath: 'P', assignedTo: null },
      expected: { iterationPath: 'P\\S3', assignedTo: { ...BO, imageUrl: undefined } },
      options: { bulk: true },
    },
  ])
})
