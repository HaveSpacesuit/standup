import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Alert, Autocomplete, Box, Button, CircularProgress, FormControl, IconButton, InputLabel, MenuItem, Select, Stack, TextField, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgArrowDown from '@stratakit/icons/arrow-down.svg'
import svgArrowUp from '@stratakit/icons/arrow-up.svg'
import { AdoHttpClient } from '../../../ado/httpClient'
import { listTestPipelineDefinitions, listTestStages, type Definition, type StageOption } from '../../../ado/testPipelinesApi'
import { defaultTestPipelineShortName } from '../utils/testHealth'
import { testPipelineErrorMessage } from '../utils/testPipelineErrors'
import { ALL_TEST_STAGES, RUN_WATCH_NAME_MAX_LENGTH, TEST_SHORT_NAME_MAX_LENGTH, testStageLabel, type TestPipeline, type TestPipelineKind } from '../utils/testPipelines'

type Props = {
  mode: 'tests' | 'runs'
  pat: string | null
  defaultOrg: string
  defaultProject: string
  pipelines: TestPipeline[]
  onChange: (pipelines: TestPipeline[]) => void
}

export function PipelineRegistrationEditor({ mode, pat, defaultOrg, defaultProject, pipelines, onChange }: Props) {
  const runs = mode === 'runs'
  const nameLabel = runs ? 'Custom name' : 'Short name'
  const kindLabelId = useId()
  const editor = useRef<HTMLDivElement>(null)
  const [moved, setMoved] = useState<{ id: string; direction: 'up' | 'down' } | null>(null)
  const [orgName, setOrgName] = useState(defaultOrg)
  const [projectName, setProjectName] = useState(defaultProject)
  const [kind, setKind] = useState<TestPipelineKind>('build')
  const [definition, setDefinition] = useState<Definition | null>(null)
  const [stage, setStage] = useState<StageOption | null>(null)
  const [search, setSearch] = useState('')
  const [definitions, setDefinitions] = useState<Definition[]>([])
  const [stages, setStages] = useState<StageOption[]>([])
  const [loadingDefinitions, setLoadingDefinitions] = useState(false)
  const [loadingStages, setLoadingStages] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const client = useMemo(() => pat ? new AdoHttpClient(pat) : null, [pat])
  const needsStage = !runs || kind === 'release'

  useEffect(() => {
    setDefinitions([])
    setDefinition(null)
    if (!client || !orgName.trim() || !projectName.trim()) {
      setLoadingDefinitions(false)
      return
    }
    const controller = new AbortController()
    setLoadingDefinitions(true)
    setError(null)
    const timer = setTimeout(() => {
      listTestPipelineDefinitions(client, orgName.trim(), projectName.trim(), kind, controller.signal, search)
        .then((items) => { if (!controller.signal.aborted) setDefinitions(items) })
        .catch((cause: unknown) => { if (!controller.signal.aborted) setError(testPipelineErrorMessage(cause)) })
        .finally(() => { if (!controller.signal.aborted) setLoadingDefinitions(false) })
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [client, orgName, projectName, kind, search])

  useEffect(() => {
    setStage(null)
    setStages([])
    if (!needsStage || !definition || !client) {
      setLoadingStages(false)
      return
    }
    const controller = new AbortController()
    setLoadingStages(true)
    setError(null)
    listTestStages(client, { orgName: orgName.trim(), projectName: projectName.trim(), kind, definitionId: definition.id }, controller.signal)
      .then((items) => { if (!controller.signal.aborted) setStages(items) })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(testPipelineErrorMessage(cause)) })
      .finally(() => { if (!controller.signal.aborted) setLoadingStages(false) })
    return () => controller.abort()
  }, [client, orgName, projectName, kind, definition, needsStage])

  // Keep focus on the moved entry, including when its original arrow is disabled at the new boundary.
  useEffect(() => {
    if (!moved) return
    const row = [...editor.current!.querySelectorAll<HTMLElement>('[data-entry]')].find((node) => node.dataset.entry === moved.id)
    const button = row?.querySelector<HTMLButtonElement>(`[data-move="${moved.direction}"]:enabled`)
      ?? row?.querySelector<HTMLButtonElement>('[data-move]:enabled')
    button?.focus()
  }, [moved])

  const edit = (next: TestPipeline[]) => { onChange(next); setError(null) }
  const move = (index: number, direction: 'up' | 'down') => {
    const next = [...pipelines]
    const destination = index + (direction === 'up' ? -1 : 1)
    ;[next[index], next[destination]] = [next[destination], next[index]]
    edit(next)
    setMoved({ id: pipelines[index].id, direction })
  }
  const add = () => {
    if (!definition || (needsStage && !stage)) return
    const entry: TestPipeline = {
      id: crypto.randomUUID(), orgName: orgName.trim(), projectName: projectName.trim(), kind,
      definitionId: definition.id, name: definition.name, stageName: stage?.name ?? ALL_TEST_STAGES, stageDefinitionId: stage?.definitionId,
    }
    if (pipelines.some((p) => p.orgName.toLowerCase() === entry.orgName.toLowerCase()
      && p.projectName.toLowerCase() === entry.projectName.toLowerCase() && p.kind === kind && p.definitionId === entry.definitionId
      && (entry.stageDefinitionId ? p.stageDefinitionId === entry.stageDefinitionId : p.stageName === entry.stageName))) {
      setError(runs ? 'This run watch is already configured.' : 'This pipeline and stage are already configured.')
      return
    }
    edit([...pipelines, entry])
    setDefinition(null)
    setSearch('')
  }

  return (
    <Stack ref={editor} spacing={2} sx={{ pt: 1 }}>
      <Typography variant="body-sm" color="text.secondary">
        {runs ? 'Pipelines appear in this order. Choose a build or a classic release stage to watch its runs.'
          : 'The Tests page shows pipelines in this order. To add one, choose a pipeline and the stage that publishes its e2e test results.'}
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      {!pat && <Alert severity="warning">{runs ? 'Add a PAT with Build (Read) or Release (Read) access in app Settings.'
        : 'Add a PAT with Test Management (Read), Build (Read), and Release (Read) access in app Settings.'}</Alert>}
      {pipelines.map((entry, index) => {
        const label = runs && entry.kind === 'build' ? entry.name : `${entry.name} · ${testStageLabel(entry.stageName)}`
        const nameId = `${kindLabelId}-name-${entry.id}`
        return (
          <Box key={entry.id} data-entry={entry.id} sx={{ display: 'flex', flexDirection: 'column', gap: 1, borderBottom: 1, borderColor: 'divider', pb: 1 }}>
            <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
              <Typography variant="body-sm" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                {label} ({entry.kind}, {entry.orgName}/{entry.projectName})
              </Typography>
              <Stack direction="row" sx={{ alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
                <IconButton data-move="up" size="small" label={`Move ${label} up`} disabled={index === 0} onClick={() => move(index, 'up')}>
                  <Icon href={svgArrowUp} />
                </IconButton>
                <IconButton data-move="down" size="small" label={`Move ${label} down`} disabled={index === pipelines.length - 1} onClick={() => move(index, 'down')}>
                  <Icon href={svgArrowDown} />
                </IconButton>
                <Button color="error" size="small" onClick={() => edit(pipelines.filter((p) => p.id !== entry.id))}>Remove</Button>
              </Stack>
            </Stack>
            <Stack direction="row" sx={{ alignItems: 'center', gap: 2 }}>
              <Typography variant="body-sm" color="text.secondary" render={<label htmlFor={nameId} />}>{nameLabel}</Typography>
              <TextField id={nameId} size="small" value={entry.shortName ?? ''} placeholder={runs ? entry.name : defaultTestPipelineShortName(entry.name)}
                onChange={(event) => edit(pipelines.map((p) => p.id === entry.id ? { ...p, shortName: event.target.value || undefined } : p))}
                onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}
                slotProps={{ htmlInput: { maxLength: runs ? RUN_WATCH_NAME_MAX_LENGTH : TEST_SHORT_NAME_MAX_LENGTH, 'aria-label': `${nameLabel} for ${label}` } }}
                sx={{ width: runs ? 260 : 150, maxWidth: '65%' }} />
            </Stack>
          </Box>
        )
      })}
      <TextField label="Organization" value={orgName} onChange={(event) => setOrgName(event.target.value)} />
      <TextField label="Project" value={projectName} onChange={(event) => setProjectName(event.target.value)} />
      <FormControl fullWidth>
        <InputLabel id={kindLabelId}>Pipeline type</InputLabel>
        <Select labelId={kindLabelId} label="Pipeline type" value={kind} onChange={(event) => {
          setKind(event.target.value as TestPipelineKind)
          setSearch('')
        }}>
          <MenuItem value="build">Build / YAML pipeline</MenuItem>
          <MenuItem value="release">Classic release pipeline</MenuItem>
        </Select>
      </FormControl>
      <Autocomplete options={definitions} value={definition} onChange={(_event, value) => setDefinition(value)}
        onInputChange={(_event, value, reason) => {
          if (reason === 'input' || reason === 'clear') { setSearch(value); setDefinition(null) }
        }}
        getOptionLabel={(option) => option.name} isOptionEqualToValue={(option, value) => option.id === value.id}
        filterOptions={(options) => options} loading={loadingDefinitions} disabled={!client || !orgName.trim() || !projectName.trim()}
        renderInput={(params) => <TextField {...params} label="Pipeline" placeholder="Type to search pipelines" />} />
      {loadingDefinitions && <Typography variant="body-sm">Loading pipelines… <CircularProgress size={16} /></Typography>}
      {!loadingDefinitions && definitions.length === 100 && <Typography variant="body-sm" color="text.secondary">Showing the first 100 matches. Type a name to search more pipelines.</Typography>}
      {!loadingDefinitions && client && definitions.length === 0 && orgName.trim() && projectName.trim() && !error
        && <Typography variant="body-sm" color="text.secondary">No pipelines found in this project.</Typography>}
      {needsStage && <Autocomplete options={stages} value={stage} onChange={(_event, value) => setStage(value)}
        getOptionLabel={(option) => `${testStageLabel(option.name)}${option.resultCount !== null ? ` · ${option.resultCount} tests in latest run` : ''}`}
        isOptionEqualToValue={(option, value) => option.definitionId !== undefined && value.definitionId !== undefined
          ? option.definitionId === value.definitionId : option.name === value.name}
        disabled={!definition || loadingStages || stages.length === 0}
        renderInput={(params) => <TextField {...params} label={runs ? 'Deployment stage' : 'Test stage'} placeholder="Type to filter stages" />} />}
      {loadingStages && <Typography variant="body-sm">Loading stages… <CircularProgress size={16} /></Typography>}
      {needsStage && !loadingStages && definition && stages.length === 0 && !error
        && <Alert severity="info">{runs ? 'No deployment stages found in this release definition.'
          : 'No stages found. Run this pipeline and publish test results to Azure DevOps first.'}</Alert>}
      <Button variant="outlined" disabled={!definition || (needsStage && !stage) || !pat} onClick={add}>{runs ? 'Add run watch' : 'Add pipeline'}</Button>
    </Stack>
  )
}
