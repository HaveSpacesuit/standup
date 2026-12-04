import {
  PULL_REQUEST_MERGE_STRATEGIES,
  type PullRequestCompletionOptions,
} from '../../../ado/teamPullRequestInboxApi'

export const PR_COMPLETION_OPTIONS_STORAGE_KEY = 'standup:pr-completion-options'

/** The Complete dialog choices carried over to the next PR. Linked work items are opted into each time instead. */
export type RememberedCompletionOptions = Partial<Pick<PullRequestCompletionOptions, 'mergeStrategy' | 'deleteSourceBranch'>>

function parseOptions(value: unknown): RememberedCompletionOptions {
  if (!value || typeof value !== 'object') return {}
  const { mergeStrategy, deleteSourceBranch } = value as Record<string, unknown>
  const strategy = PULL_REQUEST_MERGE_STRATEGIES.find((allowed) => allowed === mergeStrategy)
  return {
    ...(strategy ? { mergeStrategy: strategy } : {}),
    ...(typeof deleteSourceBranch === 'boolean' ? { deleteSourceBranch } : {}),
  }
}

/** The choices last used to complete a PR in this browser; anything missing or malformed is left out. */
export function loadRememberedCompletionOptions(): RememberedCompletionOptions {
  try {
    return parseOptions(JSON.parse(localStorage.getItem(PR_COMPLETION_OPTIONS_STORAGE_KEY) ?? '{}'))
  } catch {
    return {}
  }
}

/** Saves the given choices over the remembered ones, keeping any choice not given. */
export function rememberCompletionOptions(options: RememberedCompletionOptions): void {
  try {
    const next = { ...loadRememberedCompletionOptions(), ...parseOptions(options) }
    localStorage.setItem(PR_COMPLETION_OPTIONS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Remembering is a convenience; without storage the dialog falls back to its defaults.
  }
}
