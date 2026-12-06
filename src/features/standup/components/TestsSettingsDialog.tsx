import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Stack, Tab, Tabs, TextField, Typography, useMediaQuery,
} from '@mui/material'
import {
  testLookbackStart, validateTestHealthOptions, validateTestPassRateFilter,
  type TestHealthOptions, type TestPassRateFilter, type TestPipeline, type TestSettings,
} from '../utils/testPipelines'
import { PipelineRegistrationEditor } from './PipelineRegistrationEditor'

type Props = {
  open: boolean
  onClose: () => void
  pat: string | null
  defaultOrg: string
  defaultProject: string
  pipelines: TestPipeline[]
  onSave: (settings: TestSettings) => string | null
  lookbackDays: number
  passRateFilter: TestPassRateFilter
  healthOptions: TestHealthOptions
}

const blurOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === 'Enter') event.currentTarget.blur()
}

export function TestsSettingsDialog({
  open, onClose, pat, defaultOrg, defaultProject, pipelines: savedPipelines, onSave, lookbackDays, passRateFilter, healthOptions,
}: Props) {
  const isMobile = useMediaQuery('(max-width:599.95px)')
  const contentRef = useRef<HTMLDivElement>(null)
  const [validationAttempt, setValidationAttempt] = useState(0)
  useEffect(() => {
    if (validationAttempt > 0) contentRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [validationAttempt])
  const [pipelines, setPipelines] = useState(savedPipelines)
  const [filterEnabled, setFilterEnabled] = useState(passRateFilter.enabled)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState(0)
  const [lookbackInput, setLookbackInput] = useState(String(lookbackDays))
  const [lookbackError, setLookbackError] = useState<string | null>(null)
  const [thresholdInput, setThresholdInput] = useState(String(passRateFilter.threshold))
  const [thresholdError, setThresholdError] = useState<string | null>(null)
  const [staleInput, setStaleInput] = useState(String(healthOptions.staleDays))
  const [staleError, setStaleError] = useState<string | null>(null)
  const [fewerInput, setFewerInput] = useState(String(healthOptions.fewerPercent))
  const [fewerError, setFewerError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setActiveTab(0)
      setPipelines(savedPipelines)
      setFilterEnabled(passRateFilter.enabled)
      setSaveError(null)
      setValidationAttempt(0)
      setStaleInput(String(healthOptions.staleDays))
      setFewerInput(String(healthOptions.fewerPercent))
      setStaleError(null)
      setFewerError(null)
      setLookbackInput(String(lookbackDays))
      setLookbackError(null)
      setThresholdInput(String(passRateFilter.threshold))
      setThresholdError(null)
    }
    // New drafts use the applied settings each time the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const checkHealthOption = (field: keyof TestHealthOptions, input: string, setFieldError: (message: string | null) => void) => {
    const next = { ...healthOptions, [field]: input.trim() ? Number(input) : Number.NaN }
    try {
      validateTestHealthOptions(next)
      setFieldError(null)
      return true
    } catch (cause) {
      setFieldError(cause instanceof Error ? cause.message : String(cause))
      return false
    }
  }

  const checkPassRateFilter = () => {
    try {
      if (filterEnabled && !thresholdInput.trim()) {
        throw new Error('Enter a pass rate threshold between 0 and 100 inclusive.')
      }
      const next = { enabled: filterEnabled, threshold: filterEnabled ? Number(thresholdInput) : passRateFilter.threshold }
      validateTestPassRateFilter(next)
      setThresholdError(null)
      return true
    } catch (cause) {
      setThresholdError(cause instanceof Error ? cause.message : String(cause))
      return false
    }
  }

  const checkLookback = () => {
    const days = Number(lookbackInput)
    try {
      testLookbackStart(days)
      setLookbackError(null)
      return true
    } catch (cause) {
      setLookbackError(cause instanceof Error ? cause.message : String(cause))
      return false
    }
  }

  const handleSave = () => {
    const validLookback = checkLookback()
    const validFilter = checkPassRateFilter()
    const validStale = checkHealthOption('staleDays', staleInput, setStaleError)
    const validFewer = checkHealthOption('fewerPercent', fewerInput, setFewerError)
    if (!validLookback || !validFilter || !validStale || !validFewer) {
      setActiveTab(0)
      setValidationAttempt((attempt) => attempt + 1)
      return
    }
    const nextPipelines = pipelines.map((entry) => ({ ...entry, shortName: entry.shortName?.trim() || undefined }))
    const nextHealth = { staleDays: Number(staleInput), fewerPercent: Number(fewerInput) }
    const nextFilter = { enabled: filterEnabled, threshold: filterEnabled ? Number(thresholdInput) : passRateFilter.threshold }
    const failure = onSave({
      pipelines: nextPipelines, lookbackDays: Number(lookbackInput), passRateFilter: nextFilter, healthOptions: nextHealth,
    })
    if (failure) {
      setSaveError(failure)
      return
    }
    onClose()
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Test options</DialogTitle>
      <DialogContent ref={contentRef} sx={{
        display: 'flex',
        flexDirection: { xs: 'column', sm: 'row' },
        gap: { xs: 1, sm: 2 },
        pt: 1,
        minHeight: { xs: 0, sm: 420 },
      }}>
        <Tabs
          orientation={isMobile ? 'horizontal' : 'vertical'}
          variant={isMobile ? 'scrollable' : 'standard'}
          scrollButtons="auto"
          allowScrollButtonsMobile
          aria-label="Test options"
          value={activeTab}
          onChange={(_event, value: number) => setActiveTab(value)}
          sx={{
            width: { xs: '100%', sm: 'auto' },
            borderRight: { xs: 0, sm: 1 },
            borderBottom: { xs: 1, sm: 0 },
            borderColor: 'divider',
            minWidth: { xs: 0, sm: 160 },
            flexShrink: 0,
            '& .MuiTab-root': { whiteSpace: 'nowrap' },
          }}
        >
          <Tab id="tests-options-tab" aria-controls="tests-options-panel" label="Options" sx={{ alignItems: 'flex-start' }} />
          <Tab id="tests-pipelines-tab" aria-controls="tests-pipelines-panel" label="Pipelines" sx={{ alignItems: 'flex-start' }} />
        </Tabs>
        <Box sx={{ flex: 1, minWidth: 0, maxHeight: 480, overflowY: 'auto', pr: 0.5 }}>
        {activeTab === 0 && (
        <Stack role="tabpanel" id="tests-options-panel" aria-labelledby="tests-options-tab" spacing={2} sx={{ pt: 1 }}>
          <TextField
            label="Lookback (days)"
            type="number"
            value={lookbackInput}
            onChange={(event) => {
              setLookbackInput(event.target.value)
              setLookbackError(null)
            }}
            onBlur={checkLookback}
            onKeyDown={blurOnEnter}
            error={Boolean(lookbackError)}
            helperText={lookbackError ?? 'Query test results from this many days ago through today.'}
            slotProps={{ htmlInput: { min: 1, step: 1 } }}
          />
          <FormControlLabel
            control={<Checkbox checked={filterEnabled} onChange={(_event, checked) => {
              setFilterEnabled(checked)
              setThresholdError(null)
            }} />}
            label="Exclude results at or below a pass rate"
          />
          <TextField
            label="Pass rate threshold (%)"
            type="number"
            disabled={!filterEnabled}
            value={thresholdInput}
            onChange={(event) => {
              setThresholdInput(event.target.value)
              setThresholdError(null)
            }}
            onBlur={checkPassRateFilter}
            onKeyDown={blurOnEnter}
            error={Boolean(thresholdError)}
            helperText={thresholdError ?? 'Exclude chart points with a pass rate less than or equal to this percentage (0–100).'}
            slotProps={{ htmlInput: { min: 0, max: 100, step: 'any' } }}
          />
          <Typography variant="body-md" render={<h3 />} sx={{ fontWeight: 700, mt: 0, mb: -0.5, pt: 1 }}>Pipeline health</Typography>
          <TextField
            label="Flag no recent runs after (working days)"
            type="number"
            value={staleInput}
            onChange={(event) => {
              setStaleInput(event.target.value)
              setStaleError(null)
            }}
            onBlur={() => checkHealthOption('staleDays', staleInput, setStaleError)}
            onKeyDown={blurOnEnter}
            error={Boolean(staleError)}
            helperText={staleError ?? 'A pipeline with no results for this many working days shows No recent runs (1–30).'}
            slotProps={{ htmlInput: { min: 1, max: 30, step: 1 } }}
          />
          <TextField
            label="Flag fewer tests below (% of usual)"
            type="number"
            value={fewerInput}
            onChange={(event) => {
              setFewerInput(event.target.value)
              setFewerError(null)
            }}
            onBlur={() => checkHealthOption('fewerPercent', fewerInput, setFewerError)}
            onKeyDown={blurOnEnter}
            error={Boolean(fewerError)}
            helperText={fewerError ?? "A run that executed fewer than this share of the pipeline's median test count shows Fewer tests."}
            slotProps={{ htmlInput: { min: 1, max: 100, step: 'any' } }}
          />
        </Stack>
        )}
          <Box role="tabpanel" id="tests-pipelines-panel" aria-labelledby="tests-pipelines-tab" hidden={activeTab !== 1}>
            {open && <PipelineRegistrationEditor mode="tests" pat={pat} defaultOrg={defaultOrg} defaultProject={defaultProject}
              pipelines={pipelines} onChange={setPipelines} />}
          </Box>
        </Box>
      </DialogContent>
      {saveError ? <Alert severity="error" role="alert">{saveError}</Alert> : null}
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button onClick={handleSave} variant="contained">Save</Button>
      </DialogActions>
    </Dialog>
  )
}
