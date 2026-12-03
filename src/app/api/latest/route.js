import { NextResponse } from 'next/server'
import { getDB } from '../../../lib/mongodb'
import { getLatestTelemetry } from '../../../lib/firebaseAdmin'
import { checkRateLimit, getClientIp } from '../../../lib/rateLimit'
import { sanitizeString } from '../../../lib/security'
import { handleError } from '../../../lib/errorHandler'

export const dynamic = 'force-dynamic'

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 })
}

export async function GET(request) {
  try {
    const ip = getClientIp(request)
    const rateCheck = checkRateLimit(`latest_get_${ip}`, 120, 60000)
    if (!rateCheck.success) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 })
    }

    const { searchParams } = new URL(request.url)
    const batteryIdParam = searchParams.get('batteryId')
    if (!batteryIdParam) {
      return NextResponse.json({ error: 'batteryId query parameter is required' }, { status: 400 })
    }
    const batteryId = sanitizeString(batteryIdParam, 30)

    // Try reading from Firebase Realtime Database first
    let data = await getLatestTelemetry(batteryId)
    if (data && data.liveVerified === false) {
      data = null
    }

    // Fall back to MongoDB only for recent real-time packets
    if (!data) {
      try {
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
      } catch (dbErr) {
        console.warn('MongoDB fallback query failed in latest GET:', dbErr.message)
      }
    }

    if (!data) {
      return NextResponse.json(
        {
          error: 'No data available',
          message: 'ESP32 has not sent telemetry data yet',
        },
        {
          status: 404,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store, max-age=0',
          },
        }
      )
    }

    return NextResponse.json(
      {
        success: true,
        data: serialize(data),
      },
      {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    )
  } catch (error) {
    return handleError(error, request)
  }
}

function serialize(d) {
  return {
    ...d,
    _id: d._id ? String(d._id) : undefined,
    timestamp: d.timestamp ? new Date(d.timestamp).getTime() : (d.ts ?? null),
    receivedAt: d.receivedAt ? new Date(d.receivedAt).getTime() : null,
  }
}