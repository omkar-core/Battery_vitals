'use client'

import { useMemo } from 'react'
import { useRealTimeData } from './useRealTimeData'

export function useBattery() {
  const { data, history, connected, mode, error, lastSeen, isDisconnected, sendControl } = useRealTimeData()

  const battery = useMemo(() => {
    const raw = data?.battery || data || {}
    const numOrNull = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
    
    if (isDisconnected || !data) {
      return {
        batteryId: raw.batteryId || 'BAT001',
        profileId: data?.profileId ?? raw.profileId ?? null,
        profileState: 'DISCONNECTED',
        inferredBattery: null,
        remainingRuntime: null,
        resistanceMeasurable: false,
        socMethod: null,
        voltage: 0,
        batteryVoltage: 0,
        loadSupplyVoltage: 0,
        shuntVoltage: 0,
        shuntVoltage_mV: 0,
        loadVoltage: 0,
        current: 0,
        loadCurrent: 0,
        power: 0,
        loadPower: 0,
        soc: 0,
        soh: null,
        bhi: null,
        resistance: null,
        safety: 'DISCONNECTED',
        direction: 'DISCONNECTED',
        ina_ok: null,
        dht_ok: null,
        dht_source: 'UNAVAILABLE',
        sensorUpdatedAt: null,
        cells: [],
        timestamp: Date.now(),
      }
    }

    const batteryVoltage = numOrNull(raw.batteryVoltage ?? raw.voltage) ?? 0
    const shuntVoltage_mV =
      numOrNull(raw.shuntVoltage_mV) ??
      (numOrNull(raw.shuntVoltage) != null ? numOrNull(raw.shuntVoltage) * 1000 : null)
    const shuntVoltage =
      numOrNull(raw.shuntVoltage) ??
      (shuntVoltage_mV != null ? shuntVoltage_mV / 1000 : 0)
    const loadSupplyVoltage =
      numOrNull(raw.loadSupplyVoltage ?? raw.busVoltage ?? raw.loadVoltage) ??
      (batteryVoltage != null && shuntVoltage != null
        ? batteryVoltage - shuntVoltage
        : 0)
    const current = numOrNull(raw.current) ?? 0
    const loadCurrent = numOrNull(raw.loadCurrent) ?? Math.abs(current)
    const loadPower =
      numOrNull(raw.loadPower) ??
      (loadSupplyVoltage != null && loadCurrent != null
        ? Math.abs(loadSupplyVoltage * loadCurrent)
        : numOrNull(raw.power)) ??
      0
    const soc = numOrNull(raw.soc) ?? 0
    const soh = numOrNull(raw.soh)
    const bhi = numOrNull(raw.bhi)
    const resistance = numOrNull(raw.resistance)
    const safety = raw.safetyState || raw.safety || 'UNKNOWN'
    // Firmware sign convention: positive current is discharge, negative is charge.
    const direction =
      current == null
        ? 'UNKNOWN'
        : current > 0.05
          ? 'DISCHARGING'
          : current < -0.05
            ? 'CHARGING'
            : 'IDLE'

    return {
      batteryId: raw.batteryId || 'BAT001',
      profileId: data?.profileId ?? raw.profileId ?? null,
      profileState: data?.profileState ?? raw.profileState ?? null,
      inferredBattery: data?.inferredBattery ?? raw.inferredBattery ?? null,
      remainingRuntime: data?.remainingRuntime ?? raw.remainingRuntime ?? null,
      resistanceMeasurable: data?.resistanceMeasurable ?? raw.resistanceMeasurable ?? false,
      socMethod: data?.socMethod ?? raw.socMethod ?? null,
      voltage: batteryVoltage,
      batteryVoltage,
      loadSupplyVoltage,
      shuntVoltage,
      shuntVoltage_mV,
      loadVoltage: loadSupplyVoltage,
      current,
      loadCurrent,
      power: loadPower,
      loadPower,
      soc,
      soh,
      bhi,
      resistance,
      safety,
      direction,
      ina_ok: raw.ina_ok ?? data?.ina_ok ?? null,
      dht_ok: raw.dht_ok ?? data?.dht_ok ?? null,
      dht_source:
        raw.dht_source ??
        raw.dhtSource ??
        data?.environment?.dht_source ??
        data?.dht_source ??
        'UNAVAILABLE',
      sensorUpdatedAt:
        raw.sensorUpdatedAt ??
        data?.sensorUpdatedAt ??
        data?.environment?.updatedAt ??
        data?.timestamp ??
        null,
      cells: [],
      timestamp: data?.timestamp || Date.now(),
    }
  }, [data, isDisconnected])

  // Extract battery-specific history
  const batteryHistory = useMemo(() => {
    if (!Array.isArray(history) || history.length === 0) return []
    return history.map((h, i) => {
      const b = h.battery || h
      return {
        idx: i,
        time: h.time || new Date(h.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        voltage: b.voltage != null ? Number(Number(b.voltage).toFixed(2)) : null,
        batteryVoltage:
          b.batteryVoltage != null ? Number(Number(b.batteryVoltage).toFixed(2)) : null,
        loadSupplyVoltage:
          b.loadSupplyVoltage != null ? Number(Number(b.loadSupplyVoltage).toFixed(2)) : null,
        current: b.current != null ? Number(Number(b.current).toFixed(4)) : null,
        loadCurrent:
          b.loadCurrent != null ? Number(Number(b.loadCurrent).toFixed(4)) : null,
        power: b.power != null ? Number(Number(b.power).toFixed(3)) : null,
        loadPower:
          b.loadPower != null ? Number(Number(b.loadPower).toFixed(3)) : null,
        soc: b.soc != null ? Math.round(Number(b.soc)) : null,
      }
    })
  }, [history])

  return {
    battery,
    history: batteryHistory,
    connected,
    mode,
    error,
    lastSeen,
    sendControl,
  }
}
