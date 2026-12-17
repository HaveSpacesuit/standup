import { useId } from 'react'
import { Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, FormGroup, IconButton, MenuItem, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgChevronDown from '@stratakit/icons/chevron-down.svg'
import svgChevronUp from '@stratakit/icons/chevron-up.svg'
import {
  canMoveInboxSource,
  DEFAULT_INBOX_SOURCES,
  INBOX_SECTION_SIZES,
  INBOX_TEST_ALERT_STATUSES,
  isSharedInboxSource,
  isTeamSourceOn,
  moveInboxSource,
  setInboxIncludedTeams,
  setInboxSourceEnabled,
  setInboxTeamSourceEnabled,
  setInboxTestAlert,
  type InboxPreferences,
  type InboxSectionSize,
  type InboxSourceId,
  type SharedInboxSourceId,
  type TeamInboxSourceId,
} from '../utils/inboxPreferences'
import { TEST_HEALTH_STATUS_LABELS } from '../utils/testHealth'
import { INBOX_SOURCE_META } from './inboxDisplay'
import { visuallyHiddenSx } from './developmentCardDisplay'
import type { TeamOption } from './TeamToolbarControls'

type InboxCustomizeDialogProps = {
  open: boolean
  onClose: () => void
  preferences: InboxPreferences
  onChange: (update: (current: InboxPreferences) => InboxPreferences) => void
  onReset: () => void
  teamOptions: TeamOption[]
  /** The teams the Inbox lists now. */
  includedTeamIds: readonly string[]
  /** The same setting as Settings > Display; the Inbox then opens first whatever page was last used. */
  startOnInbox: boolean
  onStartOnInboxChange: (value: boolean) => void
}

const isDefaultSource = (id: InboxSourceId) => DEFAULT_INBOX_SOURCES.includes(id)

// Fixed column widths keep the sticky Source column readable when many teams make the matrix scroll sideways.
const SOURCE_COLUMN_WIDTH = 340
const TEAM_COLUMN_WIDTH = 112
const ORDER_COLUMN_WIDTH = 88

/** Which sources each team lists, with its own toggle per team, and in what order the page lists them. */
function TeamSourcesMatrix({ preferences, onChange, teamOptions, includedTeamIds, labelId }: Pick<InboxCustomizeDialogProps, 'preferences' | 'onChange' | 'teamOptions' | 'includedTeamIds'> & { labelId: string }) {
  const sources = preferences.order.filter((id): id is TeamInboxSourceId => !isSharedInboxSource(id))
  const several = teamOptions.length > 1
  const teamIds = teamOptions.map((team) => team.id)
  const setIncluded = (teamId: string, include: boolean) => onChange((current) => setInboxIncludedTeams(
    current,
    teamIds,
    include ? [...includedTeamIds, teamId] : includedTeamIds.filter((id) => id !== teamId),
  ))

  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" aria-labelledby={labelId} sx={{ tableLayout: 'fixed', minWidth: SOURCE_COLUMN_WIDTH + teamOptions.length * TEAM_COLUMN_WIDTH + ORDER_COLUMN_WIDTH, '& th, & td': { py: 0.5 } }}>
        <TableHead>
          <TableRow>
            <TableCell scope="col" sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1, width: SOURCE_COLUMN_WIDTH }}>Source</TableCell>
            {teamOptions.map((team) => {
              const included = includedTeamIds.includes(team.id)
              return (
                <TableCell key={team.id} scope="col" align="center" sx={{ width: TEAM_COLUMN_WIDTH, verticalAlign: 'bottom' }}>
                  <Typography variant="body-sm" sx={{ fontWeight: 700 }}>{team.displayName}</Typography>
                  {several ? (
                    <FormControlLabel
                      control={(
                        <Switch
                          size="small"
                          checked={included}
                          // The Inbox always lists a team.
                          disabled={included && includedTeamIds.length === 1}
                          onChange={(_event, checked) => setIncluded(team.id, checked)}
                        />
                      )}
                      label={<Typography variant="body-sm">Show</Typography>}
                      aria-label={`Show ${team.displayName} in the Inbox`}
                      sx={{ m: 0 }}
                    />
                  ) : null}
                </TableCell>
              )
            })}
            <TableCell scope="col" align="right" sx={{ width: ORDER_COLUMN_WIDTH }}>
              <Box component="span" sx={visuallyHiddenSx}>Order</Box>
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {sources.map((id) => {
            const meta = INBOX_SOURCE_META[id]
            return (
              <TableRow key={id} data-inbox-source={id}>
                <TableCell component="th" scope="row" sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 }}>
                  <Typography variant="body-md" sx={{ fontWeight: 600 }}>{meta.label}{isDefaultSource(id) ? '' : ' (optional)'}</Typography>
                  <Typography id={`${labelId}-${id}`} variant="body-sm" color="text.secondary">{meta.description}</Typography>
                </TableCell>
                {teamOptions.map((team) => (
                  <TableCell key={team.id} align="center">
                    <Switch
                      size="small"
                      checked={isTeamSourceOn(preferences, team.id, id)}
                      disabled={!includedTeamIds.includes(team.id)}
                      onChange={(_event, checked) => onChange((current) => setInboxTeamSourceEnabled(current, team.id, id, checked))}
                      slotProps={{ input: { 'aria-label': `${meta.label} for ${team.displayName}`, 'aria-describedby': `${labelId}-${id}` } }}
                    />
                  </TableCell>
                ))}
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  <MoveButtons preferences={preferences} id={id} onChange={onChange} />
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Box>
  )
}

function MoveButtons({ preferences, id, onChange }: Pick<InboxCustomizeDialogProps, 'preferences' | 'onChange'> & { id: InboxSourceId }) {
  const label = INBOX_SOURCE_META[id].label
  return (
    <Box sx={{ flex: 'none', display: 'inline-flex' }}>
      <IconButton size="small" label={`Move ${label} up`} disabled={!canMoveInboxSource(preferences, id, -1)} onClick={() => onChange((current) => moveInboxSource(current, id, -1))}>
        <Icon href={svgChevronUp} />
      </IconButton>
      <IconButton size="small" label={`Move ${label} down`} disabled={!canMoveInboxSource(preferences, id, 1)} onClick={() => onChange((current) => moveInboxSource(current, id, 1))}>
        <Icon href={svgChevronDown} />
      </IconButton>
    </Box>
  )
}

/** The sources that belong to no team, each switched on or off once. */
function SharedSources({ preferences, onChange, titleId }: Pick<InboxCustomizeDialogProps, 'preferences' | 'onChange'> & { titleId: string }) {
  const alertOnId = useId()
  const shared = preferences.order.filter((id): id is SharedInboxSourceId => isSharedInboxSource(id))
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid' }}>
      {shared.map((id, index) => {
        const meta = INBOX_SOURCE_META[id]
        const enabled = preferences.enabled[id]
        return (
          <Box
            component="li"
            key={id}
            data-inbox-source={id}
            sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, py: 1, borderTop: index === 0 ? 0 : 1, borderColor: 'divider' }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <FormControlLabel
                control={(
                  <Switch
                    size="small"
                    checked={enabled}
                    onChange={(_event, checked) => onChange((current) => setInboxSourceEnabled(current, id, checked))}
                    slotProps={{ input: { 'aria-describedby': `${titleId}-${id}` } }}
                  />
                )}
                label={<Typography variant="body-md" sx={{ fontWeight: 600 }}>{meta.label} (optional)</Typography>}
              />
              <Typography id={`${titleId}-${id}`} variant="body-sm" color="text.secondary" sx={{ ml: 5.5, mt: -0.25 }}>
                {meta.description}
              </Typography>
              {id === 'tests' ? (
                <Box role="group" aria-labelledby={alertOnId} sx={{ ml: 5.5, mt: 0.75 }}>
                  <Typography id={alertOnId} variant="body-sm" sx={{ fontWeight: 600 }}>Alert on</Typography>
                  <FormGroup row>
                    {INBOX_TEST_ALERT_STATUSES.map((status) => (
                      <FormControlLabel
                        key={status}
                        control={(
                          <Checkbox
                            checked={preferences.testAlerts[status]}
                            disabled={!enabled}
                            onChange={(_event, checked) => onChange((current) => setInboxTestAlert(current, status, checked))}
                          />
                        )}
                        label={<Typography variant="body-sm">{TEST_HEALTH_STATUS_LABELS[status]}</Typography>}
                      />
                    ))}
                  </FormGroup>
                </Box>
              ) : null}
            </Box>
            <MoveButtons preferences={preferences} id={id} onChange={onChange} />
          </Box>
        )
      })}
    </Box>
  )
}

/** Which teams and sources the Inbox lists and in what order, how much of each it shows, and whether it is where the app opens. */
export function InboxCustomizeDialog({ open, onClose, preferences, onChange, onReset, teamOptions, includedTeamIds, startOnInbox, onStartOnInboxChange }: InboxCustomizeDialogProps) {
  const titleId = useId()
  const teamSourcesId = useId()
  const sharedSourcesId = useId()
  const startHelpId = useId()
  const suggestHelpId = useId()
  const sizeHelpId = useId()
  const several = teamOptions.length > 1

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth={several ? 'md' : 'sm'} aria-labelledby={titleId}>
      <DialogTitle id={titleId}>Customize the Inbox</DialogTitle>
      <DialogContent sx={{ display: 'grid', gap: 2, alignContent: 'start' }}>
        <Box>
          <Typography id={teamSourcesId} variant="body-md" render={<h3 />} sx={{ fontWeight: 700, m: 0 }}>
            {several ? 'Teams and their sources' : 'Sources'}
          </Typography>
          <Typography variant="body-sm" color="text.secondary">
            {several
              ? 'Choose which teams the Inbox lists and what it gathers for each. A team or source that is off is not loaded. My pull requests and To review are on by default.'
              : 'Choose what the Inbox gathers. Turned-off sources are not loaded. My pull requests and To review are on by default.'}
          </Typography>
        </Box>
        {teamOptions.length > 0 ? (
          // The dialog body is a grid, which squeezes a scrolling item to the space left, so the matrix's scroller sits in a plain block.
          <Box>
            <TeamSourcesMatrix preferences={preferences} onChange={onChange} teamOptions={teamOptions} includedTeamIds={includedTeamIds} labelId={teamSourcesId} />
          </Box>
        ) : null}
        <Box>
          <Typography id={sharedSourcesId} variant="body-md" render={<h3 />} sx={{ fontWeight: 700, m: 0 }}>
            {several ? 'Across all teams' : 'Pipelines and tests'}
          </Typography>
          <Typography variant="body-sm" color="text.secondary">
            These are set up on their own pages for the whole app, so they are listed once, after the teams.
          </Typography>
        </Box>
        <SharedSources preferences={preferences} onChange={onChange} titleId={sharedSourcesId} />
        <Divider />
        <Box sx={{ display: 'grid', gap: 1.5 }}>
          <TextField
            select
            size="small"
            label="Items per section"
            value={preferences.perSection}
            onChange={(event) => onChange((current) => ({ ...current, perSection: Number(event.target.value) as InboxSectionSize }))}
            slotProps={{ select: { 'aria-describedby': sizeHelpId } }}
            sx={{ maxWidth: 220 }}
          >
            {INBOX_SECTION_SIZES.map((size) => <MenuItem key={size} value={size}>{size}</MenuItem>)}
          </TextField>
          <Typography id={sizeHelpId} variant="body-sm" color="text.secondary" sx={{ mt: -1 }}>
            A section lists this many items, then offers Show all.
          </Typography>
          <Box>
            <FormControlLabel
              control={(
                <Switch
                  size="small"
                  checked={preferences.suggestMore}
                  onChange={(_event, checked) => onChange((current) => ({ ...current, suggestMore: checked }))}
                  slotProps={{ input: { 'aria-describedby': suggestHelpId } }}
                />
              )}
              label={<Typography variant="body-sm">Suggest more sources on this page</Typography>}
            />
            <Typography id={suggestHelpId} variant="body-sm" color="text.secondary" sx={{ ml: 5.5, mt: -0.25 }}>
              Shows a panel at the bottom of the Inbox that lists the sources that are off.
            </Typography>
          </Box>
          <Box>
            <FormControlLabel
              control={(
                <Switch
                  size="small"
                  checked={startOnInbox}
                  onChange={(_event, checked) => onStartOnInboxChange(checked)}
                  slotProps={{ input: { 'aria-describedby': startHelpId } }}
                />
              )}
              label={<Typography variant="body-sm">Start on the Inbox</Typography>}
            />
            <Typography id={startHelpId} variant="body-sm" color="text.secondary" sx={{ ml: 5.5, mt: -0.25 }}>
              When opening the site without a page route, always land on the Inbox, even when the last page is remembered. Also in Settings, under Display.
            </Typography>
          </Box>
        </Box>
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between' }}>
        <Button onClick={onReset}>Reset to defaults</Button>
        <Button onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  )
}
