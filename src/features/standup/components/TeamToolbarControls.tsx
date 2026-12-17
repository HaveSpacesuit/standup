import { Box, Checkbox, Divider, FormControl, MenuItem, Select, Typography } from '@mui/material'
import type { ReactNode } from 'react'
import { Icon } from '@stratakit/mui'
import svgUserAdd from '@stratakit/icons/user-add.svg'
import { getTeamProfileLabel, type TeamProfile } from '../../../appSettings'
import { readStringSelectValue } from '../utils/selectValues'
import { visuallyHiddenSx } from './developmentCardDisplay'

export type TeamOption = TeamProfile

/** Select value of the "Manage team" menu entry; picking it opens Azure DevOps instead of switching teams. */
const MANAGE_TEAM_VALUE = '__manage-team__'

/** Select clones every child into an option, so this drops the injected props to stay a plain separator. */
export function SelectMenuSeparator() {
  return <Divider component="li" role="separator" />
}

type TeamToolbarControlsProps = {
  teamOptions: TeamOption[]
  selectedTeamId: string
  onTeamChange: (value: string) => void
  /** Lets the user pick several teams at once, such as for a page that lists them together; `onTeamChange` is then unused. */
  multiple?: { selectedIds: readonly string[]; onChange: (teamIds: string[]) => void }
  teamManagementUrl: string
  /** Optical adjustment in theme spacing units; use 0 when text follows the divider. */
  dividerOffset?: number
  beforeChildren?: ReactNode
  children?: ReactNode
}

function describeTeamPicks(teamOptions: readonly TeamOption[], selectedIds: readonly string[]): string {
  const picked = teamOptions.filter((team) => selectedIds.includes(team.id))
  if (picked.length === 1) return picked[0].displayName
  return picked.length === teamOptions.length ? `All ${picked.length} teams` : `${picked.length} teams`
}

export function TeamToolbarControls({
  teamOptions,
  selectedTeamId,
  onTeamChange,
  multiple,
  teamManagementUrl,
  dividerOffset = 0.5,
  beforeChildren,
  children,
}: TeamToolbarControlsProps) {
  const hasConfiguredTeams = teamOptions.length > 0
  const selectedTeam = teamOptions.find((team) => team.id === selectedTeamId)

  const handleTeamChange = (value: unknown) => {
    const teamId = readStringSelectValue(value)
    if (teamId === MANAGE_TEAM_VALUE) {
      window.open(teamManagementUrl, '_blank', 'noopener,noreferrer')
      return
    }

    onTeamChange(teamId)
  }

  const handleTeamsChange = (value: unknown) => {
    const picked = (Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []).filter((id): id is string => typeof id === 'string')
    if (picked.includes(MANAGE_TEAM_VALUE)) {
      window.open(teamManagementUrl, '_blank', 'noopener,noreferrer')
      return
    }

    multiple?.onChange(picked)
  }

  const manageTeamItem = (
    <MenuItem key={MANAGE_TEAM_VALUE} value={MANAGE_TEAM_VALUE}>
      <Icon href={svgUserAdd} />
      Manage team
      <Box component="span" sx={visuallyHiddenSx}> (opens in a new tab)</Box>
    </MenuItem>
  )

  return (
    <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0, flexShrink: 1 }}>
      {beforeChildren}
      <Typography
        variant="body-sm"
        sx={{
          fontWeight: 700,
          whiteSpace: 'nowrap',
          '@container (max-width: 960px)': {
            display: 'none',
          },
        }}
      >
        {multiple ? 'Teams' : 'Team'}
      </Typography>

      <FormControl
        size="small"
        sx={{
          minWidth: 90,
          maxWidth: 270,
          flex: '1 1 auto',
        }}
      >
        {multiple ? (
          <Select
            multiple
            aria-label="Teams"
            value={hasConfiguredTeams ? [...multiple.selectedIds] : []}
            renderValue={() => describeTeamPicks(teamOptions, multiple.selectedIds)}
            onChange={(event) => handleTeamsChange(event.target.value)}
            displayEmpty
            disabled={!hasConfiguredTeams}
          >
            {hasConfiguredTeams ? [
              ...teamOptions.map((team) => (
                <MenuItem key={team.id} value={team.id}>
                  <Checkbox checked={multiple.selectedIds.includes(team.id)} tabIndex={-1} disableRipple />
                  {getTeamProfileLabel(team)}
                </MenuItem>
              )),
              <SelectMenuSeparator key="manage-team-separator" />,
              manageTeamItem,
            ] : (
              <MenuItem value="" disabled>
                No teams configured
              </MenuItem>
            )}
          </Select>
        ) : (
          <Select
            aria-label="Team"
            value={hasConfiguredTeams ? selectedTeamId : ''}
            renderValue={selectedTeam ? () => selectedTeam.displayName : undefined}
            onChange={(event) => handleTeamChange(event.target.value)}
            displayEmpty
            disabled={!hasConfiguredTeams}
          >
            {hasConfiguredTeams ? [
              ...teamOptions.map((team) => (
                <MenuItem key={team.id} value={team.id}>
                  {getTeamProfileLabel(team)}
                </MenuItem>
              )),
              <SelectMenuSeparator key="manage-team-separator" />,
              manageTeamItem,
            ] : (
              <MenuItem value="" disabled>
                No teams configured
              </MenuItem>
            )}
          </Select>
        )}
      </FormControl>

      <Divider
        orientation="vertical"
        flexItem
        sx={{
          borderColor: 'divider',
          marginInlineStart: dividerOffset,
          marginInlineEnd: -dividerOffset,
          '@container (max-width: 600px)': {
            display: 'none',
          },
        }}
      />

      {children}
    </Box>
  )
}
