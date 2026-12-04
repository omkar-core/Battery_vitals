'use client'

import { useEffect, useMemo, useState, useRef, useCallback } from 'react'
import Link from 'next/link'
import Layout from '../components/Layout'
import MetricCard from '../components/MetricCard'
import LiveChart from '../components/LiveChart'
import Sparkline from '../components/Sparkline'
import ControlPanel from '../components/ControlPanel'
import AIInsights from '../components/AIInsights'
import AlertsList from '../components/AlertsList'
import DataTicker from '../components/DataTicker'
import SocRing from '../components/SocRing'
import EnergyFlow from '../components/EnergyFlow'
import NeedleGauge from '../components/NeedleGauge'
import MoodBadge from '../components/MoodBadge'
import RecentTelemetryFeed from '../components/dashboard/RecentTelemetryFeed'
import ElectricalMeasurements from '../components/battery/ElectricalMeasurements'
import SkeletonLoader, { SkeletonMetric, SkeletonChart, SkeletonControl, SkeletonAI } from '../components/SkeletonLoader'
import { useRealTimeData } from '../hooks/useRealTimeData'
import { useAI } from '../hooks/useAI'
import { useActiveProfile } from '../hooks/useActiveProfile'
import { useAuth } from '../hooks/useAuth'
import { authHeaders } from '../lib/clientToken'
import { isMockTelemetryPacket } from '../lib/esp32'
import {
  bhiStatus,
  safetyColor,
  safetyLabel,
  formatNumber,
  normalizeTelemetry,
  getConnectionState,
  formatUptime,
  rssiToBars,
  playAlertChime,
} from '../lib/utils'
import animStyles from '../styles/anim.module.css'
import styles from '../styles/dashboard.module.css'

const CIRC = 2 * Math.PI * 82

const AUTO_AI_INTERVAL = 12
const TIME_RANGE_MINUTES = { '1h': 60, '6h': 360, '24h': 1440, '7d': 10080 }

export default function Dashboard() {
  const { data, history, connected, mode, error, isDisconnected: hookDisconnected, telemetryCount, batteryId: activeBatteryId, sendControl } = useRealTimeData()
  const { analysis, diagnostic, loading, analysisError, lastAnalyzedAt, runAnalysis, fetchLatestDiagnostic } = useAI()
  const { user, token } = useAuth()
  const { voltageBand } = useActiveProfile(data?.batteryId || data?.battery?.batteryId)
  const [commands, setCommands] = useState({ auto_mode: true })
  const [alerts, setAlerts] = useState([])
  const [alertsLoading, setAlertsLoading] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(false)
  const [lastChimeTs, setLastChimeTs] = useState(0)
  const [rangeHistory, setRangeHistory] = useState(null)
  const lastAutoCountRef = useRef(0)
  const lastAutoRunAtRef = useRef(0)

  useEffect(() => {
    fetch('/api/control', { headers: authHeaders() })
      .then((r) => r.json())
      .then(setCommands)
      .catch(() => {})
  }, [])

  useEffect(() => {
    let cancelled = false
    setAlertsLoading(true)
    fetch('/api/alerts?limit=8', { headers: authHeaders() })
      .then((r) => r.json())
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          setAlerts(list)
          // Play chime for fresh critical/warning alerts if sound enabled
          if (soundEnabled && list.length > 0) {
            const newest = list[0]
            const alertTime = new Date(newest.time).getTime()
            if (alertTime > lastChimeTs && !newest.acknowledged) {
              setLastChimeTs(alertTime)
              playAlertChime(newest.severity)
            }
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAlertsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [data, soundEnabled, lastChimeTs])

  const handleControl = (name, value, label) => {
    return sendControl(name, value).then(() => {
      fetch('/api/control', { headers: authHeaders() })
        .then((r) => r.json())
        .then(setCommands)
        .catch(() => {})
    })
  }

  // --- normalized live reading ---
  const live = useMemo(() => {
    const [row] = normalizeTelemetry(data ? [data] : [])
    return row || {}
  }, [data])

  const handleAnalyze = useCallback((form) => {
    const payload = form && Object.keys(form).length > 0 ? form : {
      batteryId: data?.batteryId || data?.battery?.batteryId || activeBatteryId || 'BAT001',
      voltage: live.voltage,
      batteryVoltage: data?.batteryVoltage ?? live.voltage,
      loadSupplyVoltage: data?.loadSupplyVoltage ?? live.loadSupplyVoltage,
      current: live.current,
      loadCurrent: data?.loadCurrent ?? live.current,
      power: live.power,
      loadPower: data?.loadPower ?? live.power,
      shuntVoltage_mV: data?.shuntVoltage_mV,
      temperature: live.temperature,
      humidity: live.humidity,
      gasMq2: live.gasMq2,
      gasMq135: live.gasMq135,
      mq2_adc: data?.mq2_adc ?? live.gasMq2,
      mq135_adc: data?.mq135_adc ?? live.gasMq135,
      dht_source: data?.dht_source,
      ina_ok: data?.ina_ok,
      dht_ok: data?.dht_ok,
      gas_warm: data?.gas_warm,
      soc: live.soc,
      soh: live.soh,
      bhi: live.bhi,
      safety: live.safety || 'SAFE',
      resistance: live.resistance,
    }
    return runAnalysis({ payload })
  }, [data, activeBatteryId, live, runAnalysis])

  // Fetch latest saved diagnostic on battery selection / connect
  useEffect(() => {
    if (activeBatteryId) {
      fetchLatestDiagnostic(activeBatteryId)
    }
  }, [activeBatteryId, fetchLatestDiagnostic])

  // Time-range switching from top contextual bar (1h / 6h / 24h / 7d)
  const handleTimeRangeChange = useCallback(async (range) => {
    if (range === '1h') {
      setRangeHistory(null)
      return
    }
    const minutes = TIME_RANGE_MINUTES[range] || 60
    const limit = minutes >= 1440 ? 250 : 120
    try {
      const targetId = activeBatteryId || 'BAT001'
      const res = await fetch(`/api/history?batteryId=${encodeURIComponent(targetId)}&minutes=${minutes}&limit=${limit}`)
      if (res.ok) {
        const json = await res.json()
        const rows = Array.isArray(json.data) ? json.data.filter((row) => !isMockTelemetryPacket(row)) : []
        setRangeHistory(rows)
      }
    } catch (e) {
      // Keep current history on transient network error
    }
  }, [activeBatteryId])

  const effectiveHistory = rangeHistory ?? history
  const sparkRows = useMemo(() => normalizeTelemetry(effectiveHistory).slice(-24), [effectiveHistory])
  const sparkData = useMemo(() => sparkRows, [sparkRows])

  const lastSeen = data?.timestamp || data?.receivedAt || data?.ts

  // Connection State
  const connState = useMemo(() => {
    if (!connected && !data) return { state: 'CONNECTING', label: 'Awaiting live ESP32...', color: '#38BDF8' }
    return getConnectionState(lastSeen)
  }, [connected, data, lastSeen])

  // Deterministic Disconnected / No Battery check
  const isDisconnected = useMemo(() => {
    if (hookDisconnected || !connected || !data) return true
    if (connState.state === 'OFFLINE' || connState.state === 'NO_DATA') return true
    if (data?.voltage != null && Number(data.voltage) <= 0.05 && (data.current == null || Math.abs(Number(data.current)) <= 0.005)) return true
    return false
  }, [hookDisconnected, connected, data, connState.state])

  // Automatically trigger AI analysis every 12 live ESP32 telemetry updates
  useEffect(() => {
    if (isDisconnected || !data || telemetryCount <= 0) {
      if (isDisconnected) lastAutoCountRef.current = 0
      return
    }
    if (!token && !user) return
    if (telemetryCount % AUTO_AI_INTERVAL !== 0) return
    if (telemetryCount === lastAutoCountRef.current) return
    if (loading || Date.now() - lastAutoRunAtRef.current < 15000) return

    lastAutoCountRef.current = telemetryCount
    lastAutoRunAtRef.current = Date.now()
    handleAnalyze()
  }, [isDisconnected, data, telemetryCount, token, user, loading, handleAnalyze])

  const bhi = isDisconnected ? null : live.bhi
  const bhiLocal = bhiStatus(bhi)
  const voltage = isDisconnected ? null : live.voltage
  const current = isDisconnected ? null : live.current
  const power = isDisconnected ? null : (live.power != null ? live.power : (voltage != null && current != null ? Number((voltage * current).toFixed(3)) : null))
  const soc = isDisconnected ? null : live.soc
  const soh = isDisconnected ? null : live.soh
  const resistance = isDisconnected ? null : live.resistance
  const temperature = isDisconnected ? null : live.temperature
  const humidity = isDisconnected ? null : live.humidity
  const gasMq2 = isDisconnected ? null : live.gasMq2
  const gasMq135 = isDisconnected ? null : live.gasMq135
  const cycles = isDisconnected ? null : live.cycles
  const efficiency = isDisconnected ? null : live.efficiency
  const rul = isDisconnected ? null : live.rul
  const inferred = isDisconnected ? null : (data?.inferredBattery || data?.battery?.inferredBattery || live?.inferredBattery)
  const remainingRuntime = isDisconnected ? null : (data?.remainingRuntime || data?.battery?.remainingRuntime || live?.remainingRuntime)

  // L4 - Ticker items with deltas against the previous sample (real data only)
  const tickerItems = useMemo(() => {
    if (isDisconnected) {
      return [
        { key: 'v', label: 'VOLT', value: '--', delta: null, deltaText: '' },
        { key: 'i', label: 'CURR', value: '--', delta: null, deltaText: '' },
        { key: 'p', label: 'PWR', value: '--', delta: null, deltaText: '' },
        { key: 's', label: 'SOC', value: '--', delta: null, deltaText: '' },
        { key: 't', label: 'TEMP', value: '--', delta: null, deltaText: '' },
        { key: 'bhi', label: 'BHI', value: '--', delta: null, deltaText: '' },
      ]
    }
    const prev = sparkRows[sparkRows.length - 2] || {}
    const delta = (cur, p) => (cur == null || p == null ? null : Number(cur) - Number(p))
    const dTxt = (cur, p) => {
      const d = delta(cur, p)
      return d == null
        ? ''
        : `${d >= 0 ? '+' : ''}${Math.abs(d) >= 10 ? Math.round(d) : d.toFixed(2)}`
    }
    const items = []
    if (voltage != null) items.push({ key: 'v', label: 'VOLT', value: `${formatNumber(voltage)}V`, delta: delta(voltage, prev.voltage), deltaText: dTxt(voltage, prev.voltage) })
    if (current != null) {
      const mA = (current * 1000).toFixed(1)
      const cVal = Math.abs(current) < 0.1 && current !== 0 ? `${current.toFixed(3)}A` : `${formatNumber(current)}A`
      items.push({ key: 'i', label: 'CURR', value: `${cVal} (${mA}mA)`, delta: delta(current, prev.current), deltaText: dTxt(current, prev.current) })
    }
    if (power != null) {
      const mW = (power * 1000).toFixed(1)
      const pVal = Math.abs(power) < 0.1 && power !== 0 ? `${power.toFixed(3)}W` : `${formatNumber(power)}W`
      items.push({ key: 'p', label: 'PWR', value: `${pVal} (${mW}mW)`, delta: delta(power, prev.power), deltaText: dTxt(power, prev.power) })
    }
    if (soc != null) items.push({ key: 's', label: 'SOC', value: `${Math.round(soc)}%`, delta: delta(soc, prev.soc), deltaText: dTxt(soc, prev.soc) })
    if (temperature != null) items.push({ key: 't', label: 'TEMP', value: `${formatNumber(temperature, 1)}°C`, delta: delta(temperature, prev.temperature), deltaText: dTxt(temperature, prev.temperature) })
    if (bhi != null) items.push({ key: 'bhi', label: 'BHI', value: `${Math.round(bhi)}`, delta: delta(bhi, prev.bhi), deltaText: dTxt(bhi, prev.bhi) })
    return items
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDisconnected, sparkRows, voltage, current, power, soc, temperature, bhi])

  // Remaining capacity label for the SOC ring (real SOC × nominal capacity)
  const capacityAh = data?.battery?.capacityAh ?? data?.capacityAh
  const remainingLabel =
    !isDisconnected && soc != null && Number(capacityAh) > 0
      ? `${Math.round((Number(soc) / 100) * Number(capacityAh) * 1000)} mAh left`
      : null

  // Safety State with 5 variants + DISCONNECTED
  const rawSafety = isDisconnected
    ? 'DISCONNECTED'
    : (data?.battery?.safety ?? data?.safety ?? 'SAFE').toUpperCase()
  const isCriticalOrEmergency = rawSafety === 'CRITICAL' || rawSafety === 'EMERGENCY'
  const isSensorFault =
    !isDisconnected &&
    !isCriticalOrEmergency &&
    (rawSafety === 'SENSOR_FAULT' ||
      data?.ina_ok === false ||
      data?.battery?.ina_ok === false)
  const safety = isSensorFault ? 'SENSOR_FAULT' : rawSafety

  // Sync ControlPanel state with live physical ESP32 actuators in auto mode
  const activeControlState = useMemo(() => {
    if (commands?.auto_mode && data && !isDisconnected) {
      return {
        ...commands,
        green_led: data.green_led ?? (safety === 'SAFE'),
        yellow_led: data.yellow_led ?? (safety === 'CAUTION' || safety === 'WARNING'),
        red_led: data.red_led ?? (safety === 'CRITICAL' || safety === 'EMERGENCY'),
        buzzer: data.buzzer ?? false,
      }
    }
    return commands
  }, [commands, data, safety, isDisconnected])

  const profile = isDisconnected ? null : (data?.battery?.profile ?? data?.profile ?? null)
  const rawOp = isDisconnected ? 'DISCONNECTED' : (data?.battery?.op ?? data?.op ?? 'IDLE').toUpperCase()
  const op =
    isDisconnected
      ? 'DISCONNECTED'
      : current != null && Math.abs(current) > 0.05
      ? current > 0.05
        ? 'DISCHARGING'
        : 'CHARGING'
      : rawOp

  const phase = isDisconnected ? null : (data?.battery?.phase ?? data?.phase)
  const ddLock = !isDisconnected && (data?.battery?.ddLock ?? data?.ddLock)
  const gasWarm = isDisconnected ? null : (data?.gas_warm ?? data?.gasIndex?.warm ?? data?.gas?.warm ?? data?.warm ?? null)
  const gasWRem = !isDisconnected && (data?.gasIndex?.wRem ?? data?.gas?.wRem ?? data?.wRem)

  // Network metrics
  const net = {
    uptime: isDisconnected ? null : (data?.network?.uptime ?? data?.uptime),
    rssi: isDisconnected ? null : (data?.network?.rssi ?? data?.wifi_rssi ?? data?.rssi),
    heap: isDisconnected ? null : (data?.network?.free_heap ?? data?.free_heap ?? data?.heap),
    requests: isDisconnected ? null : (data?.network?.requests ?? data?.requests),
    errors: isDisconnected ? 0 : (data?.errors ?? data?.error_count ?? 0),
  }
  const wifiInfo = rssiToBars(net.rssi)

  // Sensor Health Chips
  const batterySec = data?.battery || data
  const envSec = data?.environment || data
  const gasSec = data?.gas || data
  const dhtSource = String(
    data?.dht_source || envSec?.dht_source || envSec?.source || (data?.dht_ok === false ? 'UNAVAILABLE' : temperature != null ? 'DHT11_LIVE' : 'UNAVAILABLE')
  ).toUpperCase()

  const voltageChip = isDisconnected
    ? 'N_C'
    : data?.ina_ok === false
    ? 'FAULT'
    : voltage != null && (voltage < 9.5 || voltage > 15)
    ? 'RANGE'
    : 'OK'
  const currentChip = isDisconnected ? 'N_C' : data?.ina_ok === false ? 'FAULT' : 'OK'
  const tempChip = isDisconnected
    ? 'N_C'
    : dhtSource === 'UNAVAILABLE' || data?.dht_ok === false
    ? 'FAULT'
    : dhtSource === 'EXTERNAL_REFERENCE'
    ? 'REF'
    : temperature != null && (temperature < 0 || temperature > 65)
    ? 'RANGE'
    : 'OK'
  const humChip = isDisconnected
    ? 'N_C'
    : dhtSource === 'UNAVAILABLE' || data?.dht_ok === false
    ? 'FAULT'
    : dhtSource === 'EXTERNAL_REFERENCE'
    ? 'REF'
    : 'OK'
  const gasMq2Chip = isDisconnected ? 'N_C' : gasWarm === false ? 'WARM' : gasSec?.status_mq2 || 'OK'
  const gasMq135Chip = isDisconnected ? 'N_C' : gasWarm === false ? 'WARM' : gasSec?.status_mq135 || 'OK'

  const bhiOffset = CIRC - (Math.min(100, Math.max(0, bhi ?? 0)) / 100) * CIRC
  const sohOffset = CIRC - (Math.min(100, Math.max(0, soh ?? 0)) / 100) * CIRC

  // Safety Badge class mapping
  const safetyClass =
    safety === 'DISCONNECTED'
      ? styles.safety_safe
      : safety === 'CRITICAL' || safety === 'EMERGENCY'
      ? styles.safety_critical
      : safety === 'WARNING'
      ? styles.safety_warning
      : safety === 'CAUTION'
      ? styles.safety_caution
      : safety === 'SENSOR_FAULT'
      ? styles.safety_sensor_fault
      : styles.safety_safe

  return (
    <Layout connected={connected} mode={mode} lastSeen={lastSeen} data={data} onTimeRangeChange={handleTimeRangeChange}>
      {/* L4 - Live data ticker strip */}
      <DataTicker items={tickerItems} />

      {/* Header with Title and 4-State Connection Indicator */}
      <div className={styles.header}>
        <div>
          <h1 className={styles.pageTitle}>
            Live Battery <span className="gradText">Telemetry &amp; Vitals</span>
          </h1>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
            Real-time telemetry stream from ESP32 • Firebase Realtime Database • AI Predictive Safety
          </div>
<div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <Link
                href="/validation"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '3px 10px',
                  borderRadius: 6,
                  backgroundColor: 'rgba(16, 185, 129, 0.12)',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  color: '#34d399',
                  fontSize: 11.5,
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                <span>📊</span>
                <span>NASA Benchmark (18.8 MAE)</span>
              </Link>
            </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            onClick={() => {
              setSoundEnabled(!soundEnabled)
              if (!soundEnabled) playAlertChime('INFO')
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 100,
              background: soundEnabled ? 'rgba(0, 232, 160, 0.12)' : 'var(--input-bg)',
              border: `1px solid ${soundEnabled ? 'rgba(0, 232, 160, 0.3)' : 'var(--border)'}`,
              color: soundEnabled ? '#00E8A0' : 'var(--text-muted)',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
            }}
            title="Toggle Audio Alert Chime"
          >
            <span>{soundEnabled ? '🔊' : '🔇'}</span>
            <span>Sound {soundEnabled ? 'ON' : 'OFF'}</span>
          </button>

          {/* Connection State Badge */}
          <div
            className={`${styles.liveBadge} ${
              connState.state === 'LIVE'
                ? styles.liveBadgeLive
                : connState.state === 'SLOW'
                ? styles.liveBadgeSlow
                : connState.state === 'STALE'
                ? styles.liveBadgeStale
                : connState.state === 'NO_DATA'
                ? styles.liveBadgeNoData
                : connState.state === 'CONNECTING'
                ? styles.liveBadgeConnecting
                : styles.liveBadgeOffline
            }`}
          >
            <span
              className={
                connState.state === 'LIVE'
                  ? styles.liveDot
                  : connState.state === 'SLOW'
                  ? styles.liveDotSlow
                  : connState.state === 'STALE'
                  ? styles.liveDotStale
                  : connState.state === 'NO_DATA'
                  ? styles.liveDotNoData
                  : connState.state === 'CONNECTING'
                  ? styles.liveDotConnecting
                  : styles.liveDotOffline
              }
            />
            <span>{connState.label}</span>
          </div>
        </div>
      </div>

      {isDisconnected && (
        <div className={styles.notice} style={{ display: 'flex', alignItems: 'center', gap: 10, borderColor: 'rgba(148, 163, 184, 0.3)', background: 'rgba(148, 163, 184, 0.08)', color: 'var(--text-secondary)' }}>
          <span style={{ fontSize: 18 }}>🔌</span>
          <span>
            <strong>ESP32 Disconnected / No Battery Connected</strong> — Live vitals reset to 0 / N/A until live stream is received. Stored telemetry history is available below.
          </span>
        </div>
      )}

      {ddLock && (
        <div className={styles.lockBanner}>
          <span style={{ fontSize: 18 }}>🔋</span>
          <span>
            Deep-Discharge Lock Active — Battery output held in safety isolation mode to prevent cell
            inversion.
          </span>
        </div>
      )}

      {!isDisconnected && gasWarm === false && (
        <div className={styles.mqBanner}>
          <span>🔥</span> MQ-2 / MQ-135 heating coil stabilization in progress (~
          {gasWRem || '45'}s remaining). Raw ADC is shown; ppm estimates await warm-up &amp; calibration.
        </div>
      )}

      {/* Top Profile & Hardware Strip */}
      <div className={styles.profileStrip}>
        {/* Operation Mode */}
        <span
          className={`${styles.opMode} ${
            op === 'CHARGING'
              ? styles.opCharging
              : op === 'DISCHARGING'
              ? styles.opDischarging
              : styles.opIdle
          }`}
        >
          <span>{op === 'CHARGING' ? '↗️' : op === 'DISCHARGING' ? '↘️' : '⏸️'}</span>
          Mode: {op}
        </span>

        {inferred?.inferred ? (
          <span className="chip" style={{ background: 'rgba(56, 189, 248, 0.12)', border: '1px solid rgba(56, 189, 248, 0.35)', color: '#38bdf8' }}>
            <span>🔋</span> Auto: {inferred.cellType} ({inferred.confidence})
          </span>
        ) : profile ? (
          <span className="chip">
            <span>⚙️</span> {profile}
          </span>
        ) : null}
        {remainingRuntime?.formatted && !remainingRuntime?.isIdle && (
          <span className="chip" style={{ background: 'rgba(0, 232, 160, 0.12)', border: '1px solid rgba(0, 232, 160, 0.35)', color: '#00e8a0' }}>
            <span>⏱️</span> Runtime: {remainingRuntime.formatted}
          </span>
        )}
        {phase && (
          <span className="chip">
            <span>⚡</span> {phase}
          </span>
        )}
        {net.uptime != null && (
          <span className="chip" title={`Raw uptime: ${net.uptime}s`}>
            <span>⏱️</span> Uptime {formatUptime(net.uptime)}
          </span>
        )}
        {net.rssi != null && (
          <span className="chip" style={{ color: wifiInfo.color }}>
            <span>📶</span> WiFi {net.rssi} dBm ({wifiInfo.bars}/4 {wifiInfo.label})
          </span>
        )}
        {net.heap != null && (
          <span className="chip">
            <span>💾</span> Heap {Math.round(net.heap / 1024)} KB free
          </span>
        )}
        {net.errors != null && (
          <span className="chip" style={{ color: net.errors > 0 ? 'var(--state-critical)' : 'var(--state-safe)' }}>
            <span>🔄</span> Errors: {net.errors}
          </span>
        )}
      </div>

      {/* Row 1: Weighted Bento Hero Row */}
      <div className={styles.heroBento}>
        {/* K5 - Live pulse ring that replays on every fresh telemetry frame */}
        {connState.state === 'LIVE' && (
          <span key={lastSeen ?? 'live'} className={animStyles.livePulseOverlay} />
        )}

        {/* Hero Card 1: Dominant Safety State Anchor (4 cols) */}
        <div className={`${styles.heroSafetyCard} ${safetyClass}`}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-tertiary)' }}>
              System Safety Status
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
              {safety === 'CRITICAL' || safety === 'EMERGENCY' ? (
                <span style={{ fontSize: 36 }}>🚨</span>
              ) : (
                <span style={{ fontSize: 36 }}>🛡️</span>
              )}
              <div>
                <div style={{ fontSize: 24, fontWeight: 700, fontFamily: 'var(--font-display)', color: 'var(--text-primary)' }}>
                  {safetyLabel(safety)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  BHI Index: {bhi == null ? '--' : Math.round(bhi)} / 100 ({bhiLocal.label})
                </div>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 20 }}>
            <span className={`${styles.opMode} ${op === 'CHARGING' ? styles.opCharging : op === 'DISCHARGING' ? styles.opDischarging : styles.opIdle}`}>
              <span>{op === 'CHARGING' ? '↗️' : op === 'DISCHARGING' ? '↘️' : '⏸️'}</span>
              Mode: {op}
            </span>
            {inferred?.inferred ? (
              <span className="chip" style={{ background: 'rgba(56, 189, 248, 0.12)', border: '1px solid rgba(56, 189, 248, 0.35)', color: '#38bdf8' }}>
                <span>🔋</span> {inferred.cellType}
              </span>
            ) : profile ? (
              <span className="chip"><span>⚙️</span> {profile}</span>
            ) : null}
          </div>
        </div>

        {/* Hero Card 2: Battery SOH % Gauge (4 cols) */}
        <div className={styles.heroSohCard}>
          <div className={styles.gaugeWrap}>
            <svg viewBox="0 0 200 200" className={styles.gauge}>
              <circle className={styles.gaugeBg} cx="100" cy="100" r="82" />
              <circle
                className={styles.gaugeArc}
                cx="100"
                cy="100"
                r="82"
                stroke="var(--state-info)"
                strokeDasharray={CIRC}
                strokeDashoffset={sohOffset}
              />
            </svg>
            <div className={styles.gaugeCenter}>
              <div className={styles.gaugeScore} style={{ color: 'var(--state-info)' }}>
                {soh == null ? (data?.resistanceMeasurable === false ? 'Honest SOH' : '--') : `${Math.round(soh)}%`}
              </div>
              <div className={styles.gaugeLabel}>
                {soh == null && data?.resistanceMeasurable === false ? 'Awaiting >50mA Load' : 'Battery SOH'}
              </div>
            </div>
          </div>
        </div>

        {/* Hero Card 3: Circular SOC Ring Gauge + Mood (3 cols) */}
        <div className={styles.heroSocCard}>
          <SocRing soc={soc} charging={op === 'CHARGING'} remainingLabel={remainingLabel} />
          <MoodBadge soc={soc} current={current} temperature={temperature} safety={safety} />
        </div>

        {/* Hero Card 4: Live Sparkline Mini-Chart (3 cols) */}
        <div className={styles.heroSparklineCard}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-tertiary)' }}>
              Battery Terminal Voltage
            </span>
            <span style={{ fontSize: 16, fontWeight: 600, fontFamily: 'var(--font-mono)', color: 'var(--state-caution)' }}>
              {formatNumber(voltage)} V
            </span>
          </div>
          <Sparkline data={sparkData} dataKey="voltage" color="var(--state-caution)" height={120} />
        </div>
      </div>

      {/* L1 - Energy flow strip */}
      <div className={styles.energyFlowRow}>
        <EnergyFlow op={op} current={current ?? 0} power={power ?? 0} />
      </div>

      {/* Dedicated electrical measurements from the INA219 */}
      <div style={{ marginBottom: 16 }}>
        <ElectricalMeasurements battery={isDisconnected ? null : data} />
      </div>

      {/* Row 2: Primary Telemetry Metric Strip (6 equal cols) */}
      <div className={styles.metricStrip6}>
        <MetricCard
          title="Battery Terminal Voltage"
          value={formatNumber(voltage)}
          unit="V"
          color="var(--state-caution)"
          icon="⚡"
          chip={voltageChip}
          subtext={inferred?.inferred ? `${inferred.cellType} (Auto)` : (voltageBand ? `Safe: ${voltageBand}` : 'INA219 bus + shunt')}
        />
        <MetricCard
          title="Battery-to-Load Current"
          value={current != null ? (Math.abs(current) < 0.1 && current !== 0 ? current.toFixed(3) : formatNumber(current, 2)) : '--'}
          unit="A"
          color={current < 0 ? 'var(--state-critical)' : 'var(--state-safe)'}
          icon="🔌"
          chip={currentChip}
          subtext={current != null ? `${(current * 1000).toFixed(1)} mA (${Math.abs(current) < 0.05 ? 'Idle' : current > 0 ? 'Discharging' : 'Charging'})` : 'Awaiting sensor'}
        />
        <MetricCard
          title="Load Input Power"
          value={power != null ? (Math.abs(power) < 0.1 && power !== 0 ? power.toFixed(3) : formatNumber(power, 2)) : '--'}
          unit="W"
          color="var(--state-info)"
          icon="💡"
          subtext={power != null ? `${(power * 1000).toFixed(1)} mW (At PWM input)` : '--'}
        />
        <MetricCard
          title="Temperature"
          value={dhtSource === 'UNAVAILABLE' ? '--' : formatNumber(temperature, 1)}
          unit="°C"
          color="var(--state-critical)"
          icon="🌡️"
          chip={tempChip}
          subtext={dhtSource === 'DHT11_LIVE' ? 'DHT11 Live' : dhtSource === 'EXTERNAL_REFERENCE' ? 'External Weather Ref' : 'Unavailable'}
        />
        <MetricCard
          title="Humidity"
          value={dhtSource === 'UNAVAILABLE' ? '--' : formatNumber(humidity, 1)}
          unit="%RH"
          color="var(--state-safe)"
          icon="💧"
          chip={humChip}
          subtext={dhtSource === 'DHT11_LIVE' ? 'DHT11 Live' : dhtSource === 'EXTERNAL_REFERENCE' ? 'External Weather Ref' : 'Unavailable'}
        />
        <MetricCard
          title="SOC (Charge)"
          value={formatNumber(soc, 0)}
          unit="%"
          color="var(--state-safe)"
          icon="🔋"
          delta={soc == null ? null : Number(soc) - (sparkRows[sparkRows.length - 2]?.soc ?? soc)}
          subtext={data?.socMethod ? `${data.socMethod} (Auto)` : 'State of Charge'}
        />
      </div>

      {/* Row 3: Secondary Telemetry Metric Strip (6 equal cols) */}
      <div className={styles.metricStrip6}>
        <MetricCard
          title="Gas (MQ-2)"
          value={formatNumber(gasMq2, 0)}
          unit="ADC"
          color="var(--state-caution)"
          icon="💨"
          chip={gasMq2Chip}
          subtext="Combustible Gases"
        />
        <MetricCard
          title="Gas (MQ-135)"
          value={formatNumber(gasMq135, 0)}
          unit="ADC"
          color="var(--purple)"
          icon="🌫️"
          chip={gasMq135Chip}
          subtext="Air Quality & VOC"
        />
        <MetricCard
          title="Internal Res."
          value={data?.resistanceMeasurable === false ? 'Advisory' : (resistance != null && resistance > 0 ? formatNumber(resistance, 1) : '--')}
          unit={data?.resistanceMeasurable === false ? '' : 'mΩ'}
          color="var(--purple)"
          icon="🧬"
          subtext={data?.resistanceMeasurable === false ? 'Current <50mA (Low Load)' : 'Cell Degradation'}
        />
        <MetricCard
          title="Efficiency"
          value={formatNumber(efficiency, 0)}
          unit="%"
          color="var(--state-caution)"
          icon="📈"
          subtext="Coulombic Return"
        />
        <MetricCard
          title="Discharge EFC"
          value={formatNumber(cycles, 1)}
          unit="cyc"
          color="var(--purple)"
          icon="🔄"
          subtext="Throughput (No Charger)"
        />
        <MetricCard
          title="Est. Runtime"
          value={remainingRuntime?.formatted ? remainingRuntime.formatted.split(' @')[0] : (rul != null ? `${formatNumber(rul, 0)} days` : '--')}
          unit=""
          color="var(--state-safe)"
          icon="⏳"
          subtext={remainingRuntime?.dischargeCurrent_mA ? `Discharge @ ${remainingRuntime.dischargeCurrent_mA} mA` : 'Remaining Discharge'}
        />
      </div>

      {/* Sparkline Strip */}
      <div className={styles.metricsGrid} style={{ marginBottom: 16 }}>
        {[
          { label: 'Voltage Trend', key: 'voltage', color: 'var(--chart-3)' },
          { label: 'Current Flow', key: 'current', color: 'var(--orange)' },
          { label: 'Power Draw', key: 'power', color: 'var(--chart-2)' },
          { label: 'SOC Shift', key: 'soc', color: 'var(--chart-1)' },
          { label: 'Thermal Profile', key: 'temperature', color: 'var(--state-critical)' },
          { label: 'BHI Risk', key: 'bhi', color: 'var(--chart-4)' },
        ].map((s) => (
          <div
            key={s.key}
            className={styles.sparklineMiniCard}
          >
            <div
              style={{
                fontSize: 10,
                color: 'var(--text-muted)',
                textTransform: 'uppercase',
                letterSpacing: 0.6,
                marginBottom: 4,
                fontWeight: 600,
              }}
            >
              {s.label}
            </div>
            <Sparkline data={sparkData} dataKey={s.key} color={s.color} height={32} />
          </div>
        ))}
      </div>

      {/* K3 - Professional instrument panel (needle gauges) */}
      <div className={styles.instrumentRow}>
        <div className={styles.instrumentCard}>
          <NeedleGauge
            label="Battery Current"
            value={current ?? 0}
            min={-20}
            max={20}
            unit=" A"
            digits={Math.abs(current || 0) < 0.1 && current !== 0 ? 3 : 2}
            zones={[
              { min: 0, max: 0.45, color: '#FF2D55' },
              { min: 0.45, max: 0.55, color: '#00E8A0' },
              { min: 0.55, max: 1, color: '#38BDF8' },
            ]}
          />
        </div>
        <div className={styles.instrumentCard}>
          <NeedleGauge
            label="Cell Temperature"
            value={temperature}
            min={-10}
            max={70}
            unit="°C"
            digits={1}
            zones={[
              { min: 0, max: 0.625, color: '#00E8A0' },
              { min: 0.625, max: 0.75, color: '#FFD60A' },
              { min: 0.75, max: 1, color: '#FF2D55' },
            ]}
          />
        </div>
      </div>

      {/* Bento: Live Sensor Trends + Quick Controls */}
      <div className={styles.bento}>
        <LiveChart data={effectiveHistory} />
        <div className={styles.bentoRight}>
          <div className={styles.grid2} style={{ gridTemplateColumns: '1fr', marginBottom: 0 }}>
            <ControlPanel commands={activeControlState} onCommand={handleControl} batteryState={safety} />
          </div>
        </div>
      </div>

      {/* L5 - Recent Telemetry History & Live Data Feed (Last 10-20 frames) */}
      <RecentTelemetryFeed history={effectiveHistory} connected={connected && !isDisconnected} lastSeen={lastSeen} />

      {/* Bottom Bento: Gemini AI Insights + Live Alert Center Feed */}
      <div className={styles.grid2}>
        <AIInsights
          analysis={analysis}
          result={diagnostic}
          telemetry={isDisconnected ? null : live}
          connected={!isDisconnected}
          loading={loading}
          onAnalyze={handleAnalyze}
          error={analysisError}
          autoStatus={{
            count: telemetryCount,
            interval: AUTO_AI_INTERVAL,
            lastAnalyzedAt,
            authenticated: Boolean(token || user),
          }}
        />
        <div className={styles.alertsRow}>
          <AlertsList alerts={alerts} loading={alertsLoading} />
        </div>
      </div>
    </Layout>
  )
}
