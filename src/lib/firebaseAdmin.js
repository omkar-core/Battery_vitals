import 'server-only'
import { initializeApp, getApps, cert } from 'firebase-admin/app'
import { getDatabase } from 'firebase-admin/database'
import { getAuth } from 'firebase-admin/auth'
import { normalizeEsp32Packet, isMockTelemetryPacket, extractEpochMs } from './esp32.js'

const rtdbFreshnessTracker = new Map()

function rawPacketSignature(val) {
  if (!val || typeof val !== 'object') return ''
  return JSON.stringify([
    val.timestamp ?? null,
    val.uptimeMs ?? null,
    val.voltage ?? null,
    val.batteryVoltage ?? null,
    val.loadSupplyVoltage ?? val.busVoltage ?? null,
    val.current ?? null,
    val.temperature ?? null,
    val.humidity ?? null,
    val.mq2 ?? null,
    val.mq2_adc ?? null,
    val.mq135 ?? null,
    val.mq135_adc ?? null,
    val.free_heap ?? null,
  ])
}

function normalizeLiveRtdbPacket(batteryId, val) {
  if (!val || typeof val !== 'object') return null
  if (isMockTelemetryPacket(val)) return null

  const epochMs = extractEpochMs(val)
  if (epochMs != null) {
    return normalizeEsp32Packet(val, { now: epochMs })
  }

  // Raw ESP32 packets carry millis() uptime rather than epoch time.
  // Require observing an actual change in the RTDB node before marking it live,
  // so stale/static snapshots left in Firebase are never treated as real-time.
  const sig = rawPacketSignature(val)
  const nowMs = Date.now()
  const prev = rtdbFreshnessTracker.get(batteryId)

  if (!prev) {
    rtdbFreshnessTracker.set(batteryId, { sig, changedAt: nowMs, liveVerified: false })
    const unverified = normalizeEsp32Packet(val, { now: null })
    return unverified ? { ...unverified, liveVerified: false } : null
  }

  if (prev.sig !== sig) {
    rtdbFreshnessTracker.set(batteryId, { sig, changedAt: nowMs, liveVerified: true })
    const live = normalizeEsp32Packet(val, { now: nowMs })
    return live ? { ...live, liveVerified: true } : null
  }

  if (prev.liveVerified) {
    const cachedLive = normalizeEsp32Packet(val, { now: prev.changedAt })
    return cachedLive ? { ...cachedLive, liveVerified: true } : null
  }

  const stillStatic = normalizeEsp32Packet(val, { now: null })
  return stillStatic ? { ...stillStatic, liveVerified: false } : null
}

function getAdminApp() {
  try {
    const existingApps = getApps()
    if (existingApps.length > 0) {
      return existingApps[0]
    }

    const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'batteryvital'
    const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL || 'firebase-adminsdk-fbsvc@batteryvital.iam.gserviceaccount.com'
    
    let privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY
    if (privateKey) {
      // Strip surrounding quotes if wrapped in quotes on Render / Vercel
      privateKey = privateKey.trim()
      if ((privateKey.startsWith('"') && privateKey.endsWith('"')) || (privateKey.startsWith("'") && privateKey.endsWith("'"))) {
        privateKey = privateKey.slice(1, -1)
      }
      privateKey = privateKey.replace(/\\n/g, '\n')
    }

    const databaseURL = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL || 'https://batteryvital-default-rtdb.asia-southeast1.firebasedatabase.app/'

    if (privateKey && clientEmail) {
      return initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
        databaseURL,
      })
    } else {
      return initializeApp({
        projectId,
        databaseURL,
      })
    }
  } catch (err) {
    console.error('Firebase Admin App initialization error:', err.message)
    return null
  }
}

const adminApp = getAdminApp()
export const adminDb = adminApp ? getDatabase(adminApp) : null
export const adminAuth = adminApp ? getAuth(adminApp) : null

/**
 * Fetch latest telemetry for a battery from Firebase RTDB safely.
 * Raw ESP32 packets (mA/mW + millis()-uptime timestamp) are normalized here
 * so every API route receives consistent units and real epoch timestamps.
 */
export async function getLatestTelemetry(batteryId = 'BAT001') {
  if (!adminDb) return null
  try {
    const snapshot = await adminDb.ref(`live_data/${batteryId}`).once('value')
    if (snapshot.exists()) {
      const val = snapshot.val()
      if (val && typeof val === 'object') {
        return normalizeLiveRtdbPacket(batteryId, val)
      }
    }
    const rootSnapshot = await adminDb.ref('live_data').once('value')
    if (rootSnapshot.exists()) {
      const rootVal = rootSnapshot.val()
      if (rootVal && typeof rootVal === 'object' && rootVal[batteryId]) {
        return normalizeLiveRtdbPacket(batteryId, rootVal[batteryId])
      }
    }
    return null
  } catch (err) {
    console.error('getLatestTelemetry Admin error:', err.message)
    return null
  }
}

/**
 * Write telemetry data to Firebase RTDB safely
 */
export async function updateLatestTelemetry(batteryId = 'BAT001', data) {
  if (!adminDb) return false
  try {
    await adminDb.ref(`live_data/${batteryId}`).update({
      ...data,
      batteryId,
      timestamp: Date.now(),
    })
    return true
  } catch (err) {
    console.error('updateLatestTelemetry Admin error:', err.message)
    return false
  }
}

/**
 * Write control command to Firebase RTDB for ESP32 polling/listener safely.
 * Uses update (merge) so LED/buzzer/profile/auto_mode keys never clobber
 * each other — the commands node is shared by every dispatch path.
 */
export async function setAdminCommand(batteryId = 'BAT001', commandPayload) {
  if (!adminDb) return false
  try {
    await adminDb.ref(`commands/${batteryId}`).update({
      ...commandPayload,
      updatedAt: Date.now(),
    })
    return true
  } catch (err) {
    console.error('setAdminCommand Admin error:', err.message)
    return false
  }
}

/**
 * Read control commands safely
 */
export async function getAdminCommand(batteryId = 'BAT001') {
  if (!adminDb) return null
  try {
    const snapshot = await adminDb.ref(`commands/${batteryId}`).once('value')
    return snapshot.exists() ? snapshot.val() : null
  } catch (err) {
    console.error('getAdminCommand Admin error:', err.message)
    return null
  }
}

/**
 * Write alert to Firebase RTDB `/alerts` safely
 */
export async function pushAdminAlert(alertPayload) {
  if (!adminDb) return null
  try {
    const newAlertRef = adminDb.ref('alerts').push()
    await newAlertRef.set({
      ...alertPayload,
      id: newAlertRef.key,
      timestamp: Date.now(),
    })
    return newAlertRef.key
  } catch (err) {
    console.error('pushAdminAlert Admin error:', err.message)
    return null
  }
}

export default adminApp
