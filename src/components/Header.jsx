'use client'

import React, { useState, useEffect, useRef, useMemo } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  BatteryCharging,
  Activity,
  Bot,
  Bell,
  Settings,
  Home,
  Cpu,
  ShieldCheck,
  Sun,
  Moon,
  ChevronDown,
  Check,
  AlertTriangle,
  RefreshCw,
  BookOpen,
  HelpCircle,
  SlidersHorizontal,
  Sliders,
  FileText,
  Clock,
  Sparkles,
  GitCompare,
  Layers,
  ExternalLink,
  Menu,
  X,
  Radio,
  TrendingUp,
  Wind,
  Zap,
  Volume2,
  VolumeX,
  Thermometer,
} from 'lucide-react'
import { getConnectionState } from '../lib/utils'
import { useTheme } from '../hooks/useTheme'
import { useNotifications } from '../context/NotificationContext'
import { useAuth } from '../hooks/useAuth'
import NotificationCenter from './NotificationCenter'
import DeviceSwitcher from './DeviceSwitcher'
import Tooltip from './Tooltip'
import AnimatedBatteryIcon from './AnimatedBatteryIcon'
import Sparkline from './Sparkline'
import AuthModal from './AuthModal'
import styles from './components.module.css'

export default function Header({
  connected = true,
  lastSeen,
  telemetryData,
  onOpenPassport,
  onOpenCommandPalette,
  onOpenOnboarding,
  onOpenManual,
  onOpenWiring,
  onOpenVersion,
}) {
  const pathname = usePathname()
  const router = useRouter()
  const { isDark, toggleTheme } = useTheme()
  const { unreadCount, soundEnabled, toggleSound } = useNotifications()
  const { user, isAuthenticated, logout } = useAuth()

  // State management for dropdowns & auth modal
  const [activeDropdown, setActiveDropdown] = useState(null) // 'monitoring' | 'analytics' | 'safety' | 'system' | 'notif' | 'preferences'
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authModalTab, setAuthModalTab] = useState('login')
  const [clockText, setClockText] = useState('')
  const [runtimeText, setRuntimeText] = useState('')
  const [lastUpdateText, setLastUpdateText] = useState('Just now')
  const [tempUnit, setTempUnit] = useState('C')

  const headerRef = useRef(null)

  // Derived telemetry info (live ESP32 values only — never hardcoded placeholders)
  const battery = useMemo(() => {
    const t = telemetryData || {}
    const b = t.battery || t
    const hasLive = connected && Boolean(telemetryData)
    return {
      id: t.batteryId || 'BAT001',
      voltage: hasLive && (b.batteryVoltage ?? b.voltage) != null ? Number(b.batteryVoltage ?? b.voltage) : null,
      current: hasLive && b.current != null ? Number(b.current) : null,
      soc: hasLive && b.soc != null ? Math.round(Number(b.soc)) : null,
      temperature: hasLive
        ? (b.temperature != null ? b.temperature : t.environment?.temperature ?? t.temperature ?? null)
        : null,
      safety: hasLive ? (b.safety || t.safety || 'UNKNOWN') : 'DISCONNECTED',
    }
  }, [telemetryData, connected])

  // Rolling SOC buffer for sparkline
  const socBuffRef = useRef([])
  const [socSpark, setSocSpark] = useState([])
  useEffect(() => {
    if (battery.soc == null) return
    const last = socBuffRef.current[socBuffRef.current.length - 1]?.soc
    if (last === battery.soc) return
    socBuffRef.current.push({ soc: battery.soc })
    if (socBuffRef.current.length > 24) socBuffRef.current.shift()
    setSocSpark(socBuffRef.current.slice())
  }, [battery.soc])

  // Connection badge state
  const [connInfo, setConnInfo] = useState(() => getConnectionState(lastSeen))

  useEffect(() => {
    // Load preferred temp unit from localStorage
    try {
      const stored = localStorage.getItem('bv_app_settings_v1')
      if (stored) {
        const parsed = JSON.parse(stored)
        if (parsed.tempUnit) setTempUnit(parsed.tempUnit)
      }
    } catch (e) {}

    const updateConn = () => {
      const info = getConnectionState(lastSeen)
      setConnInfo(info)

      if (info.ageSec == null) {
        setLastUpdateText('Connecting...')
      } else if (info.ageSec < 5) {
        setLastUpdateText('Live')
      } else if (info.ageSec < 60) {
        setLastUpdateText(`${info.ageSec}s ago`)
      } else {
        const mins = Math.floor(info.ageSec / 60)
        setLastUpdateText(`${mins}m ago`)
      }

      setClockText(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      )

      if (battery.current != null && battery.soc != null && Math.abs(battery.current) > 0.05) {
        const capacity = 2.6
        const hours =
          battery.current < -0.05
            ? ((100 - battery.soc) / 100) * capacity / Math.abs(battery.current)
            : (battery.soc / 100) * capacity / battery.current
        if (isFinite(hours) && hours > 0) {
          const h = Math.floor(hours)
          const m = Math.floor((hours - h) * 60)
          setRuntimeText(`${battery.current < -0.05 ? 'Full in' : 'Empty in'} ${h}h ${m}m`)
        } else {
          setRuntimeText('')
        }
      } else {
        setRuntimeText('')
      }
    }

    updateConn()
    const timer = setInterval(updateConn, 1000)
    return () => clearInterval(timer)
  }, [lastSeen, battery])

  const toggleTempUnit = () => {
    const next = tempUnit === 'C' ? 'F' : 'C'
    setTempUnit(next)
    try {
      const stored = localStorage.getItem('bv_app_settings_v1')
      const parsed = stored ? JSON.parse(stored) : {}
      parsed.tempUnit = next
      localStorage.setItem('bv_app_settings_v1', JSON.stringify(parsed))
    } catch (e) {}
  }

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (headerRef.current && !headerRef.current.contains(e.target)) {
        setActiveDropdown(null)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileMenuOpen(false)
    setActiveDropdown(null)
  }, [pathname])

  const toggleDropdown = (name) => {
    setActiveDropdown((prev) => (prev === name ? null : name))
  }

  const isMonitoringActive = pathname === '/battery' || pathname === '/environmental' || pathname === '/passport'
  const isAnalyticsActive = pathname === '/analytics' || pathname === '/history'
  const isSafetyActive = pathname === '/ai' || pathname === '/alerts' || pathname === '/controls' || pathname === '/diagnostics' || pathname === '/validation'
  const isSystemActive = pathname === '/settings' || pathname === '/about'

  return (
    <header className={styles.headerShell} ref={headerRef}>
      <div className={styles.headerContainer}>
        {/* ========================================================================= */}
        {/* 1. LEFT SECTION: Brand Logo & Title                                      */}
        {/* ========================================================================= */}
        <div className={styles.headerLeft}>
          {/* Mobile Hamburger Button */}
          <button
            className={styles.mobileHamburgerBtn}
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>

          {/* Brand Logo */}
          <Link href="/" className={styles.brandGroup} title="Battery Vital Home">
            <div className={styles.brandLogoIcon}>
              <BatteryCharging size={20} color="var(--accent-primary)" />
            </div>
            <div className={styles.brandTextGroup}>
              <div className={styles.brandTitleText}>
                Battery <span className={styles.brandVitalText}>Vital</span>
              </div>
            </div>
          </Link>
        </div>

        {/* ========================================================================= */}
        {/* 2. CENTER SECTION: Clean 4-Category Navigation                            */}
        {/* ========================================================================= */}
        <nav className={styles.headerNav} aria-label="Main Navigation">
          {/* 1. Dashboard (Direct Link) */}
          <Link
            href="/"
            className={`${styles.navItemBtn} ${pathname === '/' ? styles.navItemActive : ''}`}
          >
            <Home size={15} />
            <span>Dashboard</span>
          </Link>

          {/* 2. Monitoring (Dropdown) */}
          <div className={styles.navDropdownWrapper}>
            <button
              className={`${styles.navItemBtn} ${isMonitoringActive ? styles.navItemActive : ''}`}
              onClick={() => toggleDropdown('monitoring')}
              aria-expanded={activeDropdown === 'monitoring'}
            >
              <BatteryCharging size={15} />
              <span>Monitoring</span>
              <ChevronDown size={13} className={styles.navChevron} />
            </button>

            {activeDropdown === 'monitoring' && (
              <div className={styles.navDropdownMenu}>
                <Link
                  href="/battery"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <Zap size={16} color="#00E8A0" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Battery Monitor</div>
                    <div className={styles.dropdownItemDesc}>INA219 voltage, current, power &amp; SOC</div>
                  </div>
                </Link>
                <Link
                  href="/environmental"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <Wind size={16} color="#38BDF8" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Environmental Station</div>
                    <div className={styles.dropdownItemDesc}>DHT11 temp/humidity, MQ-2 gas &amp; AQI</div>
                  </div>
                </Link>
                <Link
                  href="/analytics"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <Activity size={16} color="#FFB800" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Live Graphs</div>
                    <div className={styles.dropdownItemDesc}>Real-time streaming multi-sensor curves</div>
                  </div>
                </Link>
                <Link
                  href="/passport"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <ShieldCheck size={16} color="#BF5AF2" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Battery Passport</div>
                    <div className={styles.dropdownItemDesc}>Digital twin identity, SOH &amp; warranty</div>
                  </div>
                </Link>
              </div>
            )}
          </div>

          {/* 3. Analytics & History (Dropdown) */}
          <div className={styles.navDropdownWrapper}>
            <button
              className={`${styles.navItemBtn} ${isAnalyticsActive ? styles.navItemActive : ''}`}
              onClick={() => toggleDropdown('analytics')}
              aria-expanded={activeDropdown === 'analytics'}
            >
              <Activity size={15} />
              <span>Analytics</span>
              <ChevronDown size={13} className={styles.navChevron} />
            </button>

            {activeDropdown === 'analytics' && (
              <div className={styles.navDropdownMenu}>
                <Link
                  href="/history?tab=trends"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <TrendingUp size={16} color="#38BDF8" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Historical Trends</div>
                    <div className={styles.dropdownItemDesc}>Multi-day degradation &amp; capacity analysis</div>
                  </div>
                </Link>
                <Link
                  href="/history?tab=compare"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <GitCompare size={16} color="#FFB800" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Compare Sessions</div>
                    <div className={styles.dropdownItemDesc}>Charge vs. discharge cycle overlay</div>
                  </div>
                </Link>
                <Link
                  href="/history?tab=export"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <FileText size={16} color="#00E8A0" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Export Data Center</div>
                    <div className={styles.dropdownItemDesc}>Download raw CSV, JSON &amp; PDF reports</div>
                  </div>
                </Link>
              </div>
            )}
          </div>

          {/* 4. Safety & AI (Dropdown with Badge) */}
          <div className={styles.navDropdownWrapper}>
            <button
              className={`${styles.navItemBtn} ${isSafetyActive ? styles.navItemActive : ''}`}
              onClick={() => toggleDropdown('safety')}
              aria-expanded={activeDropdown === 'safety'}
            >
              <Bot size={15} />
              <span>Safety &amp; AI</span>
              {unreadCount > 0 && (
                <span className={styles.navBadgeCount}>{unreadCount > 99 ? '99+' : unreadCount}</span>
              )}
              <ChevronDown size={13} className={styles.navChevron} />
            </button>

            {activeDropdown === 'safety' && (
              <div className={styles.navDropdownMenu}>
                <Link
                  href="/ai"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <Bot size={16} color="#00E8A0" />
                  <div>
                    <div className={styles.dropdownItemTitle}>AI Safety Intelligence</div>
                    <div className={styles.dropdownItemDesc}>Gemini hazard evaluation &amp; predictions</div>
                  </div>
                </Link>
                <Link
                  href="/alerts"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <AlertTriangle size={16} color="#FF2D55" />
                  <div style={{ flex: 1 }}>
                    <div className={styles.dropdownItemTitle}>
                      Active Alerts {unreadCount > 0 && `(${unreadCount})`}
                    </div>
                    <div className={styles.dropdownItemDesc}>Critical threshold alarms &amp; violation feed</div>
                  </div>
                </Link>
                <Link
                  href="/controls"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <SlidersHorizontal size={16} color="#38BDF8" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Actuator Controls</div>
                    <div className={styles.dropdownItemDesc}>Manual LED toggles &amp; buzzer alarm modes</div>
                  </div>
                </Link>
                <Link
                  href="/diagnostics"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <Cpu size={16} color="#FFB800" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Hardware Diagnostics</div>
                    <div className={styles.dropdownItemDesc}>ESP32 RSSI, heap memory &amp; I2C bus status</div>
                  </div>
                </Link>
                <Link
                  href="/validation"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <span style={{ fontSize: 16 }}>🔬</span>
                  <div>
                    <div className={styles.dropdownItemTitle}>Prognostics Benchmark</div>
                    <div className={styles.dropdownItemDesc}>NASA dataset validation &amp; baseline models</div>
                  </div>
                </Link>
                <Link
                  href="/demo"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <span style={{ fontSize: 16 }}>🏆</span>
                  <div>
                    <div className={styles.dropdownItemTitle}>Competition Guided Tour</div>
                    <div className={styles.dropdownItemDesc}>5-step interactive judge presentation</div>
                  </div>
                </Link>
              </div>
            )}
          </div>

          {/* 5. System (Dropdown) */}
          <div className={styles.navDropdownWrapper}>
            <button
              className={`${styles.navItemBtn} ${isSystemActive ? styles.navItemActive : ''}`}
              onClick={() => toggleDropdown('system')}
              aria-expanded={activeDropdown === 'system'}
            >
              <Settings size={15} />
              <span>System</span>
              <ChevronDown size={13} className={styles.navChevron} />
            </button>

            {activeDropdown === 'system' && (
              <div className={styles.navDropdownMenu}>
                <Link
                  href="/settings"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <Sliders size={16} color="#00E8A0" />
                  <div>
                    <div className={styles.dropdownItemTitle}>Settings &amp; Thresholds</div>
                    <div className={styles.dropdownItemDesc}>Battery chemistry, limits &amp; preferences</div>
                  </div>
                </Link>
                <Link
                  href="/about"
                  className={styles.dropdownMenuItem}
                  onClick={() => setActiveDropdown(null)}
                >
                  <HelpCircle size={16} color="#FFB800" />
                  <div>
                    <div className={styles.dropdownItemTitle}>About</div>
                    <div className={styles.dropdownItemDesc}>System overview, team, architecture &amp; guides</div>
                  </div>
                </Link>
              </div>
            )}
          </div>
        </nav>

        {/* ========================================================================= */}
        {/* 3. RIGHT SECTION: Compact Status + Bell + Theme + Preferences Panel       */}
        {/* ========================================================================= */}
        <div className={styles.headerRight}>
          {/* Compact Battery Vitals Pill */}
          <button
            className={styles.headerBatteryCard}
            onClick={onOpenPassport}
            title="Open Battery Passport"
          >
            <span className={styles.headerBatteryIconBox}>
              <AnimatedBatteryIcon
                soc={battery.soc ?? 0}
                charging={battery.current != null && battery.current < -0.05}
                size={20}
              />
            </span>
            <span className={styles.headerBatteryInfo}>
              <span className={styles.headerBatteryName}>
                {battery.id}
              </span>
              <span className={styles.headerBatteryMetrics}>
                <span className={styles.headerVoltage}>
                  {battery.voltage != null ? `${battery.voltage.toFixed(1)}V` : '--V'}
                </span>
                <span className={styles.headerMetricSep}>•</span>
                <span
                  className={styles.headerSoc}
                  style={{
                    color: battery.soc == null ? 'var(--text-muted)' : battery.soc < 20 ? '#FF2D55' : '#00E8A0',
                  }}
                >
                  {battery.soc != null ? `${battery.soc}%` : '--%'}
                </span>
              </span>
            </span>
            <span className={styles.headerSparkline}>
              <Sparkline data={socSpark} dataKey="soc" color="#00E8A0" height={18} />
            </span>
          </button>

          {/* Connection Status Badge */}
          <div className={styles.connectionBlock}>
            <div
              className={`${styles.connBadge} ${
                !connected || connInfo.state === 'OFFLINE'
                  ? styles.connBadge_offline
                  : connInfo.state === 'SLOW'
                  ? styles.connBadge_slow
                  : connInfo.state === 'NO_DATA'
                  ? styles.connBadge_connecting
                  : styles.connBadge_live
              }`}
              title={connected ? `Live via Firebase RTDB (${lastUpdateText})` : 'Offline'}
            >
              <span className={styles.livePulseDot}>
                <Check size={9} strokeWidth={3} />
              </span>
              <span className={styles.connBadgeText}>
                {connInfo.state === 'OFFLINE' ? 'OFFLINE' : 'LIVE'}
              </span>
            </div>
            <div className={styles.clockText}>{clockText}</div>
          </div>

          {/* Fleet Device Switcher */}
          <DeviceSwitcher />

          {/* Notification Bell */}
          <div className={styles.notifWrapper}>
            <Tooltip text="Notifications &amp; live alerts">
              <button
                className={`${styles.iconActionBtn} ${activeDropdown === 'notif' ? styles.iconActionBtnActive : ''}`}
                onClick={() => toggleDropdown('notif')}
                aria-label={`Notifications (${unreadCount} unread)`}
              >
                <Bell size={16} />
                {unreadCount > 0 && (
                  <span className={styles.notifCountBadge}>{unreadCount > 99 ? '99+' : unreadCount}</span>
                )}
              </button>
            </Tooltip>

            {activeDropdown === 'notif' && (
              <NotificationCenter onClose={() => setActiveDropdown(null)} />
            )}
          </div>

          {/* Dark / Light Theme Switcher */}
          <Tooltip text={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}>
            <button
              className={`${styles.themeToggle} ${isDark ? styles.themeToggleDark : styles.themeToggleLight}`}
              onClick={toggleTheme}
              aria-label="Toggle Theme"
              role="switch"
              aria-checked={!isDark}
            >
              <span className={styles.themeKnob}>
                {isDark ? <Moon size={12} color="#38BDF8" /> : <Sun size={12} color="#D97706" />}
              </span>
            </button>
          </Tooltip>

          {/* Quick Preferences & Hub / Account Auth Panel */}
          <div className={styles.userDropdownWrapper}>
            {!isAuthenticated ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  onClick={() => { setAuthModalTab('login'); setAuthModalOpen(true); }}
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '6px 12px',
                    borderRadius: 8,
                    backgroundColor: 'rgba(255, 255, 255, 0.06)',
                    border: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.15))',
                    color: 'var(--text-primary, #F8FAFC)',
                    cursor: 'pointer',
                  }}
                >
                  Log In
                </button>
                <button
                  onClick={() => { setAuthModalTab('signup'); setAuthModalOpen(true); }}
                  style={{
                    fontSize: 12,
                    fontWeight: 800,
                    padding: '6px 12px',
                    borderRadius: 8,
                    backgroundColor: '#00E8A0',
                    border: 'none',
                    color: '#0B0F17',
                    cursor: 'pointer',
                  }}
                >
                  Sign Up
                </button>
              </div>
            ) : (
              <Tooltip text={`Logged in as ${user.name} (${user.role.toUpperCase()})`}>
                <button
                  className={`${styles.userAvatarBtn} ${activeDropdown === 'preferences' ? styles.iconActionBtnActive : ''}`}
                  onClick={() => toggleDropdown('preferences')}
                  aria-label="User Account &amp; Preferences"
                  aria-expanded={activeDropdown === 'preferences'}
                >
                  <div className={styles.avatarCircle} style={{ fontSize: 14 }}>
                    {user.avatar || '👤'}
                  </div>
                  <ChevronDown size={11} className={styles.avatarChevron} />
                </button>
              </Tooltip>
            )}

            {activeDropdown === 'preferences' && (
              <div className={styles.userDropdownMenu} style={{ minWidth: 260 }}>
                {/* User Info Head */}
                <div className={styles.userProfileHead}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div className={styles.userProfileName}>{user.name || 'User'}</div>
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 800,
                        padding: '2px 7px',
                        borderRadius: 100,
                        background: user.role === 'admin' ? 'rgba(255,45,85,0.15)' : user.role === 'operator' ? 'rgba(255,184,0,0.15)' : 'rgba(0,232,160,0.15)',
                        color: user.role === 'admin' ? '#FF2D55' : user.role === 'operator' ? '#FFB800' : '#00E8A0',
                        border: `1px solid ${user.role === 'admin' ? 'rgba(255,45,85,0.3)' : user.role === 'operator' ? 'rgba(255,184,0,0.3)' : 'rgba(0,232,160,0.3)'}`,
                      }}
                    >
                      {(user.role || 'VIEWER').toUpperCase()}
                    </span>
                  </div>
                  <div className={styles.userProfileEmail}>{user.email}</div>
                </div>

                <div className={styles.userDropdownDivider} />

                {/* Quick Interactive Toggles */}
                <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {/* Theme Switch */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      {isDark ? <Moon size={13} color="#38BDF8" /> : <Sun size={13} color="#FFB800" />}
                      <span>Theme</span>
                    </span>
                    <button
                      onClick={toggleTheme}
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '3px 8px',
                        borderRadius: 6,
                        background: 'rgba(255,255,255,0.06)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                        cursor: 'pointer',
                      }}
                    >
                      {isDark ? '🌙 Dark' : '☀️ Light'}
                    </button>
                  </div>

                  {/* Temp Units */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Thermometer size={13} color="#FF6B35" />
                      <span>Units</span>
                    </span>
                    <button
                      onClick={toggleTempUnit}
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '3px 8px',
                        borderRadius: 6,
                        background: 'rgba(255,255,255,0.06)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                        cursor: 'pointer',
                      }}
                    >
                      °{tempUnit}
                    </button>
                  </div>

                  {/* Notification Sounds */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      {soundEnabled ? <Volume2 size={13} color="#00E8A0" /> : <VolumeX size={13} color="#FF2D55" />}
                      <span>Audio Chimes</span>
                    </span>
                    <button
                      onClick={toggleSound}
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '3px 8px',
                        borderRadius: 6,
                        background: 'rgba(255,255,255,0.06)',
                        border: '1px solid var(--border-subtle)',
                        color: soundEnabled ? '#00E8A0' : '#FF2D55',
                        cursor: 'pointer',
                      }}
                    >
                      {soundEnabled ? 'Enabled' : 'Muted'}
                    </button>
                  </div>
                </div>

                <div className={styles.userDropdownDivider} />

                {/* Direct Actions */}
                <button
                  className={styles.userMenuLink}
                  onClick={() => {
                    setActiveDropdown(null)
                    if (onOpenPassport) onOpenPassport()
                  }}
                >
                  <ShieldCheck size={14} color="#BF5AF2" />
                  <span>Battery Passport</span>
                </button>

                <Link
                  href="/settings"
                  className={styles.userMenuLink}
                  onClick={() => setActiveDropdown(null)}
                >
                  <Settings size={14} color="#00E8A0" />
                  <span>System Settings &amp; Limits</span>
                </Link>

                <Link
                  href="/about"
                  className={styles.userMenuLink}
                  onClick={() => setActiveDropdown(null)}
                >
                  <HelpCircle size={14} color="#38BDF8" />
                  <span>About Battery Vital</span>
                </Link>

                {isAuthenticated && (
                  <>
                    <div className={styles.userDropdownDivider} />
                    <button
                      className={styles.userMenuLink}
                      onClick={() => {
                        setActiveDropdown(null)
                        logout()
                      }}
                      style={{ color: '#FF2D55' }}
                    >
                      <span>🚪 Log Out</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        defaultTab={authModalTab}
      />

      {/* ========================================================================= */}
      {/* 4. MOBILE SLIDE-OUT DRAWER (<980px)                                      */}
      {/* ========================================================================= */}
      {mobileMenuOpen && (
        <div className={styles.mobileDrawerOverlay} onClick={() => setMobileMenuOpen(false)}>
          <div className={styles.mobileDrawer} onClick={(e) => e.stopPropagation()}>
            <div className={styles.mobileDrawerHead}>
              <div className={styles.brandGroup}>
                <div className={styles.brandLogoIcon}>
                  <BatteryCharging size={18} color="var(--accent-primary)" />
                </div>
                <span className={styles.brandTitleText}>
                  Battery <span className={styles.brandVitalText}>Vital</span>
                </span>
              </div>
              <button
                className={styles.mobileDrawerCloseBtn}
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
              >
                <X size={20} />
              </button>
            </div>

            <div className={styles.mobileDrawerContent}>
              {/* Monitoring Section */}
              <div className={styles.mobileSectionGroup}>
                <div className={styles.mobileSectionHeader}>Monitoring Stations</div>
                <Link href="/" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <Home size={16} /> <span>Mission Dashboard</span>
                </Link>
                <Link href="/battery" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <Zap size={16} color="#00E8A0" /> <span>Battery Monitor</span>
                </Link>
                <Link href="/environmental" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <Wind size={16} color="#38BDF8" /> <span>Environmental Station</span>
                </Link>
                <Link href="/analytics" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <Activity size={16} color="#FFB800" /> <span>Live Telemetry Graphs</span>
                </Link>
              </div>

              {/* Safety & AI Section */}
              <div className={styles.mobileSectionGroup}>
                <div className={styles.mobileSectionHeader}>Safety &amp; AI Intelligence</div>
                <Link href="/ai" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <Bot size={16} color="#00E8A0" /> <span>AI Diagnostics &amp; Predictions</span>
                </Link>
                <Link href="/alerts" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <AlertTriangle size={16} color="#FF2D55" /> <span>Active Alerts</span>
                  {unreadCount > 0 && <span className={styles.badgeCount}>{unreadCount}</span>}
                </Link>
                <Link href="/controls" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <SlidersHorizontal size={16} color="#38BDF8" /> <span>Actuator Controls</span>
                </Link>
                <Link href="/diagnostics" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <Cpu size={16} color="#FFB800" /> <span>Hardware Diagnostics</span>
                </Link>
                <Link href="/validation" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <span>🔬</span> <span>Prognostics Benchmark</span>
                </Link>
                <Link href="/demo" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <span>🏆</span> <span>Competition Guided Tour</span>
                </Link>
              </div>

              {/* Analytics & History */}
              <div className={styles.mobileSectionGroup}>
                <div className={styles.mobileSectionHeader}>Analytics &amp; Data</div>
                <Link href="/history?tab=trends" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <TrendingUp size={16} /> <span>Historical Trends</span>
                </Link>
                <Link href="/history?tab=export" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <FileText size={16} /> <span>Export Data Center</span>
                </Link>
                <Link href="/passport" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <ShieldCheck size={16} /> <span>Battery Passport</span>
                </Link>
              </div>

              {/* System & Support */}
              <div className={styles.mobileSectionGroup}>
                <div className={styles.mobileSectionHeader}>Administration &amp; Help</div>
                <Link href="/settings" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <Settings size={16} /> <span>Settings &amp; Limits</span>
                </Link>
                <Link href="/about" className={styles.mobileNavLink} onClick={() => setMobileMenuOpen(false)}>
                  <HelpCircle size={16} /> <span>About</span>
                </Link>
              </div>
            </div>

            {/* Mobile Drawer Footer */}
            <div className={styles.mobileDrawerFooter}>
              <button className={styles.mobileThemeToggleBtn} onClick={toggleTheme}>
                {isDark ? <Sun size={15} color="#FFB800" /> : <Moon size={15} color="#38BDF8" />}
                <span>{isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  )
}
