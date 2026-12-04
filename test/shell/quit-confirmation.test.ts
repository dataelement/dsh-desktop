import { afterEach, expect, it, vi } from 'vitest'
import { DesktopQuitConfirmation, resolveDesktopQuitPrompt } from '../../src/main/shell/quit-confirmation'
import { quitMessages } from '../../src/main/shell/quit-messages'
import { runQuitSteps } from '../../src/main/shell/quit-steps'

afterEach(() => vi.useRealTimers())

it.each([
  [false, false, undefined], [true, false, 'active'], [false, true, 'scheduled'], [true, true, 'both']
] as const)('chooses prompt for active=%s scheduled=%s', (activeTasks, scheduledTasks, prompt) => {
  expect(resolveDesktopQuitPrompt({ activeTasks, scheduledTasks })).toBe(prompt)
})

it('merges requests, cancels without cleanup, then reinspects a later request', async () => {
  let answer: ((value: { response: number }) => void) | undefined
  const show = vi.fn(() => new Promise<{ response: number }>(resolve => { answer = resolve }))
  const inspect = vi.fn(async () => ({ activeTasks: true, scheduledTasks: false }))
  const focus = vi.fn()
  const stop = vi.fn(async () => {})
  const confirmation = new DesktopQuitConfirmation({ locale: () => 'zh', inspect, show, focus })
  const first = confirmation.confirm()
  expect(confirmation.confirm()).toBe(first)
  await vi.waitFor(() => expect(show).toHaveBeenCalledOnce())
  answer?.({ response: 1 })
  if (await first) await runQuitSteps([stop])
  expect(stop).not.toHaveBeenCalled()
  expect(inspect).toHaveBeenCalledOnce()
  expect(focus).toHaveBeenCalledOnce()
  const next = confirmation.confirm()
  await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2))
  answer?.({ response: 0 })
  if (await next) await runQuitSteps([stop])
  expect(stop).toHaveBeenCalledOnce()
  expect(inspect).toHaveBeenCalledTimes(2)
})

it('warns conservatively after timeout and ignores a late idle answer', async () => {
  vi.useFakeTimers()
  let resolve: ((value: { activeTasks: boolean; scheduledTasks: boolean }) => void) | undefined
  const inspect = () => new Promise<{ activeTasks: boolean; scheduledTasks: boolean }>(done => { resolve = done })
  const details: (string | undefined)[] = []
  const show = vi.fn(async (options: { detail?: string }) => { details.push(options.detail); return { response: 1 } })
  const confirmation = new DesktopQuitConfirmation({ locale: () => 'en', inspect, show, inspectionTimeoutMs: 20 })
  const result = confirmation.confirm()
  await vi.advanceTimersByTimeAsync(20)
  expect(await result).toBe(false)
  expect(details).toEqual([quitMessages('en').unknown])
  resolve?.({ activeTasks: false, scheduledTasks: false })
  expect(show).toHaveBeenCalledOnce()
})

it('uses unknown copy for sync or async inspection failure', async () => {
  for (const inspect of [() => { throw new Error('unavailable') }, () => Promise.reject(new Error('unavailable'))]) {
    const details: (string | undefined)[] = []
    const confirmation = new DesktopQuitConfirmation({ locale: () => 'en', inspect,
      show: async options => { details.push(options.detail); return { response: 1 } } })
    expect(await confirmation.confirm()).toBe(false)
    expect(details).toEqual([quitMessages('en').unknown])
  }
})

it('allows idle/no Host silently and refuses a failed dialog', async () => {
  const show = vi.fn(async () => { throw new Error('native dialog failed') })
  for (const inspect of [() => undefined, async () => ({ activeTasks: false, scheduledTasks: false })]) {
    expect(await new DesktopQuitConfirmation({ locale: () => 'en', inspect, show }).confirm()).toBe(true)
  }
  expect(show).not.toHaveBeenCalled()
  expect(await new DesktopQuitConfirmation({ locale: () => 'en', inspect: async () => ({ activeTasks: true, scheduledTasks: false }), show }).confirm()).toBe(false)
})

it('disposes pending inspection for a bypass without opening a dialog', async () => {
  const show = vi.fn(async () => ({ response: 0 }))
  const confirmation = new DesktopQuitConfirmation({ locale: () => 'en', inspect: () => new Promise(() => {}), show })
  const pending = confirmation.confirm()
  confirmation.dispose()
  expect(await pending).toBe(false)
  expect(await confirmation.confirm()).toBe(false)
  expect(show).not.toHaveBeenCalled()
})

it('discards approval when a bypass occurs with a dialog already open', async () => {
  let done: ((value: { response: number }) => void) | undefined
  const confirmation = new DesktopQuitConfirmation({ locale: () => 'en', inspect: async () => ({ activeTasks: true, scheduledTasks: true }),
    show: () => new Promise(resolve => { done = resolve }) })
  const pending = confirmation.confirm()
  await vi.waitFor(() => expect(done).toBeTypeOf('function'))
  confirmation.dispose()
  done?.({ response: 0 })
  expect(await pending).toBe(false)
})

it('has distinct unknown warnings in all supported languages', () => {
  for (const locale of ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']) {
    const messages = quitMessages(locale)
    expect(messages.unknown).not.toBe(messages.active)
    expect(messages.both.length).toBeGreaterThan(10)
  }
  expect(quitMessages('zh-CN')).toEqual(quitMessages('zh'))
})
