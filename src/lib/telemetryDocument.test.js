import { describe, it, expect } from 'vitest'
import { buildTelemetryDocument } from './telemetryDocument'
import { validateTelemetry, computeSafety, SAFETY_STATES } from './batterySafety'
import { TelemetryPayloadSchema } from './schemas'
import { normalizeEsp32Packet } from './esp32'

const NOW = new Date('2026-12-03T08:00:00.000Z')

describe('buildTelemetryDocument — INA219, DHT and MQ source gating', () => {
  it('keeps the four electrical measurements and calibrated MQ values', () => {
    const doc = buildTelemetryDocument(
      {
        deviceId: 'BV001',
        battery: {
          batteryVoltage: 12.64,
          loadSupplyVoltage: 12.58,
          shuntVoltage_mV: 60,
          current: 2450,
          loadCurrent: 2.45,
          loadPower: 30.82,
          ina_ok: true,
        },
        environment: {
          temperature: 26.4,
          humidity: 52,
          dht_ok: true,
          dht_source: 'DHT11_LIVE',
        },
        gas: {
          mq2_adc: 320,
          mq2_ppm: 420,
          mq2_calibrated: true,
          mq135_adc: 110,
          mq135_ppm: 85,
          mq135_calibrated: true,
          warm: true,
        },
      },
      { batteryId: 'BAT001', now: NOW }
    )

    expect(doc.batteryVoltage).toBe(12.64)
    expect(doc.loadSupplyVoltage).toBe(12.58)
    expect(doc.busVoltage).toBe(12.58)
    expect(doc.loadVoltage).toBe(12.58)
    expect(doc.shuntVoltage_mV).toBe(60)
    expect(doc.current).toBe(2.45)
    expect(doc.loadCurrent).toBe(2.45)
    expect(doc.loadPower).toBe(30.82)
    expect(doc.dht_source).toBe('DHT11_LIVE')
    expect(doc.temperature).toBe(26.4)
    expect(doc.humidity).toBe(52)
    expect(doc.ina_ok).toBe(true)
    expect(doc.mq2_adc).toBe(320)
    expect(doc.mq2_ppm).toBe(420)
    expect(doc.mq2_calibrated).toBe(true)
    expect(doc.mq135_ppm).toBe(85)
  })

  it('never turns an absent DHT11 or uncalibrated MQ reading into live data', () => {
    const doc = buildTelemetryDocument(
      {
        deviceId: 'BV001',
        battery: { voltage: 12.4, current: 500 },
        environment: {
          temperature: null,
          humidity: null,
          dht_ok: false,
          dht_source: 'UNAVAILABLE',
        },
        gas: {
          mq2_adc: 280,
          mq2_ppm: 500,
          mq2_calibrated: false,
          mq135_adc: 90,
          mq135_ppm: 70,
          mq135_calibrated: false,
          warm: false,
        },
      },
      { batteryId: 'BAT001', now: NOW }
    )

    expect(doc.dht_source).toBe('UNAVAILABLE')
    expect(doc.temperature).toBeNull()
    expect(doc.humidity).toBeNull()
    expect(doc.mq2_adc).toBe(280)
    expect(doc.mq2_ppm).toBeNull()
    expect(doc.mq2_calibrated).toBe(false)
    expect(doc.mq135_adc).toBe(90)
    expect(doc.mq135_ppm).toBeNull()
  })

  it('preserves the legacy aliases while adding the new electrical fields', () => {
    const doc = buildTelemetryDocument(
      {
        deviceId: 'BV001',
        voltage: 12.6,
        loadVoltage: 12.5,
        current: 0.5,
        power: 6.3,
        temperature: 25,
        humidity: 50,
        mq2: 320,
        mq135: 110,
      },
      { batteryId: 'BAT001', now: NOW }
    )

    expect(doc.voltage).toBe(12.6)
    expect(doc.batteryVoltage).toBe(12.6)
    expect(doc.loadVoltage).toBe(12.5)
    expect(doc.loadSupplyVoltage).toBe(12.5)
    expect(doc.loadCurrent).toBe(0.5)
    expect(doc.loadPower).toBe(6.25)
    expect(doc.dht_source).toBe('DHT11_LIVE')
  })
})

describe('batterySafety — external weather never drives thermal safety', () => {
  it('ignores an external reference temperature and dT/dt', () => {
    const { clean } = validateTelemetry({
      voltage: 12.4,
      dht_source: 'EXTERNAL_REFERENCE',
      temperature: 56.5,
      humidity: 40,
      dT_dt: 8,
    })
    const safety = computeSafety(clean)

    expect(clean.dht_source).toBe('EXTERNAL_REFERENCE')
    expect(safety.violations.some((v) => v.rule.field === 'temperature')).toBe(false)
    expect(safety.violations.some((v) => v.rule.field === 'dT_dt')).toBe(false)
    expect(safety.state).not.toBe(SAFETY_STATES.EMERGENCY)
  })

  it('treats an unavailable DHT reading as missing rather than a live value', () => {
    const { clean } = validateTelemetry({
      voltage: 12.4,
      dht_source: 'UNAVAILABLE',
      temperature: 56.5,
      humidity: 40,
      dT_dt: 8,
    })
    const safety = computeSafety(clean)

    expect(clean.temperature).toBeNull()
    expect(clean.humidity).toBeNull()
    expect(safety.violations.some((v) => v.rule.field === 'temperature')).toBe(false)
    expect(safety.state).not.toBe(SAFETY_STATES.EMERGENCY)
  })
})

describe('TelemetryPayloadSchema & normalizeEsp32Packet — expanded contract', () => {
  it('validates the expanded flat telemetry payload fields', () => {
    const parsed = TelemetryPayloadSchema.safeParse({
      deviceId: 'BAT001',
      batteryVoltage: 12.64,
      loadSupplyVoltage: 12.58,
      shuntVoltage_mV: 60,
      current: 2.45,
      loadCurrent: 2.45,
      loadPower: 30.82,
      temperature: null,
      humidity: null,
      dht_ok: false,
      dht_source: 'UNAVAILABLE',
      mq2_adc: 410,
      mq2_ppm: null,
      mq2_calibrated: false,
      mq2_possible_gases: ['LPG', 'propane', 'methane', 'hydrogen', 'smoke'],
      mq135_adc: 185,
      mq135_ppm: null,
      mq135_calibrated: false,
      mq135_possible_gases: ['ammonia', 'benzene', 'alcohol', 'smoke', 'CO2-related air-quality changes'],
      gas_warm: true,
      ina_ok: true,
    })
    expect(parsed.success).toBe(true)
  })

  it('normalizes INA219 split voltages and suppresses uncalibrated MQ ppm', () => {
    const normalized = normalizeEsp32Packet({
      batteryId: 'BAT001',
      deviceId: 'BAT001',
      batteryVoltage: 12.64,
      loadSupplyVoltage: 12.58,
      shuntVoltage_mV: 60,
      current: 2450,
      loadCurrent: 2.45,
      loadPower: 30.821,
      temperature: null,
      humidity: null,
      dht_ok: false,
      dht_source: 'UNAVAILABLE',
      mq2_adc: 410,
      mq2_ppm: 500,
      mq2_calibrated: false,
      mq135_adc: 185,
      mq135_ppm: 120,
      mq135_calibrated: false,
      gas_warm: true,
      ina_ok: true,
      state: 'SAFE',
      op: 'DISCHARGE',
      timestamp: 50000,
    })

    expect(normalized.batteryVoltage).toBeCloseTo(12.64, 2)
    expect(normalized.loadSupplyVoltage).toBeCloseTo(12.58, 2)
    expect(normalized.shuntVoltage_mV).toBeCloseTo(60, 1)
    expect(normalized.loadCurrent).toBeCloseTo(2.45, 2)
    expect(normalized.loadPower).toBeCloseTo(30.821, 2)
    expect(normalized.dht_source).toBe('UNAVAILABLE')
    expect(normalized.temperature).toBeNull()
    expect(normalized.mq2_adc).toBe(410)
    expect(normalized.mq2_ppm).toBeNull()
    expect(normalized.mq135_adc).toBe(185)
    expect(normalized.mq135_ppm).toBeNull()
  })
})
