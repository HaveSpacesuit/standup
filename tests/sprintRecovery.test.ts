import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const {
  countIdleWorkingDays,
  getTrimRecheckDate,
  getVisibleIdeas,
  itemFitsMember,
  pickTrimToRecover,
  planRecovery,
  suggestItemsForMember,
} = await server.ssrLoadModule('/src/features/standup/utils/sprintRecovery.ts')

const STATUS = { n: 'New', a: 'Active', r: 'Review', b: 'Blocked', d: 'Done' }
const item = (id: number, status: keyof typeof STATUS, effort: number | null, owner: string | null, extra = {}) => ({
  id, status: STATUS[status], effort, priority: 3, owner, handOutRank: null, idleWorkingDays: 0, pullRequest: null, ...extra,
})
const member = (key: string, daysLeft = 8, outToday = false) => ({ key, name: key, daysLeft, outToday })

// Eight working days left; fs is out for two of them. Mirrors the design proposal's mid-sprint scenario.
const midSprintItems = [
  item(4790, 'r', 5, 'ae', { pullRequest: 'ready' }), item(4777, 'r', 5, 'bn'), item(4748, 'r', 3, 'cm', { pullRequest: 'ready' }),
  item(4821, 'a', 5, 'ae', { pullRequest: 'failing' }), item(4802, 'a', 5, 'bn'), item(4877, 'a', 3, 'bn'), item(4930, 'a', 5, 'dz'),
  item(4871, 'a', 5, 'ep', { idleWorkingDays: 4 }), item(4934, 'a', 3, 'fs', { pullRequest: 'needs-review' }),
  item(4710, 'b', 8, 'ae', { idleWorkingDays: 7 }),
  item(4932, 'n', 3, 'ae'), item(4815, 'n', 8, 'bn', { priority: 2 }), item(4936, 'n', 3, 'bn'), item(4931, 'n', 5, 'dz'),
  item(4882, 'n', 3, null, { priority: 1, handOutRank: 0 }), item(4951, 'n', 2, null, { priority: 2, handOutRank: 1 }), item(4949, 'n', 8, null, { handOutRank: 2 }),
  item(4701, 'd', 3, 'cm'), item(4733, 'd', 5, 'ae'), item(4738, 'd', 5, 'bn'),
]
const midSprintMembers = [member('ae'), member('bn'), member('cm'), member('dz'), member('ep'), member('fs', 6)]

test('lanes are labelled by how their open work compares with an even share of what is left', () => {
  const plan = planRecovery({ items: midSprintItems, members: midSprintMembers, daysLeft: 8 })
  const labels = Object.fromEntries([...plan.loads].map(([key, load]) => [key, load.label]))

  assert.deepEqual(labels, { ae: null, bn: 'full-plate', cm: 'wrapping-up', dz: null, ep: 'has-room', fs: 'has-room' })
})

test('unassigned work goes to someone who fits, and a full plate hands on a not-started item', () => {
  const plan = planRecovery({ items: midSprintItems, members: midSprintMembers, daysLeft: 8 })

  assert.deepEqual(plan.assign.map(({ itemId, to, reasons }: { itemId: number; to: string; reasons: string[] }) => [itemId, to, reasons]), [
    [4882, 'cm', ['wrapping-up', 'fits']],
    [4951, 'ep', ['has-room', 'fits']],
  ])
  assert.deepEqual(plan.rebalance.map(({ itemId, from, to }: { itemId: number; from: string; to: string }) => [itemId, from, to]), [[4936, 'bn', 'fs']])
  assert.deepEqual(plan.noFit.map((idea: { itemId: number }) => idea.itemId), [4949, 4815])
  assert.equal(plan.assign[0].candidates.some((candidate: { memberKey: string }) => candidate.memberKey === 'cm'), true)
  assert.equal(plan.rebalance[0].candidates.some((candidate: { memberKey: string }) => candidate.memberKey === 'bn'), false)
})

test('nearly done work lists completable pull requests first, then reviews, then failing checks', () => {
  const plan = planRecovery({ items: midSprintItems, members: midSprintMembers, daysLeft: 8 })

  assert.deepEqual(plan.finish.map((idea: { itemId: number; kind: string }) => [idea.itemId, idea.kind]), [
    [4748, 'complete'], [4790, 'complete'], [4934, 'review'], [4821, 'failing'],
  ])
})

test('blocked and quiet items are listed with blocked first, and only past their thresholds', () => {
  const items = [
    ...midSprintItems,
    item(5001, 'b', 3, 'dz', { idleWorkingDays: 4 }),
    item(5002, 'a', 3, 'dz', { idleWorkingDays: 2 }),
  ]
  const plan = planRecovery({ items, members: midSprintMembers, daysLeft: 8 })

  assert.deepEqual(plan.stalled.map((idea: { itemId: number; kind: string }) => [idea.itemId, idea.kind]), [[4710, 'blocked'], [4871, 'quiet']])
})

test('trim candidates are the long-blocked first, then what nobody has room for, and appear only once it is not too early', () => {
  const plan = planRecovery({ items: midSprintItems, members: midSprintMembers, daysLeft: 8 })
  assert.deepEqual(plan.trim.map((idea: { itemId: number }) => idea.itemId), [4710, 4949, 4815])
  assert.deepEqual(plan.order, ['finish', 'stalled', 'assign', 'rebalance', 'trim'])

  const early = planRecovery({ items: midSprintItems, members: midSprintMembers, daysLeft: 10 })
  assert.equal(early.tooEarly, true)
  assert.deepEqual(early.trim, [])
  assert.equal(early.assign.length, 2)
  assert.equal(early.noFit.length, 2)
})

test('late in the sprint, trimming moves up and any not-started item can go, lowest priority first', () => {
  const plan = planRecovery({ items: midSprintItems, members: midSprintMembers.map((entry) => member(entry.key, 3)), daysLeft: 3 })

  assert.deepEqual(plan.order, ['finish', 'stalled', 'trim', 'assign', 'rebalance'])
  const trim = plan.trim.map((idea: { itemId: number; reason: { kind: string } }) => [idea.itemId, idea.reason.kind])
  assert.deepEqual(trim[0], [4710, 'blocked'])
  const notStarted = trim.filter(([, kind]: [number, string]) => kind === 'not-started').map(([id]: [number, string]) => id)
  // Priority 3 before priority 2, and the larger of the two first.
  assert.deepEqual(notStarted.slice(0, 2), [4931, 4932])
})

test('someone who is out today gets no label and no work, and a lane with no days left is not offered work', () => {
  const members = [member('ae'), member('bn', 7, true), member('cm', 0)]
  const items = [item(1, 'n', 1, null, { handOutRank: 0 }), item(2, 'a', 3, 'ae'), item(3, 'a', 3, 'bn'), item(4, 'a', 3, 'cm')]
  const plan = planRecovery({ items, members, daysLeft: 8 })

  assert.equal(plan.loads.get('bn').label, null)
  assert.equal(plan.loads.get('cm').label, null)
  assert.deepEqual(plan.assign.map((idea: { to: string }) => idea.to), ['ae'])
  const candidates = plan.assign[0].candidates
  assert.deepEqual(candidates.map((candidate: { memberKey: string; fits: boolean }) => [candidate.memberKey, candidate.fits]), [['ae', true], ['bn', false], ['cm', false]])
  assert.equal(candidates[1].outToday, true)
})

test('offers are planned together, so one person is not offered everything', () => {
  const members = [member('ae', 10), member('bn', 10)]
  const items = [
    item(1, 'n', 2, null, { handOutRank: 0 }), item(2, 'n', 2, null, { handOutRank: 1 }), item(3, 'n', 2, null, { handOutRank: 2 }),
    item(4, 'n', 2, null, { handOutRank: 3 }),
  ]
  const plan = planRecovery({ items, members, daysLeft: 10 })

  assert.deepEqual(plan.assign.map((idea: { to: string }) => idea.to).sort(), ['ae', 'ae', 'bn', 'bn'])
})

test('an item with no estimate counts as a typical one rather than as free', () => {
  const members = [member('ae', 4), member('bn', 4)]
  const items = [
    item(1, 'n', 5, 'ae'), item(2, 'n', 5, 'bn'), item(3, 'n', 5, 'bn'), item(4, 'n', null, 'ae'),
    item(5, 'n', null, null, { handOutRank: 0 }),
  ]
  const plan = planRecovery({ items, members, daysLeft: 4 })

  assert.equal(plan.typicalEffort, 5)
  assert.equal(plan.loads.get('ae').load, 10)
  // Counted as free it would fit (10 / 4 is exactly an even share); counted as typical it pushes ae past one.
  assert.equal(itemFitsMember(plan, 'ae', items[4]), false)
})

test('Quick assign suggestions are the unassigned items that fit a person, most urgent first', () => {
  const plan = planRecovery({ items: midSprintItems, members: midSprintMembers, daysLeft: 8 })
  const pool = midSprintItems.filter((entry) => entry.handOutRank !== null)

  assert.deepEqual(suggestItemsForMember(plan, 'cm', pool).map((entry: { id: number }) => entry.id), [4882, 4951])
  assert.deepEqual(suggestItemsForMember(plan, 'bn', pool), [])
  assert.deepEqual(suggestItemsForMember(plan, 'someone-else', pool), [])
  assert.equal(itemFitsMember(plan, 'bn', pool[0]), false)
})

test('hidden ideas are left out of the visible ones', () => {
  const plan = planRecovery({ items: midSprintItems, members: midSprintMembers, daysLeft: 8 })
  const visible = getVisibleIdeas(plan, (key: string) => key === 'assign:4882' || key === 'trim:4949')

  assert.deepEqual(visible.assign.map((idea: { itemId: number }) => idea.itemId), [4951])
  assert.deepEqual(visible.trim.map((idea: { itemId: number }) => idea.itemId), [4710, 4815])
  assert.equal(visible.finish.length, plan.finish.length)
})

test('the trim pick stops at the first items that lift the forecast out of at risk, or says it is not enough', () => {
  const candidates = [{ itemId: 1 }, { itemId: 2 }, { itemId: 3 }]
  const share = (ids: readonly number[]) => 0.5 + ids.length * 0.1

  assert.deepEqual(pickTrimToRecover(candidates, share), { itemIds: [1, 2], share: 0.7, enough: true })
  assert.deepEqual(pickTrimToRecover(candidates, () => 0.4), { itemIds: [1, 2, 3], share: 0.4, enough: false })
  assert.deepEqual(pickTrimToRecover(candidates, () => 0.8), { itemIds: [], share: 0.8, enough: true })
})

test('idle days count only the weekdays since the change', () => {
  // Wednesday: a change on Monday leaves Tuesday and Wednesday.
  assert.equal(countIdleWorkingDays(2, new Date(2026, 11, 9)), 2)
  // Monday after a Friday change: Saturday and Sunday don't count, so only Monday does.
  assert.equal(countIdleWorkingDays(3, new Date(2026, 11, 14)), 1)
  assert.equal(countIdleWorkingDays(0, new Date(2026, 11, 14)), 0)
  assert.equal(countIdleWorkingDays(14, new Date(2026, 11, 14)), 10)
})

test('trimming is first suggested on the day with fewer than ten working days left', () => {
  // Sprint ends Friday Dec 18; nine working days remain, counting that day, from Tuesday Dec 8.
  assert.equal(getTrimRecheckDate(new Date(2026, 11, 18)).toDateString(), new Date(2026, 11, 8).toDateString())
})
