import { PrismaClient } from '@prisma/client'
import dns from 'node:dns'
import net from 'node:net'
import tls from 'node:tls'

const FALLBACK_DNS_SERVERS = ['8.8.8.8', '1.1.1.1', '9.9.9.9']
const DNS_CACHE_TTL_MS = 5 * 60 * 1000
const PRISMA_LOG_LEVELS: Array<'error' | 'warn'> =
  process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error']

interface BridgeState {
  port: number
  server: net.Server
  targetHost: string
  targetPort: number
  cachedIp: string | null
  cachedAt: number
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaConfiguredV2: boolean | undefined
  prismaInitPromise: Promise<PrismaClient> | undefined
  neonDnsBridge: BridgeState | undefined
}

async function resolveWithFallbackDns(hostname: string, bridge?: BridgeState): Promise<string> {
  if (bridge?.cachedIp && Date.now() - bridge.cachedAt < DNS_CACHE_TTL_MS) {
    return bridge.cachedIp
  }

  const resolver = new dns.Resolver()
  resolver.setServers(FALLBACK_DNS_SERVERS)

  let ip: string | null = null
  try {
    const v4 = await new Promise<string[]>((resolve, reject) =>
      resolver.resolve4(hostname, (err, addresses) => (err ? reject(err) : resolve(addresses)))
    )
    if (v4.length > 0) ip = v4[0]
  } catch {
    // Fall back to IPv6 if IPv4 resolution fails
  }

  if (!ip) {
    const v6 = await new Promise<string[]>((resolve, reject) =>
      resolver.resolve6(hostname, (err, addresses) => (err ? reject(err) : resolve(addresses)))
    )
    if (v6.length > 0) ip = v6[0]
  }

  if (!ip) {
    throw new Error(`Fallback DNS failed to resolve ${hostname}`)
  }

  if (bridge) {
    bridge.cachedIp = ip
    bridge.cachedAt = Date.now()
  }
  return ip
}

async function ensureNeonTlsBridge(targetHost: string, targetPort: number): Promise<number> {
  if (
    globalForPrisma.neonDnsBridge &&
    globalForPrisma.neonDnsBridge.targetHost === targetHost &&
    globalForPrisma.neonDnsBridge.targetPort === targetPort &&
    globalForPrisma.neonDnsBridge.server.listening
  ) {
    return globalForPrisma.neonDnsBridge.port
  }

  // Pre-resolve IP once so the bridge fails fast if genuinely offline
  const initialIp = await resolveWithFallbackDns(targetHost)

  const state: BridgeState = {
    port: 0,
    server: null as unknown as net.Server,
    targetHost,
    targetPort,
    cachedIp: initialIp,
    cachedAt: Date.now(),
  }

  const server = net.createServer((clientSocket) => {
    const pendingChunks: Buffer[] = []
    let upstreamReady = false
    let upstreamSocket: tls.TLSSocket | null = null

    const onEarlyData = (chunk: Buffer) => {
      if (!upstreamReady) {
        pendingChunks.push(chunk)
      }
    }
    clientSocket.on('data', onEarlyData)

    const cleanup = () => {
      clientSocket.off('data', onEarlyData)
      if (!clientSocket.destroyed) clientSocket.destroy()
      if (upstreamSocket && !upstreamSocket.destroyed) upstreamSocket.destroy()
    }

    clientSocket.on('error', cleanup)
    clientSocket.on('close', () => {
      if (upstreamSocket && !upstreamSocket.destroyed) upstreamSocket.destroy()
    })

    resolveWithFallbackDns(targetHost, state)
      .then((ip) => {
        const rawSocket = net.connect(targetPort, ip, () => {
          // PostgreSQL SSLRequest: length (8) + code (80877103)
          const sslReq = Buffer.alloc(8)
          sslReq.writeInt32BE(8, 0)
          sslReq.writeInt32BE(80877103, 4)
          rawSocket.write(sslReq)
        })

        rawSocket.once('error', () => {
          state.cachedIp = null
          cleanup()
        })

        rawSocket.once('data', (resp) => {
          if (resp.toString('utf8', 0, 1) !== 'S') {
            cleanup()
            return
          }

          const tlsSocket = tls.connect(
            {
              socket: rawSocket,
              servername: targetHost,
            },
            () => {
              upstreamReady = true
              upstreamSocket = tlsSocket
              clientSocket.off('data', onEarlyData)

              for (const chunk of pendingChunks) {
                if (!tlsSocket.writableEnded) tlsSocket.write(chunk)
              }
              pendingChunks.length = 0

              clientSocket.pipe(tlsSocket)
              tlsSocket.pipe(clientSocket)
            }
          )

          tlsSocket.on('error', () => {
            state.cachedIp = null
            cleanup()
          })
          tlsSocket.on('close', cleanup)
        })
      })
      .catch(() => {
        state.cachedIp = null
        cleanup()
      })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (addr && typeof addr === 'object') {
        state.port = addr.port
        state.server = server
        server.unref()
        globalForPrisma.neonDnsBridge = state
        resolve()
      } else {
        reject(new Error('Failed to bind local Prisma TLS bridge'))
      }
    })
  })

  return state.port
}

async function createConfiguredPrismaClient(): Promise<PrismaClient> {
  const rawUrl = process.env.DATABASE_URL
  if (!rawUrl) {
    return new PrismaClient({ log: PRISMA_LOG_LEVELS })
  }

  try {
    const parsed = new URL(rawUrl)
    const hostname = parsed.hostname
    const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'

    if (!isLocalHost && hostname) {
      let systemDnsOk = false
      try {
        await dns.promises.lookup(hostname)
        systemDnsOk = true
      } catch {
        systemDnsOk = false
      }

      if (!systemDnsOk) {
        const targetPort = parsed.port ? Number(parsed.port) : 5432
        const bridgePort = await ensureNeonTlsBridge(hostname, targetPort)

        parsed.hostname = '127.0.0.1'
        parsed.port = String(bridgePort)
        parsed.searchParams.set('sslmode', 'disable')
        if (!parsed.searchParams.has('connect_timeout')) {
          parsed.searchParams.set('connect_timeout', '30')
        }
        if (!parsed.searchParams.has('pool_timeout')) {
          parsed.searchParams.set('pool_timeout', '30')
        }

        console.warn(
          `[Prisma] System DNS failed for ${hostname}; routing via local verified TLS bridge (127.0.0.1:${bridgePort})`
        )

        return new PrismaClient({
          log: PRISMA_LOG_LEVELS,
          datasources: {
            db: { url: parsed.toString() },
          },
        })
      }
    }
  } catch (err) {
    console.warn('[Prisma] Fallback DNS bridge check skipped:', err)
  }

  return new PrismaClient({ log: PRISMA_LOG_LEVELS })
}

async function ensurePrismaClient(): Promise<PrismaClient> {
  if (globalForPrisma.prisma && globalForPrisma.prismaConfiguredV2) {
    return globalForPrisma.prisma
  }
  if (!globalForPrisma.prismaInitPromise) {
    const staleClient = globalForPrisma.prisma
    globalForPrisma.prisma = undefined
    globalForPrisma.prismaInitPromise = createConfiguredPrismaClient()
      .then((client) => {
        if (staleClient && staleClient !== client) {
          void staleClient.$disconnect().catch(() => {})
        }
        globalForPrisma.prisma = client
        globalForPrisma.prismaConfiguredV2 = true
        return client
      })
      .catch((err) => {
        globalForPrisma.prismaInitPromise = undefined
        throw err
      })
  }
  return globalForPrisma.prismaInitPromise
}

// Kick off initialization eagerly on module import
void ensurePrismaClient().catch(() => {
  // Retried automatically on first database query
})

const delegateCache = new Map<string | symbol, any>()

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    if (globalForPrisma.prisma && globalForPrisma.prismaConfiguredV2) {
      const value = (globalForPrisma.prisma as any)[prop]
      return typeof value === 'function' ? value.bind(globalForPrisma.prisma) : value
    }

    if (typeof prop === 'symbol') {
      return undefined
    }

    if (typeof prop === 'string' && prop.startsWith('$')) {
      return (...args: any[]) =>
        ensurePrismaClient().then((client) => {
          const fn = (client as any)[prop]
          return typeof fn === 'function' ? fn.apply(client, args) : fn
        })
    }

    let cachedDelegate = delegateCache.get(prop)
    if (!cachedDelegate) {
      cachedDelegate = new Proxy(
        {},
        {
          get(_dTarget, method) {
            return (...args: any[]) =>
              ensurePrismaClient().then((client) => {
                const delegate = (client as any)[prop]
                const fn = delegate?.[method]
                if (typeof fn !== 'function') {
                  throw new TypeError(`prisma.${String(prop)}.${String(method)} is not a function`)
                }
                return fn.apply(delegate, args)
              })
          },
        }
      )
      delegateCache.set(prop, cachedDelegate)
    }
    return cachedDelegate
  },
})

export default prisma

