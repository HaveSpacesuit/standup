import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import type { TeamPullRequest, TeamPullRequestInboxResult } from '../src/ado/teamPullRequestInboxApi.ts'

const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/#pull-requests' })
const { document } = dom.window
Object.assign(globalThis, {
  window: dom.window, document, Document: dom.window.Document, HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node, ShadowRoot: dom.window.ShadowRoot, MutationObserver: dom.window.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
})
const localStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: dom.window.localStorage })
after(() => localStorageDescriptor
  ? Object.defineProperty(globalThis, 'localStorage', localStorageDescriptor)
  : Reflect.deleteProperty(globalThis, 'localStorage'))
const { createRoot } = await import('react-dom/client')
const server = await createServer({
  configFile: false, server: { middlewareMode: true, ws: false }, ssr: { noExternal: [/^@stratakit\//] },
})
after(async () => { await server.close(); dom.window.close() })
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { PullRequestsPage } = await server.ssrLoadModule('/src/features/standup/pages/PullRequestsPage.tsx')

function inbox(version: number): TeamPullRequestInboxResult {
  return {
    teamId: 'team-id', currentUserId: 'me', currentUserUnavailable: false, groupMembershipUnavailable: false, syncedAt: Date.now(),
    items: ['me', 'colleague'].map((author, index) => {
      const id = index + 1
      const title = `${author} change ${version}`
      const url = `https://example.test/pr/${id}`
      return {
        id, title, url, author: { id: author }, repositoryName: 'repo', isDraft: false,
        linkedWorkItems: id === 1 ? [
          { id: 42, title: 'Associated story', workItemType: 'Bug', workItemIconUrl: '/bug.svg' },
          { id: 43, title: 'Fallback linked item', workItemType: 'User Story' },
        ] : [],
        workItemsUnavailable: false, reviewers: [{ id: 'me', isContainer: false, vote: 0 }],
        ...(id === 1 ? { latestActivity: { kind: 'pushed' as const, at: new Date(Date.now() - 2 * 3_600_000).toISOString(), actorName: 'Me' } } : {}),
        summary: { id, title, url, checks: id === 1
          ? {
              state: 'passing', total: 1, passing: 1, pending: 0, failing: 0, failingNames: [],
              checks: [{ name: 'CI', state: 'passing', optional: false, expired: true, source: 'build', evaluationId: 'evaluation-1', buildId: 7 }],
            }
          : { state: 'none', total: 0, passing: 0, pending: 0, failing: 0, failingNames: [], checks: [] } },
      }
    }),
  }
}

test('all PR views replace their data with skeletons until each inbox request settles', async (t) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  const loads: PromiseWithResolvers<TeamPullRequestInboxResult>[] = []
  const props = {
    queryEngine: { getTeamPullRequestInbox: () => {
      const load = Promise.withResolvers<TeamPullRequestInboxResult>()
      loads.push(load)
      return load.promise
    } },
    autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false,
    teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
    selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef: { current: null },
  }
  const render = (patConfigured: boolean) => act(async () => root.render(createElement(Root, null,
    createElement(PullRequestsPage, { ...props, patConfigured }))))
  const click = (button: HTMLButtonElement) => act(async () => button.click())
  const refresh = () => host.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')!
  const viewButtons = () => [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Pull request view"] button')]
  const shown = () => host.querySelector('section:not([hidden])')!
  const assertLoading = (view: string) => {
    assert.equal(shown().getAttribute('aria-label'), view)
    assert.equal(shown().getAttribute('aria-busy'), 'true')
    assert.ok(shown().querySelector('[aria-hidden="true"] .MuiSkeleton-root'))
    for (const previousContent of host.querySelectorAll('table, article[aria-label="Queue snapshot"]')) {
      assert.ok(previousContent.closest('[hidden]'), 'previous results must not be visible during refresh')
    }
    assert.equal(host.querySelector('[data-attention-facet]'), null)
    assert.equal(refresh().disabled, true)
  }

  await render(false)
  assert.equal(loads.length, 0)
  assert.match(shown().textContent!, /Add an Azure DevOps PAT/)
  await render(true)
  assertLoading('Team PRs')
  await act(async () => loads[0].resolve(inbox(0)))
  const firstTitleCell = shown().querySelector('tbody th')!
  const prMetadata = firstTitleCell.querySelector('[data-pr-metadata]')!
  const linkedItemsRow = firstTitleCell.querySelector('[data-linked-work-items]')!
  assert.ok(prMetadata.textContent?.includes('PR 1 · repo'))
  assert.ok([...firstTitleCell.children].indexOf(prMetadata) < [...firstTitleCell.children].indexOf(linkedItemsRow))
  assert.deepEqual([...linkedItemsRow.querySelectorAll<HTMLAnchorElement>('a')].map((link) => link.textContent), [
    '42 Associated story',
    'User Story 43 Fallback linked item',
  ])
  assert.ok(linkedItemsRow.querySelector('[role="img"][aria-label="Bug"]'))
  assert.deepEqual([...linkedItemsRow.querySelectorAll<HTMLAnchorElement>('a')].map((link) => [link.target, link.rel]), [
    ['_blank', 'noopener noreferrer'],
    ['_blank', 'noopener noreferrer'],
  ])
  assert.equal(shown().querySelectorAll('tbody tr')[1].querySelector('[data-linked-work-items]'), null)
  const activityLines = [...shown().querySelectorAll('[data-pr-activity]')]
  assert.deepEqual(activityLines.map((line) => line.querySelector('time')?.textContent ?? line.textContent), [
    'Pushed 2h ago',
    'Latest activity: No activity yet',
  ])
  assert.match(activityLines[0].textContent!, /^Latest activity: Pushed 2h ago\. Me pushed · \S/)
  const queueButton = shown().querySelector<HTMLButtonElement>('button[aria-label="Queue validation for PR 1: CI"]')!
  assert.equal(queueButton.textContent, 'Queue validation')
  assert.ok(queueButton.classList.contains('MuiButton-text'), 'the queue action is a borderless button, not a link')
  assert.ok(queueButton.querySelector('.MuiButton-startIcon svg'))
  assert.equal(
    host.querySelector('[data-attention-facet="first-review"] [aria-pressed]')?.getAttribute('aria-label'),
    'Waiting for first review, 2 pull requests',
  )

  for (const [index, label] of ['Team PRs', 'My PRs', 'To review'].entries()) {
    await click(viewButtons()[index])
    assert.equal(shown().getAttribute('aria-label'), label)
    assert.ok(shown().querySelector('table'))
    await click(refresh())
    assertLoading(label)
    await act(async () => loads[index + 1].resolve(inbox(index + 1)))
    assert.equal(refresh().disabled, false)
    const titles = [...shown().querySelectorAll('tbody th > a')].map((link) => link.textContent)
    const authors = index === 0 ? ['me', 'colleague'] : [index === 1 ? 'me' : 'colleague']
    assert.deepEqual(titles, authors.map((author) => `${author} change ${index + 1}`))
  }

  await click(refresh())
  await act(async () => loads.at(-1)!.reject(new Error('Refresh failed')))
  assert.match(shown().querySelector('[role="alert"]')!.textContent!, /Refresh failed/)
  await click(shown().querySelector<HTMLButtonElement>('[role="alert"] button')!)
  assertLoading('To review')
  await act(async () => loads.at(-1)!.resolve({ ...inbox(5), items: [] }))
  assert.match(shown().textContent!, /No active pull requests assigned to you are waiting on your approval/)
  assert.equal(shown().querySelector('[role="alert"], table'), null)
})

for (const [viewIndex, view] of ['Team PRs', 'My PRs', 'To review'].entries()) {
  test(`${view} reloads one PR in place without fetching or marking other rows busy`, async (t) => {
    localStorage.clear()
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    t.after(async () => { await act(async () => root.unmount()); host.remove() })
    const data = inbox(0)
    data.items = data.items.map((pr) => ({
      ...pr, author: { id: viewIndex === 1 ? 'me' : 'colleague' }, repositoryId: `repo-${pr.id}`,
    }))
    // PR IDs can repeat across repositories; only the chosen repository's row should change.
    data.items[1] = { ...data.items[1], id: data.items[0].id }
    let loads = 0
    const reloads: Array<{ pr: TeamPullRequest; context: unknown; done: PromiseWithResolvers<TeamPullRequest | null> }> = []
    await act(async () => root.render(createElement(Root, null, createElement(PullRequestsPage, {
      queryEngine: {
        getTeamPullRequestInbox: async () => { loads++; return data },
        reloadTeamPullRequest: (_team: unknown, pr: TeamPullRequest, context: unknown) => {
          const done = Promise.withResolvers<TeamPullRequest | null>()
          reloads.push({ pr, context, done })
          return done.promise
        },
      },
      autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false, patConfigured: true,
      teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
      selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef: { current: null },
    }))))
    await act(async () => host.querySelectorAll<HTMLButtonElement>('[aria-label="Pull request view"] button')[viewIndex].click())
    const rows = [...host.querySelectorAll('tbody tr')]
    assert.equal(rows.length, 2)
    const otherContent = rows[1].innerHTML
    const reload = rows[0].querySelector<HTMLButtonElement>('button[aria-label="Reload PR 1 from Azure DevOps"]')!
    await act(async () => reload.click())
    assert.equal(reload.disabled, true)
    assert.equal(reload.getAttribute('aria-busy'), 'true')
    assert.equal(rows[0].getAttribute('aria-busy'), 'true')
    assert.ok(rows[0].querySelector('[role="progressbar"][aria-label="Updating PR 1"]'))
    assert.equal(rows[1].innerHTML, otherContent, 'the other row is unchanged, including busy state')
    assert.equal(host.querySelector('section:not([hidden]) .MuiSkeleton-root'), null)
    await act(async () => reload.click())
    assert.equal(reloads.length, 1, 'repeated clicks while busy do not start another reload')
    assert.equal(reloads[0].pr.repositoryId, 'repo-1')
    assert.deepEqual(reloads[0].context, { teamId: 'team-id', currentUserId: 'me' })
    await act(async () => reloads[0].done.resolve({
      ...data.items[0], title: 'Updated PR', linkedWorkItems: [{ id: 99, title: 'New linked work' }],
      summary: { ...data.items[0].summary, checks: {
        state: 'failing', total: 1, passing: 0, pending: 0, failing: 1, failingNames: ['Refreshed check'],
        checks: [{ name: 'Refreshed check', state: 'failing', optional: false }],
      } },
    }))
    assert.equal(host.querySelector('tbody tr') === rows[0], true, 'the selected row stays mounted')
    assert.equal(rows[0].querySelector('th > a')?.textContent, 'Updated PR')
    assert.match(rows[0].textContent!, /New linked work/)
    assert.match(rows[0].textContent!, /Refreshed check/)
    assert.equal(reload.disabled, false)
    assert.equal(rows[0].getAttribute('aria-busy'), null)
    assert.equal(rows[1].innerHTML, otherContent)
    assert.equal(loads, 1, 'no inbox refresh is requested')
  })
}

test('a failed manual PR reload leaves every row intact, offers retry, and removes only a PR no longer listed', async (t) => {
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  let loads = 0
  const reloads: PromiseWithResolvers<TeamPullRequest | null>[] = []
  await act(async () => root.render(createElement(Root, null, createElement(PullRequestsPage, {
    queryEngine: {
      getTeamPullRequestInbox: async () => { loads++; return inbox(0) },
      reloadTeamPullRequest: () => {
        const done = Promise.withResolvers<TeamPullRequest | null>()
        reloads.push(done)
        return done.promise
      },
    },
    autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false, patConfigured: true,
    teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
    selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef: { current: null },
  }))))
  const [first, other] = [...host.querySelectorAll('tbody tr')]
  const otherContent = other.innerHTML
  const reload = first.querySelector<HTMLButtonElement>('button[aria-label="Reload PR 1 from Azure DevOps"]')!
  await act(async () => reload.click())
  await act(async () => reloads[0].reject(new Error('PR reload denied')))
  assert.match(first.querySelector('[role="alert"]')!.textContent!, /PR reload denied/)
  assert.equal(first.querySelector('th > a')?.textContent, 'me change 0')
  assert.equal(first.getAttribute('aria-busy'), null)
  assert.equal(reload.disabled, false)
  assert.equal(other.innerHTML, otherContent)
  assert.equal(loads, 1, 'failure does not trigger a full refresh')
  await act(async () => reload.click())
  assert.equal(first.querySelector('[role="alert"]'), null, 'retry clears the previous error')
  await act(async () => reloads[1].resolve(null))
  assert.equal(host.querySelectorAll('tbody tr').length, 1)
  assert.equal(host.querySelector('tbody tr') === other, true)
  assert.equal(other.innerHTML, otherContent)
  assert.equal(loads, 1)
})

// React tracks an input's value, so typing has to go through the native setter for the change to be noticed.
const setNativeValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!

test('the quick filter narrows rows and Needs attention counts in every view but leaves the snapshot whole', async (t) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  const quickFilterInputRef = { current: null as HTMLInputElement | null }
  await act(async () => root.render(createElement(Root, null, createElement(PullRequestsPage, {
    queryEngine: { getTeamPullRequestInbox: async () => inbox(0) },
    autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false, patConfigured: true,
    teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
    selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef,
  }))))
  const filter = host.querySelector<HTMLInputElement>('input[aria-label="Quick filter pull requests"]')!
  const typeFilter = (text: string) => act(async () => {
    setNativeValue.call(filter, text)
    filter.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  const count = () => host.querySelector('header [aria-live="polite"]')!.textContent
  const shown = () => host.querySelector('section:not([hidden])')!
  const titles = () => [...shown().querySelectorAll('tbody th > a')].map((link) => link.textContent)
  const firstReview = () => host.querySelector('[data-attention-facet="first-review"] [aria-pressed]')?.getAttribute('aria-label')
  const snapshot = () => shown().querySelector('article[aria-label="Queue snapshot"]')!.textContent

  assert.equal(quickFilterInputRef.current, filter, 'the "/" shortcut focuses this field through the ref')
  assert.equal(count(), '', 'no count is announced before filtering')
  const wholeSnapshot = snapshot()
  await typeFilter('Colleague')
  assert.deepEqual(titles(), ['colleague change 0'])
  assert.equal(count(), '1 of 2 PRs')
  assert.equal(firstReview(), 'Waiting for first review, 1 pull request')
  assert.equal(snapshot(), wholeSnapshot)

  await act(async () => host.querySelectorAll<HTMLButtonElement>('[aria-label="Pull request view"] button')[1].click())
  assert.equal(shown().getAttribute('aria-label'), 'My PRs')
  assert.equal(filter.value, 'Colleague')
  assert.equal(count(), '0 of 1 PR')
  assert.equal(shown().querySelector('[role="status"]')?.textContent, 'No pull requests match the quick filter. Clear it to see My PRs.')
  assert.equal(shown().querySelector('table'), null)

  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Clear quick filter"]')!.click())
  assert.equal(filter.value, '')
  assert.deepEqual(titles(), ['me change 0'])
  assert.equal(count(), '')
  assert.equal(shown().querySelector('[role="status"]'), null)
})

test('my drafts show only in My PRs, marked Draft, and Publish confirms before reloading only its row', async (t) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  let published = false
  let loads = 0
  const publishCalls: Array<[string, number]> = []
  const reloads: Array<{ call: [string, number, unknown]; done: PromiseWithResolvers<unknown> }> = []
  const withDraft = (): TeamPullRequestInboxResult => {
    const data = inbox(0)
    const [mine] = data.items
    const url = 'https://example.test/pr/3'
    const draft = {
      ...mine, id: 3, title: 'me draft', url, isDraft: !published, reviewers: [], outsideReviewQueue: true,
      linkedWorkItems: [], latestActivity: undefined, summary: { ...mine.summary, id: 3, title: 'me draft', url },
    }
    return { ...data, items: [...data.items, draft] }
  }
  await act(async () => root.render(createElement(Root, null, createElement(PullRequestsPage, {
    queryEngine: {
      getTeamPullRequestInbox: async () => {
        loads++
        return withDraft()
      },
      publishDraftPullRequest: async (team: { id: string }, pr: { id: number }) => {
        publishCalls.push([team.id, pr.id])
        if (publishCalls.length === 1) throw new Error('Publish denied')
        published = true
      },
      reloadTeamPullRequest: (team: { id: string }, pr: { id: number }, ids: unknown) => {
        const done = Promise.withResolvers<unknown>()
        reloads.push({ call: [team.id, pr.id, ids], done })
        return done.promise
      },
    },
    autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false, patConfigured: true,
    teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
    selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef: { current: null },
  }))))
  const shown = () => host.querySelector('section:not([hidden])')!
  const titles = () => [...shown().querySelectorAll('tbody th > a')].map((link) => link.textContent)
  const draftRow = () => [...shown().querySelectorAll('tbody tr')].find((row) => row.querySelector('th > a')?.textContent === 'me draft')!
  const publishButton = () => draftRow().querySelector<HTMLButtonElement>('button[aria-label="Publish draft PR 3"]')
  const confirm = async () => {
    const dialog = document.querySelector('[role="dialog"]')!
    assert.match(dialog.textContent!, /Publish draft PR\?/)
    await act(async () => [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Publish')!.click())
    await act(async () => {})
  }

  assert.deepEqual(titles(), ['me change 0', 'colleague change 0'])
  await act(async () => host.querySelectorAll<HTMLButtonElement>('[aria-label="Pull request view"] button')[1].click())
  assert.deepEqual(titles(), ['me change 0', 'me draft'])
  assert.equal(draftRow().querySelector('th [data-pr-draft]')?.textContent, 'Draft')
  assert.equal(draftRow().querySelector('[data-pr-metadata]')?.textContent, 'PR 3 · repo')
  assert.equal(shown().querySelectorAll('[data-pr-draft]').length, 1)
  assert.match(draftRow().textContent!, /Publish draft/)
  assert.equal(publishButton()?.textContent, 'Publish')
  assert.ok(publishButton()!.classList.contains('MuiButton-text'))
  assert.ok(draftRow().querySelector('button[aria-label="Queue validation for PR 3: CI"]'), 'an expired draft can still queue validation')
  assert.equal(host.querySelector('[data-attention-facet="no-reviewers"] [aria-pressed]')?.getAttribute('aria-label'), 'No reviewers, 0 pull requests')

  await act(async () => publishButton()!.click())
  await confirm()
  assert.deepEqual(publishCalls, [['t', 3]])
  assert.match(document.querySelector('[role="dialog"] [role="alert"]')!.textContent!, /Publish denied/)
  assert.equal(loads, 1, 'a failed publish keeps the dialog open without reloading')
  assert.equal(reloads.length, 0)

  await confirm()
  assert.deepEqual(publishCalls, [['t', 3], ['t', 3]])
  assert.equal(document.querySelector('[role="dialog"]'), null, 'the dialog closes without waiting for the row to reload')
  assert.deepEqual(reloads.map(({ call }) => call), [['t', 3, { teamId: 'team-id', currentUserId: 'me' }]])
  assert.equal(loads, 1, 'publishing reloads only its row')
  assert.equal(shown().getAttribute('aria-busy'), null)
  assert.equal(shown().querySelector('.MuiSkeleton-root'), null)
  assert.equal(draftRow().getAttribute('aria-busy'), 'true')
  assert.ok(draftRow().querySelector('[role="progressbar"][aria-label="Updating PR 3"]'))
  assert.equal(draftRow().querySelector('[role="status"]')?.textContent, '· Published')
  const otherRow = shown().querySelector('tbody tr')!
  assert.equal(otherRow.getAttribute('aria-busy'), null)
  assert.equal(otherRow.querySelector('[role="progressbar"]'), null)

  await act(async () => reloads[0].done.resolve(withDraft().items[2]))
  assert.equal(loads, 1)
  assert.deepEqual(titles(), ['me change 0', 'me draft'])
  assert.equal(draftRow().getAttribute('aria-busy'), null)
  assert.equal(draftRow().querySelector('[role="progressbar"]'), null)
  assert.equal(draftRow().querySelector('[data-pr-draft]'), null)
  assert.equal(draftRow().querySelector('[role="status"]'), null)
  assert.equal(publishButton(), null)
})

test('queueing an expired validation reloads only that PR\'s row', async (t) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  let loads = 0
  const requeues: Array<[string, number, string]> = []
  const reloads: Array<{ call: [string, number, unknown]; done: PromiseWithResolvers<unknown> }> = []
  await act(async () => root.render(createElement(Root, null, createElement(PullRequestsPage, {
    queryEngine: {
      getTeamPullRequestInbox: async () => {
        loads++
        return inbox(0)
      },
      requeueExpiredPullRequestBuild: async (team: { id: string }, pr: { id: number }, evaluationId: string) => {
        requeues.push([team.id, pr.id, evaluationId])
      },
      reloadTeamPullRequest: (team: { id: string }, pr: { id: number }, ids: unknown) => {
        const done = Promise.withResolvers<unknown>()
        reloads.push({ call: [team.id, pr.id, ids], done })
        return done.promise
      },
    },
    autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false, patConfigured: true,
    teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
    selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef: { current: null },
  }))))
  const shown = () => host.querySelector('section:not([hidden])')!
  const rows = () => [...shown().querySelectorAll('tbody tr')]
  const titles = () => rows().map((row) => row.querySelector('th > a')?.textContent)
  const queueButton = () => rows()[0].querySelector<HTMLButtonElement>('button[aria-label="Queue validation for PR 1: CI"]')

  await act(async () => queueButton()!.click())
  const dialog = document.querySelector('[role="dialog"]')!
  assert.match(dialog.textContent!, /Queue expired validation\?/)
  await act(async () => [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Queue validation')!.click())
  assert.deepEqual(requeues, [['t', 1, 'evaluation-1']])
  assert.equal(document.querySelector('[role="dialog"]'), null)
  assert.deepEqual(reloads.map(({ call }) => call), [['t', 1, { teamId: 'team-id', currentUserId: 'me' }]])
  assert.equal(loads, 1, 'queueing reloads only its row')
  assert.equal(shown().querySelector('.MuiSkeleton-root'), null)
  assert.equal(rows()[0].getAttribute('aria-busy'), 'true')
  assert.ok(rows()[0].querySelector('[role="progressbar"][aria-label="Updating PR 1"]'))
  assert.equal(queueButton(), null, 'a queued check is not offered again while its row reloads')
  assert.match([...rows()[0].querySelectorAll('[role="status"]')].map((status) => status.textContent).join(), /Queued/)
  assert.equal(rows()[1].getAttribute('aria-busy'), null)
  assert.equal(rows()[1].querySelector('[role="progressbar"]'), null)

  const [mine] = inbox(1).items
  const running = {
    ...mine,
    summary: {
      ...mine.summary,
      checks: {
        state: 'pending', total: 1, passing: 0, pending: 1, failing: 0, failingNames: [],
        checks: [{ name: 'CI', state: 'pending', optional: false, source: 'build', evaluationId: 'evaluation-1', buildId: 8 }],
      },
    },
  }
  await act(async () => reloads[0].done.resolve(running))
  assert.deepEqual(titles(), ['me change 1', 'colleague change 0'])
  assert.equal(loads, 1)
  assert.equal(rows()[0].getAttribute('aria-busy'), null)
  assert.equal(rows()[0].querySelector('[role="progressbar"]'), null)
  assert.equal(queueButton(), null)
})

const readyChecks = {
  state: 'passing', total: 1, passing: 1, pending: 0, failing: 0, failingNames: [],
  checks: [{ name: 'CI', state: 'passing', optional: false, source: 'build' }],
}
const ready = (id: number, author: string, extra: Record<string, unknown> = {}) => {
  const title = `${author} ready ${id}`
  const url = `https://example.test/pr/${id}`
  return {
    id, title, url, author: { id: author }, repositoryName: 'repo', repositoryId: 'repo-id', isDraft: false,
    sourceBranch: `users/${author}/ready-${id}`, targetBranch: 'main', mergeStatus: 'succeeded', lastMergeSourceCommitId: `commit-${id}`,
    linkedWorkItems: [], workItemsUnavailable: false, reviewers: [{ id: 'reviewer', isContainer: false, vote: 10 }],
    summary: { id, title, url, reviewPolicy: { requiredApprovals: 1, state: 'passing' }, approvalCount: 1, checks: readyChecks },
    ...extra,
  }
}
const COMPLETION_OPTIONS_KEY = 'standup:pr-completion-options'
const rememberedCompletionOptions = () => JSON.parse(localStorage.getItem(COMPLETION_OPTIONS_KEY) ?? 'null')

test('only my ready PR that merges cleanly offers Complete, which confirms a merge type before completing and reloading', async (t) => {
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  let loads = 0
  const reloads: number[] = []
  const strategyLoads: Array<{ pr: { repositoryId?: string; targetBranch?: string }; signal: unknown }> = []
  const strategies = Promise.withResolvers<string[]>()
  const completeCalls: Array<[string, number, unknown]> = []
  await act(async () => root.render(createElement(Root, null, createElement(PullRequestsPage, {
    queryEngine: {
      getTeamPullRequestInbox: async () => {
        loads++
        return {
          teamId: 'team-id', currentUserId: 'me', currentUserUnavailable: false, groupMembershipUnavailable: false, syncedAt: Date.now(),
          items: [
            ready(4, 'me', {
              linkedWorkItems: [{ id: 42, title: 'Associated story', workItemType: 'Bug' }],
              completionOptions: { mergeStrategy: 'rebase' },
            }),
            ready(5, 'colleague'),
            ready(6, 'me', { mergeStatus: 'conflicts' }),
          ],
        }
      },
      getAllowedMergeStrategies: (_team: unknown, pr: { repositoryId?: string; targetBranch?: string }, signal: unknown) => {
        strategyLoads.push({ pr, signal })
        return strategies.promise
      },
      completePullRequest: async (team: { id: string }, pr: { id: number }, options: unknown) => {
        completeCalls.push([team.id, pr.id, options])
        if (completeCalls.length === 1) throw new Error('Azure DevOps refused the completion (HTTP 409).')
        return 'queued'
      },
      reloadTeamPullRequest: async (_team: unknown, pr: { id: number }) => {
        reloads.push(pr.id)
        throw new Error('Network error')
      },
    },
    autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false, patConfigured: true,
    teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
    selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef: { current: null },
  }))))
  const shown = () => host.querySelector('section:not([hidden])')!
  const row = (id: number) => [...shown().querySelectorAll('tbody tr')].find((tr) => tr.querySelector('[data-pr-metadata]')?.textContent?.startsWith(`PR ${id} `))!
  const nextStep = (id: number) => [...row(id).querySelectorAll('td')].at(-1)!
  const completeButton = () => row(4).querySelector<HTMLButtonElement>('button[aria-label="Complete PR 4"]')
  const dialog = () => document.querySelector('[role="dialog"]')
  const dialogButton = (text: string) => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === text)!
  const checkbox = (label: string) => [...dialog()!.querySelectorAll('label')].find((option) => option.textContent === label)!.querySelector('input')!

  assert.match(nextStep(4).textContent!, /^Ready to complete/)
  assert.equal(completeButton()?.textContent, 'Complete')
  assert.ok(completeButton()!.classList.contains('MuiButton-text'))
  assert.ok(completeButton()!.querySelector('.MuiButton-startIcon svg'))
  assert.match(nextStep(5).textContent!, /Author · complete in Azure DevOps$/, 'someone else\'s ready PR is left to its author')
  assert.equal(nextStep(5).querySelector('button'), null)
  assert.match(nextStep(6).textContent!, /You · complete in Azure DevOps$/, 'a PR with merge conflicts cannot be completed here')
  assert.equal(nextStep(6).querySelector('button'), null)

  await act(async () => completeButton()!.click())
  assert.match(dialog()!.textContent!, /Complete PR\?Complete PR 4\? Azure DevOps merges users\/me\/ready-4 into main and closes the PR\./)
  assert.equal(dialog()!.querySelector('[role="status"]')?.textContent, 'Loading merge types…')
  assert.equal(dialogButton('Complete').disabled, true)
  assert.equal(document.activeElement, dialogButton('Cancel'), 'merging cannot be undone, so Cancel takes focus')
  assert.deepEqual(strategyLoads.map(({ pr }) => [pr.repositoryId, pr.targetBranch]), [['repo-id', 'main']])
  assert.ok(strategyLoads[0].signal instanceof AbortSignal)

  await act(async () => strategies.resolve(['squash', 'rebase']))
  assert.equal(dialog()!.querySelector('[role="combobox"]')?.textContent, 'Rebase and fast-forward', 'the merge type saved on the PR is preselected')
  assert.match(dialog()!.textContent!, /The target branch's policy limits the merge types\./)
  assert.equal(checkbox('Delete users/me/ready-4 after merging').checked, true)
  assert.equal(checkbox('Complete linked work items after merging').checked, false)
  await act(async () => checkbox('Complete linked work items after merging').click())

  await act(async () => dialogButton('Complete').click())
  assert.match(dialog()!.querySelector('[role="alert"]')!.textContent!, /refused the completion/)
  assert.equal(loads, 1, 'a refused completion keeps the dialog open without reloading')
  assert.equal(rememberedCompletionOptions(), null, 'only a completion Azure DevOps accepts is remembered')

  await act(async () => dialogButton('Complete').click())
  await act(async () => {})
  const options = { mergeStrategy: 'rebase', deleteSourceBranch: true, transitionWorkItems: true }
  assert.deepEqual(completeCalls, [['t', 4, options], ['t', 4, options]])
  assert.deepEqual(rememberedCompletionOptions(), { mergeStrategy: 'rebase', deleteSourceBranch: true }, 'linked work items are not remembered')
  assert.equal(dialog(), null)
  assert.deepEqual(reloads, [4])
  assert.equal(loads, 2, 'when its row cannot be read again, the whole page reloads')
  assert.equal(nextStep(4).querySelector('[role="status"]')?.textContent, '· Completing', 'a queued completion stays active until Azure DevOps merges it')
  assert.equal(completeButton(), null)
})

test('Complete starts from the PR\'s saved options, then the merge type and branch deletion last used in this browser', async (t) => {
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear() })
  let allowed = ['noFastForward', 'squash', 'rebase', 'rebaseMerge']
  const completeCalls: Array<[number, unknown]> = []
  await act(async () => root.render(createElement(Root, null, createElement(PullRequestsPage, {
    queryEngine: {
      getTeamPullRequestInbox: async () => ({
        currentUserId: 'me', currentUserUnavailable: false, groupMembershipUnavailable: false, syncedAt: Date.now(),
        items: [ready(7, 'me'), ready(8, 'me', { completionOptions: { mergeStrategy: 'squash', deleteSourceBranch: true } })],
      }),
      getAllowedMergeStrategies: async () => allowed,
      completePullRequest: async (_team: unknown, pr: { id: number }, options: unknown) => {
        completeCalls.push([pr.id, options])
        return 'completed'
      },
    },
    autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false, patConfigured: true,
    teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
    selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef: { current: null },
  }))))
  const dialog = () => document.querySelector('[role="dialog"]')
  const dialogButton = (text: string) => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === text)!
  const deleteOption = () => [...dialog()!.querySelectorAll('label')].find((option) => option.textContent?.startsWith('Delete '))!.querySelector('input')!
  const choices = () => ({ mergeType: dialog()!.querySelector('[role="combobox"]')?.textContent, deleteChecked: deleteOption().checked })
  const open = (id: number) => act(async () => host.querySelector<HTMLButtonElement>(`section:not([hidden]) button[aria-label="Complete PR ${id}"]`)!.click())
  const cancel = () => act(async () => dialogButton('Cancel').click())

  localStorage.setItem(COMPLETION_OPTIONS_KEY, JSON.stringify({ mergeStrategy: 'fastForward', deleteSourceBranch: 'no' }))
  await open(7)
  assert.deepEqual(choices(), { mergeType: 'Merge (no fast forward)', deleteChecked: true }, 'malformed choices fall back to the defaults')
  await cancel()

  localStorage.setItem(COMPLETION_OPTIONS_KEY, JSON.stringify({ mergeStrategy: 'rebaseMerge', deleteSourceBranch: false }))
  await open(7)
  assert.deepEqual(choices(), { mergeType: 'Semi-linear merge', deleteChecked: false })
  await cancel()
  await open(8)
  assert.deepEqual(choices(), { mergeType: 'Squash commit', deleteChecked: true }, 'options saved on the PR win over the remembered ones')
  await cancel()

  allowed = ['squash']
  await open(7)
  assert.deepEqual(choices(), { mergeType: 'Squash commit', deleteChecked: false }, 'a remembered type the policy rules out falls back')
  await act(async () => deleteOption().click())
  await act(async () => dialogButton('Complete').click())
  assert.deepEqual(completeCalls, [[7, { mergeStrategy: 'squash', deleteSourceBranch: true, transitionWorkItems: false }]])
  assert.deepEqual(
    rememberedCompletionOptions(),
    { mergeStrategy: 'rebaseMerge', deleteSourceBranch: true },
    'a merge type the policy forced does not replace the one last picked',
  )
})

test('each view offers only the chips that can match there, starts To review on Ready for your review, and remembers its own chip', async (t) => {
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  let root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear() })
  const assigned = { reviewers: [{ id: 'me', isContainer: false, vote: 0 }] }
  const page = createElement(Root, null, createElement(PullRequestsPage, {
    queryEngine: {
      getTeamPullRequestInbox: async () => ({
        currentUserId: 'me', currentUserUnavailable: false, groupMembershipUnavailable: false, syncedAt: Date.now(),
        items: [
          ready(11, 'colleague', assigned),
          ready(12, 'colleague', { ...assigned, currentUserFeedback: { openThreadCount: 2, state: 'awaiting-author' } }),
          ready(13, 'me'),
        ],
      }),
    },
    autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false, patConfigured: true,
    teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
    selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef: { current: null },
  }))
  const remount = async () => {
    await act(async () => root.unmount())
    root = createRoot(host)
    await act(async () => root.render(page))
  }
  const chips = () => [...host.querySelectorAll('[data-attention-facet]')]
  const chipKeys = () => chips().map((chip) => chip.getAttribute('data-attention-facet'))
  const pressed = () => chips().find((chip) => chip.querySelector('[aria-pressed="true"]'))?.getAttribute('data-attention-facet') ?? null
  const pick = (key: string) => act(async () => host.querySelector<HTMLElement>(`[data-attention-facet="${key}"]`)!.click())
  const showView = (index: number) =>
    act(async () => host.querySelectorAll<HTMLButtonElement>('[aria-label="Pull request view"] button')[index].click())
  const rows = () => [...host.querySelectorAll('section:not([hidden]) tbody tr')]
  const saved = (view: string) => localStorage.getItem(`standup:pr-attention:${view}`)

  await act(async () => root.render(page))
  assert.deepEqual(chipKeys(), ['validation', 'stale', 'no-reviewers', 'first-review', 'ready-for-you', 'mentioned', 'needs-input'])
  assert.equal(pressed(), null)
  await showView(1)
  assert.deepEqual(chipKeys(), ['validation', 'stale', 'no-reviewers', 'first-review'], 'nobody reviews their own PRs')
  await showView(2)
  assert.deepEqual(chipKeys(), ['validation', 'stale', 'first-review', 'ready-for-you', 'mentioned', 'needs-input'], 'every PR here has you as a reviewer')
  assert.equal(pressed(), 'ready-for-you')
  assert.equal(
    host.querySelector('[data-attention-facet="ready-for-you"] [aria-pressed]')?.getAttribute('aria-label'),
    'Ready for your review, 1 pull request',
  )
  assert.deepEqual(rows().map((row) => [row.querySelector('th > a')?.textContent, row.getAttribute('data-emphasis')]), [
    ['colleague ready 11', 'match'],
    ['colleague ready 12', 'dim'],
  ])
  assert.match(rows()[1].textContent!, /Waiting on author/)
  assert.match(rows()[1].textContent!, /Your 2 open threads/)

  await pick('first-review')
  assert.equal(pressed(), 'first-review')
  assert.equal(saved('ready-for-me'), 'first-review')
  await showView(0)
  assert.equal(pressed(), null, 'each view keeps its own chip')
  await pick('ready-for-you')
  assert.equal(saved('team'), 'ready-for-you')

  await remount()
  assert.equal(pressed(), 'ready-for-you')
  await showView(2)
  assert.equal(pressed(), 'first-review')
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Clear')!.click())
  assert.equal(pressed(), null)
  assert.equal(saved('ready-for-me'), 'none')

  localStorage.setItem('standup:pr-attention:my-pull-requests', 'ready-for-you')
  await remount()
  await showView(2)
  assert.equal(pressed(), null, 'clearing To review\'s chip outlasts its default')
  await showView(1)
  assert.equal(pressed(), null, 'a saved chip the view does not offer is ignored')
})

test('the Wait for more updates toggle mutes any PR the user reviews until it changes, and is remembered', async (t) => {
  localStorage.clear()
  const host = document.createElement('div')
  document.body.append(host)
  let root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove(); localStorage.clear() })
  // A wait saved before any PR could be waited on carries over.
  localStorage.setItem('standup:pr-review-waits', JSON.stringify({ 'repo-id:21': { answeredAt: '2025-03-03T00:00:00.000Z', savedAt: Date.now() } }))
  let updatedAt = '2025-03-03T00:00:00.000Z'
  let lintState = 'failing'
  const reviewer = { reviewers: [{ id: 'me', isContainer: false, vote: 0 }] }
  const page = createElement(Root, null, createElement(PullRequestsPage, {
    queryEngine: {
      getTeamPullRequestInbox: async () => {
        const failing = ready(22, 'colleague')
        return {
          currentUserId: 'me', currentUserUnavailable: false, groupMembershipUnavailable: false, syncedAt: Date.now(),
          items: [
            ready(21, 'colleague', { ...reviewer, currentUserFeedback: { openThreadCount: 1, state: 'updated', updatedAt } }),
            ready(22, 'colleague', {
              ...reviewer,
              currentUserFeedback: { openThreadCount: 0, updatedAt: '2025-03-01T00:00:00.000Z' },
              summary: { ...failing.summary, checks: { ...readyChecks, state: lintState, checks: [{ name: 'Lint', state: lintState, optional: false, source: 'build' }] } },
            }),
          ],
        }
      },
    },
    autoRefresh: { enabled: false, minutes: 15 }, rememberLastView: false, patConfigured: true,
    teamOptions: [{ id: 't', displayName: 'Team', teamName: 'team', repoName: 'repo', projectName: 'project', orgName: 'org' }],
    selectedTeamId: 't', onTeamChange: () => {}, teamManagementUrl: '', quickFilterInputRef: { current: null },
  }))
  const showToReview = () =>
    act(async () => host.querySelectorAll<HTMLButtonElement>('[aria-label="Pull request view"] button')[2].click())
  const row = (id: number) => [...host.querySelectorAll('section:not([hidden]) tbody tr')]
    .find((candidate) => candidate.querySelector('th > a')?.textContent === `colleague ready ${id}`)!
  const toggle = (id: number) => row(id).querySelector<HTMLButtonElement>(`button[aria-label="Wait for more updates on PR ${id}"]`)!
  const savedWaits = () => JSON.parse(localStorage.getItem('standup:pr-review-waits') ?? 'null')

  await act(async () => root.render(page))
  await showToReview()
  assert.ok(toggle(21).classList.contains('MuiIconButton-root') && toggle(21).classList.contains('review-wait-toggle'))
  assert.equal(toggle(21).getAttribute('aria-pressed'), 'true')
  assert.equal(row(21).getAttribute('data-emphasis'), 'dim')
  assert.match(row(21).textContent!, /Waiting on author/)
  assert.match(row(21).textContent!, /You're waiting for more updates/)

  toggle(21).focus()
  await act(async () => toggle(21).click())
  assert.equal(toggle(21).getAttribute('aria-pressed'), 'false')
  assert.equal(document.activeElement === toggle(21), true, 'the same button stays focused')
  assert.equal(row(21).getAttribute('data-emphasis'), 'match', 'ready for your review again')
  assert.match(row(21).textContent!, /Updated since your review/)
  assert.deepEqual(savedWaits(), {})

  assert.match(row(22).textContent!, /Fix failing check: Lint/)
  assert.equal(toggle(22).getAttribute('aria-pressed'), 'false', 'offered without any feedback of mine, whatever the checks say')
  await act(async () => toggle(22).click())
  await act(async () => toggle(21).click())
  assert.equal(toggle(22).getAttribute('aria-pressed'), 'true')
  assert.match(row(22).textContent!, /Waiting on author/)
  assert.deepEqual(Object.keys(savedWaits()).sort(), ['repo-id:21', 'repo-id:22'])
  assert.equal(savedWaits()['repo-id:22'].checksFailing, true)

  await act(async () => root.unmount())
  root = createRoot(host)
  await act(async () => root.render(page))
  await showToReview()
  assert.deepEqual([toggle(21), toggle(22)].map((button) => button.getAttribute('aria-pressed')), ['true', 'true'],
    'waits are remembered in this browser')

  updatedAt = '2025-03-04T00:00:00.000Z'
  lintState = 'passing'
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')!.click())
  assert.equal(row(21).getAttribute('data-emphasis'), 'match', 'a newer push, author comment, or reply ends the wait')
  assert.match(row(21).textContent!, /Updated since your review/)
  assert.equal(toggle(22).getAttribute('aria-pressed'), 'false', 'the failing check passing ends the wait')
  assert.deepEqual(savedWaits(), {}, 'ended waits are forgotten')
})
