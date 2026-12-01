import explorerTemplate from '../templates/projectwise-explorer-standup.json'
import webTemplate from '../templates/projectwise-web-standup.json'
import type { TeamProfile } from './appSettings'
import { TEAM_PROFILES_STORAGE_KEY, loadTeamProfilesWithRecovery, saveTeamProfiles } from './appSettings'
import { parseImportedTeamData } from './teamDataTransfer'
import { assignmentOptionsStorageKey, serializeAssignmentOptions } from './features/standup/utils/assignmentOptions'
import { backlogOptionsStorageKey, serializeBacklogOptions } from './features/standup/utils/backlogOptions'
import { qaOptionsStorageKey, serializeQaOptions } from './features/standup/utils/qaOptions'
import { pinnedQueriesStorageKey } from './features/standup/utils/savedQueries'
import { tagRulesStorageKey } from './features/standup/hooks/useBoardPreferences'
import { triageOptionsStorageKey } from './features/standup/utils/triageOptions'

const DEFAULT_TEAM_TEMPLATES: unknown[] = [webTemplate, explorerTemplate]

function seedDefaultTeamProfiles(): TeamProfile[] {
  const seededProfiles: TeamProfile[] = []

  for (const template of DEFAULT_TEAM_TEMPLATES) {
    let teamData
    try {
      teamData = parseImportedTeamData(JSON.stringify(template))
    } catch {
      continue
    }

    const teamId = teamData.teamProfile.id
    localStorage.setItem(assignmentOptionsStorageKey(teamId), serializeAssignmentOptions(teamData.assignmentOptions))
    localStorage.setItem(qaOptionsStorageKey(teamId), serializeQaOptions(teamData.qaOptions))
    localStorage.setItem(backlogOptionsStorageKey(teamId), serializeBacklogOptions(teamData.backlogOptions))
    localStorage.setItem(triageOptionsStorageKey(teamId), JSON.stringify(teamData.triageOptions))
    localStorage.setItem(tagRulesStorageKey(teamId), JSON.stringify(teamData.assignmentTagRules))
    if (teamData.pinnedQueryIds) localStorage.setItem(pinnedQueriesStorageKey(teamId), JSON.stringify(teamData.pinnedQueryIds))
    seededProfiles.push(teamData.teamProfile)
  }

  saveTeamProfiles(seededProfiles)
  return seededProfiles
}

/** Seeds bundled team templates only on first run; any stored value (including an empty list) is left alone. */
export function loadTeamProfilesWithDefaultsAndRecovery(): { profiles: TeamProfile[]; unreadable: boolean } {
  if (localStorage.getItem(TEAM_PROFILES_STORAGE_KEY) !== null) {
    return loadTeamProfilesWithRecovery()
  }

  return { profiles: seedDefaultTeamProfiles(), unreadable: false }
}
