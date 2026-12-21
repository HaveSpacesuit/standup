import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { getPullRequestsForView, hasAttentionFacet, isReadyForCurrentUser, countSharedFailingChecks, summarizePullRequestQueue } =
  await server.ssrLoadModule('/src/features/standup/utils/teamPullRequestViews.ts')
const { getPullRequestActivityLine, getPullRequestChecksLine, getPullRequestGateProgress, getPullRequestTableStep } =
  await server.ssrLoadModule('/src/features/standup/components/pullRequestTableDisplay.ts')
const { filterPullRequests, formatPullRequestCount, getPullRequestVisibleText } =
  await server.ssrLoadModule('/src/features/standup/utils/pullRequestFilter.ts')
const { getPullRequestProgress } = await server.ssrLoadModule('/src/features/standup/components/developmentCardDisplay.ts')
const { addPullRequestReviewWait, applyPullRequestReviewWaits, prunePullRequestReviewWaits, removePullRequestReviewWait } =
  await server.ssrLoadModule('/src/features/standup/utils/pullRequestReviewWaits.ts')
const { getToReviewEntries } = await server.ssrLoadModule('/src/features/standup/utils/inboxEntries.ts')

function pr(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    title: 'PR',
    url: 'https://dev.azure.com/org/project/_git/repo/pullrequest/1',
    repositoryName: 'repo',
    createdAt: '2025-01-01T00:00:00Z',
    author: { id: 'author-id', displayName: 'Author' },
    isDraft: false,
    reviewers: [{ id: 'reviewer-id', isContainer: false, vote: 0 }],
    summary: {
      id: 1,
      title: 'PR',
      url: 'https://dev.azure.com/org/project/_git/repo/pullrequest/1',
      reviewPolicy: { requiredApprovals: 1, state: 'failing' },
      checks: { state: 'none', total: 0, passing: 0, pending: 0, failing: 0, failingNames: [], checks: [] },
    },
    linkedWorkItems: [],
    workItemsUnavailable: false,
    ...overrides,
  }
}

test('Ready for your review requires an outstanding direct or group review and clear required checks', () => {
  const direct = pr({ reviewers: [{ id: 'me', isContainer: false, vote: 0 }] })
  const group = pr({ reviewers: [{ id: 'group', isContainer: true, vote: 0, assignedToCurrentUserGroup: true }] })
  const alreadyApproved = pr({ reviewers: [{ id: 'me', isContainer: false, vote: 10 }] })
  const pendingCheck = pr({
    reviewers: [{ id: 'me', isContainer: false, vote: 0 }],
    summary: { ...pr().summary, checks: { state: 'pending', checks: [{ name: 'CI', state: 'pending', optional: false, expired: false, source: 'build' }] } },
  })
  const unknownChecks = pr({
    reviewers: [{ id: 'me', isContainer: false, vote: 0 }],
    summary: { ...pr().summary, checks: { state: 'unavailable', checks: [] } },
  })
  const unknownAuthor = pr({
    author: undefined,
    reviewers: [{ id: 'me', isContainer: false, vote: 0 }],
  })

  assert.equal(isReadyForCurrentUser(direct, 'ME'), true)
  assert.equal(isReadyForCurrentUser(group, 'me'), true)
  assert.equal(isReadyForCurrentUser(alreadyApproved, 'me'), false)
  assert.equal(isReadyForCurrentUser(pendingCheck, 'me'), false)
  assert.equal(isReadyForCurrentUser(unknownChecks, 'me'), false)
  assert.equal(isReadyForCurrentUser(unknownAuthor, 'me'), false)
  assert.deepEqual(getPullRequestsForView([direct, group, alreadyApproved], 'ready-for-me', 'me').map((item) => item.id), [1, 1])
})

test('My PRs matches author identity and excludes other authors', () => {
  const own = pr({ id: 2, author: { id: 'me' } })
  const other = pr({ id: 3, author: { id: 'someone-else' } })
  assert.deepEqual(getPullRequestsForView([own, other], 'my-pull-requests', 'ME'), [own])
  assert.deepEqual(getPullRequestsForView([own, other], 'my-pull-requests'), [])
})

test('only My PRs shows drafts and my PRs outside the team-or-me review queue', () => {
  const published = pr({ id: 1, author: { id: 'me' } })
  const draftForTeam = pr({ id: 2, author: { id: 'me' }, isDraft: true })
  const ownUnreviewed = pr({ id: 3, author: { id: 'me' }, reviewers: [], outsideReviewQueue: true })
  const ownDraft = pr({ id: 4, author: { id: 'me' }, isDraft: true, reviewers: [], outsideReviewQueue: true })
  const colleagueDraft = pr({
    id: 5, isDraft: true, reviewers: [{ id: 'team', isContainer: true, vote: 0, assignedToConfiguredTeam: true }],
  })
  const items = [published, draftForTeam, ownUnreviewed, ownDraft, colleagueDraft]
  const ids = (view: string) => getPullRequestsForView(items, view, 'me').map((item: { id: number }) => item.id)
  assert.deepEqual(ids('team'), [1])
  assert.deepEqual(ids('my-pull-requests'), [1, 2, 3, 4])
  assert.deepEqual(ids('ready-for-me'), [])
})

test('configured-team eligibility keeps the validation, authorship, draft and previous-vote safeguards', () => {
  const teamReviewer = { id: 'team', isContainer: true, vote: 0, assignedToConfiguredTeam: true }
  const teamPr = pr({ reviewers: [teamReviewer] })
  assert.equal(isReadyForCurrentUser(teamPr, 'me'), true)
  assert.equal(isReadyForCurrentUser(teamPr), false)
  assert.equal(isReadyForCurrentUser({ ...teamPr, isDraft: true }, 'me'), false)
  assert.equal(isReadyForCurrentUser({ ...teamPr, author: { id: 'ME' } }, 'me'), false)
  assert.equal(isReadyForCurrentUser({ ...teamPr, author: undefined }, 'me'), false)
  for (const vote of [10, 5, -5, -10]) {
    // The user's own vote decides: approving finishes their review, Wait for author or Reject keeps them on it.
    assert.equal(isReadyForCurrentUser({
      ...teamPr, reviewers: [teamReviewer, { id: 'ME', isContainer: false, vote }],
    }, 'me'), vote < 0)
    assert.equal(isReadyForCurrentUser({
      ...teamPr, reviewers: [{ ...teamReviewer, vote }],
    }, 'me'), false)
  }
  for (const checks of [
    { state: 'unavailable', checks: [] },
    { state: 'pending', checks: [{ name: 'CI', state: 'pending' }] },
    { state: 'failing', checks: [{ name: 'CI', state: 'failing' }] },
    { state: 'failing', checks: [{ name: 'CI', state: 'failing', expired: true }] },
  ]) {
    assert.equal(isReadyForCurrentUser({ ...teamPr, summary: { ...teamPr.summary, checks } }, 'me'), false)
  }
  const expiredPass = { state: 'passing', checks: [{ name: 'CI', state: 'passing', expired: true }] }
  assert.equal(isReadyForCurrentUser({ ...teamPr, summary: { ...teamPr.summary, checks: expiredPass } }, 'me'), true)
  const unrelated = pr({ reviewers: [{ id: 'other-team', isContainer: true, vote: 0 }] })
  assert.deepEqual(getPullRequestsForView([teamPr, unrelated], 'ready-for-me', 'me'), [teamPr])
})

test('Ready for your review needs every required check; unresolved comments only block while a thread waits on the author', () => {
  const comments = (state: string) =>
    ({ name: 'Comment requirements', policyType: 'comment requirements', state, optional: false, expired: false, source: 'policy-derived' })
  const build = (state: string, expired = false) =>
    ({ name: 'CI', policyType: 'build', state, optional: false, expired, source: 'policy-derived' })
  const withChecks = (checks: unknown[], currentUserFeedback?: Record<string, unknown>, overrides: Record<string, unknown> = {}) => pr({
    reviewers: [{ id: 'me', isContainer: false, vote: 0 }],
    summary: { ...pr().summary, checks: { state: 'failing', checks } },
    ...(currentUserFeedback ? { currentUserFeedback } : {}),
    ...overrides,
  })
  const openComments = [comments('failing'), build('passing')]
  const ready = (feedback?: Record<string, unknown>, overrides?: Record<string, unknown>) =>
    isReadyForCurrentUser(withChecks(openComments, feedback, overrides), 'me')

  assert.equal(ready(), true, 'threads the author answered last, or their own notes, don\'t hold it back')
  assert.equal(getToReviewEntries([withChecks(openComments)], 'me').length, 1, 'the Inbox uses the same rule')
  assert.equal(ready({ openThreadCount: 1, state: 'updated' }), true, 'the user\'s own answered threads')
  const waiting = withChecks(openComments, { openThreadCount: 0, authorTurnThreadCount: 1 })
  assert.equal(isReadyForCurrentUser(waiting, 'me'), false, 'another reviewer\'s thread waiting on the author')
  assert.deepEqual(getToReviewEntries([waiting], 'me'), [])
  assert.equal(ready({ openThreadCount: 1, state: 'updated', authorTurnThreadCount: 1 }), false)
  assert.equal(ready(undefined, { activityUnavailable: true }), false, 'unreadable threads can\'t show the comments are answered')
  assert.equal(ready({ openThreadCount: 1, state: 'awaiting-author' }), false)
  assert.equal(isReadyForCurrentUser(withChecks([comments('failing'), build('failing')]), 'me'), false)
  assert.equal(isReadyForCurrentUser(withChecks([comments('passing'), build('passing', true)]), 'me'), true, 'an expired pass still counts')
  assert.equal(isReadyForCurrentUser(withChecks([comments('passing'), build('failing')]), 'me'), false)
  assert.equal(isReadyForCurrentUser(withChecks([comments('passing'), build('pending')]), 'me'), false)
})

test('Mentions you surfaces unanswered mentions on others\' PRs, in the Inbox too, and Could use your input finds stuck reviews', () => {
  const mentionedAt = '2025-03-03T00:00:00.000Z'
  const mentioned = (overrides: Record<string, unknown> = {}) => pr({
    reviewers: [{ id: 'someone-else', isContainer: false, vote: 0 }],
    summary: { ...pr().summary, checks: { state: 'failing', checks: [check('CI', { state: 'failing' })] } },
    currentUserFeedback: { openThreadCount: 0, mentionedAt },
    ...overrides,
  })
  const mentions = (item: unknown) => hasAttentionFacet(item, 'mentioned', { currentUserId: 'ME' })
  assert.equal(mentions(mentioned()), true, 'whatever its checks, and without being a reviewer')
  assert.equal(mentions(mentioned({ isDraft: true })), false)
  assert.equal(mentions(mentioned({ author: { id: 'me' } })), false, 'mentions on the user\'s own PRs are feedback')
  assert.equal(mentions(mentioned({ currentUserFeedback: { openThreadCount: 0, mentionedAt, waitingForMoreUpdates: true } })), false)
  assert.equal(mentions(pr()), false)
  const [entry] = getToReviewEntries([mentioned(), pr({ id: 2 })], 'ME')
  assert.equal(entry.value.pr.id, 1)
  assert.deepEqual([entry.value.step.text, entry.value.step.detail], ['Mentioned you', 'You · reply in Azure DevOps'])
  assert.match(entry.signature, /2025-03-03T00:00:00.000Z$/, 'a newer mention brings a dismissed row back')
  assert.equal(getToReviewEntries([pr({ reviewers: [{ id: 'me', isContainer: false, vote: 0 }] })], 'me')[0].signature.split('|').length, 5,
    'rows without a mention keep their saved signatures')

  const now = Date.parse('2025-03-10T00:00:00Z')
  const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString()
  const reviewing = (overrides: Record<string, unknown> = {}) => pr({
    reviewers: [{ id: 'me', isContainer: false, vote: 0 }, { id: 'other', isContainer: false, vote: 5 }],
    createdAt: daysAgo(10),
    ...overrides,
  })
  const failingFor = (days: number, extra: Record<string, unknown> = {}) =>
    ({ ...pr().summary, checks: { state: 'failing', checks: [check('CI', { state: 'failing', completedAt: daysAgo(days), ...extra })] } })
  const input = (item: unknown, currentUserId = 'me') => hasAttentionFacet(item, 'needs-input', { currentUserId, now })
  assert.equal(input(reviewing({ summary: failingFor(3) })), true, 'a check failing for 3 days')
  assert.equal(input(reviewing({ summary: failingFor(2) })), false)
  assert.equal(input(reviewing({ summary: failingFor(5, { optional: true }) })), false)
  assert.equal(input(reviewing({ summary: failingFor(5, { policyType: 'comment requirements' }) })), false)
  assert.equal(input(reviewing({ summary: failingFor(5, { policyType: 'work item linking' }) })), false)
  assert.equal(input(reviewing({ summary: failingFor(5) }), 'nobody'), false, 'only PRs the user reviews')
  assert.equal(input(reviewing({ summary: failingFor(5), currentUserFeedback: { openThreadCount: 0, waitingForMoreUpdates: true } })), false,
    'Wait for more updates mutes it')

  const unreviewed = (feedback: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
    reviewing({ reviewers: [{ id: 'me', isContainer: false, vote: 0 }], currentUserFeedback: { openThreadCount: 0, ...feedback }, ...overrides })
  assert.equal(input(unreviewed({ publishedAt: daysAgo(3) })), true, 'no votes 3 days after publishing')
  assert.equal(input(unreviewed({ publishedAt: daysAgo(2) })), false, 'a draft published lately counts from its publish')
  assert.equal(input(unreviewed({}, { createdAt: daysAgo(4) })), true, 'the creation date when the publish is unknown')
  assert.equal(input(unreviewed({ publishedAt: daysAgo(4), openThreadCount: 1, state: 'awaiting-author' })), false, 'the user already gave feedback')
  assert.equal(input(reviewing()), false, 'someone has voted')
})

test('To review lists every PR assigned to the user that they have not approved, whatever its checks or feedback', () => {
  const assigned = (id: number, vote: number, overrides: Record<string, unknown> = {}) =>
    pr({ id, reviewers: [{ id: 'me', isContainer: false, vote }], ...overrides })
  const failing = { state: 'failing', checks: [{ name: 'CI', state: 'failing', optional: false, expired: false, source: 'build' }] }
  const items = [
    assigned(1, 0, { summary: { ...pr().summary, checks: failing } }),
    assigned(2, 0, { currentUserFeedback: { openThreadCount: 2, state: 'awaiting-author' } }),
    assigned(3, -5),
    assigned(4, -10),
    assigned(5, 5),
    assigned(6, 10),
    assigned(7, 0, { isDraft: true }),
    pr({ id: 8, reviewers: [{ id: 'team', isContainer: true, vote: 0, assignedToConfiguredTeam: true }] }),
    pr({ id: 9, reviewers: [{ id: 'someone-else', isContainer: false, vote: 0 }] }),
  ]
  assert.deepEqual(getPullRequestsForView(items, 'ready-for-me', 'ME').map((item: { id: number }) => item.id), [1, 2, 3, 4, 8])
})

test('Ready for your review waits while the user\'s comments or Wait for author vote are unanswered', () => {
  const withFeedback = (currentUserFeedback?: Record<string, unknown>) =>
    pr({ reviewers: [{ id: 'me', isContainer: false, vote: 0 }], currentUserFeedback })
  const ready = (item: unknown, currentUserId?: string) => hasAttentionFacet(item, 'ready-for-you', { currentUserId })

  assert.equal(ready(withFeedback(), 'me'), true)
  assert.equal(ready(withFeedback({ openThreadCount: 1, state: 'awaiting-author' }), 'me'), false)
  assert.equal(ready(withFeedback({ openThreadCount: 1, state: 'updated' }), 'me'), true)
  assert.equal(ready(withFeedback({ openThreadCount: 1 }), 'me'), true, 'feedback whose timing is unknown never hides a PR')
  assert.equal(ready(withFeedback()), false, 'needs to know who the user is')
})

test('Wait for more updates holds a PR at waiting until it changes, and is forgotten once it no longer applies', () => {
  const reviewing = (updatedAt: string, overrides: Record<string, unknown> = {}) => pr({
    repositoryId: 'Repo-ID',
    reviewers: [{ id: 'me', isContainer: false, vote: 0 }],
    currentUserFeedback: { openThreadCount: 1, state: 'updated', updatedAt },
    ...overrides,
  })
  const seen = reviewing('2025-03-03T00:00:00.000Z')
  const other = pr({ id: 2, repositoryId: 'repo-id' })
  const waits = addPullRequestReviewWait({}, seen, 1_000)
  assert.deepEqual(waits, { 'repo-id:1': { updatedAt: '2025-03-03T00:00:00.000Z', savedAt: 1_000 } })
  assert.equal(addPullRequestReviewWait(waits, other, 2_000), waits, 'without a known update time there is nothing to wait past')

  const [held, untouched] = applyPullRequestReviewWaits([seen, other], waits)
  assert.deepEqual(held.currentUserFeedback, { openThreadCount: 1, state: 'awaiting-author', updatedAt: '2025-03-03T00:00:00.000Z', waitingForMoreUpdates: true })
  assert.equal(hasAttentionFacet(held, 'ready-for-you', { currentUserId: 'me' }), false)
  assert.equal(untouched, other, 'other rows keep their identity, so memoized rows skip rendering')
  const newer = reviewing('2025-03-04T00:00:00.000Z')
  assert.equal(applyPullRequestReviewWaits([newer], waits)[0], newer, 'a newer update ends the wait')
  assert.equal(hasAttentionFacet(newer, 'ready-for-you', { currentUserId: 'me' }), true)
  assert.deepEqual(removePullRequestReviewWait(waits, seen), {})

  const now = 1_000 + 31 * 24 * 60 * 60 * 1000
  const prune = (items: unknown[], at = 2_000) => prunePullRequestReviewWaits(waits, items, at)
  assert.equal(prune([seen]), waits, 'a wait that still holds is kept as is')
  assert.deepEqual(prune([newer]), {})
  assert.deepEqual(prune([reviewing('2025-03-03T00:00:00.000Z', { currentUserFeedback: { openThreadCount: 1, state: 'awaiting-author', updatedAt: '2025-03-03T00:00:00.000Z' } })]), {},
    'my own reply or vote waits on the author by itself')
  assert.equal(prune([reviewing('', { currentUserFeedback: { openThreadCount: 0, updatedAt: '2025-03-03T00:00:00.000Z' } })]), waits,
    'resolving threads without a push or comment keeps it')
  assert.equal(prune([reviewing('', { currentUserFeedback: undefined, activityUnavailable: true })]), waits,
    'unreadable threads keep it')
  assert.equal(prune([]), waits, 'a PR that stopped loading, such as on another team, keeps it for a while')
  assert.deepEqual(prune([], now), {})
})

test('Wait for more updates works on PRs without feedback of the user\'s own, and a wait on failing checks ends once they pass', () => {
  const updatedAt = '2025-03-03T00:00:00.000Z'
  const comments = check('Comments', { state: 'failing', policyType: 'comment requirements' })
  const reviewing = (checks: Array<Record<string, unknown>>) => withChecks(checks, {
    repositoryId: 'repo-id',
    reviewers: [{ id: 'me', isContainer: false, vote: 0 }],
    currentUserFeedback: { openThreadCount: 0, updatedAt },
  })
  const waiting = (item: unknown, waits: unknown) =>
    (applyPullRequestReviewWaits([item], waits)[0] as { currentUserFeedback: { waitingForMoreUpdates?: boolean } }).currentUserFeedback
      .waitingForMoreUpdates === true

  const failing = reviewing([check('Lint', { state: 'failing' }), comments])
  const waits = addPullRequestReviewWait({}, failing, 1_000)
  assert.deepEqual(waits, { 'repo-id:1': { updatedAt, savedAt: 1_000, checksFailing: true } })
  assert.equal(waiting(failing, waits), true)
  assert.equal(waiting(reviewing([check('Lint', { state: 'pending' }), comments]), waits), true, 'a re-run that hasn\'t passed yet')
  const passing = reviewing([check('Lint'), comments])
  assert.equal(waiting(passing, waits), false, 'the failing check passing ends it, open comments or not')
  assert.deepEqual(prunePullRequestReviewWaits(waits, [passing], 2_000), {})

  const passingWaits = addPullRequestReviewWait({}, passing, 1_000)
  assert.deepEqual(passingWaits, { 'repo-id:1': { updatedAt, savedAt: 1_000 } }, 'failing comment requirements aren\'t failing checks')
  assert.equal(waiting(passing, passingWaits), true, 'checks that passed all along don\'t end it')

  const mentionedOn = (mentionedAt: string) => withChecks([check('Lint')], {
    repositoryId: 'repo-id',
    reviewers: [{ id: 'me', isContainer: false, vote: 0 }],
    currentUserFeedback: { openThreadCount: 0, updatedAt, mentionedAt },
  })
  const seenMention = mentionedOn('2025-03-02T00:00:00.000Z')
  const mentionWaits = addPullRequestReviewWait({}, seenMention, 1_000)
  assert.equal(mentionWaits['repo-id:1'].mentionedAt, '2025-03-02T00:00:00.000Z')
  assert.equal(waiting(seenMention, mentionWaits), true, 'a mention seen before waiting stays muted')
  assert.equal(hasAttentionFacet(applyPullRequestReviewWaits([seenMention], mentionWaits)[0], 'mentioned', { currentUserId: 'me' }), false)
  const newMention = mentionedOn('2025-03-04T00:00:00.000Z')
  assert.equal(waiting(newMention, mentionWaits), false, 'a newer mention ends the wait')
  assert.equal(waiting(newMention, passingWaits), false, 'so does any mention when none was seen')
  assert.deepEqual(prunePullRequestReviewWaits(mentionWaits, [newMention], 2_000), {})
})

test('attention facets use required validation failures, stale age and missing reviewers', () => {
  const staleNoReview = pr({ createdAt: '2020-01-01T00:00:00Z', reviewers: [] })
  const expiredRequired = pr({
    summary: {
      ...pr().summary,
      checks: { state: 'passing', checks: [{ name: 'CI', state: 'passing', optional: false, expired: true, source: 'build' }] },
    },
  })
  const optionalFailure = pr({
    summary: {
      ...pr().summary,
      checks: { state: 'failing', checks: [{ name: 'Optional', state: 'failing', optional: true, expired: false, source: 'build' }] },
    },
  })
  const now = Date.parse('2026-01-01T00:00:00Z')
  assert.equal(hasAttentionFacet(staleNoReview, 'stale', { now }), true)
  assert.equal(hasAttentionFacet(pr({ createdAt: '2025-12-20T00:00:00Z' }), 'stale', { now }), false)
  assert.equal(hasAttentionFacet(staleNoReview, 'no-reviewers', { now }), true)
  assert.equal(hasAttentionFacet({ ...staleNoReview, isDraft: true }, 'no-reviewers', { now }), false, 'publishing adds required reviewers')
  assert.equal(hasAttentionFacet(expiredRequired, 'validation', { now }), true)
  assert.equal(hasAttentionFacet(optionalFailure, 'validation', { now }), false)
})

test('waiting for first review needs passing required checks (expired passes count) and no votes', () => {
  const withChecks = (checks: unknown[], overrides: Record<string, unknown> = {}) =>
    pr({ summary: { ...pr().summary, checks: { state: 'passing', checks } }, ...overrides })
  const check = (state: string, extra: Record<string, unknown> = {}) =>
    ({ name: 'CI', state, optional: false, expired: false, source: 'policy-derived', ...extra })
  const optionalFailure = { name: 'Lint', state: 'failing', optional: true, expired: false, source: 'policy-derived' }

  assert.equal(hasAttentionFacet(withChecks([check('passing'), optionalFailure]), 'first-review'), true)
  assert.equal(hasAttentionFacet(withChecks([check('passing', { expired: true })]), 'first-review'), true)
  assert.equal(hasAttentionFacet(withChecks([check('failing')]), 'first-review'), false)
  assert.equal(hasAttentionFacet(withChecks([check('failing', { expired: true })]), 'first-review'), false)
  assert.equal(hasAttentionFacet(withChecks([check('pending')]), 'first-review'), false)
  assert.equal(hasAttentionFacet(withChecks([check('passing')], {
    reviewers: [{ id: 'a', isContainer: false, vote: 0 }, { id: 'b', isContainer: false, vote: -5 }],
  }), 'first-review'), false)
  assert.equal(hasAttentionFacet(withChecks([check('passing')], { isDraft: true }), 'first-review'), false)
  assert.equal(hasAttentionFacet(pr({ summary: { ...pr().summary, checks: { state: 'unavailable', checks: [] } } }), 'first-review'), false)
})

test('shared validation failures count distinct PRs only', () => {
  const first = pr({ id: 1, summary: { checks: { checks: [{ name: 'CI', state: 'failing', optional: false }] } } })
  const second = pr({ id: 2, summary: { checks: { checks: [{ name: 'ci', state: 'failing', optional: false }] } } })
  const third = pr({ id: 3, summary: { checks: { checks: [{ name: 'Optional', state: 'failing', optional: true }] } } })
  assert.deepEqual(countSharedFailingChecks([first, second, third]), [{ name: 'CI', pullRequestCount: 2 }])
})

test('shared check watch ignores author-process policies but keeps shared pipeline failures', () => {
  const checks = [
    { name: 'Comments resolved', policyType: 'comment requirements', state: 'failing', optional: false },
    { name: 'Work item linking', policyType: 'work item linking', state: 'failing', optional: false },
    { name: 'CI', policyType: 'build', state: 'failing', optional: false },
  ]
  const items = [1, 2, 3].map((id) => pr({ id, summary: { checks: { checks } } }))
  assert.deepEqual(countSharedFailingChecks(items), [{ name: 'CI', pullRequestCount: 3 }])
})

test('queue snapshot buckets exact age boundaries and keeps unknown data out of healthy counts', () => {
  const now = Date.parse('2026-12-02T12:00:00Z')
  const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString()
  const items = [0, 2.99, 3, 6.99, 7, 14].map((days, index) => pr({
    id: index + 1,
    createdAt: daysAgo(days),
    author: { id: index % 2 ? 'AUTHOR-ID' : 'author-id' },
  }))
  items.push(pr({ id: 7, createdAt: undefined, author: undefined, summary: { checks: { state: 'unavailable' } } }))
  items.push(pr({ id: 8, createdAt: 'invalid', author: { uniqueName: 'other@example.com' }, repositoryName: 'other-repo' }))
  assert.deepEqual(summarizePullRequestQueue(items, now), {
    authorCount: 2, repositoryCount: 2, unknownAuthors: 1, unavailableChecks: 1,
    ages: { under3: 2, from3To6: 2, from7: 2, unknown: 2 }, oldestDays: 14,
  })
  assert.deepEqual(summarizePullRequestQueue([], now), {
    authorCount: 0, repositoryCount: 0, unknownAuthors: 0, unavailableChecks: 0,
    ages: { under3: 0, from3To6: 0, from7: 0, unknown: 0 }, oldestDays: undefined,
  })
})

function check(name: string, overrides: Record<string, unknown> = {}) {
  return { name, state: 'passing', optional: false, expired: false, source: 'build', ...overrides }
}

function withChecks(checks: Array<Record<string, unknown>>, overrides: Record<string, unknown> = {}) {
  const ready = pr()
  return pr({
    ...overrides,
    summary: {
      ...ready.summary,
      approvalCount: 1,
      reviewPolicy: { requiredApprovals: 1, state: 'passing' },
      checks: { state: 'passing', checks },
      ...(overrides.summary as Record<string, unknown> | undefined),
    },
  })
}

test('completion gates match the Development strip unless a required check expired or the PR is a draft', () => {
  const passing = withChecks([check('CI')])
  assert.deepEqual(getPullRequestGateProgress(passing), getPullRequestProgress(passing.summary))
  assert.equal(getPullRequestGateProgress(passing).ready, true)

  const expired = getPullRequestGateProgress(withChecks([
    check('CI', { expired: true, evaluationId: 'eval-1', buildId: 7 }),
    check('Coverage', { optional: true, state: 'pending' }),
  ]))
  assert.equal(expired.checks.state, 'attention')
  assert.equal(expired.ready, false)
  assert.match(expired.checks.label, /^Required checks expired: CI · /)
  assert.match(expired.label, /Not ready to complete\.$/)

  const failingAndExpired = getPullRequestGateProgress(withChecks([check('CI', { state: 'failing' }), check('Web', { expired: true })]))
  assert.equal(failingAndExpired.checks.state, 'critical')
  assert.match(failingAndExpired.checks.label, / · Required checks expired: Web$/)

  const draft = getPullRequestGateProgress({ ...passing, isDraft: true })
  assert.equal(draft.checks.state, 'positive')
  assert.equal(draft.ready, false)
  assert.match(draft.label, /Draft, not ready to complete\.$/)
})

test('the checks line names the most urgent required state and lists every check for its tooltip', () => {
  const line = getPullRequestChecksLine(withChecks([
    check('CI', { state: 'failing' }),
    check('Web', { expired: true }),
    check('Lint', { state: 'pending' }),
    check('Coverage', { optional: true, state: 'failing' }),
    check('Docs', { state: 'skipped' }),
  ]))
  assert.deepEqual(line, {
    text: '1 check failing',
    tone: 'critical',
    details: ['CI: Failing', 'Web: Expired', 'Lint: Pending', 'Coverage: Failing (optional)', 'Docs: Not applicable'],
  })
  assert.deepEqual(
    [
      [check('A', { expired: true }), check('B', { expired: true, state: 'pending' })],
      [check('A', { state: 'pending' })],
      [check('A'), check('B', { optional: true, state: 'failing' })],
      [check('A', { state: 'skipped' })],
    ].map((checks) => {
      const { text, tone } = getPullRequestChecksLine(withChecks(checks))
      return [text, tone]
    }),
    [['2 checks expired', 'attention'], ['1 check pending', 'neutral'], ['Checks passing', 'neutral'], ['No required checks', 'neutral']],
  )
  assert.equal(getPullRequestChecksLine(pr({ summary: { ...pr().summary, checks: { state: 'unavailable', checks: [] } } })).text, 'Checks unavailable')
})

test('the next step puts failures and expired validations first and says who acts', () => {
  const step = (item: unknown, me?: string) => {
    const { text, detail, queueChecks } = getPullRequestTableStep(item, me)
    return { text, detail, queueChecks }
  }
  const queueable = check('CI', { expired: true, evaluationId: 'eval-1', buildId: 7 })

  assert.deepEqual(step(withChecks([queueable, check('Web', { expired: true })]), 'author-id'), {
    text: 'Re-run 2 expired checks',
    detail: undefined,
    queueChecks: [{ name: 'CI', evaluationId: 'eval-1' }],
  })
  assert.deepEqual(step(withChecks([check('Web', { expired: true, evaluationId: 'eval-2' })]), 'AUTHOR-ID'), {
    text: 'Re-run expired check: Web',
    detail: 'You · queue in Azure DevOps',
    queueChecks: [],
  })
  assert.deepEqual(step(withChecks([check('Lint', { state: 'failing' }), queueable])), {
    text: 'Fix failing check: Lint',
    detail: 'Author',
    queueChecks: [{ name: 'CI', evaluationId: 'eval-1' }],
  })
  assert.equal(step(withChecks([check('CI')], { isDraft: true })).text, 'Publish draft')
  // Builds don't run on their own for drafts, so expired or pending checks still leave publishing as the step.
  assert.deepEqual(step(withChecks([queueable], { isDraft: true }), 'author-id'), {
    text: 'Publish draft', detail: 'You', queueChecks: [{ name: 'CI', evaluationId: 'eval-1' }],
  })
  assert.equal(step(withChecks([check('CI', { state: 'pending' })], { isDraft: true })).text, 'Publish draft')
  assert.equal(step(withChecks([check('CI', { state: 'failing' })], { isDraft: true })).text, 'Fix failing check: CI')
  assert.deepEqual(step(withChecks([check('CI')], {
    reviewers: [],
    summary: { approvalCount: 0, reviewPolicy: { requiredApprovals: 1, state: 'failing' } },
  })), { text: 'Add reviewers', detail: 'Author', queueChecks: [] })
  assert.deepEqual(step(withChecks([check('CI')], {
    reviewers: [{ id: 'me', isContainer: false, vote: 0 }],
    summary: { approvalCount: 0, reviewPolicy: { requiredApprovals: 1, state: 'failing' } },
  }), 'me'), { text: 'Needs 1 more approval', detail: 'You · review requested', queueChecks: [] })
  assert.deepEqual(step(withChecks([check('CI')])), { text: 'Ready to complete', detail: 'Author · complete in Azure DevOps', queueChecks: [] })
})

test('multiple failing or pending checks use compact next steps with names only in the tooltip', () => {
  for (const state of ['failing', 'pending']) {
    for (const count of [2, 6]) {
      const checks = Array.from({ length: count }, (_, index) =>
        check(`Long validation pipeline name ${index + 1}`, { state }),
      )
      const step = getPullRequestTableStep(withChecks([
        ...checks,
        check('Optional validation', { state, optional: true }),
      ]), 'AUTHOR-ID')

      assert.equal(step.text, state === 'failing' ? `Fix ${count} failing checks` : `Waiting on ${count} checks`)
      assert.equal(step.detail, state === 'failing' ? 'You' : 'Pipeline')
      assert.equal(step.tone, state === 'failing' ? 'critical' : 'neutral')
      assert.equal(step.tooltip, `Required checks ${state}: ${checks.map((item) => item.name).join(', ')}`)
    }
  }
})

test('compact next steps preserve single-check names and blocker priority', () => {
  const pending = check('CI', { state: 'pending' })
  assert.equal(getPullRequestTableStep(withChecks([
    pending, check('Optional', { state: 'pending', optional: true }),
  ])).text, 'Waiting on CI')

  const pendingChecks = [pending, check('Web', { state: 'pending' })]
  assert.equal(getPullRequestTableStep(withChecks([
    ...pendingChecks, check('Lint', { state: 'failing' }),
  ])).text, 'Fix failing check: Lint')
  assert.equal(getPullRequestTableStep(withChecks(pendingChecks, {
    summary: { reviewState: 'rejected' },
  })).text, 'Rejected — rework needed')
  assert.equal(getPullRequestTableStep(withChecks([
    ...pendingChecks, check('Build', { expired: true }),
  ])).text, 'Re-run expired check: Build')
})

test('the next step says when the user waits on the author and when the PR changed since their review', () => {
  const comments = check('Comments', { state: 'failing', policyType: 'comment requirements' })
  const reviewing = (vote: number, currentUserFeedback: Record<string, unknown>, checks = [check('CI'), comments], reviewState?: string) =>
    withChecks(checks, {
      reviewers: [{ id: 'me', isContainer: false, vote }],
      currentUserFeedback,
      summary: { approvalCount: 0, reviewPolicy: { requiredApprovals: 1, state: 'failing' }, reviewState },
    })
  const step = (item: unknown) => {
    const { text, detail, queueChecks } = getPullRequestTableStep(item, 'ME')
    return { text, detail, queueChecks }
  }
  const waiting = (detail: string, queueChecks: unknown[] = []) => ({ text: 'Waiting on author', detail, queueChecks })

  assert.deepEqual(step(reviewing(0, { openThreadCount: 2, state: 'awaiting-author' })), waiting('Your 2 open threads'))
  assert.deepEqual(step(reviewing(-5, { openThreadCount: 0, state: 'awaiting-author' }, [check('CI')], 'waiting-for-author')),
    waiting('You voted Wait for author'))
  assert.deepEqual(step(reviewing(-10, { openThreadCount: 1, state: 'awaiting-author' }, [check('CI')], 'rejected')),
    waiting('You rejected · 1 open thread'))
  const queueable = check('CI', { expired: true, evaluationId: 'eval-1', buildId: 7 })
  assert.deepEqual(step(reviewing(0, { openThreadCount: 1, state: 'awaiting-author' }, [queueable, comments])),
    waiting('Your 1 open thread', [{ name: 'CI', evaluationId: 'eval-1' }]))
  assert.deepEqual(step(reviewing(-5, { openThreadCount: 1, state: 'updated' }, [check('CI'), comments], 'waiting-for-author')),
    { text: 'Updated since your review', detail: 'You · review again', queueChecks: [] })
  assert.notEqual(step(reviewing(-5, { openThreadCount: 1, authorTurnThreadCount: 1, state: 'updated' }, [check('CI'), comments], 'waiting-for-author')).text,
    'Updated since your review', 'another reviewer\'s thread waiting on the author keeps it with the author')
  assert.equal(getPullRequestTableStep(reviewing(0, { openThreadCount: 1, state: 'updated' }), 'ME').reviewWait, undefined,
    'without the update\'s time there is nothing to wait past')
  const updatedAt = '2025-03-03T00:00:00.000Z'
  assert.equal(getPullRequestTableStep(reviewing(0, { openThreadCount: 1, state: 'updated', updatedAt }), 'ME').reviewWait, 'offer')
  const chosenWait = getPullRequestTableStep(reviewing(0, { openThreadCount: 1, state: 'awaiting-author', waitingForMoreUpdates: true }), 'ME')
  assert.deepEqual([chosenWait.text, chosenWait.detail, chosenWait.reviewWait], ['Waiting on author', 'You\'re waiting for more updates', 'waiting'])
  assert.equal(getPullRequestTableStep(reviewing(0, { openThreadCount: 2, state: 'awaiting-author', updatedAt }), 'ME').reviewWait, undefined,
    'already waiting on the author')

  // Any PR the user reviews can be waited on, whatever its checks, and the wait shows over them.
  const lint = check('Lint', { state: 'failing' })
  const unreviewed = { openThreadCount: 0, updatedAt }
  const failingStep = getPullRequestTableStep(reviewing(0, unreviewed, [lint]), 'ME')
  assert.deepEqual([failingStep.text, failingStep.reviewWait], ['Fix failing check: Lint', 'offer'])
  const requested = getPullRequestTableStep(reviewing(0, unreviewed, [check('CI')]), 'ME')
  assert.deepEqual([requested.detail, requested.reviewWait], ['You · review requested', 'offer'])
  const mutedFailing = getPullRequestTableStep(reviewing(0, { ...unreviewed, state: 'awaiting-author', waitingForMoreUpdates: true }, [lint]), 'ME')
  assert.deepEqual([mutedFailing.text, mutedFailing.reviewWait], ['Waiting on author', 'waiting'])
  assert.equal(getPullRequestTableStep(reviewing(0, unreviewed, [lint])).reviewWait, undefined, 'needs to know who the user is')
  assert.equal(getPullRequestTableStep({ ...reviewing(0, unreviewed), author: { id: 'me' } }, 'ME').reviewWait, undefined, 'not my own PR')
  assert.equal(getPullRequestTableStep(reviewing(10, unreviewed), 'ME').reviewWait, undefined, 'not once I approved')

  // The author's own blockers come first, and other people see the usual step.
  assert.equal(step(reviewing(0, { openThreadCount: 1, state: 'awaiting-author' }, [check('Lint', { state: 'failing' })])).text,
    'Fix failing check: Lint')
  assert.equal(step(reviewing(0, { openThreadCount: 1, state: 'updated' }, [check('CI', { state: 'pending' })])).text, 'Waiting on CI')
  assert.notEqual(getPullRequestTableStep(reviewing(0, { openThreadCount: 1, state: 'awaiting-author' })).text, 'Waiting on author')
})

test('the Open for activity line names the newest action with a compact time ago', () => {
  const now = Date.parse('2025-03-10T12:00:00Z')
  const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
  const line = (latestActivity?: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    getPullRequestActivityLine({ latestActivity, ...extra }, now)

  assert.equal(line({ kind: 'pushed', at: minutesAgo(0.5) }).text, 'Pushed just now')
  assert.equal(line({ kind: 'approved', vote: 10, at: minutesAgo(25) }).text, 'Approved 25m ago')
  assert.equal(line({ kind: 'commented', at: minutesAgo(2 * 60) }).text, 'Commented 2h ago')
  assert.equal(line({ kind: 'waiting', vote: -5, at: minutesAgo(3 * 24 * 60) }).text, 'Reviewed 3d ago')
  assert.equal(line({ kind: 'pushed', at: minutesAgo(100 * 24 * 60) }).text, 'Pushed 3mo ago')
  assert.match(line({ kind: 'approved', vote: 5, at: minutesAgo(60), actorName: 'Jean' }).detail, /^Jean approved with suggestions · \S/)
  assert.match(line({ kind: 'waiting', vote: -5, at: minutesAgo(60) }).detail, /^Voted Waiting for author · \S/)
  assert.deepEqual(line(), { text: 'No activity yet', muted: true })
  assert.deepEqual(line(undefined, { activityUnavailable: true }), { text: 'Activity unavailable', muted: true })
})

test('the quick filter searches the text each PR row shows, but not its age or latest activity', () => {
  const failingLint = { name: 'Lint', state: 'failing', optional: false, expired: false, source: 'build' }
  const linked = pr({
    id: 7,
    title: 'Harden login',
    author: { id: 'ada', displayName: 'Ada Lovelace' },
    linkedWorkItems: [{ id: 4321, title: 'Login fails on Safari', workItemType: 'Bug' }],
    latestActivity: { kind: 'pushed', at: '2025-03-10T10:00:00Z' },
    summary: { ...pr().summary, checks: { state: 'failing', total: 1, passing: 0, pending: 0, failing: 1, failingNames: ['Lint'], checks: [failingLint] } },
  })
  const anonymous = pr({ id: 8, author: undefined, linkedWorkItems: [{ id: 55 }] })
  const reviewMine = pr({ id: 9 })
  const items = [linked, anonymous, reviewMine]
  const ids = (input: string, currentUserId?: string) => filterPullRequests(items, input, currentUserId).map((item: { id: number }) => item.id)

  assert.equal(filterPullRequests(items, '  '), items)
  assert.equal(filterPullRequests(items, 'REPO'), items, 'an unfiltered list keeps its identity so memoized rows do not re-render')
  assert.deepEqual(ids('  ADA '), [7])
  assert.deepEqual(ids('pr 7'), [7])
  assert.deepEqual(ids('4321'), [7])
  assert.deepEqual(ids('safari'), [7])
  assert.deepEqual(ids('lint: failing'), [7])
  assert.deepEqual(ids('unknown author'), [8])
  assert.deepEqual(ids('review requested'), [])
  assert.deepEqual(ids('review requested', 'reviewer-id'), [9])
  assert.deepEqual(ids('pushed'), [])
  assert.deepEqual(ids('2025'), [])
  assert.ok(getPullRequestVisibleText(linked).includes('Bug'))
  assert.deepEqual(ids('55'), [8])
  assert.ok(getPullRequestVisibleText(anonymous).includes('Work item'), 'an unreadable linked item shows as "Work item 55"')
  assert.ok(!getPullRequestVisibleText(anonymous).includes(undefined))

  assert.equal(formatPullRequestCount(1, 1), '1 PR')
  assert.equal(formatPullRequestCount(8, 8), '8 PRs')
  assert.equal(formatPullRequestCount(3, 8), '3 of 8 PRs')
  assert.equal(formatPullRequestCount(0, 1), '0 of 1 PR')
})
