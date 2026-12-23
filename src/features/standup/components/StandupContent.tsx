import { Alert, Box } from '@mui/material'
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import type { AppView } from '../hooks/useAppNavigation'
import { BacklogPage } from '../pages/BacklogPage'
import { InboxPage } from '../pages/InboxPage'
import { MyAssignmentsPage } from '../pages/MyAssignmentsPage'
import { QualityAssurancePage } from '../pages/QualityAssurancePage'
import { TeamAssignmentsPage } from '../pages/TeamAssignmentsPage'
import { TestsPage } from '../pages/TestsPage'
import { PipelinesPage } from '../pages/PipelinesPage'
import { TriagePage } from '../pages/TriagePage'
import { QueriesPage } from '../pages/QueriesPage'
import { PullRequestsPage } from '../pages/PullRequestsPage'
import { SprintPlanningPage } from '../pages/SprintPlanningPage'
import { ContentErrorBoundary } from './ContentErrorBoundary'

type TeamAssignmentsPageProps = ComponentProps<typeof TeamAssignmentsPage>
type QualityAssurancePageProps = ComponentProps<typeof QualityAssurancePage>
type QueriesPageProps = ComponentProps<typeof QueriesPage>

type StandupContentProps = {
  activeView: AppView
  teamProfilesUnreadable?: boolean
  inboxPageProps: ComponentProps<typeof InboxPage>
  myAssignmentsPageProps: ComponentProps<typeof MyAssignmentsPage>
  teamAssignmentsPageProps: TeamAssignmentsPageProps
  qualityAssurancePageProps: QualityAssurancePageProps
  backlogPageProps: ComponentProps<typeof BacklogPage>
  triagePageProps: ComponentProps<typeof TriagePage>
  testsPageProps: ComponentProps<typeof TestsPage>
  pipelinesPageProps: ComponentProps<typeof PipelinesPage>
  queriesPageProps: QueriesPageProps
  pullRequestsPageProps: ComponentProps<typeof PullRequestsPage>
  sprintPlanningPageProps: ComponentProps<typeof SprintPlanningPage>
}

function RetainedPage({ active, resetKey, children }: { active: boolean; resetKey: AppView; children: ReactNode }) {
  const [visited, setVisited] = useState(active)
  useEffect(() => { if (active) setVisited(true) }, [active])
  if (!visited && !active) return null
  return (
    <Box hidden={!active} sx={{ flex: 1, minHeight: 0, display: active ? 'flex' : 'none', flexDirection: 'column' }}>
      <ContentErrorBoundary resetKey={resetKey}>{children}</ContentErrorBoundary>
    </Box>
  )
}

export function StandupContent({
  activeView,
  teamProfilesUnreadable,
  inboxPageProps,
  myAssignmentsPageProps,
  teamAssignmentsPageProps,
  qualityAssurancePageProps,
  backlogPageProps,
  triagePageProps,
  testsPageProps,
  pipelinesPageProps,
  queriesPageProps,
  pullRequestsPageProps,
  sprintPlanningPageProps,
}: StandupContentProps) {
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
        {activeView === 'inbox' ? (
          <InboxPage key={inboxPageProps.selectedTeamId} {...inboxPageProps} />
        ) : activeView === 'assignments' ? (
          <MyAssignmentsPage key={myAssignmentsPageProps.selectedTeamId} {...myAssignmentsPageProps} />
        ) : activeView === 'development' ? (
          <TeamAssignmentsPage {...teamAssignmentsPageProps} />
        ) : activeView === 'sprint-planning' ? (
          <SprintPlanningPage key={sprintPlanningPageProps.selectedTeamId} {...sprintPlanningPageProps} />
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
      <RetainedPage active={activeView === 'tests'} resetKey={activeView}>
        <TestsPage {...testsPageProps} isActive={activeView === 'tests'} />
      </RetainedPage>
      <RetainedPage active={activeView === 'pipelines'} resetKey={activeView}>
        <PipelinesPage {...pipelinesPageProps} isActive={activeView === 'pipelines'} />
      </RetainedPage>
    </Box>
  )
}
