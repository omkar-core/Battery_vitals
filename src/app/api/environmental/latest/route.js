import { NextResponse } from 'next/server'
import { getLatestTelemetry } from '../../../../lib/firebaseAdmin'
import { getDB } from '../../../../lib/mongodb'
import { checkRateLimit, getClientIp } from '../../../../lib/rateLimit'
import { sanitizeString } from '../../../../lib/security'
import { handleError } from '../../../../lib/errorHandler'
import { TelemetryNotFoundError } from '../../../../lib/errors'
import { validateTelemetry } from '../../../../lib/batterySafety'
import { getExternalWeatherReference } from '../../../../lib/externalWeather'

export const dynamic = 'force-dynamic'

export async function GET(request) {
  try {
    const ip = getClientIp(request)
    const rate = checkRateLimit(`env_latest_${ip}`, 60, 60000)
    if (!rate.success) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfter || 60) } }
      )
    }

    const { searchParams } = new URL(request.url)
    const batteryId = sanitizeString(searchParams.get('batteryId') || 'BAT001', 30)

    let latest = await getLatestTelemetry(batteryId)
    if (latest && latest.liveVerified === false) {
      latest = null
    }
    if (!latest) {
      try {
        const db = await getDB()
        const recentCutoff = Date.now() - 30000
        latest = await db.collection('live_data').findOne({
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
      } catch (e) {
        console.warn('MongoDB environmental/latest fallback failed:', e.message)
      }
    }

    if (!latest) throw new TelemetryNotFoundError(batteryId, 'latest')

    const env = latest?.environment || latest?.environmental || latest || {}
    const gasIndex = latest?.gasIndex || latest?.gas || {}
    const { clean } = validateTelemetry(latest)

    // DHT11 is the only live enclosure source. When it is unavailable, the
    // server may attach an external weather reference for display only.
    let dhtSource = clean.dht_source || 'UNAVAILABLE'
    let temperature = dhtSource === 'DHT11_LIVE' ? clean.temperature : null
    let humidity = dhtSource === 'DHT11_LIVE' ? clean.humidity : null
    let weather = null

    if (dhtSource !== 'DHT11_LIVE') {
      const reference = await getExternalWeatherReference()
      if (reference.available) {
        dhtSource = 'EXTERNAL_REFERENCE'
        temperature = reference.temperature
        humidity = reference.humidity
        weather = {
          provider: reference.provider,
          location: reference.location,
          observedAt: reference.observedAt,
          fetchedAt: reference.fetchedAt,
          ageMs: reference.ageMs,
          freshnessMs: reference.freshnessMs,
          cached: !!reference.cached,
        }
      } else {
        dhtSource = 'UNAVAILABLE'
        temperature = null
        humidity = null
      }
    }

    const mq2Adc =
      clean.mq2_adc ??
      (clean.mq2 != null && clean.mq2 <= 4095 ? clean.mq2 : null) ??
      (gasIndex.mq2_adc != null ? Number(gasIndex.mq2_adc) : null)
    const mq135Adc =
      clean.mq135_adc ??
      (clean.mq135 != null && clean.mq135 <= 4095 ? clean.mq135 : null) ??
      (gasIndex.mq135_adc != null ? Number(gasIndex.mq135_adc) : null)
    const mq2 = mq2Adc
    const mq135 = mq135Adc
    const gasWarm =
      typeof clean.gas_warm === 'boolean'
        ? clean.gas_warm
        : typeof gasIndex.warm === 'boolean'
          ? gasIndex.warm
          : null
    const mq2Calibrated = clean.mq2_calibrated === true
    const mq135Calibrated = clean.mq135_calibrated === true
    const mq2Ppm = mq2Calibrated && gasWarm !== false ? clean.mq2_ppm : null
    const mq135Ppm = mq135Calibrated && gasWarm !== false ? clean.mq135_ppm : null

    // AQI is an honest derivation from the reported MQ-135 ADC, never a default.
    const aqi = mq135 != null ? Math.round(mq135 * 0.45) : null
    let aqiCategory = null
    if (aqi != null) {
      if (aqi > 300) aqiCategory = 'Hazardous'
      else if (aqi > 200) aqiCategory = 'Very Unhealthy'
      else if (aqi > 150) aqiCategory = 'Unhealthy'
      else if (aqi > 100) aqiCategory = 'Unhealthy for Sensitive Groups'
      else if (aqi > 50) aqiCategory = 'Moderate'
      else aqiCategory = 'Good'
    }

    // Heat Index (Rothfusz / Steadman approximation)
    let heatIndex = null
    if (temperature != null && humidity != null) {
      const hi = Number((temperature + 0.5555 * ((humidity / 100) * 6.11 * Math.exp(5417.7530 * (1 / 273.16 - 1 / (273.15 + temperature))) - 10)).toFixed(1))
      heatIndex = Number.isFinite(hi) ? hi : temperature
    }

    // Dew Point calculation (Magnus-Tetens formula)
    let dewPoint = null
    if (temperature != null && humidity != null && humidity > 0) {
      const a = 17.27
      const b = 237.7
      const alpha = ((a * temperature) / (b + temperature)) + Math.log(humidity / 100)
      const dp = Number(((b * alpha) / (a - alpha)).toFixed(1))
      dewPoint = Number.isFinite(dp) ? dp : null
    }

    const gasStatus =
      gasWarm === false
        ? 'WARMING'
        : mq2 == null
          ? 'UNAVAILABLE'
          : mq2 > 3000
            ? 'HIGH'
            : mq2 > 1500
              ? 'ELEVATED'
              : 'NORMAL'
    // Only a live DHT11 read contributes to the thermal status shown here. The
    // external reference is not an enclosure measurement and never a safety input.
    const thermalStatus =
      dhtSource !== 'DHT11_LIVE' || temperature == null
        ? 'UNAVAILABLE'
        : temperature > 45
          ? 'CRITICAL'
          : temperature > 38
            ? 'WARNING'
            : 'NORMAL'
    const localSensorUpdatedAt =
      clean.sensorUpdatedAt ??
      env.updatedAt ??
      latest?.sensorUpdatedAt ??
      latest?.timestamp ??
      latest?.ts ??
      null
    const sensorUpdatedAt =
      dhtSource === 'EXTERNAL_REFERENCE'
        ? (weather?.observedAt ?? localSensorUpdatedAt)
        : localSensorUpdatedAt
    const updatedMs = Number(sensorUpdatedAt)
    const ageMs = Number.isFinite(updatedMs) ? Math.max(0, Date.now() - updatedMs) : null

    return NextResponse.json({
      batteryId,
      timestamp: latest?.timestamp ?? latest?.ts ?? Date.now(),
      temperature,
      humidity,
      source: dhtSource,
      dht_source: dhtSource,
      environmentSource: dhtSource,
      sourceLabel:
        dhtSource === 'DHT11_LIVE'
          ? 'DHT11 Live'
          : dhtSource === 'EXTERNAL_REFERENCE'
            ? 'External Weather Reference'
            : 'Unavailable',
      sensorUpdatedAt,
      updatedAt: sensorUpdatedAt,
      freshness: {
        ageMs,
        stale: ageMs == null ? true : ageMs > 60000,
      },
      weather,
      heatIndex,
      dewPoint,
      mq2,
      mq2_adc: mq2Adc,
      mq2_ppm: mq2Ppm,
      mq2_calibrated: mq2Calibrated,
      mq2_possible_gases: clean.mq2_possible_gases || [],
      mq135,
      mq135_adc: mq135Adc,
      mq135_ppm: mq135Ppm,
      mq135_calibrated: mq135Calibrated,
      mq135_possible_gases: clean.mq135_possible_gases || [],
      gas_warm: gasWarm,
      aqi,
      aqiCategory,
      gasStatus,
      thermalStatus,
    })
  } catch (error) {
    return handleError(error, request)
  }
}