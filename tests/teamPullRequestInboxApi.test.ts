import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { addPullRequestComment, completePullRequest, fetchAllowedMergeStrategies, fetchTeamPullRequest, fetchTeamPullRequestInbox, publishDraftPullRequest, replaceTeamPullRequest, requeueExpiredPullRequestBuild, requeueFailedPullRequestBuild } = await server.ssrLoadModule('/src/ado/teamPullRequestInboxApi.ts')
const { AdoWriteError } = await server.ssrLoadModule('/src/ado/httpClient.ts')
const { isReadyForCurrentUser } = await server.ssrLoadModule('/src/features/standup/utils/teamPullRequestViews.ts')
const { AdoQueryEngine } = await server.ssrLoadModule('/src/ado/queryEngine.ts')
const { resolveAuthorPullRequestActivity, resolveLatestPullRequestActivity, resolveReviewerFeedback } = await server.ssrLoadModule('/src/ado/pullRequestActivity.ts')
const { fetchTeamSubjectDescriptor } = await server.ssrLoadModule('/src/ado/teamSettingsApi.ts')

const team = { orgName: 'pr-inbox-api-test', projectName: 'project', teamName: 'team', repoName: 'SharePortal' }
const repository = { id: 'repo-id', project: { id: 'project-id' } }
const teamId = 'ado-team-id'
const teamPath = '/_apis/projects/project/teams/team'

/** The reviewer a PR list query asks for, or `creator:<id>` for the signed-in user's own PRs. */
function listedBy(params?: Record<string, unknown>): unknown {
  return params?.['searchCriteria.creatorId'] === undefined
    ? params?.['searchCriteria.reviewerId']
    : `creator:${params['searchCriteria.creatorId']}`
}

test('the inbox queries both reviewer identities, retaining group review and linked work-item details', async () => {
  const calls: Array<{ method?: string; path: string; params?: Record<string, unknown> }> = []
  let canReadIcons = true
  const client = {
    async request<T>(options: { method?: string; path: string; params?: Record<string, unknown> }): Promise<T> {
      calls.push(options)
      if (options.path === '/project/_apis/git/repositories/SharePortal') return repository as T
      if (options.path === teamPath) return { id: teamId } as T
      if (options.path === '/project/_apis/git/repositories/repo-id/pullrequests') {
        return {
          value: [{
            pullRequestId: 42,
            title: 'Add inbox support',
            status: 'active',
            targetRefName: 'refs/heads/master',
            sourceRefName: 'refs/heads/users/author/inbox',
            mergeStatus: 'succeeded',
            lastMergeSourceCommit: { commitId: 'source-commit' },
            // The deprecated squash flag still names a merge type; a blank message is not a saved message.
            completionOptions: { squashMerge: true, deleteSourceBranch: false, mergeCommitMessage: '  ' },
            creationDate: '2025-01-01T00:00:00Z',
            isDraft: false,
            createdBy: { id: 'author-id', displayName: 'Author', uniqueName: 'author@example.com' },
            repository: { id: 'repo-id', name: 'SharePortal' },
            reviewers: [
              { id: 'reviewer-group', displayName: 'Review group', isContainer: true, vote: 0 },
              { id: teamId, displayName: 'Configured team', isContainer: true, vote: 0 },
            ],
            _links: { web: { href: 'https://dev.azure.com/org/project/_git/repo/pullrequest/42' } },
          }],
        } as T
      }
      if (options.path === '/_apis/connectionData') return { authenticatedUser: { id: 'current-user' } } as T
      if (options.path === '/_apis/graph/descriptors/current-user') return { value: 'user-descriptor' } as T
      if (options.path === '/_apis/graph/descriptors/reviewer-group') return { value: 'review-group-descriptor' } as T
      if (options.path.includes('/_apis/policy/evaluations')) return { value: [] } as T
      if (options.path.endsWith('/pullRequests/42/workitems')) return { value: [{ id: '7' }, { id: '8' }, { id: '9' }] } as T
      if (options.path === '/project/_apis/git/repositories/repo-id/pullRequests/42/threads') {
        return { value: [
          {
            publishedDate: '2025-01-02T00:00:00Z',
            status: 'active',
            comments: [{ publishedDate: '2025-01-02T00:00:00Z', commentType: 'text', author: { id: 'CURRENT-USER', displayName: 'Me' } }],
          },
          {
            publishedDate: '2025-01-03T00:00:00Z',
            properties: {
              CodeReviewThreadType: { $value: 'RefUpdate' },
              CodeReviewRefUpdatedByDisplayName: { $value: 'Author' },
              CodeReviewRefUpdatedByTfId: { $value: 'author-id' },
            },
            comments: [{ publishedDate: '2025-01-03T00:00:00Z', commentType: 'system', content: 'The reference was updated.' }],
          },
        ] } as T
      }
      if (options.path === '/_apis/wit/workitemsbatch') {
        return { value: [
          { id: 7, fields: { 'System.Title': 'Add PR dashboard', 'System.WorkItemType': 'User Story' } },
          { id: 8, fields: { 'System.Title': 'Fix rendering', 'System.WorkItemType': 'Bug' } },
        ] } as T
      }
      if (options.path === '/_apis/wit/workitemicons') {
        if (!canReadIcons) throw new Error('Access denied')
        return { value: [{ id: 'icon_book', url: '/story.svg' }, { id: 'icon_insect', url: '/bug.svg' }] } as T
      }
      throw new Error(`Unexpected request: ${options.path}`)
    },
    async requestPage<T>(options: { path: string; params?: Record<string, unknown> }): Promise<{ data: T; continuationToken: null }> {
      calls.push({ path: options.path, params: options.params })
      assert.equal(options.path, '/_apis/graph/memberships/user-descriptor')
      assert.equal(options.params?.direction, 'up')
      assert.equal(options.params?.depth, 1)
      return { data: { value: [{ containerDescriptor: 'review-group-descriptor' }] } as T, continuationToken: null }
    },
  }

  const result = await fetchTeamPullRequestInbox(client, team)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].repositoryName, 'SharePortal')
  assert.equal(result.items[0].sourceBranch, 'users/author/inbox')
  assert.equal(result.items[0].mergeStatus, 'succeeded')
  assert.equal(result.items[0].lastMergeSourceCommitId, 'source-commit')
  assert.deepEqual(result.items[0].completionOptions, { mergeStrategy: 'squash', deleteSourceBranch: false })
  assert.equal(result.items[0].reviewers[0].assignedToCurrentUserGroup, true)
  assert.deepEqual(result.items[0].linkedWorkItems, [
    { id: 7, title: 'Add PR dashboard', workItemType: 'User Story', workItemIconUrl: '/story.svg', state: undefined, parentId: undefined },
    { id: 8, title: 'Fix rendering', workItemType: 'Bug', workItemIconUrl: '/bug.svg', state: undefined, parentId: undefined },
    { id: 9 },
  ])
  assert.equal(calls.filter((call) => call.path === '/_apis/wit/workitemicons').length, 1)
  assert.deepEqual(result.items[0].latestActivity, { kind: 'pushed', at: '2025-01-03T00:00:00Z', actorName: 'Author' })
  assert.equal(result.items[0].activityUnavailable, undefined)
  assert.deepEqual(result.items[0].currentUserFeedback,
    { openThreadCount: 1, state: 'updated', publishedAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-03T00:00:00.000Z' },
    'the author pushed after my comment')
  assert.equal(isReadyForCurrentUser(result.items[0], 'current-user'), true)
  assert.equal(result.currentUserUnavailable, false)
  assert.equal(result.groupMembershipUnavailable, false)
  const listCalls = calls.filter((call) => call.path === '/project/_apis/git/repositories/repo-id/pullrequests')
  assert.deepEqual(listCalls.map((call) => listedBy(call.params)), [teamId, 'current-user', 'creator:current-user'])
  assert.equal(result.items[0].outsideReviewQueue, undefined, 'a reviewer match keeps the PR in the review queue')
  for (const call of listCalls) {
    assert.equal(call.params?.['searchCriteria.status'], 'active')
    assert.equal(call.params?.['searchCriteria.targetRefName'], undefined)
    assert.equal(call.params?.['$top'], 100)
  }
  assert.equal(calls.filter((call) => call.path.endsWith('/policy/evaluations')).length, 1, 'overlapping results are enriched once')
  assert.equal(calls.filter((call) => call.path.endsWith('/threads')).length, 1)
  assert.equal(calls.some((call) => call.path.startsWith('/repo-id/')), false)
  assert.equal(calls.some((call) => call.path === '/project/_apis/git/pullrequests'), false)
  assert.equal(calls.some((call) => /wiql|\/_apis\/wit\/workitems$|\/_apis\/projects\/project$/.test(call.path)), false)

  canReadIcons = false
  const withoutIcons = await fetchTeamPullRequestInbox(client, { ...team, orgName: 'pr-inbox-without-icons' })
  assert.equal(withoutIcons.items[0].workItemsUnavailable, false)
  assert.deepEqual(withoutIcons.items[0].linkedWorkItems[0], { ...result.items[0].linkedWorkItems[0], workItemIconUrl: undefined })
})

test('configured-team review assignments remain ready without Graph access', async () => {
  for (const membershipFailure of ['team-only', 'user-descriptor', 'memberships', 'group-descriptor']) {
    const graphCalls: string[] = []
    const client = {
      async request<T>(options: { path: string; params?: Record<string, unknown> }): Promise<T> {
        if (options.path === '/project/_apis/git/repositories/SharePortal') return repository as T
        if (options.path === teamPath) return { id: teamId } as T
        if (options.path.endsWith('/connectionData')) return { authenticatedUser: { id: 'me' } } as T
        if (options.path.endsWith('/pullrequests')) return { value: [{
          pullRequestId: 42, status: 'active', repository: { id: 'repo-id', name: 'SharePortal' },
          createdBy: { id: 'author-id', displayName: 'Author' },
          reviewers: [
            { id: teamId.toUpperCase(), isContainer: true, vote: 0 },
            ...(membershipFailure === 'team-only' ? [] : [{ id: 'other-group', isContainer: true, vote: 0 }]),
          ],
        }] } as T
        if (options.path.endsWith('/policy/evaluations') || options.path.endsWith('/workitems')) return { value: [] } as T
        if (options.path.includes('/graph/')) {
          graphCalls.push(options.path)
          if (membershipFailure === 'user-descriptor' || membershipFailure === 'team-only') {
            throw new Error('Azure DevOps query failed (HTTP 403).')
          }
          if (options.path.endsWith('/descriptors/me')) return { value: 'user-descriptor' } as T
          if (options.path.endsWith('/descriptors/other-group')) return {} as T
        }
        throw new Error(`Unexpected request: ${options.path}`)
      },
      async requestPage<T>(options: { path: string }): Promise<{ data: T; continuationToken: null }> {
        graphCalls.push(options.path)
        if (membershipFailure === 'memberships') throw new Error('Azure DevOps query failed (HTTP 403).')
        return { data: { value: [{ containerDescriptor: 'other-group-descriptor' }] } as T, continuationToken: null }
      },
    }
    const result = await fetchTeamPullRequestInbox(client, team)
    assert.equal(isReadyForCurrentUser(result.items[0], result.currentUserId), true, membershipFailure)
    assert.equal(result.items[0].reviewers[0].assignedToConfiguredTeam, true)
    assert.equal(result.items[0].reviewers[0].assignedToCurrentUserGroup, undefined, 'team selection is not membership proof')
    assert.equal(result.groupMembershipUnavailable, membershipFailure !== 'team-only')
    if (membershipFailure === 'team-only') assert.deepEqual(graphCalls, [])
    else {
      assert.equal(result.items[0].reviewers[1].assignedToConfiguredTeam, undefined)
      assert.equal(result.items[0].reviewers[1].assignedToCurrentUserGroup, undefined)
    }
  }
})

test('team-only and personal-only assignments across branches are merged without unrelated enrichment', async () => {
  const calls: Array<{ path: string; params?: Record<string, unknown> }> = []
  const pr = (id: number) => ({
    pullRequestId: id,
    title: `PR ${id}`,
    status: 'active',
    targetRefName: id % 2 === 0 ? 'refs/heads/master' : 'refs/heads/release/Next',
    isDraft: id === 1,
    repository: { id: 'repo-id', name: 'repo' },
    reviewers: [],
  })
  const expectedIds = Array.from({ length: 36 }, (_, i) => i + 1)
  const client = {
    async request<T>(options: typeof calls[number]): Promise<T> {
      calls.push(options)
      if (options.path === '/project/_apis/git/repositories/SharePortal') return repository as T
      if (options.path === teamPath) return { id: teamId } as T
      if (options.path.endsWith('/repositories/repo-id/pullrequests')) {
        assert.equal(options.params?.['searchCriteria.targetRefName'], undefined)
        assert.equal(options.params?.['searchCriteria.status'], 'active')
        if (listedBy(options.params) === 'creator:me') return { value: [] } as T
        assert.ok([teamId, 'me'].includes(String(options.params?.['searchCriteria.reviewerId'])))
        return { value: [
          ...(options.params?.['searchCriteria.reviewerId'] === teamId ? expectedIds.slice(0, 18) : expectedIds.slice(17)).map(pr),
          { ...pr(100), status: 'completed' },
          { ...pr(103), repository: { id: 'other-repo', name: 'other' } },
        ] } as T
      }
      if (options.path.endsWith('/_apis/policy/evaluations')) return { value: [] } as T
      if (options.path.endsWith('/workitems')) return { value: [] } as T
      if (options.path.endsWith('/threads')) return { value: [] } as T
      if (options.path === '/_apis/connectionData') return { authenticatedUser: { id: 'me' } } as T
      throw new Error(`Unexpected request: ${options.path}`)
    },
  }
  const result = await fetchTeamPullRequestInbox(client, { ...team, orgName: 'pr-scope-scale-test' })
  assert.deepEqual(result.items.map((item: { id: number }) => item.id), expectedIds)
  assert.equal(result.items[0].isDraft, true)
  assert.deepEqual(new Set(result.items.map((item: { targetBranch?: string }) => item.targetBranch)), new Set(['master', 'release/Next']))
  assert.ok(result.items.every((item: { linkedWorkItems: unknown[] }) => item.linkedWorkItems.length === 0))
  assert.equal(calls.filter((call) => call.path.endsWith('/_apis/policy/evaluations')).length, 36)
  assert.equal(calls.filter((call) => /\/pullRequests\/\d+\/workitems$/.test(call.path)).length, 36)
  assert.equal(calls.filter((call) => /\/pullRequests\/\d+\/threads$/.test(call.path)).length, 36)
  assert.equal(calls.filter((call) => call.path.endsWith('/pullrequests')).length, 3)
  assert.equal(calls.length, 6 + 3 * 36, 'repository, team, user, two reviewer lists and my-PRs list, then health, link, and activity reads per unique PR')
  assert.equal(calls.some((call) => /wiql|\/_apis\/wit\//.test(call.path)), false)
  assert.equal(calls.some((call) => call.path.includes('/graph/')), false)
  assert.equal(calls.some((call) => call.path === '/project/_apis/git/pullrequests'), false)
})

test('missing repository or team identity fails visibly without broadening the query', async () => {
  const calls: string[] = []
  let metadata: { id?: string } = repository
  let teamReference: { id?: string } = { id: teamId }
  const client = {
    async request<T>(options: { path: string }): Promise<T> {
      calls.push(options.path)
      if (options.path === '/project/_apis/git/repositories/SharePortal') return metadata as T
      if (options.path === teamPath) return teamReference as T
      if (options.path.endsWith('/connectionData')) return { authenticatedUser: { id: 'me' } } as T
      throw new Error(`Unexpected request: ${options.path}`)
    },
  }
  await assert.rejects(fetchTeamPullRequestInbox(client, { ...team, repoName: '  ' }), /Configure the team repository/)
  await assert.rejects(fetchTeamPullRequestInbox(client, { ...team, teamName: '  ' }), /Configure the Azure DevOps team name/)
  assert.equal(calls.length, 0)
  teamReference = {}
  await assert.rejects(fetchTeamPullRequestInbox(client, team), /did not return the configured team identity/)
  teamReference = { id: teamId }
  metadata = {}
  await assert.rejects(fetchTeamPullRequestInbox(client, team), /did not return the configured repository/)
  assert.equal(calls.some((path) => path.endsWith('/pullrequests')), false)
})

test('unavailable current-user identity returns only team assignments and marks the result incomplete', async () => {
  for (const failIdentityRequest of [false, true]) {
    const reviewerIds: unknown[] = []
    const client = {
      async request<T>(options: { path: string; params?: Record<string, unknown> }): Promise<T> {
        if (options.path === '/project/_apis/git/repositories/SharePortal') return repository as T
        if (options.path === teamPath) return { id: teamId } as T
        if (options.path.endsWith('/connectionData')) {
          if (failIdentityRequest) throw new Error('Identity lookup unavailable')
          return {} as T
        }
        if (options.path.endsWith('/repositories/repo-id/pullrequests')) {
          reviewerIds.push(options.params?.['searchCriteria.reviewerId'])
          return { value: [{
            pullRequestId: 42, status: 'active', repository: { id: 'repo-id', name: 'SharePortal' },
          }] } as T
        }
        if (options.path.endsWith('/policy/evaluations') || options.path.endsWith('/workitems')) return { value: [] } as T
        throw new Error(`Unexpected request: ${options.path}`)
      },
    }
    const result = await fetchTeamPullRequestInbox(client, team)
    assert.deepEqual(reviewerIds, [teamId])
    assert.deepEqual(result.items.map((item: { id: number }) => item.id), [42])
    assert.equal(result.currentUserId, undefined)
    assert.equal(result.currentUserUnavailable, true)
  }
})

test('a failed team lookup or PR list query surfaces the error without an unfiltered fallback', async () => {
  for (const failingRequest of ['team-lookup', teamId, 'me', 'creator:me']) {
    const reviewerIds: unknown[] = []
    const failure = new Error(`Request failed: ${failingRequest}`)
    const client = {
      async request<T>(options: { path: string; params?: Record<string, unknown> }): Promise<T> {
        if (options.path === '/project/_apis/git/repositories/SharePortal') return repository as T
        if (options.path === teamPath) {
          if (failingRequest === 'team-lookup') throw failure
          return { id: teamId } as T
        }
        if (options.path.endsWith('/connectionData')) return { authenticatedUser: { id: 'me' } } as T
        if (options.path.endsWith('/repositories/repo-id/pullrequests')) {
          const reviewerId = listedBy(options.params)
          reviewerIds.push(reviewerId)
          if (reviewerId === failingRequest) throw failure
          return { value: [] } as T
        }
        throw new Error(`Unexpected request: ${options.path}`)
      },
    }
    await assert.rejects(fetchTeamPullRequestInbox(client, team), (error) => error === failure)
    assert.deepEqual(reviewerIds, failingRequest === 'team-lookup' ? [] : [teamId, 'me', 'creator:me'])
  }
})

test('the shared team lookup still resolves the configured team subject descriptor', async () => {
  const calls: string[] = []
  const controller = new AbortController()
  const client = {
    async request<T>(options: { path: string; signal?: AbortSignal }): Promise<T> {
      calls.push(options.path)
      assert.equal(options.signal, controller.signal)
      if (options.path === '/_apis/projects/Project%20name/teams/Review%20team') return { id: teamId } as T
      if (options.path === `/_apis/graph/descriptors/${teamId}`) return { value: 'team-descriptor' } as T
      throw new Error(`Unexpected request: ${options.path}`)
    },
  }
  const descriptor = await fetchTeamSubjectDescriptor(
    client, { ...team, projectName: 'Project name', teamName: 'Review team' }, controller.signal,
  )
  assert.equal(descriptor, 'team-descriptor')
  assert.deepEqual(calls, ['/_apis/projects/Project%20name/teams/Review%20team', `/_apis/graph/descriptors/${teamId}`])
})

test('linked-work-item and activity failures do not prevent an active repository PR from loading', async () => {
  const client = {
    async request<T>(options: { path: string }): Promise<T> {
      if (options.path === '/project/_apis/git/repositories/SharePortal') return repository as T
      if (options.path === teamPath) return { id: teamId } as T
      if (options.path.endsWith('/pullrequests')) return { value: [{
        pullRequestId: 42, status: 'active', targetRefName: 'refs/heads/master',
        repository: { id: 'repo-id', name: 'SharePortal' },
      }] } as T
      if (options.path.endsWith('/policy/evaluations')) return { value: [] } as T
      if (options.path.endsWith('/pullRequests/42/workitems')) throw new Error('Azure DevOps query failed (HTTP 404). Try refreshing.')
      if (options.path.endsWith('/pullRequests/42/threads')) throw new Error('Azure DevOps query failed (HTTP 403).')
      if (options.path.endsWith('/connectionData')) return { authenticatedUser: { id: 'me' } } as T
      throw new Error(`Unexpected request: ${options.path}`)
    },
  }
  const result = await fetchTeamPullRequestInbox(client, team)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].workItemsUnavailable, true)
  assert.equal(result.items[0].activityUnavailable, true)
  assert.equal(result.items[0].latestActivity, undefined)
  assert.equal(result.items[0].currentUserFeedback, undefined, 'unknown feedback never holds a PR back from review')
  assert.equal(result.items[0].summary.checks.state, 'none')
})

test('latest PR activity is the newest push, review vote, comment, or draft publish', () => {
  const system = (type: string, publishedDate: string, properties: Record<string, unknown> = {}, content = '') => ({
    publishedDate,
    properties: { CodeReviewThreadType: { $type: 'System.String', $value: type }, ...properties },
    comments: [{ publishedDate, commentType: 'system', content }],
  })
  const comment = (publishedDate: string, extra: Record<string, unknown> = {}) =>
    ({ publishedDate, commentType: 'text', author: { displayName: 'Reviewer' }, ...extra })
  const pushed = system('RefUpdate', '2025-03-01T10:00:00Z', { CodeReviewRefUpdatedByDisplayName: { $value: 'Author' } })
  const approved = system('VoteUpdate', '2025-03-02T10:00:00Z', {
    CodeReviewVoteResult: { $value: '5' }, CodeReviewVotedByDisplayName: { $value: 'Reviewer' },
  })
  const codeComment = { publishedDate: '2025-03-01T12:00:00Z', comments: [comment('2025-03-01T12:00:00Z')] }

  assert.deepEqual(resolveLatestPullRequestActivity([pushed, approved, codeComment]),
    { kind: 'approved', vote: 5, at: '2025-03-02T10:00:00Z', actorName: 'Reviewer' })
  assert.deepEqual(resolveLatestPullRequestActivity([pushed, codeComment]),
    { kind: 'commented', at: '2025-03-01T12:00:00Z', actorName: 'Reviewer' })
  assert.deepEqual(resolveLatestPullRequestActivity([
    pushed,
    approved,
    system('VoteUpdate', '2025-03-05T00:00:00Z', { CodeReviewVoteResult: { $value: '0' } }),
    system('ReviewersUpdate', '2025-03-05T00:00:00Z'),
    system('MergeAttempt', '2025-03-05T00:00:00Z'),
    { publishedDate: '2025-03-05T00:00:00Z', comments: [comment('2025-03-05T00:00:00Z', { isDeleted: true })] },
    { isDeleted: true, publishedDate: '2025-03-05T00:00:00Z', comments: [comment('2025-03-05T00:00:00Z')] },
  ])?.kind, 'approved', 'vote resets, reviewer changes, merge attempts, and deleted comments are not activity')
  assert.deepEqual(resolveLatestPullRequestActivity([
    approved,
    { ...approved, comments: [approved.comments[0], comment('2025-03-03T09:00:00Z', { author: { displayName: 'Author' } })] },
  ]), { kind: 'commented', at: '2025-03-03T09:00:00Z', actorName: 'Author' }, 'a reply counts, even on a system thread')
  assert.deepEqual(resolveLatestPullRequestActivity([
    pushed,
    system('IsDraftUpdate', '2025-03-04T00:00:00Z', {}, 'Author published the pull request'),
    system('IsDraftUpdate', '2025-03-06T00:00:00Z', {}, 'Author marked the pull request as a draft'),
  ]), { kind: 'published', at: '2025-03-04T00:00:00Z' })
  assert.equal(resolveLatestPullRequestActivity([]), undefined)
})

test('author activity is when the author published their PR and last pushed to it since, ignoring everyone else', () => {
  const system = (type: string, publishedDate: string, properties: Record<string, string> = {}, content = '') => ({
    publishedDate,
    properties: { CodeReviewThreadType: { $value: type }, ...Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, { $value: value }])) },
    comments: [{ publishedDate, commentType: 'system', content }],
  })
  const push = (by: string, publishedDate: string) => system('RefUpdate', publishedDate, { CodeReviewRefUpdatedByTfId: by })
  const published = (publishedDate: string) => system('IsDraftUpdate', publishedDate, {}, 'Author published the pull request')
  const vote = system('VoteUpdate', '2025-03-09T00:00:00Z', { CodeReviewVoteResult: '10', CodeReviewVotedByTfId: 'AUTHOR-ID' })
  const created = '2025-03-01T00:00:00Z'

  assert.deepEqual(resolveAuthorPullRequestActivity([push('author-id', '2025-03-04T00:00:00Z'), push('author-id', '2025-03-06T00:00:00Z'), push('other', '2025-03-08T00:00:00Z'), vote], 'AUTHOR-ID', { creationDate: created }),
    { publishedAt: created, pushedAt: '2025-03-06T00:00:00Z' }, 'a PR that was never a draft was published when created; only the author\'s latest push counts')
  assert.deepEqual(resolveAuthorPullRequestActivity([push('author-id', '2025-03-02T00:00:00Z'), published('2025-03-05T00:00:00Z'), push('author-id', '2025-03-04T00:00:00Z')], 'author-id', { creationDate: created }),
    { publishedAt: '2025-03-05T00:00:00Z' }, 'pushes before publishing are not announced')
  assert.deepEqual(resolveAuthorPullRequestActivity([published('2025-03-03T00:00:00Z'), published('2025-03-05T00:00:00Z')], 'author-id', { creationDate: created }),
    { publishedAt: '2025-03-05T00:00:00Z' }, 'the latest publish')
  assert.deepEqual(resolveAuthorPullRequestActivity([push('author-id', '2025-03-06T00:00:00Z'), published('2025-03-05T00:00:00Z')], 'author-id', { isDraft: true, creationDate: created }), {},
    'a draft has not been published yet')
  assert.deepEqual(resolveAuthorPullRequestActivity([{ ...push('author-id', '2025-03-06T00:00:00Z'), isDeleted: true }], 'author-id', {}), {})
})

test('only the signed-in user\'s own PRs carry author activity', async () => {
  const pr = (id: number, authorId: string) => ({
    pullRequestId: id, status: 'active', creationDate: '2025-03-01T00:00:00Z', repository: { id: 'repo-id', name: 'SharePortal' },
    createdBy: { id: authorId, displayName: authorId }, reviewers: [{ id: teamId, isContainer: true, vote: 0 }],
  })
  const push = (by: string, publishedDate: string) => ({
    publishedDate,
    properties: { CodeReviewThreadType: { $value: 'RefUpdate' }, CodeReviewRefUpdatedByTfId: { $value: by } },
    comments: [{ publishedDate, commentType: 'system' }],
  })
  const client = {
    async request<T>(options: { path: string; params?: Record<string, unknown> }): Promise<T> {
      if (options.path === '/project/_apis/git/repositories/SharePortal') return repository as T
      if (options.path === teamPath) return { id: teamId } as T
      if (options.path.endsWith('/connectionData')) return { authenticatedUser: { id: 'me' } } as T
      if (options.path.endsWith('/repositories/repo-id/pullrequests')) {
        return { value: listedBy(options.params) === teamId ? [pr(1, 'colleague'), pr(2, 'ME')] : [] } as T
      }
      if (options.path.endsWith('/pullRequests/1/threads')) return { value: [push('me', '2025-03-05T00:00:00Z')] } as T
      if (options.path.endsWith('/pullRequests/2/threads')) return { value: [push('Me', '2025-03-05T00:00:00Z'), push('colleague', '2025-03-06T00:00:00Z')] } as T
      if (/\/(policy\/evaluations|workitems)$/.test(options.path)) return { value: [] } as T
      throw new Error(`Unexpected request: ${options.path}`)
    },
  }

  const result = await fetchTeamPullRequestInbox(client, { ...team, orgName: 'pr-author-activity-test' })
  assert.deepEqual(
    result.items.map((item: { id: number; authorActivity?: object }) => [item.id, item.authorActivity]),
    [[1, undefined], [2, { publishedAt: '2025-03-01T00:00:00Z', pushedAt: '2025-03-05T00:00:00Z' }]],
  )
})

test('reviewer feedback waits on the author until someone else pushes, the author comments, or someone replies in the reviewer\'s threads', () => {
  const at = (day: number) => `2025-03-0${day}T00:00:00Z`
  const text = (authorId: string, day: number, extra: Record<string, unknown> = {}) =>
    ({ publishedDate: at(day), commentType: 'text', author: { id: authorId }, ...extra })
  const thread = (status: string, ...comments: Array<Record<string, unknown>>) =>
    ({ status, publishedDate: comments[0]?.publishedDate, comments })
  const system = (type: string, day: number, properties: Record<string, string>) => ({
    publishedDate: at(day),
    properties: { CodeReviewThreadType: { $value: type }, ...Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, { $value: value }])) },
    comments: [{ publishedDate: at(day), commentType: 'system' }],
  })
  const push = (by: string, day: number) => system('RefUpdate', day, { CodeReviewRefUpdatedByTfId: by })
  const vote = (by: string, result: number, day: number) =>
    system('VoteUpdate', day, { CodeReviewVotedByTfId: by, CodeReviewVoteResult: String(result) })
  const me = { id: 'ME', vote: 0 }
  const feedback = (threads: unknown[], reviewer = me) => resolveReviewerFeedback(threads, reviewer, 'AUTHOR-ID')
  const mine = thread('active', text('me', 2))

  assert.deepEqual(feedback([push('author-id', 1), mine]), { openThreadCount: 1, state: 'awaiting-author', updatedAt: '2025-03-01T00:00:00.000Z' })
  assert.deepEqual(feedback([mine, push('author-id', 3)]), { openThreadCount: 1, state: 'updated', updatedAt: '2025-03-03T00:00:00.000Z' })
  assert.equal(feedback([push('author-id', 4), mine, thread('active', text('author-id', 3)), push('me', 5)]).updatedAt,
    '2025-03-04T00:00:00.000Z', 'the newest update, not the first or my own push')
  assert.equal(feedback([mine, push('me', 3)]).state, 'awaiting-author', 'my own push is not an answer')
  assert.equal(feedback([mine, thread('active', text('author-id', 3))]).state, 'updated', 'an author comment anywhere')
  assert.equal(feedback([mine, thread('active', text('other', 3))]).state, 'awaiting-author', 'another reviewer\'s own thread')
  assert.equal(feedback([
    mine,
    thread('active', text('other', 3)),
    thread('active', text('other', 3), text('author-id', 4)),
    thread('active', text('author-id', 3)),
    thread('active', text('author-id', 3), text('bot', 4)),
    thread('fixed', text('other', 3)),
  ]).authorTurnThreadCount, 2, 'only others\' open threads whose latest comment isn\'t the author\'s wait on the author')
  assert.equal(resolveReviewerFeedback([thread('active', text('other', 3))], me).authorTurnThreadCount, 1, 'an unknown author can\'t have answered')

  const mention = (by: string, day: number, status = 'active') => thread(status, text(by, day, { content: 'Thoughts, @<ME>?' }))
  assert.equal(feedback([mine, mention('author-id', 3)]).mentionedAt, '2025-03-03T00:00:00.000Z')
  assert.equal(feedback([mention('other', 3), mention('author-id', 4), mention('other', 1, 'fixed')]).mentionedAt, '2025-03-04T00:00:00.000Z')
  assert.equal(feedback([mention('author-id', 2), thread('active', text('me', 3))]).mentionedAt, undefined, 'answered by a later comment')
  assert.equal(feedback([mention('author-id', 2), vote('me', 10, 3)]).mentionedAt, undefined, 'answered by a later vote')
  assert.equal(feedback([mention('author-id', 2), push('me', 3)]).mentionedAt, undefined, 'answered by a later push')
  assert.equal(feedback([mention('author-id', 2, 'closed')]).mentionedAt, undefined, 'resolved threads don\'t ask for anything')
  assert.equal(feedback([thread('active', text('author-id', 2, { content: '@<SOMEONE-ELSE> and @ME' }))]).mentionedAt, undefined)

  const publish = { ...system('IsDraftUpdate', 5, {}), comments: [{ publishedDate: at(5), commentType: 'system', content: 'Author published the pull request' }] }
  assert.equal(resolveReviewerFeedback([publish], me, 'AUTHOR-ID', '2025-02-01T00:00:00Z').publishedAt, '2025-03-05T00:00:00.000Z')
  assert.equal(feedback([thread('active', text('me', 2), text('other', 3))]).state, 'updated', 'a reply in my thread')
  assert.equal(feedback([thread('active', text('me', 2), text('author-id', 3), text('me', 4))]).state, 'awaiting-author',
    'my reply restarts the wait')
  assert.deepEqual(feedback([thread('pending', text('me', 2)), thread('fixed', text('me', 3))]), { openThreadCount: 1, state: 'awaiting-author' })
  assert.deepEqual(feedback([thread('fixed', text('me', 2)), push('author-id', 1)]), { openThreadCount: 0, updatedAt: '2025-03-01T00:00:00.000Z' },
    'resolved threads end the wait, and the last update is still known')
  assert.deepEqual(feedback([
    thread('active', text('me', 2, { isDeleted: true })),
    { ...thread('active', text('me', 2)), isDeleted: true },
  ]), { openThreadCount: 0 })

  const waiting = { id: 'me', vote: -5 }
  assert.deepEqual(feedback([push('author-id', 1), vote('ME', -5, 2)], waiting),
    { openThreadCount: 0, state: 'awaiting-author', updatedAt: '2025-03-01T00:00:00.000Z' })
  assert.equal(feedback([vote('me', -5, 2), push('author-id', 3)], waiting).state, 'updated')
  assert.equal(feedback([vote('me', -5, 2), vote('other', -10, 3), push('author-id', 1)], waiting).state, 'awaiting-author',
    'another reviewer\'s vote is not an answer')
  assert.deepEqual(feedback([push('author-id', 1)], waiting), { openThreadCount: 0, updatedAt: '2025-03-01T00:00:00.000Z' },
    'without a vote time, the PR is not held back')
  assert.deepEqual(feedback([vote('me', -5, 2)]), { openThreadCount: 0 }, 'a reset vote no longer waits')

  const created = '2025-02-01T00:00:00Z'
  assert.deepEqual(resolveReviewerFeedback([], me, 'AUTHOR-ID', created),
    { openThreadCount: 0, publishedAt: '2025-02-01T00:00:00.000Z', updatedAt: '2025-02-01T00:00:00.000Z' },
    'a PR nobody touched yet was last updated, and published, when it was created')
  assert.equal(resolveReviewerFeedback([mine, push('author-id', 3)], me, 'AUTHOR-ID', created).updatedAt, '2025-03-03T00:00:00.000Z')
})

test('each reviewer query paginates independently and deduplicates across pages and reviewers before enrichment', async () => {
  const listCalls: Array<Record<string, unknown> | undefined> = []
  let healthReads = 0
  const pr = (id: number) => ({
    pullRequestId: id, status: 'active', targetRefName: 'refs/heads/master',
    repository: { id: 'repo-id', name: 'SharePortal' },
  })
  const client = {
    async request<T>(options: { path: string; params?: Record<string, unknown> }): Promise<T> {
      if (options.path === '/project/_apis/git/repositories/SharePortal') return repository as T
      if (options.path === teamPath) return { id: teamId } as T
      if (options.path.endsWith('/pullrequests')) {
        listCalls.push(options.params)
        const offset = options.params?.['searchCriteria.reviewerId'] === teamId ? 0 : 50
        return { value: options.params?.['$skip'] === 0
          ? Array.from({ length: 100 }, (_, i) => pr(i + offset + 1))
          : [pr(offset + 100), pr(offset + 101)] } as T
      }
      if (options.path.endsWith('/policy/evaluations')) { healthReads++; return { value: [] } as T }
      if (options.path.endsWith('/workitems')) return { value: [] } as T
      if (options.path.endsWith('/connectionData')) return { authenticatedUser: { id: 'me' } } as T
      throw new Error(`Unexpected request: ${options.path}`)
    },
  }
  const result = await fetchTeamPullRequestInbox(client, team)
  assert.equal(result.items.length, 151)
  assert.equal(healthReads, 151)
  for (const reviewerId of [teamId, 'me']) {
    assert.deepEqual(listCalls.filter((params) => params?.['searchCriteria.reviewerId'] === reviewerId)
      .map((params) => [params?.['$skip'], params?.['$top'], params?.['searchCriteria.targetRefName']]), [
      [0, 100, undefined], [100, 100, undefined],
    ])
  }
})

test('my own active PRs outside the review queue, including drafts, are added once and marked outside the queue', async () => {
  const calls: Array<{ path: string; params?: Record<string, unknown> }> = []
  const pr = (id: number, authorId: string, extra: Record<string, unknown> = {}) => ({
    pullRequestId: id, status: 'active', repository: { id: 'repo-id', name: 'SharePortal' },
    createdBy: { id: authorId, displayName: authorId }, reviewers: [], ...extra,
  })
  const client = {
    async request<T>(options: { path: string; params?: Record<string, unknown> }): Promise<T> {
      calls.push(options)
      if (options.path === '/project/_apis/git/repositories/SharePortal') return repository as T
      if (options.path === teamPath) return { id: teamId } as T
      if (options.path.endsWith('/connectionData')) return { authenticatedUser: { id: 'me' } } as T
      if (options.path.endsWith('/repositories/repo-id/pullrequests')) {
        const listed = listedBy(options.params)
        if (listed === teamId) return { value: [pr(1, 'colleague'), pr(3, 'me', { reviewers: [{ id: teamId, isContainer: true, vote: 0 }] })] } as T
        if (listed === 'creator:me') {
          assert.equal(options.params?.['searchCriteria.reviewerId'], undefined)
          assert.equal(options.params?.['searchCriteria.status'], 'active')
          return { value: [
            pr(3, 'me'),
            // A group reviewer on my own draft doesn't make To review need my group memberships.
            pr(4, 'me', { isDraft: true, reviewers: [{ id: 'other-group', isContainer: true, vote: 0 }] }),
            pr(5, 'me', { repository: { id: 'other-repo', name: 'Other' } }),
            pr(6, 'me', { status: 'completed' }),
          ] } as T
        }
        return { value: [] } as T
      }
      if (/\/(policy\/evaluations|workitems|threads)$/.test(options.path)) return { value: [] } as T
      throw new Error(`Unexpected request: ${options.path}`)
    },
  }
  const result = await fetchTeamPullRequestInbox(client, { ...team, orgName: 'pr-my-drafts-test' })
  assert.deepEqual(
    result.items.map((item: { id: number; isDraft: boolean; outsideReviewQueue?: boolean }) => [item.id, item.isDraft, item.outsideReviewQueue]),
    [[1, false, undefined], [3, false, undefined], [4, true, true]],
  )
  assert.equal(calls.filter((call) => call.path.endsWith('/policy/evaluations')).length, 3)
  assert.equal(calls.some((call) => call.path.includes('/graph/')), false)
  assert.equal(result.groupMembershipUnavailable, false)
})

test('a reloaded PR is read fresh, keeps its listed group assignments, and leaves the inbox once it would not be listed', async () => {
  const calls: Array<{ method?: string; path: string }> = []
  let current: Record<string, unknown> = {}
  const client = {
    async request<T>(options: { method?: string; path: string }): Promise<T> {
      calls.push(options)
      if (options.path.toLowerCase() === '/project/_apis/git/repositories/repo-id/pullrequests/3') return current as T
      if (options.path.endsWith('/pullRequests/3/workitems')) return { value: [{ id: '7' }] } as T
      if (options.path === '/_apis/wit/workitemsbatch') return { value: [{ id: 7, fields: { 'System.Title': 'Story', 'System.WorkItemType': 'User Story' } }] } as T
      if (options.path === '/_apis/wit/workitemicons') return { value: [] } as T
      if (/\/(policy\/evaluations|threads)$/.test(options.path)) return { value: [] } as T
      throw new Error(`Unexpected request: ${options.path}`)
    },
  }
  const inbox = { teamId, currentUserId: 'Me' }
  const listed = {
    id: 3, repositoryId: 'REPO-ID', isDraft: true, outsideReviewQueue: true,
    reviewers: [{ id: 'reviewer-group', isContainer: true, vote: 0, descriptor: 'review-group-descriptor', assignedToCurrentUserGroup: true }],
  }
  const fresh = (extra: Record<string, unknown> = {}) => ({
    pullRequestId: 3, title: 'Published', status: 'active', isDraft: false,
    repository: { id: 'repo-id', name: 'SharePortal', project: { id: 'project-id' } },
    createdBy: { id: 'me', displayName: 'Me' },
    reviewers: [
      { id: teamId.toUpperCase(), isContainer: true, vote: 0 },
      { id: 'Reviewer-Group', isContainer: true, vote: 0 },
    ],
    _links: { web: { href: 'https://dev.azure.com/org/project/_git/repo/pullrequest/3' } },
    ...extra,
  })

  current = fresh()
  const row = await fetchTeamPullRequest(client, team, listed, inbox)
  assert.equal(row.title, 'Published')
  assert.equal(row.isDraft, false)
  assert.equal(row.outsideReviewQueue, undefined, 'publishing put the configured team on it')
  assert.deepEqual(row.reviewers.map((reviewer: { assignedToConfiguredTeam?: boolean; assignedToCurrentUserGroup?: boolean; descriptor?: string }) =>
    [reviewer.assignedToConfiguredTeam, reviewer.assignedToCurrentUserGroup, reviewer.descriptor]), [
    [true, undefined, undefined],
    [undefined, true, 'review-group-descriptor'],
  ])
  assert.deepEqual(row.linkedWorkItems.map((item: { id: number; title?: string }) => [item.id, item.title]), [[7, 'Story']])
  assert.equal(calls.some((call) => /\/graph\/|\/pullrequests$|\/_apis\/projects\//.test(call.path)), false, 'nothing but this PR is read again')

  current = fresh({ reviewers: [] })
  assert.equal((await fetchTeamPullRequest(client, team, listed, inbox)).outsideReviewQueue, true, 'my own PR stays listed outside the queue')
  for (const gone of [
    fresh({ status: 'completed' }),
    fresh({ reviewers: [], createdBy: { id: 'colleague' } }),
    fresh({ repository: { id: 'other-repo', name: 'Other' } }),
  ]) {
    current = gone
    calls.length = 0
    assert.equal(await fetchTeamPullRequest(client, team, listed, inbox), null)
    assert.equal(calls.length, 1, 'a PR that would not be listed is not enriched')
  }
  await assert.rejects(fetchTeamPullRequest(client, team, { ...listed, repositoryId: undefined }, inbox), /repository/)
})

test('replacing a PR swaps or removes only that row, telling apart equal IDs in other repositories', () => {
  const inbox = {
    teamId, currentUserId: 'me', syncedAt: 1, currentUserUnavailable: false, groupMembershipUnavailable: false,
    items: [{ id: 1, repositoryId: 'repo-id', title: 'one' }, { id: 2, repositoryId: 'repo-id', title: 'two' }, { id: 1, repositoryId: 'other', title: 'elsewhere' }],
  }
  const titles = (result: { items: Array<{ title: string }> }) => result.items.map((item) => item.title)
  const replaced = replaceTeamPullRequest(inbox, { id: 1, repositoryId: 'REPO-ID' }, { id: 1, repositoryId: 'repo-id', title: 'one again' })
  assert.deepEqual(titles(replaced), ['one again', 'two', 'elsewhere'])
  assert.equal(replaced.syncedAt, 1)
  assert.deepEqual(titles(inbox), ['one', 'two', 'elsewhere'])
  assert.deepEqual(titles(replaceTeamPullRequest(inbox, { id: 2, repositoryId: 'repo-id' }, null)), ['one', 'elsewhere'])
  assert.equal(replaceTeamPullRequest(inbox, { id: 9, repositoryId: 'repo-id' }, null), inbox)
})

test('reloading a PR patches only its row into the cached inbox, and a failed reload drops the cached inbox', async (t) => {
  let lists = 0
  let title = 'Before'
  let readable = true
  const pr = (id: number, prTitle: string) => ({
    pullRequestId: id, title: prTitle, status: 'active', createdBy: { id: 'colleague' },
    repository: { id: 'repo-id', name: 'SharePortal', project: { id: 'project-id' } },
    reviewers: [{ id: teamId, isContainer: true, vote: 0 }],
    _links: { web: { href: `https://dev.azure.com/org/project/_git/repo/pullrequest/${id}` } },
  })
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/repositories/SharePortal')) return Response.json(repository)
    if (url.pathname.endsWith('/teams/team')) return Response.json({ id: teamId })
    if (url.pathname.endsWith('/connectionData')) return Response.json({ authenticatedUser: { id: 'me' } })
    if (url.pathname.endsWith('/repositories/repo-id/pullrequests')) {
      const byTeam = listedBy(Object.fromEntries(url.searchParams)) === teamId
      if (byTeam) lists++
      return Response.json({ value: byTeam ? [pr(1, 'One'), pr(2, title)] : [] })
    }
    if (url.pathname.endsWith('/repositories/repo-id/pullrequests/2')) {
      return readable ? Response.json(pr(2, title)) : new Response('Not found', { status: 404 })
    }
    if (/\/(policy\/evaluations|workitems|threads)$/.test(url.pathname)) return Response.json({ value: [] })
    throw new Error(`Unexpected request: ${url.pathname}`)
  })
  const engine = new AdoQueryEngine('mock-token')
  const engineTeam = { ...team, id: 'team-id', orgName: 'pr-row-reload-test' }
  const titles = (result: { items: Array<{ title: string }> }) => result.items.map((item) => item.title)
  const loaded = await engine.getTeamPullRequestInbox(engineTeam)
  assert.equal(loaded.teamId, teamId)
  assert.equal(lists, 1)

  title = 'After'
  const row = await engine.reloadTeamPullRequest(engineTeam, loaded.items[1], loaded)
  assert.equal(row.title, 'After')
  const cached = await engine.getTeamPullRequestInbox(engineTeam)
  assert.deepEqual(titles(cached), ['One', 'After'])
  assert.equal(cached.syncedAt, loaded.syncedAt)
  assert.equal(lists, 1, 'the cached inbox is patched rather than listed again')

  readable = false
  await assert.rejects(engine.reloadTeamPullRequest(engineTeam, loaded.items[1], loaded))
  assert.deepEqual(titles(await engine.getTeamPullRequestInbox(engineTeam)), ['One', 'After'])
  assert.equal(lists, 2, 'a failed reload drops the cached inbox')
})

test('a shared inbox load survives consumer abort and caches by repository and configured team', async (t) => {
  let releaseQuery: (() => void) | undefined
  let queries = 0
  const requestedReviewers: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    if (/\/repositories\/(SharePortal|Other%20repo)$/.test(url.pathname)) {
      queries++
      if (queries === 1) {
        await new Promise<void>((resolve, reject) => {
          releaseQuery = resolve
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true })
        })
      }
      return Response.json(repository)
    }
    if (url.pathname.endsWith('/teams/team')) return Response.json({ id: teamId })
    if (url.pathname.endsWith('/teams/Other%20team')) return Response.json({ id: 'other-team-id' })
    if (url.pathname.endsWith('/repositories/repo-id/pullrequests')) {
      assert.equal(url.searchParams.has('searchCriteria.targetRefName'), false)
      requestedReviewers.push(String(listedBy(Object.fromEntries(url.searchParams))))
      return Response.json({ value: [] })
    }
    if (url.pathname.endsWith('/connectionData')) return Response.json({ authenticatedUser: { id: 'me' } })
    if (url.pathname.endsWith('/projects/project')) return Response.json({ id: 'project-id' })
    throw new Error(`Unexpected request: ${url.pathname}`)
  })
  const engine = new AdoQueryEngine('mock-token')
  const engineTeam = { ...team, id: 'team-id', orgName: 'pr-abort-cache-test' }
  const controller = new AbortController()
  const first = engine.getTeamPullRequestInbox(engineTeam, controller.signal)
  const consumer = engine.getTeamPullRequestInbox(engineTeam)
  // StrictMode cleans up the first effect before mounting its replacement.
  controller.abort()
  releaseQuery!()
  const [result, shared] = await Promise.all([first, consumer])
  assert.deepEqual(result, shared)
  assert.equal(queries, 1)
  assert.equal((await engine.getTeamPullRequestInbox(engineTeam)).syncedAt, result.syncedAt)
  assert.equal(queries, 1)
  await engine.getTeamPullRequestInbox({ ...engineTeam, areaPath: 'project\\Other' })
  assert.equal(queries, 1, 'area changes do not affect repository PR scope')
  await engine.getTeamPullRequestInbox({ ...engineTeam, repoName: 'Other repo' })
  assert.equal(queries, 2)
  await engine.getTeamPullRequestInbox({ ...engineTeam, teamName: 'Other team' })
  assert.equal(queries, 3)
  await engine.getTeamPullRequestInbox(engineTeam, undefined, { forceRefresh: true })
  assert.equal(queries, 4)
  assert.deepEqual(requestedReviewers, [
    teamId, 'me', 'creator:me',
    teamId, 'me', 'creator:me',
    'other-team-id', 'me', 'creator:me',
    teamId, 'me', 'creator:me',
  ])
})

function requeueClient({
  status = 'completed',
  expired = true,
  policyStatus = 'queued',
  patchError,
}: {
  status?: string
  expired?: boolean
  policyStatus?: string
  patchError?: Error
} = {}) {
  const calls: Array<{ method?: string; path: string; body?: unknown }> = []
  return {
    calls,
    client: {
      async request<T>(options: { method?: string; path: string; body?: unknown }): Promise<T> {
        calls.push(options)
        if (options.path.endsWith('/_apis/policy/evaluations/evaluation-1')) {
          if (options.method === 'PATCH') {
            if (patchError) throw patchError
            return {} as T
          }
          return {
            status: policyStatus,
            evaluationId: 'evaluation-1',
            configuration: { isBlocking: true, isEnabled: true, type: { displayName: 'Build' } },
            context: { isExpired: expired, buildId: 100 },
          } as T
        }
        if (options.path.endsWith('/_apis/build/builds/100')) {
          return { status, finishTime: status === 'completed' ? '2025-01-01T00:00:00Z' : undefined } as T
        }
        throw new Error(`Unexpected request: ${options.path}`)
      },
    },
  }
}

test('requeue validates that the required expired build has finished before PATCHing its evaluation', async () => {
  const { client, calls } = requeueClient()
  await requeueExpiredPullRequestBuild(client, team, { id: 42, repositoryId: 'repo-id' }, 'evaluation-1')
  const patch = calls.find((call) => call.method === 'PATCH')
  assert.equal(patch?.path, '/project/_apis/policy/evaluations/evaluation-1')
  assert.deepEqual(patch?.body, { status: 'queued' })
})

test('requeue refuses active builds and no longer-expired evaluations without PATCHing', async () => {
  for (const options of [{ status: 'inProgress' }, { expired: false }, { policyStatus: 'notApplicable' }]) {
    const { client, calls } = requeueClient(options)
    await assert.rejects(
      requeueExpiredPullRequestBuild(client, team, { id: 42, repositoryId: 'repo-id' }, 'evaluation-1'),
    )
    assert.equal(calls.some((call) => call.method === 'PATCH'), false)
  }
})

test('requeue permission failures explain the Code read/write PAT requirement', async () => {
  const { client } = requeueClient({ patchError: new AdoWriteError(403) })
  await assert.rejects(
    requeueExpiredPullRequestBuild(client, team, { id: 42, repositoryId: 'repo-id' }, 'evaluation-1'),
    (error: unknown) => error instanceof AdoWriteError
      && error.action === 'requeue'
      && /Code \(Read & write\)/.test(error.message),
  )
})

test('re-running a failed validation PATCHes its evaluation once the failed build has finished, expired or not', async () => {
  for (const expired of [false, true]) {
    const { client, calls } = requeueClient({ policyStatus: 'rejected', expired })
    await requeueFailedPullRequestBuild(client, team, { id: 42, repositoryId: 'repo-id' }, 'evaluation-1')
    const patch = calls.find((call) => call.method === 'PATCH')
    assert.equal(patch?.path, '/project/_apis/policy/evaluations/evaluation-1')
    assert.deepEqual(patch?.body, { status: 'queued' })
  }
})

test('re-running refuses an evaluation that no longer failed, or a build still running, without PATCHing', async () => {
  const cases = [
    { options: { policyStatus: 'approved', expired: false }, message: /no longer a failed/ },
    { options: { policyStatus: 'queued', expired: true }, message: /no longer a failed/ },
    { options: { policyStatus: 'rejected', status: 'inProgress' }, message: /still queued or running\. It was not run again/ },
  ]
  for (const { options, message } of cases) {
    const { client, calls } = requeueClient(options)
    await assert.rejects(requeueFailedPullRequestBuild(client, team, { id: 42, repositoryId: 'repo-id' }, 'evaluation-1'), message)
    assert.equal(calls.some((call) => call.method === 'PATCH'), false)
  }
})

function patchClient(outcome: Record<string, unknown> | Error) {
  const calls: Array<{ method?: string; path: string; params?: Record<string, unknown>; body?: unknown; contentType?: string }> = []
  return {
    calls,
    client: {
      async request<T>(options: typeof calls[number]): Promise<T> {
        calls.push(options)
        if (outcome instanceof Error) throw outcome
        return { pullRequestId: 42, ...outcome } as T
      },
    },
  }
}

test('publish PATCHes the draft flag off and checks that Azure DevOps published the PR', async () => {
  const { client, calls } = patchClient({ isDraft: false })
  await publishDraftPullRequest(client, team, { id: 42, repositoryId: 'repo-id' })
  assert.deepEqual(calls.map(({ method, path, params, body, contentType }) => ({ method, path, params, body, contentType })), [{
    method: 'PATCH',
    path: '/project/_apis/git/repositories/repo-id/pullrequests/42',
    params: { 'api-version': '7.1' },
    body: { isDraft: false },
    contentType: 'application/json',
  }])

  await assert.rejects(publishDraftPullRequest(patchClient({ isDraft: true }).client, team, { id: 42, repositoryId: 'repo-id' }), /kept this pull request as a draft/)
  const missingRepository = patchClient({ isDraft: false })
  await assert.rejects(publishDraftPullRequest(missingRepository.client, team, { id: 42, repositoryId: '' }), /repository/)
  assert.equal(missingRepository.calls.length, 0)
})

test('publish permission failures explain the Code read/write PAT requirement', async () => {
  for (const status of [401, 403]) {
    await assert.rejects(
      publishDraftPullRequest(patchClient(new AdoWriteError(status)).client, team, { id: 42, repositoryId: 'repo-id' }),
      (error: unknown) => error instanceof AdoWriteError
        && error.action === 'publish'
        && /Code \(Read & write\)/.test(error.message)
        && /The draft was not published\./.test(error.message),
    )
  }
})

const readyToComplete = { id: 42, repositoryId: 'repo-id', lastMergeSourceCommitId: 'source-commit' }
const completeOptions = { mergeStrategy: 'squash', deleteSourceBranch: true, transitionWorkItems: false }

test('complete PATCHes the trial-merged commit with the chosen options and reports whether Azure DevOps merged it', async () => {
  const { client, calls } = patchClient({ status: 'completed' })
  const savedOptions = { mergeStrategy: 'rebase', deleteSourceBranch: false, mergeCommitMessage: 'Merged PR 42: Add inbox support' }
  assert.equal(await completePullRequest(client, team, { ...readyToComplete, completionOptions: savedOptions }, completeOptions), 'completed')
  assert.deepEqual(calls.map(({ method, path, params, body, contentType }) => ({ method, path, params, body, contentType })), [{
    method: 'PATCH',
    path: '/project/_apis/git/repositories/repo-id/pullrequests/42',
    params: { 'api-version': '7.1' },
    body: {
      status: 'completed',
      lastMergeSourceCommit: { commitId: 'source-commit' },
      // The dialog's choices win over saved options; only a saved merge commit message carries over.
      completionOptions: { ...completeOptions, mergeCommitMessage: 'Merged PR 42: Add inbox support' },
    },
    contentType: 'application/json',
  }])

  const queued = patchClient({ status: 'active', completionQueueTime: '2025-01-05T00:00:00Z' })
  assert.equal(await completePullRequest(queued.client, team, readyToComplete, completeOptions), 'queued')
  assert.equal('mergeCommitMessage' in (queued.calls[0].body as { completionOptions: object }).completionOptions, false)
  await assert.rejects(completePullRequest(patchClient({ status: 'active' }).client, team, readyToComplete, completeOptions), /did not complete PR 42/)
  await assert.rejects(
    completePullRequest(patchClient({ status: 'active', mergeFailureMessage: 'Merge conflicts in src/app.ts' }).client, team, readyToComplete, completeOptions),
    /could not complete PR 42: Merge conflicts in src\/app\.ts/,
  )
  for (const pullRequest of [{ ...readyToComplete, repositoryId: '' }, { ...readyToComplete, lastMergeSourceCommitId: undefined }]) {
    const unsent = patchClient({ status: 'completed' })
    await assert.rejects(completePullRequest(unsent.client, team, pullRequest, completeOptions), /Refresh and try again/)
    assert.equal(unsent.calls.length, 0)
  }
})

test('complete failures explain the Code read/write PAT requirement or a stale or blocked PR', async () => {
  for (const status of [401, 403]) {
    await assert.rejects(
      completePullRequest(patchClient(new AdoWriteError(status)).client, team, readyToComplete, completeOptions),
      (error: unknown) => error instanceof AdoWriteError
        && error.action === 'complete'
        && /Code \(Read & write\)/.test(error.message)
        && /The PR was not completed\./.test(error.message),
    )
  }
  await assert.rejects(
    completePullRequest(patchClient(new AdoWriteError(409)).client, team, readyToComplete, completeOptions),
    (error: unknown) => error instanceof AdoWriteError
      && /newer push, a merge conflict, or a branch policy/.test(error.message)
      && /The PR was not completed\./.test(error.message),
  )
})

test('comment POSTs a new active thread with the text, and explains the Code read/write PAT requirement when refused', async () => {
  const { client, calls } = patchClient({})
  await addPullRequestComment(client, team, { id: 42, repositoryId: 'repo-id' }, '  @abc-123, this PR is waiting on a review.  ')
  assert.deepEqual(calls.map(({ method, path, params, body, contentType }) => ({ method, path, params, body, contentType })), [{
    method: 'POST',
    path: '/project/_apis/git/repositories/repo-id/pullrequests/42/threads',
    params: { 'api-version': '7.1' },
    body: { comments: [{ parentCommentId: 0, content: '@abc-123, this PR is waiting on a review.', commentType: 'text' }], status: 'active' },
    contentType: 'application/json',
  }])

  for (const unsent of [
    { pullRequest: { id: 42, repositoryId: '' }, content: 'Hello', message: /repository/ },
    { pullRequest: { id: 42, repositoryId: 'repo-id' }, content: '   ', message: /Write a comment/ },
  ]) {
    const none = patchClient({})
    await assert.rejects(addPullRequestComment(none.client, team, unsent.pullRequest, unsent.content), unsent.message)
    assert.equal(none.calls.length, 0)
  }

  for (const status of [401, 403]) {
    await assert.rejects(
      addPullRequestComment(patchClient(new AdoWriteError(status)).client, team, { id: 42, repositoryId: 'repo-id' }, 'Hello'),
      (error: unknown) => error instanceof AdoWriteError
        && error.action === 'comment'
        && /Code \(Read & write\)/.test(error.message)
        && /No comment was posted\./.test(error.message),
    )
  }
})

function policyClient(policies: unknown[]) {
  const calls: Array<{ method?: string; path: string; params?: Record<string, unknown> }> = []
  return {
    calls,
    client: {
      async request<T>(options: typeof calls[number]): Promise<T> {
        calls.push(options)
        return { value: policies } as T
      },
    },
  }
}

test('allowed merge types intersect the target branch\'s enforced merge type policies', async () => {
  const pullRequest = { repositoryId: 'repo-id', targetBranch: 'release/2025' }
  const open = policyClient([])
  assert.deepEqual(await fetchAllowedMergeStrategies(open.client, team, pullRequest), ['noFastForward', 'squash', 'rebase', 'rebaseMerge'])
  assert.deepEqual(open.calls.map(({ method, path, params }) => ({ method, path, params })), [{
    method: 'GET',
    path: '/project/_apis/git/policy/configurations',
    params: {
      'api-version': '7.1',
      repositoryId: 'repo-id',
      refName: 'refs/heads/release/2025',
      policyType: 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab',
    },
  }])

  const limited = policyClient([
    { isEnabled: true, isBlocking: true, settings: { allowSquash: true, allowRebase: true, allowNoFastForward: false, allowRebaseMerge: false } },
    { isEnabled: true, isBlocking: true, settings: { allowSquash: true, allowNoFastForward: true } },
    { isEnabled: false, isBlocking: true, settings: { allowRebase: true } },
    { isEnabled: true, isBlocking: false, settings: { allowRebase: true } },
    { isEnabled: true, isBlocking: true, isDeleted: true, settings: { allowRebase: true } },
  ])
  assert.deepEqual(await fetchAllowedMergeStrategies(limited.client, team, pullRequest), ['squash'])
  assert.deepEqual(await fetchAllowedMergeStrategies(policyClient([{ isEnabled: true, isBlocking: true, settings: { useSquashMerge: true } }]).client, team, pullRequest), ['squash'])
  assert.deepEqual(
    await fetchAllowedMergeStrategies(policyClient([{ isEnabled: true, isBlocking: true, settings: { useSquashMerge: false } }]).client, team, pullRequest),
    ['noFastForward', 'squash', 'rebase', 'rebaseMerge'],
  )
  await assert.rejects(
    fetchAllowedMergeStrategies(policyClient([
      { isEnabled: true, isBlocking: true, settings: { allowSquash: true } },
      { isEnabled: true, isBlocking: true, settings: { allowRebase: true } },
    ]).client, team, pullRequest),
    /allow no merge type/,
  )
  const missingBranch = policyClient([])
  await assert.rejects(fetchAllowedMergeStrategies(missingBranch.client, team, { repositoryId: 'repo-id' }), /target branch/)
  assert.equal(missingBranch.calls.length, 0)
})
