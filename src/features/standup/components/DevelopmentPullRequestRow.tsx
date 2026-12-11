import type { ReactNode } from 'react'
import { Box } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgGitBranch from '@stratakit/icons/git-branch.svg'
import svgUsers from '@stratakit/icons/users.svg'
import type { WorkItemPullRequestSummary } from '../../../ado/queryEngine'
import { DevelopmentCardStep } from './DevelopmentCardStep'
import { PullRequestProgressStrip } from './PullRequestProgressStrip'
import { AppTooltip } from './AppTooltip'
import {
  getApprovalSummary,
  getClosedPullRequestLabel,
  getPullRequestNextStep,
  getToneColor,
  TERTIARY_TEXT_COLOR,
  type NextStep,
} from './developmentCardDisplay'

type DevelopmentPullRequestRowProps = {
  pullRequest: WorkItemPullRequestSummary
  /** PR-only cards already show the PR id and title as the card title. */
  showHeading?: boolean
  /** Names the repository when a work item has PRs in more than one place. */
  showRepository?: boolean
  /** The step to show in place of the one the pull request's own state gives. */
  step?: NextStep
  /** Marks the pull request as an unpublished draft. */
  draft?: boolean
  /** Names the pull request as being updated, shown in place of its step's icon. */
  updatingLabel?: string
  /** Quick actions, shown under the step. */
  actions?: ReactNode
}

export function DevelopmentPullRequestRow({ pullRequest, showHeading = true, showRepository = false, step: stepOverride, draft = false, updatingLabel, actions }: DevelopmentPullRequestRowProps) {
  const step = stepOverride ?? getPullRequestNextStep(pullRequest)
  const approvals = getApprovalSummary(pullRequest)
  const closedLabel = getClosedPullRequestLabel(pullRequest)
  const repository = showRepository ? pullRequest.repositoryName : undefined

  return (
    <Box sx={{ minWidth: 0 }}>
      <Box
        sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0, fontSize: 11, lineHeight: 1.3, color: 'text.secondary' }}
      >
        {showHeading ? (
          <AppTooltip title={`PR ${pullRequest.id}: ${pullRequest.title}`}>
            <Box
              component="a"
              href={pullRequest.url}
              target="_blank"
              rel="noreferrer noopener"
              aria-label={`PR ${pullRequest.id}: ${pullRequest.title}`}
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.5,
                flex: '0 0 auto',
                color: TERTIARY_TEXT_COLOR,
                textDecoration: 'none',
                fontVariantNumeric: 'tabular-nums',
                '&:hover': { textDecoration: 'underline' },
              }}
            >
              <Icon href={svgGitBranch} />
              {pullRequest.id}
            </Box>
          </AppTooltip>
        ) : null}

        {draft ? (
          <Box
            component="span"
            sx={{
              flex: '0 0 auto',
              px: 0.75,
              borderRadius: 999,
              border: '1px solid var(--stratakit-color-border-neutral-base)',
              fontSize: 10,
              lineHeight: '14px',
              color: 'text.secondary',
            }}
          >
            Draft
          </Box>
        ) : null}

        {repository ? (
          <AppTooltip title={`Repository: ${repository}`}>
            <Box component="span" tabIndex={0} sx={{ flex: '0 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 10, color: TERTIARY_TEXT_COLOR }}>
              {repository}
            </Box>
          </AppTooltip>
        ) : null}

        {closedLabel ? (
          <Box component="span" sx={{ flex: '0 0 auto', fontSize: 10, color: TERTIARY_TEXT_COLOR, whiteSpace: 'nowrap' }}>
            {closedLabel}
          </Box>
        ) : (
          <>
            <PullRequestProgressStrip pullRequest={pullRequest} />
            <Box
              component="span"
              aria-hidden="true"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.25,
                flex: '0 0 auto',
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums',
                fontWeight: approvals.tone === 'neutral' ? 400 : 600,
                color: approvals.tone === 'neutral' ? TERTIARY_TEXT_COLOR : getToneColor(approvals.tone),
              }}
            >
              {approvals.showUsersIcon ? <Icon href={svgUsers} /> : null}
              {approvals.text}
            </Box>
          </>
        )}
      </Box>

      {step ? <DevelopmentCardStep step={step} busyLabel={updatingLabel} /> : null}
      {actions}
    </Box>
  )
}
