export function formatNumber(value, digits = 2) {
  if (value == null || Number.isNaN(Number(value))) return '--'
  return Number(value).toFixed(digits)
}

export function formatCurrent(value) {
  if (value == null || Number.isNaN(Number(value))) return '--'
  const v = Number(value)
  const abs = Math.abs(v)
  if (abs === 0) return '0.00'
  if (abs < 0.1) return v.toFixed(3)
  return v.toFixed(2)
}

export function formatPower(value) {
  if (value == null || Number.isNaN(Number(value))) return '--'
  const v = Number(value)
  const abs = Math.abs(v)
  if (abs === 0) return '0.00'
  if (abs < 0.1) return v.toFixed(3)
  return v.toFixed(2)
}

export function safetyColor(safety) {
  const s = (safety || 'SAFE').toUpperCase()
  if (s === 'DISCONNECTED' || s === 'OFFLINE' || s === 'NO_BATTERY' || s === 'NO_DATA') return '#94A3B8'
  if (s === 'EMERGENCY' || s === 'CRITICAL') return '#FF2D55'
  if (s === 'WARNING') return '#FF6B35'
  if (s === 'CAUTION') return '#FFD60A'
  if (s === 'SENSOR_FAULT') return '#FF6B35'
  if (s === 'UNKNOWN') return '#94A3B8'
  return '#00E8A0'
}

export function safetyLabel(safety) {
  const s = (safety || 'SAFE').toUpperCase()
  if (s === 'DISCONNECTED' || s === 'NO_BATTERY') return 'Disconnected / No Battery'
  if (s === 'OFFLINE' || s === 'NO_DATA') return 'ESP32 Offline'
  if (s === 'SENSOR_FAULT') return 'Sensor Fault'
  if (s === 'UNKNOWN') return 'Awaiting Data'
  return s.charAt(0) + s.slice(1).toLowerCase()
}

export function bhiStatus(bhi) {
  if (bhi == null) return { label: 'N/A', color: '#94A3B8', zone: 'UNKNOWN', desc: 'No battery telemetry connected' }
  if (bhi >= 70) return { label: 'Critical Risk', color: '#FF2D55', zone: 'CRITICAL', desc: 'Dominant risk: High thermal/chemical hazard' }
  if (bhi >= 50) return { label: 'High Warning', color: '#FF6B35', zone: 'WARNING', desc: 'Dominant risk: Elevated degradation/stress' }
  if (bhi >= 20) return { label: 'Moderate Caution', color: '#FFD60A', zone: 'CAUTION', desc: 'Dominant risk: Mild voltage/temp drift' }
  return { label: 'Optimal / Safe', color: '#00E8A0', zone: 'SAFE', desc: 'Normal parameters across all sensors' }
}

export function getConnectionState(timestamp) {
  if (!timestamp) return { state: 'NO_DATA', label: 'No Data / Disconnected', color: '#94A3B8', ageSec: null }
  const time = typeof timestamp === 'number' ? timestamp : new Date(timestamp).getTime()
  const ageSec = Math.max(0, Math.floor((Date.now() - time) / 1000))
  if (ageSec < 10) {
    return { state: 'LIVE', label: `Live (${ageSec}s ago)`, color: '#00E8A0', ageSec }
  } else if (ageSec < 30) {
    return { state: 'SLOW', label: `Slow (${ageSec}s ago)`, color: '#FFB800', ageSec }
  } else {
    const mins = Math.floor(ageSec / 60)
    return { state: 'OFFLINE', label: `Offline (${mins}m ago)`, color: '#FF2D55', ageSec }
  }
}

// L3 - Battery "mood" indicator. Deterministic mapping of telemetry to an
// emotive status with an explanation. Never fabricates — null inputs fall
// through to 'UNKNOWN'.
export function batteryMood({ soc, temperature, current, safety }) {
  const safeLevel = String(safety || 'SAFE').toUpperCase()
  if (safeLevel === 'DISCONNECTED' || safeLevel === 'OFFLINE' || safeLevel === 'NO_BATTERY' || safeLevel === 'NO_DATA') {
    return { emoji: '🔌', label: 'Disconnected', reason: 'ESP32 is offline or no battery is connected', color: '#94A3B8' }
  }
  const hasCrit = safeLevel === 'CRITICAL' || safeLevel === 'EMERGENCY'
  const hasWarn = hasCrit || safeLevel === 'WARNING' || safeLevel === 'CAUTION'
  const t = temperature == null ? null : Number(temperature)
  const s = soc == null ? null : Number(soc)
  const c = current == null ? null : Number(current)

  if (s == null && t == null && c == null) {
    return { emoji: '🔌', label: 'Disconnected', reason: 'Awaiting battery connection', color: '#94A3B8' }
  }

  if (hasCrit || (t != null && t > 60)) {
    return { emoji: '😱', label: 'Panicking', reason: 'Critical alert or thermal runaway risk detected', color: '#FF2D55' }
  }
  if (t != null && t > 45) {
    return { emoji: '🥵', label: 'Hot', reason: `Temperature ${t.toFixed(1)}°C exceeds 45°C`, color: '#FF6B35' }
  }
  if (t != null && t < 5) {
    return { emoji: '🥶', label: 'Cold', reason: `Temperature ${t.toFixed(1)}°C below 5°C`, color: '#38BDF8' }
  }
  if (c != null && c > 0.05) {
    return { emoji: '⚡', label: 'Energized', reason: 'Battery is actively charging', color: '#38BDF8' }
  }
  if (hasWarn) {
    return { emoji: '😰', label: 'Stressed', reason: `${safeLevel} level active on this battery`, color: '#FF6B35' }
  }
  if (s != null && s < 15) {
    return { emoji: '😰', label: 'Stressed', reason: `State of charge critically low at ${Math.round(s)}%`, color: '#FF2D55' }
  }
  if (s != null && s < 30) {
    return { emoji: '😟', label: 'Worried', reason: `State of charge low at ${Math.round(s)}%`, color: '#FFB800' }
  }
  if (s != null && s > 60) {
    return { emoji: '😊', label: 'Happy', reason: 'Healthy charge, normal temperature, no alerts', color: '#00E8A0' }
  }
  if (s != null && s >= 30) {
    return { emoji: '😐', label: 'Neutral', reason: `State of charge ${Math.round(s)}% with normal conditions`, color: '#94A3B8' }
  }
  if (c != null && Math.abs(c) < 0.02) {
    return { emoji: '😴', label: 'Sleeping', reason: 'No load — battery is idle', color: '#94A3B8' }
  }
  return { emoji: '😐', label: 'Unknown', reason: 'Awaiting sufficient telemetry', color: '#94A3B8' }
}

// L2 - Battery Health Score (gamified 0-100 with letter grade). Blends SOH,
// cycle aging and thermal stress. Fully deterministic from real telemetry.
export function computeHealthScore({ soh, cycles, temperature }) {
  if (soh == null) return null
  const cyclesN = Number(cycles) || 0
  const tempN = temperature == null ? 25 : Number(temperature)
  let score = Number(soh)
  score -= Math.min(30, cyclesN * 0.04) // 0.04% aging per equivalent full cycle
  score -= Math.max(0, tempN - 35) * 1.2 // accelerated aging above 35°C
  score = Math.max(0, Math.min(100, Math.round(score)))

  const grade =
    score >= 90 ? { grade: 'A+', label: 'Excellent', color: '#00E8A0' }
    : score >= 80 ? { grade: 'A', label: 'Very Good', color: '#00E8A0' }
    : score >= 70 ? { grade: 'B', label: 'Good', color: '#A3E635' }
    : score >= 60 ? { grade: 'C', label: 'Fair', color: '#FFD60A' }
    : score >= 50 ? { grade: 'D', label: 'Poor', color: '#FF6B35' }
    : { grade: 'F', label: 'Replace Soon', color: '#FF2D55' }

  const tips = []
  if (tempN > 35) tips.push('Keep temperature below 35°C to slow aging')
  if (cyclesN > 500) tips.push('Cycle count is high — consider a replacement pack soon')
  if (Number(soh) < 90 && cyclesN < 300) tips.push('Avoid charging above 80% for longer lifespan')
  if (tips.length === 0) tips.push('Healthy usage pattern — keep avoiding deep discharges')
  return { score, grade: grade.grade, label: grade.label, color: grade.color, tips }
}

export function formatUptime(seconds) {
  if (seconds == null || isNaN(seconds)) return '--'
  const sec = Math.floor(Number(seconds))
  const days = Math.floor(sec / 86400)
  const hours = Math.floor((sec % 86400) / 3600)
  const minutes = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (days > 0) return `${days}d ${hours}h ${minutes}m`
  if (hours > 0) return `${hours}h ${minutes}m ${s}s`
  if (minutes > 0) return `${minutes}m ${s}s`
  return `${s}s`
}

export function rssiToBars(rssi) {
  if (rssi == null || isNaN(rssi)) return { bars: 0, label: 'N/A', pct: 0 }
  const r = Number(rssi)
  if (r >= -55) return { bars: 4, label: 'Excellent', pct: 100, color: '#00E8A0' }
  if (r >= -67) return { bars: 3, label: 'Good', pct: 75, color: '#38BDF8' }
  if (r >= -80) return { bars: 2, label: 'Fair', pct: 50, color: '#FFD60A' }
  return { bars: 1, label: 'Weak', pct: 25, color: '#FF2D55' }
}

let sharedAudioCtx = null
let hasUserGesture = false

if (typeof window !== 'undefined') {
  const registerGesture = () => {
    hasUserGesture = true
    if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {})
    }
  }
  window.addEventListener('pointerdown', registerGesture, { once: true, passive: true })
  window.addEventListener('keydown', registerGesture, { once: true, passive: true })
}

export function playAlertChime(severity = 'WARNING') {
  if (typeof window === 'undefined') return
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext
    if (!AudioContext) return
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioContext()
    }
    if (sharedAudioCtx.state === 'suspended') {
      if (hasUserGesture) {
        sharedAudioCtx.resume().catch(() => {})
      } else {
        return // Avoid triggering autoplay console error before first gesture
      }
    }
    const ctx = sharedAudioCtx
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)

    const isCritical = String(severity).toUpperCase() === 'CRITICAL' || String(severity).toUpperCase() === 'EMERGENCY'
    const now = ctx.currentTime

    if (isCritical) {
      // Urgent double high-frequency beep
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(880, now)
      osc.frequency.setValueAtTime(1174.66, now + 0.12)
      gain.gain.setValueAtTime(0.15, now)
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35)
      osc.start(now)
      osc.stop(now + 0.35)
    } else {
      // Gentle notification tone
      osc.type = 'sine'
      osc.frequency.setValueAtTime(587.33, now) // D5
      osc.frequency.setValueAtTime(880, now + 0.08) // A5
      gain.gain.setValueAtTime(0.12, now)
      gain.gain.exponentialRampToValueAtTime(0.005, now + 0.25)
      osc.start(now)
      osc.stop(now + 0.25)
    }
  } catch (e) {
    // AudioContext permission or browser restriction
  }
}

export function exportToCSV(data, filename = 'battery_telemetry.csv') {
  if (!Array.isArray(data) || data.length === 0) return false
  const keys = Object.keys(data[0]).filter((k) => !k.startsWith('_'))
  const header = keys.join(',')
  const rows = data.map((row) =>
    keys
      .map((k) => {
        const val = row[k]
        if (val === null || val === undefined) return ''
        if (typeof val === 'string' && val.includes(',')) return `"${val}"`
        return val
      })
      .join(',')
  )
  const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent([header, ...rows].join('\n'))
  const link = document.createElement('a')
  link.setAttribute('href', csvContent)
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  return true
}

export function exportToJSON(data, filename = 'battery_telemetry.json') {
  const jsonContent = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(data, null, 2))
  const link = document.createElement('a')
  link.setAttribute('href', jsonContent)
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  return true
}

// Resolve a possibly-nested path (e.g. 'battery.voltage' or 'voltage') from a telemetry object.
export function resolveValue(obj, path) {
  if (!obj || !path) return undefined
  const keys = String(path).split('.')
  let cur = obj
  for (const k of keys) {
    if (cur == null) return undefined
    cur = cur[k]
  }
  return cur
}

// Normalize raw history rows into flat rows with stable top-level keys.
export function normalizeTelemetry(rows, timeKey = 'time') {
  if (!Array.isArray(rows)) return []
  const aliases = {
    voltage: ['battery.batteryVoltage', 'battery.voltage', 'batteryVoltage', 'voltage'],
    batteryVoltage: ['batteryVoltage', 'battery.batteryVoltage', 'battery.voltage', 'voltage'],
    loadSupplyVoltage: ['loadSupplyVoltage', 'battery.loadSupplyVoltage', 'busVoltage', 'battery.busVoltage', 'loadVoltage', 'battery.loadVoltage'],
    current: ['battery.current', 'current'],
    loadCurrent: ['loadCurrent', 'battery.loadCurrent'],
    current_mA: ['current_mA', 'battery.current_mA'],
    power: ['battery.loadPower', 'battery.power', 'loadPower', 'power'],
    loadPower: ['loadPower', 'battery.loadPower', 'battery.power', 'power'],
    power_mW: ['power_mW', 'battery.power_mW'],
    shuntVoltage: ['shuntVoltage', 'battery.shuntVoltage'],
    shuntVoltage_mV: ['shuntVoltage_mV', 'battery.shuntVoltage_mV'],
    loadVoltage: ['loadSupplyVoltage', 'loadVoltage', 'battery.loadSupplyVoltage', 'battery.loadVoltage'],
    soc: ['battery.soc', 'soc'],
    ekfSoc: ['battery.ekfSoc', 'ekfSoc'],
    soh: ['battery.soh', 'soh'],
    resistance: ['battery.resistance', 'resistance'],
    cycles: ['battery.cycles', 'cycles'],
    efficiency: ['battery.efficiency', 'efficiency'],
    rul: ['battery.rul', 'rul'],
    twinError: ['battery.twinError', 'twinError'],
    dVdt: ['battery.dVdt', 'dVdt', 'dV_dt'],
    temperature: ['environment.temperature', 'temperature'],
    humidity: ['environment.humidity', 'humidity'],
    dht_source: ['dht_source', 'environment.dht_source', 'environment.source', 'dhtSource'],
    dht_ok: ['dht_ok', 'environment.dht_ok', 'battery.dht_ok'],
    ina_ok: ['ina_ok', 'battery.ina_ok'],
    dTdt: ['environment.dTdt', 'dTdt', 'dT_dt'],
    gasMq2: ['mq2_adc', 'gasIndex.mq2_adc', 'gas.mq2_adc', 'gas.index_mq2', 'gasIndex.mq2', 'gas_mq2', 'mq2'],
    gasMq135: ['mq135_adc', 'gasIndex.mq135_adc', 'gas.mq135_adc', 'gas.index_mq135', 'gasIndex.mq135', 'gas_mq135', 'mq135'],
    mq2: ['mq2', 'gasIndex.mq2', 'gas.index_mq2'],
    mq2_adc: ['mq2_adc', 'gasIndex.mq2_adc', 'gas.mq2_adc'],
    mq2_ppm: ['mq2_ppm', 'gasIndex.mq2_ppm', 'gas.mq2_ppm'],
    mq2_calibrated: ['mq2_calibrated', 'gasIndex.mq2_calibrated', 'gas.mq2_calibrated'],
    mq135: ['mq135', 'gasIndex.mq135', 'gas.index_mq135'],
    mq135_adc: ['mq135_adc', 'gasIndex.mq135_adc', 'gas.mq135_adc'],
    mq2_pct: ['mq2_pct', 'gas.mq2_pct'],
    mq135_ppm: ['mq135_ppm', 'gasIndex.mq135_ppm', 'gas.mq135_ppm'],
    mq135_calibrated: ['mq135_calibrated', 'gasIndex.mq135_calibrated', 'gas.mq135_calibrated'],
    gas_warm: ['gas_warm', 'gasIndex.warm', 'gas.warm'],
    aqi: ['aqi', 'gasIndex.aqi', 'gas.aqi'],
    gasRawMq2: ['gas.raw_mq2', 'raw_mq2', 'mq2_adc', 'mq2'],
    gasRawMq135: ['gas.raw_mq135', 'raw_mq135', 'mq135_adc', 'mq135'],
    bhi: ['risk.bhi', 'bhi'],
    rssi: ['network.rssi', 'wifi_rssi', 'rssi'],
    requests: ['network.requests', 'requests'],
    heap: ['network.free_heap', 'free_heap', 'heap'],
    uptime: ['network.uptime', 'uptime'],
    errors: ['errors', 'error_count'],
    inferredBattery: ['inferredBattery', 'battery.inferredBattery'],
    remainingRuntime: ['remainingRuntime', 'battery.remainingRuntime'],
    socMethod: ['socMethod', 'battery.socMethod'],
    resistanceMeasurable: ['resistanceMeasurable', 'battery.resistanceMeasurable'],
  }

  return rows.map((row) => {
    const out = { time: resolveValue(row, timeKey) ?? Date.now() }
    for (const [key, candidates] of Object.entries(aliases)) {
      let v
      for (const c of candidates) {
        v = resolveValue(row, c)
        if (v != null) break
      }
      out[key] = v
    }
    // keep a reference to the raw battery/risk objects for chips/badges
    out._battery = row.battery || row
    out._risk = row.risk
    out._env = row.environment
    out._gas = row.gas
    out._status = row.status || row._raw
    return out
  })
}
