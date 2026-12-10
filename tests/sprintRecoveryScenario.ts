// A small sprint for the recovery tests. On Monday 19 Oct 2026 with five working days left:
// Billy holds an approved PR (item 1) and a long-blocked item (2), Alex's PR needs a review (4), and item 3 waits for an owner.
export const today = new Date(2026, 9, 19, 10)
export const team = { id: 'team-1', orgName: 'org', projectName: 'Project' }
// No finish date: a snooze's length is then never capped by when the sprint ends, whatever day a test runs.
export const hookSprint = { name: 'S1', fullName: 'Project\\S1' }
export const nextSprint = { name: 'S2', fullName: 'Project\\S2' }
export const alex = { displayName: 'Alex Rivera', uniqueName: 'alex@example.com' }
export const billy = { displayName: 'Billy Chen', uniqueName: 'billy@example.com' }
export const casey = { displayName: 'Casey Ng', uniqueName: 'casey@example.com' }
export const lanes = [alex, billy, casey].map((identity) => ({ key: identity.displayName.toLowerCase(), identity }))

export const passingChecks = { state: 'passing', checks: [{ name: 'Build', state: 'passing', optional: false, expired: false, source: 'policy' }] }
export const failingChecks = { state: 'failing', checks: [{ name: 'Build', state: 'failing', optional: false, expired: false, source: 'policy' }] }
export const summary = (id: number, extra: Record<string, unknown> = {}) => ({
  id, repositoryId: 'repo-1', title: `PR ${id}`, url: `https://example.test/pr/${id}`,
  approvalCount: 2, checks: passingChecks, reviewPolicy: { requiredApprovals: 2, state: 'passing' }, ...extra,
})
export const card = (id: number, status: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Item ${id}`, state: 'Approved', workItemType: 'Product Backlog Item', status, effort: 5,
  iterationPath: 'Project\\S1', sprintName: 'S1', ...extra,
})

export const readyPr = summary(20)
export const reviewPr = summary(40, { approvalCount: 0, reviewPolicy: { requiredApprovals: 2, state: 'pending' } })
export const items = [
  card(1, 'Active', { assignedTo: billy, activePullRequests: [readyPr] }),
  card(2, 'Blocked', { assignedTo: billy, effort: 3 }),
  card(3, 'New', { effort: 2 }),
  card(4, 'Active', { assignedTo: alex, activePullRequests: [reviewPr] }),
]

export function buildRecovery(getSprintRecovery: (args: unknown) => unknown) {
  return getSprintRecovery({
    items,
    lanes,
    workItemAssignees: Object.fromEntries(items.map((item) => [item.id, item.assignedTo
      ? { kind: 'team-member', label: item.assignedTo.displayName }
      : { kind: 'unassigned' }])),
    changeDetailsByItemId: { 2: { idleDays: 7 } },
    sprint: { name: 'S1', startDate: '2026-10-12', finishDate: '2026-10-23' },
    teamIterations: [],
    tagRules: [],
    today,
  })
}

export const listedPullRequest = (id: number, extra: Record<string, unknown> = {}) => ({
  id, repositoryId: 'repo-1', title: `PR ${id}`, url: `https://example.test/pr/${id}`, author: { id: 'me' },
  reviewers: [], mergeStatus: 'succeeded', lastMergeSourceCommitId: 'abc123',
  summary: id === 20 ? readyPr : reviewPr, ...extra,
})

export type Update = { id: number; changes: unknown; expected: unknown; options?: unknown }

/** An engine that records what is written and reads pull requests from a fixed list. */
export function createEngine({ listed = [listedPullRequest(20), listedPullRequest(40, {
  author: { id: 'author-id' },
  reviewers: [
    { id: 'alex-id', displayName: 'Alex Rivera', uniqueName: 'alex@example.com', vote: 0 },
    { id: 'casey-id', displayName: 'Casey Ng', uniqueName: 'casey@example.com', vote: 0 },
    { id: 'billy-id', displayName: 'Billy Chen', uniqueName: 'billy@example.com', vote: 10 },
  ],
})], currentUserId = 'me', failUpdate = null as Error | null } = {}) {
  const updates: Update[] = []
  const comments: Array<{ id: number; content: string }> = []
  return {
    updates,
    comments,
    engine: {
      async updateWorkItem(_team: unknown, id: number, changes: unknown, expected: unknown, options?: unknown) {
        updates.push({ id, changes, expected, options })
        if (failUpdate) throw failUpdate
        return {}
      },
      async getTeamPullRequestInbox() {
        return { items: listed, teamId: team.id, currentUserId }
      },
      async reloadTeamPullRequest(_team: unknown, pr: { id: number }) {
        return listed.find((entry) => entry.id === pr.id) ?? null
      },
      async addPullRequestComment(_team: unknown, pr: { id: number }, content: string) {
        comments.push({ id: pr.id, content })
      },
    },
  }
}
