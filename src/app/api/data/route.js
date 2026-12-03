import { NextResponse } from 'next/server'
import { getDB } from '../../../lib/mongodb'
import { getLatestTelemetry, updateLatestTelemetry } from '../../../lib/firebaseAdmin'
import { checkRateLimit, getClientIp } from '../../../lib/rateLimit'
import { sanitizeString } from '../../../lib/security'
import { handleError } from '../../../lib/errorHandler'
import { requirePermission } from '../../../lib/auth'
import { PERMISSIONS } from '../../../lib/permissions'
import { validateTelemetry, computeSafety } from '../../../lib/batterySafety'
import { loadEngineConfig, loadEngineConfigForDevice } from '../../../lib/safetyConfig'
import { buildTelemetryDocument } from '../../../lib/telemetryDocument'

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 })
}

export async function POST(request) {
  try {
    await requirePermission(request, PERMISSIONS.VIEW_TELEMETRY)
    const ip = getClientIp(request)
    const rateCheck = checkRateLimit(`data_post_${ip}`, 120, 60000)
    if (!rateCheck.success) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: { 'Retry-After': String(rateCheck.retryAfter || 60) } }
      )
    }

    const d = await request.json().catch(() => ({}))
    if (!d.batteryId) {
      return NextResponse.json({ error: 'batteryId is required in request body' }, { status: 400 })
    }
    const batteryId = sanitizeString(d.batteryId, 30)
    const now = new Date()
    const document = buildTelemetryDocument(d, { batteryId, now })

    // The persistence gateway must never store a frame the deterministic engine
    // has not validated. Safety truth is computed once here and reused by every
    // downstream consumer (live dashboard, history, alerts, AI diagnostics).
    const { clean, issues } = validateTelemetry(document)
    const safety = computeSafety(clean, await loadEngineConfigForDevice(batteryId).catch(() => loadEngineConfig()))
    document.safetyState = safety.state
    document.riskScore = safety.score
    document.safetyViolations = safety.violations.map((v) => v.rule?.code).filter(Boolean)
    if (issues.some((i) => i.code !== 'ok')) {
      document.validationIssues = issues
        .filter((i) => i.code !== 'ok')
        .map((i) => ({ field: i.field, code: i.code }))
    }

    // 1. Write to Firebase Realtime Database
    await updateLatestTelemetry(batteryId, document)

    // 2. Write to MongoDB
    try {
      const db = await getDB()
      await db.collection('live_data').updateOne(
        { batteryId },
        { $set: document },
        { upsert: true }
      )
      await db.collection('readings').insertOne(document)
    } catch (dbErr) {
      console.warn('MongoDB save in data POST failed:', dbErr.message)
    }

    return NextResponse.json(
      { success: true, ts: now.getTime() },
      { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store, max-age=0' } }
    )
  } catch (error) {
    console.error('data save error:', error)
    return handleError(error, request)
  }
}

export async function GET(request) {
  try {
    const ip = getClientIp(request)
    const rateCheck = checkRateLimit(`data_get_${ip}`, 120, 60000)
    if (!rateCheck.success) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: { 'Retry-After': String(rateCheck.retryAfter || 60) } }
      )
    }

    const { searchParams } = new URL(request.url)
    const batteryIdParam = searchParams.get('batteryId')
    if (!batteryIdParam) {
      return NextResponse.json({ error: 'batteryId query parameter is required' }, { status: 400 })
    }
    const batteryId = sanitizeString(batteryIdParam, 30)

    let data = await getLatestTelemetry(batteryId)
    if (data && data.liveVerified === false) {
      data = null
    }
    if (!data) {
      const db = await getDB()
      const recentCutoff = Date.now() - 30000
      data = await db.collection('live_data').findOne({
        batteryId,
        deviceId: { $nin: ['device_esp32_001', 'ESP32_TEST', 'mock_device', 'test_device', null] },
        isMock: { $ne: true },
        mock: { $ne: true },
        synthetic: { $ne: true },
        source: { $ne: 'mock' },
        $or: [
          { timestamp: { $gte: recentCutoff } },
          { timestamp: { $gte: new Date(recentCutoff) } },
        ],
      })
    }

    if (!data) return NextResponse.json({ error: 'No data yet' }, { status: 404 })
    return NextResponse.json({ success: true, data: telemetryShape(data) })
  } catch (error) {
    return handleError(error, request)
  }
}

function firstNumber(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return null
}

function firstEpoch(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue
    const numeric = Number(value)
    if (Number.isFinite(numeric) && numeric > 0) return numeric
    const parsed = new Date(value).getTime()
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function firstArray(value, fallback) {
  if (!Array.isArray(value)) return fallback
  const items = value
    .filter((item) => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12)
  return items.length > 0 ? items : fallback
}

export function telemetryShape(d = {}) {
  const b = d.battery && typeof d.battery === 'object' ? d.battery : d
  const env = d.environment || d.environmental || {}
  const gas = d.gasIndex || d.gas || {}
  const op = String(d.opDirection || b.op || '').toLowerCase()

  const batteryVoltage = firstNumber(b.batteryVoltage, b.voltage, d.batteryVoltage, d.voltage)
  const shuntVoltage_mV = firstNumber(
    b.shuntVoltage_mV,
    d.shuntVoltage_mV,
    gas.shuntVoltage_mV
  )
  const shuntVoltage =
    firstNumber(b.shuntVoltage, d.shuntVoltage) ??
    (shuntVoltage_mV != null ? shuntVoltage_mV / 1000 : null)
  const loadSupplyVoltage =
    firstNumber(
      b.loadSupplyVoltage,
      b.busVoltage,
      b.loadVoltage,
      d.loadSupplyVoltage,
      d.busVoltage,
      d.loadVoltage
    ) ??
    (batteryVoltage != null && shuntVoltage != null
      ? batteryVoltage - shuntVoltage
      : null)
  const current = firstNumber(b.current, d.current)
  const loadCurrent =
    firstNumber(b.loadCurrent, d.loadCurrent) ??
    (current != null ? Math.abs(current) : null)
  const loadPower =
    firstNumber(b.loadPower, d.loadPower) ??
    (loadSupplyVoltage != null && loadCurrent != null
      ? Math.abs(loadSupplyVoltage * loadCurrent)
      : null)
  const power = firstNumber(b.power, d.power) ?? loadPower

  const mq2Adc = firstNumber(
    gas.mq2_adc,
    d.mq2_adc,
    gas.raw_mq2,
    gas.index_mq2 != null && Number(gas.index_mq2) <= 4095 ? gas.index_mq2 : null,
    d.mq2 != null && Number(d.mq2) <= 4095 ? d.mq2 : null
  )
  const mq135Adc = firstNumber(
    gas.mq135_adc,
    d.mq135_adc,
    gas.raw_mq135,
    gas.index_mq135 != null && Number(gas.index_mq135) <= 4095 ? gas.index_mq135 : null,
    d.mq135 != null && Number(d.mq135) <= 4095 ? d.mq135 : null
  )
  const mq2 = firstNumber(gas.index_mq2, d.mq2, mq2Adc)
  const mq135 = firstNumber(gas.index_mq135, d.mq135, mq135Adc)
  const gasWarm =
    typeof gas.warm === 'boolean'
      ? gas.warm
      : typeof d.gas_warm === 'boolean'
        ? d.gas_warm
        : null
  const mq2Calibrated =
    typeof gas.mq2_calibrated === 'boolean'
      ? gas.mq2_calibrated
      : typeof d.mq2_calibrated === 'boolean'
        ? d.mq2_calibrated
        : false
  const mq135Calibrated =
    typeof gas.mq135_calibrated === 'boolean'
      ? gas.mq135_calibrated
      : typeof d.mq135_calibrated === 'boolean'
        ? d.mq135_calibrated
        : false
  const mq2Ppm =
    mq2Calibrated && gasWarm !== false
      ? firstNumber(gas.mq2_ppm, d.mq2_ppm)
      : null
  const mq135Ppm =
    mq135Calibrated && gasWarm !== false
      ? firstNumber(gas.mq135_ppm, d.mq135_ppm)
      : null

  const rawSource = String(
    env.dht_source || env.source || d.dht_source || d.dhtSource || ''
  ).toUpperCase()
  const temperature = firstNumber(env.temperature, d.temperature)
  const humidity = firstNumber(env.humidity, d.humidity)
  const dhtSource =
    rawSource === 'EXTERNAL_REFERENCE' || rawSource === 'UNAVAILABLE'
      ? rawSource
      : rawSource === 'DHT11_LIVE' || (temperature != null && humidity != null && d.dht_ok !== false)
        ? 'DHT11_LIVE'
        : 'UNAVAILABLE'
  const sensorUpdatedAt = firstEpoch(
    env.updatedAt,
    env.sensorUpdatedAt,
    d.sensorUpdatedAt,
    d.timestamp,
    d.ts
  )
  const timestamp = firstEpoch(d.timestamp, d.ts, d.receivedAt)
  const ageMs = sensorUpdatedAt != null ? Math.max(0, Date.now() - sensorUpdatedAt) : null
  const stale =
    typeof d.freshness?.stale === 'boolean'
      ? d.freshness.stale
      : ageMs != null
        ? ageMs > 60000
        : true
  const gasStatus =
    gasWarm === false
      ? 'WARMING'
      : mq2Adc == null
        ? 'UNAVAILABLE'
        : mq2Adc > 3000
          ? 'HIGH'
          : mq2Adc > 1500
            ? 'ELEVATED'
            : 'NORMAL'

  return {
    gas: {
      index_mq2: mq2,
      mq2_adc: mq2Adc,
      mq2_ppm: mq2Ppm,
      mq2_calibrated: mq2Calibrated,
      mq2_possible_gases: firstArray(
        gas.mq2_possible_gases || d.mq2_possible_gases,
        ['LPG', 'propane', 'methane', 'hydrogen', 'smoke']
      ),
      status_mq2: gasStatus,
      index_mq135: mq135,
      mq135_adc: mq135Adc,
      mq135_ppm: mq135Ppm,
      mq135_calibrated: mq135Calibrated,
      mq135_possible_gases: firstArray(
        gas.mq135_possible_gases || d.mq135_possible_gases,
        ['ammonia', 'benzene', 'alcohol', 'smoke', 'CO2-related air-quality changes']
      ),
      warm: gasWarm,
    },
    environment: {
      temperature: dhtSource === 'UNAVAILABLE' ? null : temperature,
      humidity: dhtSource === 'UNAVAILABLE' ? null : humidity,
      dht_source: dhtSource,
      source: dhtSource,
      dht_ok: d.dht_ok !== false && dhtSource === 'DHT11_LIVE',
      updatedAt: sensorUpdatedAt,
      sensorUpdatedAt,
    },
    battery: {
      voltage: batteryVoltage,
      batteryVoltage,
      loadSupplyVoltage,
      busVoltage: loadSupplyVoltage,
      loadVoltage: loadSupplyVoltage,
      shuntVoltage,
      shuntVoltage_mV:
        shuntVoltage_mV ?? (shuntVoltage != null ? shuntVoltage * 1000 : null),
      current,
      loadCurrent,
      power,
      loadPower,
      soc: firstNumber(b.soc, d.soc),
      soh: firstNumber(b.soh, d.soh),
      safety: d.safetyState || d.safety || b.safety || null,
      op,
      resistance: firstNumber(b.resistance, d.resistance),
      profile: d.profile || b.profile,
      phase: d.phase,
      cycles: firstNumber(b.cycles, d.cycles),
      chemistry: d.chemistry,
      energyWh: firstNumber(b.energyWh, d.energyWh),
      ina_ok: typeof d.ina_ok === 'boolean' ? d.ina_ok : b.ina_ok,
      dht_ok: d.dht_ok !== false && dhtSource === 'DHT11_LIVE',
      dht_source: dhtSource,
      sensorUpdatedAt,
    },
    risk: { bhi: firstNumber(d.bhi, b.bhi) },
    network: d.network || {},
    outputs: d.outputs || {},
    firmware: d.firmware || d.mac || '--',
    uptime: d.uptime || '--',
    errors: d.errors ?? '--',
    mac: d.mac || '--',
    dV_dt: d.dV_dt ?? b.dV_dt ?? null,
    dT_dt: d.dT_dt ?? b.dT_dt ?? null,
    dataLoss: d.network?.packetLoss ?? d.dataLoss ?? '--',
    cpu: d.cpu,
    temp: d.temp,
    batteryVoltage,
    loadSupplyVoltage,
    loadCurrent,
    loadPower,
    shuntVoltage_mV:
      shuntVoltage_mV ?? (shuntVoltage != null ? shuntVoltage * 1000 : null),
    dht_source: dhtSource,
    sensorUpdatedAt,
    timestamp,
    receivedAt: d.receivedAt || null,
    freshness: { receivedAt: sensorUpdatedAt, ageMs, stale },
    ts: timestamp,
  }
}