import type { AdoRequestClient, AdoRequestOptions } from './httpClient'

export async function* historyPages<T>(client: AdoRequestClient, options: AdoRequestOptions, label: string) {
  let continuationToken: string | null = null
  const visited = new Set<string>()
  do {
    const page: { data: { value: T[] }; continuationToken: string | null } = await client.requestPage<{ value: T[] }>({
      ...options, params: { ...options.params, continuationToken: continuationToken ?? undefined },
    })
    yield { items: page.data.value, hasMore: Boolean(page.continuationToken) }
    continuationToken = page.continuationToken
    if (continuationToken && visited.has(continuationToken)) {
      throw new Error(`Azure DevOps repeated the ${label} history continuation token.`)
    }
    if (continuationToken) visited.add(continuationToken)
  } while (continuationToken)
}
