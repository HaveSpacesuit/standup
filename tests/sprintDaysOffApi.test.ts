import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { AdoRequestOptions } from '../src/ado/httpClient.ts'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { fetchSprintDaysOff, fetchSprintDaysOffForCalendar, updateSprintDaysOffRange } =
  await server.ssrLoadModule('/src/ado/sprintDaysOffApi.ts')

const team = { orgName: 'org', projectName: 'Project', teamName: 'Team', iterationPath: 'Project\\Team' }
// Oct 19 2026 is a Monday.
const iteration = { id: 'iter-1', startDate: '2026-10-19T00:00:00Z', finishDate: '2026-10-30T00:00:00Z' }

function createClient(responses: { capacities?: unknown; teamDaysOff?: unknown }) {
  const requests: AdoRequestOptions[] = []
  const client = {
    request: async <T>(options: AdoRequestOptions): Promise<T> => {
      requests.push(options)
      if (options.path.includes('/_apis/projects/')) {
        return { id: 'team-guid' } as T
      }

      const response = options.path.endsWith('/capacities') ? responses.capacities : responses.teamDaysOff
      if (response instanceof Error) {
        throw response
      }
      return response as T
    },
    requestPage: async () => { throw new Error('Unexpected paginated request') },
  }
  return { client, requests }
}

function createWriteClient() {
  const requests: AdoRequestOptions[] = []
  const capacities = {
    teamMembers: [member('Alex', [{ start: '2026-10-20', end: '2026-10-20' }])],
  }
  const teamDaysOff = { daysOff: [{ start: '2026-10-28', end: '2026-10-28' }] }
  const client = {
    request: async <T>(options: AdoRequestOptions): Promise<T> => {
      requests.push(options)
      if (options.path.includes('/_apis/projects/')) return { id: 'team-guid' } as T
      if (options.method === 'PATCH') {
        const body = options.body as { activities?: unknown[]; daysOff: Array<{ start: string; end: string }> }
        if (options.path.endsWith('/capacities/Alex-id')) {
          capacities.teamMembers[0].daysOff = body.daysOff
        } else if (options.path.endsWith('/teamdaysoff')) {
          teamDaysOff.daysOff = body.daysOff
        }
        return {} as T
      }
      if (options.path.endsWith('/capacities')) return capacities as T
      if (options.path.endsWith('/teamdaysoff')) return teamDaysOff as T
      throw new Error(`Unexpected request: ${options.method} ${options.path}`)
    },
    requestPage: async () => { throw new Error('Unexpected paginated request') },
  }
  return { client, requests, capacities, teamDaysOff }
}

const member = (name: string, daysOff: Array<{ start: string; end: string }>, extra: Record<string, unknown> = {}) => ({
  teamMember: { id: `${name}-id`, displayName: name, uniqueName: `${name.toLowerCase()}@example.com` },
  activities: [{ capacityPerDay: 3, name: 'Development' }],
  daysOff,
  ...extra,
})

test('reads the team and member days off from the sprint iteration', async () => {
  const { client, requests } = createClient({
    capacities: { teamMembers: [member('Alex', [{ start: '2026-10-22T00:00:00Z', end: '2026-10-23T00:00:00Z' }]), member('Billy', [])] },
    teamDaysOff: { daysOff: [{ start: '2026-10-28T00:00:00Z', end: '2026-10-28T00:00:00Z' }] },
  })

  const result = await fetchSprintDaysOff(client, team, iteration)

  assert.deepEqual(result, {
    teamDays: ['2026-10-28'],
    members: [{ identity: { id: 'Alex-id', displayName: 'Alex', uniqueName: 'alex@example.com' }, days: ['2026-10-22', '2026-10-23'] }],
  })
  const paths = requests.map((request) => request.path)
  assert.ok(paths.includes('/Project/team-guid/_apis/work/teamsettings/iterations/iter-1/capacities'))
  assert.ok(paths.includes('/Project/team-guid/_apis/work/teamsettings/iterations/iter-1/teamdaysoff'))
})

test('never carries capacity per day into the result', async () => {
  const { client } = createClient({
    capacities: { teamMembers: [member('Alex', [{ start: '2026-10-20', end: '2026-10-20' }])], totalCapacityPerDay: 24 },
    teamDaysOff: { daysOff: [] },
  })

  const result = await fetchSprintDaysOff(client, team, iteration)

  assert.doesNotMatch(JSON.stringify(result), /capacity/i)
})

test('counts only weekdays inside the sprint, by each range’s date part', async () => {
  const { client } = createClient({
    capacities: {
      teamMembers: [member('Alex', [
        // Fri through the next Mon: the weekend isn't a working day.
        { start: '2026-10-23T00:00:00Z', end: '2026-10-26T00:00:00Z' },
        // Starts before the sprint and ends after it, so only the sprint's own weekdays count.
        { start: '2026-10-16T00:00:00Z', end: '2026-10-20T00:00:00Z' },
        { start: '2026-10-30T00:00:00Z', end: '2026-11-04T00:00:00Z' },
        // A single weekend day and a day fully outside the sprint add nothing.
        { start: '2026-10-24T00:00:00Z', end: '2026-10-24T00:00:00Z' },
        { start: '2026-11-10T00:00:00Z', end: '2026-11-10T00:00:00Z' },
      ])],
    },
    teamDaysOff: { daysOff: [] },
  })

  const result = await fetchSprintDaysOff(client, team, iteration)

  assert.deepEqual(result.members[0].days, ['2026-10-19', '2026-10-20', '2026-10-23', '2026-10-26', '2026-10-30'])
})

test('skips malformed entries instead of failing', async () => {
  const { client } = createClient({
    capacities: {
      teamMembers: [
        { teamMember: { displayName: 'Nameless days' }, daysOff: [{ start: 'not a date', end: 'also not' }, {}, null] },
        { daysOff: [{ start: '2026-10-20', end: '2026-10-20' }] },
        member('Alex', [{ start: '2026-10-20', end: '2026-10-20' }]),
      ],
    },
    teamDaysOff: {},
  })

  const result = await fetchSprintDaysOff(client, team, iteration)

  assert.deepEqual(result.teamDays, [])
  assert.deepEqual(result.members.map((entry: { identity: { displayName: string } }) => entry.identity.displayName), ['Alex'])
})

test('keeps one endpoint’s days when the other fails, and throws when both do', async () => {
  const failed = new Error('HTTP 403')
  const teamOnly = createClient({ capacities: failed, teamDaysOff: { daysOff: [{ start: '2026-10-28', end: '2026-10-28' }] } })
  assert.deepEqual(await fetchSprintDaysOff(teamOnly.client, team, iteration), { teamDays: ['2026-10-28'], members: [] })

  const membersOnly = createClient({ capacities: { teamMembers: [member('Alex', [{ start: '2026-10-20', end: '2026-10-20' }])] }, teamDaysOff: failed })
  assert.equal((await fetchSprintDaysOff(membersOnly.client, team, iteration)).members.length, 1)

  const neither = createClient({ capacities: failed, teamDaysOff: failed })
  await assert.rejects(() => fetchSprintDaysOff(neither.client, team, iteration), /403/)
})

test('refuses to read a sprint without an ID or dates, without calling ADO', async () => {
  const { client, requests } = createClient({ capacities: {}, teamDaysOff: {} })

  await assert.rejects(() => fetchSprintDaysOff(client, team, { ...iteration, id: undefined }))
  await assert.rejects(() => fetchSprintDaysOff(client, team, { ...iteration, finishDate: undefined }))
  assert.equal(requests.length, 0)
})

test('calendar retains the capacity photo for people without a roster photo', async () => {
  const alex = member('Alex', [{ start: '2026-10-20', end: '2026-10-20' }])
  const imageUrl = 'https://dev.azure.com/org/_apis/profile/MemberAvatars/alex'
  const { client } = createClient({
    capacities: { teamMembers: [{ ...alex, teamMember: { ...alex.teamMember, imageUrl } }] },
    teamDaysOff: { daysOff: [] },
  })

  const result = await fetchSprintDaysOffForCalendar(client, team, iteration)
  assert.equal(result.members[0].identity.imageUrl, imageUrl)
})

test('calendar reads require both complete endpoint payloads', async () => {
  const missingCapacity = createClient({
    capacities: {},
    teamDaysOff: { daysOff: [] },
  })
  await assert.rejects(
    () => fetchSprintDaysOffForCalendar(missingCapacity.client, team, iteration),
    /incomplete sprint capacity data/,
  )

  const missingTeamDays = createClient({
    capacities: { teamMembers: [] },
    teamDaysOff: {},
  })
  await assert.rejects(
    () => fetchSprintDaysOffForCalendar(missingTeamDays.client, team, iteration),
    /incomplete sprint capacity data/,
  )
})

test('calendar reads reject malformed days-off data instead of treating it as empty', async () => {
  const { client } = createClient({
    capacities: { teamMembers: [member('Alex', [{ start: 'not-a-date', end: 'not-a-date' }])] },
    teamDaysOff: { daysOff: [] },
  })

  await assert.rejects(() => fetchSprintDaysOffForCalendar(client, team, iteration), /invalid start date/)
})

test('undoing added member days preserves overlapping dates, unrelated edits and the latest activities', async () => {
  const { client, requests, capacities } = createWriteClient()
  const activitiesBefore = capacities.teamMembers[0].activities

  const undo = await updateSprintDaysOffRange(
    client,
    { ...team, id: 'team-guid' },
    iteration,
    {
      target: { kind: 'member', memberId: 'Alex-id' },
      action: 'add',
      startDate: '2026-10-20',
      finishDate: '2026-10-22',
    },
  )

  const patch = requests.find((request) => request.method === 'PATCH')
  assert.ok(patch)
  assert.equal(patch.path.endsWith('/capacities/Alex-id'), true)
  assert.deepEqual((patch.body as { activities: unknown[] }).activities, activitiesBefore)
  assert.deepEqual(capacities.teamMembers[0].daysOff, [
    { start: '2026-10-20T00:00:00Z', end: '2026-10-22T00:00:00Z' },
  ])
  assert.ok(undo)
  capacities.teamMembers[0].daysOff.push({ start: '2026-10-26', end: '2026-10-26' })
  capacities.teamMembers[0].activities = [{ capacityPerDay: 4, name: 'Development' }]
  await undo()
  assert.deepEqual(capacities.teamMembers[0].daysOff, [
    { start: '2026-10-20T00:00:00Z', end: '2026-10-20T00:00:00Z' },
    { start: '2026-10-26T00:00:00Z', end: '2026-10-26T00:00:00Z' },
  ])
  assert.deepEqual(requests.findLast((request) => request.method === 'PATCH')?.body, {
    activities: capacities.teamMembers[0].activities, daysOff: capacities.teamMembers[0].daysOff,
  })
})

test('a Friday through Monday edit only changes the two weekdays in the preview', async () => {
  const { client, capacities } = createWriteClient()
  const profile = { ...team, id: 'team-guid' }
  const person = capacities.teamMembers[0]
  person.daysOff = []
  const change = {
    target: { kind: 'member', memberId: 'Alex-id' },
    startDate: '2026-10-23',
    finishDate: '2026-10-26',
  } as const

  await updateSprintDaysOffRange(client, profile, iteration, { ...change, action: 'add' })
  assert.deepEqual(person.daysOff, [
    { start: '2026-10-23T00:00:00Z', end: '2026-10-23T00:00:00Z' },
    { start: '2026-10-26T00:00:00Z', end: '2026-10-26T00:00:00Z' },
  ])

  person.daysOff = [{ start: '2026-10-23', end: '2026-10-25' }]
  const undo = await updateSprintDaysOffRange(client, profile, iteration, { ...change, action: 'remove' })
  assert.deepEqual(person.daysOff, [{ start: '2026-10-24T00:00:00Z', end: '2026-10-25T00:00:00Z' }])
  assert.ok(undo)
  await undo()
  assert.deepEqual(person.daysOff, [{ start: '2026-10-23T00:00:00Z', end: '2026-10-25T00:00:00Z' }], 'undo must not add Monday, which was never removed')
})

test('no-op days off do not produce undo, and a conflicting undo does not patch the schedule', async () => {
  const { client, requests, teamDaysOff } = createWriteClient()
  const profile = { ...team, id: 'team-guid' }
  const change = {
    target: { kind: 'team' }, action: 'add',
    startDate: '2026-10-28', finishDate: '2026-10-28',
  } as const
  assert.equal(await updateSprintDaysOffRange(client, profile, iteration, change), null)
  assert.equal(requests.filter(({ method }) => method === 'PATCH').length, 0)
  const undo = await updateSprintDaysOffRange(client, profile, iteration, { ...change, finishDate: '2026-10-30' })
  assert.ok(undo)
  teamDaysOff.daysOff = [{ start: '2026-10-28', end: '2026-10-29' }]
  await assert.rejects(undo, /days off changed.*was not undone/)
  assert.equal(requests.filter(({ method }) => method === 'PATCH').length, 1)
})
