import type { PipelineFailure } from '../../../ado/pipelineFailureApi'
import type { PipelineRun } from '../../../ado/pipelineRunsApi'
import { startOfLocalDay } from './dateOnly'

export type FailureLookup = { details: PipelineFailure[]; error?: never } | { error: string; details?: never }
export type FailureCache = Map<string, PipelineFailure[]>

const normalize = (text: string) => text.trim().replace(/\s+/g, ' ')
// An exit status without a diagnostic explains neither what failed nor why.
const bareFailure = /^(?:(?:the )?(?:process|task|script|step|job|deployment) )?(?:failed|failure|error)[.!]?$/i
const exitCode = /^(?:(?:(?:the )?(?:process(?: ['"][^'"]+['"])?|command|task|script|bash|powershell|pwsh|cmd(?:\.exe)?) )?(?:exited|completed|failed|returned|terminated) (?:with )?)?(?:an? )?(?:non-?zero )?(?:exit |return )?code[:\s]+['"]?-?\d+['"]?[.!]?$/i

type Match = { location: string; message: string; runs: PipelineRun[] }

/** Callers supply failed attempts of just one watch, newest first, through the selected day. */
export function compareFailureEvidence(runs: PipelineRun[], reports: Map<number, FailureLookup>, day: number) {
  const groups = new Map<string, Match>()
  let checked = 0, withoutMessage = 0
  for (const run of runs) {
    const report = reports.get(run.id)
    if (!report?.details) continue
    checked++
    const seen = new Set<string>()
    for (const detail of report.details) {
      const location = normalize(detail.location)
      for (const raw of detail.messages) {
        const message = normalize(raw)
        const diagnostic = message.replace(/^(?:(?:##\[error\]|error:)\s*)+/i, '')
        if (!location || !diagnostic || bareFailure.test(diagnostic) || exitCode.test(diagnostic)) continue
        const key = JSON.stringify([location, message])
        if (seen.has(key)) continue
        seen.add(key)
        const group = groups.get(key)
        if (group) group.runs.push(run)
        else groups.set(key, { location, message, runs: [run] })
      }
    }
    if (!seen.size) withoutMessage++
  }
  const matches = [...groups.values()].filter((group) => group.runs.length > 1 && group.runs.some((run) => startOfLocalDay(run.finished) === day))
  return { matches, checked, withoutMessage }
}
