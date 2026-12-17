import { useId } from 'react'
import { Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, FormGroup, IconButton, MenuItem, Switch, TextField, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgChevronDown from '@stratakit/icons/chevron-down.svg'
import svgChevronUp from '@stratakit/icons/chevron-up.svg'
import {
  DEFAULT_INBOX_SOURCES,
  INBOX_SECTION_SIZES,
  INBOX_TEST_ALERT_STATUSES,
  moveInboxSource,
  setInboxSourceEnabled,
  setInboxTestAlert,
  type InboxPreferences,
  type InboxSectionSize,
} from '../utils/inboxPreferences'
import { TEST_HEALTH_STATUS_LABELS } from '../utils/testHealth'
import { INBOX_SOURCE_META } from './inboxDisplay'

type InboxCustomizeDialogProps = {
  open: boolean
  onClose: () => void
  preferences: InboxPreferences
  onChange: (update: (current: InboxPreferences) => InboxPreferences) => void
  onReset: () => void
  /** The same setting as Settings > Display; the Inbox then opens first whatever page was last used. */
  startOnInbox: boolean
  onStartOnInboxChange: (value: boolean) => void
}

/** Which sources the Inbox lists and in what order, how much of each it shows, and whether it is where the app opens. */
export function InboxCustomizeDialog({ open, onClose, preferences, onChange, onReset, startOnInbox, onStartOnInboxChange }: InboxCustomizeDialogProps) {
  const titleId = useId()
  const alertOnId = useId()
  const startHelpId = useId()
  const suggestHelpId = useId()
  const sizeHelpId = useId()

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby={titleId}>
      <DialogTitle id={titleId}>Customize the Inbox</DialogTitle>
      <DialogContent sx={{ display: 'grid', gap: 2, alignContent: 'start' }}>
        <Box>
          <Typography variant="body-md" render={<h3 />} sx={{ fontWeight: 700, m: 0 }}>Sources</Typography>
          <Typography variant="body-sm" color="text.secondary">
            Choose what the Inbox gathers. Turned-off sources are not loaded. My pull requests and To review are on by default.
          </Typography>
        </Box>
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid' }}>
          {preferences.order.map((id, index) => {
            const meta = INBOX_SOURCE_META[id]
            const enabled = preferences.enabled[id]
            const isDefault = DEFAULT_INBOX_SOURCES.includes(id)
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
                    label={<Typography variant="body-md" sx={{ fontWeight: 600 }}>{meta.label}{isDefault ? '' : ' (optional)'}</Typography>}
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
                <Box sx={{ flex: 'none', display: 'inline-flex' }}>
                  <IconButton size="small" label={`Move ${meta.label} up`} disabled={index === 0} onClick={() => onChange((current) => moveInboxSource(current, id, -1))}>
                    <Icon href={svgChevronUp} />
                  </IconButton>
                  <IconButton size="small" label={`Move ${meta.label} down`} disabled={index === preferences.order.length - 1} onClick={() => onChange((current) => moveInboxSource(current, id, 1))}>
                    <Icon href={svgChevronDown} />
                  </IconButton>
                </Box>
              </Box>
            )
          })}
        </Box>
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
