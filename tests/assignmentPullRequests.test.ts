import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { TeamPullRequest } from '../src/ado/teamPullRequestInboxApi.ts'
import type { PullRequestCheckDetail, WorkItemPullRequestSummary } from '../src/ado/types.ts'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  ssr: { noExternal: [/^@stratakit\//] },
})
after(() => server.close())
const { countDraftPullRequests, getAssignmentPullRequests, getSoleBlockerChecks, groupPullRequestsByWorkItem } =
  await server.ssrLoadModule('/src/features/standup/utils/assignmentPullRequests.ts')
const { getAssignmentPullRequestStep } = await server.ssrLoadModule('/src/features/standup/components/myAssignmentsDisplay.ts')

const build = (overrides: Partial<PullRequestCheckDetail> = {}): PullRequestCheckDetail => ({
  name: 'CI', state: 'passing', optional: false, expired: false, source: 'build', policyType: 'build', evaluationId: 'evaluation-1', buildId: 7,
  ...overrides,
})

function pullRequest(
  checks: PullRequestCheckDetail[],
  overrides: Partial<TeamPullRequest> & { summary?: Partial<WorkItemPullRequestSummary> } = {},
): TeamPullRequest {
  const { summary, ...rest } = overrides
  return {
    id: 1,
    title: 'Change',
    url: 'https://example.test/pr/1',
    repositoryId: 'repo-id',
    repositoryName: 'repo',
    isDraft: false,
    reviewers: [],
    linkedWorkItems: [{ id: 42 }],
    workItemsUnavailable: false,
    mergeStatus: 'succeeded',
    lastMergeSourceCommitId: 'abc',
    summary: {
      id: 1,
      title: 'Change',
      url: 'https://example.test/pr/1',
      repositoryId: 'repo-id',
      reviewPolicy: { requiredApprovals: 1, state: 'passing' },
      checks: {
        state: checks.some((check) => check.state === 'failing') ? 'failing' : 'passing',
        total: checks.length, passing: 0, pending: 0, failing: 0, failingNames: [], checks,
      },
      ...summary,
    },
    ...rest,
  } as TeamPullRequest
}

test('an expired or failed required validation is offered to run again when it is all that blocks completion', () => {
  assert.deepEqual(getSoleBlockerChecks(pullRequest([build({ expired: true })])), [{ name: 'CI', evaluationId: 'evaluation-1', kind: 'expired' }])
  assert.deepEqual(getSoleBlockerChecks(pullRequest([build({ state: 'failing' })])), [{ name: 'CI', evaluationId: 'evaluation-1', kind: 'failed' }])
  assert.deepEqual(getSoleBlockerChecks(pullRequest([
    build({ name: 'Lint', evaluationId: 'evaluation-2', buildId: 8, state: 'failing' }),
    build({ expired: true }),
    build({ name: 'Optional', optional: true, state: 'failing' }),
    build({ name: 'Docs', state: 'skipped' }),
    build({ name: 'Unit tests' }),
  ])), [
    { name: 'Lint', evaluationId: 'evaluation-2', kind: 'failed' },
    { name: 'CI', evaluationId: 'evaluation-1', kind: 'expired' },
  ])
})

test('nothing is offered when a passing set of checks leaves nothing to run again', () => {
  assert.deepEqual(getSoleBlockerChecks(pullRequest([build()])), [])
  assert.deepEqual(getSoleBlockerChecks(pullRequest([])), [])
})

test('re-running is not offered while anything else is in the way of completing the pull request', () => {
  const expired = [build({ expired: true })]
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { isDraft: true })), [], 'a draft')
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { summary: { reviewPolicy: { requiredApprovals: 1, state: 'pending' } } })), [], 'a missing approval')
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { summary: { reviewPolicy: undefined } })), [], 'no review policy to confirm approvals')
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { summary: { reviewState: 'waiting-for-author' } })), [], 'a Wait for author vote')
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { summary: { reviewState: 'rejected' } })), [], 'a rejection')
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { mergeStatus: 'conflicts' })), [], 'a merge conflict')
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { mergeStatus: undefined })), [], 'a merge not yet tried')
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { lastMergeSourceCommitId: undefined })), [], 'no merge commit to complete with')
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { summary: { checks: undefined } })), [], 'no checks read')
  assert.deepEqual(getSoleBlockerChecks(pullRequest(expired, { summary: { checks: { state: 'unavailable', total: 0, passing: 0, pending: 0, failing: 0, failingNames: [], checks: [] } } })), [], 'checks unavailable')
})

test('re-running is not offered when another required check is running or failed in a way a build cannot fix', () => {
  const expired = build({ expired: true })
  assert.deepEqual(getSoleBlockerChecks(pullRequest([expired, build({ name: 'Slow', state: 'pending' })])), [], 'a check still running')
  assert.deepEqual(getSoleBlockerChecks(pullRequest([expired, build({
    name: 'Comments', state: 'failing', policyType: 'comment requirements', source: 'policy-derived', evaluationId: undefined, buildId: undefined,
  })])), [], 'an open comment')
  assert.deepEqual(getSoleBlockerChecks(pullRequest([build({ state: 'failing', buildId: undefined })])), [], 'a failure with no build')
  assert.deepEqual(getSoleBlockerChecks(pullRequest([build({ expired: true, evaluationId: undefined })])), [], 'an expired check with no evaluation')
})

test('a work item finds the pull requests that link to it', () => {
  const first = pullRequest([], { id: 1, linkedWorkItems: [{ id: 42 }, { id: 43 }] })
  const second = pullRequest([], { id: 2, linkedWorkItems: [{ id: 43 }] })
  const byWorkItem = groupPullRequestsByWorkItem([first, second])
  assert.deepEqual(byWorkItem.get(42)?.map((candidate: TeamPullRequest) => candidate.id), [1])
  assert.deepEqual(byWorkItem.get(43)?.map((candidate: TeamPullRequest) => candidate.id), [1, 2])
  assert.equal(byWorkItem.get(44), undefined)
})

test('a work item shows the board\'s open pull requests, read from the inbox, and its drafts', () => {
  const open = pullRequest([], { id: 1 })
  const fresher = { ...open, summary: { ...open.summary, title: 'Fresher' } } as TeamPullRequest
  const draft = pullRequest([], { id: 2, isDraft: true, repositoryId: 'other-repo', summary: { id: 2 } })
  const merged = pullRequest([], { id: 3 })

  const shown = getAssignmentPullRequests([{ ...open.summary, repositoryId: 'REPO-ID' }], [fresher, draft, merged])
  assert.deepEqual(shown.map((entry: { summary: WorkItemPullRequestSummary }) => [entry.summary.id, entry.summary.title]), [[1, 'Fresher'], [2, 'Change']])
  assert.equal(shown[0].inbox, fresher)
  assert.equal(shown[1].inbox, draft)

  const boardOnly = getAssignmentPullRequests([open.summary], undefined)
  assert.equal(boardOnly.length, 1)
  assert.equal(boardOnly[0].inbox, undefined)
  assert.equal(boardOnly[0].summary, open.summary)
})

test('rows count the drafts the inbox lists for their items, so a draft is not taken for a missing pull request', () => {
  const row = (overrides: Record<string, unknown> = {}) => ({ item: { id: 42 }, openPullRequests: [], otherPullRequestCount: 2, ...overrides })
  const draft = pullRequest([], { id: 2, isDraft: true, summary: { id: 2 } })
  const merged = pullRequest([], { id: 3 })

  const [counted] = countDraftPullRequests([row()], new Map([[42, [draft, merged]]]))
  assert.equal(counted.draftPullRequestCount, 1)
  assert.equal(counted.otherPullRequestCount, 1, 'the linked count includes the draft')

  const untouched = row()
  assert.equal(countDraftPullRequests([untouched], new Map([[42, [merged]]]))[0], untouched, 'no draft, no change')
  assert.equal(countDraftPullRequests([untouched], new Map())[0], untouched, 'nothing read from the inbox')
})

test('a pull request\'s line is replaced only where the quick actions make another line the true one', () => {
  const stepOf = (pr: TeamPullRequest) => getAssignmentPullRequestStep(pr, getSoleBlockerChecks(pr))
  const expired = stepOf(pullRequest([build({ expired: true })]))
  assert.equal(expired?.text, 'Re-run expired check: CI')
  assert.equal(expired?.tone, 'attention')
  assert.equal(stepOf(pullRequest([build({ state: 'failing' })])), undefined, 'a failure keeps the board\'s Fix failing check')
  assert.equal(stepOf(pullRequest([build()])), undefined)
  assert.equal(stepOf(pullRequest([build({ expired: true })], { summary: { reviewPolicy: { requiredApprovals: 1, state: 'pending' } } })), undefined, 'approvals are missing too')
  assert.equal(stepOf(pullRequest([build({ expired: true })], { isDraft: true }))?.text, 'Publish draft')
})
