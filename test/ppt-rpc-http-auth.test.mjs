import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { WebServer } from '@deepseek-ai/dsh-host-webserver'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { apply as applyPpt } from 'dsh-ppt'
import { afterEach, describe, expect, it } from 'vitest'

const cleanups = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-ppt-http-auth-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  // Real TCP WebServer and Connection own admission and request Peer dispatch.
  // Only model/tool services unused by these state RPCs are inert providers.
  ctx.provide('tools', { register() {} })
  ctx.provide('skills', { registerProvider() {} })
  ctx.provide('systemPrompt', { section() {} })
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(Connection)
  const owner = new Connection.Peer(ctx, { principal: { kind: 'owner' } })
  const member = new Connection.Peer(ctx, { principal: { kind: 'member', id: 'fixture-member' }, interactions: 'none' })
  const revoked = new Connection.Peer(ctx, { principal: { kind: 'owner' } })
  await revoked.dispose()
  ctx.connection.authentication.register({
    authenticate(request) {
      const authorization = request.headers.authorization
      if (authorization === 'Bearer fixture-owner') return owner
      if (authorization === 'Bearer fixture-member') return member
      if (authorization === 'Bearer fixture-revoked') return revoked
      return undefined
    }
  })
  const ppt = await ctx.plugin({
    inject: ['tools', 'skills', 'systemPrompt', 'webServer'],
    async apply(pptCtx) { await applyPpt(pptCtx, { root }) }
  })
  const origin = ctx.webServer.getOrigin()
  const request = (channel, endpoint, token, payload = { sessionId: 'fixture-session' }, method = 'POST') => fetch(origin + channel + '/' + endpoint, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    ...(method === 'POST' ? { body: JSON.stringify({ rpcId: 'fixture-rpc', payload }) } : {}),
    signal: AbortSignal.timeout(5000)
  })
  return { ctx, ppt, request }
}

describe.each(['/dsh-ppt', '/kimi-ppt'])('PPT real authenticated HTTP route %s', channel => {
  it('rejects anonymous, invalid and disposed credentials at WebServer admission', async () => {
    const { request } = await fixture()
    for (const token of [undefined, 'invalid', 'fixture-revoked']) {
      const response = await request(channel, 'presentation/mode', token, { sessionId: 'fixture-session', mode: 'ppt' })
      expect(response.status).toBe(401)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.text()).toBe('unauthorized')
    }
  })

  it('keeps authenticated members from reading or changing owner PPT state', async () => {
    const { request } = await fixture()
    for (const endpoint of ['state', 'presentation/mode']) {
      const response = await request(channel, endpoint, 'fixture-member', { sessionId: 'fixture-session', mode: 'ppt' })
      expect(response.status).toBe(403)
      expect(await response.text()).toBe('forbidden')
    }
    const state = await request(channel, 'state', 'fixture-owner')
    expect(state.status).toBe(200)
    expect((await state.json()).result.value.data.presentationMode).not.toBe('ppt')
  })

  it('admits an owner POST, persists its mutation, and enforces method and body validation', async () => {
    const { request } = await fixture()
    const response = await request(channel, 'presentation/mode', 'fixture-owner', { sessionId: 'fixture-session', mode: 'ppt' })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ type: 'server-response', rpcId: 'fixture-rpc', result: { ok: true, value: { status: 'ok' } } })
    const state = await request(channel, 'state', 'fixture-owner')
    expect((await state.json()).result.value.data.presentationMode).toBe('ppt')
    const get = await request(channel, 'state', 'fixture-owner', undefined, 'GET')
    expect(get.status).toBe(405)
    expect(get.headers.get('allow')).toBe('POST')
    const invalid = await request(channel, 'presentation/mode', 'fixture-owner', { sessionId: 'fixture-session', mode: 'unsupported' })
    expect((await invalid.json()).result.value).toMatchObject({ status: 'error', error: { code: 'invalid-request' } })
  })
})
