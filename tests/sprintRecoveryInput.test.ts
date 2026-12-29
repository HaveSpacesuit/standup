import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { describeMemberDaysOff, getPlanningLanes, getSprintRecovery } = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoveryInput.ts')
const { getQuickAssignAdvice } = await server.ssrLoadModule('/src/features/standup/utils/quickAssignAdvice.ts')

// Monday 19 Oct 2026, with the sprint ending Friday 23 Oct: five working days left.
const monday = new Date(2026, 9, 19, 10)
const friday = new Date(2026, 9, 23)
const sprint = { name: 'S1', startDate: '2026-10-12', finishDate: '2026-10-23' }

const alex = { displayName: 'Alex Rivera', uniqueName: 'alex@example.com' }
const billy = { displayName: 'Billy Chen', uniqueName: 'billy@example.com' }
const casey = { displayName: 'Casey Ng', uniqueName: 'casey@example.com' }
const members = [alex, billy, casey]
const lanes = members.map((member) => ({ key: member.displayName.toLowerCase(), identity: member }))

const item = (id: number, status: string, owner: string | null, extra = {}) => ({
  id, title: `Item ${id}`, state: 'Approved', workItemType: 'Product Backlog Item', status, effort: 5,
  iterationPath: 'Project\\S1', sprintName: 'S1', ...extra,
})
const assignees = (entries: Record<number, string | null>) => Object.fromEntries(
  Object.entries(entries).map(([id, label]) => [id, label === null ? { kind: 'unassigned' } : { kind: 'team-member', label }]),
)

test('a person out today is named, and a longer stretch includes its last day off', () => {
  assert.equal(describeMemberDaysOff(['2026-10-19'], monday, friday), 'Out today')
  assert.equal(describeMemberDaysOff(['2026-10-19', '2026-10-20', '2026-10-21'], monday, friday), 'Out through Wed')
  assert.equal(describeMemberDaysOff(['2026-10-20', '2026-10-21', '2026-10-22'], new Date(2026, 9, 20, 10), friday), 'Out through Thu')
})

test('a later stretch names its first and last days, across a weekend', () => {
  assert.equal(describeMemberDaysOff(['2026-10-22'], monday, friday), 'Out Thu')
  assert.equal(describeMemberDaysOff(['2026-10-22', '2026-10-23'], monday, friday), 'Out Thu–Fri')
  assert.equal(describeMemberDaysOff(['2026-10-23', '2026-10-26'], monday, new Date(2026, 9, 30)), 'Out Fri–Mon')
})

test('only the first stretch is named, and days that cannot matter are ignored', () => {
  assert.equal(describeMemberDaysOff(['2026-10-20', '2026-10-22'], monday, friday), 'Out Tue')
  assert.equal(describeMemberDaysOff(['2026-10-17', '2026-10-18'], monday, friday), null)
  assert.equal(describeMemberDaysOff(['2026-10-16', '2026-10-30'], monday, friday), null)
  assert.equal(describeMemberDaysOff([], monday, friday), null)
})

test('upcoming absence labels appear only within seven calendar days, regardless of time of day', () => {
  const finish = new Date(2026, 9, 30)
  for (const hour of [0, 23]) {
    const today = new Date(2026, 9, 19, hour)
    assert.equal(describeMemberDaysOff(['2026-10-28', '2026-10-29'], today, finish), null)
    assert.equal(describeMemberDaysOff(['2026-10-27'], today, finish), null)
    assert.equal(describeMemberDaysOff(['2026-10-26'], today, finish), 'Out next Mon')
    assert.equal(describeMemberDaysOff(['2026-10-26', '2026-10-27'], today, finish), 'Out next Mon–Tue')
  }
})

test('next week is named even before the seven-day limit, while this week keeps the short label', () => {
  const wednesday = new Date(2026, 11, 16, 10)
  const finish = new Date(2026, 11, 25)
  assert.equal(describeMemberDaysOff(['2026-12-17'], wednesday, finish), 'Out Thu')
  assert.equal(describeMemberDaysOff(['2026-12-21'], wednesday, finish), 'Out next Mon')
  assert.equal(describeMemberDaysOff(['2026-12-23', '2026-12-24'], wednesday, finish), 'Out next Wed–Thu')
})

test('the seven-day window follows calendar dates across month and daylight-saving boundaries', () => {
  const today = new Date(2026, 9, 26)
  const finish = new Date(2026, 10, 6)
  assert.equal(describeMemberDaysOff(['2026-11-02'], today, finish), 'Out next Mon')
  assert.equal(describeMemberDaysOff(['2026-11-03'], today, finish), null)
})

test('lanes follow the people the board shows, whatever the quick filter hides', () => {
  const items = [item(1, 'Active', 'Alex Rivera'), item(2, 'Done', 'Billy Chen')]
  const base = { members, items, workItemAssignees: assignees({ 1: 'Alex Rivera', 2: 'Billy Chen' }), changeHighlightsByItemId: { 2: 'stale' } }

  assert.deepEqual(
    getPlanningLanes({ ...base, visibility: { hideUsersWithNoActivity: false, hideUsersWithOnlyStaleDoneWork: false } }).map((lane: { key: string }) => lane.key),
    ['alex rivera', 'billy chen', 'casey ng'],
  )
  assert.deepEqual(
    getPlanningLanes({ ...base, visibility: { hideUsersWithNoActivity: true, hideUsersWithOnlyStaleDoneWork: false } }).map((lane: { key: string }) => lane.key),
    ['alex rivera', 'billy chen'],
  )
  assert.deepEqual(
    getPlanningLanes({ ...base, visibility: { hideUsersWithNoActivity: true, hideUsersWithOnlyStaleDoneWork: true } }).map((lane: { key: string }) => lane.key),
    ['alex rivera'],
  )
})

const recovery = (overrides = {}) => getSprintRecovery({
  items: [], lanes, workItemAssignees: {}, sprint, teamIterations: [], tagRules: [], today: monday, ...overrides,
})

test('there is no plan outside an active sprint or without lanes', () => {
  assert.equal(recovery({ today: new Date(2026, 9, 26) }), null)
  assert.equal(recovery({ today: new Date(2026, 9, 5) }), null)
  assert.equal(recovery({ sprint: { name: 'S1' } }), null)
  assert.equal(recovery({ sprint: null }), null)
  assert.equal(recovery({ lanes: [] }), null)
})

test('days off shorten a person’s sprint, and being out today keeps them off the lane label', () => {
  const daysOff = {
    teamDays: ['2026-10-23'],
    members: [
      { identity: { displayName: 'Alex Rivera', uniqueName: 'alex@example.com' }, days: ['2026-10-19', '2026-10-20'] },
      { identity: { displayName: 'Billy Chen', uniqueName: 'billy@example.com' }, days: ['2026-10-22'] },
    ],
  }
  const result = recovery({ daysOff, items: [item(1, 'Active', 'Alex Rivera')], workItemAssignees: assignees({ 1: 'Alex Rivera' }) })

  assert.equal(result.plan.daysLeft, 4)
  assert.equal(result.plan.loads.get('alex rivera').member.outToday, true)
  assert.equal(result.plan.loads.get('alex rivera').member.daysLeft, 2)
  assert.equal(result.plan.loads.get('billy chen').member.daysLeft, 3)
  assert.equal(result.plan.loads.get('casey ng').member.daysLeft, 4)
  assert.deepEqual(result.lanes.get('alex rivera'), { key: 'alex rivera', label: null, daysOff: 'Out through Tue' })
  assert.equal(result.lanes.get('billy chen').daysOff, 'Out Thu')
  assert.equal(result.lanes.get('casey ng').daysOff, null, 'a team day off is on the forecast, not on every lane')
})

test('a day off on a weekend does not count as out today', () => {
  const daysOff = { teamDays: [], members: [{ identity: alex, days: ['2026-10-17'] }] }
  const result = recovery({ today: new Date(2026, 9, 17, 10), daysOff })

  assert.equal(result.lanes.get('alex rivera').daysOff, null)
  assert.equal(result.plan.loads.get('alex rivera').member.outToday, false)
})

test('days off beyond the label window still reduce planning availability', () => {
  const result = recovery({
    sprint: { ...sprint, finishDate: '2026-10-30' },
    daysOff: { teamDays: [], members: [{ identity: alex, days: ['2026-10-28', '2026-10-29'] }] },
  })

  assert.equal(result.lanes.get('alex rivera').daysOff, null)
  assert.equal(result.plan.loads.get('alex rivera').member.daysLeft, 8)
  assert.equal(result.plan.loads.get('casey ng').member.daysLeft, 10)
})

test('only the sprint’s own work counts, owned by the lane that holds it, with pull requests left out', () => {
  const items = [
    item(1, 'Active', 'Alex Rivera'),
    item(2, 'Active', 'Someone Outside'),
    item(3, 'New', null),
    item(4, 'Active', 'Alex Rivera', { sprintName: 'S2', iterationPath: 'Project\\S2' }),
    item(5, 'Review', 'Alex Rivera', { kind: 'pull-request' }),
  ]
  const result = recovery({ items, workItemAssignees: assignees({ 1: 'Alex Rivera', 2: 'Someone Outside', 3: null, 4: 'Alex Rivera', 5: 'Alex Rivera' }) })

  assert.deepEqual([...result.items.keys()].sort(), [1, 2, 3])
  assert.equal(result.items.get(1).owner, 'alex rivera')
  assert.equal(result.items.get(2).owner, null)
  assert.equal(result.items.get(3).owner, null)
})

test('unassigned work that can be handed out is pooled in Quick assign order', () => {
  const items = [
    item(10, 'New', null, { effort: 3, createdAt: '2026-10-02' }),
    item(11, 'New', null, { effort: 8, createdAt: '2026-10-03' }),
    item(12, 'New', null, { workItemType: 'Task' }),
    item(13, 'New', 'Casey Ng', { assignedTo: casey }),
    item(14, 'Active', null, { state: 'Committed' }),
  ]
  const result = recovery({ items, workItemAssignees: assignees({ 10: null, 11: null, 12: null, 13: 'Casey Ng', 14: null }) })

  assert.deepEqual(result.pool.map((entry: { id: number }) => entry.id), [11, 10])
  assert.equal(result.items.get(12).handOutRank, null)
  assert.equal(result.items.get(13).handOutRank, null)
})

test('how long work has been idle counts in working days, and pull requests say what they need', () => {
  const items = [
    item(20, 'Blocked', 'Alex Rivera'),
    item(21, 'Active', 'Billy Chen', {
      activePullRequests: [{ id: 1, title: 'PR', url: 'https://example.invalid', checks: { checks: [{ state: 'failing', optional: false }] } }],
    }),
    item(22, 'Active', 'Casey Ng'),
  ]
  const result = recovery({
    items,
    workItemAssignees: assignees({ 20: 'Alex Rivera', 21: 'Billy Chen', 22: 'Casey Ng' }),
    changeDetailsByItemId: { 20: { idleDays: 7 } },
  })

  assert.equal(result.items.get(20).idleWorkingDays, 5)
  assert.equal(result.items.get(22).idleWorkingDays, 0)
  assert.equal(result.items.get(21).pullRequest, 'failing')
  assert.equal(result.items.get(22).pullRequest, null)
})

// Alex is nearly done (wrapping up), Billy holds four unstarted items (full plate), Casey is free (has room).
const advisedScenario = (overrides = {}) => {
  const items = [
    item(1, 'Review', 'Alex Rivera'),
    ...[2, 3, 4, 5].map((id) => item(id, 'New', 'Billy Chen')),
    item(10, 'New', null, { effort: 8, priority: 2, createdAt: '2026-10-02' }),
    item(11, 'New', null, { effort: 3, priority: 1, createdAt: '2026-10-03' }),
  ]
  return recovery({
    items,
    workItemAssignees: assignees({ 1: 'Alex Rivera', 2: 'Billy Chen', 3: 'Billy Chen', 4: 'Billy Chen', 5: 'Billy Chen', 10: null, 11: null }),
    ...overrides,
  })
}

test('Quick assign advice names each person’s load and suggests the most urgent unassigned work that fits', () => {
  const result = advisedScenario()
  const alexAdvice = getQuickAssignAdvice(result, 'alex rivera')
  const billyAdvice = getQuickAssignAdvice(result, 'billy chen')
  const caseyAdvice = getQuickAssignAdvice(result, 'casey ng')

  assert.equal(alexAdvice.firstName, 'Alex')
  assert.equal(alexAdvice.state, 'is close to wrapping up')
  assert.deepEqual(alexAdvice.suggestedIds, [11, 10])
  assert.deepEqual(Object.fromEntries(alexAdvice.fits), { 10: true, 11: true })
  assert.equal(caseyAdvice.state, 'has room for more')
  assert.deepEqual(caseyAdvice.suggestedIds, [11, 10])

  assert.equal(billyAdvice.state, 'has a full plate')
  assert.deepEqual(billyAdvice.suggestedIds, [])
  assert.deepEqual(Object.fromEntries(billyAdvice.fits), { 10: false, 11: false })
})

test('Quick assign advice mentions upcoming days off, and being out today suggests nothing', () => {
  const daysOff = {
    teamDays: [],
    members: [
      { identity: alex, days: ['2026-10-22'] },
      { identity: casey, days: ['2026-10-19'] },
    ],
  }
  const result = advisedScenario({ daysOff })
  const alexAdvice = getQuickAssignAdvice(result, 'alex rivera')
  const caseyAdvice = getQuickAssignAdvice(result, 'casey ng')

  assert.equal(alexAdvice.daysOff, 'Out Thu')
  assert.equal(caseyAdvice.state, 'is out today')
  assert.equal(caseyAdvice.daysOff, null)
  assert.deepEqual(caseyAdvice.suggestedIds, [])
  assert.deepEqual([...caseyAdvice.fits.values()], [false, false])
})

test('Quick assign advice is absent for a lane the plan does not cover', () => {
  assert.equal(getQuickAssignAdvice(advisedScenario(), 'nobody here'), null)
})
