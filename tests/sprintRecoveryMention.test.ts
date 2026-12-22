import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const {
  findMention,
  getDefaultMentionText,
  getFirstName,
  getMentionCandidates,
  getMentionCommentContent,
} = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoveryMention.ts')

const GUID = '11111111-2222-3333-4444-555555555555'

test('the default text mentions the first name, however the name is written', () => {
  assert.equal(getFirstName('Alex Smith'), 'Alex')
  assert.equal(getFirstName('Smith, Alex'), 'Alex')
  assert.equal(getFirstName('Alex'), 'Alex')
  assert.equal(getDefaultMentionText('Alex Smith'), '@Alex, this PR is waiting on a review. Can you prioritize it?')
})

test('a mention is found by first or full name, and never inside a longer name', () => {
  assert.deepEqual(findMention('Hi @alex, ready?', 'Alex Smith'), { start: 3, end: 8 })
  assert.deepEqual(findMention('Hi @Alex Smith, ready?', 'Alex Smith'), { start: 3, end: 14 })
  assert.equal(findMention('Hi @Alexander, ready?', 'Alex Smith'), null)
  assert.equal(findMention('Hi Alex, ready?', 'Alex Smith'), null)
})

test('the posted comment writes the @name as the person\'s identity mention, and only that one place', () => {
  assert.equal(
    getMentionCommentContent('@Alex, this PR is waiting on a review. Can you prioritize it?', 'Alex Smith', GUID),
    `@<${GUID}>, this PR is waiting on a review. Can you prioritize it?`,
  )
  assert.equal(
    getMentionCommentContent('Could you look? @Alex Smith, thanks', 'Alex Smith', GUID),
    `Could you look? @<${GUID}>, thanks`,
  )
  assert.equal(getMentionCommentContent('No mention here', 'Alex Smith', GUID), 'No mention here', 'a text without the mention posts as written')
})

const load = (label: string | null, outToday = false, name = 'x') => ({ label, load: 0, member: { key: name, name, daysLeft: 5, outToday } })
const plan = {
  loads: new Map([
    ['alex smith', load('full-plate', false, 'Alex Smith')],
    ['billy nye', load('wrapping-up', false, 'Billy Nye')],
    ['casey moon', load('has-room', true, 'Casey Moon')],
    ['dana zed', load(null, false, 'Dana Zed')],
    ['eli park', load('has-room', false, 'Eli Park')],
  ]),
}
const identities = new Map([
  ['alex smith', { displayName: 'Alex Smith', uniqueName: 'alex@example.com' }],
  ['billy nye', { displayName: 'Billy Nye', uniqueName: 'billy@example.com' }],
  ['casey moon', { displayName: 'Casey Moon', uniqueName: 'casey@example.com' }],
  ['dana zed', { displayName: 'Dana Zed', uniqueName: 'dana@example.com' }],
  ['eli park', { displayName: 'Eli Park', uniqueName: 'eli@example.com' }],
])
const reviewer = (id: string, displayName: string, uniqueName: string, extra = {}) => ({ id, displayName, uniqueName, isContainer: false, vote: 0, ...extra })

test('who to ask: reviewers on the board who haven\'t voted, wrapping up first and anyone out last', () => {
  const reviewers = [
    reviewer('1', 'Alex Smith', 'alex@example.com'),
    reviewer('2', 'Billy Nye', 'billy@example.com'),
    reviewer('3', 'Casey Moon', 'casey@example.com'),
    reviewer('4', 'Dana Zed', 'dana@example.com'),
    reviewer('5', 'Eli Park', 'eli@example.com'),
    reviewer('6', 'Not On Board', 'nobody@example.com'),
    reviewer('7', 'ProjectWise Team', 'team', { isContainer: true }),
  ]

  assert.deepEqual(
    getMentionCandidates({ reviewers, plan, identities }).map((candidate: { name: string }) => candidate.name),
    ['Billy Nye', 'Eli Park', 'Dana Zed', 'Alex Smith', 'Casey Moon'],
  )
})

test('who to ask leaves out people who already voted, the author, and the item\'s owner', () => {
  const reviewers = [
    reviewer('1', 'Alex Smith', 'alex@example.com', { vote: 10 }),
    reviewer('2', 'Billy Nye', 'billy@example.com'),
    reviewer('4', 'Dana Zed', 'dana@example.com'),
    reviewer('5', 'Eli Park', 'eli@example.com'),
  ]

  assert.deepEqual(
    getMentionCandidates({ reviewers, plan, identities, authorId: '2', excludeLaneKeys: ['dana zed'] }).map((candidate: { id: string }) => candidate.id),
    ['5'],
  )
  assert.deepEqual(getMentionCandidates({ reviewers: [], plan, identities }), [])
})

test('reviewers match lanes by Azure DevOps identity when their name and account differ', () => {
  const identitiesWithIds = new Map([
    ['alex smith', { id: '1', displayName: 'Alex Smith', uniqueName: 'old@example.com' }],
    ['billy nye', { id: '2', displayName: 'Billy Nye', uniqueName: 'billy@example.com' }],
  ])
  const candidate = getMentionCandidates({
    reviewers: [reviewer('1', 'Smith, Alex', 'new@example.com')],
    plan,
    identities: identitiesWithIds,
  })

  assert.deepEqual(candidate.map(({ name, laneKey }) => ({ name, laneKey })), [{ name: 'Smith, Alex', laneKey: 'alex smith' }])
})
