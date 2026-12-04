'use client'

import { useEffect, useRef, useState } from 'react'
import { db } from '../lib/firebase'
import { ref, onValue, get, update } from 'firebase/database'
import { normalizeEsp32Packet, isMockTelemetryPacket, extractEpochMs } from '../lib/esp32'

const LIVE_FRESHNESS_MS = 30000

function snapshotSignature(val) {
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

export function useFirebase(batteryId = 'BAT001') {
  const [data, setData] = useState(null)
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState(null)
  const initialSnapshotRef = useRef(true)
  const lastSigRef = useRef(null)

  useEffect(() => {
    let unsubscribe = null
    let disposed = false
    initialSnapshotRef.current = true
    lastSigRef.current = null
    setData(null)
    setConnected(false)

    const processIncoming = (val) => {
      if (!val || typeof val !== 'object' || isMockTelemetryPacket(val)) {
        setData(null)
        setConnected(false)
        return
      }

      const sig = snapshotSignature(val)
      const epochMs = extractEpochMs(val)

      if (epochMs != null) {
        initialSnapshotRef.current = false
        lastSigRef.current = sig
        if (Date.now() - epochMs > LIVE_FRESHNESS_MS) {
          // Stale snapshot sitting in RTDB; wait for a fresh packet.
          setData(null)
          setConnected(false)
          return
        }
        const normalized = normalizeEsp32Packet(val, { now: epochMs })
        if (!normalized) {
          setData(null)
          setConnected(false)
          return
        }
        setData(normalized)
        setConnected(true)
        setError(null)
        return
      }

      // Raw ESP32 packet carries millis() uptime only: ignore static initial
      // snapshot until a fresh update is actually pushed by the hardware.
      if (initialSnapshotRef.current) {
        initialSnapshotRef.current = false
        lastSigRef.current = sig
        setData(null)
        setConnected(false)
        return
      }

      if (sig === lastSigRef.current) {
        return
      }

      lastSigRef.current = sig
      const normalized = normalizeEsp32Packet(val, { now: Date.now() })
      if (!normalized) {
        setData(null)
        setConnected(false)
        return
      }
      setData(normalized)
      setConnected(true)
      setError(null)
    }

    try {
      const dataRef = ref(db, `live_data/${batteryId}`)

      unsubscribe = onValue(
        dataRef,
        (snapshot) => {
          if (disposed) return
          if (snapshot.exists()) {
            processIncoming(snapshot.val())
          } else {
            // Check /live_data specifically for batteryId child
            get(ref(db, 'live_data'))
              .then((rootSnap) => {
                if (disposed || !rootSnap.exists()) return
                const rootVal = rootSnap.val()
                const val =
                  rootVal && typeof rootVal === 'object' && rootVal[batteryId]
                    ? rootVal[batteryId]
                    : null
                processIncoming(val)
              })
              .catch((err) => {
                console.error('Firebase live_data fallback read error:', err)
              })
          }
        },
        (err) => {
          console.error('Firebase Realtime Database error:', err)
          setConnected(false)
          setError(err.message)
        }
      )
    } catch (err) {
      console.error('useFirebase setup error:', err)
      setError(err.message)
      setConnected(false)
    }

    return () => {
      disposed = true
      if (typeof unsubscribe === 'function') {
        unsubscribe()
      }
    }
  }, [batteryId])

  const sendFirebaseControl = async (command, value) => {
    try {
      const cmdRef = ref(db, `commands/${batteryId}`)
      const payload = {
        command,
        value: value !== undefined ? value : true,
        ts: Date.now(),
        updatedAt: Date.now(),
      }
      // Merge, never overwrite: the node also carries profile/auto_mode/LED keys.
      await update(cmdRef, payload)
      return { accepted: true, payload }
    } catch (err) {
      console.error('sendFirebaseControl error:', err)
      return { accepted: false, error: err.message }
    }
  }

  return { data, connected, error, sendCommand: sendFirebaseControl }
}

export default useFirebase