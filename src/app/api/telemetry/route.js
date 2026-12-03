import { NextResponse } from 'next/server'
import { getDB } from '../../../lib/mongodb'
import { getLatestTelemetry, updateLatestTelemetry } from '../../../lib/firebaseAdmin'
import { checkRateLimit, getClientIp } from '../../../lib/rateLimit'
import { sanitizeString } from '../../../lib/security'
import { telemetryShape } from '../data/route'
import { validateTelemetry, computeSafety } from '../../../lib/batterySafety'
import { ValidationError } from '../../../lib/errors'
import { handleError } from '../../../lib/errorHandler'
import { TelemetryPayloadSchema } from '../../../lib/schemas'
import { TelemetryNotFoundError } from '../../../lib/errors'
import { loadEngineConfig, loadEngineConfigForDevice } from '../../../lib/safetyConfig'
import { buildTelemetryDocument } from '../../../lib/telemetryDocument'
import { isMockTelemetryPacket } from '../../../lib/esp32'

export const dynamic = 'force-dynamic'

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 })
}

export async function GET(request) {
  try {
    const ip = getClientIp(request)
    const rateCheck = checkRateLimit(`telemetry_get_${ip}`, 120, 60000)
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

    // 1. Try reading from Firebase Realtime Database
    let data = await getLatestTelemetry(batteryId)
    if (data && data.liveVerified === false) {
      data = null
    }

    // 2. Fall back to MongoDB only for recent real-time packets (<= 30s old)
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
        console.warn('MongoDB lookup fallback failed in telemetry GET:', dbErr.message)
      }
    }

    if (!data) {
      throw new TelemetryNotFoundError(batteryId, 'latest')
    }

    const shaped = telemetryShape(data)
    if (!shaped.timestamp || Date.now() - shaped.timestamp > 30000) {
      throw new TelemetryNotFoundError(batteryId, 'latest')
    }

    return NextResponse.json(shaped, {
      headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store, max-age=0' },
    })
  } catch (error) {
    console.error('telemetry get error:', error)
    return handleError(error, request)
  }
}

export async function POST(request) {
  try {
    const ip = getClientIp(request)
    const rateCheck = checkRateLimit(`telemetry_post_${ip}`, 180, 60000)
    if (!rateCheck.success) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: { 'Retry-After': String(rateCheck.retryAfter || 60) } }
      )
    }

    const body = await request.json().catch(() => ({}))

    if (isMockTelemetryPacket(body)) {
      throw new ValidationError('Mock or synthetic telemetry packets are rejected', 'deviceId')
    }

    // Layer 21: Device Authentication Guard
    const providedToken = request.headers.get('x-device-token') || body.device_token || body.deviceToken
    const expectedToken = process.env.DEVICE_AUTH_TOKEN || 'bv_dev_sec_7f9a2b1c'
    if (process.env.DEVICE_AUTH_TOKEN && providedToken !== expectedToken) {
      return NextResponse.json({ error: 'Unauthorized device: invalid device authentication token' }, { status: 401 })
    }

    // Zod gateway validation (VALIDATION.md §4.1): the documented flat ingest shape
    // `{ deviceId, voltage, current, temperature, ... }` is typed and range-checked
    // here. The layered ESP32 packet (`{ battery, gas, environment, network }`) is
    // additionally sanitized by the shared telemetry document builder below.
    const isFlatIngest =
      !body.battery &&
      (body.voltage !== undefined ||
        body.batteryVoltage !== undefined ||
        body.loadSupplyVoltage !== undefined ||
        body.current !== undefined ||
        body.temperature !== undefined ||
        body.mq2 !== undefined ||
        body.mq2_adc !== undefined ||
        body.mq135 !== undefined ||
        body.mq135_adc !== undefined)
    if (isFlatIngest) {
      const parsed = TelemetryPayloadSchema.safeParse(body)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        throw new ValidationError(issue?.message || 'Invalid telemetry payload', issue?.path?.join('.') || 'body')
      }
    }

    if (!body.batteryId) {
      return NextResponse.json({ error: 'batteryId is required in request body' }, { status: 400 })
    }
    const batteryId = sanitizeString(body.batteryId, 30)
    const now = new Date()
    const document = buildTelemetryDocument(body, { batteryId, now })

    // -------------------------------------------------------------------------
    // DETERMINISTIC SAFETY ENRICHMENT (Gap 7 — RULES.md §2).
    // Run the physics-based engine and merge safetyState + riskScore into every
    // document that is written to Firebase and MongoDB. Downstream consumers
    // (dashboards, history charts, AI diagnostics) use these pre-computed fields
    // directly instead of re-running the engine independently.
    // -------------------------------------------------------------------------
    const { clean: cleanDoc, issues: validationIssues } = validateTelemetry(document)
    const safetyResult = computeSafety(cleanDoc, await loadEngineConfigForDevice(batteryId).catch(() => loadEngineConfig()))
    document.safetyState = safetyResult.state
    document.riskScore = safetyResult.score
    document.safetyViolations = safetyResult.violations.map((v) => v.rule?.code).filter(Boolean)
    // Pre-connection validation: never assume chemistry from voltage. Without
    // a deployed profile the pack is UNKNOWN_BATTERY; outside the expected
    // band it is PROFILE_MISMATCH and must not look like normal monitoring.
    try {
      const { getActiveDeployment } = await import('../../../lib/profileStore')
      const { validatePreConnection } = await import('../../../lib/batteryProfiles')
      const deployment = await getActiveDeployment(batteryId)
      document.profileId = deployment?.profileId || null
      document.profileVersion = deployment?.configVersion || null
      const pre = validatePreConnection(document.batteryVoltage, deployment?.profile)
      document.profileState = pre.state
      if (!pre.ok) {
        document.safetyViolations = [...(document.safetyViolations || []), pre.state.toLowerCase()]
        document.validationIssues = [...(document.validationIssues || []), { field: 'profile', code: pre.state.toLowerCase() }]
      }
    } catch (e) {
      console.warn('profile pre-connection check failed:', e.message)
    }
    if (validationIssues.some((i) => i.code !== 'ok')) {
      document.validationIssues = validationIssues
        .filter((i) => i.code !== 'ok')
        .map((i) => ({ field: i.field, code: i.code }))
    }
    // -------------------------------------------------------------------------

    // 1. Update Real-Time Layer (Firebase Realtime Database)
    await updateLatestTelemetry(batteryId, document)

    // 2. Persist in MongoDB in background try/catch
    try {
      const db = await getDB()
      await db.collection('live_data').updateOne(
        { batteryId },
        { $set: document },
        { upsert: true }
      )
      await db.collection('readings').insertOne(document)
    } catch (dbErr) {
      console.warn('MongoDB persist in telemetry POST failed:', dbErr.message)
    }

    return NextResponse.json({ success: true, ts: now.getTime(), safetyState: safetyResult.state, riskScore: safetyResult.score })
  } catch (error) {
    console.error('telemetry post error:', error)
    return handleError(error, request)
  }
}