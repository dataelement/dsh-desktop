export const DESKTOP_BOOT_PATH = '/api/desktop/boot'

/** Serve the same live injection table as the authenticated Harness index. */
export function registerDesktopBootRoute(ctx) {
  ctx.inject(['webServer'], webCtx => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      auth: 'required',
      path: DESKTOP_BOOT_PATH,
      handler(req, res, peer) {
        res.setHeader('cache-control', 'no-store')
        if (req.method !== 'GET') {
          res.writeHead(405, { allow: 'GET' })
          res.end()
          return
        }
        // WebServer authenticates before dispatch and supplies this request's Peer.
        // Never substitute the global owner Peer for an authenticated guest.
        if (!peer) {
          res.writeHead(401)
          res.end('unauthorized')
          return
        }
        const body = JSON.stringify({ injections: webCtx.webServer.collectIndexInjections(peer) })
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(body)
      }
    }))
  })
}
