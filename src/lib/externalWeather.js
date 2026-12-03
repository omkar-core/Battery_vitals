import 'server-only'
import { sanitizeString } from './security'

// Server-side external weather fallback. Used for display only when the DHT11
// has no live reading; it is never merged into the deterministic safety engine.
const PROVIDER_URL = 'https://api.openweathermap.org/data/2.5/weather'
const DEFAULT_CACHE_MS = 10 * 60 * 1000
const DEFAULT_FRESHNESS_MS = 30 * 60 * 1000

let cache = { key: null, fetchedAt: 0, data: null }
let inflight = null

function boundedMs(value, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(60 * 60 * 1000, Math.max(60 * 1000, n))
}

function unavailable(reason) {
  return {
    available: false,
    source: 'EXTERNAL_REFERENCE',
    status: 'UNAVAILABLE',
    reason,
  }
}

function isFresh(observedAt, freshnessMs, now = Date.now()) {
  return Number.isFinite(observedAt) && observedAt > 0 && now - observedAt <= freshnessMs
}

function readConfig() {
  const apiKey = process.env.WEATHER_API_KEY
  const lat = Number(process.env.WEATHER_LAT)
  const lon = Number(process.env.WEATHER_LON)
  if (!apiKey || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  return {
    apiKey,
    lat,
    lon,
    location: sanitizeString(process.env.WEATHER_LOCATION || '', 80),
    cacheMs: boundedMs(process.env.WEATHER_CACHE_MS, DEFAULT_CACHE_MS),
    freshnessMs: boundedMs(process.env.WEATHER_FRESHNESS_MS, DEFAULT_FRESHNESS_MS),
  }
}

async function fetchWeather(config) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 4000)
  try {
    const url = new URL(PROVIDER_URL)
    url.searchParams.set('lat', String(config.lat))
    url.searchParams.set('lon', String(config.lon))
    url.searchParams.set('units', 'metric')
    url.searchParams.set('appid', config.apiKey)

    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    })
    if (!response.ok) throw new Error(`provider returned ${response.status}`)

    const json = await response.json()
    const temperature = Number(json?.main?.temp)
    const humidity = Number(json?.main?.humidity)
    if (!Number.isFinite(temperature) || !Number.isFinite(humidity)) {
      throw new Error('provider response missing temperature/humidity')
    }
    if (temperature < -40 || temperature > 150 || humidity < 0 || humidity > 100) {
      throw new Error('provider response outside plausible range')
    }

    const observedAt = Number(json?.dt) * 1000
    const fetchedAt = Date.now()
    return {
      available: isFresh(observedAt, config.freshnessMs, fetchedAt),
      source: 'EXTERNAL_REFERENCE',
      status: isFresh(observedAt, config.freshnessMs, fetchedAt)
        ? 'EXTERNAL_REFERENCE'
        : 'UNAVAILABLE',
      provider: 'openweathermap',
      temperature,
      humidity,
      location:
        config.location ||
        sanitizeString(json?.name || `${config.lat.toFixed(3)},${config.lon.toFixed(3)}`, 80),
      latitude: config.lat,
      longitude: config.lon,
      observedAt: Number.isFinite(observedAt) ? observedAt : null,
      fetchedAt,
      ageMs: Number.isFinite(observedAt) ? Math.max(0, fetchedAt - observedAt) : null,
      freshnessMs: config.freshnessMs,
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function getExternalWeatherReference() {
  const config = readConfig()
  if (!config) return unavailable('NOT_CONFIGURED')

  const key = `${config.lat.toFixed(4)},${config.lon.toFixed(4)}`
  const now = Date.now()
  if (cache.key === key && cache.data && now - cache.fetchedAt < config.cacheMs) {
    if (cache.data.available && !isFresh(cache.data.observedAt, config.freshnessMs, now)) {
      return {
        ...cache.data,
        available: false,
        status: 'UNAVAILABLE',
        ageMs: Math.max(0, now - cache.data.observedAt),
      }
    }
    return cache.data
  }

  if (inflight) return inflight

  inflight = (async () => {
    try {
      const data = await fetchWeather(config)
      cache = { key, fetchedAt: Date.now(), data }
      return data
    } catch (error) {
      // A cached observation can still be displayed while it is within the
      // defined freshness window; otherwise the environment is UNAVAILABLE.
      if (
        cache.key === key &&
        cache.data?.available &&
        isFresh(cache.data.observedAt, config.freshnessMs)
      ) {
        return {
          ...cache.data,
          cached: true,
          ageMs: Math.max(0, Date.now() - cache.data.observedAt),
        }
      }
      console.warn('External weather reference unavailable:', error.message)
      return unavailable('PROVIDER_UNAVAILABLE')
    } finally {
      inflight = null
    }
  })()

  return inflight
}
