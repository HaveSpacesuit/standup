import type { AdoRequestClient } from './httpClient'
import type { IdentityRef } from './identity'

export type CurrentUser = IdentityRef & { id?: string }

type ConnectionDataResponse = {
  authenticatedUser?: {
    id?: string
    providerDisplayName?: string
    customDisplayName?: string
    properties?: { Account?: { $value?: string } }
  }
}

function clean(value: string | undefined): string | undefined {
  return value?.trim() || undefined
}

/** The signed-in user, as the work item AssignedTo field names them: a display name and a sign-in name. */
export async function fetchCurrentUser(
  client: AdoRequestClient,
  orgName: string,
  signal?: AbortSignal,
): Promise<CurrentUser | null> {
  const response = await client.request<ConnectionDataResponse>({
    method: 'GET',
    orgName,
    path: '/_apis/connectionData',
    params: { 'api-version': '7.1-preview.1', connectOptions: 1 },
    signal,
  })
  const user = response.authenticatedUser
  if (!user) {
    return null
  }

  const id = clean(user.id)
  const displayName = clean(user.customDisplayName) ?? clean(user.providerDisplayName)
  const uniqueName = clean(user.properties?.Account?.$value)
  return id || displayName || uniqueName ? { id, displayName, uniqueName } : null
}
