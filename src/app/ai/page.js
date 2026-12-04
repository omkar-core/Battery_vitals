'use client'

import React, { useState, useEffect, useRef, useCallback } from 'react'
import Header from '../../components/Header'
import AIContextIndicator from '../../components/AIContextIndicator'
import ChatWidget from '../../components/ai/ChatWidget'
import FailureForecast from '../../components/ai/FailureForecast'
import WhyExplainerModal from '../../components/WhyExplainerModal'
import Link from 'next/link'
import { authHeaders as headerAuth } from '../../lib/clientToken'

export default function AIPage() {
  const [batteries, setBatteries] = useState([])
  const [selectedBatteryId, setSelectedBatteryId] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('bv_active_device') || 'BAT001'
    }
    return 'BAT001'
  })
  const [aiContext, setAiContext] = useState(null)
  const [healthSummary, setHealthSummary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [whyMetric, setWhyMetric] = useState(null)
  const rateLimitBackoffRef = useRef({})

  const handleRateLimit = useCallback(async (endpoint, retryAfter) => {
    const waitMs = (retryAfter || 5) * 1000
    rateLimitBackoffRef.current[endpoint] = Date.now() + waitMs
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    delete rateLimitBackoffRef.current[endpoint]
  }, [])

  useEffect(() => {
    let cancelled = false
    async function loadBatteries() {
      try {
        const batRes = await fetch('/api/battery/my-batteries', { headers: headerAuth() })
        const batData = await batRes.json()
        if (!cancelled && batData.batteries) {
          setBatteries(batData.batteries)
          if (batData.batteries.length > 0 && !selectedBatteryId) {
            setSelectedBatteryId(batData.batteries[0].batteryId)
          }
        }
      } catch (err) {
        console.warn('Failed to load batteries:', err)
      }
    }
    loadBatteries()
    return () => { cancelled = true }
  }, [selectedBatteryId])

  useEffect(() => {
    if (!selectedBatteryId) return
    let cancelled = false
    async function loadAIData() {
      setLoading(true)
      try {
        // Check backoff for chat endpoint
        if (rateLimitBackoffRef.current.chat && Date.now() < rateLimitBackoffRef.current.chat) {
          if (!cancelled) setLoading(false)
          return
        }

        const ctxRes = await fetch(`/api/ai/chat?batteryId=${encodeURIComponent(selectedBatteryId)}`, { headers: headerAuth() })
        if (ctxRes.status === 429) {
          const retryAfter = ctxRes.headers.get('Retry-After')
          await handleRateLimit('chat', retryAfter ? parseInt(retryAfter, 10) : null)
          if (!cancelled) return loadAIData()
        }
        const ctxData = await ctxRes.json()
        if (!cancelled && ctxData.aiContext) setAiContext(ctxData.aiContext)

        // Check backoff for health-summary endpoint
        if (rateLimitBackoffRef.current['health-summary'] && Date.now() < rateLimitBackoffRef.current['health-summary']) {
          if (!cancelled) setLoading(false)
          return
        }

        const hsRes = await fetch(`/api/ai/health-summary?batteryId=${encodeURIComponent(selectedBatteryId)}`, { headers: headerAuth() })
        if (hsRes.status === 429) {
          const retryAfter = hsRes.headers.get('Retry-After')
          await handleRateLimit('health-summary', retryAfter ? parseInt(retryAfter, 10) : null)
          if (!cancelled) return loadAIData()
        }
        const hsData = await hsRes.json()
        if (!cancelled && hsData.summary) setHealthSummary(hsData.summary.summary)
      } catch (err) {
        console.warn('Failed to load AI page data:', err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    loadAIData()
    return () => { cancelled = true }
  }, [selectedBatteryId, handleRateLimit])

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}>
      <Header />

      <main style={{ maxWidth: '1280px', margin: '0 auto', padding: '24px 16px' }}>
        {/* Top Title & Battery Selector */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <h1 style={{ fontSize: '24px', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span>🧠</span> My Battery Intelligence
            </h1>
            <p style={{ margin: '4px 0 0 0', color: 'var(--text-secondary)', fontSize: '14px' }}>
              User-aware predictive safety analysis, historical context &amp; diagnosis.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <label style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Selected Battery:</label>
            {batteries.length > 0 ? (
              <select
                value={selectedBatteryId || ''}
                onChange={(e) => setSelectedBatteryId(e.target.value)}
                style={{
                  backgroundColor: 'var(--input-bg)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  padding: '8px 12px',
                  fontSize: '14px',
                }}
              >
                {batteries.map((b) => (
                  <option key={b.batteryId} value={b.batteryId}>
                    {b.name} ({b.batteryId})
                  </option>
                ))}
              </select>
            ) : (
              <span style={{ fontSize: '13px', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                No batteries registered
              </span>
            )}
          </div>
        </div>

        {/* Executive Fleet & Health Overview Stats */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
          <div style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: '12px', padding: '16px' }}>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>My Batteries</div>
            <div style={{ fontSize: '28px', fontWeight: 700, marginTop: '4px', color: '#38BDF8' }}>{batteries.length}</div>
          </div>
          <div style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: '12px', padding: '16px' }}>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>State of Health</div>
            <div style={{ fontSize: '28px', fontWeight: 700, marginTop: '4px', color: '#00E8A0', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>{aiContext?.currentTelemetry?.soh != null ? aiContext.currentTelemetry.soh + '%' : '--'}</span>
              <button
                onClick={() => setWhyMetric('State of Health (SOH)')}
                style={{
                  backgroundColor: 'rgba(56,189,248,0.15)',
                  color: '#38BDF8',
                  border: 'none',
                  borderRadius: '6px',
                  padding: '4px 10px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Why?
              </button>
            </div>
          </div>
          <div style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: '12px', padding: '16px' }}>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Thermal Events</div>
            <div style={{ fontSize: '28px', fontWeight: 700, marginTop: '4px', color: '#FFB800' }}>
              {healthSummary?.thermalEvents != null ? healthSummary.thermalEvents : '--'}
            </div>
          </div>
          <div style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: '12px', padding: '16px' }}>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Saved Reports</div>
            <div style={{ fontSize: '28px', fontWeight: 700, marginTop: '4px', color: '#BF5AF2' }}>
              <Link href="/reports" style={{ color: '#BF5AF2', textDecoration: 'none' }}>View Reports 📑</Link>
            </div>
          </div>
        </div>

        {/* AI Transparency & Context Card */}
        <AIContextIndicator contextData={aiContext} />

        {/* Real Predictive RUL Forecast with Uncertainty (NASA Benchmark Validated) */}
        {selectedBatteryId && (
          <div style={{ marginBottom: '24px' }}>
            <FailureForecast batteryId={selectedBatteryId} />
          </div>
        )}

        {/* Main Grid: AI Assistant & Timeline Launcher */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '24px' }}>
          {/* Chat Widget Container */}
          <div style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: '16px', padding: '20px' }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: '16px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>💬</span> Interactive Battery AI Assistant (Context-Aware)
            </h3>
            <ChatWidget embedded={true} initialBatteryId={selectedBatteryId} />
          </div>
        </div>
      </main>

      {/* Why Metric Explainer Modal */}
      {whyMetric && selectedBatteryId && (
        <WhyExplainerModal
          metricName={whyMetric}
          batteryId={selectedBatteryId}
          onClose={() => setWhyMetric(null)}
        />
      )}
    </div>
  )
}