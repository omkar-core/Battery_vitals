'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRealTimeData } from './useRealTimeData'
import { MQ2_POSSIBLE_GASES, MQ135_POSSIBLE_GASES } from '../lib/gasSensors'

const DHT_SOURCES = new Set(['DHT11_LIVE', 'EXTERNAL_REFERENCE', 'UNAVAILABLE'])

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function sourceLabel(source) {
  if (source === 'DHT11_LIVE') return 'DHT11 Live'
  if (source === 'EXTERNAL_REFERENCE') return 'External Weather Reference'
  return 'Unavailable'
}

function gasStatus(adc, { warn, crit, warm, labels }) {
  if (warm === false) return 'WARMING'
  if (adc == null) return 'UNAVAILABLE'
  if (adc > crit) return labels.crit
  if (adc > warn) return labels.warn
  return labels.ok
}

export function useEnvironmental() {
  const { data, history, connected, mode, error, lastSeen, isDisconnected } = useRealTimeData()
  const [weatherFallback, setWeatherFallback] = useState(null)
  const weatherAbortRef = useRef(null)

  const liveSource = String(
    data?.environment?.dht_source ||
      data?.environment?.source ||
      data?.dht_source ||
      data?.environmental?.dht_source ||
      ''
  ).toUpperCase()
  const hasData = !!data
  const activeBatteryId = data?.batteryId || data?.battery?.batteryId || 'BAT001'

  // The DHT11 is the only live enclosure source. When it is unavailable, ask
  // the server for a cached external reference for display only.
  useEffect(() => {
    if (isDisconnected || !hasData || liveSource === 'DHT11_LIVE') {
      setWeatherFallback(null)
      return undefined
    }

    if (weatherAbortRef.current) weatherAbortRef.current.abort()
    const controller = new AbortController()
    weatherAbortRef.current = controller
    let active = true

    const loadReference = () => {
      fetch(
        `/api/environmental/latest?batteryId=${encodeURIComponent(activeBatteryId)}&t=${Date.now()}`,
        { signal: controller.signal }
      )
        .then((response) => (response.ok ? response.json() : null))
        .then((result) => {
          if (active && result) setWeatherFallback(result)
        })
        .catch(() => {})
    }

    loadReference()
    // Refresh periodically so an aging reference is not displayed forever.
    const timer = setInterval(loadReference, 5 * 60 * 1000)

    return () => {
      active = false
      clearInterval(timer)
      controller.abort()
    }
  }, [activeBatteryId, hasData, isDisconnected, liveSource])

  const environmental = useMemo(() => {
    if (isDisconnected || !data) {
      return {
        temperature: null,
        humidity: null,
        heatIndex: null,
        dewPoint: null,
        source: 'UNAVAILABLE',
        dhtSource: 'UNAVAILABLE',
        sourceLabel: 'Unavailable',
        sensorUpdatedAt: null,
        lastUpdated: null,
        freshness: { ageMs: null, stale: true },
        mq2: null,
        mq2Adc: null,
        mq2Ppm: null,
        mq2Calibrated: false,
        mq2PossibleGases: MQ2_POSSIBLE_GASES,
        mq2Status: 'UNAVAILABLE',
        mq135: null,
        mq135Adc: null,
        mq135Ppm: null,
        mq135Calibrated: false,
        mq135PossibleGases: MQ135_POSSIBLE_GASES,
        mq135Status: 'UNAVAILABLE',
        gasWarm: null,
        gasStatus: 'UNAVAILABLE',
        calibrationStatus: 'UNAVAILABLE',
        aqi: null,
        aqiCategory: 'Sensor Offline',
        aqiColor: 'var(--text-muted)',
        isGasAlert: false,
        isTempAlert: false,
        isHumidityAlert: false,
        timestamp: Date.now(),
      }
    }

    const raw = data?.environmental || data || {}
    const env = data?.environment || raw.environment || {}
    const gasIndex = data?.gasIndex || raw.gasIndex || {}
    const gas = data?.gas || raw.gas || {}

    const temperature = numberOrNull(env.temperature ?? raw.temperature)
    const humidity = numberOrNull(env.humidity ?? raw.humidity)
    const rawSource = String(
      env.dht_source || env.source || raw.dht_source || raw.dhtSource || ''
    ).toUpperCase()
    let dhtSource = DHT_SOURCES.has(rawSource) ? rawSource : null
    if (!dhtSource) {
      dhtSource = temperature != null && humidity != null ? 'DHT11_LIVE' : 'UNAVAILABLE'
    } else if (dhtSource === 'DHT11_LIVE' && (temperature == null || humidity == null)) {
      dhtSource = 'UNAVAILABLE'
    } else if (
      dhtSource === 'EXTERNAL_REFERENCE' &&
      temperature == null &&
      humidity == null
    ) {
      dhtSource = 'UNAVAILABLE'
    }
    let displayTemperature = dhtSource === 'UNAVAILABLE' ? null : temperature
    let displayHumidity = dhtSource === 'UNAVAILABLE' ? null : humidity
    let dhtLive = dhtSource === 'DHT11_LIVE'
    let weather = env.weather || raw.weather || null

    if (dhtSource === 'UNAVAILABLE' && weatherFallback?.dht_source === 'EXTERNAL_REFERENCE') {
      const referenceTemperature = numberOrNull(weatherFallback.temperature)
      const referenceHumidity = numberOrNull(weatherFallback.humidity)
      if (referenceTemperature != null || referenceHumidity != null) {
        dhtSource = 'EXTERNAL_REFERENCE'
        displayTemperature = referenceTemperature
        displayHumidity = referenceHumidity
        dhtLive = false
        weather = weatherFallback.weather || {
          provider: weatherFallback.provider,
          location: weatherFallback.location,
          observedAt: weatherFallback.sensorUpdatedAt,
        }
      }
    }

    const mq2Candidate =
      gasIndex.mq2_adc ??
      gas.mq2_adc ??
      data?.mq2_adc ??
      raw.mq2_adc ??
      gasIndex.mq2 ??
      data?.mq2 ??
      raw.mq2
    const mq135Candidate =
      gasIndex.mq135_adc ??
      gas.mq135_adc ??
      data?.mq135_adc ??
      raw.mq135_adc ??
      gasIndex.mq135 ??
      data?.mq135 ??
      raw.mq135
    const mq2Adc = numberOrNull(mq2Candidate)
    const mq135Adc = numberOrNull(mq135Candidate)
    const gasWarm =
      typeof data?.gas_warm === 'boolean'
        ? data.gas_warm
        : typeof gasIndex.warm === 'boolean'
          ? gasIndex.warm
          : typeof gas.warm === 'boolean'
            ? gas.warm
            : null
    const mq2Calibrated =
      data?.mq2_calibrated === true ||
      gasIndex.mq2_calibrated === true ||
      gas.mq2_calibrated === true
    const mq135Calibrated =
      data?.mq135_calibrated === true ||
      gasIndex.mq135_calibrated === true ||
      gas.mq135_calibrated === true
    const mq2Ppm =
      mq2Calibrated && gasWarm !== false
        ? numberOrNull(data?.mq2_ppm ?? gasIndex.mq2_ppm ?? gas.mq2_ppm)
        : null
    const mq135Ppm =
      mq135Calibrated && gasWarm !== false
        ? numberOrNull(data?.mq135_ppm ?? gasIndex.mq135_ppm ?? gas.mq135_ppm)
        : null
    const mq2PossibleGases =
      data?.mq2_possible_gases ||
      gasIndex.mq2_possible_gases ||
      gas.mq2_possible_gases ||
      MQ2_POSSIBLE_GASES
    const mq135PossibleGases =
      data?.mq135_possible_gases ||
      gasIndex.mq135_possible_gases ||
      gas.mq135_possible_gases ||
      MQ135_POSSIBLE_GASES

    const mq2Status = gasStatus(mq2Adc, {
      warn: 1500,
      crit: 3000,
      warm: gasWarm,
      labels: { ok: 'CLEAN', warn: 'ELEVATED', crit: 'HIGH' },
    })
    const mq135Status = gasStatus(mq135Adc, {
      warn: 300,
      crit: 500,
      warm: gasWarm,
      labels: { ok: 'GOOD', warn: 'ELEVATED', crit: 'HIGH' },
    })
    const gasStatusValue =
      gasWarm === false
        ? 'WARMING'
        : mq2Status === 'UNAVAILABLE' && mq135Status === 'UNAVAILABLE'
          ? 'UNAVAILABLE'
          : mq2Status === 'HIGH' || mq135Status === 'HIGH'
            ? 'HIGH'
            : mq2Status === 'ELEVATED' || mq135Status === 'ELEVATED'
              ? 'ELEVATED'
              : 'CLEAN'
    const calibrationStatus =
      gasWarm === false
        ? 'WARMING UP'
        : mq2Calibrated && mq135Calibrated
          ? 'CALIBRATED'
          : mq2Calibrated || mq135Calibrated
            ? 'PARTIAL CALIBRATION'
            : 'CALIBRATION REQUIRED'

    // Calculate AQI (0-500 scale) from the reported MQ-135 ADC.
    let aqi = null
    let aqiCategory = 'Awaiting Data'
    let aqiColor = 'var(--text-muted)'

    if (data?.aqi != null) {
      aqi = Math.max(0, Math.min(500, Number(data.aqi)))
    } else if (mq135Adc != null) {
      aqi = Math.max(0, Math.min(500, Math.round(mq135Adc * 0.45)))
    }

    if (aqi != null) {
      if (aqi > 300) {
        aqiCategory = 'Hazardous'
        aqiColor = '#7E0023'
      } else if (aqi > 200) {
        aqiCategory = 'Very Unhealthy'
        aqiColor = '#8F3F97'
      } else if (aqi > 150) {
        aqiCategory = 'Unhealthy'
        aqiColor = '#FF2D55'
      } else if (aqi > 100) {
        aqiCategory = 'Unhealthy for Sensitive Groups'
        aqiColor = '#FF9500'
      } else if (aqi > 50) {
        aqiCategory = 'Moderate'
        aqiColor = '#FFB800'
      } else {
        aqiCategory = 'Good'
        aqiColor = '#00E8A0'
      }
    }

    // Heat Index approximation & Dew Point (only if real temp and humidity are present)
    let heatIndex = null
    let dewPoint = null

    if (displayTemperature != null && displayHumidity != null && displayHumidity > 0) {
      const calcHi = Number((displayTemperature + 0.5555 * ((displayHumidity / 100) * 6.11 * Math.exp(5417.7530 * (1/273.16 - 1/(273.15 + displayTemperature))) - 10)).toFixed(1))
      heatIndex = Number.isNaN(calcHi) ? displayTemperature : calcHi

      const a = 17.27
      const b = 237.7
      const alpha = ((a * displayTemperature) / (b + displayTemperature)) + Math.log(displayHumidity / 100)
      const calcDp = Number(((b * alpha) / (a - alpha)).toFixed(1))
      dewPoint = Number.isNaN(calcDp) ? null : calcDp
    }

    const localUpdatedAt =
      env.updatedAt ??
      env.sensorUpdatedAt ??
      raw.sensorUpdatedAt ??
      data?.sensorUpdatedAt ??
      data?.timestamp ??
      null
    const sensorUpdatedAt =
      dhtSource === 'EXTERNAL_REFERENCE'
        ? (weather?.observedAt ?? weatherFallback?.sensorUpdatedAt ?? localUpdatedAt)
        : localUpdatedAt
    const updatedMs = numberOrNull(sensorUpdatedAt)
    const ageMs = updatedMs != null ? Math.max(0, Date.now() - updatedMs) : null

    // External weather is display-only; it must not create thermal alerts.
    const isGasAlert =
      gasWarm !== false &&
      ((mq2Adc != null && mq2Adc > 1500) || (mq135Adc != null && mq135Adc > 300))
    const isTempAlert =
      dhtLive && displayTemperature != null && displayTemperature > 45.0
    const isHumidityAlert =
      dhtLive && displayHumidity != null && displayHumidity > 80.0

    return {
      temperature: displayTemperature,
      humidity: displayHumidity,
      heatIndex,
      dewPoint,
      source: dhtSource,
      dhtSource,
      sourceLabel: sourceLabel(dhtSource),
      sensorUpdatedAt,
      lastUpdated: sensorUpdatedAt,
      weather,
      freshness: { ageMs, stale: ageMs == null ? true : ageMs > 60000 },
      mq2: mq2Adc,
      mq2Adc,
      mq2Ppm,
      mq2Calibrated,
      mq2PossibleGases,
      mq2Status,
      mq135: mq135Adc,
      mq135Adc,
      mq135Ppm,
      mq135Calibrated,
      mq135PossibleGases,
      mq135Status,
      gasWarm,
      gasStatus: gasStatusValue,
      calibrationStatus,
      aqi,
      aqiCategory,
      aqiColor,
      isGasAlert,
      isTempAlert,
      isHumidityAlert,
      timestamp: data?.timestamp || Date.now(),
    }
  }, [data, isDisconnected, weatherFallback])

  // Extract environmental history
  const envHistory = useMemo(() => {
    if (!Array.isArray(history) || history.length === 0) return []
    return history.map((h, i) => {
      const e = h.environment || h.environmental || h
      const gas = h.gasIndex || h.gas || {}
      const rawSrc = String(
        e.dht_source || e.source || h.dht_source || h.dhtSource || ''
      ).toUpperCase()
      const isUnavailable = rawSrc === 'UNAVAILABLE' || h.dht_ok === false || e.dht_ok === false
      const mq2Raw =
        gas.mq2_adc ?? gas.index_mq2 ?? gas.mq2 ?? h.mq2_adc ?? h.mq2 ?? e.mq2
      const mq135Raw =
        gas.mq135_adc ?? gas.index_mq135 ?? gas.mq135 ?? h.mq135_adc ?? h.mq135 ?? e.mq135
      return {
        idx: i,
        time: h.time || new Date(h.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        temperature: !isUnavailable && e.temperature != null ? Number(Number(e.temperature).toFixed(1)) : null,
        humidity: !isUnavailable && e.humidity != null ? Number(Number(e.humidity).toFixed(1)) : null,
        dhtSource: rawSrc || (e.temperature != null ? 'DHT11_LIVE' : 'UNAVAILABLE'),
        mq2: mq2Raw != null ? Math.round(Number(mq2Raw)) : null,
        mq135: mq135Raw != null ? Math.round(Number(mq135Raw)) : null,
      }
    })
  }, [history])

  return {
    environmental,
    history: envHistory,
    connected,
    mode,
    error,
    lastSeen,
  }
}
