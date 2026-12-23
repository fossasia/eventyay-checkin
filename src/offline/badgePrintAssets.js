import { normalizeServerUrl, resolveServerUrl } from '@/utils/serverUrl'

export const PRINT_ASSET_PATHS = {
  regular: '/static/fonts/OpenSans-Regular.ttf',
  bold: '/static/fonts/OpenSans-Bold.ttf',
  italic: '/static/fonts/OpenSans-Italic.ttf',
  boldItalic: '/static/fonts/OpenSans-BoldItalic.ttf',
  and: '/static/fonts/AND-Regular.ttf',
  arabic: '/static/fonts/NotoNaskhArabic-Regular.ttf',
  arabicBold: '/static/fonts/NotoNaskhArabic-Bold.ttf',
  devanagari: '/static/fonts/NotoSansDevanagari-Regular.ttf',
  devanagariBold: '/static/fonts/NotoSansDevanagari-Bold.ttf',
  cjk: '/static/fonts/NotoSansCJKsc-Regular.otf',
  thai: '/static/fonts/NotoSansThai-Regular.ttf',
  hebrew: '/static/fonts/NotoSansHebrew-Regular.ttf',
  fallback: '/static/fonts/DroidSansFallbackFull.ttf',
  poweredByDark: '/static/pretixpresale/pdf/powered_by_eventyay_dark.png',
  poweredByWhite: '/static/pretixpresale/pdf/powered_by_eventyay_white.png'
}

let pendingPrintSync = null

export function setPendingPrintSync(context) {
  pendingPrintSync = context?.url && context?.apitoken ? { ...context } : null
}

function joinUrl(baseUrl, path) {
  const base = resolveServerUrl(baseUrl).replace(/\/+$/, '')
  if (/^https?:\/\//i.test(path)) {
    try {
      const parsed = new URL(path)
      return `${base}${parsed.pathname}${parsed.search}`
    } catch {
      return path
    }
  }
  return `${base}${path.startsWith('/') ? path : `/${path}`}`
}

// A stalled request must not block the offline sync forever.
const ASSET_FETCH_TIMEOUT_MS = 30000

// resolveServerUrl can rewrite the configured server to the page origin, so accept both.
function isServerOrigin(baseUrl, url) {
  try {
    const { origin } = new URL(url)
    return [normalizeServerUrl(baseUrl), resolveServerUrl(baseUrl)].some(
      (serverUrl) => new URL(serverUrl).origin === origin
    )
  } catch {
    return false
  }
}

async function fetchAssetBytes(baseUrl, apitoken, pathOrUrl) {
  const raw = String(pathOrUrl || '').trim()
  if (!raw) {
    return null
  }
  const url = /^https?:\/\//i.test(raw) ? raw : joinUrl(baseUrl, raw)
  const headers = { Accept: 'application/pdf, image/*, font/ttf, application/octet-stream, */*' }
  // Layouts can carry an absolute background URL on another host: never send the device token there.
  if (isServerOrigin(baseUrl, url)) {
    headers.Authorization = `Device ${apitoken}`
  }
  // Not AbortSignal.timeout(): it is missing in some browsers this app still builds for.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ASSET_FETCH_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      credentials: 'omit',
      headers,
      signal: controller.signal
    })
    if (!response.ok) {
      return null
    }
    const buffer = await response.arrayBuffer()
    if (!buffer.byteLength) {
      return null
    }
    return new Uint8Array(buffer)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function bytesToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

function layoutList(index) {
  if (!index?.layouts) {
    return []
  }
  if (index.layouts instanceof Map) {
    return [...index.layouts.values()]
  }
  return Object.values(index.layouts)
}

export async function syncBadgePrintAssets(index, { url, apitoken, organizer, eventSlug } = {}) {
  if (!index || !url || !apitoken || !organizer || !eventSlug) {
    return
  }

  for (const layout of layoutList(index)) {
    const layoutId = layout?.id
    if (!layoutId || layout.backgroundPdf) {
      continue
    }
    const endpointPath = `/api/v1/organizers/${organizer}/events/${eventSlug}/badgelayouts/${layoutId}/background/`
    let bytes = await fetchAssetBytes(url, apitoken, endpointPath)
    if (!bytes && layout.background) {
      bytes = await fetchAssetBytes(url, apitoken, layout.background)
    }
    if (bytes) {
      layout.backgroundPdf = bytesToBase64(bytes)
    }
  }

  const assets = { ...(index.printAssets || {}) }
  for (const [key, path] of Object.entries(PRINT_ASSET_PATHS)) {
    if (assets[key]) {
      continue
    }
    const bytes = await fetchAssetBytes(url, apitoken, path)
    if (bytes) {
      assets[key] = bytesToBase64(bytes)
    }
  }
  index.printAssets = assets
}

export async function flushPendingPrintSync(index, apitoken) {
  const context = pendingPrintSync
  if (!context) {
    return
  }
  await syncBadgePrintAssets(index, {
    url: context.url,
    apitoken: apitoken || context.apitoken,
    organizer: context.organizer,
    eventSlug: context.eventSlug
  })
  pendingPrintSync = null
}
