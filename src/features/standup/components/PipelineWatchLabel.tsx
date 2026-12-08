import { Link, Typography } from '@mui/material'
import { pipelineDefinitionUrl } from '../../../ado/pipelineRunsApi'
import type { TestPipeline } from '../utils/testPipelines'
import { AppTooltip } from './AppTooltip'

export function PipelineWatchLabel({ watch }: { watch: TestPipeline }) {
  const name = watch.shortName || watch.name
  return <>
    <AppTooltip title={`View all runs of ${watch.name} in Azure DevOps`}>
      <Link href={pipelineDefinitionUrl(watch)} target="_blank" rel="noopener noreferrer"
        aria-label={`${name}: view pipeline definition in Azure DevOps`}><strong>{name}</strong></Link>
    </AppTooltip>
    <Typography variant="body-md" color="text.secondary" sx={{ display: 'block' }}>
      {watch.orgName}/{watch.projectName} · {watch.kind === 'build' ? 'Build' : `Release / ${watch.stageName}`}
    </Typography>
  </>
}
