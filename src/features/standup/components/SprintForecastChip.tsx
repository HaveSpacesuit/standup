import { useEffect, useId, useRef, useState } from 'react'
import { Box, Button, Chip, Popover, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgInfo from '@stratakit/icons/info.svg'
import svgLightbulb from '@stratakit/icons/lightbulb.svg'
import svgStatusSuccess from '@stratakit/icons/status-success.svg'
import svgStatusWarning from '@stratakit/icons/status-warning.svg'
import svgTimeline from '@stratakit/icons/timeline.svg'
import { summarizeSprintForecast, type SprintForecast } from '../utils/sprintForecast'
import type { SprintProgress } from '../utils/sprintDates'
import { SprintForecastDetails } from './SprintForecastDetails'

const TONE_ICONS = {
  positive: { href: svgStatusSuccess, color: 'var(--stratakit-color-icon-positive-base)' },
  attention: { href: svgStatusWarning, color: 'var(--stratakit-color-icon-attention-base)' },
} as const

export type RecoveryIdeasLink = {
  count: number
  onOpen: () => void
}

export function SprintForecastChip({ forecast, recoveryIdeas, sprintName, progress }: {
  forecast: SprintForecast
  recoveryIdeas?: RecoveryIdeasLink | null
  sprintName?: string
  progress?: SprintProgress
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const paper = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const id = useId()
  const { label, tone } = summarizeSprintForecast(forecast)
  const toneIcon = tone === 'neutral' ? null : TONE_ICONS[tone]
  const showRecoveryIdeas = tone === 'attention' && recoveryIdeas ? recoveryIdeas : null

  const cancelClose = () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current)
    closeTimer.current = null
  }
  useEffect(() => () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current)
  }, [])

  const show = () => {
    cancelClose()
    setOpen(true)
  }
  const scheduleClose = () => {
    cancelClose()
    closeTimer.current = setTimeout(() => {
      if (!anchor.current?.contains(document.activeElement) && !paper.current?.contains(document.activeElement)) {
        setOpen(false)
      }
    }, 150)
  }

  return (
    <>
      <Box
        component="span"
        ref={anchor}
        onMouseEnter={show}
        onMouseLeave={scheduleClose}
        onFocus={show}
        onBlur={scheduleClose}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            cancelClose()
            setOpen(false)
          }
        }}
        sx={{ display: 'inline-flex', flexShrink: 0 }}
      >
        <Chip
          size="small"
          variant="outlined"
          onClick={show}
          slotProps={{
            label: {
              'aria-label': `${label}. Sprint forecast`,
              'aria-haspopup': 'dialog',
              'aria-expanded': open,
              'aria-controls': open ? id : undefined,
            },
          }}
          label={(
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
              {toneIcon ? <Icon href={toneIcon.href} style={{ color: toneIcon.color }} /> : null}
              {label}
              <Icon href={svgInfo} />
            </Box>
          )}
        />
      </Box>
      <Popover
        open={open}
        anchorEl={anchor.current}
        onClose={() => { cancelClose(); setOpen(false) }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        disableAutoFocus
        disableEnforceFocus
        disableRestoreFocus
        hideBackdrop
        sx={{ pointerEvents: 'none' }}
        slotProps={{
          paper: {
            ref: paper,
            id,
            'aria-labelledby': `${id}-title`,
            onMouseEnter: cancelClose,
            onMouseLeave: scheduleClose,
            onBlur: scheduleClose,
            sx: {
              pointerEvents: 'auto',
              width: 440,
              maxWidth: (theme) => `calc(100vw - ${theme.spacing(4)})`,
              boxSizing: 'border-box',
            },
          },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
          <Icon href={svgTimeline} />
          <Typography id={`${id}-title`} render={<h2 />} variant="body-md" sx={{ fontWeight: 700, minWidth: 0 }}>
            {sprintName ? `${sprintName} forecast` : 'Sprint forecast'}
          </Typography>
          {progress?.status === 'active' ? (
            <Typography component="span" variant="body-sm" color="text.secondary" sx={{ ml: 'auto', flexShrink: 0 }}>
              Day {progress.day} of {progress.totalDays}
            </Typography>
          ) : null}
        </Box>
        <Box sx={{ px: 2, py: 1.5 }}>
          {forecast.status === 'ready' ? (
            <SprintForecastDetails forecast={forecast} />
          ) : (
            <Typography role="status" variant="body-sm">
              {forecast.status === 'loading' ? 'Loading sprint history...' : forecast.reason}
            </Typography>
          )}
        </Box>
        {showRecoveryIdeas ? (
          <Box sx={{ px: 1, py: 0.5, borderTop: 1, borderColor: 'divider' }}>
            <Button
              size="small"
              variant="text"
              startIcon={<Icon href={svgLightbulb} />}
              onClick={() => {
                cancelClose()
                setOpen(false)
                showRecoveryIdeas.onOpen()
              }}
            >
              {showRecoveryIdeas.count === 1 ? '1 idea' : `${showRecoveryIdeas.count} ideas`} to get back on track
            </Button>
          </Box>
        ) : null}
      </Popover>
    </>
  )
}
