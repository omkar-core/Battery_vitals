'use client'

import React from 'react'
import styles from '../../styles/dashboard.module.css'

function formatUpdated(value) {
  if (value == null) return '--'
  const ms = typeof value === 'number' ? value : new Date(value).getTime()
  if (!Number.isFinite(ms)) return '--'
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export default function TempHumidity({ environmental }) {
  const {
    temperature = null,
    humidity = null,
    heatIndex = null,
    dewPoint = null,
    source = 'UNAVAILABLE',
    sourceLabel = 'Unavailable',
    lastUpdated = null,
    weather = null,
  } = environmental || {}

  const live = source === 'DHT11_LIVE'
  const external = source === 'EXTERNAL_REFERENCE'
  const sourceColor = live ? '#00E8A0' : external ? '#38BDF8' : 'var(--text-muted)'
  const tempColor = temperature == null ? 'var(--text-muted)' : !live ? '#38BDF8' : temperature > 45 ? '#FF2D55' : temperature > 38 ? '#FFB800' : '#00E8A0'
  const humColor = humidity == null ? 'var(--text-muted)' : !live ? '#38BDF8' : humidity > 80 ? '#FFB800' : '#38BDF8'
  const tempState = temperature == null ? 'NO DATA' : live ? (temperature > 40 ? 'ELEVATED' : 'NOMINAL') : 'REFERENCE'
  const humState = humidity == null ? 'NO DATA' : live ? (humidity > 75 ? 'HIGH' : 'COMFORT') : 'REFERENCE'
  const sensorName = live ? 'DHT11 Sensor (GPIO4)' : external ? 'External Weather Reference' : 'Enclosure Sensor Offline'
  const externalLocation = weather?.location ? ` (${weather.location})` : ''
  const note = live
    ? 'Live enclosure reading'
    : external
      ? `Reference only${externalLocation} — not used for battery thermal safety`
      : 'No stale value is reused as a live reading'

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
      {/* Temperature */}
      <div className={styles.metricCard}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ background: `${tempColor}18`, padding: 6, borderRadius: 8, fontSize: 16 }}>
              🌡️
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Temperature</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{sensorName}</div>
            </div>
          </div>
          <span style={{ fontSize: 11, fontWeight: 700, color: tempColor }}>
            {tempState}
          </span>
        </div>

        <div style={{ fontSize: 32, fontWeight: 900, color: tempColor, letterSpacing: '-0.5px' }}>
          {temperature != null ? temperature.toFixed(1) : '--'} <span style={{ fontSize: 18, fontWeight: 600 }}>°C</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-tertiary)', marginTop: 8 }}>
          <span>Heat Index: {heatIndex != null ? `${heatIndex}°C` : '--'}</span>
          <span style={{ color: sourceColor, fontWeight: 700 }}>{sourceLabel}</span>
        </div>
        <div style={{ fontSize: 10, color: 'var(--text-tertiary)', marginTop: 6 }}>
          {note}
        </div>
        <div style={{ fontSize: 10, color: 'var(--text-tertiary)', marginTop: 3 }}>
          Last update: {formatUpdated(lastUpdated)}
        </div>
      </div>

      {/* Relative Humidity */}
      <div className={styles.metricCard}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ background: `${humColor}18`, padding: 6, borderRadius: 8, fontSize: 16 }}>
              💧
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>Humidity</div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Relative Moisture</div>
            </div>
          </div>
          <span style={{ fontSize: 11, fontWeight: 700, color: humColor }}>
            {humState}
          </span>
        </div>

        <div style={{ fontSize: 32, fontWeight: 900, color: humColor, letterSpacing: '-0.5px' }}>
          {humidity != null ? humidity.toFixed(1) : '--'} <span style={{ fontSize: 18, fontWeight: 600 }}>%RH</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-tertiary)', marginTop: 8 }}>
          <span>Dew Point: {dewPoint != null ? `${dewPoint}°C` : '--'}</span>
          <span style={{ color: sourceColor, fontWeight: 700 }}>{sourceLabel}</span>
        </div>
        <div style={{ fontSize: 10, color: 'var(--text-tertiary)', marginTop: 6 }}>
          {live ? 'Target: 30–65% RH enclosure air' : note}
        </div>
        <div style={{ fontSize: 10, color: 'var(--text-tertiary)', marginTop: 3 }}>
          Last update: {formatUpdated(lastUpdated)}
        </div>
      </div>
    </div>
  )
}
