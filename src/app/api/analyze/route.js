import { NextResponse } from 'next/server'
import { getDB } from '../../../lib/mongodb'
import { analyzeBatteryData, predictFailure, askBatteryAssistant, runBatteryDiagnostic } from '../../../lib/gemini'
import { getLatestTelemetry } from '../../../lib/firebaseAdmin'
import { checkRateLimit, getClientIp } from '../../../lib/rateLimit'
import { sanitizeString } from '../../../lib/security'
import { requirePermission } from '../../../lib/auth'
import { PERMISSIONS } from '../../../lib/permissions'
import { validateTelemetry, computeSafety } from '../../../lib/batterySafety'
import { handleError } from '../../../lib/errorHandler'
import { loadEngineConfig, loadEngineConfigForDevice } from '../../../lib/safetyConfig'
import { isMockTelemetryPacket, extractEpochMs } from '../../../lib/esp32'

export const dynamic = 'force-dynamic'

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 })
}

export async function POST(request) {
  try {
    const ip = getClientIp(request)
    const rateCheck = checkRateLimit(`analyze_post_${ip}`, 15, 60000)
    if (!rateCheck.success) {
      const retryAfter = Math.max(1, Math.ceil((rateCheck.resetTime - Date.now()) / 1000))
      return NextResponse.json(
        { error: 'AI analysis rate limit exceeded. Please wait before retrying.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      )
    }

    await requirePermission(request, PERMISSIONS.ACCESS_AI)

    const body = await request.json().catch(() => ({}))
    const batteryId = sanitizeString(body.batteryId || 'BAT001', 30)
    const question = sanitizeString(body.question || '', 500)
    const analysisType = sanitizeString(body.analysisType || 'current', 30)
    const hasRawFields = ['voltage', 'batteryVoltage', 'current', 'loadCurrent', 'temperature'].some((k) => body[k] !== undefined)

    let latest = null

    if (hasRawFields) {
      const b = body
      if (isMockTelemetryPacket(b)) {
        return NextResponse.json({ error: 'Mock or synthetic telemetry is not accepted for analysis.' }, { status: 400 })
      }
      latest = {
        batteryId: b.batteryId || batteryId,
        voltage: b.voltage ?? b.batteryVoltage,
        batteryVoltage: b.batteryVoltage ?? b.voltage,
        loadSupplyVoltage: b.loadSupplyVoltage,
        current: b.current ?? b.loadCurrent,
        loadCurrent: b.loadCurrent ?? b.current,
        power: b.power ?? b.loadPower,
        loadPower: b.loadPower ?? b.power,
        shuntVoltage_mV: b.shuntVoltage_mV,
        temperature: b.temperature,
        humidity: b.humidity,
        gasIndex: { mq2: b.gasMq2 ?? b.mq2 ?? b.mq2_adc, mq135: b.gasMq135 ?? b.mq135 ?? b.mq135_adc },
        mq2_adc: b.mq2_adc ?? b.gasMq2 ?? b.mq2,
        mq135_adc: b.mq135_adc ?? b.gasMq135 ?? b.mq135,
        dht_source: b.dht_source,
        ina_ok: b.ina_ok,
        dht_ok: b.dht_ok,
        gas_warm: b.gas_warm,
        soc: b.soc,
        soh: b.soh,
        bhi: b.bhi,
        safety: sanitizeString(b.safety || b.state || '', 20),
        resistance: b.resistance,
        opDirection: sanitizeString(b.opDirection || b.direction || '', 20),
      }
    } else {
      // 1. Try reading live ESP32 data from Firebase Realtime Database
      latest = await getLatestTelemetry(batteryId)
      if (latest && isMockTelemetryPacket(latest)) {
        latest = null
      }
      // 2. Fall back only to verified, recent (<30s), non-mock MongoDB live_data
      if (!latest) {
        try {
          const db = await getDB()
          const candidate = await db.collection('live_data').findOne({
            batteryId,
            liveVerified: { $ne: false },
            isMock: { $ne: true },
            mock: { $ne: true },
            synthetic: { $ne: true },
            deviceId: { $ne: 'ESP32_TEST' },
          })
          const candidateMs = candidate ? extractEpochMs(candidate) : null
          if (
            candidate &&
            !isMockTelemetryPacket(candidate) &&
            candidateMs != null &&
            Date.now() - candidateMs <= 30000
          ) {
            latest = candidate
          }
        } catch (e) {
          console.warn('MongoDB lookup in analyze route failed:', e.message)
        }
      }
    }

    if (!latest) {
      return NextResponse.json({
        error: `No live sensor telemetry received from ESP32 for battery ${batteryId}`,
        insufficient_data: true,
      }, { status: 404 })
    }

    // -------------------------------------------------------------------------
    // DETERMINISTIC SAFETY ENGINE â€” runs before every Gemini call.
    // Per RULES.md Â§2: AI can never bypass or downgrade the deterministic verdict.
    // -------------------------------------------------------------------------
    const { clean, issues: validationIssues } = validateTelemetry(latest)
    const safety = computeSafety(clean, await loadEngineConfigForDevice(batteryId).catch(() => loadEngineConfig()))
    // Inject the authoritative safety state so Gemini receives it in context.
    latest = { ...latest, _safetyState: safety.state, _riskScore: safety.score }
    // -------------------------------------------------------------------------

    let analysis = ''
    let diagnosticResult = null

    // 1. Conversational Chatbot Question
    if (question) {
      analysis = await askBatteryAssistant(question, latest)
    } else if (analysisType === 'predict') {
      // 2. Failure Prediction
      let history = []
      try {
        const db = await getDB()
        history = await db
          .collection('readings')
          .find({
            batteryId,
            liveVerified: { $ne: false },
            isMock: { $ne: true },
            mock: { $ne: true },
            synthetic: { $ne: true },
            deviceId: { $ne: 'ESP32_TEST' },
          })
          .sort({ timestamp: -1 })
          .limit(50)
          .toArray()
        history = history.filter((row) => !isMockTelemetryPacket(row))
      } catch (e) { /* history unavailable — predictFailure handles empty array */ }
      analysis = await predictFailure(history)
    } else {
      // 3. Standard Structured Health Analysis
      const diagOutcome = await runBatteryDiagnostic({ latest, forced: true }).catch(() => null)
      diagnosticResult = diagOutcome?.result || null
      analysis = await analyzeBatteryData(latest)
    }

    // -------------------------------------------------------------------------
    // Persist prediction record using the authoritative deterministic risk score.
    // Gap 5: riskScore comes from computeSafety, not raw bhi.
    //         analysis stored as-is (structured object or string), not truncated.
    // -------------------------------------------------------------------------
    try {
      const db = await getDB()
      const riskScore = safety.score
      const riskLevel =
        safety.state === 'EMERGENCY' ? 'EMERGENCY'
        : safety.state === 'CRITICAL' ? 'CRITICAL'
        : safety.state === 'WARNING' ? 'WARNING'
        : safety.state === 'CAUTION' ? 'CAUTION'
        : 'INFO'

      // Store structured object if analysis is a JSON object; otherwise store text.
      const analysisPayload =
        diagnosticResult ||
        (analysis && typeof analysis === 'object'
          ? analysis
          : { text: sanitizeString(String(analysis), 5000) })

      await db.collection('predictions').insertOne({
        batteryId: latest.batteryId || batteryId,
        question: question || null,
        riskLevel,
        riskScore,
        safetyState: safety.state,
        safetyViolations: safety.violations.map((v) => v.rule?.code).filter(Boolean),
        validationIssues: validationIssues.filter((i) => i.code !== 'ok').map((i) => i.code),
        analysis: analysisPayload,
        timestamp: new Date(),
      })
    } catch (e) {
      console.warn('[analyze] prediction persistence failed:', e.message)
    }

    return NextResponse.json({
      success: true,
      analysis,
      result: diagnosticResult,
      safetyState: safety.state,
      riskScore: safety.score,
      timestamp: new Date().toISOString(),
    })
  } catch (error) {
    console.error('Analysis error:', error)
    return handleError(error, request)
  }
}
