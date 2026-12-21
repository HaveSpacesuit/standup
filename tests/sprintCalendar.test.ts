import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { fetchTeamMembers } = await server.ssrLoadModule('/src/ado/teamMembersApi.ts')
const {
  findCalendarMember,
  getCalendarDays,
  getSprintDaysOffChangeCount,
  getSprintMemberPreview,
  getSprintWorkingDays,
  splitCalendarRangeBySprint,
  startOfCalendarWeek,
} = await server.ssrLoadModule('/src/features/standup/utils/sprintCalendar.ts')

const firstSprint = {
  id: 'sprint-1',
  path: 'Project\\Sprint 1',
  name: 'Sprint 1',
  startDate: '2026-10-19T00:00:00Z',
  finishDate: '2026-10-23T00:00:00Z',
}
const secondSprint = {
  id: 'sprint-2',
  path: 'Project\\Sprint 2',
  name: 'Sprint 2',
  startDate: '2026-10-26T00:00:00Z',
  finishDate: '2026-10-30T00:00:00Z',
}

test('calendar roster matches prefer the Azure DevOps ID and require an unambiguous sign-in otherwise', async () => {
  const person = { id: 'source', displayName: 'Alex', uniqueName: 'alex@example.com' }
  const roster = await fetchTeamMembers({
    request: async () => ({ value: [
      { identity: { ...person, id: 'other', uniqueName: 'ALEX@example.com' } },
      { ...person, id: 'SOURCE', displayName: 'Alex Rivera' },
    ] }),
  }, { orgName: 'org', projectName: 'Project', teamName: 'Mobile' })

  assert.equal(findCalendarMember(roster, person)?.id, 'SOURCE')
  assert.equal(findCalendarMember([roster[0]], person)?.id, 'other')
  assert.equal(findCalendarMember(roster, { ...person, id: 'different' }), undefined)
  assert.equal(findCalendarMember([{ displayName: 'Alex', id: 'unrelated' }], person), undefined)
})

test('builds a Sunday-first four-week calendar window', () => {
  const start = startOfCalendarWeek(new Date(2026, 9, 21))
  const days = getCalendarDays(start, 28)

  assert.equal(days.length, 28)
  assert.equal(days[0].getDay(), 0)
  assert.equal(days[0].getDate(), 18)
  assert.equal(days[27].getDate(), 14)
  assert.equal(days[27].getMonth(), 10)
})

test('splits weekday edit ranges across sprint boundaries and skips weekends', () => {
  const result = splitCalendarRangeBySprint('2026-10-23', '2026-10-27', [firstSprint, secondSprint])

  assert.equal(result.error, null)
  assert.deepEqual(result.segments.map(({ iteration, startDate, finishDate, workingDays }) => ({
    id: iteration.id,
    startDate,
    finishDate,
    workingDays,
  })), [
    { id: 'sprint-1', startDate: '2026-10-23', finishDate: '2026-10-23', workingDays: 1 },
    { id: 'sprint-2', startDate: '2026-10-26', finishDate: '2026-10-27', workingDays: 2 },
  ])
})

test('rejects uncovered or overlapping weekdays before edits', () => {
  const gap = { ...secondSprint, startDate: '2026-10-27T00:00:00Z' }
  const overlap = { ...secondSprint, startDate: '2026-10-23T00:00:00Z' }

  assert.match(splitCalendarRangeBySprint('2026-10-23', '2026-10-27', [firstSprint, gap]).error ?? '', /No sprint covers 2026-10-26/)
  assert.match(splitCalendarRangeBySprint('2026-10-23', '2026-10-27', [firstSprint, overlap]).error ?? '', /More than one sprint covers 2026-10-23/)
})

test('excludes weekends and team days off, but not individual absences, from sprint totals', () => {
  const totals = getSprintWorkingDays(
    { ...firstSprint, finishDate: '2026-10-30T00:00:00Z' },
    { teamDays: ['2026-10-21', '2026-10-23'], members: [{ identity: { displayName: 'Alex' }, days: ['2026-10-22'] }] },
    new Date(2026, 9, 22),
  )

  assert.deepEqual(totals, { total: 8, remaining: 6 })
})

test('previews only the days that would change for the chosen person or team', () => {
  const [segment] = splitCalendarRangeBySprint('2026-10-20', '2026-10-22', [firstSprint]).segments
  const daysOff = {
    teamDays: ['2026-10-21'],
    members: [{ identity: { id: 'alex' }, days: ['2026-10-19', '2026-10-21', '2026-10-22'] }],
  }
  const alex = { kind: 'member', memberId: 'alex' }

  assert.equal(getSprintDaysOffChangeCount(segment, daysOff, alex, 'add'), 1)
  assert.equal(getSprintDaysOffChangeCount(segment, daysOff, alex, 'remove'), 2)
  assert.equal(getSprintDaysOffChangeCount(segment, daysOff, { kind: 'team' }, 'add'), 2)
  assert.equal(getSprintDaysOffChangeCount(segment, daysOff, { kind: 'team' }, 'remove'), 1)
})

test('distinguishes a no-op edit from missing sprint capacity', () => {
  const [segment] = splitCalendarRangeBySprint('2026-10-20', '2026-10-20', [firstSprint]).segments
  const daysOff = { teamDays: ['2026-10-20'], members: [{ identity: { id: 'alex' }, days: [] }] }

  assert.equal(getSprintDaysOffChangeCount(segment, daysOff, { kind: 'team' }, 'add'), 0)
  assert.equal(getSprintDaysOffChangeCount(segment, daysOff, { kind: 'member', memberId: 'alex' }, 'remove'), 0)
  assert.equal(getSprintDaysOffChangeCount(segment, daysOff, { kind: 'member', memberId: 'sam' }, 'add'), null)
  const duplicate = { ...daysOff, members: [...daysOff.members, ...daysOff.members] }
  assert.equal(getSprintDaysOffChangeCount(segment, duplicate, { kind: 'member', memberId: 'alex' }, 'add'), null)
})

test('shows up to four teammates before reserving the last row for overflow', () => {
  assert.deepEqual(getSprintMemberPreview(['Alex', 'Bailey', 'Taylor']), {
    visible: ['Alex', 'Bailey', 'Taylor'],
    hiddenCount: 0,
  })
  assert.deepEqual(getSprintMemberPreview(['Alex', 'Bailey', 'Taylor', 'Sam']), {
    visible: ['Alex', 'Bailey', 'Taylor', 'Sam'],
    hiddenCount: 0,
  })
  assert.deepEqual(getSprintMemberPreview(['Alex', 'Bailey', 'Taylor', 'Sam', 'Lee']), {
    visible: ['Alex', 'Bailey', 'Taylor'],
    hiddenCount: 2,
  })
})
