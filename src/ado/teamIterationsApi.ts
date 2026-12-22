import type { TeamProfile } from '../appSettings'
import type { AdoRequestClient } from './httpClient'
import type { CurrentIterationInfo, IterationInfo, IterationTimeFrame, IterationWindowInfo, TeamIterationOption } from './types'
import { parseIsoDate } from './adoShared'

type RawIteration = {
  id?: string
  name?: string
  path?: string
  attributes?: {
    startDate?: string
    finishDate?: string
    timeFrame?: string
  }
}

type TeamIterationsResponse = {
  values?: RawIteration[]
  value?: RawIteration[]
}

type TeamReferenceResponse = {
  id?: string
}

export function resolveIterationOwnerTeamName(team: Pick<TeamProfile, 'teamName' | 'iterationPath'>): string {
  const trimmedIterationPath = team.iterationPath.trim()
  if (!trimmedIterationPath) {
    return team.teamName
  }

  const segments = trimmedIterationPath.split('\\').filter(Boolean)
  const iterationOwnerTeamName = segments[segments.length - 1]?.trim()
  return iterationOwnerTeamName || team.teamName
}

export function sprintCapacityUrl(
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  iteration: Pick<TeamIterationOption, 'path'>,
): string {
  const path = [resolveIterationOwnerTeamName(team), ...iteration.path.split('\\')].map(encodeURIComponent).join('/')
  return `https://dev.azure.com/${encodeURIComponent(team.orgName)}/${encodeURIComponent(team.projectName)}/_sprints/capacity/${path}`
}

function resolveIterationName(iteration: { name?: string; path?: string } | undefined): string | null {
  if (!iteration) {
    return null
  }

  const name = iteration.name?.trim()
  if (name) {
    return name
  }

  const path = iteration.path?.trim()
  if (!path) {
    return null
  }

  const segments = path.split('\\').filter(Boolean)
  return segments[segments.length - 1] ?? null
}

function resolveCurrentIterationInfo(iteration: RawIteration | undefined): CurrentIterationInfo | null {
  const name = resolveIterationName(iteration)
  if (!name) {
    return null
  }

  const fullName = iteration?.path?.trim() || name

  const startDate = iteration?.attributes?.startDate?.trim() || undefined
  const finishDate = iteration?.attributes?.finishDate?.trim() || undefined

  const id = iteration?.id?.trim()

  return {
    ...(id ? { id } : {}),
    name,
    fullName,
    startDate,
    finishDate,
  }
}

function resolveNextIterationInfo(
  iterations: RawIteration[],
  currentIteration: CurrentIterationInfo | null,
): IterationInfo | null {
  if (iterations.length === 0) {
    return null
  }

  const currentFullName = currentIteration?.fullName.toLowerCase()
  const currentFinishAt = parseIsoDate(currentIteration?.finishDate)
  const now = Date.now()

  const candidates = iterations
    .map((iteration) => resolveCurrentIterationInfo(iteration))
    .filter((iteration): iteration is IterationInfo => Boolean(iteration))
    .filter((iteration) => iteration.fullName.toLowerCase() !== currentFullName)
    .map((iteration) => ({
      iteration,
      startAt: parseIsoDate(iteration.startDate),
    }))
    .filter((entry) => entry.startAt !== null)

  if (candidates.length === 0) {
    return null
  }

  const lowerBound = currentFinishAt ?? now
  const futureCandidates = candidates
    .filter((entry) => entry.startAt !== null && entry.startAt > lowerBound)
    .sort((left, right) => (left.startAt ?? 0) - (right.startAt ?? 0))

  if (futureCandidates.length > 0) {
    return futureCandidates[0].iteration
  }

  const upcomingFromNow = candidates
    .filter((entry) => entry.startAt !== null && entry.startAt > now)
    .sort((left, right) => (left.startAt ?? 0) - (right.startAt ?? 0))

  return upcomingFromNow[0]?.iteration ?? null
}

function resolveIterations(response: TeamIterationsResponse): RawIteration[] {
  return response.values ?? response.value ?? []
}

export async function fetchTeamId(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  signal?: AbortSignal,
): Promise<string | null> {
  const iterationOwnerTeamName = resolveIterationOwnerTeamName(team)

  const teamReference = await client.request<TeamReferenceResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/_apis/projects/${encodeURIComponent(team.projectName)}/teams/${encodeURIComponent(iterationOwnerTeamName)}`,
    params: {
      'api-version': '7.1-preview.3',
    },
    signal,
  })

  return teamReference.id?.trim() || null
}

export async function fetchIterationWindowInfo(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  signal?: AbortSignal,
): Promise<IterationWindowInfo> {
  const teamId = await fetchTeamId(client, team, signal)
  if (!teamId) {
    return { current: null, next: null }
  }

  const [currentResponse, allResponse] = await Promise.all([
    client.request<TeamIterationsResponse>({
      method: 'GET',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/${encodeURIComponent(teamId)}/_apis/work/teamsettings/iterations`,
      params: {
        '$timeframe': 'current',
        'api-version': '7.1',
      },
      signal,
    }),
    client.request<TeamIterationsResponse>({
      method: 'GET',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/${encodeURIComponent(teamId)}/_apis/work/teamsettings/iterations`,
      params: {
        'api-version': '7.1',
      },
      signal,
    }),
  ])

  const current = resolveCurrentIterationInfo(resolveIterations(currentResponse)[0])
  const next = resolveNextIterationInfo(resolveIterations(allResponse), current)

  return {
    current,
    next,
  }
}

function normalizeTimeFrame(value: string | undefined): IterationTimeFrame {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'current') {
    return 'current'
  }
  if (normalized === 'past') {
    return 'past'
  }
  return 'future'
}

/**
 * Returns all iterations registered for the team, in chronological order (as ADO returns them,
 * with the dateless backlog iteration last). Each entry includes its timeFrame so callers can
 * identify the current sprint without date math.
 */
export async function fetchTeamIterations(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  signal?: AbortSignal,
): Promise<TeamIterationOption[]> {
  const teamId = await fetchTeamId(client, team, signal)
  if (!teamId) {
    return []
  }

  const response = await client.request<TeamIterationsResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/${encodeURIComponent(teamId)}/_apis/work/teamsettings/iterations`,
    params: {
      'api-version': '7.1',
    },
    signal,
  })

  return resolveIterations(response).flatMap((iteration) => {
    const name = resolveIterationName(iteration)
    const path = iteration.path?.trim()
    if (!name || !path) {
      return []
    }

    const id = iteration.id?.trim()

    return [{
      ...(id ? { id } : {}),
      name,
      path,
      timeFrame: normalizeTimeFrame(iteration.attributes?.timeFrame),
      startDate: iteration.attributes?.startDate?.trim() || undefined,
      finishDate: iteration.attributes?.finishDate?.trim() || undefined,
    }]
  })
}
