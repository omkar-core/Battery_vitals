'use client'

import React, { useState, Suspense } from 'react'
import Layout from '../../components/Layout'
import ElectricalMeasurements from '../../components/battery/ElectricalMeasurements'
import SOCIndicator from '../../components/battery/SOCIndicator'
import BatteryStatus from '../../components/battery/BatteryStatus'
import BatteryProfileManager from '../../components/battery/BatteryProfileManager'
import HistoryChart from '../../components/charts/HistoryChart'
import { useBattery } from '../../hooks/useBattery'
import styles from '../../styles/pages.module.css'

export default function BatteryPage() {
  return (
    <Suspense fallback={<Layout><div style={{ padding: 40, textAlign: 'center' }}>Loading battery monitor...</div></Layout>}>
      <BatteryPageInner />
    </Suspense>
  )
}

function BatteryPageInner() {
  const { battery, history, connected, mode, lastSeen } = useBattery()
  const [activeMetric, setActiveMetric] = useState('batteryVoltage')

  const inferred = battery.inferredBattery

  return (
    <Layout connected={connected} lastSeen={lastSeen} data={{ battery }}>
      {/* 1. Page Header */}
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>
            <span style={{ verticalAlign: 'middle', marginRight: 8, fontSize: 24 }}>🔋</span>
            Battery Monitor &amp; <span className="gradText">Telemetry Hub</span>
          </h1>
          <p className={styles.subtitle} style={{ marginBottom: 0 }}>
            Precision electrical telemetry via INA219 I2C sensor, State of Charge tracking, and cell-level balancing.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {inferred?.inferred && (
            <span
              style={{
                background: 'rgba(56,189,248,0.12)',
                border: '1px solid rgba(56,189,248,0.3)',
                color: '#38BDF8',
                padding: '6px 12px',
                borderRadius: 20,
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              <span>⚡</span> Auto: {inferred.cellType} ({inferred.confidence} Conf)
            </span>
          )}
          <span
            style={{
              background: 'rgba(0,232,160,0.12)',
              border: '1px solid rgba(0,232,160,0.3)',
              color: '#00E8A0',
              padding: '6px 12px',
              borderRadius: 20,
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            Pack: {battery.batteryId}{battery.profileId ? ` (${battery.profileId})` : ''}
          </span>
        </div>
      </div>

      {/* 2. Battery profile: identity is deployed, never voltage-guessed */}
      <div style={{ marginBottom: 20 }}>
        <BatteryProfileManager batteryId={battery.batteryId} />
      </div>

      {/* 3. Dedicated Electrical Measurements (INA219) */}
      <div style={{ marginBottom: 20 }}>
        <ElectricalMeasurements battery={connected ? battery : null} />
      </div>

      {/* 3. Main Dashboard 2-Column Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 20, marginBottom: 20 }}>
        {/* Left Col: SOC & Health Card */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 18 }}>⚡</span>
                <h3 className={styles.cardTitle}>State of Charge (SOC)</h3>
              </div>
              <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>Open-Circuit Voltage Model</span>
            </div>

            <SOCIndicator
              soc={battery.soc ?? undefined}
              voltage={battery.voltage ?? undefined}
              current={battery.current ?? undefined}
              size={190}
            />
          </div>

          <BatteryStatus battery={battery} />
        </div>

        {/* Right Col: Interactive Live & Historical Chart */}
        <div className={styles.card} style={{ display: 'flex', flexDirection: 'column' }}>
          <div className={styles.cardHeader}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 18 }}>📈</span>
              <h3 className={styles.cardTitle}>Telemetry Curves</h3>
            </div>

            {/* Metric Switcher Tabs */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {[
                { key: 'batteryVoltage', label: 'Battery V' },
                { key: 'loadSupplyVoltage', label: 'PWM Input V' },
                { key: 'current', label: 'Current' },
                { key: 'power', label: 'Power' },
                { key: 'soc', label: 'SOC' },
              ].map((m) => (
                <button
                  key={m.key}
                  onClick={() => setActiveMetric(m.key)}
                  style={{
                    background: activeMetric === m.key ? 'rgba(0,232,160,0.18)' : 'var(--bg-surface-raised)',
                    color: activeMetric === m.key ? '#00E8A0' : 'var(--text-secondary)',
                    border: activeMetric === m.key ? '1px solid #00E8A0' : '1px solid var(--border)',
                    padding: '4px 10px',
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ flex: 1, minHeight: 300 }}>
            <HistoryChart data={history} height={320} metric={activeMetric} />
          </div>

          {/* Detailed Hardware Stats */}
          <div
            style={{
              marginTop: 16,
              paddingTop: 14,
              borderTop: '1px solid var(--border-subtle)',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
              gap: 12,
              fontSize: 11,
            }}
          >
            <div>
              <span style={{ color: 'var(--text-tertiary)', display: 'block' }}>I2C Bus Address</span>
              <span style={{ color: 'var(--text-primary)', fontWeight: 700 }}>0x40 (INA219)</span>
            </div>
            <div>
              <span style={{ color: 'var(--text-tertiary)', display: 'block' }}>Shunt Resistor</span>
              <span style={{ color: 'var(--text-primary)', fontWeight: 700 }}>0.1 Ω / 2W</span>
            </div>
            <div>
              <span style={{ color: 'var(--text-tertiary)', display: 'block' }}>Sampling Rate</span>
              <span style={{ color: 'var(--text-primary)', fontWeight: 700 }}>1000 ms (1 Hz)</span>
            </div>
            <div>
              <span style={{ color: 'var(--text-tertiary)', display: 'block' }}>Current Resolution</span>
              <span style={{ color: '#00E8A0', fontWeight: 700 }}>±0.8 mA</span>
            </div>
          </div>
        </div>
      </div>
    </Layout>
  )
}
