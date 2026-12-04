// Shared normalization for raw ESP32 telemetry packets.
//
// The ESP32 firmware writes a flat packet directly to Firebase RTDB
// (`live_data/BAT001`). That packet differs from the API document shape:
//   - `current` is in milliamps (mA)
//   - `power` is in milliwatts (mW)
//   - `timestamp` is `millis()` UPTIME, not an epoch timestamp
//   - `state`, `op`, `mq2`, `mq135`, `wifi_rssi`, `free_heap` are top-level
//
// This module converts those packets into the shape every route and page
// expects, without inventing any values that the device did not report.

import { inferBatteryProfile, calculateAutoSOC, getBatteryProfile } from './batteryProfiles'
import { calculateRemainingRuntime } from './rulModel'
import { MQ2_POSSIBLE_GASES, MQ135_POSSIBLE_GASES } from './gasSensors'

export { MQ2_POSSIBLE_GASES, MQ135_POSSIBLE_GASES } from './gasSensors'

const NUMBER_FIELDS = [
  'voltage',
  'soc',
  'soh',
  'bhi',
  'temperature',
  'humidity',
  'cycles',
  'energyWh',
  'phase',
  'resistance',
  'dV_dt',
  'dT_dt',
  'errors',
]

const SAFETY_MAP = {
  SAFE: 'SAFE',
  CAUTION: 'CAUTION',
  WARNING: 'WARNING',
  CRITICAL: 'CRITICAL',
  EMERGENCY: 'EMERGENCY',
  SENSOR_FAULT: 'SENSOR_FAULT',
}

const MOCK_DEVICE_IDS = new Set([
  'ESP32_TEST',
  'mock_device',
  'test_device',
  'device_esp32_001',
])

export function isMockTelemetryPacket(p) {
  if (!p || typeof p !== 'object') return false
  if (p.isMock === true || p.mock === true || p.synthetic === true) return true
  if (String(p.source || '').toLowerCase() === 'mock') return true
  if (p.deviceId && MOCK_DEVICE_IDS.has(String(p.deviceId))) return true
  return false
}

export function extractEpochMs(p) {
  if (!p || typeof p !== 'object') return null
  for (const candidate of [p.ts, p.timestamp, p.receivedAt]) {
    if (candidate == null || candidate === '') continue
    const n = Number(candidate)
    if (Number.isFinite(n) && n > 1e12) return n
    if (typeof candidate === 'string') {
      const parsed = new Date(candidate).getTime()
      if (Number.isFinite(parsed) && parsed > 1e12) return parsed
    }
  }
  return null
}

function isRawEsp32Packet(p) {
  if (!p || typeof p !== 'object') return false
  // API-shaped / already-normalized documents carry nested objects and metadata.
  if (p.battery && typeof p.battery === 'object') return false
  if (p.gasIndex && typeof p.gasIndex === 'object') return false
  if (p.gas && typeof p.gas === 'object') return false
  if (p.environment && typeof p.environment === 'object') return false
  if (p.receivedAt || p.freshness || p.sensorUpdatedAt) return false
  // Raw ESP32 packets always carry these firmware fields
  return (
    p.state !== undefined ||
    p.op !== undefined ||
    p.mq2 !== undefined ||
    p.mq135 !== undefined ||
    (p.wifi_rssi !== undefined && p.free_heap !== undefined)
  )
}

function num(v) {
  if (v == null || v === '' || isNaN(Number(v))) return null
  return Number(v)
}

function mapState(s) {
  const key = String(s || '').toUpperCase()
  return SAFETY_MAP[key] || null
}

function normalizeStringArray(value, fallback) {
  if (!Array.isArray(value)) return fallback
  const items = value
    .filter((v) => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, 12)
  return items.length > 0 ? items : fallback
}

export function normalizeEsp32Packet(packet, { now = Date.now() } = {}) {
  if (isMockTelemetryPacket(packet)) return null
  if (!isRawEsp32Packet(packet)) return packet

  const p = packet
  const rawCurrent = num(p.current)
  const rawPower = num(p.power)
  const rawTimestamp = num(p.timestamp)
  const uptimeMs =
    num(p.uptimeMs) ?? (rawTimestamp != null && rawTimestamp <= 1e12 ? rawTimestamp : null)

  const isV15Packet =
    (typeof p.firmware === 'string' && /^15\./.test(p.firmware)) ||
    p.temp_source !== undefined

  // INA219 electrical mapping (explicit fields take precedence):
  //   battery terminal V = INA219 bus + shunt
  //   PWM load supply V  = INA219 bus (controller IN+)
  // `voltage` stays the battery-terminal alias for backward compatibility.
  // Note: ESP32 firmware uses updateNode(), so older v13/v14 keys (e.g.
  // batteryVoltage: 0, mq2_adc, dht_source) can linger in RTDB when v15.1.0
  // writes flat `voltage`/`mq2`/`temp_source`. Prefer live v15 keys when active.
  const shuntVoltage =
    num(p.shuntVoltage) ?? (num(p.shuntVoltage_mV) != null ? num(p.shuntVoltage_mV) / 1000 : null)
  const shuntVoltage_mV =
    num(p.shuntVoltage_mV) ?? (shuntVoltage != null ? shuntVoltage * 1000 : null)
  const explicitBatteryV = num(p.batteryVoltage)
  const rawV = num(p.voltage)
  const batteryVoltage = isV15Packet
    ? rawV ?? explicitBatteryV
    : explicitBatteryV != null && (explicitBatteryV > 0.05 || rawV == null || rawV <= 0.05)
      ? explicitBatteryV
      : rawV ?? explicitBatteryV
  const explicitLoadSupplyV = num(p.loadSupplyVoltage) ?? num(p.busVoltage)
  const derivedBusV =
    batteryVoltage != null && shuntVoltage != null
      ? batteryVoltage - shuntVoltage
      : num(p.loadVoltage) ?? batteryVoltage
  const loadSupplyVoltage = isV15Packet
    ? derivedBusV
    : explicitLoadSupplyV != null && (explicitLoadSupplyV > 0.05 || derivedBusV == null || derivedBusV <= 0.05)
      ? explicitLoadSupplyV
      : derivedBusV
  const voltage = batteryVoltage

  // Auto-infer battery profile and chemistry from terminal voltage
  const inferred = inferBatteryProfile(voltage)
  const profileId = p.profile_id || p.profileId || (inferred.inferred ? inferred.profileId : null)
  const profile = p.profile || (inferred.inferred ? (inferred.profile?.name || inferred.cellType) : null)
  const activeProfile = profileId ? getBatteryProfile(profileId) : inferred.profile

  // SOH is only trusted when it is genuinely derived from a live resistance
  // measurement under load. The firmware boot default (100%) must never be
  // presented as real telemetry.
  const rawSoh = num(p.soh)
  const currentAmps = rawCurrent != null ? Math.abs(rawCurrent / 1000) : 0
  const resistanceValue = num(p.resistance)
  const sohMeasured =
    p.soh_valid === true ||
    (p.soh_valid === false ? false : (resistanceValue > 0 && currentAmps >= 0.05))
  const soh = sohMeasured && rawSoh != null ? rawSoh : null

  // Auto calculate SOC from OCV if hardware reported null or uncalibrated default
  const rawSoc = num(p.soc)
  const autoSocObj = calculateAutoSOC(voltage, activeProfile || profileId)
  const soc = (rawSoc != null && rawSoc > 0 && rawSoc <= 100) ? rawSoc : (autoSocObj.soc ?? rawSoc)

  const bhi = num(p.bhi)
  const sensorTemperature = num(p.temperature)
  const sensorHumidity = num(p.humidity)
  const dhtOkFlag = p.dht_ok !== undefined ? !!p.dht_ok : null
  const rawDhtSource = String(p.dht_source || p.dhtSource || '').toUpperCase()
  const rawTempSource = String(p.temp_source || '').toLowerCase()
  const validTemperature = sensorTemperature != null && sensorTemperature >= -40 && sensorTemperature <= 150
  const validHumidity = sensorHumidity != null && sensorHumidity >= 0 && sensorHumidity <= 100
  // Fresh live readings only. NaN/null packets are never silently filled with
  // an old cached value. External reference is attached server-side (or via
  // v15.1.0 temp_source="ambient_weather_api" when dht_ok=true).
  let dhtSource
  if (rawTempSource === 'cell_sensor') {
    dhtSource = dhtOkFlag !== false && validTemperature ? 'DHT11_LIVE' : 'UNAVAILABLE'
  } else if (rawTempSource === 'ambient_weather_api') {
    dhtSource = dhtOkFlag === true && validTemperature ? 'EXTERNAL_REFERENCE' : 'UNAVAILABLE'
  } else {
    const dhtLive =
      dhtOkFlag !== false &&
      rawDhtSource !== 'UNAVAILABLE' &&
      (rawDhtSource === 'DHT11_LIVE'
        ? validTemperature && validHumidity
        : rawDhtSource === 'EXTERNAL_REFERENCE'
          ? false
          : validTemperature)
    dhtSource = dhtLive
      ? 'DHT11_LIVE'
      : rawDhtSource === 'EXTERNAL_REFERENCE' && validTemperature
        ? 'EXTERNAL_REFERENCE'
        : 'UNAVAILABLE'
  }
  const temperature = dhtSource === 'UNAVAILABLE' ? null : sensorTemperature
  const humidity = dhtSource === 'UNAVAILABLE' ? null : sensorHumidity
  const safety = mapState(p.state || p.safety)
  const op = String(p.op || '').toUpperCase()

  const currentA = rawCurrent != null ? rawCurrent / 1000 : null
  const powerW = rawPower != null ? rawPower / 1000 : null
  // loadCurrent is the absolute battery-to-load magnitude requested by the UI;
  // `current` keeps the signed value for charge/discharge direction.
  const explicitLoadCurrent = num(p.loadCurrent)
  const derivedLoadCurrent = currentA != null ? Math.abs(currentA) : null
  const loadCurrent = isV15Packet
    ? derivedLoadCurrent ?? explicitLoadCurrent
    : explicitLoadCurrent != null && (explicitLoadCurrent > 0 || derivedLoadCurrent == null || derivedLoadCurrent === 0)
      ? explicitLoadCurrent
      : derivedLoadCurrent
  const explicitLoadPower = num(p.loadPower)
  const derivedLoadPower =
    loadSupplyVoltage != null && loadCurrent != null
      ? Math.abs(loadSupplyVoltage * loadCurrent)
      : powerW != null
        ? Math.abs(powerW)
        : null
  const loadPower = isV15Packet
    ? derivedLoadPower ?? explicitLoadPower
    : explicitLoadPower != null && (explicitLoadPower > 0 || derivedLoadPower == null || derivedLoadPower === 0)
      ? explicitLoadPower
      : derivedLoadPower

  // Raw ADC is authoritative for the gas cards. Legacy scaled values are only
  // a fallback; ppm is exposed only when the firmware marked it calibrated.
  const mq2Adc = isV15Packet ? (num(p.mq2) ?? num(p.mq2_adc)) : (num(p.mq2_adc) ?? num(p.mq2))
  const mq135Adc = isV15Packet ? (num(p.mq135) ?? num(p.mq135_adc)) : (num(p.mq135_adc) ?? num(p.mq135))
  const gasWarm = p.gas_warm !== undefined ? !!p.gas_warm : null
  const mq2Calibrated = isV15Packet ? false : (p.mq2_calibrated !== undefined ? !!p.mq2_calibrated : null)
  const mq135Calibrated = isV15Packet
    ? (p.mq135_calibrated === true || (gasWarm === true && num(p.mq135_ppm) != null && num(p.mq135_ppm) > 0))
    : (p.mq135_calibrated !== undefined ? !!p.mq135_calibrated : null)
  const mq2Ppm =
    mq2Calibrated && gasWarm !== false && num(p.mq2_ppm) != null && num(p.mq2_ppm) > 0
      ? num(p.mq2_ppm)
      : null
  const mq135Ppm =
    mq135Calibrated && gasWarm !== false && num(p.mq135_ppm) != null && num(p.mq135_ppm) > 0
      ? num(p.mq135_ppm)
      : null
  const mq2PossibleGases = normalizeStringArray(p.mq2_possible_gases, MQ2_POSSIBLE_GASES)
  const mq135PossibleGases = normalizeStringArray(p.mq135_possible_gases, MQ135_POSSIBLE_GASES)
  const resolvedEpoch = extractEpochMs(p) ?? (now != null && Number.isFinite(Number(now)) && Number(now) > 0 ? Number(now) : null)
  const sensorUpdatedAt = num(p.sensorUpdatedAt) ?? resolvedEpoch

  // Calculate estimated remaining discharge runtime based on circuit load
  const remainingRuntime = calculateRemainingRuntime({
    soc,
    voltage,
    currentA,
    capacityAh: activeProfile?.capacityAh || inferred.capacityAh,
    dVdt: num(p.dV_dt),
    chemistry: activeProfile?.chemistry || inferred.chemistry,
  })

  const battery = { voltage }

  for (const f of NUMBER_FIELDS) {
    if (p[f] !== undefined) battery[f] = num(p[f])
  }

  battery.voltage = batteryVoltage
  battery.batteryVoltage = batteryVoltage
  battery.busVoltage = loadSupplyVoltage
  battery.loadSupplyVoltage = loadSupplyVoltage
  battery.shuntVoltage = shuntVoltage
  battery.shuntVoltage_mV = shuntVoltage_mV
  battery.current = currentA
  battery.loadCurrent = loadCurrent
  battery.current_mA = rawCurrent
  battery.power = powerW
  battery.loadPower = loadPower
  battery.power_mW = rawPower
  battery.soc = soc
  battery.soh = soh
  battery.safety = safety
  battery.op = op || null
  battery.rul = remainingRuntime.days ?? null
  battery.ina_ok = p.ina_ok !== undefined ? !!p.ina_ok : null
  battery.dht_ok = dhtOkFlag
  battery.dht_source = dhtSource

  // Strip the raw firmware keys so a normalized document is never treated as
  // a raw packet again (keeps the transform idempotent).
  const out = {
    batteryId: p.batteryId || 'BAT001',
    deviceId: p.deviceId || null,
    voltage,
    batteryVoltage,
    busVoltage: loadSupplyVoltage,
    loadSupplyVoltage,
    shuntVoltage,
    shuntVoltage_mV,
    current: currentA,
    current_mA: rawCurrent,
    loadCurrent,
    power: powerW,
    power_mW: rawPower,
    loadPower,
    soc,
    socMethod: autoSocObj.method,
    socUncertainty: autoSocObj.uncertainty,
    soh,
    bhi,
    temperature,
    humidity,
    dht_source: dhtSource,
    dhtSource,
    mq2: num(p.mq2) ?? mq2Adc,
    mq2_adc: mq2Adc,
    mq2_ppm: mq2Ppm,
    mq2_calibrated: mq2Calibrated,
    mq2_possible_gases: mq2PossibleGases,
    mq2_pct: num(p.mq2_pct),
    mq135: num(p.mq135) ?? mq135Adc,
    mq135_adc: mq135Adc,
    mq135_ppm: mq135Ppm,
    mq135_calibrated: mq135Calibrated,
    mq135_possible_gases: mq135PossibleGases,
    gas_warm: gasWarm,
    aqi: num(p.aqi),
    loadVoltage: loadSupplyVoltage,
    safety: safety || null,
    reason: typeof p.reason === 'string' && p.reason ? p.reason : null,
    latched: typeof p.latched === 'boolean' ? p.latched : null,
    opDirection: op || null,
    resistance: resistanceValue,
    resistanceMeasurable: currentAmps >= 0.05,
    resistanceAdvisory: currentAmps < 0.05 ? 'Load current <50mA (INA219 resolution limit)' : null,
    profile,
    profileId,
    profileVersion: num(p.config_version ?? p.profileVersion),
    inferredBattery: inferred,
    remainingRuntime,
    firmware: p.firmware || null,
    mac: p.mac || null,
    cycles: num(p.cycles),
    energyWh: num(p.energyWh),
    timestamp: resolvedEpoch,
    receivedAt: resolvedEpoch != null ? new Date(resolvedEpoch).toISOString() : null,
    sensorUpdatedAt,
    ts: resolvedEpoch,
    uptimeMs,
    uptime: uptimeMs != null ? Math.floor(uptimeMs / 1000) : null,
    ina_ok: p.ina_ok !== undefined ? !!p.ina_ok : null,
    dht_ok: dhtOkFlag,
    errors: num(p.errors) ?? null,
    telemetrySource: p.telemetrySource || 'ESP32_FIREBASE',
    freshness: (() => {
      const ageMs = resolvedEpoch != null ? Math.max(0, Date.now() - resolvedEpoch) : null
      return {
        receivedAt: resolvedEpoch,
        ageMs,
        stale: ageMs == null ? true : ageMs > 30000,
      }
    })(),
    gasIndex: {
      mq2: num(p.mq2) ?? mq2Adc,
      mq135: num(p.mq135) ?? mq135Adc,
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
    network: {
      rssi: num(p.wifi_rssi ?? p.rssi),
      heap: num(p.free_heap ?? p.heap),
    },
    outputs: {
      auto: p.auto_mode !== undefined ? !!p.auto_mode : null,
      red: p.red_led !== undefined ? !!p.red_led : null,
      yellow: p.yellow_led !== undefined ? !!p.yellow_led : null,
      green: p.green_led !== undefined ? !!p.green_led : null,
      buzzer: p.buzzer !== undefined ? !!p.buzzer : null,
    },
    auto_mode: p.auto_mode !== undefined ? !!p.auto_mode : null,
    red_led: p.red_led !== undefined ? !!p.red_led : null,
    yellow_led: p.yellow_led !== undefined ? !!p.yellow_led : null,
    green_led: p.green_led !== undefined ? !!p.green_led : null,
    buzzer: p.buzzer !== undefined ? !!p.buzzer : null,
    battery,
    environment: {
      temperature,
      humidity,
      sensorTemperature,
      sensorHumidity,
      dht_source: dhtSource,
      source: dhtSource,
      dht_ok: dhtOkFlag,
      updatedAt: sensorUpdatedAt,
      weather:
        dhtSource === 'EXTERNAL_REFERENCE'
          ? {
              provider: p.weather_source || 'OpenWeatherMap',
              location: p.weather_city || null,
              observedAt: sensorUpdatedAt,
            }
          : null,
    },
    dV_dt: num(p.dV_dt),
    dT_dt: num(p.dT_dt),
    mq2_rise: num(p.mq2_rise ?? p.dMq2_dt),
    gas: {
      index_mq2: num(p.mq2) ?? mq2Adc,
      index_mq135: num(p.mq135) ?? mq135Adc,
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
    risk: {
      bhi,
    },
  }

  return out
}