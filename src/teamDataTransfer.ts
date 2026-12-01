import type { TagRule, TagRuleAction } from './ado/workItemStatus'
import type { TeamProfile } from './appSettings'
import type { AssignmentOptions, AssignmentSprintFilter } from './features/standup/utils/assignmentOptions'
import type { BacklogOptions } from './features/standup/utils/backlogOptions'
import {
  areValidTierThresholds,
  createDefaultBacklogOptions,
  isValidAgingMonths,
  isValidPlanBudget,
  MAX_AGING_MONTHS,
  MAX_PLAN_BUDGET,
} from './features/standup/utils/backlogOptions'
import type {
  QaOptions,
  QaSprintFilter,
  QaStateGroupOverrides,
  QaTagFilterRule,
  QaTagGroups,
} from './features/standup/utils/qaOptions'
import { DEFAULT_ASSIGNMENT_SPRINT_FILTER, parseEffortSuggestions } from './features/standup/utils/assignmentOptions'
import { DEFAULT_QA_LOOKBACK_DAYS, EMPTY_SPRINT_FILTER, normalizeQaLookbackDays } from './features/standup/utils/qaOptions'
import { parseAttentionTags } from './features/standup/utils/attentionTags'
import { createDefaultTriageOptions, parseTriageOptions, type TriageOptions } from './features/standup/utils/triageOptions'
import { SAVED_QUERY_ID_PATTERN } from './features/standup/utils/savedQueries'

export type TeamDataExport = {
  schemaVersion: 1
  exportedAt: string
  teamProfile: TeamProfile
  assignmentOptions: AssignmentOptions
  assignmentTagRules: TagRule[]
  qaOptions: QaOptions
  backlogOptions: BacklogOptions
  triageOptions: TriageOptions
  /** Saved-query IDs pinned on the Queries page; absent in older exports, which leave a team's pins unchanged. */
  pinnedQueryIds?: string[]
}

const VALID_TAG_RULE_ACTIONS = new Set<TagRuleAction>([
  'Blocked',
  'New',
  'Active',
  'Review',
  'Done',
  'unlisted',
])

function assertObject(value: unknown, message: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(message)
  }
}

function parseStringArray(value: unknown, message: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(message)
  }

  return value.map((entry) => entry.trim())
}

function parseOptionalStringRecord(value: unknown, message: string): Record<string, string> | undefined {
  if (value === undefined) {
    return undefined
  }

  assertObject(value, message)
  for (const [key, entry] of Object.entries(value)) {
    if (!key || typeof entry !== 'string') {
      throw new Error(message)
    }
  }

  const normalizedEntries: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value)) {
    normalizedEntries[key.trim()] = entry as string
  }

  return normalizedEntries
}

function parseSprintFilter(value: unknown, defaults: QaSprintFilter | AssignmentSprintFilter, message: string): QaSprintFilter {
  assertObject(value, message)

  return {
    current: typeof value.current === 'boolean' ? value.current : defaults.current,
    next: typeof value.next === 'boolean' ? value.next : defaults.next,
    nextNext: typeof value.nextNext === 'boolean' ? value.nextNext : defaults.nextNext,
    iterationPaths: parseStringArray(value.iterationPaths ?? [], `${message}: iterationPaths must be a string array.`),
  }
}

function parseStateGroups(value: unknown, message: string): QaStateGroupOverrides | null {
  if (value === null) {
    return null
  }

  assertObject(value, message)
  return {
    testing: parseStringArray(value.testing ?? [], `${message}: testing must be a string array.`),
    done: parseStringArray(value.done ?? [], `${message}: done must be a string array.`),
    development: parseStringArray(value.development ?? [], `${message}: development must be a string array.`),
    new: parseStringArray(value.new ?? [], `${message}: new must be a string array.`),
  }
}

function parseTagGroups(value: unknown, message: string): QaTagGroups | null {
  if (value === null) {
    return null
  }

  assertObject(value, message)
  return {
    testing: parseStringArray(value.testing ?? [], `${message}: testing must be a string array.`),
    done: parseStringArray(value.done ?? [], `${message}: done must be a string array.`),
    development: parseStringArray(value.development ?? [], `${message}: development must be a string array.`),
    new: parseStringArray(value.new ?? [], `${message}: new must be a string array.`),
  }
}

function parseTagFilterRules(value: unknown, message: string): QaTagFilterRule[] {
  if (!Array.isArray(value)) {
    throw new Error(message)
  }

  return value.map((entry, index) => {
    assertObject(entry, `${message}: entry ${index + 1} must be an object.`)

    if (entry.type !== 'tag') {
      throw new Error(`${message}: entry ${index + 1} must have type "tag".`)
    }

    if (typeof entry.tagMatch !== 'string' || !entry.tagMatch.trim()) {
      throw new Error(`${message}: entry ${index + 1} must include a tagMatch string.`)
    }

    return {
      id: typeof entry.id === 'string' && entry.id.trim()
        ? entry.id.trim()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      type: 'tag',
      tagMatch: entry.tagMatch.trim(),
    }
  })
}

function parseTagRules(value: unknown, message: string): TagRule[] {
  if (!Array.isArray(value)) {
    throw new Error(message)
  }

  return value.map((entry, index) => {
    assertObject(entry, `${message}: entry ${index + 1} must be an object.`)

    if (typeof entry.tag !== 'string' || !entry.tag.trim()) {
      throw new Error(`${message}: entry ${index + 1} must include a tag string.`)
    }

    if (!VALID_TAG_RULE_ACTIONS.has(entry.action as TagRuleAction)) {
      throw new Error(`${message}: entry ${index + 1} has an invalid action.`)
    }

    return {
      id: typeof entry.id === 'string' && entry.id.trim()
        ? entry.id.trim()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      tag: entry.tag.trim(),
      action: entry.action as TagRuleAction,
    }
  })
}

function parseTeamProfile(value: unknown): TeamProfile {
  assertObject(value, 'Imported team data must include a teamProfile object.')

  const requiredFields = ['id', 'orgName', 'projectName', 'displayName', 'areaPath', 'iterationPath', 'teamName', 'repoName'] as const
  for (const field of requiredFields) {
    if (typeof value[field] !== 'string' || !value[field]?.trim()) {
      throw new Error(`Imported team profile is missing ${field}.`)
    }
  }

  const id = value.id as string
  const orgName = value.orgName as string
  const projectName = value.projectName as string
  const displayName = value.displayName as string
  const areaPath = value.areaPath as string
  const iterationPath = value.iterationPath as string
  const teamName = value.teamName as string
  const repoName = value.repoName as string

  return {
    id: id.trim(),
    orgName: orgName.trim(),
    projectName: projectName.trim(),
    displayName: displayName.trim(),
    areaPath: areaPath.trim(),
    iterationPath: iterationPath.trim(),
    teamName: teamName.trim(),
    repoName: repoName.trim(),
    extra: parseOptionalStringRecord(value.extra, 'Imported team profile extra must be a string map.'),
  }
}

function parseAssignmentOptions(value: unknown): AssignmentOptions {
  assertObject(value, 'Imported team data must include assignmentOptions.')

  return {
    hideUsersWithNoActivity: value.hideUsersWithNoActivity === true,
    hideUsersWithOnlyStaleDoneWork: value.hideUsersWithOnlyStaleDoneWork === true,
    includeWorkItemTypes: parseStringArray(
      value.includeWorkItemTypes ?? [],
      'Imported assignment options includeWorkItemTypes must be a string array.',
    ),
    sprintFilter: parseSprintFilter(
      value.sprintFilter ?? DEFAULT_ASSIGNMENT_SPRINT_FILTER,
      DEFAULT_ASSIGNMENT_SPRINT_FILTER,
      'Imported assignment options sprintFilter is invalid.',
    ),
    compactCards: value.compactCards === true,
    includeQaTestersInStandup: value.includeQaTestersInStandup === true,
    effortSuggestions: parseEffortSuggestions(value.effortSuggestions),
  }
}

function parseQaOptions(value: unknown): QaOptions {
  assertObject(value, 'Imported team data must include qaOptions.')

  if (typeof value.lookbackDays !== 'number' || !Number.isFinite(value.lookbackDays)) {
    throw new Error('Imported QA options must include a numeric lookbackDays value.')
  }

  return {
    attentionTags: parseAttentionTags(value.attentionTags),
    generalFilters: parseTagFilterRules(
      value.generalFilters ?? [],
      'Imported QA options generalFilters must be a tag-rule array.',
    ),
    includeWorkItemTypes: parseStringArray(
      value.includeWorkItemTypes ?? [],
      'Imported QA options includeWorkItemTypes must be a string array.',
    ),
    testers: parseStringArray(
      value.testers ?? [],
      'Imported QA options testers must be a string array.',
    ),
    lookbackDays: normalizeQaLookbackDays(value.lookbackDays ?? DEFAULT_QA_LOOKBACK_DAYS),
    sprintFilter: parseSprintFilter(
      value.sprintFilter ?? EMPTY_SPRINT_FILTER,
      EMPTY_SPRINT_FILTER,
      'Imported QA options sprintFilter is invalid.',
    ),
    stateGroups: parseStateGroups(value.stateGroups ?? null, 'Imported QA options stateGroups are invalid.'),
    tagGroups: parseTagGroups(value.tagGroups ?? null, 'Imported QA options tagGroups are invalid.'),
  }
}

/** Exports made before the Backlog page had options leave them out, so a missing value takes the defaults. */
function parseImportedBacklogOptions(value: unknown): BacklogOptions {
  const defaults = createDefaultBacklogOptions()
  if (value === undefined) {
    return defaults
  }

  assertObject(value, 'Imported backlog options must be an object.')

  let tierThresholds = defaults.tierThresholds
  if (value.tierThresholds !== undefined) {
    assertObject(value.tierThresholds, 'Imported backlog options tierThresholds must be an object.')
    const { top, high, medium } = value.tierThresholds
    const candidate = { top, high, medium } as BacklogOptions['tierThresholds']
    if (![top, high, medium].every((entry) => typeof entry === 'number') || !areValidTierThresholds(candidate)) {
      throw new Error('Imported backlog options tierThresholds must be positive numbers, each lower than the one above it.')
    }
    tierThresholds = candidate
  }

  const agingMonths = value.agingMonths ?? defaults.agingMonths
  if (!isValidAgingMonths(agingMonths)) {
    throw new Error(`Imported backlog options agingMonths must be a whole number of months from 1 to ${MAX_AGING_MONTHS}.`)
  }

  const defaultPlanBudget = value.defaultPlanBudget ?? defaults.defaultPlanBudget
  if (!isValidPlanBudget(defaultPlanBudget)) {
    throw new Error(`Imported backlog options defaultPlanBudget must be a whole number of points from 1 to ${MAX_PLAN_BUDGET}.`)
  }

  const imported = value
  const readFlag = (key: 'startLowCollapsed' | 'skipPlannedBugs' | 'skipUnestimatedBugs') => {
    const flag = imported[key]
    return typeof flag === 'boolean' ? flag : defaults[key]
  }

  return {
    tierThresholds,
    startLowCollapsed: readFlag('startLowCollapsed'),
    agingMonths,
    defaultPlanBudget,
    skipPlannedBugs: readFlag('skipPlannedBugs'),
    skipUnestimatedBugs: readFlag('skipUnestimatedBugs'),
  }
}

function parsePinnedQueryIds(value: unknown): string[] {
  const message = 'Imported pinned queries must be an array of Azure DevOps query IDs.'
  const ids = parseStringArray(value, message)
  if (ids.some((id) => !SAVED_QUERY_ID_PATTERN.test(id))) throw new Error(message)
  return [...new Set(ids.map((id) => id.toLowerCase()))]
}

export function buildTeamDataExport({
  teamProfile,
  assignmentOptions,
  assignmentTagRules,
  qaOptions,
  backlogOptions,
  triageOptions = createDefaultTriageOptions(),
  pinnedQueryIds,
}: Omit<TeamDataExport, 'schemaVersion' | 'exportedAt' | 'triageOptions'> & { triageOptions?: TriageOptions }): TeamDataExport {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    teamProfile,
    assignmentOptions,
    assignmentTagRules,
    qaOptions,
    backlogOptions,
    triageOptions,
    ...(pinnedQueryIds ? { pinnedQueryIds } : {}),
  }
}

export function serializeTeamDataExport(value: TeamDataExport): string {
  return JSON.stringify(value, null, 2)
}

export function parseImportedTeamData(jsonText: string): TeamDataExport {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    throw new Error('Imported team data is not valid JSON.')
  }

  assertObject(parsed, 'Imported team data must be a JSON object.')

  if (parsed.schemaVersion !== 1) {
    throw new Error('Imported team data has an unsupported schemaVersion.')
  }

  return {
    schemaVersion: 1,
    exportedAt: typeof parsed.exportedAt === 'string' && parsed.exportedAt.trim()
      ? parsed.exportedAt
      : new Date().toISOString(),
    teamProfile: parseTeamProfile(parsed.teamProfile),
    assignmentOptions: parseAssignmentOptions(parsed.assignmentOptions),
    assignmentTagRules: parseTagRules(
      parsed.assignmentTagRules ?? [],
      'Imported assignment tag rules must be an array of tag rule objects.',
    ),
    qaOptions: parseQaOptions(parsed.qaOptions),
    backlogOptions: parseImportedBacklogOptions(parsed.backlogOptions),
    triageOptions: parsed.triageOptions === undefined ? createDefaultTriageOptions() : parseTriageOptions(parsed.triageOptions),
    ...(parsed.pinnedQueryIds === undefined ? {} : { pinnedQueryIds: parsePinnedQueryIds(parsed.pinnedQueryIds) }),
  }
}
