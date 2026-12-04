import {
  DEFAULT_PULL_REQUEST_FACETS,
  PULL_REQUEST_VIEW_FACETS,
  type PullRequestAttentionFacet,
  type PullRequestView,
} from './teamPullRequestViews'

const STORAGE_KEY_PREFIX = 'standup:pr-attention'
// Stored when the chip is cleared, so a view with a default chip stays cleared.
const NO_FACET = 'none'

export function pullRequestAttentionStorageKey(view: PullRequestView): string {
  return `${STORAGE_KEY_PREFIX}:${view}`
}

/** The view's last Needs attention chip, or its default when none was chosen or the saved one isn't offered there. */
export function loadPullRequestAttentionFacet(view: PullRequestView): PullRequestAttentionFacet | null {
  let stored: string | null = null
  try {
    stored = localStorage.getItem(pullRequestAttentionStorageKey(view))
  } catch {
    // Without storage, each view starts with its default chip.
  }
  if (stored === NO_FACET) return null
  return PULL_REQUEST_VIEW_FACETS[view].find((facet) => facet === stored) ?? DEFAULT_PULL_REQUEST_FACETS[view]
}

export function savePullRequestAttentionFacet(view: PullRequestView, facet: PullRequestAttentionFacet | null): void {
  try {
    localStorage.setItem(pullRequestAttentionStorageKey(view), facet ?? NO_FACET)
  } catch {
    // The chip still applies; it just isn't remembered.
  }
}
