import { Alert, Box } from '@mui/material'
import { useEffect, useState, type ComponentProps } from 'react'
import type { AppView } from '../hooks/useAppNavigation'
import { BacklogPage } from '../pages/BacklogPage'
import { QualityAssurancePage } from '../pages/QualityAssurancePage'
import { TeamAssignmentsPage } from '../pages/TeamAssignmentsPage'
import { TestsPage } from '../pages/TestsPage'
import { TriagePage } from '../pages/TriagePage'
import { QueriesPage } from '../pages/QueriesPage'
import { PullRequestsPage } from '../pages/PullRequestsPage'
import { ContentErrorBoundary } from './ContentErrorBoundary'

type TeamAssignmentsPageProps = ComponentProps<typeof TeamAssignmentsPage>
type QualityAssurancePageProps = ComponentProps<typeof QualityAssurancePage>
type QueriesPageProps = ComponentProps<typeof QueriesPage>

type StandupContentProps = {
  activeView: AppView
  teamProfilesUnreadable?: boolean
  teamAssignmentsPageProps: TeamAssignmentsPageProps
  qualityAssurancePageProps: QualityAssurancePageProps
  backlogPageProps: ComponentProps<typeof BacklogPage>
  triagePageProps: ComponentProps<typeof TriagePage>
  testsPageProps: ComponentProps<typeof TestsPage>
  queriesPageProps: QueriesPageProps
  pullRequestsPageProps: ComponentProps<typeof PullRequestsPage>
}

export function StandupContent({
  activeView,
  teamProfilesUnreadable,
  teamAssignmentsPageProps,
  qualityAssurancePageProps,
  backlogPageProps,
  triagePageProps,
  testsPageProps,
  queriesPageProps,
  pullRequestsPageProps,
}: StandupContentProps) {
  const [testsVisited, setTestsVisited] = useState(activeView === 'tests')
  useEffect(() => {
    if (activeView === 'tests') setTestsVisited(true)
  }, [activeView])

  return (
    <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {teamProfilesUnreadable ? (
        <Alert severity="warning" role="alert">
          Saved team profiles could not be read completely. Only readable profiles are shown; if none are readable, no teams are loaded.
          {' '}The stored data has been kept. Back up “standup:team-profiles” in browser local storage before recovery.
          {' '}In Settings &gt; Teams, import a backup or add a team to replace the unreadable profiles.
        </Alert>
      ) : null}
      <ContentErrorBoundary resetKey={`${activeView}:${teamAssignmentsPageProps.selectedTeamId}`}>
        {activeView === 'development' ? (
          <TeamAssignmentsPage {...teamAssignmentsPageProps} />
        ) : activeView === 'qa-activity' ? (
          <QualityAssurancePage {...qualityAssurancePageProps} />
        ) : activeView === 'backlog' ? (
          <BacklogPage {...backlogPageProps} />
        ) : activeView === 'triage' ? (
          <TriagePage key={triagePageProps.selectedTeamId} {...triagePageProps} />
        ) : activeView === 'queries' ? (
          <QueriesPage key={queriesPageProps.selectedTeamId} {...queriesPageProps} />
        ) : activeView === 'pull-requests' ? (
          <PullRequestsPage key={pullRequestsPageProps.selectedTeamId} {...pullRequestsPageProps} />
        ) : null}
      </ContentErrorBoundary>
      {(testsVisited || activeView === 'tests') && (
        <Box
          hidden={activeView !== 'tests'}
          sx={{ flex: 1, minHeight: 0, display: activeView === 'tests' ? 'flex' : 'none', flexDirection: 'column' }}
        >
          <ContentErrorBoundary resetKey={activeView}>
            <TestsPage {...testsPageProps} isActive={activeView === 'tests'} />
          </ContentErrorBoundary>
        </Box>
      )}
    </Box>
  )
}
