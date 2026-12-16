import { getPatSessionSignal, QUICK_ASSIGN_PAT_FIX } from '../adoAuth'

export type QueryValue = string | number | boolean | undefined

export type QueryParams = Record<string, QueryValue>

export type QueryMethod = 'GET' | 'POST' | 'PATCH'

export type AdoRequestOptions = {
  method?: QueryMethod
  orgName: string
  path: string
  params?: QueryParams
  body?: unknown
  contentType?: 'application/json' | 'application/json-patch+json'
  signal?: AbortSignal
  host?: 'dev.azure.com' | 'vssps.dev.azure.com' | 'vsrm.dev.azure.com' | 'vstmr.dev.azure.com'
}

export interface AdoRequestClient {
  request<T>(options: AdoRequestOptions): Promise<T>
  requestPage<T>(options: AdoRequestOptions): Promise<{ data: T; continuationToken: string | null }>
}

export const ADO_AUTH_ERROR_MESSAGE =
  'Azure DevOps rejected the personal access token. It is likely expired, revoked, or missing the required scopes. Open Settings to enter a new PAT.'

/** What a failed write was doing, which words its explanation. */
export type AdoWriteAction = 'edit' | 'assignment' | 'daysOff' | 'requeue' | 'publish' | 'complete' | 'comment'

/** Pull request writes, which need the Code scope rather than Work Items. */
const CODE_WRITES: Partial<Record<AdoWriteAction, { task: string; permission: string }>> = {
  requeue: { task: 'queue a validation', permission: 'permission to queue builds' },
  publish: { task: 'publish a draft', permission: 'permission to contribute to pull requests' },
  complete: { task: 'complete a pull request', permission: 'permission to contribute to the target branch' },
  comment: { task: 'comment on a pull request', permission: 'permission to contribute to pull requests' },
}

function writeErrorMessage(status: number, action: AdoWriteAction): string {
  const [noun, feature, nothing] = action === 'assignment'
    ? ['assignment', 'Quick assign', 'Nothing was assigned.']
    : action === 'requeue'
      ? ['validation', 'Queue validation', 'No validation was queued.']
      : action === 'publish'
        ? ['publish request', 'Publish', 'The draft was not published.']
        : action === 'complete'
          ? ['completion', 'Complete', 'The PR was not completed.']
          : action === 'daysOff'
            ? ['days off', 'Editing sprint days off', 'No days off were changed.']
            : action === 'comment'
            ? ['comment', 'Mentioning a reviewer', 'No comment was posted.']
            : ['change', 'Editing work items', 'Nothing was changed.']
  const codeWrite = CODE_WRITES[action]
  // Writes follow a successful read with the same PAT, so a 401 here almost always means missing write scope, not expiry.
  if (status === 401) {
    if (codeWrite) {
      return `Azure DevOps rejected the ${noun} (HTTP 401). The PAT needs Code (Read & write) to ${codeWrite.task}. Edit the PAT scope in Azure DevOps and try again. ${nothing}`
    }
    return `Azure DevOps rejected the ${noun} (HTTP 401). Your PAT can read work items but is most likely missing the Work Items (Read & write) scope. ${QUICK_ASSIGN_PAT_FIX} ${nothing}`
  }
  if (status === 403) {
    if (codeWrite) {
      return `Azure DevOps denied the ${noun} (HTTP 403). ${feature} needs the Code (Read & write) PAT scope and ${codeWrite.permission}. ${nothing}`
    }
    const permission = action === 'daysOff'
      ? 'permission to edit this team or member’s sprint capacity'
      : 'permission to edit this work item'
    return `Azure DevOps denied the ${noun} (HTTP 403). ${feature} needs the Work Items (Read & write) PAT scope and ${permission}. ${QUICK_ASSIGN_PAT_FIX} ${nothing}`
  }
  if (action === 'complete') {
    return `Azure DevOps refused the completion (HTTP ${status}). A newer push, a merge conflict, or a branch policy may be blocking it. Refresh before trying again, or complete it in Azure DevOps. ${nothing}`
  }
  return `Azure DevOps could not save the ${noun} (HTTP ${status}). Refresh before trying again.`
}

export class AdoWriteError extends Error {
  readonly status: number
  readonly action: AdoWriteAction

  constructor(status: number, action: AdoWriteAction = 'edit') {
    super(writeErrorMessage(status, action))
    this.name = 'AdoWriteError'
    this.status = status
    this.action = action
  }

  get accessDenied(): boolean {
    return this.status === 401 || this.status === 403
  }

  /** The same failure, explained in terms of what the caller was doing. */
  as(action: AdoWriteAction): AdoWriteError {
    return action === this.action ? this : new AdoWriteError(this.status, action)
  }
}

export class AdoAuthError extends Error {
  readonly status?: number
  readonly host?: AdoRequestOptions['host']

  constructor(status?: number, host?: AdoRequestOptions['host']) {
    super(ADO_AUTH_ERROR_MESSAGE)
    this.name = 'AdoAuthError'
    this.status = status
    this.host = host
  }
}

export class AdoHttpClient implements AdoRequestClient {
  private readonly pat: string
  private readonly defaultApiVersion: string
  private readonly patSessionSignal = getPatSessionSignal()

  constructor(pat: string, defaultApiVersion = '7.1') {
    this.pat = pat
    this.defaultApiVersion = defaultApiVersion
  }

  async request<T>(options: AdoRequestOptions): Promise<T> {
    return (await this.requestPage<T>(options)).data
  }

  async requestPage<T>(options: AdoRequestOptions): Promise<{ data: T; continuationToken: string | null }> {
    const signal = this.createSignal(options.signal)
    const { url, host } = this.buildUrl(options)

    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Authorization: this.authorization(),
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': options.contentType ?? 'application/json' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal,
    })

    signal.throwIfAborted()
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''

    if (options.method === 'PATCH' && !response.ok) {
      throw new AdoWriteError(response.status)
    }

    if (response.status === 401 || response.status === 403 || response.status === 203) {
      throw new AdoAuthError(response.status, host)
    }

    if (!response.ok) {
      throw new Error(`Azure DevOps query failed (HTTP ${response.status}). Try refreshing.`)
    }

    // ADO answers unauthenticated requests with a sign-in page instead of an API error.
    if (!contentType.includes('application/json')) {
      throw new AdoAuthError()
    }

    const data = (await response.json()) as T
    signal.throwIfAborted()

    return {
      data,
      continuationToken: response.headers.get('x-ms-continuationtoken'),
    }
  }

  /**
   * Downloads a file, such as a screenshot pasted into a work item, for the page to show from memory. The path is always
   * under the organization on `dev.azure.com`, so the token never goes anywhere else.
   */
  async requestBlob(options: Omit<AdoRequestOptions, 'method' | 'body'> & { maxBytes: number }): Promise<Blob> {
    const signal = this.createSignal(options.signal)
    const { url, host } = this.buildUrl(options)
    const response = await fetch(url, { method: 'GET', headers: { Authorization: this.authorization(), Accept: '*/*' }, signal })

    signal.throwIfAborted()
    if (response.status === 401 || response.status === 403 || response.status === 203) {
      throw new AdoAuthError(response.status, host)
    }
    if (!response.ok) {
      throw new Error(`Azure DevOps attachment request failed (HTTP ${response.status}).`)
    }
    if ((response.headers.get('content-type') ?? '').toLowerCase().includes('text/html')) {
      throw new AdoAuthError()
    }
    if (Number(response.headers.get('content-length')) > options.maxBytes) {
      void response.body?.cancel().catch(() => undefined)
      throw new Error('The attachment is too large to show here.')
    }

    const blob = await response.blob()
    signal.throwIfAborted()
    if (blob.size > options.maxBytes) throw new Error('The attachment is too large to show here.')
    return blob
  }

  private createSignal(signal: AbortSignal | undefined): AbortSignal {
    const combined = signal ? AbortSignal.any([this.patSessionSignal, signal]) : this.patSessionSignal
    combined.throwIfAborted()
    return combined
  }

  private authorization(): string {
    return `Basic ${btoa(`:${this.pat}`)}`
  }

  private buildUrl(options: Pick<AdoRequestOptions, 'host' | 'orgName' | 'path' | 'params'>): { url: URL; host: NonNullable<AdoRequestOptions['host']> } {
    const host = options.host ?? 'dev.azure.com'
    const url = new URL(`https://${host}/${encodeURIComponent(options.orgName)}${options.path}`)
    const params = options.params ?? {}

    if (!params['api-version']) {
      params['api-version'] = this.defaultApiVersion
    }

    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value))
      }
    }
    return { url, host }
  }
}
