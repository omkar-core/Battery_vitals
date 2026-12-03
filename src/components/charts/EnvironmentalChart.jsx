'use client'

import React from 'react'
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts'

export default function EnvironmentalChart({ data = [], height = 280, environmental = null }) {
  if (!data || data.length === 0) {
    return (
      <div
        style={{
          height,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-tertiary)',
          fontSize: 13,
        }}
      >
        Awaiting environmental sensor time-series data...
      </div>
    )
  }

  const dhtSource = environmental?.dhtSource || environmental?.source || 'UNAVAILABLE'
  const dhtStatusText =
    dhtSource === 'DHT11_LIVE'
      ? 'DHT11 Live'
      : dhtSource === 'EXTERNAL_REFERENCE'
        ? 'External Weather Ref (not live enclosure)'
        : 'DHT11 Unavailable'
  const gasStatusText =
    environmental?.gasWarm === false
      ? 'MQ Heater Warming'
      : environmental?.mq2Calibrated
        ? 'MQ-2 Calibrated'
        : 'MQ-2 Raw ADC (Calibration required for ppm)'

  return (
    <div style={{ width: '100%', height: height + 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 10, color: 'var(--text-tertiary)', marginBottom: 4 }}>
        <span>Thermal Source: <strong style={{ color: dhtSource === 'DHT11_LIVE' ? '#00E8A0' : '#38BDF8' }}>{dhtStatusText}</strong></span>
        <span>Gas Channel: <strong>{gasStatusText}</strong></span>
      </div>
      <div style={{ width: '100%', height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
            <XAxis
              dataKey="time"
              stroke="var(--text-tertiary)"
              fontSize={11}
              tickLine={false}
            />
            <YAxis
              yAxisId="left"
              stroke="var(--text-tertiary)"
              fontSize={11}
              tickLine={false}
              domain={['auto', 'auto']}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              stroke="var(--text-tertiary)"
              fontSize={11}
              tickLine={false}
              domain={[0, 'auto']}
            />
            <Tooltip
              contentStyle={{
                background: 'var(--tooltip-bg)',
                border: '1px solid var(--border-strong)',
                borderRadius: 8,
                fontSize: 12,
                color: 'var(--text-primary)',
              }}
            />
            <Legend wrapperStyle={{ fontSize: 12, paddingTop: 6 }} />
            <Line
              yAxisId="left"
              type="monotone"
              dataKey="temperature"
              name="Temp (°C)"
              stroke="#00E8A0"
              strokeWidth={2}
              dot={false}
              connectNulls={false}
              isAnimationActive={false}
            />
            <Line
              yAxisId="left"
              type="monotone"
              dataKey="humidity"
              name="Humidity (%RH)"
              stroke="#38BDF8"
              strokeWidth={2}
              dot={false}
              connectNulls={false}
              isAnimationActive={false}
            />
            <Line
              yAxisId="right"
              type="monotone"
              dataKey="mq2"
              name="MQ-2 Raw (ADC)"
              stroke="#FFB800"
              strokeWidth={1.5}
              dot={false}
              strokeDasharray="4 2"
              connectNulls={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
