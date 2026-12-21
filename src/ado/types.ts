import type { TriageQueryOptions } from '../features/standup/utils/triageOptions'
import type { IdentityRef } from './identity'
import type { ProjectWorkItemTypeInfo } from './workItemTypesApi'
import type { WorkItemStatus } from './workItemStatus'

export type TeamMember = {
  id?: string
  isTeamAdmin?: boolean
  displayName: string
  uniqueName?: string
  imageUrl?: string
  descriptor?: string
}

export type IterationInfo = {
  /** The iteration's ID, which the sprint's capacity and days-off endpoints are addressed by. */
  id?: string
  name: string
  fullName: string
  startDate?: string
  finishDate?: string
}

export type CurrentIterationInfo = IterationInfo

export type IterationWindowInfo = {
  current: IterationInfo | null
  next: IterationInfo | null
}

export type IterationTimeFrame = 'past' | 'current' | 'future'

export type TeamIterationOption = {
  id?: string
  name: string
  /** Full iteration path, e.g. "beconnect\\PW Web\\2026 11" — matches System.IterationPath. */
  path: string
  timeFrame: IterationTimeFrame
  startDate?: string
  finishDate?: string
}

/**
 * Who is out during a sprint, from its capacity page. Each day is a "YYYY-MM-DD" weekday inside the sprint.
 * Capacity per day is deliberately not read: every developer is assumed to have the same capacity.
 */
export type SprintDaysOff = {
  /** Days the whole team is off. */
  teamDays: string[]
  members: Array<{ identity: IdentityRef & { id?: string }; days: string[] }>
}

export type SprintDaysOffTarget =
  | { kind: 'team' }
  | { kind: 'member'; memberId: string }

export type SprintDaysOffChange = {
  target: SprintDaysOffTarget
  action: 'add' | 'remove'
  startDate: string
  finishDate: string
}

export type WorkItemPullRequestSummary = {
  id: number
  repositoryId?: string
  repositoryName?: string
  title: string
  url: string
  iconUrl?: string
  approvalCount?: number
  reviewState?: 'rejected' | 'waiting-for-author'
  /** Missing when policy information is unavailable; zero means no reviewer approvals are required. */
  reviewPolicy?: {
    requiredApprovals: number
    state: 'passing' | 'pending' | 'failing'
  }
  status?: string
  checks?: PullRequestChecksSummary
  recentActivityAt?: string
}

/** A work item's linked pull requests: the active ones its card shows, and the ID of every linked one. */
export type LinkedPullRequests = {
  active: WorkItemPullRequestSummary[]
  linkedIds: number[]
}

/** Shape of a Git pull request as returned by ADO's PR list/get endpoints — shared by every
 * call site that fetches PR details, so a new field only needs to be added in one place. */
export type PullRequestApiResponse = {
  pullRequestId?: number
  title?: string
  status?: string
  targetRefName?: string
  sourceRefName?: string
  isDraft?: boolean
  creationDate?: string
  closedDate?: string
  /** Who completed or abandoned the pull request, which is not always the author. */
  closedBy?: unknown
  /** Azure DevOps' trial merge of the latest push: `succeeded`, `conflicts`, `queued`, `rejectedByPolicy`, or `failure`. */
  mergeStatus?: string
  lastMergeSourceCommit?: { commitId?: string }
  completionOptions?: {
    mergeStrategy?: string
    /** Deprecated in favor of mergeStrategy, which overrides it. */
    squashMerge?: boolean
    deleteSourceBranch?: boolean
    transitionWorkItems?: boolean
    mergeCommitMessage?: string
  }
  completionQueueTime?: string
  mergeFailureMessage?: string
  createdBy?: unknown
  reviewers?: Array<{
    id?: string
    uniqueName?: string
    displayName?: string
    isContainer?: boolean
    vote?: number
  }>
  repository?: {
    id?: string
    name?: string
    project?: { id?: string }
  }
  _links?: {
    web?: {
      href?: string
    }
  }
}

export type PullRequestCheckState = 'passing' | 'pending' | 'failing' | 'skipped'

export type PullRequestChecksAggregateState = PullRequestCheckState | 'none' | 'unavailable'

export type PullRequestCheckDetail = {
  name: string
  state: PullRequestCheckState
  optional: boolean
  expired: boolean
  source: 'status' | 'build' | 'policy-derived'
  /** Lowercased Azure DevOps policy type display name, such as `build` or `comment requirements`. */
  policyType?: string
  /** The evaluation record ID is only present for requeueable build-policy checks. */
  evaluationId?: string
  buildId?: number
  /** When Azure DevOps last finished evaluating the policy, such as when its build failed. */
  completedAt?: string
}

export type PullRequestChecksSummary = {
  state: PullRequestChecksAggregateState
  unavailableReason?: 'access-denied' | 'request-failed'
  total: number
  passing: number
  pending: number
  failing: number
  failingNames: string[]
  checks: PullRequestCheckDetail[]
}

export type WorkItemSummary = {
  id: number
  kind?: 'work-item' | 'pull-request'
  title: string
  createdAt?: string
  state?: string
  recentActivityAt?: string
  /** Raw Severity picklist text, e.g. "2 - High", used by QA attention ranking. */
  severity?: string
  priority?: number
  tags?: string[]
  sprintName?: string
  iterationPath?: string
  activePullRequests?: WorkItemPullRequestSummary[]
  linkedPullRequestIds?: number[]
  pullRequest?: WorkItemPullRequestSummary
  workItemUrl?: string
  effort?: number
  workItemType?: string
  workItemIconUrl?: string
  assignedTo?: IdentityRef
  createdBy?: IdentityRef
  status: WorkItemStatus
}

export type TeamMemberLookup = Record<string, string>

/** A Bug listed on the Backlog page, carrying the raw fields its value score is computed from. */
export type BacklogBug = {
  id: number
  title: string
  /** Tags in the order the Title column lists them (alphabetical, ignoring case, like the board). */
  tags?: string[]
  state?: string
  createdAt?: string
  assignedTo?: IdentityRef
  iterationPath?: string
  /** Raw Severity picklist text, e.g. "2 - High". */
  severity?: string
  /** Priority field (1-4); the Backlog page presents it as the bug's impact. */
  priority?: number
  effort?: number
  workItemUrl: string
}

/** A Bug closed recently, which Triage compares new items with as possible regressions. */
export type ClosedBug = BacklogBug & {
  /** When the bug last changed state, which for a closed bug is when it was closed. */
  closedAt?: string
}

export type ResolvedWorkItemAssignee = {
  label: string
  kind: 'team-member' | 'unassigned' | 'history-unavailable'
}

export type TriageTextField = 'reproSteps' | 'acceptanceCriteria' | 'description'

/** Something that happened to a work item: when, and who did it. */
export type TriageEvent = { at: string; by?: IdentityRef }

/** What the item's revision history says about how it arrived in triage. */
export type TriageHistory = {
  /** When each tag the item has now, lower-cased, was last added. */
  tagsAdded: Record<string, TriageEvent>
  /** When the item last moved into its current state; its creation if it never moved. */
  stateSince?: TriageEvent
}

export type TriageItem = {
  id: number
  title: string
  workItemType: string
  workItemIconUrl?: string
  state: string
  /** Whether the state is the first one its type is filed in, such as New. */
  inInitialState?: boolean
  createdAt?: string
  assignedTo?: IdentityRef
  createdBy?: IdentityRef
  severity?: string
  priority?: number
  effort?: number
  iterationPath?: string
  tags: string[]
  /** Whether each rich-text field has content; a field left out is treated as empty. */
  filledText?: Partial<Record<TriageTextField, boolean>>
  /** The Triage rules the item meets; empty once an edit since the queue loaded has cleared it. */
  reasons: string[]
  /**
   * Set while the item is cleared: the reasons and tags it was listed with before the edit that cleared it, which keep
   * its place, Inbox group and age until the queue reloads.
   */
  clearedFrom?: { reasons: string[]; tags: string[] }
  workItemUrl: string
  parent?: { id: number; title?: string; workItemUrl: string; unavailable: boolean }
  /** Missing when the history could not be loaded; ages then count from the item's creation. */
  history?: TriageHistory
  /** The newest comment, as plain text, for spotting replies on items waiting on others. */
  latestComment?: TriageEvent & { text: string }
}

export type TriageResult = {
  items: TriageItem[]
  warnings: string[]
  /** Opens the same rules as an Azure DevOps query, for edits the page cannot make. */
  queryUrl?: string
  /** The rules that listed the items, so an item edited until it no longer meets them leaves the queue without a refresh. */
  rules?: { options: TriageQueryOptions; metadata: ProjectWorkItemTypeInfo }
}

/** A rich-text field the preview panel shows. */
export type WorkItemPreviewTextField = 'reproSteps' | 'systemInfo' | 'description' | 'acceptanceCriteria'

export type WorkItemPreviewAttachment = { name: string; url: string; size?: number; addedAt?: string }

export type WorkItemPreviewComment = { id: number; at: string; by?: IdentityRef; html: string; edited: boolean }

/** A linked work item: how it relates, as Azure DevOps names it ("Parent", "Related"), and what it is. */
export type WorkItemPreviewLink = {
  label: string
  id: number
  workItemUrl: string
  /** The link type's reference name, such as System.LinkTypes.Hierarchy-Reverse, which removing the link needs. */
  rel?: string
  title?: string
  workItemType?: string
  state?: string
}

/** What the preview panel reads for one work item, beyond what its page already loaded. */
export type WorkItemPreview = {
  id: number
  /** Each rich-text field with content, as Azure DevOps stores it: HTML or Markdown, sanitized as it renders. */
  text: Partial<Record<WorkItemPreviewTextField, string>>
  attachments: WorkItemPreviewAttachment[]
  /** The newest comments, newest first. */
  comments: WorkItemPreviewComment[]
  commentCount: number
  /** Why the comments could not load; the count still comes from the work item. */
  commentsError?: string
  /** Linked work items, parents and children first. */
  links: WorkItemPreviewLink[]
  hyperlinks: Array<{ url: string; label: string }>
  /** Pull requests, commits, branches and builds, which the panel only counts. */
  developmentLinks: number
  /** Why the linked items' titles could not load; the links still show by ID. */
  linkTitlesError?: string
}

export type WorkItemFieldUpdate = {
  oldValue?: unknown
  newValue?: unknown
}

export type WorkItemUpdateRelation = {
  rel?: string
  url?: string
}

export type WorkItemUpdate = {
  revisedDate?: string
  revisedBy?: IdentityRef
  fields?: Record<string, WorkItemFieldUpdate>
  relations?: {
    added?: WorkItemUpdateRelation[]
    removed?: WorkItemUpdateRelation[]
    updated?: WorkItemUpdateRelation[]
  }
}

export type WorkItemUpdatesResponse = {
  value?: WorkItemUpdate[]
}
