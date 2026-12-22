import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { createSprintAvailability } = await server.ssrLoadModule('/src/features/standup/utils/sprintAvailability.ts')

const alex = { displayName: 'Alex Rivera', uniqueName: 'alex@example.com' }
const billy = { displayName: 'Billy Chen', uniqueName: 'billy@example.com' }
const casey = { displayName: 'Casey Ng', uniqueName: 'casey@example.com' }

const daysOff = {
  teamDays: ['2026-10-28'],
  members: [
    { identity: { id: 'a', displayName: 'Alex Rivera', uniqueName: 'ALEX@example.com' }, days: ['2026-10-20', '2026-10-21'] },
    { identity: { id: 'b', displayName: 'Billy Chen', uniqueName: 'billy@example.com' }, days: ['2026-10-21'] },
  ],
}

test('the working share is the part of the team not out on that day', () => {
  const availability = createSprintAvailability(daysOff, [alex, billy, casey])

  assert.equal(availability.memberCount, 3)
  assert.equal(availability.workingShare(new Date(2026, 9, 19)), 1)
  assert.ok(Math.abs(availability.workingShare(new Date(2026, 9, 20)) - 2 / 3) < 1e-9)
  assert.ok(Math.abs(availability.workingShare(new Date(2026, 9, 21)) - 1 / 3) < 1e-9)
})

test('a team day off leaves nobody working, however many people are counted', () => {
  assert.equal(createSprintAvailability(daysOff, [alex, billy, casey]).workingShare(new Date(2026, 9, 28)), 0)
  assert.equal(createSprintAvailability(daysOff, []).workingShare(new Date(2026, 9, 28)), 0)
})

test('with no people to measure, only team days reduce the share', () => {
  assert.equal(createSprintAvailability(daysOff, []).workingShare(new Date(2026, 9, 20)), 1)
})

test('people match the capacity page by account or name, ignoring case', () => {
  const availability = createSprintAvailability(daysOff, [alex])

  assert.equal(availability.workingShare(new Date(2026, 9, 20)), 0)
  assert.deepEqual(availability.daysOffFor({ displayName: 'alex rivera' }), ['2026-10-20', '2026-10-21', '2026-10-28'])
  assert.deepEqual(availability.daysOffFor({ uniqueName: 'Billy@Example.com' }), ['2026-10-21', '2026-10-28'])
})

test('people match sprint capacity by Azure DevOps identity when their profile text changed', () => {
  const availability = createSprintAvailability(daysOff, [
    { id: 'a', displayName: 'Rivera, Alex', uniqueName: 'new@example.com' },
  ])

  assert.deepEqual(availability.daysOffFor({ id: 'A' }), ['2026-10-20', '2026-10-21', '2026-10-28'])
})

test('someone missing from the capacity page is out only on team days', () => {
  const availability = createSprintAvailability(daysOff, [casey])

  assert.deepEqual(availability.daysOffFor(casey), ['2026-10-28'])
  assert.equal(availability.workingShare(new Date(2026, 9, 20)), 1)
})

test('narrowing the people narrows the share', () => {
  const everyone = createSprintAvailability(daysOff, [alex, billy, casey])
  const justBilly = createSprintAvailability(daysOff, [billy])

  assert.ok(everyone.workingShare(new Date(2026, 9, 20)) < 1)
  assert.equal(justBilly.workingShare(new Date(2026, 9, 20)), 1)
})
