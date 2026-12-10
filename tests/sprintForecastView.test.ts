import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { ReadySprintForecast } from '../src/features/standup/utils/sprintForecast.ts'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { describeDaysOff, describeForecastBars, describeForecastScope, describeForecastStatus } =
  await server.ssrLoadModule('/src/features/standup/utils/sprintForecastView.ts')

const snapshot = (complete: number, inProgress: number, notStarted: number) =>
  ({ complete, inProgress, notStarted, total: complete + inProgress + notStarted })

const forecast = (overrides: Partial<ReadySprintForecast> = {}): ReadySprintForecast => ({
  status: 'ready',
  start: snapshot(20, 224, 520),
  current: snapshot(560, 116, 8),
  projected: snapshot(656.5, 20.25, 7.25),
  addedEffort: 176,
  removedEffort: 256,
  ...overrides,
})

test('the days-off note counts developer days, stays quiet when none are set, and admits when they could not be read', () => {
  assert.equal(describeDaysOff(1), '1 developer day off ahead is counted in the projection.')
  assert.equal(describeDaysOff(4.5), '4.5 developer days off ahead are counted in the projection.')
  assert.equal(describeDaysOff(0), null)
  assert.match(describeDaysOff(undefined), /couldn’t be read/)
})

test('bars share one scale, so a shrunken scope is visibly shorter than the commitment', () => {
  const [start, current, projected] = describeForecastBars(forecast())
  assert.deepEqual([start.key, current.key, projected.key], ['start', 'current', 'projected'])
  const widthOf = (bar: { segments: { width: number }[] }) => bar.segments.reduce((sum, segment) => sum + segment.width, 0)
  assert.equal(widthOf(start), 1)
  assert.ok(Math.abs(widthOf(current) - 684 / 764) < 1e-9)
  assert.deepEqual(current.segments.map((segment: { key: string }) => segment.key), ['complete', 'inProgress', 'notStarted'])
})

test('the projected bar shows only the whole-number Done estimate', () => {
  const [, , projected] = describeForecastBars(forecast())
  assert.equal(projected.total, 657)
  assert.deepEqual(projected.segments.map((segment: { key: string }) => segment.key), ['complete'])
  assert.equal(projected.description, 'Projected: 657 pts of 684 pts done by sprint end.')
})

test('empty segments are left out and an empty sprint draws nothing', () => {
  const empty = snapshot(0, 0, 0)
  for (const bar of describeForecastBars(forecast({ start: empty, current: empty, projected: empty }))) {
    assert.deepEqual(bar.segments, [])
  }
})

test('status words follow the chip thresholds', () => {
  assert.equal(describeForecastStatus(forecast({ projected: snapshot(90, 10, 0) })), 'On track')
  assert.equal(describeForecastStatus(forecast({ projected: snapshot(70, 30, 0) })), 'Slightly behind')
  assert.equal(describeForecastStatus(forecast({ projected: snapshot(69, 31, 0) })), 'At risk')
})

test('the scope sentence adds pace only when elapsed days are known, and the days-off note when there is one', () => {
  assert.equal(describeForecastScope(forecast()), '684 pts in scope = 764 committed + 176 added − 256 moved out. Days off couldn’t be read from the sprint, so every working day counts in full.')
  assert.equal(
    describeForecastScope(forecast({ elapsedWorkingDays: 7, daysOffAhead: 2 })),
    '684 pts in scope = 764 committed + 176 added − 256 moved out. Pace so far: 540 pts done in 7 working days. 2 developer days off ahead are counted in the projection.',
  )
  assert.doesNotMatch(describeForecastScope(forecast({ elapsedWorkingDays: 7, daysOffAhead: 0 })), /days off/i)
})