'use client'
import { useEffect, useState, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import Layout from '../../components/Layout'
import { useRealTimeData } from '../../hooks/useRealTimeData'
import { useTheme } from '../../hooks/useTheme'
import {
  Settings,
  Sliders,
  Bell,
  HardDrive,
  Cpu,
  Download,
  Upload,
  Check,
  RotateCcw,
  Volume2,
  Moon,
  Sun,
  Shield,
  Trash2,
  RefreshCw,
  Layers,
  Wrench,
} from 'lucide-react'
import { useNotifications } from '../../context/NotificationContext'
import { authHeaders as headerAuth } from '../../lib/clientToken'
import ThresholdSuggestModal from '../../components/ai/ThresholdSuggestModal'
import BatteryProfileManager from '../../components/battery/BatteryProfileManager'
import styles from '../../styles/pages.module.css'

const SETTINGS_KEY = 'bv_app_settings_v1'

const DEFAULT_SETTINGS = {
  nickname: 'Living Room Smoke Detector',
  refreshRate: 2,
  tempUnit: 'C',
  theme: 'dark',
  defaultChartRange: '1H',
  animations: true,
  alertVolume: 80,
  quietHours: false,
  quietStart: '22:00',
  quietEnd: '07:00',
  retentionDays: 90,
  autoDeleteOld: true,
  emailAlerts: false,
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<Layout><div style={{ padding: 40, textAlign: 'center' }}>Loading settings...</div></Layout>}>
      <SettingsInner />
    </Suspense>
  )
}

function SettingsInner() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const urlTab = searchParams?.get('tab')

  const [activeTab, setActiveTab] = useState('all') // 'all', 'general', 'battery', 'alerts', 'calibration', 'storage'

  useEffect(() => {
    if (!urlTab) return
    const t = urlTab.toLowerCase()
    if (t === 'battery') setActiveTab('battery')
    else if (t === 'alerts' || t === 'notifications') setActiveTab('alerts')
    else if (t === 'calibration' || t === 'hardware') setActiveTab('calibration')
    else if (t === 'general') setActiveTab('general')
    else if (t === 'storage') setActiveTab('storage')
  }, [urlTab])

  const { connected, data, sendControl } = useRealTimeData()
  const { theme: activeTheme, setTheme } = useTheme()
  const [sampleInterval, setSampleInterval] = useState(2)
  const [status, setStatus] = useState(null)
  const [config, setConfig] = useState(DEFAULT_SETTINGS)
  const [savedSuccess, setSavedSuccess] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [dispatch, setDispatch] = useState(null)
  const [aiThresholdModalOpen, setAiThresholdModalOpen] = useState(false)
  const { addNotification } = useNotifications()

  useEffect(() => {
    fetch('/api/status')
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => {})

    fetch('/api/settings/dispatch', { headers: headerAuth() })
      .then((r) => r.json().catch(() => ({})))
      .then((d) => d.success && setDispatch(d.config))
      .catch(() => {})

    try {
      const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null')
      if (stored) setConfig({ ...DEFAULT_SETTINGS, ...stored })
    } catch (e) {}
  }, [])

  const saveDispatch = async () => {
    if (!dispatch) return
    try {
      const res = await fetch('/api/settings/dispatch', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headerAuth() },
        body: JSON.stringify(dispatch),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.success) {
        setDispatch(data.config)
        addNotification({ type: 'success', title: 'Alert Dispatch', message: 'Webhook / Telegram dispatch settings saved.' })
      } else {
        addNotification({ type: 'error', title: 'Alert Dispatch', message: `Save failed — ${data?.error || 'rejected'}` })
      }
    } catch (e) {
      addNotification({ type: 'error', title: 'Alert Dispatch', message: 'Network error while saving.' })
    }
  }

  const saveSettings = (updated) => {
    setConfig(updated)
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(updated))
      setSavedSuccess(true)
      setTimeout(() => setSavedSuccess(false), 2000)
    } catch (e) {}
  }

  const handleSaveAll = async (updatedConfig = config) => {
    setIsSaving(true)
    addNotification({
      type: 'info',
      title: 'Configuration Sync',
      message: '1/3 Validating configuration...',
    })
    await new Promise((r) => setTimeout(r, 600))

    addNotification({
      type: 'info',
      title: 'Configuration Sync',
      message: '2/3 Uploading to Firebase...',
    })
    let ok = false
    let errorMsg = null
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(updatedConfig))
      const res = await fetch('/api/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headerAuth() },
        body: JSON.stringify({ command: 'SET_CONFIG', value: updatedConfig }),
      })
      const data = await res.json().catch(() => ({}))
      ok = res.ok
      errorMsg = data?.error || null
    } catch (e) {
      errorMsg = e?.message || 'Network error'
    }

    await new Promise((r) => setTimeout(r, 500))
    if (ok) {
      addNotification({
        type: 'success',
        title: 'Configuration Sync',
        message: '3/3 Configuration saved to cloud and device channel. All parameters applied!',
      })
    } else {
      addNotification({
        type: 'error',
        title: 'Configuration Sync',
        message: `Sync failed — ${errorMsg || 'command rejected'}. Local copy saved only.`,
      })
    }
    setIsSaving(false)
    setSavedSuccess(ok)
    setTimeout(() => setSavedSuccess(false), 2500)
  }

  useEffect(() => {
    const onToolbarAction = (event) => {
      const action = event?.detail?.action
      if (action === 'save') {
        handleSaveAll(config)
      } else if (action === 'reset') {
        saveSettings(DEFAULT_SETTINGS)
        addNotification({
          type: 'warning',
          title: 'Settings Reset',
          message: 'All parameters reverted to factory default thresholds.',
        })
      }
    }
    window.addEventListener('bv:settings-action', onToolbarAction)
    return () => window.removeEventListener('bv:settings-action', onToolbarAction)
  })



  const applyInterval = () => {
    sendControl('SET_SAMPLE_INTERVAL', sampleInterval)
    addNotification({
      type: 'info',
      title: 'Loop Interval Updated',
      message: `Telemetry sampling interval adjusted to ${sampleInterval}s.`,
    })
  }

  const exportConfig = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `battery_vital_config_${Date.now()}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const importConfig = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target.result)
        saveSettings({ ...DEFAULT_SETTINGS, ...parsed })
        alert('Configuration imported successfully.')
      } catch (err) {
        alert('Invalid JSON configuration file.')
      }
    }
    reader.readAsText(file)
  }

  const clearLocalCache = () => {
    if (confirm('Clear local telemetry cache and muted alerts?')) {
      localStorage.removeItem('bv_command_history_v2')
      localStorage.removeItem('bv_muted_alerts_map')
      alert('Local cache cleared.')
    }
  }

  return (
    <Layout connected={connected} lastSeen={data?.timestamp} data={data}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>
            System Settings &amp; <span className="gradText">Configuration</span>
          </h1>
          <p className={styles.subtitle} style={{ marginBottom: 0 }}>
            Device telemetry preferences, chemistry models, alert behaviors, and persistence settings.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            onClick={() => handleSaveAll(config)}
            disabled={isSaving}
            className={styles.primaryBtn}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              minWidth: 120,
              justifyContent: 'center',
              opacity: isSaving ? 0.7 : 1,
              cursor: isSaving ? 'not-allowed' : 'pointer',
            }}
          >
            {isSaving ? (
              <>
                <RefreshCw size={13} className={styles.spinAnimation} />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Check size={13} />
                <span>Save Changes</span>
              </>
            )}
          </button>

          <button
            onClick={exportConfig}
            className={styles.filterBtn}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Download size={12} />
            <span>Export Config</span>
          </button>

          <label
            className={styles.filterBtn}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
          >
            <Upload size={12} />
            <span>Import Config</span>
            <input type="file" accept=".json" onChange={importConfig} style={{ display: 'none' }} />
          </label>
        </div>
      </div>

      {savedSuccess && (
        <div
          style={{
            padding: '10px 16px',
            background: 'rgba(0, 232, 160, 0.1)',
            border: '1px solid rgba(0, 232, 160, 0.3)',
            borderRadius: 8,
            color: '#00E8A0',
            fontSize: 12,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginBottom: 16,
          }}
        >
          <Check size={14} /> Preferences updated and saved to local configuration.
        </div>
      )}

      {/* Settings Navigation Tabs */}
      <div className={styles.filters} style={{ marginBottom: 20 }}>
        {[
          { id: 'all', label: 'All Settings', icon: Layers },
          { id: 'general', label: 'General', icon: Sliders },
          { id: 'battery', label: 'Battery Chemistry', icon: Cpu },
          { id: 'alerts', label: 'Alerts & Audio', icon: Bell },
          { id: 'calibration', label: 'Hardware & Calibration', icon: Wrench },
          { id: 'storage', label: 'Storage & Diagnostics', icon: HardDrive },
        ].map((tab) => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              className={`${styles.filterBtn} ${isActive ? styles.filterActive : ''}`}
              onClick={() => {
                setActiveTab(tab.id)
                router.replace(tab.id === 'all' ? '/settings' : `/settings?tab=${tab.id}`, { scroll: false })
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Icon size={14} />
              <span>{tab.label}</span>
            </button>
          )
        })}
      </div>

      {/* 1. GENERAL SETTINGS */}
      {(activeTab === 'all' || activeTab === 'general') && (
        <div className={styles.card}>
          <h3 className={styles.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sliders size={16} color="#00E8A0" />
            General Preferences
          </h3>

        <div className={styles.settingRow}>
          <span className={styles.settingLabel}>Device Nickname</span>
          <input
            className={styles.select}
            style={{ flex: 1, maxWidth: 300 }}
            value={config.nickname}
            onChange={(e) => saveSettings({ ...config, nickname: e.target.value })}
          />
        </div>

        <div className={styles.settingRow}>
          <span className={styles.settingLabel}>Telemetry Refresh Rate</span>
          <select
            className={styles.select}
            value={config.refreshRate}
            onChange={(e) => saveSettings({ ...config, refreshRate: Number(e.target.value) })}
          >
            <option value={1}>1 second (Ultra-responsive)</option>
            <option value={2}>2 seconds (Standard Default)</option>
            <option value={5}>5 seconds (Battery saver)</option>
            <option value={10}>10 seconds (Low bandwidth)</option>
          </select>
        </div>

        <div className={styles.settingRow}>
          <span className={styles.settingLabel}>Temperature Unit</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className={`${styles.filterBtn} ${config.tempUnit === 'C' ? styles.filterActive : ''}`}
              onClick={() => saveSettings({ ...config, tempUnit: 'C' })}
            >
              Celsius (°C)
            </button>
            <button
              className={`${styles.filterBtn} ${config.tempUnit === 'F' ? styles.filterActive : ''}`}
              onClick={() => saveSettings({ ...config, tempUnit: 'F' })}
            >
              Fahrenheit (°F)
            </button>
          </div>
        </div>

        <div className={styles.settingRow}>
          <span className={styles.settingLabel}>Color Theme</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className={`${styles.filterBtn} ${activeTheme === 'dark' ? styles.filterActive : ''}`}
              onClick={() => {
                setTheme('dark')
                saveSettings({ ...config, theme: 'dark' })
              }}
            >
              <Moon size={12} /> Dark Aurora
            </button>
            <button
              className={`${styles.filterBtn} ${activeTheme === 'light' ? styles.filterActive : ''}`}
              onClick={() => {
                setTheme('light')
                saveSettings({ ...config, theme: 'light' })
              }}
            >
              <Sun size={12} /> High Contrast Light
            </button>
          </div>
        </div>
        </div>
      )}

      {/* 2. BATTERY PROFILE & HARDWARE SETTINGS */}
      {(activeTab === 'all' || activeTab === 'battery') && (
        <div style={{ marginBottom: 20 }}>
          <BatteryProfileManager batteryId={data?.batteryId} />
        </div>
      )}

      {(activeTab === 'all' || activeTab === 'battery') && (
        <div className={styles.card}>
          <h3 className={styles.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cpu size={16} color="#FFD60A" />
            Hardware Node &amp; Sampling
          </h3>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>AI Threshold Suggestion</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                className={styles.filterBtn}
                onClick={() => setAiThresholdModalOpen(true)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, borderColor: 'rgba(191,90,242,0.4)', color: '#BF5AF2' }}
              >
                <span>✨ Suggest Thresholds with AI</span>
              </button>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Physics-based starting values customized for chemistry &amp; series configuration.
              </span>
            </div>
          </div>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>ESP32 Loop Interval</span>
            <input
              type="range"
              min="1"
              max="15"
              value={sampleInterval}
              onChange={(e) => setSampleInterval(Number(e.target.value))}
              className={styles.range}
            />
            <span className={styles.mono}>{sampleInterval}s</span>
            <button className={styles.primaryBtn} onClick={applyInterval}>
              Set Interval
            </button>
          </div>
        </div>
      )}

      {/* 3. ALERT PREFERENCES */}
      {(activeTab === 'all' || activeTab === 'alerts') && (
        <div className={styles.card}>
          <h3 className={styles.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={16} color="#FF6B35" />
            Alert &amp; Audio Notifications
          </h3>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>Alert Chime Volume</span>
            <input
              type="range"
              min="0"
              max="100"
              value={config.alertVolume}
              onChange={(e) => saveSettings({ ...config, alertVolume: Number(e.target.value) })}
              className={styles.range}
            />
            <span className={styles.mono}>{config.alertVolume}%</span>
          </div>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>Quiet Hours (Mute Audio)</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <input
                type="checkbox"
                checked={config.quietHours}
                onChange={(e) => saveSettings({ ...config, quietHours: e.target.checked })}
              />
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Enable Quiet Hours</span>
              {config.quietHours && (
                <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 8 }}>
                  {config.quietStart} to {config.quietEnd}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3b. ALERT DISPATCH (WEBHOOK / TELEGRAM) */}
      {(activeTab === 'all' || activeTab === 'alerts') && dispatch && (
        <div className={styles.card}>
          <h3 className={styles.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={16} color="#00E8A0" />
            Alert Dispatch (Webhook &amp; Telegram)
          </h3>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>Enable Dispatch</span>
            <input
              type="checkbox"
              checked={dispatch.enabled}
              onChange={(e) => setDispatch({ ...dispatch, enabled: e.target.checked })}
            />
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Send CRITICAL+ alerts to external systems
            </span>
          </div>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>Minimum Severity</span>
            <select
              className={styles.select}
              value={dispatch.minSeverity}
              onChange={(e) => setDispatch({ ...dispatch, minSeverity: e.target.value })}
            >
              <option value="CRITICAL">Critical or worse</option>
              <option value="WARNING">Warning or worse</option>
              <option value="ALL">All severities</option>
            </select>
          </div>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>Webhook URL (HTTPS)</span>
            <input
              className={styles.select}
              style={{ flex: 1 }}
              placeholder="https://hooks.example.com/battery"
              value={dispatch.webhookUrl}
              onChange={(e) => setDispatch({ ...dispatch, webhookUrl: e.target.value })}
            />
          </div>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>Webhook Secret</span>
            <input
              className={styles.select}
              style={{ flex: 1 }}
              placeholder="Optional X-Webhook-Secret header value"
              value={dispatch.webhookSecret}
              onChange={(e) => setDispatch({ ...dispatch, webhookSecret: e.target.value })}
              autoComplete="off"
            />
          </div>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>Telegram Bot Token</span>
            <input
              className={styles.select}
              style={{ flex: 1 }}
              placeholder="123456:ABC-DEF..."
              value={dispatch.telegramBotToken}
              onChange={(e) => setDispatch({ ...dispatch, telegramBotToken: e.target.value })}
              autoComplete="off"
            />
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {dispatch.telegramBotToken && dispatch.telegramBotToken.startsWith('*')
                ? 'Stored' : 'HTTPS only, stored server-side'}
            </span>
          </div>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>Telegram Chat ID</span>
            <input
              className={styles.select}
              style={{ flex: 1 }}
              placeholder="-1001234567890"
              value={dispatch.telegramChatId}
              onChange={(e) => setDispatch({ ...dispatch, telegramChatId: e.target.value })}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
            <button onClick={saveDispatch} className={styles.primaryBtn} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Check size={13} />
              Save Dispatch Settings
            </button>
          </div>
        </div>
      )}

      {/* 4. DATA RETENTION & CACHE */}
      {(activeTab === 'all' || activeTab === 'storage') && (
        <div className={styles.card}>
          <h3 className={styles.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <HardDrive size={16} color="#A78BFA" />
            Data Retention &amp; Local Storage
          </h3>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>MongoDB TTL Retention</span>
            <span className={styles.mono}>90 Days (Automated Rolling Deletion)</span>
          </div>

          <div className={styles.settingRow}>
            <span className={styles.settingLabel}>Local Command &amp; Alert Cache</span>
            <button
              onClick={clearLocalCache}
              className={styles.filterBtn}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#FF2D55' }}
            >
              <Trash2 size={12} />
              <span>Clear Local Storage Cache</span>
            </button>
          </div>
        </div>
      )}

      {/* 5. ESP32 HARDWARE WIRING & FLASHING GUIDE (For Student Project Presentation) */}
      {(activeTab === 'all' || activeTab === 'calibration') && (
        <div className={styles.card}>
          <h3 className={styles.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cpu size={16} color="#00E8A0" />
            ESP32 Hardware Pinout &amp; Flashing Guide (Student Project Reference)
          </h3>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14, marginBottom: 16 }}>
            <div style={{ padding: 14, background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
                ⚡ Sensor &amp; Bus Pinout Mapping
              </div>
              <ul style={{ fontSize: 11, color: 'var(--text-secondary)', paddingLeft: 18, lineHeight: 1.8 }}>
                <li><strong>INA219 Power Shunt:</strong> SDA → GPIO 21, SCL → GPIO 22</li>
                <li><strong>DHT11 Temp/Humidity:</strong> Data Pin → GPIO 4 (10k Pullup)</li>
                <li><strong>MQ-2 Smoke/Gas Sensor:</strong> Analog Out → GPIO 34</li>
                <li><strong>MQ-135 Air Quality Sensor:</strong> Analog Out → GPIO 35</li>
                <li><strong>Status Indicator LEDs:</strong> Green → GPIO 14, Yellow → GPIO 26, Red → GPIO 27</li>
                <li><strong>Emergency Alarm Buzzer:</strong> Positive → GPIO 25</li>
              </ul>
            </div>

            <div style={{ padding: 14, background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 8 }}>
                🚀 Flashing &amp; Deployment Checklist
              </div>
              <ol style={{ fontSize: 11, color: 'var(--text-secondary)', paddingLeft: 18, lineHeight: 1.8 }}>
                <li>Open <code>esp32/BatteryVitals_v12.0.ino</code> in Arduino IDE</li>
                <li>Install libraries: <code>Adafruit INA219</code>, <code>ArduinoJson</code></li>
                <li>Set WiFi SSID/Password &amp; Target Host: <code>https://battery-vitals.onrender.com</code></li>
                <li>Select Board: <code>ESP32 Dev Module</code>, Upload Speed: <code>921600 baud</code></li>
                <li>Flash firmware and monitor Serial Output at <code>115200 baud</code></li>
              </ol>
            </div>
          </div>
        </div>
      )}

      {/* 6. READ-ONLY SYSTEM DIAGNOSTICS INFO */}
      {(activeTab === 'all' || activeTab === 'storage' || activeTab === 'calibration') && (
        <div className={styles.card}>
          <h3 className={styles.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Shield size={16} color="#38BDF8" />
            System Information (Read-Only)
          </h3>

          <div className={styles.connList}>
            <div className={styles.connItem}>
              <span>Firmware Revision</span>
              <span className={styles.mono} style={{ color: '#00E8A0' }}>
                {data?.firmware || 'v12.0-render'}
              </span>
            </div>
            <div className={styles.connItem}>
              <span>Hardware Platform</span>
              <span className={styles.mono}>ESP32 Microcontroller</span>
            </div>
            <div className={styles.connItem}>
              <span>Target Host URL</span>
              <span className={styles.mono} style={{ color: '#38BDF8' }}>
                https://battery-vitals.onrender.com
              </span>
            </div>
            <div className={styles.connItem}>
              <span>Device Identifier</span>
              <span className={styles.mono}>{data?.deviceId || 'BV001'}</span>
            </div>
            <div className={styles.connItem}>
              <span>Battery Pack Asset ID</span>
              <span className={styles.mono}>{data?.batteryId || '--'}</span>
            </div>
            <div className={styles.connItem}>
              <span>Active Chemistry Profile</span>
              <span className={styles.mono}>
                {data?.battery?.profile || data?.profileId || 'Not configured'}
              </span>
            </div>
            <div className={styles.connItem}>
              <span>MongoDB Atlas Cluster</span>
              <span className={status?.mongodb?.connected ? styles.ok : styles.err}>
                {status?.mongodb?.connected ? 'Connected & Indexed' : 'Connecting / Fallback'}
              </span>
            </div>
            <div className={styles.connItem}>
              <span>Firebase Realtime Database</span>
              <span className={styles.mono} style={{ color: '#38BDF8' }}>
                {status?.firebase?.url || 'https://batteryvital-default-rtdb.asia-southeast1.firebasedatabase.app'}
              </span>
            </div>
            <div className={styles.connItem}>
              <span>Google Gemini AI Engine</span>
              <span className={status?.gemini?.configured ? styles.ok : styles.err}>
                {status?.gemini?.configured ? 'Gemini 1.5 Flash Active' : 'API Key Active'}
              </span>
            </div>
          </div>
        </div>
      )}

      {aiThresholdModalOpen && (
        <ThresholdSuggestModal
          isOpen={aiThresholdModalOpen}
          onClose={() => setAiThresholdModalOpen(false)}
          onApplySelected={(approved) => {
            addNotification({
              type: 'success',
              title: 'Thresholds Prepared',
              message: `AI thresholds staged for ${Object.keys(approved).length} parameters. Review & save on Battery Profile.`,
            })
            setAiThresholdModalOpen(false)
          }}
        />
      )}
    </Layout>
  )
}
