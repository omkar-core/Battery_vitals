// Shared ingest mapping for both telemetry gateways (`/api/telemetry` and
// `/api/data`). It preserves the documented flat shape while accepting the
// layered ESP32 packet, and never invents a live reading when a sensor failed.

import { sanitizeNumber, sanitizeString } from './security'
import { MQ2_POSSIBLE_GASES, MQ135_POSSIBLE_GASES } from './gasSensors'

const DHT_SOURCES = new Set(['DHT11_LIVE', 'EXTERNAL_REFERENCE', 'UNAVAILABLE'])

function pick(...values) {
  return values.find((value) => value !== undefined && value !== null)
}

function boolOrNull(value) {
  return typeof value === 'boolean' ? value : null
}

function sourceArray(value, fallback) {
  if (!Array.isArray(value)) return fallback
  const items = value
    .filter((item) => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12)
  return items.length > 0 ? items : fallback
}

function epochMs(value, fallback) {
  if (value == null || value === '') return fallback
  const numeric = Number(value)
  if (Number.isFinite(numeric) && numeric > 0) return numeric
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : fallback
}

function signedCurrentA(raw) {
  const current = sanitizeNumber(raw, -500000, 500000)
  if (current == null) return null
  // Documented REST unit is A; firmware direct packets use mA. Keep the
  // existing >30 heuristic so both gateways retain their published contract.
  return Math.abs(current) > 30 ? current / 1000 : current
}

function powerW(raw) {
  const power = sanitizeNumber(raw, -5000000, 5000000)
  if (power == null) return null
  return Math.abs(power) > 200 ? power / 1000 : power
}

export function buildTelemetryDocument(body = {}, { batteryId, now = new Date() } = {}) {
  const b = body.battery || body
  const g = body.gas || {}
  const e = body.environment || body.environmental || {}
  const n = body.network || {}

  const batteryVoltage = sanitizeNumber(
    pick(b.batteryVoltage, body.batteryVoltage, b.voltage, body.voltage),
    0,
    100
  )
  const shuntVoltage_mV = sanitizeNumber(
    pick(b.shuntVoltage_mV, body.shuntVoltage_mV),
    -320,
    320
  )
  const shuntVoltage =
    sanitizeNumber(pick(b.shuntVoltage, body.shuntVoltage), -0.32, 0.32) ??
    (shuntVoltage_mV != null ? shuntVoltage_mV / 1000 : null)

  let loadSupplyVoltage = sanitizeNumber(
    pick(b.loadSupplyVoltage, body.loadSupplyVoltage, b.busVoltage, body.busVoltage),
    0,
    100
  )
  if (loadSupplyVoltage == null && batteryVoltage != null && shuntVoltage != null) {
    loadSupplyVoltage = sanitizeNumber(batteryVoltage - shuntVoltage, 0, 100)
  }
  if (loadSupplyVoltage == null) {
    loadSupplyVoltage = sanitizeNumber(pick(b.loadVoltage, body.loadVoltage), 0, 100)
  }

  const current = signedCurrentA(pick(b.current, body.current))
  const loadCurrent =
    sanitizeNumber(pick(b.loadCurrent, body.loadCurrent), 0, 500) ??
    (current != null ? Math.abs(current) : null)
  const computedLoadPower =
    loadSupplyVoltage != null && loadCurrent != null
      ? Math.abs(loadSupplyVoltage * loadCurrent)
      : null
  const legacyPower = powerW(pick(b.power, body.power))
  const loadPower =
    sanitizeNumber(pick(b.loadPower, body.loadPower), 0, 5000) ??
    computedLoadPower ??
    (legacyPower != null ? Math.abs(legacyPower) : null)

  // DHT: live only when a valid fresh pair is present. External reference is
  // retained for display with an explicit source, never silently relabeled.
  const rawTemperature = sanitizeNumber(pick(e.temperature, body.temperature), -40, 150)
  const rawHumidity = sanitizeNumber(pick(e.humidity, body.humidity), 0, 100)
  const dhtOk = boolOrNull(pick(b.dht_ok, body.dht_ok, e.dht_ok))
  const rawDhtSource = String(
    pick(b.dht_source, body.dht_source, e.dht_source, e.source, b.dhtSource, body.dhtSource) || ''
  ).toUpperCase()
  let dhtSource = DHT_SOURCES.has(rawDhtSource) ? rawDhtSource : null
  if (dhtSource === 'UNAVAILABLE') {
    // already explicit
  } else if (dhtSource === 'EXTERNAL_REFERENCE') {
    // The physical DHT flag may be false while a valid reference is available.
    if (rawTemperature == null && rawHumidity == null) dhtSource = 'UNAVAILABLE'
  } else if (dhtOk === false) {
    dhtSource = 'UNAVAILABLE'
  } else if (dhtSource === 'DHT11_LIVE') {
    dhtSource =
      rawTemperature != null && rawHumidity != null ? 'DHT11_LIVE' : 'UNAVAILABLE'
  } else {
    dhtSource = rawTemperature != null || rawHumidity != null ? 'DHT11_LIVE' : 'UNAVAILABLE'
  }
  const temperature = dhtSource === 'UNAVAILABLE' ? null : rawTemperature
  const humidity = dhtSource === 'UNAVAILABLE' ? null : rawHumidity
  const sensorUpdatedAt = epochMs(
    pick(body.sensorUpdatedAt, body.sensor_updated_at, e.updatedAt, body.ts),
    now.getTime()
  )

  // MQ: raw ADC is the authoritative display value; ppm is only accepted when
  // the firmware says it was calibrated and the heater is not still warming.
  const gasWarm = boolOrNull(pick(body.gas_warm, g.warm))
  const rawMq2Index = sanitizeNumber(pick(g.index_mq2, body.mq2), 0, 10000)
  const rawMq135Index = sanitizeNumber(pick(g.index_mq135, body.mq135), 0, 10000)
  const mq2Adc =
    sanitizeNumber(pick(g.mq2_adc, body.mq2_adc, g.raw_mq2), 0, 4095) ??
    (rawMq2Index != null && rawMq2Index <= 4095 ? rawMq2Index : null)
  const mq135Adc =
    sanitizeNumber(pick(g.mq135_adc, body.mq135_adc, g.raw_mq135), 0, 4095) ??
    (rawMq135Index != null && rawMq135Index <= 4095 ? rawMq135Index : null)
  const mq2Index = rawMq2Index ?? mq2Adc
  const mq135Index = rawMq135Index ?? mq135Adc
  const mq2Calibrated = boolOrNull(pick(body.mq2_calibrated, g.mq2_calibrated)) ?? false
  const mq135Calibrated = boolOrNull(pick(body.mq135_calibrated, g.mq135_calibrated)) ?? false
  const mq2Ppm =
    mq2Calibrated && gasWarm !== false
      ? sanitizeNumber(pick(body.mq2_ppm, g.mq2_ppm), 0, 1000000)
      : null
  const mq135Ppm =
    mq135Calibrated && gasWarm !== false
      ? sanitizeNumber(pick(body.mq135_ppm, g.mq135_ppm), 0, 1000000)
      : null
  const mq2PossibleGases = sourceArray(
    pick(body.mq2_possible_gases, g.mq2_possible_gases),
    MQ2_POSSIBLE_GASES
  )
  const mq135PossibleGases = sourceArray(
    pick(body.mq135_possible_gases, g.mq135_possible_gases),
    MQ135_POSSIBLE_GASES
  )

  const timestamp = now.getTime()
  const document = {
    batteryId,
    deviceId: sanitizeString(body.deviceId || 'BV001', 30),
    firmware: sanitizeString(body.firmware, 20),
    mac: sanitizeString(body.mac, 40),
    uptime: sanitizeNumber(pick(b.uptime, body.uptime), 0, 100000000),
    uptimeMs: sanitizeNumber(pick(b.uptimeMs, body.uptimeMs), 0, 100000000000),
    voltage: batteryVoltage,
    batteryVoltage,
    busVoltage: loadSupplyVoltage,
    loadSupplyVoltage,
    loadVoltage: loadSupplyVoltage,
    shuntVoltage,
    shuntVoltage_mV:
      shuntVoltage_mV ?? (shuntVoltage != null ? shuntVoltage * 1000 : null),
    current,
    current_mA: pick(b.current_mA, body.current_mA, current != null ? current * 1000 : null),
    loadCurrent,
    power: loadPower,
    loadPower,
    soc: sanitizeNumber(pick(b.soc, body.soc), 0, 100),
    soh:
      b.soh_valid === true || (b.soh_valid !== false && sanitizeNumber(b.resistance, 0, 1000) > 0)
        ? sanitizeNumber(pick(b.soh, body.soh), 0, 100)
        : null,
    temperature,
    humidity,
    dht_ok:
      dhtSource === 'DHT11_LIVE'
        ? dhtOk ?? true
        : dhtSource === 'UNAVAILABLE'
          ? false
          : dhtOk,
    dht_source: dhtSource,
    ina_ok:
      typeof pick(b.ina_ok, body.ina_ok) === 'boolean'
        ? pick(b.ina_ok, body.ina_ok)
        : null,
    sensorUpdatedAt,
    gas_warm: gasWarm,
    mq2: mq2Index,
    mq2_adc: mq2Adc,
    mq2_ppm: mq2Ppm,
    mq2_calibrated: mq2Calibrated,
    mq2_possible_gases: mq2PossibleGases,
    mq135: mq135Index,
    mq135_adc: mq135Adc,
    mq135_ppm: mq135Ppm,
    mq135_calibrated: mq135Calibrated,
    mq135_possible_gases: mq135PossibleGases,
    gasIndex: {
      mq2: mq2Index,
      mq135: mq135Index,
      mq2_adc: mq2Adc,
      mq135_adc: mq135Adc,
      mq2_ppm: mq2Ppm,
      mq135_ppm: mq135Ppm,
      mq2_calibrated: mq2Calibrated,
      mq135_calibrated: mq135Calibrated,
      mq2_possible_gases: mq2PossibleGases,
      mq135_possible_gases: mq135PossibleGases,
      warm: gasWarm,
    },
    safety: sanitizeString(
      String(b.safety || body.state || body.safety || '').toUpperCase(),
      20
    ),
    bhi: sanitizeNumber(pick(body.risk?.bhi, body.bhi, b.bhi), 0, 100),
    opDirection: sanitizeString(
      String(b.op || body.opDirection || body.op || '').toUpperCase(),
      20
    ),
    resistance: sanitizeNumber(pick(b.resistance, body.resistance), 0, 1000),
    profile: sanitizeString(pick(b.profile, body.profile), 20),
    outputs: {
      auto: body.outputs?.auto ?? (body.auto_mode != null ? Boolean(body.auto_mode) : null),
      red: body.outputs?.red ?? (body.red_led != null ? Boolean(body.red_led) : null),
      yellow: body.outputs?.yellow ?? (body.yellow_led != null ? Boolean(body.yellow_led) : null),
      green: body.outputs?.green ?? (body.green_led != null ? Boolean(body.green_led) : null),
      buzzer: body.outputs?.buzzer ?? (body.buzzer != null ? Boolean(body.buzzer) : null),
    },
    network: {
      rssi: sanitizeNumber(pick(n.rssi, body.wifi_rssi), -150, 0),
      heap: sanitizeNumber(pick(n.heap, body.free_heap), 0, 10000000),
      ip: sanitizeString(n.ip || body.ip || '', 40),
    },
    timestamp,
    receivedAt: now.toISOString(),
    freshness: { receivedAt: timestamp, ageMs: 0, stale: false },
    dV_dt: sanitizeNumber(pick(b.dV_dt, body.dV_dt), -60, 60),
    dT_dt: sanitizeNumber(pick(b.dT_dt, body.dT_dt), -60, 60),
    mq2_rise: sanitizeNumber(pick(b.mq2_rise, body.mq2_rise), -20000, 20000),
    energyWh: sanitizeNumber(pick(b.energyWh, body.energyWh), 0, 1000000),
    cycles: sanitizeNumber(pick(b.cycles, body.cycles), 0, 100000),
    errors: sanitizeNumber(pick(b.errors, body.errors), 0, 4294967295),
  }

  // Preserve the signed direction while the requested card displays magnitude.
  if (document.current != null && !document.opDirection) {
    document.opDirection =
      document.current > 0.05 ? 'DISCHARGE' : document.current < -0.05 ? 'CHARGE' : 'IDLE'
  }

  return document
}
