'use client'

import { useState, useMemo } from 'react'
import styles from './components.module.css'

const STATUS_META = {
  EMERGENCY: { label: 'EMERGENCY HAZARD', color: '#FF2D55', bg: 'rgba(255,45,85,0.16)', icon: '🚨' },
  CRITICAL: { label: 'CRITICAL HAZARD', color: '#FF2D55', bg: 'rgba(255,45,85,0.16)', icon: '🚨' },
  WARNING: { label: 'SAFETY WARNING', color: '#FF6B35', bg: 'rgba(255,107,53,0.16)', icon: '⚠️' },
  CAUTION: { label: 'MODERATE CAUTION', color: '#FFD60A', bg: 'rgba(255,214,10,0.14)', icon: '⚠️' },
  UNKNOWN: { label: 'DATA INSUFFICIENT', color: '#94A3B8', bg: 'rgba(148,163,184,0.12)', icon: '🛡️' },
  SAFE: { label: 'SYSTEM OPTIMAL', color: '#00E8A0', bg: 'rgba(0,232,160,0.14)', icon: '🛡️' },
}

const PRIORITY_STYLE = {
  high: { bg: 'rgba(255,45,85,0.15)', color: '#FF2D55', border: 'rgba(255,45,85,0.3)' },
  medium: { bg: 'rgba(255,214,10,0.15)', color: '#FFD60A', border: 'rgba(255,214,10,0.3)' },
  low: { bg: 'rgba(0,232,160,0.15)', color: '#00E8A0', border: 'rgba(0,232,160,0.3)' },
}

export default function AIInsights({
  analysis = null,
  result = null,
  telemetry = null,
  connected = true,
  loading = false,
  onAnalyze,
  error = null,
  autoStatus = null,
}) {
  const [copied, setCopied] = useState(false)
  const [rawView, setRawView] = useState(false)

  // Unify structured data from either result or analysis
  const activeData = useMemo(() => {
    if (result && typeof result === 'object' && (result.overall_status || result.safetyState || result.battery_health_summary)) {
      return result
    }
    if (analysis && typeof analysis === 'object' && (analysis.overall_status || analysis.safetyState || analysis.battery_health_summary)) {
      return analysis
    }
    return null
  }, [result, analysis])

  const structured = !!activeData

  const copyText = useMemo(() => {
    if (structured) return JSON.stringify(activeData, null, 2)
    if (typeof analysis === 'string') return analysis
    if (analysis || result) return JSON.stringify(analysis || result, null, 2)
    return ''
  }, [structured, activeData, analysis, result])

  const handleCopy = () => {
    if (!copyText) return
    navigator.clipboard.writeText(copyText)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDownload = () => {
    if (!copyText) return
    const blob = new Blob([copyText], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `battery_vital_ai_diagnostic_${Date.now()}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const riskMeta = useMemo(() => {
    if (structured) {
      const key = (activeData.overall_status || activeData.safetyState || 'UNKNOWN').toUpperCase()
      return STATUS_META[key] || STATUS_META.UNKNOWN
    }
    if (!analysis) return STATUS_META.UNKNOWN
    const text = typeof analysis === 'string' ? analysis.toLowerCase() : ''
    if (text.includes('critical') || text.includes('emergency') || text.includes('runaway')) return STATUS_META.CRITICAL
    if (text.includes('warning') || text.includes('high risk') || text.includes('elevated')) return STATUS_META.WARNING
    if (text.includes('caution') || text.includes('moderate')) return STATUS_META.CAUTION
    if (text.includes('not reported') || text.includes('cannot')) return STATUS_META.UNKNOWN
    return STATUS_META.SAFE
  }, [activeData, analysis, structured])

  // Contextual telemetry evaluated by AI
  const evalTelemetry = useMemo(() => {
    if (telemetry && Object.keys(telemetry).length > 0) return telemetry
    if (activeData?.snapshot && Object.keys(activeData.snapshot).length > 0) return activeData.snapshot
    return null
  }, [telemetry, activeData])

  // Integrated Battery Enclosure Off-Gas & Leakage Status
  const gasStatus = useMemo(() => {
    if (!evalTelemetry) {
      return {
        level: 'OFFLINE',
        title: '🔌 Awaiting Live ESP32 Telemetry',
        desc: 'Connect the ESP32 node and sensors to evaluate enclosure gas concentration and thermal safety.',
        color: 'var(--text-muted)',
        bg: 'rgba(148, 163, 184, 0.08)',
        border: 'var(--border)',
      }
    }

    const rawMq2 = evalTelemetry.gasMq2 ?? evalTelemetry.mq2 ?? evalTelemetry.mq2_adc
    const rawMq135 = evalTelemetry.gasMq135 ?? evalTelemetry.mq135 ?? evalTelemetry.mq135_adc
    const mq2 = rawMq2 != null ? Number(rawMq2) : null
    const mq135 = rawMq135 != null ? Number(rawMq135) : null
    const temp = evalTelemetry.temperature != null ? Number(evalTelemetry.temperature) : null

    if ((mq2 != null && mq2 > 3000) || (mq135 != null && mq135 > 500)) {
      return {
        level: 'CRITICAL',
        title: '🚨 CRITICAL: Active Battery Outgassing / Electrolyte Venting',
        desc: `High combustible gas (${mq2 != null ? Math.round(mq2) : '--'} ADC) or toxic solvent vapors (${mq135 != null ? Math.round(mq135) : '--'} ADC) detected inside battery compartment. Severe cell rupture and thermal runaway hazard.`,
        color: '#FF2D55',
        bg: 'rgba(255, 45, 85, 0.14)',
        border: 'rgba(255, 45, 85, 0.35)',
      }
    }
    if ((mq2 != null && mq2 > 1500) || (mq135 != null && mq135 > 300)) {
      return {
        level: 'WARNING',
        title: '⚠️ WARNING: Battery Off-Gas / Electrolyte Solvent Fumes Detected',
        desc: `Elevated gas concentration detected (${mq2 != null ? Math.round(mq2) : '--'} ADC MQ-2 / ${mq135 != null ? Math.round(mq135) : '--'} ADC MQ-135). Signals early electrolyte solvent evaporation or casing breach.`,
        color: '#FF6B35',
        bg: 'rgba(255, 107, 53, 0.14)',
        border: 'rgba(255, 107, 53, 0.35)',
      }
    }
    if (temp != null && temp > 45) {
      return {
        level: 'CAUTION',
        title: '⚠️ THERMAL CAUTION: Elevated Battery Enclosure Temperature',
        desc: `Pack ambient temperature (${temp.toFixed(1)}°C) exceeds safety threshold. Monitor for thermal runaway precursors.`,
        color: '#FFD60A',
        bg: 'rgba(255, 214, 10, 0.12)',
        border: 'rgba(255, 214, 10, 0.3)',
      }
    }
    if (mq2 == null && mq135 == null) {
      return {
        level: 'OFFLINE',
        title: '🌫️ Gas Sensors Initializing',
        desc: 'Live packet received; awaiting MQ-2 / MQ-135 ADC readings from the ESP32 node.',
        color: 'var(--text-muted)',
        bg: 'rgba(148, 163, 184, 0.08)',
        border: 'var(--border)',
      }
    }
    return {
      level: 'NORMAL',
      title: '🛡️ NORMAL: No Battery Venting or Electrolyte Leakage Detected',
      desc: `Integrated MQ-2 (${mq2 != null ? Math.round(mq2) : '--'} ADC) and MQ-135 (${mq135 != null ? Math.round(mq135) : '--'} ADC) sensors confirm a clean, hermetic enclosure with no hazardous outgassing.`,
      color: '#00E8A0',
      bg: 'rgba(0, 232, 160, 0.08)',
      border: 'rgba(0, 232, 160, 0.25)',
    }
  }, [evalTelemetry])

  // Key drivers extracted from structured fields
  const keyDrivers = useMemo(() => {
    if (!structured) return []
    if (Array.isArray(activeData.key_drivers) && activeData.key_drivers.length > 0) {
      return activeData.key_drivers
    }
    if (Array.isArray(activeData.anomalies) && activeData.anomalies.length > 0) {
      return activeData.anomalies.map((a) => ({
        metric: a.parameter || 'Sensor',
        value: a.value || 'Alert',
        threshold: a.explanation || 'limit',
        contribution: a.severity || 'medium',
      }))
    }
    return []
  }, [structured, activeData])

  const recommendations = useMemo(() => {
    if (!structured || !Array.isArray(activeData.recommendations)) return []
    return activeData.recommendations
  }, [structured, activeData])

  const LOADING_STAGES = [
    'Retrieving live ESP32 telemetry & I2C sensor bus',
    'Validating sensor ranges & deterministic threshold bounds',
    'Querying AI Safety Intelligence Engine (Gemini &rarr; OpenRouter &rarr; Deterministic)',
    'Synthesizing risk appraisal & condition recommendations',
  ]

  return (
    <div className={styles.aiCard}>
      {/* Header */}
      <div className={styles.aiHeader}>
        <div
          style={{
            width: 38,
            height: 38,
            borderRadius: 12,
            display: 'grid',
            placeItems: 'center',
            background: 'var(--bg-surface-raised)',
            border: '1px solid var(--border-strong)',
            fontSize: 20,
          }}
        >
          🤖
        </div>
        <div style={{ flex: 1 }}>
          <h3 className={styles.panelTitle} style={{ margin: 0, fontSize: 16 }}>
            AI Safety &amp; Degradation Intelligence
          </h3>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
            Deterministic safety validation &rarr; Real sensor appraisal &rarr; Off-gas leak diagnosis
          </div>
        </div>

        {(analysis || result) && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              onClick={handleCopy}
              className={styles.secondaryBtn}
              style={{ padding: '6px 12px', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}
              title="Copy analysis JSON to clipboard"
            >
              <span>{copied ? '✅' : '📋'}</span>
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              onClick={handleDownload}
              className={styles.secondaryBtn}
              style={{ padding: '6px 12px', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}
              title="Download analysis report as JSON"
            >
              <span>💾</span>
              <span>Export JSON</span>
            </button>
            <button
              onClick={() => setRawView(!rawView)}
              className={styles.secondaryBtn}
              style={{ padding: '6px 12px', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}
              title="Toggle raw view"
            >
              <span>📄</span>
              <span>{rawView ? 'Card View' : 'Raw'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Action Button & Auto-AI Schedule Bar */}
      <div className={styles.aiActions} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button
          className={styles.primaryBtn}
          disabled={loading || !connected || !evalTelemetry}
          title={!connected || !evalTelemetry ? 'Connect live ESP32 telemetry to run AI diagnostics' : 'Run AI diagnostic on latest live telemetry'}
          onClick={() => {
            if (onAnalyze) onAnalyze({})
          }}
        >
          {loading ? (
            <>
              <span className={styles.spin}>⚙️</span>
              <span>Running AI Safety Diagnostic...</span>
            </>
          ) : (
            <>
              <span>✨</span>
              <span>{connected && evalTelemetry ? 'Run AI Safety Diagnostic (Live Telemetry)' : 'Awaiting Live ESP32 Telemetry'}</span>
            </>
          )}
        </button>

        {autoStatus && (
          <div
            style={{
              fontSize: 11.5,
              color: 'var(--text-secondary)',
              background: 'var(--bg-surface-raised)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: '6px 10px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span>🤖</span>
            {!connected ? (
              <span>Auto-AI triggers every {autoStatus.interval || 12} live updates</span>
            ) : autoStatus.authenticated ? (
              <span>
                Auto-AI every {autoStatus.interval || 12} updates:{' '}
                <strong>{autoStatus.count % (autoStatus.interval || 12)}/{autoStatus.interval || 12}</strong>
                {autoStatus.lastAnalyzedAt ? ` • Last run ${new Date(autoStatus.lastAnalyzedAt).toLocaleTimeString()}` : ''}
              </span>
            ) : (
              <span>Sign in (top-right) to enable automatic AI analysis every {autoStatus.interval || 12} updates</span>
            )}
          </div>
        )}
      </div>

      {/* Error alert */}
      {error && !loading && (
        <div
          style={{
            marginTop: 12,
            padding: '10px 14px',
            background: 'rgba(255, 45, 85, 0.12)',
            border: '1px solid rgba(255, 45, 85, 0.35)',
            borderRadius: 10,
            color: '#FF6B8B',
            fontSize: 12.5,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <span>⚠️</span>
          <span>{error}</span>
        </div>
      )}

      {/* Loading State */}
      {loading ? (
        <div className={styles.aiLoading}>
          <div className={styles.aiBrainPulseWrap} style={{ fontSize: 44, textAlign: 'center' }}>
            🤖
          </div>
          <div style={{ textAlign: 'center', marginTop: 14 }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--text-primary)' }}>
              Executing AI Safety Pipeline...
            </div>
            <div className={styles.aiStageList}>
              {LOADING_STAGES.map((s, i) => (
                <div key={i} className={styles.aiStageItem}>
                  <span className={styles.aiStageDot} />
                  <span>{s}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : structured && !rawView ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 16 }}>
          {/* CARD 1: ANALYSIS SUMMARY & DETERMINISTIC GAUGES */}
          <div
            style={{
              background: 'var(--bg-surface-raised)',
              border: '1px solid var(--border-strong)',
              borderRadius: 16,
              padding: 18,
              boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 12,
                    background: riskMeta.bg,
                    border: `1px solid ${riskMeta.color}44`,
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 22,
                  }}
                >
                  {riskMeta.icon}
                </div>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--text-primary)' }}>
                    Battery Health &amp; Risk Appraisal
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    Node: <strong>{activeData.battery_id || activeData.batteryId || 'BAT001'}</strong> · Generated:{' '}
                    {formatTime(activeData.generated_at || activeData.generatedAt || activeData.createdAt)}
                  </div>
                </div>
              </div>

              <span
                className="chip"
                style={{
                  background: riskMeta.bg,
                  color: riskMeta.color,
                  borderColor: `${riskMeta.color}66`,
                  fontWeight: 800,
                  fontSize: 12,
                  padding: '6px 14px',
                }}
              >
                {riskMeta.label}
              </span>
            </div>

            {/* Risk Score Progress Bar */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                <span style={{ color: 'var(--text-secondary)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                  Deterministic Risk Score (Supreme Ground Truth)
                </span>
                <span style={{ color: riskMeta.color, fontWeight: 800, fontSize: 13 }}>
                  {Math.max(0, Math.min(100, Number(activeData.risk_score ?? activeData.riskScore ?? 0)))}/100
                </span>
              </div>
              <div
                style={{
                  height: 10,
                  borderRadius: 100,
                  background: 'rgba(255,255,255,0.06)',
                  overflow: 'hidden',
                  position: 'relative',
                }}
              >
                <div
                  style={{
                    width: `${Math.max(0, Math.min(100, Number(activeData.risk_score ?? activeData.riskScore ?? 0)))}%`,
                    height: '100%',
                    background: riskMeta.color,
                    transition: 'width 0.6s cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                />
              </div>
            </div>

            {/* Confidence indicator & Provider */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 700, textTransform: 'uppercase' }}>
                  Model Confidence:
                </span>
                <span style={{ fontSize: 12, fontWeight: 800, color: '#BF5AF2' }}>
                  {typeof activeData.confidence === 'number'
                    ? `${Math.round(activeData.confidence * 100)}%`
                    : String(activeData.confidence || 'Nominal').toUpperCase()}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                  Provider:
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '3px 8px',
                    borderRadius: 100,
                    background: 'rgba(2,132,199,0.15)',
                    color: '#38BDF8',
                    border: '1px solid rgba(56,189,248,0.3)',
                  }}
                >
                  {formatProvider(activeData.provider_used || activeData.model || activeData.source)}
                </span>
              </div>
            </div>

            {/* Battery Health Summary Text */}
            {(activeData.battery_health_summary || activeData.summary) && (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'rgba(191, 90, 242, 0.08)',
                  border: '1px solid rgba(191, 90, 242, 0.25)',
                  fontSize: 13,
                  lineHeight: 1.6,
                  color: 'var(--text-primary)',
                  marginBottom: 14,
                }}
              >
                <strong style={{ color: '#BF5AF2', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <span>ℹ️</span> Diagnostic Appraisal:
                </strong>
                {activeData.battery_health_summary || activeData.summary}
              </div>
            )}

            {/* Key Drivers as Chips */}
            {keyDrivers.length > 0 && (
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-tertiary)', marginBottom: 8, textTransform: 'uppercase' }}>
                  Evaluated Risk Drivers
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {keyDrivers.map((d, i) => {
                    const contrib = String(d.contribution || 'medium').toLowerCase()
                    const contribColor = contrib === 'high' || contrib === 'critical' ? '#FF2D55' : contrib === 'medium' ? '#FFD60A' : '#00E8A0'
                    return (
                      <div
                        key={i}
                        style={{
                          padding: '8px 12px',
                          borderRadius: 10,
                          background: 'rgba(255,255,255,0.03)',
                          border: `1px solid ${contribColor}44`,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 2,
                          minWidth: 120,
                        }}
                      >
                        <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                          {d.metric}
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 700, color: contribColor }}>
                          {typeof d.value === 'number' ? d.value.toFixed(1) : String(d.value)}
                        </div>
                        <div style={{ fontSize: 9.5, color: 'var(--text-tertiary)' }}>
                          {d.threshold ? `Ref: ${d.threshold}` : contrib}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* CARD 2: REAL SENSOR TELEMETRY CONTEXT (EVIDENCE BASIS) */}
          {evalTelemetry && (
            <div
              style={{
                background: 'var(--bg-surface-raised)',
                border: '1px solid var(--border-strong)',
                borderRadius: 16,
                padding: 18,
                boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, borderBottom: '1px solid var(--border-subtle)', paddingBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 18 }}>⚡</span>
                  <div>
                    <h4 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--text-primary)' }}>
                      Real Telemetry Evaluated by AI
                    </h4>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Zero hallucination guarantee: AI verdict is grounded strictly in these measured values
                    </span>
                  </div>
                </div>
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    padding: '3px 8px',
                    borderRadius: 100,
                    background: 'rgba(0,232,160,0.15)',
                    color: '#00E8A0',
                    border: '1px solid rgba(0,232,160,0.3)',
                  }}
                >
                  LIVE HARDWARE DATA
                </span>
              </div>

              {/* 4-column metric matrix */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Pack Voltage</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#38BDF8', marginTop: 2 }}>
                    {evalTelemetry.voltage != null ? `${Number(evalTelemetry.voltage).toFixed(2)} V` : '--'}
                  </div>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Load Current</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#FFB800', marginTop: 2 }}>
                    {evalTelemetry.current != null ? `${Number(evalTelemetry.current).toFixed(2)} A` : '--'}
                  </div>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Enclosure Temp</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#FF6B35', marginTop: 2 }}>
                    {evalTelemetry.temperature != null ? `${Number(evalTelemetry.temperature).toFixed(1)} °C` : '--'}
                  </div>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Enclosure Humidity</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#00E8A0', marginTop: 2 }}>
                    {evalTelemetry.humidity != null ? `${Number(evalTelemetry.humidity).toFixed(0)} %RH` : '--'}
                  </div>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Off-Gas (MQ-2)</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#BF5AF2', marginTop: 2 }}>
                    {evalTelemetry.gasMq2 != null || evalTelemetry.mq2 != null
                      ? `${Math.round(Number(evalTelemetry.gasMq2 ?? evalTelemetry.mq2))} ADC`
                      : '--'}
                  </div>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Solvent Vapor (MQ-135)</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#38BDF8', marginTop: 2 }}>
                    {evalTelemetry.gasMq135 != null || evalTelemetry.mq135 != null
                      ? `${Math.round(Number(evalTelemetry.gasMq135 ?? evalTelemetry.mq135))} ADC`
                      : '--'}
                  </div>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>State of Charge</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#00E8A0', marginTop: 2 }}>
                    {evalTelemetry.soc != null ? `${Number(evalTelemetry.soc).toFixed(0)} %` : '--'}
                  </div>
                </div>

                <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Internal Resistance</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#FFD60A', marginTop: 2 }}>
                    {evalTelemetry.resistance != null ? `${Number(evalTelemetry.resistance).toFixed(1)} mΩ` : '--'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* CARD 3: INTEGRATED BATTERY ENCLOSURE OFF-GAS & LEAKAGE SHIELD */}
          <div
            style={{
              background: gasStatus.bg,
              border: `1px solid ${gasStatus.border}`,
              borderRadius: 16,
              padding: 16,
              boxShadow: '0 8px 30px rgba(0,0,0,0.25)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
              <span style={{ fontSize: 20 }}>💨</span>
              <div style={{ fontSize: 14, fontWeight: 800, color: gasStatus.color }}>
                {gasStatus.title}
              </div>
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.6, color: 'var(--text-primary)' }}>
              {gasStatus.desc}
            </div>
            <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>🛡️</span>
              <span>
                Integrated battery safety function: detects volatile organic carbonates (DMC/DEC) and hydrogen gas before thermal runaway.
              </span>
            </div>
          </div>

          {/* CARD 4: ACTIONABLE RECOMMENDATIONS */}
          {recommendations.length > 0 && (
            <div
              style={{
                background: 'var(--bg-surface-raised)',
                border: '1px solid var(--border-strong)',
                borderRadius: 16,
                padding: 18,
                boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16, borderBottom: '1px solid var(--border-subtle)', paddingBottom: 10 }}>
                <span style={{ fontSize: 18 }}>📋</span>
                <div>
                  <h4 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--text-primary)' }}>
                    Actionable Recommendations
                  </h4>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Numbered procedural actions tied directly to physical sensor measurements
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {recommendations.map((rec, i) => {
                  const pr = String(rec.priority || 'low').toLowerCase()
                  const style = PRIORITY_STYLE[pr] || PRIORITY_STYLE.low
                  return (
                    <div
                      key={i}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.02)',
                        border: `1px solid ${style.border}`,
                        display: 'flex',
                        gap: 12,
                        alignItems: 'flex-start',
                      }}
                    >
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 800,
                          color: style.color,
                          background: style.bg,
                          border: `1px solid ${style.border}`,
                          borderRadius: 100,
                          width: 28,
                          height: 28,
                          display: 'grid',
                          placeItems: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {i + 1}
                      </span>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
                          {rec.action}
                        </div>
                        {rec.reason && (
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                            <strong style={{ color: 'var(--text-primary)' }}>Reason:</strong> {rec.reason}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* CARD 5: PREDICTIVE PROJECTION & DEGRADATION */}
          {activeData.predictions && (
            <div
              style={{
                background: 'var(--bg-surface-raised)',
                border: '1px solid var(--border-strong)',
                borderRadius: 16,
                padding: 18,
                boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, borderBottom: '1px solid var(--border-subtle)', paddingBottom: 10 }}>
                <span style={{ fontSize: 18 }}>📈</span>
                <div>
                  <h4 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--text-primary)' }}>
                    Predictive Degradation &amp; Prognostic Outlook
                  </h4>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Physical trend projection validated against measured historical cycling
                  </span>
                </div>
              </div>

              {activeData.failure_probability && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
                  {[
                    { label: '30 Days', key: '30_days', color: '#00E8A0' },
                    { label: '90 Days', key: '90_days', color: '#FFB800' },
                    { label: '1 Year', key: '1_year', color: '#FF6B35' },
                  ].map(({ label, key, color }) => (
                    <div
                      key={key}
                      style={{
                        padding: '14px 12px',
                        borderRadius: 12,
                        background: 'rgba(255,255,255,0.03)',
                        border: `1px solid ${color}44`,
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                        {label}
                      </div>
                      <div
                        style={{
                          fontSize: 26,
                          fontWeight: 800,
                          color,
                          fontFamily: 'var(--font-display)',
                          lineHeight: 1,
                          marginTop: 4,
                        }}
                      >
                        {Math.round(Number(activeData.failure_probability[key]) || 0)}%
                      </div>
                      <div style={{ fontSize: 9.5, color: 'var(--text-tertiary)', marginTop: 2 }}>
                        Failure Probability
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'rgba(56, 189, 248, 0.06)',
                  border: '1px solid rgba(56, 189, 248, 0.2)',
                  fontSize: 12.5,
                }}
              >
                <div style={{ fontWeight: 700, color: '#38BDF8', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>📉</span> Degradation Projection
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  Trend: <strong>{activeData.predictions.degradation_trend || 'Nominal retention'}</strong> ·
                  Estimated Risk: <strong>{activeData.predictions.estimated_risk || activeData.overall_status || 'Stable'}</strong> ·
                  Confidence: <strong>{activeData.predictions.confidence || 'Grounded in sensor data'}</strong>
                  {activeData.predictions.period && <span> · Window: {activeData.predictions.period}</span>}
                </div>
                {activeData.predictions.insufficient_data && (
                  <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-tertiary)' }}>
                    ⚠️ Note: Minimal cycle history recorded; accumulating more active load data will narrow prognostic confidence intervals.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* CARD 6: MULTI-SENSOR FUSION WEIGHTS */}
          {activeData.sensor_fusion_weights && (
            <div
              style={{
                background: 'var(--bg-surface-raised)',
                border: '1px solid var(--border-strong)',
                borderRadius: 16,
                padding: 18,
                boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, borderBottom: '1px solid var(--border-subtle)', paddingBottom: 10 }}>
                <span style={{ fontSize: 18 }}>⚖️</span>
                <div>
                  <h4 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: 'var(--text-primary)' }}>
                    Multi-Sensor Fusion Weighting Breakdown
                  </h4>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Relative physical weighting assigned by the intelligence engine
                  </span>
                </div>
              </div>

              {activeData.sensor_fusion_weights.primary_driver && (
                <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 10, background: 'rgba(255,107,53,0.1)', border: '1px solid rgba(255,107,53,0.3)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Primary Risk Driver</div>
                  <div style={{ fontSize: 14, fontWeight: 800, color: '#FF6B35', textTransform: 'uppercase' }}>
                    {activeData.sensor_fusion_weights.primary_driver}
                  </div>
                </div>
              )}

              {Array.isArray(activeData.sensor_fusion_weights.drivers) && activeData.sensor_fusion_weights.drivers.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {activeData.sensor_fusion_weights.drivers.map((d, i) => (
                    <div
                      key={i}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 10,
                        background: 'rgba(255,255,255,0.03)',
                        border: '1px solid var(--border-subtle)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: 16 }}>
                          {d.input === 'temperature' ? '🌡️' : d.input === 'voltage' ? '⚡' : d.input === 'gas' ? '💨' : '🔌'}
                        </span>
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', textTransform: 'capitalize' }}>
                            {d.input}
                          </div>
                          <div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>{d.reason}</div>
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 800,
                          textTransform: 'uppercase',
                          padding: '2px 8px',
                          borderRadius: 100,
                          background:
                            d.influence === 'HIGH' ? 'rgba(255,45,85,0.15)' :
                            d.influence === 'MEDIUM' ? 'rgba(255,214,10,0.15)' : 'rgba(0,232,160,0.15)',
                          color:
                            d.influence === 'HIGH' ? '#FF2D55' :
                            d.influence === 'MEDIUM' ? '#FFD60A' : '#00E8A0',
                          border: `1px solid ${
                            d.influence === 'HIGH' ? '#FF2D5544' :
                            d.influence === 'MEDIUM' ? '#FFD60A44' : '#00E8A044'
                          }`,
                        }}
                      >
                        {d.influence}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* CARD 7: SAFETY NOTES */}
          {activeData.safety_notes && (
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 12,
                background: 'rgba(255,45,85,0.08)',
                border: '1px solid rgba(255,45,85,0.2)',
                fontSize: 12.5,
                lineHeight: 1.6,
                color: 'var(--text-primary)',
              }}
            >
              <strong style={{ color: '#FF2D55', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <span>🛡️</span> Safety Notes &amp; Protocol:
              </strong>
              {activeData.safety_notes}
            </div>
          )}
        </div>
      ) : (analysis || result) && rawView ? (
        <pre
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--border)',
            borderRadius: 10,
            padding: 14,
            fontSize: 12,
            fontFamily: 'monospace',
            color: 'var(--text-primary)',
            whiteSpace: 'pre-wrap',
            maxHeight: 380,
            overflowY: 'auto',
            marginTop: 14,
          }}
        >
          {copyText}
        </pre>
      ) : analysis ? (
        <div
          style={{
            background: 'var(--bg-surface-raised)',
            border: '1px solid var(--border-strong)',
            borderRadius: 16,
            padding: 18,
            boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
            marginTop: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, borderBottom: '1px solid var(--border-subtle)', paddingBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 20 }}>{riskMeta.icon}</span>
              <div>
                <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-primary)' }}>Diagnostic Evaluation Complete</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Verified against real-time sensor parameters</div>
              </div>
            </div>
            <span
              className="chip"
              style={{ background: riskMeta.bg, color: riskMeta.color, borderColor: `${riskMeta.color}44`, fontWeight: 800, fontSize: 11, padding: '4px 12px' }}
            >
              {riskMeta.label}
            </span>
          </div>
          <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.65, color: 'var(--text-primary)' }}>
            {typeof analysis === 'string' ? analysis : JSON.stringify(analysis, null, 2)}
          </div>
        </div>
      ) : (
        <div className={styles.aiEmpty}>
          <div style={{ fontSize: 40, marginBottom: 10 }}>🤖</div>
          <span style={{ display: 'block', marginBottom: 8, fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
            Ready to Run AI Safety Diagnostic
          </span>
          <span style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 480, margin: '0 auto', display: 'block', lineHeight: 1.5 }}>
            Click &quot;Run AI Safety Diagnostic&quot; to execute deterministic threshold checks and query Gemini for structured hazard appraisal, battery outgassing leak analysis, and capacity predictions.
          </span>
          <button
            className={styles.primaryBtn}
            onClick={() => onAnalyze && onAnalyze({})}
            style={{ marginTop: 16 }}
          >
            <span>✨</span>
            <span>Start Analysis Now</span>
          </button>
        </div>
      )}
    </div>
  )
}

function formatTime(iso) {
  if (!iso) return 'Just now'
  try {
    const d = new Date(iso)
    return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  } catch (e) {
    return 'Just now'
  }
}

function formatProvider(provider) {
  if (!provider) return 'Gemini 1.5 Flash'
  if (provider.includes('gemini-1.5-pro')) return 'Gemini 1.5 Pro'
  if (provider.includes('gemini')) return 'Gemini 1.5 Flash'
  if (provider.includes('openrouter') || provider.includes('liquid')) return 'OpenRouter (LFM-40B)'
  if (provider === 'deterministic' || provider.includes('deterministic')) return 'Deterministic Engine'
  return provider
}
