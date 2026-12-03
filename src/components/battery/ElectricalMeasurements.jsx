'use client'

import React from 'react'
import styles from '../../styles/dashboard.module.css'

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function formatUpdated(value) {
  if (value === null || value === undefined || value === '') return '--'
  const numeric = numberOrNull(value)
  const ms = numeric ?? new Date(value).getTime()
  if (!Number.isFinite(ms)) return '--'
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function formatAmps(value) {
  if (value == null) return '--'
  return Math.abs(value) < 0.1 && value !== 0 ? value.toFixed(3) : value.toFixed(2)
}

export default function ElectricalMeasurements({ battery }) {
  const raw = battery || {}
  const b = raw.battery && typeof raw.battery === 'object' ? raw.battery : raw

  // INA219 mapping: terminal = bus + shunt; bus is the PWM controller input.
  const batteryVoltage = numberOrNull(b.batteryVoltage ?? raw.batteryVoltage ?? b.voltage ?? raw.voltage)
  const shuntVoltage_mV =
    numberOrNull(b.shuntVoltage_mV ?? raw.shuntVoltage_mV) ??
    (numberOrNull(b.shuntVoltage ?? raw.shuntVoltage) != null
      ? numberOrNull(b.shuntVoltage ?? raw.shuntVoltage) * 1000
      : null)
  const shuntVoltage =
    numberOrNull(b.shuntVoltage ?? raw.shuntVoltage) ??
    (shuntVoltage_mV != null ? shuntVoltage_mV / 1000 : null)
  const loadSupplyVoltage =
    numberOrNull(
      b.loadSupplyVoltage ??
        b.busVoltage ??
        b.loadVoltage ??
        raw.loadSupplyVoltage ??
        raw.busVoltage ??
        raw.loadVoltage
    ) ??
    (batteryVoltage != null && shuntVoltage != null
      ? batteryVoltage - shuntVoltage
      : null)
  const current = numberOrNull(b.current ?? raw.current)
  const loadCurrent =
    numberOrNull(b.loadCurrent ?? raw.loadCurrent) ??
    (current != null ? Math.abs(current) : null)
  const loadPower =
    numberOrNull(b.loadPower ?? raw.loadPower) ??
    (loadSupplyVoltage != null && loadCurrent != null
      ? Math.abs(loadSupplyVoltage * loadCurrent)
      : null)
  const inaOk =
    typeof b.ina_ok === 'boolean'
      ? b.ina_ok
      : typeof raw.ina_ok === 'boolean'
        ? raw.ina_ok
        : null
  const updatedAt =
    raw.sensorUpdatedAt ??
    b.sensorUpdatedAt ??
    raw.timestamp ??
    raw.ts ??
    null

  const hasReading =
    (batteryVoltage != null && batteryVoltage > 0) ||
    (loadSupplyVoltage != null && loadSupplyVoltage > 0)
  const statusLabel = !hasReading ? 'AWAITING SENSOR' : inaOk === false ? 'INA219 FAULT' : 'INA219 OK'
  const statusColor = !hasReading ? '#64748B' : inaOk === false ? '#FF2D55' : '#00E8A0'
  const direction =
    current == null
      ? null
      : current > 0.05
        ? 'Discharging'
        : current < -0.05
          ? 'Charging'
          : 'Idle'
  const timestampLabel = formatUpdated(updatedAt)

  const cards = [
    {
      key: 'battery-voltage',
      title: 'Actual Battery Terminal Voltage',
      icon: '🔋',
      value: batteryVoltage != null ? batteryVoltage.toFixed(2) : '--',
      unit: 'V',
      color: '#00E8A0',
      note:
        batteryVoltage != null
          ? `INA219 bus ${loadSupplyVoltage != null ? loadSupplyVoltage.toFixed(2) : '--'} V + shunt ${shuntVoltage_mV != null ? shuntVoltage_mV.toFixed(1) : '--'} mV`
          : 'No live INA219 frame',
    },
    {
      key: 'load-supply-voltage',
      title: 'PWM Load Supply Voltage',
      icon: '⚡',
      value: loadSupplyVoltage != null ? loadSupplyVoltage.toFixed(2) : '--',
      unit: 'V',
      color: '#38BDF8',
      note: 'Load Supply Voltage at PWM Input (INA219 bus side of shunt)',
    },
    {
      key: 'load-current',
      title: 'Battery-to-Load Current',
      icon: '🔌',
      value: formatAmps(loadCurrent),
      unit: 'A',
      color: '#FFB800',
      note:
        loadCurrent != null
          ? `${(loadCurrent * 1000).toFixed(1)} mA • ${direction || 'Idle'}`
          : 'No live current measurement',
    },
    {
      key: 'load-power',
      title: 'Load Input Power',
      icon: '💡',
      value: loadPower != null ? loadPower.toFixed(2) : '--',
      unit: 'W',
      color: '#BF5AF2',
      note:
        loadPower != null
          ? `${(loadPower * 1000).toFixed(1)} mW • load supply V × load current A`
          : 'No live power measurement',
    },
  ]

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 10,
        }}
      >
        <div>
          <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
            Electrical Measurements
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 3 }}>
            Battery terminal voltage is calculated from INA219 bus + shunt. PWM load supply is
            measured at the controller input, not the motor output.
          </div>
        </div>
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            color: statusColor,
            background: `${statusColor}18`,
            border: `1px solid ${statusColor}40`,
            padding: '3px 9px',
            borderRadius: 12,
            whiteSpace: 'nowrap',
          }}
        >
          {statusLabel}
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
        {cards.map((card) => (
          <div key={card.key} className={styles.metricCard}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                {card.title}
              </span>
              <span style={{ fontSize: 16 }}>{card.icon}</span>
            </div>
            <div style={{ fontSize: 28, fontWeight: 800, color: card.color, letterSpacing: '-0.5px' }}>
              {card.value} <span style={{ fontSize: 16, fontWeight: 600 }}>{card.unit}</span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 4, minHeight: 28 }}>
              {card.note}
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: 10,
                color: 'var(--text-tertiary)',
                marginTop: 8,
                paddingTop: 7,
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              <span style={{ color: statusColor, fontWeight: 700 }}>{statusLabel}</span>
              <span>Updated {timestampLabel}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
