import { NextResponse } from 'next/server'
import { getLatestTelemetry } from '../../../../lib/firebaseAdmin'
import { getDB } from '../../../../lib/mongodb'
import { checkRateLimit, getClientIp } from '../../../../lib/rateLimit'
import { sanitizeString } from '../../../../lib/security'
import { handleError } from '../../../../lib/errorHandler'
import { TelemetryNotFoundError } from '../../../../lib/errors'

export const dynamic = 'force-dynamic'

export async function GET(request) {
  try {
    const ip = getClientIp(request)
    const rate = checkRateLimit(`battery_latest_${ip}`, 60, 60000)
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
        console.warn('MongoDB battery/latest fallback failed:', e.message)
      }
    }

    if (!latest) throw new TelemetryNotFoundError(batteryId, 'latest')

    const raw = latest?.battery || latest || {}
    const numberOrNull = (value) => {
      if (value === null || value === undefined || value === '') return null
      const n = Number(value)
      return Number.isFinite(n) ? n : null
    }

    const batteryVoltage = numberOrNull(
      raw.batteryVoltage ?? latest?.batteryVoltage ?? raw.voltage ?? latest?.voltage
    )
    const shuntVoltage_mV = numberOrNull(
      raw.shuntVoltage_mV ?? latest?.shuntVoltage_mV
    )
    const shuntVoltage =
      numberOrNull(raw.shuntVoltage ?? latest?.shuntVoltage) ??
      (shuntVoltage_mV != null ? shuntVoltage_mV / 1000 : null)
    const loadSupplyVoltage =
      numberOrNull(
        raw.loadSupplyVoltage ??
          raw.busVoltage ??
          raw.loadVoltage ??
          latest?.loadSupplyVoltage ??
          latest?.busVoltage ??
          latest?.loadVoltage
      ) ??
      (batteryVoltage != null && shuntVoltage != null
        ? batteryVoltage - shuntVoltage
        : null)
    const current = numberOrNull(raw.current ?? latest?.current)
    const loadCurrent =
      numberOrNull(raw.loadCurrent ?? latest?.loadCurrent) ??
      (current != null ? Math.abs(current) : null)
    const loadPower =
      numberOrNull(raw.loadPower ?? latest?.loadPower) ??
      (loadSupplyVoltage != null && loadCurrent != null
        ? Math.abs(loadSupplyVoltage * loadCurrent)
        : null)

    // Positive current is discharge (battery -> PWM load); negative is charge.
    const direction =
      current == null
        ? null
        : current > 0.05
          ? 'DISCHARGING'
          : current < -0.05
            ? 'CHARGING'
            : 'IDLE'

    return NextResponse.json({
      batteryId,
      timestamp: latest?.timestamp ?? latest?.ts ?? Date.now(),
      voltage: batteryVoltage,
      batteryVoltage,
      loadSupplyVoltage,
      loadVoltage: loadSupplyVoltage,
      shuntVoltage,
      shuntVoltage_mV:
        shuntVoltage_mV ?? (shuntVoltage != null ? shuntVoltage * 1000 : null),
      current,
      loadCurrent,
      power: numberOrNull(raw.power ?? latest?.power) ?? loadPower,
      loadPower,
      soc: numberOrNull(raw.soc ?? latest?.soc),
      soh: numberOrNull(raw.soh ?? latest?.soh),
      bhi: numberOrNull(raw.bhi ?? latest?.bhi),
      safety: raw.safety || latest?.safetyState || latest?.safety || null,
      direction,
      sensorUpdatedAt:
        latest?.sensorUpdatedAt ?? latest?.environment?.updatedAt ?? null,
      ina_ok: raw.ina_ok ?? latest?.ina_ok ?? null,
      freshness: latest?.freshness ?? null,
    })
  } catch (error) {
    return handleError(error, request)
  }
}