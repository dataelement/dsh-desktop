import type { MobileProductExtension, MobileProductTransport, MobileRpcResult } from './product-extension'
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import QRCode from 'qrcode'
import WebSocket from 'ws'
import {
  ensureCloudflaredBinary,
  startCloudflareQuickTunnel
} from './cloudflared-tunnel'
import {
  startTunnelWithFallback,
  type InternetTunnelInstance,
  type InternetTunnelProvider
} from './internet-tunnel'
import { startPinggyTunnel } from './pinggy-tunnel'
import {
  renderDesktopPairingPage,
  renderMobilePage,
  renderMobileReconnectPage,
  renderPairingPinPage
} from './lan-mobile-pages'
import type { PairingPinState, PairingPinStore } from './pairing-pin-store'

const MAX_BODY_BYTES = 64 * 1024
const PAIRING_TTL_MS = 5 * 60 * 1000
const PIN_TTL_MS = PAIRING_TTL_MS
const PIN_FAIL_WINDOW_MS = 10 * 60 * 1000
const PIN_FAIL_PER_IP = 5
const PIN_FAIL_GLOBAL = 20
const PINGGY_TTL_MS = 60 * 60 * 1000
const MUX_RECONNECT_MS = 500
const MUX_RECONNECT_CAP_MS = 30_000

function addressInUse(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EADDRINUSE'
}

/** Gateway stream carrier: one WebSocket multiplexing every logical stream. */
const REMOTE_STREAM_MUX_PATH = '/api/remote.mux'
/** Gateway-internal stream delivering forwarded Cordis events. */
const REMOTE_EVENT_STREAM_ENDPOINT = '$events'
/** Gateway-internal unary endpoint settling one forwarded event. */
const REMOTE_EVENT_RESULT_ENDPOINT = '$events/result'
/** Waterfall event a Host raises when it needs an answer from the user. */
const USER_QUESTION_EVENT = 'user-questions/request'
/** Waterfall event a Host raises when a tool needs a one-shot grant. */
const APPROVAL_EVENT = 'approval/request'
const EVENT_STREAM_ID = 'mobile-events'
const WORKSPACE_STREAM_ID = 'mobile-workspaces'
const MUX_STABLE_MS = 5_000

/**
 * Mobile method name to the Host endpoint that serves it.
 *
 * 0.1.2-alpha.1 deleted `dsh-host-apiproxy`, whose string-keyed `/api/<name>`
 * routes this bridge was written against, and moved the same operations onto
 * Typert Remote. The transport is unchanged — same `/api` prefix, same
 * client-request envelope — but an endpoint is now `<namespace>/<method>` and
 * its payload carries named args rather than a bare object. Several shapes
 * moved too, so each entry owns its own translation instead of a blanket
 * rename.
 *
 * The mobile page's vocabulary is deliberately left alone: it is served from
 * this file, but a phone may still be holding an older page.
 */
const HARNESS_ENDPOINTS: Record<
  string,
  { endpoint: string; args(payload: Record<string, unknown>): Record<string, unknown> }
> = {
  'agentPreset.list': { endpoint: 'agentPresets/list', args: () => ({}) },
  // The preset selector is keyed by agent id, which for a top-level session is
  // the session id the mobile page already sends.
  'agentPreset.select': {
    endpoint: 'agentPresets/select',
    args: (payload) => ({ agentId: payload.sessionId, agentPreset: payload.agentPreset })
  },
  'session.list': { endpoint: 'session/list', args: () => ({ _request: {} }) },
  // The catalog is no longer per-session: it describes what the Host can route
  // to, so it takes no arguments and the page's sessionId is dropped.
  // Harness 0.3.0-rc.2 moved this read from session/modelCatalog to models/catalog.
  'session.models': { endpoint: 'models/catalog', args: () => ({}) },
  'session.selectModel': {
    endpoint: 'session/selectModel',
    args: (payload) => ({ request: payload })
  },
  'session.create': { endpoint: 'session/create', args: (payload) => ({ request: payload }) },
  'session.prompt': {
    endpoint: 'session/prompt',
    args: (payload) => ({ request: { requestId: randomUUID(), ...payload } })
  },
  'session.cancel': { endpoint: 'session/cancel', args: (payload) => ({ request: payload }) },
  'session.state': {
    endpoint: 'session/state',
    args: (payload) => ({ request: { sessionId: payload.sessionId } })
  }
}

const RPC_ALLOWLIST = new Set([...Object.keys(HARNESS_ENDPOINTS), 'session.history', 'workspace.list'])

export interface LanMobileBridgeOptions {
  // A function is resolved once per start, before the bridge listens.
  // That instance serves the run until stop.
  product?: MobileProductExtension | (() => MobileProductExtension | undefined)
  productName?: string
  harnessUrl(): string | undefined
  /**
   * Session cookie the shell already traded for the launch token.
   * When this returns a cookie, the bridge does not spend the token again.
   */
  harnessCookie?(): string | undefined
  /** Per-process Harness launch token, traded once for a session cookie. */
  harnessAuthToken?(): string | undefined
  locale?: 'en' | 'zh' | (() => 'en' | 'zh')
  brandLogoPaths?: { light: string; dark: string }
  appIconPath?: string
  port?: number
  /**
   * When the preferred port is taken, listen once on an ephemeral port.
   * The shell turns this on. Callers that omit it still fail with EADDRINUSE.
   */
  fallbackOnAddressInUse?: boolean
  cloudflaredCacheDir?: string
  cloudflaredPath?: string
  pinggySshPath?: string
  forceCloudflareFailure?: boolean
  createCloudflareTunnel?: (port: number) => Promise<InternetTunnelInstance>
  createPinggyTunnel?: (port: number) => Promise<InternetTunnelInstance>
  tunnelLog?: (message: string) => void
  now?: () => number
  onReconnectRequested?: () => void
  onConnectedChange?: (connected: boolean) => void
  pairingPinStore?: PairingPinStore
}

export interface LanMobileBridgeSnapshot {
  running: boolean
  connected: boolean
  port?: number
  pairingUrl?: string
  desktopUrl?: string
  expiresAt?: number
  tunnelActive?: boolean
  tunnelLoading?: boolean
  tunnelUrl?: string
  tunnelProvider?: InternetTunnelProvider
  tunnelError?: string
}

interface MobileSession {
  token: string
  remoteAddress: string
}

type MobileConnectionMode = 'lan' | 'tunnel'

interface PairingPinView {
  pin?: string
  expired: boolean
  consent: boolean
  expiresAt?: number
}

interface MobileQuestionOption {
  label: string
  description?: string
}

interface MobileQuestion {
  id: string
  question: string
  detail?: string
  header?: string
  options?: MobileQuestionOption[]
  multiSelect?: boolean
  intent?: string
}

interface PendingMobileQuestion {
  rpcId: string
  sessionId: string
  questions: MobileQuestion[]
}

interface MobileQuestionAnswer {
  id: string
  selected: string[]
  custom?: string
}

interface PendingMobileApproval {
  rpcId: string
  sessionId: string
  toolName?: string
  callId?: string
  reason?: string
  displayReason?: Record<string, string>
}

export class LanMobileBridge {
  private readonly accessChannelToken = randomBytes(32).toString('base64url')
  private detachProduct?: () => void | Promise<void>
  private activeProduct?: MobileProductExtension
  private remoteMuxUntil = 0
  private remoteMuxTimer?: ReturnType<typeof setTimeout>
  private server?: ReturnType<typeof createServer>
  private port?: number
  /** One listen shared by the startup path and a click that arrives mid-bind. */
  private starting?: Promise<LanMobileBridgeSnapshot>
  private pairingToken?: string
  private pairingExpiresAt?: number
  private pairingPinRevealed = false
  private tunnelInstance?: InternetTunnelInstance
  private tunnelActive = false
  private tunnelLoading = false
  private tunnelError?: string
  private tunnelLaunch?: Promise<void>
  private readonly sessions = new Map<string, MobileSession>()
  private readonly suspendedSessions = new Map<string, MobileSession>()
  /** Sessions moved here only by a desktop disconnect. Reconnect will not honor anything else. */
  private readonly resumableSessions = new Map<string, MobileSession>()
  private readonly pendingQuestions = new Map<string, PendingMobileQuestion>()
  private readonly pendingApprovals = new Map<string, PendingMobileApproval>()
  private ephemeralPin?: string
  private ephemeralPinExpiresAt?: number
  private readonly pinFailuresByIp = new Map<string, number[]>()
  private pinFailuresGlobal: number[] = []
  private tunnelExpectedStop = false
  private lastTunnelProvider?: InternetTunnelProvider
  private unexpectedlyClosed = false
  private tunnelExpiresAt?: number
  /** Client generation id from the event stream's `ready` frame; results quote it. */
  private eventClientId?: string
  /** Latest `workspace/follow` baseline, standing in for the removed unary list. */
  private workspaceSnapshot?: unknown
  private readonly now: () => number
  private muxAbort?: AbortController
  private muxTask?: Promise<void>
  private readonly sessionStreamAborts = new Set<AbortController>()
  private lastConnected = false
  private readonly desktopSessionToken = randomBytes(32).toString('base64url')
  private desktopBootstrapToken?: string

  constructor(private readonly options: LanMobileBridgeOptions) {
    this.now = options.now ?? Date.now
  }

  createDesktopUrl(): string | undefined {
    if (!this.server || !this.port) return undefined
    this.desktopBootstrapToken = randomBytes(32).toString('base64url')
    return `http://127.0.0.1:${this.port}/desktop?k=${this.desktopBootstrapToken}`
  }

  async start(): Promise<LanMobileBridgeSnapshot> {
    if (this.starting) return this.starting
    this.starting = this.startListening()
    try {
      return await this.starting
    } finally {
      this.starting = undefined
    }
  }

  private async startListening(): Promise<LanMobileBridgeSnapshot> {
    if (this.server) {
      if (!this.pairingTokenValid()) {
        this.rotatePairingToken()
      }
      this.syncConnected()
      return this.snapshot()
    }
    const product = this.options.product
    this.activeProduct = typeof product === 'function' ? product() : product
    // Keep this token if the preferred port is busy and the shell asked for
    // another port. stop() is only for a listen that will not be retried.
    this.rotatePairingToken()
    const preferred = this.options.port
    try {
      await this.listenOn(preferred ?? 0)
    } catch (error) {
      const fallback = this.options.fallbackOnAddressInUse === true
        && typeof preferred === 'number'
        && preferred !== 0
        && addressInUse(error)
      if (!fallback) {
        await this.stop()
        throw error
      }
      try {
        await this.listenOn(0)
      } catch (fallbackError) {
        await this.stop()
        throw fallbackError
      }
      console.warn(`Phone bridge port ${preferred} is in use; listening on ${this.port}.`)
    }
    try { this.detachProduct = this.activeProduct?.attach?.(this.productTransport()) || undefined }
    catch (error) { await this.stop(); throw error }
    this.syncConnected()
    return this.snapshot()
  }

  /** Bind one server. A failed listen closes only that server. */
  private listenOn(port: number): Promise<void> {
    const server = createServer((request, response) => {
      void this.handle(request, response)
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error)
          this.json(response, 500, { ok: false, error: message })
        })
        // Every session change is the result of a request: pairing approval,
        // reconnect, or disconnect. Reconciling here keeps the mux monitor and
        // the renderers in step without polling either of them.
        .finally(() => this.syncConnected())
    })
    this.server = server
    return new Promise<void>((resolve, reject) => {
      let settled = false
      const fail = (error: unknown) => {
        if (settled) return
        settled = true
        if (this.server === server) {
          this.server = undefined
          this.port = undefined
        }
        server.closeAllConnections()
        server.close(() => reject(error))
      }
      server.once('error', fail)
      server.listen(port, '0.0.0.0', () => {
        if (settled) return
        const address = server.address()
        if (address === null || typeof address === 'string') {
          fail(new Error('Mobile bridge did not receive a TCP port.'))
          return
        }
        settled = true
        this.port = address.port
        resolve()
      })
    })
  }

  async stop(): Promise<void> {
    const detach = this.detachProduct
    this.detachProduct = undefined
    this.activeProduct = undefined
    if (this.remoteMuxTimer) clearTimeout(this.remoteMuxTimer)
    this.remoteMuxTimer = undefined
    this.remoteMuxUntil = 0
    // Close active streams immediately, before awaiting a product's remote unbind.
    for (const abort of this.sessionStreamAborts) abort.abort()
    let detachError: unknown
    const detached = Promise.resolve().then(() => detach?.()).catch((error: unknown) => { detachError = error })

    const server = this.server
    this.server = undefined
    this.port = undefined
    this.pairingToken = undefined
    this.pairingExpiresAt = undefined
    this.pairingPinRevealed = false
    this.desktopBootstrapToken = undefined
    // Wait for an in-flight launch so the tunnel it spawns is stopped below
    // instead of outliving the bridge (and the app).
    if (this.tunnelLaunch) {
      await this.tunnelLaunch.catch(() => undefined)
      this.tunnelLaunch = undefined
    }
    await this.stopCurrentTunnel()
    this.tunnelActive = false
    this.tunnelLoading = false
    this.tunnelError = undefined
    this.sessions.clear()
    this.suspendedSessions.clear()
    this.resumableSessions.clear()
    this.pendingQuestions.clear()
    this.pendingApprovals.clear()
    this.ephemeralPin = undefined
    this.ephemeralPinExpiresAt = undefined
    this.clearPinFailures()
    this.clearTunnelDeathFlags()
    this.tunnelExpiresAt = undefined
    for (const abort of this.sessionStreamAborts) abort.abort()
    this.sessionStreamAborts.clear()
    this.syncConnected()
    this.muxAbort?.abort()
    const muxTask = this.muxTask
    this.muxAbort = undefined
    this.muxTask = undefined
    if (muxTask) await muxTask.catch(() => undefined)
    if (!server) { await detached; if (detachError) throw detachError; return }
    // An in-flight mobile RPC can hold its socket for up to the 30s abort
    // timeout; close() alone waits for active connections to drain, which
    // would stall app shutdown. Drop every live socket explicitly.
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await detached
    if (detachError) throw detachError
  }

  async toggleTunnel(enable?: boolean): Promise<LanMobileBridgeSnapshot> {
    const targetState = enable !== undefined ? enable : !this.tunnelActive
    if (targetState && this.sessions.size > 0 && !this.tunnelActive) {
      throw new Error('Disconnect the phone before switching connection modes.')
    }
    if (!targetState) {
      // Wait for an in-flight launch, then stop the tunnel it spawned:
      // otherwise the just-launched process is orphaned (or silently revives
      // the tunnel the user asked to disable).
      if (this.tunnelLaunch) {
        await this.tunnelLaunch.catch(() => undefined)
        this.tunnelLaunch = undefined
      }
      await this.stopCurrentTunnel()
      this.tunnelActive = false
      this.tunnelLoading = false
      this.tunnelError = undefined
      this.clearTunnelDeathFlags()
      this.tunnelExpiresAt = undefined
      this.pairingPinRevealed = false
      return this.snapshot()
    }

    if (this.tunnelActive && this.tunnelInstance?.url) {
      return this.snapshot()
    }

    // A launch is already in flight (the cloudflared download alone can take
    // seconds): report the loading state instead of racing a second tunnel,
    // which would orphan the first cloudflared process.
    if (this.tunnelLaunch) {
      return this.snapshot()
    }

    this.tunnelLoading = true
    this.tunnelError = undefined
    const launch = this.launchTunnel()
    this.tunnelLaunch = launch
    try {
      await launch
      this.tunnelActive = true
      this.pairingPinRevealed = false
      this.clearTunnelDeathFlags()
      this.armTunnelProcess(this.tunnelInstance)
    } catch (error) {
      this.tunnelActive = false
      this.tunnelError = error instanceof Error ? error.message : String(error)
    } finally {
      this.tunnelLoading = false
      if (this.tunnelLaunch === launch) this.tunnelLaunch = undefined
    }
    return this.snapshot()
  }

  async fallbackToPinggy(): Promise<LanMobileBridgeSnapshot> {
    if (this.sessions.size > 0) {
      throw new Error('Disconnect the phone before switching connection modes.')
    }
    if (!this.tunnelActive || this.tunnelInstance?.provider !== 'cloudflare') {
      throw new Error('Fallback is only available for an active Cloudflare tunnel.')
    }
    if (this.tunnelLaunch) {
      throw new Error('A tunnel switch is already in progress.')
    }

    this.tunnelLoading = true
    this.tunnelError = undefined
    const launch = this.swapToPinggy()
    this.tunnelLaunch = launch
    try {
      await launch
      this.pairingPinRevealed = false
      this.clearTunnelDeathFlags()
      this.armTunnelProcess(this.tunnelInstance)
    } catch (error) {
      this.tunnelError = error instanceof Error ? error.message : String(error)
    } finally {
      this.tunnelLoading = false
      if (this.tunnelLaunch === launch) this.tunnelLaunch = undefined
    }
    return this.snapshot()
  }

  private async launchTunnel(): Promise<void> {
    const port = this.port
    if (!port) throw new Error('Bridge is not running.')
    this.tunnelInstance = await startTunnelWithFallback({
      forceCloudflareFailure: this.options.forceCloudflareFailure,
      startCloudflare: () => this.startCloudflareInstance(port),
      startPinggy: () => this.startPinggyInstance(port),
      log: this.options.tunnelLog
    })
  }

  private async swapToPinggy(): Promise<void> {
    const port = this.port
    if (!port) throw new Error('Bridge is not running.')
    const pinggy = await this.startPinggyInstance(port)
    const previous = this.tunnelInstance
    this.tunnelInstance = pinggy
    this.tunnelActive = true
    this.tunnelError = undefined
    if (previous) await previous.stop().catch(() => undefined)
  }

  private async startCloudflareInstance(port: number): Promise<InternetTunnelInstance> {
    if (this.options.createCloudflareTunnel) return this.options.createCloudflareTunnel(port)
    const cacheDir = this.tunnelCacheDir()
    const binaryPath = await ensureCloudflaredBinary({
      cacheDir,
      customPath: this.options.cloudflaredPath
    })
    return startCloudflareQuickTunnel({
      port,
      binaryPath,
      log: this.options.tunnelLog
    })
  }

  private async startPinggyInstance(port: number): Promise<InternetTunnelInstance> {
    if (this.options.createPinggyTunnel) return this.options.createPinggyTunnel(port)
    const cacheDir = this.tunnelCacheDir()
    return startPinggyTunnel({
      port,
      sshPath: this.options.pinggySshPath,
      knownHostsPath: join(cacheDir, 'pinggy-known-hosts'),
      log: this.options.tunnelLog
    })
  }

  private tunnelCacheDir(): string {
    return this.options.cloudflaredCacheDir ?? join(tmpdir(), 'dsh-cloudflared')
  }

  snapshot(): LanMobileBridgeSnapshot {
    if (!this.server || !this.port) {
      return { running: false, connected: this.sessions.size > 0 }
    }
    // The pairing token is single-use (consumed on approval) and short-lived.
    // Tunnel and listener state must stay visible regardless, otherwise the
    // desktop window loses the connection-mode UI right after a phone pairs.
    const tokenValid = this.pairingTokenValid()
    const address = preferredLanAddress()
    const pairingUrl =
      !tokenValid
        ? undefined
        : this.tunnelActive && this.tunnelInstance?.url
          ? `${this.tunnelInstance.url}/pair?token=${this.pairingToken}`
          : address
            ? `http://${address}:${this.port}/pair?token=${this.pairingToken}`
            : undefined
    return {
      running: true,
      connected: this.sessions.size > 0,
      port: this.port,
      ...(tokenValid && pairingUrl ? { pairingUrl, expiresAt: this.pairingExpiresAt } : {}),
      desktopUrl: `http://127.0.0.1:${this.port}/desktop`,
      tunnelActive: this.tunnelActive,
      tunnelLoading: this.tunnelLoading,
      tunnelUrl: this.tunnelInstance?.url,
      tunnelProvider: this.tunnelInstance?.provider,
      tunnelError: this.tunnelError
    }
  }

  private rotatePairingToken(): void {
    this.pairingToken = randomBytes(32).toString('base64url')
    this.pairingExpiresAt = this.now() + PAIRING_TTL_MS
    this.pairingPinRevealed = false
  }

  private pairingTokenValid(): boolean {
    return Boolean(this.pairingToken && this.pairingExpiresAt && this.pairingExpiresAt >= this.now())
  }

  private storedPinState(): PairingPinState {
    return this.options.pairingPinStore?.load() ?? {}
  }

  private readPairingPin(): PairingPinView {
    const stored = this.storedPinState()
    if (stored.pinConsent === true) {
      return { pin: stored.pin, expired: false, consent: true }
    }
    if (this.ephemeralPin && this.ephemeralPinExpiresAt && this.ephemeralPinExpiresAt >= this.now()) {
      return {
        pin: this.ephemeralPin,
        expired: false,
        consent: false,
        expiresAt: this.ephemeralPinExpiresAt
      }
    }
    if (this.ephemeralPin && this.ephemeralPinExpiresAt && this.ephemeralPinExpiresAt < this.now()) {
      return { expired: true, consent: false, expiresAt: this.ephemeralPinExpiresAt }
    }
    return { expired: false, consent: false }
  }

  private tunnelPinAcceptsReconnect(): boolean {
    const view = this.readPairingPin()
    return Boolean(view.pin) && !view.expired
  }

  private generatePairingPin(): string {
    return String(randomInt(0, 1_000_000)).padStart(6, '0')
  }

  private ensurePairingPin(): string | undefined {
    const stored = this.storedPinState()
    if (stored.pinConsent === true) {
      if (stored.pin) return stored.pin
      const pin = this.generatePairingPin()
      if (!this.options.pairingPinStore?.save({ pin, pinConsent: true })) return undefined
      this.ephemeralPin = undefined
      this.ephemeralPinExpiresAt = undefined
      return pin
    }
    const current = this.readPairingPin()
    if (current.pin && !current.expired) return current.pin
    this.ephemeralPin = this.generatePairingPin()
    this.ephemeralPinExpiresAt = this.now() + PIN_TTL_MS
    return this.ephemeralPin
  }

  private desktopPinFields(): {
    pairingPin?: string
    pinConsent: boolean
    pinExpiresAt?: number
  } {
    const previous = this.readPairingPin()
    // Once the phone is entering a temporary PIN, let it expire visibly.
    // Polling must not replace the password behind that phone's input page.
    const pin = this.tunnelActive && !(this.pairingPinRevealed && previous.expired)
      ? this.ensurePairingPin()
      : undefined
    const view = this.readPairingPin()
    return {
      ...(pin ? { pairingPin: pin } : {}),
      pinConsent: view.consent,
      ...(view.consent || !view.expiresAt ? {} : { pinExpiresAt: view.expiresAt })
    }
  }

  private pinsEqual(left: string, right: string): boolean {
    const a = Buffer.from(left)
    const b = Buffer.from(right)
    return a.length === b.length && timingSafeEqual(a, b)
  }

  private pruneFailures(stamps: number[]): number[] {
    const cutoff = this.now() - PIN_FAIL_WINDOW_MS
    return stamps.filter((stamp) => stamp > cutoff)
  }

  private pinRetryAfterSeconds(remoteAddress: string): number | undefined {
    const ip = this.pruneFailures(this.pinFailuresByIp.get(remoteAddress) ?? [])
    const global = this.pruneFailures(this.pinFailuresGlobal)
    this.pinFailuresByIp.set(remoteAddress, ip)
    this.pinFailuresGlobal = global
    const limited =
      ip.length >= PIN_FAIL_PER_IP || global.length >= PIN_FAIL_GLOBAL
    if (!limited) return undefined
    const oldest = Math.min(
      ...(ip.length >= PIN_FAIL_PER_IP ? [ip[0]!] : []),
      ...(global.length >= PIN_FAIL_GLOBAL ? [global[0]!] : [])
    )
    return Math.max(1, Math.ceil((oldest + PIN_FAIL_WINDOW_MS - this.now()) / 1000))
  }

  private recordPinFailure(remoteAddress: string): number {
    const ip = this.pruneFailures(this.pinFailuresByIp.get(remoteAddress) ?? [])
    ip.push(this.now())
    this.pinFailuresByIp.set(remoteAddress, ip)
    this.pinFailuresGlobal = this.pruneFailures(this.pinFailuresGlobal)
    this.pinFailuresGlobal.push(this.now())
    return this.pinRetryAfterSeconds(remoteAddress) ?? 1
  }

  private clearPinFailures(): void {
    this.pinFailuresByIp.clear()
    this.pinFailuresGlobal = []
  }

  private revokeMobileSessions(): void {
    const pinRevealed = this.pairingPinRevealed
    this.sessions.clear()
    this.suspendedSessions.clear()
    this.resumableSessions.clear()
    this.rotatePairingToken()
    // Credential changes keep the current PIN view open for the user who
    // initiated them. Explicit rescan resets the view along with the link.
    this.pairingPinRevealed = pinRevealed
    this.clearPinFailures()
    this.syncConnected()
  }

  private issueSessionCookie(
    request: IncomingMessage,
    response: ServerResponse,
    remoteAddress: string,
    connectionMode: MobileConnectionMode
  ): void {
    const token = randomBytes(32).toString('base64url')
    if (connectionMode === 'tunnel') {
      const existing = this.mobileToken(request)
      if (existing && this.suspendedSessions.has(existing)) {
        const session = this.suspendedSessions.get(existing)!
        this.sessions.set(existing, session)
        this.suspendedSessions.delete(existing)
        this.resumableSessions.delete(existing)
      }
    } else {
      for (const [savedToken, session] of this.suspendedSessions) {
        if (session.remoteAddress !== remoteAddress) continue
        this.sessions.set(savedToken, session)
        this.suspendedSessions.delete(savedToken)
        this.resumableSessions.delete(savedToken)
      }
    }
    this.sessions.set(token, { token, remoteAddress })
    this.pairingToken = undefined
    this.pairingExpiresAt = undefined
    this.pairingPinRevealed = false
    const secure = connectionMode === 'tunnel' ? '; Secure' : ''
    response.setHeader(
      'set-cookie',
      `dsh_mobile=${token}; HttpOnly; SameSite=Strict; Path=/${secure}; Max-Age=31536000`
    )
  }

  private async stopCurrentTunnel(): Promise<void> {
    if (!this.tunnelInstance) return
    this.tunnelExpectedStop = true
    try {
      await this.tunnelInstance.stop().catch(() => undefined)
    } finally {
      this.tunnelExpectedStop = false
      this.tunnelInstance = undefined
    }
  }

  private clearTunnelDeathFlags(): void {
    this.unexpectedlyClosed = false
    this.lastTunnelProvider = undefined
  }

  private armTunnelProcess(instance: InternetTunnelInstance | undefined): void {
    if (!instance) return
    this.tunnelExpiresAt =
      instance.provider === 'pinggy' ? this.now() + PINGGY_TTL_MS : undefined
    instance.process.once?.('close', () => {
      if (this.tunnelInstance !== instance) return
      if (this.tunnelExpectedStop) return
      this.handleUnexpectedTunnelClose(instance)
    })
  }

  private handleUnexpectedTunnelClose(instance: InternetTunnelInstance): void {
    this.lastTunnelProvider = instance.provider
    this.unexpectedlyClosed = true
    this.tunnelActive = false
    this.tunnelLoading = false
    this.tunnelExpiresAt = undefined
    this.tunnelInstance = undefined
    this.pairingPinRevealed = false
    this.sessions.clear()
    this.syncConnected()
  }

  private desktopTunnelPayload(snapshot: LanMobileBridgeSnapshot, qrSvg?: string): Record<string, unknown> {
    return {
      active: snapshot.tunnelActive,
      loading: snapshot.tunnelLoading,
      url: snapshot.tunnelUrl,
      provider: snapshot.tunnelProvider ?? this.lastTunnelProvider,
      error: snapshot.tunnelError,
      pairingUrl: snapshot.pairingUrl,
      qrSvg,
      expiresAt: snapshot.expiresAt,
      pinRevealed: this.tunnelActive && this.pairingPinRevealed,
      unexpectedlyClosed: this.unexpectedlyClosed,
      tunnelExpiresAt: this.tunnelExpiresAt,
      ...this.desktopPinFields()
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('cache-control', 'no-store')
    response.setHeader('x-content-type-options', 'nosniff')
    response.setHeader('x-frame-options', 'DENY')
    response.setHeader('referrer-policy', 'no-referrer')
    response.setHeader(
      'content-security-policy',
      "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'"
    )

    const transportAddress = normalizeRemoteAddress(request.socket.remoteAddress ?? '')
    if (!isPrivateAddress(transportAddress)) return this.text(response, 403, 'Private network only.')
    const connectionMode = this.requestConnectionMode(request, transportAddress)
    const forwardedAddress =
      firstHeaderValue(request.headers['cf-connecting-ip']) ??
      firstHeaderValue(request.headers['x-forwarded-for'])
    const remoteAddress =
      connectionMode === 'tunnel' && forwardedAddress
        ? normalizeRemoteAddress(forwardedAddress)
        : transportAddress
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
    if (firstHeaderValue(request.headers['x-dsh-mobile-channel']) === 'remote') {
      return this.handleProductChannel(request, response, url, transportAddress)
    }

    if (request.method === 'GET' && url.pathname.startsWith('/brand-logo/')) {
      const variant = url.pathname === '/brand-logo/dark' ? 'dark' : 'light'
      const path = this.options.brandLogoPaths?.[variant]
      if (!path) return this.text(response, 404, 'Brand asset not found.')
      try {
        const body = await readFile(path)
        response.statusCode = 200
        response.setHeader('content-type', 'image/png')
        response.setHeader('cache-control', 'public, max-age=3600')
        response.end(body)
      } catch {
        this.text(response, 404, 'Brand asset not found.')
      }
      return
    }

    if (request.method === 'GET' && url.pathname === '/app-icon') {
      const path = this.options.appIconPath
      if (!path) return this.text(response, 404, 'App icon not found.')
      try {
        const body = await readFile(path)
        response.statusCode = 200
        response.setHeader('content-type', 'image/png')
        response.setHeader('cache-control', 'public, max-age=86400')
        response.end(body)
      } catch {
        this.text(response, 404, 'App icon not found.')
      }
      return
    }

    if (request.method === 'GET' && url.pathname === '/desktop') {
      if (url.searchParams.has('k')) {
        this.consumeDesktopBootstrap(url.searchParams.get('k'), transportAddress, response)
        return
      }
      if (this.rejectUnlessDesktop(request, transportAddress, response)) return
      this.verifyTrustedOrigin(request)
      if (!this.server || !this.port) return this.text(response, 503, 'Bridge unavailable.')
      // The token is consumed once a phone pairs, and expires after five
      // minutes. The desktop window stays open across both: rotate so it
      // keeps showing a scannable code instead of a dead one (or a 503).
      if (!this.pairingTokenValid()) {
        this.rotatePairingToken()
      }
      const snapshot = this.snapshot()
      const connected = this.sessions.size > 0
      const qrSvg = snapshot.pairingUrl
        ? await QRCode.toString(snapshot.pairingUrl, { type: 'svg', margin: 1, width: 260 })
        : ''
      const pin = this.desktopPinFields()
      return this.html(
        response,
        renderDesktopPairingPage({
          qrSvg,
          productName: this.options.productName,
          pairingUrl: snapshot.pairingUrl ?? '',
          expiresAt: snapshot.expiresAt ?? this.now(),
          locale: this.locale(),
          connected,
          tunnelActive: snapshot.tunnelActive,
          tunnelLoading: snapshot.tunnelLoading,
          tunnelProvider: snapshot.tunnelProvider ?? this.lastTunnelProvider,
          tunnelUrl: snapshot.tunnelUrl,
          tunnelError: snapshot.tunnelError,
          internetSelected: Boolean(snapshot.tunnelActive || snapshot.tunnelLoading || snapshot.tunnelError || this.unexpectedlyClosed),
          unexpectedlyClosed: this.unexpectedlyClosed,
          pinRevealed: this.tunnelActive && this.pairingPinRevealed,
          pairingPin: pin.pairingPin,
          pinConsent: pin.pinConsent,
          pinExpiresAt: pin.pinExpiresAt,
          tunnelExpiresAt: this.tunnelExpiresAt
        })
      )
    }

    if (request.method === 'GET' && url.pathname === '/desktop/status') {
      if (this.rejectUnlessDesktop(request, transportAddress, response)) return
      return this.json(response, 200, { connected: this.sessions.size > 0 })
    }

    if (request.method === 'GET' && url.pathname === '/desktop/tunnel/status') {
      if (this.rejectUnlessDesktop(request, transportAddress, response)) return
      const snapshot = this.snapshot()
      const qrSvg = snapshot.pairingUrl
        ? await QRCode.toString(snapshot.pairingUrl, { type: 'svg', margin: 1, width: 260 })
        : undefined
      return this.json(response, 200, this.desktopTunnelPayload(snapshot, qrSvg))
    }

    if (request.method === 'POST' && url.pathname === '/desktop/rescan') {
      if (this.rejectUnlessDesktop(request, transportAddress, response)) return
      this.verifySameOrigin(request)
      if (this.sessions.size > 0 || this.tunnelLoading) {
        return this.json(response, 409, { ok: false })
      }
      this.rotatePairingToken()
      this.ephemeralPin = undefined
      this.ephemeralPinExpiresAt = undefined
      const snapshot = this.snapshot()
      const qrSvg = snapshot.pairingUrl
        ? await QRCode.toString(snapshot.pairingUrl, { type: 'svg', margin: 1, width: 260 })
        : undefined
      return this.json(response, 200, { ok: true, ...this.desktopTunnelPayload(snapshot, qrSvg) })
    }

    if (request.method === 'POST' && url.pathname === '/desktop/tunnel/fallback') {
      if (this.rejectUnlessDesktop(request, transportAddress, response)) return
      this.verifySameOrigin(request)
      if (this.sessions.size > 0) {
        return this.json(response, 409, {
          ok: false,
          error: 'Disconnect the phone before switching connection modes.'
        })
      }
      if (this.tunnelLoading || this.tunnelLaunch) {
        return this.json(response, 409, {
          ok: false,
          error: 'A tunnel switch is already in progress.'
        })
      }
      if (!this.tunnelActive || this.tunnelInstance?.provider !== 'cloudflare') {
        return this.json(response, 400, {
          ok: false,
          error: 'Fallback is only available for an active Cloudflare tunnel.'
        })
      }
      const snapshot = await this.fallbackToPinggy()
      const qrSvg = snapshot.pairingUrl
        ? await QRCode.toString(snapshot.pairingUrl, { type: 'svg', margin: 1, width: 260 })
        : undefined
      return this.json(response, 200, {
        ok: !snapshot.tunnelError,
        ...this.desktopTunnelPayload(snapshot, qrSvg)
      })
    }

    if (request.method === 'POST' && url.pathname === '/desktop/pin/consent') {
      if (this.rejectUnlessDesktop(request, transportAddress, response)) return
      this.verifySameOrigin(request)
      let consent = false
      try {
        const parsed = JSON.parse(await readBody(request)) as { consent?: unknown }
        consent = parsed.consent === true
      } catch {
        return this.json(response, 400, { ok: false, error: 'Invalid consent payload.' })
      }
      if (consent) {
        const pin = this.generatePairingPin()
        if (!this.options.pairingPinStore?.save({ pin, pinConsent: true })) {
          return this.json(response, 500, { ok: false, error: 'Unable to save the pairing password.' })
        }
        this.ephemeralPin = undefined
        this.ephemeralPinExpiresAt = undefined
        this.clearPinFailures()
      } else {
        const previous = this.storedPinState()
        if (!this.options.pairingPinStore?.save({ pinConsent: false })) {
          return this.json(response, 500, { ok: false, error: 'Unable to save the pairing password.' })
        }
        if (previous.pinConsent === true) this.revokeMobileSessions()
        this.ephemeralPin = undefined
        this.ephemeralPinExpiresAt = undefined
        this.ensurePairingPin()
      }
      const snapshot = this.snapshot()
      const qrSvg = snapshot.pairingUrl
        ? await QRCode.toString(snapshot.pairingUrl, { type: 'svg', margin: 1, width: 260 })
        : undefined
      return this.json(response, 200, {
        ok: true,
        ...this.desktopTunnelPayload(snapshot, qrSvg)
      })
    }

    if (request.method === 'POST' && url.pathname === '/desktop/pin/reset') {
      if (this.rejectUnlessDesktop(request, transportAddress, response)) return
      this.verifySameOrigin(request)
      if (this.storedPinState().pinConsent !== true) {
        return this.json(response, 400, { ok: false, error: 'A durable pairing password is not enabled.' })
      }
      const pin = this.generatePairingPin()
      if (!this.options.pairingPinStore?.save({ pin, pinConsent: true })) {
        return this.json(response, 500, { ok: false, error: 'Unable to save the pairing password.' })
      }
      this.revokeMobileSessions()
      const snapshot = this.snapshot()
      const qrSvg = snapshot.pairingUrl
        ? await QRCode.toString(snapshot.pairingUrl, { type: 'svg', margin: 1, width: 260 })
        : undefined
      return this.json(response, 200, {
        ok: true,
        ...this.desktopTunnelPayload(snapshot, qrSvg)
      })
    }

    if (request.method === 'POST' && url.pathname === '/desktop/tunnel/toggle') {
      if (this.rejectUnlessDesktop(request, transportAddress, response)) return
      this.verifySameOrigin(request)
      if (this.sessions.size > 0) {
        return this.json(response, 409, {
          ok: false,
          error: 'Disconnect the phone before switching connection modes.'
        })
      }
      let enable: boolean | undefined
      try {
        const bodyText = await readBody(request)
        if (bodyText) {
          const parsed = JSON.parse(bodyText) as { enable?: unknown }
          if (typeof parsed.enable === 'boolean') enable = parsed.enable
        }
      } catch {}
      // Report an in-progress switch honestly instead of answering with the
      // current (stale) snapshot the desktop UI cannot render.
      if (enable === true && this.tunnelLoading && !this.tunnelActive) {
        return this.json(response, 409, {
          ok: false,
          error: 'A tunnel switch is already in progress.'
        })
      }
      let snapshot: LanMobileBridgeSnapshot
      try {
        snapshot = await this.toggleTunnel(enable)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message.includes('Disconnect the phone')) {
          return this.json(response, 409, { ok: false, error: message })
        }
        throw error
      }
      const qrSvg = snapshot.pairingUrl
        ? await QRCode.toString(snapshot.pairingUrl, { type: 'svg', margin: 1, width: 260 })
        : undefined
      return this.json(response, 200, {
        ok: !snapshot.tunnelError,
        ...this.desktopTunnelPayload(snapshot, qrSvg)
      })
    }

    if (request.method === 'POST' && url.pathname === '/desktop/disconnect') {
      if (this.rejectUnlessDesktop(request, transportAddress, response)) return
      this.verifySameOrigin(request)
      for (const [token, session] of this.sessions) {
        this.suspendedSessions.set(token, session)
        this.resumableSessions.set(token, session)
      }
      this.sessions.clear()
      this.rotatePairingToken()
      this.syncConnected()
      return this.json(response, 200, { ok: true })
    }

    if (request.method === 'GET' && url.pathname === '/disconnected') {
      const migrationUrl = this.tunnelMigrationUrl(url, connectionMode)
      if (migrationUrl) return this.redirect(response, migrationUrl)
      return this.html(response, renderMobileReconnectPage(this.locale(), connectionMode, { productName: this.options.productName }))
    }

    if (request.method === 'GET' && url.pathname === '/reconnect') {
      const migrationUrl = this.tunnelMigrationUrl(url, connectionMode)
      if (migrationUrl) return this.redirect(response, migrationUrl)
      if (connectionMode === 'tunnel') {
        if (this.tunnelPinAcceptsReconnect()) {
          return this.html(response, renderPairingPinPage(this.locale(), this.options.productName))
        }
        return this.html(response, renderMobileReconnectPage(this.locale(), 'tunnel', { expired: true, productName: this.options.productName }))
      }
      // The phone that was just disconnected still holds its cookie. Restoring
      // that one session does not admit a neighbor who only knows the port.
      if (this.resumeSuspendedMobileSession(request) || this.mobileSessionActive(request)) {
        return this.redirect(response, '/')
      }
      this.options.onReconnectRequested?.()
      return this.html(response, renderMobileReconnectPage(this.locale(), 'lan', { resumeUnavailable: true, productName: this.options.productName }))
    }

    if (request.method === 'POST' && url.pathname === '/pair/retry') {
      this.verifySameOrigin(request)
      const migrationUrl = this.tunnelMigrationUrl(new URL('/reconnect', url), connectionMode)
      if (migrationUrl) return this.json(response, 200, { redirectUrl: migrationUrl })
      if (connectionMode === 'tunnel') {
        if (this.tunnelActive && this.tunnelPinAcceptsReconnect()) {
          if (!this.pairingTokenValid()) this.rotatePairingToken()
          this.pairingPinRevealed = true
        }
        this.options.onReconnectRequested?.()
        return this.json(response, 200, { ok: true, pinRequired: true })
      }
      if (this.resumeSuspendedMobileSession(request) || this.mobileSessionActive(request)) {
        return this.json(response, 200, { ok: true, reconnected: true })
      }
      this.options.onReconnectRequested?.()
      return this.json(response, 200, { ok: true, rescan: true })
    }

    if (request.method === 'GET' && url.pathname === '/pair') {
      const migrationUrl = this.tunnelMigrationUrl(url, connectionMode)
      if (migrationUrl) return this.redirect(response, migrationUrl)
      if (this.authorized(request, remoteAddress, connectionMode)) {
        response.statusCode = 302
        response.setHeader('location', '/')
        response.end()
        return
      }
      if (!this.validPairingToken(url.searchParams.get('token'))) {
        return this.text(response, 401, 'This pairing link is invalid or expired.')
      }
      if (connectionMode === 'lan') {
        this.issueSessionCookie(request, response, remoteAddress, 'lan')
        response.statusCode = 302
        response.setHeader('location', '/')
        response.end()
        return
      }
      if (this.tunnelActive) this.pairingPinRevealed = true
      return this.html(response, renderPairingPinPage(this.locale(), this.options.productName))
    }

    if (request.method === 'POST' && url.pathname === '/pair/verify') {
      this.verifySameOrigin(request)
      if (connectionMode !== 'tunnel') {
        return this.json(response, 400, { ok: false, error: 'PIN verification is only used for internet pairing.' })
      }
      const retryAfter = this.pinRetryAfterSeconds(remoteAddress)
      if (retryAfter) {
        response.setHeader('retry-after', String(retryAfter))
        return this.json(response, 429, { ok: false, error: 'Too many attempts.', retryAfter })
      }
      let pin = ''
      try {
        const parsed = JSON.parse(await readBody(request)) as { pin?: unknown }
        pin = typeof parsed.pin === 'string' ? parsed.pin.trim() : ''
      } catch {
        pin = ''
      }
      const view = this.readPairingPin()
      if (!view.pin || view.expired || !this.pinsEqual(pin, view.pin)) {
        if (view.expired || !view.pin) {
          return this.json(response, 401, { ok: false, error: 'expired', rescan: true })
        }
        this.recordPinFailure(remoteAddress)
        const limited = this.pinRetryAfterSeconds(remoteAddress)
        if (limited) {
          response.setHeader('retry-after', String(limited))
          return this.json(response, 429, { ok: false, error: 'Too many attempts.', retryAfter: limited })
        }
        return this.json(response, 401, { ok: false, error: 'Invalid pairing password.' })
      }
      this.clearPinFailures()
      this.issueSessionCookie(request, response, remoteAddress, 'tunnel')
      return this.json(response, 200, { ok: true })
    }

    if (!this.authorized(request, remoteAddress, connectionMode)) {
      this.rememberMobileContext(request, remoteAddress, connectionMode)
      if (!this.authorized(request, remoteAddress, connectionMode)) {
        if (request.method === 'GET' && url.pathname === '/') {
          const migrationUrl = this.tunnelMigrationUrl(url, connectionMode)
          if (migrationUrl) return this.redirect(response, migrationUrl)
          return this.html(response, renderMobileReconnectPage(this.locale(), connectionMode, { productName: this.options.productName }))
        }
        return this.text(response, 401, 'Pair your phone again.')
      }
    }
    if (request.method === 'GET' && url.pathname === '/api/status') {
      return this.json(response, 200, {
        connected: true,
        tunnelProvider: this.tunnelInstance?.provider,
        tunnelExpiresAt: this.tunnelExpiresAt
      })
    }
    if (request.method === 'GET' && url.pathname === '/') {
      return this.html(response, this.activeProduct?.renderPage?.(this.locale()) ?? renderMobilePage({ locale: this.locale(), productName: this.options.productName }))
    }
    if (request.method === 'GET' && url.pathname === '/api/session/stream') {
      this.verifyTrustedOrigin(request)
      const sessionId = url.searchParams.get('sessionId')
      if (!sessionId) return this.text(response, 400, 'Session id is required.')
      return this.streamSession(request, response, sessionId)
    }
    if (request.method === 'POST' && url.pathname === '/api/rpc') {
      this.verifySameOrigin(request)
      const input = JSON.parse(await readBody(request)) as { method?: unknown; payload?: unknown }
      const result = await this.dispatchMobileRpc(input)
      return this.json(response, result.status, result.body)
    }
    this.text(response, 404, 'Not found.')
  }

  private productTransport(): MobileProductTransport {
    return {
      port: () => this.port,
      channelToken: () => this.accessChannelToken,
      request: async (path, init) => {
        const base = this.options.harnessUrl()
        if (!base) throw new Error('Harness is not ready.')
        const url = new URL(path, base)
        if (url.origin !== new URL(base).origin) throw new Error('Mobile product request must remain on the Host origin.')
        return this.harnessFetch(url, init, base)
      },
      invoke: (endpoint, args) => this.invokeHarness(endpoint, args),
      forward: (method, payload) => this.forwardRpc(method, payload)
    }
  }

  private productRemoteAuthorized(request: IncomingMessage): boolean {
    try {
      return this.activeProduct?.authorizeRemote(request.headers) === true
    } catch {
      // Account lookup failures must deny access; do not log account headers or error secrets.
      console.warn('[mobile-product] Authorization check failed; remote access denied.')
      return false
    }
  }

  private async handleProductChannel(request: IncomingMessage, response: ServerResponse, url: URL, address: string): Promise<void> {
    const token = firstHeaderValue(request.headers['x-dsh-mobile-channel-token']) ?? ''
    if (!isLoopbackAddress(address) || !this.pinsEqual(token, this.accessChannelToken) || !this.productRemoteAuthorized(request)) {
      return this.json(response, 401, { ok: false, error: 'account_switched' })
    }
    this.remoteMuxUntil = this.now() + 120_000
    if (this.remoteMuxTimer) clearTimeout(this.remoteMuxTimer)
    this.remoteMuxTimer = setTimeout(() => { this.remoteMuxTimer = undefined; this.syncConnected() }, 120_000)
    this.remoteMuxTimer.unref?.()
    this.syncConnected()
    if (request.method === 'GET' && url.pathname === '/api/v1/status') return this.json(response, 200, { ok: true, accepted: true })
    if (request.method === 'POST' && url.pathname === '/api/v1/rpc') {
      let input: { method?: unknown; payload?: unknown }
      try { input = JSON.parse(await readBody(request)) as typeof input }
      catch (error) { return this.json(response, error instanceof Error && error.message.includes('too large') ? 413 : 400, { ok: false, error: 'Invalid mobile request.' }) }
      const result = await this.dispatchMobileRpc(input)
      return this.json(response, result.status, result.body)
    }
    if (request.method === 'GET' && url.pathname === '/api/v1/session/stream') {
      const sessionId = url.searchParams.get('sessionId')
      if (!sessionId) return this.text(response, 400, 'Session id is required.')
      return this.streamSession(request, response, sessionId, () => this.productRemoteAuthorized(request))
    }
    return this.json(response, 404, { ok: false, error: 'Not found.' })
  }

  private async dispatchMobileRpc(input: { method?: unknown; payload?: unknown }): Promise<{ status: number; body: MobileRpcResult }> {
    if (!input || typeof input !== 'object') return { status: 400, body: { ok: false, error: 'Invalid mobile request.' } }
    const custom = await this.activeProduct?.rpc?.(input, this.productTransport())
    if (custom) return { status: custom.ok ? 200 : 400, body: custom }
      if (input.method === 'interaction.pending') {
        const sessionId = requiredStringField(input.payload, 'sessionId')
        const pending = [...this.pendingQuestions.values()].find(
          (item) => item.sessionId === sessionId
        )
        return { status: 200, body: { ok: true, value: pending ?? null } }
      }
      if (input.method === 'interaction.answer') {
        const answer = parseQuestionResponse(input.payload)
        const pending = this.assertPendingQuestion(answer.rpcId, answer.sessionId)
        validateQuestionAnswers(pending, answer.answers)
        const result = await this.respondToQuestion(answer.rpcId, {
          kind: 'result',
          value: { answers: answer.answers }
        })
        return { status: result.ok ? 200 : 400, body: result }
      }
      if (input.method === 'interaction.cancel') {
        const rpcId = requiredStringField(input.payload, 'rpcId')
        const sessionId = requiredStringField(input.payload, 'sessionId')
        this.assertPendingQuestion(rpcId, sessionId)
        const result = await this.respondToQuestion(rpcId, {
          kind: 'rejected',
          error: {
            name: 'Error',
            message: 'the user closed this question request',
            code: 'cancelled'
          }
        })
        return { status: result.ok ? 200 : 400, body: result }
      }
      if (input.method === 'approval.pending') {
        const sessionId = requiredStringField(input.payload, 'sessionId')
        const pending = [...this.pendingApprovals.values()].find(
          (item) => item.sessionId === sessionId
        )
        return { status: 200, body: { ok: true, value: pending ?? null } }
      }
      if (input.method === 'approval.decide') {
        const rpcId = requiredStringField(input.payload, 'rpcId')
        const sessionId = requiredStringField(input.payload, 'sessionId')
        const outcome = requiredStringField(input.payload, 'outcome')
        if (outcome !== 'allowed-once' && outcome !== 'rejected') {
          throw new Error('Invalid outcome.')
        }
        this.assertPendingApproval(rpcId, sessionId)
        const result = await this.respondToApproval(rpcId, {
          kind: 'result',
          value: outcome
        })
        return { status: result.ok ? 200 : 400, body: result }
      }
      if (typeof input.method !== 'string' || !RPC_ALLOWLIST.has(input.method)) {
        return { status: 403, body: { ok: false, error: 'RPC method is not available on mobile.' } }
      }
      const result = await this.forwardRpc(input.method, input.payload ?? {})
      return { status: result.ok ? 200 : 400, body: result }
  }

  private locale(): 'en' | 'zh' {
    const value = this.options.locale
    return typeof value === 'function' ? value() : value ?? 'en'
  }

  private validPairingToken(candidate: string | null): boolean {
    if (!candidate || !this.pairingToken || !this.pairingExpiresAt) return false
    if (this.now() > this.pairingExpiresAt) return false
    const left = Buffer.from(candidate)
    const right = Buffer.from(this.pairingToken)
    return left.length === right.length && timingSafeEqual(left, right)
  }

  private authorized(
    request: IncomingMessage,
    remoteAddress: string,
    connectionMode: MobileConnectionMode
  ): boolean {
    const token = this.mobileToken(request)
    if (token && this.sessions.has(token)) return true
    if (connectionMode === 'tunnel') return false
    return [...this.sessions.values()].some((session) => session.remoteAddress === remoteAddress)
  }

  private mobileToken(request: IncomingMessage): string | undefined {
    return this.cookieValue(request, 'dsh_mobile')
  }

  /**
   * Restores one session the desktop disconnect suspended. Cookies that
   * `rememberMobileContext` recorded from an anonymous request are not eligible,
   * so a neighbor cannot mint a cookie and reconnect.
   */
  private resumeSuspendedMobileSession(request: IncomingMessage): boolean {
    const token = this.mobileToken(request)
    if (!token) return false
    const session = this.resumableSessions.get(token)
    if (!session) return false
    this.resumableSessions.delete(token)
    this.suspendedSessions.delete(token)
    this.sessions.set(token, session)
    return true
  }

  private mobileSessionActive(request: IncomingMessage): boolean {
    const token = this.mobileToken(request)
    return Boolean(token && this.sessions.has(token))
  }

  private rememberMobileContext(
    request: IncomingMessage,
    remoteAddress: string,
    connectionMode: MobileConnectionMode
  ): void {
    if (connectionMode === 'tunnel') return
    const token = this.mobileToken(request)
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return
    const sameDeviceIsActive = [...this.sessions.values()].some(
      (session) => session.remoteAddress === remoteAddress
    )
    if (sameDeviceIsActive) {
      this.sessions.set(token, { token, remoteAddress })
      this.suspendedSessions.delete(token)
      this.resumableSessions.delete(token)
      return
    }
    if (!this.suspendedSessions.has(token) && this.suspendedSessions.size >= 16) {
      const oldest = this.suspendedSessions.keys().next().value
      if (oldest) this.suspendedSessions.delete(oldest)
    }
    this.suspendedSessions.set(token, { token, remoteAddress })
  }

  private rejectUnlessDesktop(
    request: IncomingMessage,
    transportAddress: string,
    response: ServerResponse
  ): boolean {
    if (isLoopbackAddress(transportAddress) && this.hasDesktopSession(request)) return false
    this.text(response, 403, 'Desktop only.')
    return true
  }

  private consumeDesktopBootstrap(
    candidate: string | null,
    transportAddress: string,
    response: ServerResponse
  ): boolean {
    const expected = this.desktopBootstrapToken
    if (
      !isLoopbackAddress(transportAddress) ||
      !candidate ||
      !expected ||
      !this.pinsEqual(candidate, expected)
    ) {
      this.text(response, 403, 'Desktop only.')
      return false
    }
    this.desktopBootstrapToken = undefined
    response.setHeader(
      'set-cookie',
      `dsh_desktop=${this.desktopSessionToken}; HttpOnly; SameSite=Strict; Path=/`
    )
    response.statusCode = 303
    response.setHeader('location', '/desktop')
    response.end()
    return true
  }

  private hasDesktopSession(request: IncomingMessage): boolean {
    const token = this.cookieValue(request, 'dsh_desktop')
    return Boolean(token && this.pinsEqual(token, this.desktopSessionToken))
  }

  private cookieValue(request: IncomingMessage, name: string): string | undefined {
    const cookie = request.headers.cookie ?? ''
    return new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(cookie)?.[1]
  }

  private verifySameOrigin(request: IncomingMessage): void {
    this.verifyTrustedOrigin(request)
  }

  /**
   * Rejects browser-driven cross-site requests (CSRF / drive-by) against the
   * loopback-only desktop surface. The pairing window's own navigations and
   * same-origin fetches pass; requests without Fetch Metadata and Origin
   * headers (local tooling, tests) pass as well.
   */
  private verifyTrustedOrigin(request: IncomingMessage): void {
    const site = firstHeaderValue(request.headers['sec-fetch-site'])
    if (site && site !== 'same-origin' && site !== 'none') {
      throw new Error('Cross-site request rejected.')
    }
    const origin = request.headers.origin
    const host = request.headers.host
    if (origin && host && new URL(origin).host !== host) throw new Error('Cross-origin request rejected.')
  }

  private requestConnectionMode(
    request: IncomingMessage,
    transportAddress: string
  ): MobileConnectionMode {
    if (!isLoopbackAddress(transportAddress)) return 'lan'
    const host = (request.headers.host ?? '').split(':', 1)[0]?.toLowerCase() ?? ''
    const forwardedAddress = firstHeaderValue(request.headers['cf-connecting-ip'])
    const ray = firstHeaderValue(request.headers['cf-ray'])
    return isInternetTunnelHost(host) || Boolean(forwardedAddress && ray)
      ? 'tunnel'
      : 'lan'
  }

  private tunnelMigrationUrl(url: URL, connectionMode: MobileConnectionMode): string | undefined {
    if (connectionMode === 'tunnel' || !this.tunnelActive || !this.tunnelInstance?.url) return undefined
    return new URL(`${url.pathname}${url.search}`, this.tunnelInstance.url).toString()
  }

  /**
   * The Host session cookie for one Harness base, obtained once and reused.
   *
   * Since 0.1.2-alpha.1 every Host API call is authenticated before dispatch:
   * an unauthenticated caller gets 401, and the launch token is accepted only
   * as `GET /?token=...` on the root — never on an API path and never in an
   * Authorization header. The bridge is a server-side client, not a browser,
   * so it performs that exchange itself.
   *
   * The cookie is signed against the request authority, so every later call
   * has to reach the Host under the same `Host` value the exchange used. That
   * is why the bridge talks to the loopback base rather than forwarding the
   * phone's own authority.
   */
  private harnessCookie?: { base: string; cookie: string }

  private async harnessSession(base: string): Promise<string | undefined> {
    const supplied = this.options.harnessCookie?.()
    if (typeof supplied === 'string' && supplied.length > 0 && !/[\r\n]/u.test(supplied)) {
      this.harnessCookie = { base, cookie: supplied }
      return supplied
    }
    if (this.harnessCookie?.base === base) return this.harnessCookie.cookie
    const token = this.options.harnessAuthToken?.()
    if (token === undefined) return undefined
    const url = new URL('/', base)
    url.searchParams.set('token', token)
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000)
    })
    // The exchange answers 303 to a clean `/`; anything else means the token
    // was stale or already spent, and the caller surfaces the resulting 401.
    const cookie = cookiePair(response.headers.getSetCookie())
    if (cookie === undefined) return undefined
    this.harnessCookie = { base, cookie }
    return cookie
  }

  /**
   * Call the Host with the session cookie, exchanging the launch token first
   * and once more if the stored cookie has stopped being accepted.
   */
  private async harnessFetch(url: URL, init: RequestInit, base: string): Promise<Response> {
    const send = async (cookie: string | undefined): Promise<Response> => fetch(url, {
      ...init,
      headers: { ...init.headers, ...(cookie === undefined ? {} : { cookie }) }
    })
    let response = await send(await this.harnessSession(base))
    if (response.status === 401) {
      this.harnessCookie = undefined
      const retry = await this.harnessSession(base)
      if (retry !== undefined) response = await send(retry)
    }
    return response
  }

  /**
   * Translate one mobile method onto its Host endpoint and drive it.
   *
   * `session.history` is the one call the page cannot express directly: the
   * Host replaced open-ended history reads with a cursor-bounded page, and
   * refuses a `throughSeq` past the session's own cursor. The cursor lives on
   * the session list row, so the read is two calls here rather than a
   * protocol the page has to learn.
   */
  private async forwardRpc(method: string, payload: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }> {
    const fields = typeof payload === 'object' && payload !== null
      ? payload as Record<string, unknown>
      : {}

    if (method === 'workspace.list') {
      // The Host kept no unary workspace read: `workspace/follow` is a stream,
      // and its opening `baseline` frame is exactly the projection this call
      // used to return. The mux consumer keeps that baseline, so the answer is
      // whatever the carrier last observed.
      const snapshot = this.workspaceSnapshot
      if (snapshot === undefined) return { ok: false, error: 'Harness workspaces are not loaded yet.' }
      return { ok: true, value: snapshot }
    }

    if (method === 'session.history') {
      const sessionId = fields.sessionId
      const listed = await this.invokeHarness('session/list', { _request: {} })
      if (!listed.ok) return listed
      const items = (listed.value as {
        items?: {
          sessionId?: unknown
          projections?: { asOfSeq?: unknown; values?: unknown }
        }[]
      }).items ?? []
      const row = items.find((item) => item.sessionId === sessionId)
      const projections = row?.projections
      const throughSeq = projections?.asOfSeq
      if (typeof throughSeq !== 'number') return { ok: false, error: 'Harness has no cursor for this session.' }
      const page = await this.invokeHarness('session/page', {
        request: {
          address: { kind: 'session', sessionId },
          throughSeq,
          ...(typeof fields.maxMessages === 'number' ? { maxMessages: fields.maxMessages } : {})
        }
      })
      if (!page.ok) return page
      const value = page.value as { records?: unknown; hasMore?: unknown }
      if (!Array.isArray(value?.records)) {
        return { ok: false, error: 'Harness returned invalid session history.' }
      }
      // Harness 0.1.2 calls the durable entries `records` and serves
      // projections on the list row. Keep the stable mobile-page contract so
      // cached pages can still render messages, running state, and todos.
      return {
        ok: true,
        value: {
          events: value.records,
          projections,
          hasMore: value.hasMore === true
        }
      }
    }

    const route = HARNESS_ENDPOINTS[method]
    if (route === undefined) return { ok: false, error: 'RPC method is not available on mobile.' }
    return this.invokeHarness(route.endpoint, route.args(fields))
  }

  private async invokeHarness(
    endpoint: string,
    args: Record<string, unknown>
  ): Promise<{ ok: boolean; value?: unknown; error?: string }> {
    const base = this.options.harnessUrl()
    if (!base) return { ok: false, error: 'Harness is not ready.' }
    const rpcId = randomUUID()
    const response = await this.harnessFetch(new URL(`/api/${endpoint}`, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload: { args } }),
      signal: AbortSignal.timeout(30_000)
    }, base)
    if (!response.ok) return { ok: false, error: `Harness transport returned HTTP ${response.status}.` }
    const envelope = (await response.json()) as {
      rpcId?: unknown
      result?: { ok?: unknown; value?: unknown; error?: { message?: unknown } }
    }
    if (envelope.rpcId !== rpcId) return { ok: false, error: 'Harness RPC response did not match the request.' }
    if (envelope.result?.ok !== true) {
      const message = envelope.result?.error?.message
      return { ok: false, error: typeof message === 'string' ? message : 'Harness rejected the request.' }
    }
    return { ok: true, value: envelope.result.value }
  }

  /**
   * Reconciles everything that depends on a phone being attached. The mux
   * downlink exists purely to track questions raised for a mobile client, so
   * running it with no client meant reconnecting twice a second, forever, on
   * every desktop that never used the feature.
   */
  private syncConnected(): void {
    const connected = this.sessions.size > 0
    if (connected || this.now() < this.remoteMuxUntil) this.startMuxMonitor()
    else this.muxAbort?.abort()
    if (connected === this.lastConnected) return
    this.lastConnected = connected
    // Reconciliation runs off the request path, so a throwing observer must not
    // turn into an unhandled rejection that fails the request behind it.
    try {
      this.options.onConnectedChange?.(connected)
    } catch {
      // A renderer that went away mid-broadcast is not the bridge's problem.
    }
  }

  private startMuxMonitor(): void {
    if (this.muxTask) return
    const abort = new AbortController()
    this.muxAbort = abort
    this.muxTask = this.monitorMux(abort.signal).finally(() => {
      if (this.muxAbort === abort) {
        this.muxAbort = undefined
        this.muxTask = undefined
      }
    })
  }

  private async monitorMux(signal: AbortSignal): Promise<void> {
    let lastBase: string | undefined
    // A Harness that never accepts the downlink used to be retried at a flat
    // 500ms for as long as the app ran. Backing off turns a permanent failure
    // into two attempts a minute instead of a hundred.
    let backoffMs = MUX_RECONNECT_MS
    const backOff = async (): Promise<void> => {
      await waitFor(backoffMs, signal)
      backoffMs = Math.min(backoffMs * 2, MUX_RECONNECT_CAP_MS)
    }

    while (!signal.aborted) {
      const base = this.options.harnessUrl()
      if (!base) {
        this.pendingQuestions.clear()
        this.pendingApprovals.clear()
        await backOff()
        continue
      }
      if (base !== lastBase) {
        this.pendingQuestions.clear()
        this.pendingApprovals.clear()
        lastBase = base
        backoffMs = MUX_RECONNECT_MS
      }
      let openedAt: number | undefined
      try {
        await this.consumeMux(base, signal, () => {
          openedAt = this.now()
        })
        backoffMs = MUX_RECONNECT_MS
      } catch {
        if (signal.aborted) return
        this.pendingQuestions.clear()
        this.pendingApprovals.clear()
        // A connection that held for a while and then dropped is a transient
        // fault, not a Harness that refuses the downlink: retry promptly.
        if (openedAt !== undefined && this.now() - openedAt >= MUX_STABLE_MS) {
          backoffMs = MUX_RECONNECT_MS
        }
        await backOff()
      }
    }
  }

  private async consumeMux(
    base: string,
    signal: AbortSignal,
    onOpen?: () => void
  ): Promise<void> {
    // 0.1.2-alpha.1 replaced the event mux with the Gateway stream carrier:
    // one WebSocket multiplexing logical streams, each opened by name. The
    // forwarded-event stream is `$events`, and the upgrade itself is
    // authenticated, so it carries the same session cookie as the unary calls.
    const url = new URL(REMOTE_STREAM_MUX_PATH, base)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const cookie = await this.harnessSession(base)
    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(url, {
        headers: cookie === undefined ? {} : { cookie }
      })
      // `ws` raises 'error' asynchronously when close() aborts a still-CONNECTING
      // socket ("WebSocket was closed before the connection was established") —
      // exactly what finish() below does to unwind on abort. cleanup() has
      // already removed the real handleError listener by the time that fires,
      // so without a permanent sink here that self-inflicted error becomes an
      // unhandled 'error' event and crashes the process.
      socket.addEventListener('error', () => {})
      let settled = false
      const cleanup = (): void => {
        signal.removeEventListener('abort', handleAbort)
        socket.removeEventListener('open', handleOpen)
        socket.removeEventListener('message', handleMessage)
        socket.removeEventListener('close', handleClose)
        socket.removeEventListener('error', handleError)
      }
      const finish = (error?: Error): void => {
        if (settled) return
        settled = true
        cleanup()
        if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
          socket.close()
        }
        if (error) reject(error)
        else resolve()
      }
      const handleAbort = (): void => finish()
      const handleOpen = (): void => {
        onOpen?.()
        this.pendingQuestions.clear()
        this.pendingApprovals.clear()
        this.eventClientId = undefined
        // Two logical streams share this carrier: the forwarded events that
        // raise questions, and the workspace projection whose opening
        // `baseline` frame is the list the Host no longer serves unary.
        socket.send(JSON.stringify({
          type: 'open',
          streamId: EVENT_STREAM_ID,
          endpoint: REMOTE_EVENT_STREAM_ENDPOINT,
          payload: { args: {} }
        }))
        socket.send(JSON.stringify({
          type: 'open',
          streamId: WORKSPACE_STREAM_ID,
          endpoint: 'workspace/follow',
          payload: { args: {} }
        }))
      }
      const handleMessage = (event: { data: unknown }): void => {
        const data = event.data
        if (typeof data === 'string') this.consumeMuxEnvelope(data)
        else if (Buffer.isBuffer(data)) this.consumeMuxEnvelope(data.toString('utf8'))
      }
      const handleClose = (): void => {
        finish(signal.aborted ? undefined : new Error('Harness mux WebSocket closed.'))
      }
      const handleError = (): void => finish(new Error('Harness mux WebSocket failed.'))
      socket.addEventListener('open', handleOpen)
      socket.addEventListener('message', handleMessage)
      socket.addEventListener('close', handleClose, { once: true })
      socket.addEventListener('error', handleError, { once: true })
      signal.addEventListener('abort', handleAbort, { once: true })
      if (signal.aborted) handleAbort()
    })
  }

  /** Forward one native Harness session/follow stream to an authenticated phone as SSE. */
  private async streamSession(
    request: IncomingMessage,
    response: ServerResponse,
    sessionId: string,
    authorized?: () => boolean
  ): Promise<void> {
    const base = this.options.harnessUrl()
    if (!base) return this.text(response, 503, 'Harness is not ready.')
    const cookie = await this.harnessSession(base)
    if (authorized && !authorized()) return this.json(response, 401, { ok: false, error: 'account_switched' })
    const url = new URL(REMOTE_STREAM_MUX_PATH, base)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const streamId = `mobile-session-${randomUUID()}`
    const abort = new AbortController()
    this.sessionStreamAborts.add(abort)

    const projection = this.activeProduct?.sessionProjection?.(sessionId, new URL(request.url || '/', 'http://localhost').searchParams.get('view'))

    response.statusCode = 200
    response.setHeader('content-type', 'text/event-stream; charset=utf-8')
    response.setHeader('cache-control', 'no-store')
    response.setHeader('connection', 'keep-alive')
    response.flushHeaders()
    response.write('retry: 500\n\n')

    await new Promise<void>((resolve) => {
      const socket = new WebSocket(url, { headers: cookie === undefined ? {} : { cookie } })
      // `ws` raises 'error' asynchronously when close() aborts a still-CONNECTING
      // socket ("WebSocket was closed before the connection was established") —
      // exactly what finish() below does to unwind on abort. cleanup() has
      // already removed the real handleError listener by the time that fires,
      // so without a permanent sink here that self-inflicted error becomes an
      // unhandled 'error' event and crashes the process. consumeMux guards the
      // same close pattern with the identical sink; keep the two in lockstep.
      socket.addEventListener('error', () => {})
      let settled = false
      let authorizationTimer: ReturnType<typeof setInterval> | undefined
      const cleanup = (): void => {
        if (authorizationTimer) clearInterval(authorizationTimer)
        request.removeListener('close', finish)
        abort.signal.removeEventListener('abort', finish)
        socket.removeEventListener('open', handleOpen)
        socket.removeEventListener('message', handleMessage)
        socket.removeEventListener('close', handleClose)
        socket.removeEventListener('error', handleError)
        this.sessionStreamAborts.delete(abort)
      }
      const finish = (): void => {
        if (settled) return
        settled = true
        cleanup()
        if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) socket.close()
        if (!response.writableEnded) response.end()
        resolve()
      }
      const checkAuthorization = (): boolean => {
        if (settled) return false
        if (!authorized || authorized()) return true
        finish()
        return false
      }
      const handleOpen = (): void => {
        if (!checkAuthorization()) return
        socket.send(JSON.stringify({
          type: 'open',
          streamId,
          endpoint: 'session/follow',
          payload: {
            args: {
              request: { address: { kind: 'session', sessionId }, maxMessages: 100, ...(projection?.assistantStream ? { assistantStream: true } : {}) }
            }
          }
        }))
      }
      const handleMessage = (event: { data: unknown }): void => {
        if (!checkAuthorization()) return
        const text = typeof event.data === 'string'
          ? event.data
          : Buffer.isBuffer(event.data) ? event.data.toString('utf8') : undefined
        if (!text) return
        let frame: unknown
        try { frame = JSON.parse(text) } catch { return }
        if (!isRecord(frame) || frame.streamId !== streamId) return
        if (frame.type === 'item') {
          let value: unknown
          try { value = projection ? projection.project(frame.value) : frame.value }
          catch (error) { this.options.tunnelLog?.('Mobile stream projection failed: ' + (error instanceof Error ? error.message : 'unknown error')); finish(); return }
          if (value === undefined || !checkAuthorization()) return
          const eventName = isRecord(value) && value.type === 'snapshot' ? 'snapshot' : 'event'
          response.write(`event: ${eventName}\ndata: ${JSON.stringify(value)}\n\n`)
        } else if (frame.type === 'error' || frame.type === 'end') {
          finish()
        }
      }
      const handleClose = (): void => finish()
      const handleError = (): void => finish()
      request.once('close', finish)
      abort.signal.addEventListener('abort', finish, { once: true })
      socket.addEventListener('open', handleOpen)
      socket.addEventListener('message', handleMessage)
      socket.addEventListener('close', handleClose, { once: true })
      socket.addEventListener('error', handleError, { once: true })
      // Idle streams also expire; no frame can pass after authorization is lost.
      if (authorized) {
        authorizationTimer = setInterval(checkAuthorization, 1000)
        authorizationTimer.unref?.()
      }
      if (abort.signal.aborted) finish()
    })
  }

  /**
   * Consume one carrier frame.
   *
   * Every logical stream shares this socket, so a frame is routed by its
   * `streamId` first. The event stream replaces the old `server-request`
   * envelopes: a question now arrives as a `waterfall` frame carrying its own
   * `eventId`, which is also the id the phone answers with, and the opening
   * `ready` frame names the generation every answer has to quote.
   */
  private consumeMuxEnvelope(data: string): void {
    let frame: unknown
    try {
      frame = JSON.parse(data)
    } catch {
      return
    }
    if (!isRecord(frame) || frame.type !== 'item') return
    const value = frame.value
    if (frame.streamId === WORKSPACE_STREAM_ID) {
      // The phone filters its session list by this snapshot. A session created
      // after connect arrives as an increment, so keeping only the opening
      // baseline hides it until the follow stream reconnects.
      if (isRecord(value)) this.workspaceSnapshot = applyWorkspaceFollowFrame(this.workspaceSnapshot, value)
      return
    }
    if (frame.streamId !== EVENT_STREAM_ID || !isRecord(value)) return
    if (value.type === 'ready' && typeof value.clientId === 'string') {
      this.eventClientId = value.clientId
      return
    }
    if (value.type === 'waterfall' && value.event === USER_QUESTION_EVENT) {
      const eventId = typeof value.eventId === 'string' ? value.eventId : undefined
      const request = isRecord(value.request) ? value.request : undefined
      // The Agent identity travels on the frame, not in the request: the
      // gateway strips the live Agent and the cancellation signal before the
      // request crosses the wire. For a top-level session that identity is the
      // session id, which is what the phone pairs its answer with.
      const agentId = typeof value.agentId === 'string' ? value.agentId : undefined
      if (!eventId || !request || !agentId) return
      const pending = parsePendingQuestion(eventId, { ...request, sessionId: agentId })
      if (pending) this.pendingQuestions.set(eventId, pending)
      return
    }
    if (value.type === 'waterfall' && value.event === APPROVAL_EVENT) {
      const eventId = typeof value.eventId === 'string' ? value.eventId : undefined
      const request = isRecord(value.request) ? value.request : undefined
      const agentId = typeof value.agentId === 'string' ? value.agentId : undefined
      if (!eventId || !agentId) return
      // A reconnect replays the same eventId. Overwrite so the phone never
      // sees two cards for one grant.
      this.pendingApprovals.set(eventId, parsePendingApproval(eventId, agentId, request ?? {}))
      return
    }
    if (value.type === 'cancel' && typeof value.eventId === 'string') {
      this.pendingQuestions.delete(value.eventId)
      this.pendingApprovals.delete(value.eventId)
    }
  }

  private assertPendingQuestion(rpcId: string, sessionId: string): PendingMobileQuestion {
    const pending = this.pendingQuestions.get(rpcId)
    if (!pending || pending.sessionId !== sessionId) {
      throw new Error('This question request is no longer pending.')
    }
    return pending
  }

  /**
   * Settle one forwarded question.
   *
   * `/api/respond` went with the ApiProxy. A forwarded event is now settled
   * through the Gateway's own unary endpoint, which pairs the event with the
   * client generation that received it — so an answer sent after a reconnect
   * is refused rather than applied to a stale question.
   */
  private async respondToQuestion(
    eventId: string,
    outcome: Record<string, unknown>
  ): Promise<{ ok: boolean; value?: unknown; error?: string }> {
    const settled = await this.settleRemoteEvent(eventId, outcome)
    if (settled.ok) this.pendingQuestions.delete(eventId)
    return settled
  }

  private assertPendingApproval(rpcId: string, sessionId: string): PendingMobileApproval {
    const pending = this.pendingApprovals.get(rpcId)
    if (!pending || pending.sessionId !== sessionId) {
      throw new Error('This approval request is no longer pending.')
    }
    return pending
  }

  private async respondToApproval(
    eventId: string,
    outcome: Record<string, unknown>
  ): Promise<{ ok: boolean; value?: unknown; error?: string }> {
    const settled = await this.settleRemoteEvent(eventId, outcome)
    if (settled.ok) this.pendingApprovals.delete(eventId)
    return settled
  }

  /**
   * Settle one forwarded waterfall.
   *
   * `/api/respond` went with the ApiProxy. A forwarded event is now settled
   * through the Gateway's own unary endpoint, which pairs the event with the
   * client generation that received it — so an answer sent after a reconnect
   * is refused rather than applied to a stale request.
   */
  private async settleRemoteEvent(
    eventId: string,
    outcome: Record<string, unknown>
  ): Promise<{ ok: boolean; value?: unknown; error?: string }> {
    const clientId = this.eventClientId
    if (clientId === undefined) return { ok: false, error: 'Harness event stream is not connected.' }
    return this.invokeHarness(REMOTE_EVENT_RESULT_ENDPOINT, {
      clientId,
      eventId,
      outcome
    })
  }

  private html(response: ServerResponse, body: string): void {
    if (response.destroyed) return
    response.statusCode = 200
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(body)
  }

  private redirect(response: ServerResponse, location: string): void {
    response.statusCode = 302
    response.setHeader('location', location)
    response.end()
  }

  private text(response: ServerResponse, status: number, body: string): void {
    if (response.destroyed) return
    response.statusCode = status
    response.setHeader('content-type', 'text/plain; charset=utf-8')
    response.end(body)
  }

  private json(response: ServerResponse, status: number, body: unknown): void {
    if (response.destroyed) return
    if (response.headersSent) {
      response.end()
      return
    }
    response.statusCode = status
    response.setHeader('content-type', 'application/json; charset=utf-8')
    response.end(JSON.stringify(body))
  }
}

/**
 * The `name=value` pair of the first Set-Cookie header, ready for a Cookie
 * request header. The Host sets exactly one session cookie, host-only and
 * `SameSite=Strict`; its attributes are for browsers and are dropped here.
 * @param headers - raw Set-Cookie values from the exchange response.
 * @returns the cookie pair, or undefined when no cookie was set.
 */
export function cookiePair(headers: readonly string[]): string | undefined {
  for (const header of headers) {
    const pair = header.split(';', 1)[0]?.trim()
    if (pair !== undefined && pair.includes('=')) return pair
  }
  return undefined
}

export function preferredLanAddress(): string | undefined {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal && isPrivateAddress(entry.address)) return entry.address
    }
  }
  return undefined
}

export function normalizeRemoteAddress(address: string): string {
  return address.startsWith('::ffff:') ? address.slice(7) : address
}

export function isLoopbackAddress(address: string): boolean {
  return address === '::1' || address === '127.0.0.1'
}

export function isPrivateAddress(address: string): boolean {
  if (isLoopbackAddress(address)) return true
  if (/^10\./.test(address) || /^192\.168\./.test(address)) return true
  const match = /^172\.(\d+)\./.exec(address)
  if (match && Number(match[1]) >= 16 && Number(match[1]) <= 31) return true
  return /^f[cd][0-9a-f]{2}:/i.test(address) || /^fe8[0-9a-f]:/i.test(address)
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buffer.length
    if (bytes > MAX_BODY_BYTES) throw new Error('Request body is too large.')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  const first = Array.isArray(value) ? value[0] : value?.split(',', 1)[0]
  const normalized = first?.trim()
  return normalized || undefined
}

export function isInternetTunnelHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, '')
  return (
    (normalized.endsWith('.trycloudflare.com') && normalized !== 'api.trycloudflare.com') ||
    normalized.endsWith('.pinggy.link') ||
    normalized.endsWith('.pinggy-free.link') ||
    normalized.endsWith('.pinggy.online')
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface WorkspaceSnapshot extends Record<string, unknown> {
  items: unknown[]
}

function isWorkspaceSnapshot(value: unknown): value is WorkspaceSnapshot {
  return isRecord(value) && Array.isArray(value.items)
}

function workspaceIdOf(value: unknown): string | undefined {
  if (!isRecord(value) || typeof value.workspaceId !== 'string' || value.workspaceId.length === 0) return undefined
  return value.workspaceId
}

/**
 * Fold one `workspace/follow` frame into the snapshot `workspace.list` serves.
 *
 * The Host has no unary workspace read. The opening frame is a full baseline;
 * later frames are increments. Increments that arrive before a baseline are
 * ignored, because there is no projection to apply them to.
 */
export function applyWorkspaceFollowFrame(snapshot: unknown, frame: Record<string, unknown>): unknown {
  if (frame.type === 'baseline') return frame.value
  const current = isWorkspaceSnapshot(snapshot) ? snapshot : undefined
  if (current === undefined) return snapshot
  if (frame.type === 'upsert') {
    const workspaceId = workspaceIdOf(frame.workspace)
    if (workspaceId === undefined || !isRecord(frame.workspace)) return snapshot
    const items = current.items.slice()
    const index = items.findIndex((item) => workspaceIdOf(item) === workspaceId)
    if (index >= 0) items[index] = frame.workspace
    else items.push(frame.workspace)
    return { ...current, items }
  }
  if (frame.type === 'remove') {
    const workspaceId = typeof frame.workspaceId === 'string' ? frame.workspaceId : undefined
    if (workspaceId === undefined || workspaceId.length === 0) return snapshot
    return {
      ...current,
      items: current.items.filter((item) => workspaceIdOf(item) !== workspaceId)
    }
  }
  if (frame.type === 'order' && Array.isArray(frame.workspaceIds)) {
    const rank = new Map<string, number>()
    for (const [index, id] of frame.workspaceIds.entries()) {
      if (typeof id === 'string' && id.length > 0) rank.set(id, index)
    }
    const items = current.items.slice().sort((left, right) => {
      const leftRank = rank.get(workspaceIdOf(left) ?? '')
      const rightRank = rank.get(workspaceIdOf(right) ?? '')
      return (leftRank ?? Number.MAX_SAFE_INTEGER) - (rightRank ?? Number.MAX_SAFE_INTEGER)
    })
    return { ...current, items }
  }
  if (frame.type === 'archived' && Array.isArray(frame.archivedSessionIds)) {
    return { ...current, archivedSessionIds: frame.archivedSessionIds.slice() }
  }
  return snapshot
}

function requiredStringField(value: unknown, field: string): string {
  if (!isRecord(value) || typeof value[field] !== 'string' || !value[field]) {
    throw new Error(`Invalid ${field}.`)
  }
  return value[field]
}

function parsePendingQuestion(
  rpcId: string,
  payload: Record<string, unknown>
): PendingMobileQuestion | undefined {
  if (typeof payload.sessionId !== 'string' || !Array.isArray(payload.questions)) return undefined
  const questions: MobileQuestion[] = []
  for (const item of payload.questions.slice(0, 20)) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.question !== 'string') continue
    const question: MobileQuestion = { id: item.id, question: item.question }
    if (typeof item.detail === 'string') question.detail = item.detail
    if (typeof item.header === 'string') question.header = item.header
    if (typeof item.multiSelect === 'boolean') question.multiSelect = item.multiSelect
    if (typeof item.intent === 'string') question.intent = item.intent
    if (Array.isArray(item.options)) {
      question.options = item.options.slice(0, 50).flatMap((option) => {
        if (!isRecord(option) || typeof option.label !== 'string') return []
        return [{
          label: option.label,
          ...(typeof option.description === 'string' ? { description: option.description } : {})
        }]
      })
    }
    questions.push(question)
  }
  if (!questions.length) return undefined
  return { rpcId, sessionId: payload.sessionId, questions }
}

function parsePendingApproval(
  rpcId: string,
  sessionId: string,
  request: Record<string, unknown>
): PendingMobileApproval {
  const pending: PendingMobileApproval = { rpcId, sessionId }
  if (typeof request.toolName === 'string' && request.toolName.length > 0) {
    pending.toolName = request.toolName
  }
  if (typeof request.callId === 'string' && request.callId.length > 0) {
    pending.callId = request.callId
  }
  if (typeof request.reason === 'string' && request.reason.length > 0) {
    pending.reason = request.reason
  }
  const displayReason = parseDisplayReason(request.displayReason)
  if (displayReason !== undefined) pending.displayReason = displayReason
  return pending
}

function parseDisplayReason(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined
  const displayReason: Record<string, string> = {}
  for (const [locale, text] of Object.entries(value)) {
    if (typeof text === 'string' && text.length > 0) displayReason[locale] = text
  }
  return Object.keys(displayReason).length > 0 ? displayReason : undefined
}

function parseQuestionResponse(value: unknown): {
  rpcId: string
  sessionId: string
  answers: MobileQuestionAnswer[]
} {
  const rpcId = requiredStringField(value, 'rpcId')
  const sessionId = requiredStringField(value, 'sessionId')
  if (!isRecord(value) || !Array.isArray(value.answers) || value.answers.length > 20) {
    throw new Error('Invalid question answers.')
  }
  const answers = value.answers.map((item): MobileQuestionAnswer => {
    if (!isRecord(item) || typeof item.id !== 'string' || !Array.isArray(item.selected)) {
      throw new Error('Invalid question answer.')
    }
    const selected = item.selected.map((label) => {
      if (typeof label !== 'string') throw new Error('Invalid selected option.')
      return label
    })
    if (selected.length > 50) throw new Error('Too many selected options.')
    return {
      id: item.id,
      selected,
      ...(typeof item.custom === 'string' && item.custom.trim() ? { custom: item.custom } : {})
    }
  })
  return { rpcId, sessionId, answers }
}

function validateQuestionAnswers(
  pending: PendingMobileQuestion,
  answers: MobileQuestionAnswer[]
): void {
  if (answers.length !== pending.questions.length) throw new Error('Every question needs an answer or skip.')
  const answerById = new Map(answers.map((answer) => [answer.id, answer]))
  if (answerById.size !== answers.length) throw new Error('Duplicate question answer.')
  for (const question of pending.questions) {
    const answer = answerById.get(question.id)
    if (!answer) throw new Error('Every question needs an answer or skip.')
    const allowed = new Set((question.options ?? []).map((option) => option.label))
    if (answer.selected.some((label) => !allowed.has(label))) {
      throw new Error('Answer contains an unknown option.')
    }
    if (!question.multiSelect && answer.selected.length > 1) {
      throw new Error('Only one option can be selected.')
    }
  }
}

function waitFor(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timeout = setTimeout(done, milliseconds)
    function done(): void {
      clearTimeout(timeout)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}
