'use client'

import React from 'react'
import styles from '../../styles/dashboard.module.css'
import { MQ2_POSSIBLE_GASES, MQ135_POSSIBLE_GASES } from '../../lib/gasSensors'

function statusColor(status, adc) {
  if (status === 'UNAVAILABLE' || adc == null) return '#64748B'
  if (status === 'WARMING') return '#FFB800'
  if (status === 'HIGH' || status === 'CRITICAL') return '#FF2D55'
  if (status === 'ELEVATED' || status === 'WARNING') return '#FFB800'
  return '#00E8A0'
}

function sensorCard({
  title,
  subtitle,
  icon,
  adc,
  ppm,
  calibrated,
  possibleGases,
  status,
  warm,
  calibrationStatus,
  thresholdLabel,
  maxAdc,
}) {
  const color = statusColor(status, adc)
  const gases = Array.isArray(possibleGases) ? possibleGases : []
  const displayStatus =
    status === 'CLEAN' || status === 'GOOD'
      ? 'CLEAN'
      : status === 'ELEVATED'
        ? 'ELEVATED'
        : status === 'HIGH'
          ? 'HIGH'
          : status

  return (
    <div className={styles.metricCard}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ background: `${color}18`, padding: 6, borderRadius: 8 }}>
            <span style={{ fontSize: 18 }}>{icon}</span>
          </div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{title}</div>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{subtitle}</div>
          </div>
        </div>
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            color,
            background: `${color}18`,
            padding: '2px 8px',
            borderRadius: 12,
            whiteSpace: 'nowrap',
          }}
        >
          {displayStatus}
        </span>
      </div>

      <div style={{ fontSize: 30, fontWeight: 900, color, letterSpacing: '-0.5px' }}>
        {adc != null ? Math.round(adc) : '--'} <span style={{ fontSize: 16, fontWeight: 600 }}>ADC</span>
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 2 }}>
        {ppm != null
          ? `≈ ${Math.round(ppm)} ppm calibrated estimate`
          : calibrated
            ? 'ppm unavailable for this reading'
            : 'ppm unavailable — calibration required'}
      </div>

      <div style={{ width: '100%', height: 6, background: 'var(--border)', borderRadius: 3, marginTop: 10, overflow: 'hidden' }}>
        <div
          style={{
            width: adc != null ? `${Math.min(100, (adc / maxAdc) * 100)}%` : '0%',
            height: '100%',
            background: color,
            transition: 'width 0.4s ease',
          }}
        />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-tertiary)', marginTop: 4 }}>
        <span>Raw ADC counts</span>
        <span>{thresholdLabel}</span>
      </div>

      <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 8, lineHeight: 1.35 }}>
        <span style={{ color: 'var(--text-tertiary)' }}>Possible gases: </span>
        {gases.length > 0 ? gases.join(', ') : 'not reported'}
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
          fontSize: 10,
          color: 'var(--text-tertiary)',
          marginTop: 8,
          paddingTop: 7,
          borderTop: '1px solid var(--border-subtle)',
        }}
      >
        <span>Hazard: {displayStatus}</span>
        <span>{warm === false ? 'Heater warming' : calibrationStatus}</span>
      </div>
    </div>
  )
}

export default function GasDetection({ environmental }) {
  const {
    mq2 = null,
    mq2Adc = null,
    mq2Ppm = null,
    mq2Calibrated = false,
    mq2PossibleGases = MQ2_POSSIBLE_GASES,
    mq2Status = 'UNAVAILABLE',
    mq135 = null,
    mq135Adc = null,
    mq135Ppm = null,
    mq135Calibrated = false,
    mq135PossibleGases = MQ135_POSSIBLE_GASES,
    mq135Status = 'UNAVAILABLE',
    gasWarm = null,
  } = environmental || {}

  const mq2Value = mq2Adc ?? mq2
  const mq135Value = mq135Adc ?? mq135

  return (
    <div>
      <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 3 }}>
        Gas Sensors
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 10 }}>
        Raw ADC counts are always shown. ppm values appear only after warm-up and reference
        calibration. Possible gases are sensor capabilities, not confirmed leaks.
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
        {sensorCard({
          title: 'MQ-2 Gas / Smoke',
          subtitle: 'LPG & combustibles (GPIO34)',
          icon: '💨',
          adc: mq2Value,
          ppm: mq2Ppm,
          calibrated: mq2Calibrated,
          possibleGases: mq2PossibleGases,
          status: mq2Status,
          warm: gasWarm,
          calibrationStatus: mq2Calibrated ? 'Calibrated' : 'Calibration required',
          thresholdLabel: 'Elevated >1500 ADC',
          maxAdc: 4095,
        })}
        {sensorCard({
          title: 'MQ-135 Air Quality',
          subtitle: 'VOC & air-quality changes (GPIO35)',
          icon: '🌫️',
          adc: mq135Value,
          ppm: mq135Ppm,
          calibrated: mq135Calibrated,
          possibleGases: mq135PossibleGases,
          status: mq135Status,
          warm: gasWarm,
          calibrationStatus: mq135Calibrated ? 'Calibrated' : 'Calibration required',
          thresholdLabel: 'Elevated >300 ADC',
          maxAdc: 4095,
        })}
      </div>
    </div>
  )
}
