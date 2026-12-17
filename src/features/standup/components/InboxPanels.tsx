import { Box, Button, Paper, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgInfo from '@stratakit/icons/info.svg'
import type { InboxSourceId } from '../utils/inboxPreferences'
import { INBOX_SOURCE_META } from './inboxDisplay'

/** Shown on the first visit: what the page is and where its sources are chosen. */
export function InboxIntroPanel({ onCustomize, onDismiss }: { onCustomize: () => void; onDismiss: () => void }) {
  return (
    <Paper variant="outlined" component="section" aria-label="About the Inbox" sx={{ p: 1.5, display: 'flex', gap: 1.5, alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <Box sx={{ display: 'inline-flex', mt: '2px' }}><Icon href={svgInfo} /></Box>
      <Box sx={{ flex: '1 1 320px', minWidth: 0 }}>
        <Typography variant="body-md" render={<h2 />} sx={{ fontWeight: 700, m: 0 }}>Your Inbox</Typography>
        <Typography variant="body-sm" color="text.secondary">
          What needs you, gathered from other pages: act on an item here, or open its page for the full picture. Put an item away with Dismiss or Snooze.
          Choose your sources in Customize; only the ones you turn on are loaded.
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', gap: 0.5 }}>
        <Button size="small" onClick={onCustomize}>Customize</Button>
        <Button size="small" variant="text" onClick={onDismiss}>Got it</Button>
      </Box>
    </Paper>
  )
}

/** Lists the sources that are off, each with a button to turn it on. */
export function InboxMoreSourcesPanel({ sources, onEnable, onHide }: { sources: readonly InboxSourceId[]; onEnable: (id: InboxSourceId) => void; onHide: () => void }) {
  return (
    <Paper variant="outlined" component="section" aria-label="More sources" sx={{ p: 1.5, display: 'grid', gap: 1 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant="body-md" render={<h2 />} sx={{ fontWeight: 700, m: 0 }}>More sources</Typography>
        <Button size="small" variant="text" onClick={onHide} sx={{ ml: 'auto' }}>Hide this panel</Button>
      </Box>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.5 }}>
        {sources.map((id) => {
          const meta = INBOX_SOURCE_META[id]
          return (
            <Box component="li" key={id} sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body-sm" component="span" sx={{ fontWeight: 600 }}>{meta.label}</Typography>
                <Typography variant="body-sm" component="span" color="text.secondary">{` · ${meta.description}`}</Typography>
              </Box>
              <Button size="small" onClick={() => onEnable(id)} aria-label={`Turn on ${meta.label}`} sx={{ flex: 'none' }}>Turn on</Button>
            </Box>
          )
        })}
      </Box>
    </Paper>
  )
}
