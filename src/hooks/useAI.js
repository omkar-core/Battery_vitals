'use client'
import { useState, useCallback, useEffect, useRef } from 'react'
import { authHeaders as headerAuth } from '../lib/clientToken'

// AI hook: structured diagnostics via the Battery Intelligence Engine, plus
// the legacy /api/analyze path used by the dashboard.
export function useAI() {
  const [analysis, setAnalysis] = useState(null)
  const [loading, setLoading] = useState(false)
  const [analysisError, setAnalysisError] = useState(null)
  const [diagnostic, setDiagnostic] = useState(null)
  const [diagnosticLoading, setDiagnosticLoading] = useState(false)
  const [diagnosticError, setDiagnosticError] = useState(null)
  const [lastAnalyzedAt, setLastAnalyzedAt] = useState(null)
  const abortControllersRef = useRef({})
  const backoffUntilRef = useRef({})

  // Pre-load latest verified diagnostic on mount if available
  useEffect(() => {
    let cancelled = false
    fetch('/api/ai/diagnostics?limit=1', { headers: headerAuth() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.diagnostics?.length > 0) {
          const latest = data.diagnostics[0]
          if (latest?.result) {
            setDiagnostic((prev) => (prev ? prev : latest.result))
          }
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Read-only latest persisted diagnostic lookup (works even before auth sign-in).
  const fetchLatestDiagnostic = useCallback(async (batteryId = 'BAT001') => {
    try {
      const res = await fetch(`/api/ai/latest?batteryId=${encodeURIComponent(batteryId)}`)
      if (!res.ok) return null
      const data = await res.json()
      if (data?.diagnostic?.result) {
        setDiagnostic((prev) => prev || data.diagnostic.result)
        if (data.diagnostic.createdAt) {
          setLastAnalyzedAt((prev) => prev || data.diagnostic.createdAt)
        }
        return data.diagnostic
      }
      return null
    } catch (e) {
      return null
    }
  }, [])

  // Legacy single-reading analysis (dashboard + custom input).
  const runAnalysis = useCallback(async ({ batteryId = 'BAT001', analysisType = 'current', payload = null } = {}) => {
    const backoffUntil = backoffUntilRef.current.analyze || 0
    if (Date.now() < backoffUntil) {
      const waitSec = Math.max(1, Math.ceil((backoffUntil - Date.now()) / 1000))
      const waitMsg = `AI is catching up, retrying in ${waitSec}s...`
      setAnalysisError(waitMsg)
      return { error: waitMsg, rateLimited: true }
    }

    if (abortControllersRef.current.analyze) {
      abortControllersRef.current.analyze.abort()
    }
    const controller = new AbortController()
    abortControllersRef.current.analyze = controller

    setLoading(true)
    setAnalysisError(null)
    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headerAuth() },
        body: JSON.stringify(payload || { batteryId, analysisType }),
        signal: controller.signal,
      })
      if (res.status === 429) {
        const retryAfter = parseInt(res.headers.get('Retry-After') || '15', 10)
        const waitSec = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 15
        backoffUntilRef.current.analyze = Date.now() + waitSec * 1000
        throw new Error(`AI is catching up, retrying in ${waitSec}s...`)
      }
      const result = await res.json().catch(() => ({}))
      if (!res.ok) {
        const errorMsg =
          result?.error?.message ||
          (typeof result?.error === 'string' ? result.error : null) ||
          result?.message ||
          (res.status === 401
            ? 'Authentication required. Please sign in via the top-right button to run AI Safety Diagnostics.'
            : 'AI analysis failed')
        throw new Error(errorMsg)
      }
      if (result.analysis || result.result) {
        setAnalysis(result.analysis)
        setDiagnostic(result.result || (typeof result.analysis === 'object' ? result.analysis : null))
        setAnalysisError(null)
        setLastAnalyzedAt(Date.now())
      }
      return result
    } catch (e) {
      if (e.name === 'AbortError') return { aborted: true }
      const msg = e.message || 'AI analysis failed'
      console.warn('AI analysis notice:', msg)
      setAnalysisError(msg)
      return { error: msg }
    } finally {
      if (abortControllersRef.current.analyze === controller) {
        abortControllersRef.current.analyze = null
      }
      setLoading(false)
    }
  }, [])

  // Structured diagnostic: validation -> deterministic safety -> Gemini -> DB.
  const runDiagnostic = useCallback(async ({ batteryId = 'BAT001', forced = false } = {}) => {
    setDiagnosticLoading(true)
    setDiagnosticError(null)
    try {
      const res = await fetch('/api/ai/diagnostic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headerAuth() },
        body: JSON.stringify({ batteryId, forced }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Diagnostic failed')
      setDiagnostic(data.result)
      return data
    } catch (e) {
      setDiagnosticError(e.message || 'Diagnostic failed')
      console.error('AI diagnostic failed:', e)
      return { error: e.message }
    } finally {
      setDiagnosticLoading(false)
    }
  }, [])

  const fetchDiagnostics = useCallback(async ({ batteryId = 'BAT001', limit = 20 } = {}) => {
    try {
      const res = await fetch(
        `/api/ai/diagnostics?batteryId=${encodeURIComponent(batteryId)}&limit=${limit}`,
        { headers: headerAuth() }
      )
      if (!res.ok) return []
      const data = await res.json()
      return data.diagnostics || []
    } catch (e) {
      console.error('fetch diagnostics failed:', e)
      return []
    }
  }, [])

  const deleteDiagnostic = useCallback(async (id) => {
    try {
      const res = await fetch('/api/ai/diagnostics', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...headerAuth() },
        body: JSON.stringify({ id }),
      })
      return res.ok
    } catch (e) {
      console.error('delete diagnostic failed:', e)
      return false
    }
  }, [])

  return {
    analysis,
    result: diagnostic,
    diagnostic,
    loading,
    analysisError,
    lastAnalyzedAt,
    runAnalysis,
    runDiagnostic,
    fetchDiagnostics,
    fetchLatestDiagnostic,
    deleteDiagnostic,
    diagnosticLoading,
    diagnosticError,
  }
}