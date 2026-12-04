'use client'

import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useFirebase } from './useFirebase'
import { authHeaders as headerAuth } from '../lib/clientToken'
import { isMockTelemetryPacket } from '../lib/esp32'

const POLL_INTERVAL_MS = 4000
const POLL_TIMEOUT_MS = 5000
const LIVE_TIMEOUT_MS = 30000

function createTimeoutSignal(ms) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return { signal: controller.signal, clear: () => clearTimeout(timer) }
}

function resolveBatteryId(provided) {
  if (provided) return provided
  try {
    return localStorage.getItem('bv_active_device') || 'BAT001'
  } catch (e) {
    return 'BAT001'
  }
}

export function useRealTimeData(batteryId) {
  const resolvedId = resolveBatteryId(batteryId)
  const [activeId, setActiveId] = useState(() => resolvedId)
  const [noDevice, setNoDevice] = useState(!resolvedId)

  useEffect(() => {
    const newId = resolveBatteryId(batteryId)
    setActiveId(newId)
    setNoDevice(!newId)
  }, [batteryId])

  // Always call useFirebase - pass a placeholder when no device to satisfy React Hooks rules
  const firebaseArg = activeId || 'placeholder-no-device'
  const { connected: firebaseConnected, data: firebaseData, sendCommand: sendFirebaseCmd } = useFirebase(firebaseArg)
  
  const [data, setData] = useState(null)
  const [history, setHistory] = useState([])
  const [connected, setConnected] = useState(false)
  const [mode, setMode] = useState('poll')
  const [error, setError] = useState(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [telemetryCount, setTelemetryCount] = useState(0)
  const lastPacketSigRef = useRef(null)

  // Periodic clock tick so disconnection is detected promptly if ESP32 stops streaming
  useEffect(() => {
    const ticker = setInterval(() => setNowMs(Date.now()), 2000)
    return () => clearInterval(ticker)
  }, [])

  // 1. Load historical readings from MongoDB for charts/history log ONLY (never into live `data`)
  useEffect(() => {
    if (noDevice || !activeId) {
      setData(null)
      setHistory([])
      setConnected(false)
      setTelemetryCount(0)
      lastPacketSigRef.current = null
      return
    }

    setData(null)
    setConnected(false)
    setTelemetryCount(0)
    lastPacketSigRef.current = null

    let active = true
    async function loadInitialHistory() {
      try {
        const resp = await fetch(`/api/history?batteryId=${encodeURIComponent(activeId)}&limit=50&t=${Date.now()}`)
        if (resp.ok) {
          const json = await resp.json()
          if (active && json.data && Array.isArray(json.data) && json.data.length > 0) {
            setHistory(json.data.filter((row) => !isMockTelemetryPacket(row)))
          } else if (active) {
            setHistory([])
          }
        }
      } catch (err) {
        // Silently continue to live stream/polling
      }
    }

    loadInitialHistory()

    return () => {
      active = false
    }
  }, [activeId, noDevice])

  // Latest telemetry capture time as an epoch-ms value (or null before first live packet)
  const lastSeen = useMemo(() => {
    if (noDevice || !data) return null
    const ts = data?.timestamp ?? data?.receivedAt ?? data?.ts
    if (ts == null) return null
    const parsed = typeof ts === 'number' ? ts : new Date(ts).getTime()
    return Number.isFinite(parsed) && parsed > 1e12 ? parsed : null
  }, [data, noDevice])

  // Helper to append a live reading to history without duplicating timestamps
  const appendHistory = useCallback((newReading) => {
    if (!newReading || isMockTelemetryPacket(newReading)) return
    const readTs = newReading.timestamp || newReading.ts || newReading.time || Date.now()
    const timeMs = typeof readTs === 'number' ? readTs : new Date(readTs).getTime()

    setHistory((prev) => {
      const last = prev[prev.length - 1]
      const lastTs = last ? (last.timestamp || last.ts || last.time || 0) : 0
      const lastTimeMs = typeof lastTs === 'number' ? lastTs : new Date(lastTs).getTime()
      if (Math.abs(timeMs - lastTimeMs) < 500) {
        const updated = [...prev]
        updated[updated.length - 1] = { ...last, ...newReading, time: timeMs, timestamp: timeMs }
        return updated.slice(-50)
      }
      return [...prev, { time: timeMs, timestamp: timeMs, ...newReading }].slice(-50)
    })
  }, [])

  // Firebase real-time stream path
  useEffect(() => {
    if (noDevice) return
    if (firebaseConnected && firebaseData && !isMockTelemetryPacket(firebaseData)) {
      const sig = `${firebaseData.timestamp ?? firebaseData.receivedAt ?? ''}|${firebaseData.uptime ?? ''}|${firebaseData.batteryVoltage ?? firebaseData.voltage ?? ''}|${firebaseData.loadCurrent ?? firebaseData.current ?? ''}`
      if (sig !== lastPacketSigRef.current) {
        lastPacketSigRef.current = sig
        setTelemetryCount((c) => c + 1)
      }
      setMode('firebase')
      setConnected(true)
      setError(null)
      appendHistory(firebaseData)
      setData(firebaseData)
    } else if (!firebaseConnected && mode === 'firebase') {
      setConnected(false)
      setData(null)
      setTelemetryCount(0)
      lastPacketSigRef.current = null
    }
  }, [firebaseConnected, firebaseData, noDevice, appendHistory, mode])

  // HTTP polling fallback (only while Firebase RTDB live stream has no live data)
  useEffect(() => {
    if (noDevice || firebaseConnected) return undefined

    let active = true
    let timer = null
    let timed = null

    async function fetchData() {
      timed = createTimeoutSignal(POLL_TIMEOUT_MS)
      try {
        const resp = await fetch(
          `/api/telemetry?batteryId=${encodeURIComponent(activeId)}&t=${Date.now()}`,
          { signal: timed.signal }
        )
        if (!resp.ok) throw new Error('HTTP ' + resp.status)
        const d = await resp.json()
        const ts = d?.timestamp ?? d?.ts ?? (d?.receivedAt ? new Date(d.receivedAt).getTime() : null)
        const isFreshLive =
          d &&
          d.message !== 'No data yet' &&
          !isMockTelemetryPacket(d) &&
          ts != null &&
          Number.isFinite(Number(ts)) &&
          Date.now() - Number(ts) <= LIVE_TIMEOUT_MS
        if (active && isFreshLive) {
          const sig = `${d.timestamp ?? d.receivedAt ?? ts ?? ''}|${d.uptime ?? ''}|${d.batteryVoltage ?? d.voltage ?? ''}|${d.loadCurrent ?? d.current ?? ''}`
          if (sig !== lastPacketSigRef.current) {
            lastPacketSigRef.current = sig
            setTelemetryCount((c) => c + 1)
          }
          setData(d)
          setConnected(true)
          setError(null)
          setMode((m) => (m === 'firebase' ? m : 'poll'))
          appendHistory(d)
        } else if (active) {
          setConnected(false)
          setData(null)
          setTelemetryCount(0)
          lastPacketSigRef.current = null
        }
      } catch (e) {
        if (active) {
          setConnected(false)
          setData(null)
          setError(e.name === 'AbortError' ? 'Telemetry request timed out' : e.message)
        }
      } finally {
        if (timed) timed.clear()
      }
    }

    fetchData()
    timer = setInterval(fetchData, POLL_INTERVAL_MS)

    return () => {
      active = false
      if (timer) clearInterval(timer)
      if (timed) timed.clear()
    }
  }, [activeId, firebaseConnected, noDevice, appendHistory])

  const sendControl = async (command, value) => {
    if (noDevice) {
      return { accepted: false, error: 'No battery device selected' }
    }
    const requestId = Math.random().toString(16).slice(2, 10)
    const payload = {
      command,
      value: value !== undefined ? value : command.toLowerCase().includes('on'),
      requestId,
    }

    if (firebaseConnected) {
      await sendFirebaseCmd(command, value)
    }

    try {
      const response = await fetch('/api/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headerAuth() },
        body: JSON.stringify({ ...payload, batteryId: activeId }),
      })
      let body = null
      try { body = await response.json() } catch (e) { /* ignore */ }
      return { requestId, accepted: response.ok, body }
    } catch (e) {
      return { requestId, accepted: false, error: e.message }
    }
  }

  const isDisconnected = noDevice || !connected || !lastSeen || (nowMs - lastSeen) > LIVE_TIMEOUT_MS

  return {
    data: noDevice || isDisconnected ? null : data,
    history: noDevice ? [] : history,
    connected: noDevice || isDisconnected ? false : connected,
    mode: noDevice ? 'idle' : mode,
    error: noDevice ? 'No battery device selected. Use the device switcher to select a device.' : error,
    lastSeen: isDisconnected ? null : lastSeen,
    isDisconnected,
    telemetryCount: noDevice || isDisconnected ? 0 : telemetryCount,
    batteryId: noDevice ? null : activeId,
    sendControl,
  }
}

export default useRealTimeData