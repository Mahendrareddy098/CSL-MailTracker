import { useState, useEffect, useRef } from "react"
import {
  getTrackingEnabled, setTrackingEnabled, initStorageListener,
  getApiConfig, setHost, setSession, clearSession, normalizeHost,
} from "./lib/storage"
import { login, register, loginWithGoogle, getAuthenticatedDashboardUrl, fetchAccountStatus } from "./lib/auth"

function originPattern(host: string): string | null {
  try {
    const url = new URL(host)
    return `${url.protocol}//${url.hostname}/*`
  } catch {
    return null
  }
}

const PANEL = { padding: '14px', background: '#f9fafb', borderRadius: 8, border: '1px solid #e5e7eb' } as React.CSSProperties
const INPUT = { width: '100%', padding: '8px 10px', fontSize: 12, borderRadius: 6, border: '1px solid #e5e7eb', boxSizing: 'border-box', marginTop: 4 } as React.CSSProperties
const LABEL = { fontSize: 11, color: '#6b7280', fontWeight: 500 } as React.CSSProperties

function Header() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
      <div style={{ background: '#6366f1', width: 32, height: 32, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 16 }}>M</div>
      <div>
        <div style={{ fontWeight: 700, fontSize: 15 }}>CSL - MailTracker</div>
        <div style={{ fontSize: 11, color: '#6b7280' }}>Email View &amp; Link Tracker</div>
      </div>
    </div>
  )
}

const GOOGLE_SVG = (
  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.37 24 12 24Z" />
    <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
    <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.37 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
  </svg>
)

function IndexPopup() {
  const [loaded, setLoaded] = useState(false)
  const [connected, setConnected] = useState(false)
  const [username, setUsername] = useState("")
  const [token, setToken] = useState("")

  // tracking toggle
  const [enabled, setEnabled] = useState<boolean>(false)
  const [toggling, setToggling] = useState(false)
  const [openingDashboard, setOpeningDashboard] = useState(false)
  const [groupSendStatus, setGroupSendStatus] = useState<{
    checked: boolean
    gmailSendEnabled: boolean
    smtpConfigured: boolean
  }>({ checked: false, gmailSendEnabled: false, smtpConfigured: false })

  // onboarding form
  const [mode, setMode] = useState<"login" | "register">("login")
  const [showPasswordLogin, setShowPasswordLogin] = useState(false)
  const [host, setHostInput] = useState("")
  const [formUser, setFormUser] = useState("")
  const [formPass, setFormPass] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const authLockRef = useRef(false)

  useEffect(() => {
    const unsub = initStorageListener(setEnabled)
    const onStorageSync = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "local") return
      if (changes.csl_mailsuite_token) {
        const nextToken = changes.csl_mailsuite_token.newValue ?? ""
        setToken(nextToken)
        setConnected(Boolean(nextToken))
      }
      if (changes.csl_mailsuite_username) {
        setUsername(changes.csl_mailsuite_username.newValue ?? "")
      }
    }
    chrome.storage.onChanged.addListener(onStorageSync)
    Promise.all([getTrackingEnabled(), getApiConfig()]).then(([savedEnabled, cfg]) => {
      setEnabled(savedEnabled)
      setHostInput(cfg.host)
      setUsername(cfg.username)
      setToken(cfg.token)
      setConnected(Boolean(cfg.token))
      setLoaded(true)
      if (cfg.token) {
        void fetchAccountStatus(cfg.host, cfg.token).then((status) => {
          if (status) {
            setGroupSendStatus({ checked: true, ...status })
          }
        })
      }
    })
    return () => {
      unsub()
      chrome.storage.onChanged.removeListener(onStorageSync)
    }
  }, [])

  const toggle = async () => {
    if (toggling) return
    const prev = enabled
    const next = !prev
    setToggling(true)
    setEnabled(next)
    try {
      await setTrackingEnabled(next)
    } catch {
      setEnabled(prev)
    } finally {
      setToggling(false)
    }
  }

  const openDashboard = async () => {
    setOpeningDashboard(true)
    try {
      const cleanHost = normalizeHost(host)
      const url = await getAuthenticatedDashboardUrl(cleanHost, token, "/overview")
      chrome.tabs.create({ url })
    } finally {
      setOpeningDashboard(false)
    }
  }

  const submitGoogle = async () => {
    if (authLockRef.current || busy) return
    authLockRef.current = true
    setBusy(true)
    setError("")
    try {
      const cleanHost = normalizeHost(host)
      const pattern = originPattern(cleanHost)
      if (!pattern) {
        setError("Enter a valid server URL, e.g. https://track.example.com")
        return
      }
      const granted = await chrome.permissions.request({ origins: [pattern] })
      if (!granted) {
        setError("Permission for this host was denied")
        return
      }
      await setHost(cleanHost)
      const result = await loginWithGoogle(cleanHost)
      if (result.ok === false) {
        setError(result.error)
        return
      }
      await setSession(result.token, result.username)
      setToken(result.token)
      setUsername(result.username)
      setConnected(true)
      const status = await fetchAccountStatus(cleanHost, result.token)
      if (status) {
        setGroupSendStatus({ checked: true, ...status })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      authLockRef.current = false
      setBusy(false)
    }
  }

  const submit = async () => {
    if (authLockRef.current || busy) return
    authLockRef.current = true
    setBusy(true)
    setError("")
    try {
      const cleanHost = normalizeHost(host)
      const pattern = originPattern(cleanHost)
      if (!pattern) {
        setError("Enter a valid server URL, e.g. https://track.example.com")
        return
      }
      const granted = await chrome.permissions.request({ origins: [pattern] })
      if (!granted) {
        setError("Permission for this host was denied")
        return
      }
      await setHost(cleanHost)
      const result: import("./lib/auth").AuthResult = mode === "login"
        ? await login(cleanHost, formUser, formPass)
        : await register(cleanHost, formUser, formPass)
      if (result.ok === false) {
        setError(result.error)
        return
      }
      const { token: newToken, username: loggedInUser } = result
      await setSession(newToken, loggedInUser)
      setToken(newToken)
      setUsername(loggedInUser)
      setConnected(true)
      setFormPass("")
    } catch (err) {
      setError(String(err))
    } finally {
      authLockRef.current = false
      setBusy(false)
    }
  }

  const signOut = async () => {
    await clearSession()
    setConnected(false)
    setToken("")
    setUsername("")
    setFormPass("")
    setGroupSendStatus({ checked: false, gmailSendEnabled: false, smtpConfigured: false })
  }

  if (!loaded) {
    return <div style={{ width: 280, padding: 20, fontFamily: 'system-ui, sans-serif' }}><Header /></div>
  }

  return (
    <div style={{ width: 280, padding: 20, fontFamily: 'system-ui, sans-serif' }}>
      <Header />

      {connected ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', background: '#f9fafb', borderRadius: 8, border: '1px solid #e5e7eb' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 500 }}>Auto-track emails</span>
                <span style={{
                  fontSize: 10, fontWeight: 600, padding: '1px 6px', borderRadius: 999,
                  background: enabled ? '#dcfce7' : '#f3f4f6',
                  color: enabled ? '#15803d' : '#6b7280',
                }}>
                  {enabled ? 'ON' : 'OFF'}
                </span>
              </div>
              <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}>
                {enabled ? 'Embed pixel on send' : 'Tracking paused'}
              </div>
            </div>
            <button
              onClick={toggle}
              disabled={toggling}
              aria-pressed={enabled}
              aria-label="Auto-track emails"
              style={{ width: 44, height: 24, borderRadius: 12, border: 'none', cursor: toggling ? 'default' : 'pointer', background: enabled ? '#10b981' : '#d1d5db', position: 'relative', transition: 'background 0.2s' }}
            >
              <div style={{ width: 18, height: 18, borderRadius: 9, background: '#fff', position: 'absolute', top: 3, left: enabled ? 23 : 3, transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.15)' }} />
            </button>
          </div>

          <div style={{ marginTop: 12, ...PANEL }}>
            <div style={{ fontSize: 11, color: '#6b7280' }}>
              Signed in as <span style={{ fontWeight: 600, color: '#111827' }}>{username}</span>
            </div>
            <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4, wordBreak: 'break-all' }}>{normalizeHost(host)}</div>
            {groupSendStatus.checked && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #e5e7eb' }}>
                {groupSendStatus.gmailSendEnabled || groupSendStatus.smtpConfigured ? (
                  <div style={{ fontSize: 11, color: groupSendStatus.smtpConfigured ? '#15803d' : '#b45309', fontWeight: 500 }}>
                    {groupSendStatus.smtpConfigured
                      ? 'Group tracking ready (SMTP · Shared To/Cc + Reply All)'
                      : 'Gmail API fallback (1-on-1 only — configure SMTP in Settings for Reply All)'}
                  </div>
                ) : (
                  <button
                    onClick={submitGoogle}
                    disabled={busy}
                    style={{
                      width: '100%', padding: '7px 0', fontSize: 11, fontWeight: 600,
                      color: '#1f2937', background: '#fff', border: '1px solid #d1d5db', borderRadius: 6,
                      cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1,
                    }}
                  >
                    {busy ? 'Authorizing…' : 'Authorize Gmail Send (Group Emails)'}
                  </button>
                )}
              </div>
            )}
            <button
              onClick={openDashboard}
              disabled={openingDashboard}
              style={{ marginTop: 10, width: '100%', padding: '8px 0', fontSize: 12, fontWeight: 600, color: '#4f46e5', background: '#fff', border: '1px solid #c7d2fe', borderRadius: 6, cursor: openingDashboard ? 'default' : 'pointer', opacity: openingDashboard ? 0.7 : 1 }}
            >
              {openingDashboard ? 'Opening…' : 'Open Dashboard'}
            </button>
            <button
              onClick={signOut}
              style={{ marginTop: 6, width: '100%', padding: '8px 0', fontSize: 12, fontWeight: 600, color: '#ef4444', background: '#fff', border: '1px solid #fecaca', borderRadius: 6, cursor: 'pointer' }}
            >
              Sign out
            </button>
          </div>

          <div style={{ marginTop: 12, fontSize: 11, color: '#9ca3af', textAlign: 'center' }}>
            Toggle also available in compose toolbar
          </div>
        </>
      ) : (
        <div style={PANEL}>
          <label style={LABEL}>
            Server URL
            <input style={INPUT} value={host} disabled={busy} onChange={(e) => setHostInput(e.target.value)} placeholder="https://track.example.com" autoComplete="off" />
          </label>

          <button
            onClick={submitGoogle}
            disabled={busy}
            aria-busy={busy}
            style={{
              marginTop: 12, width: '100%', padding: '9px 10px', fontSize: 12, fontWeight: 600,
              color: '#1f2937', background: '#fff', border: '1px solid #d1d5db', borderRadius: 6,
              cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
            }}
          >
            {GOOGLE_SVG}
            {busy ? "Signing in with Google…" : "Continue with Google"}
          </button>

          <button
            onClick={() => { if (!busy) { setShowPasswordLogin((v) => !v); setError("") } }}
            disabled={busy}
            style={{ marginTop: 10, width: '100%', padding: 0, fontSize: 11, color: '#6b7280', background: 'transparent', border: 'none', cursor: busy ? 'not-allowed' : 'pointer', textDecoration: 'underline', opacity: busy ? 0.6 : 1 }}
          >
            {showPasswordLogin ? "Hide username & password" : "Use server username & password"}
          </button>

          {showPasswordLogin && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #e5e7eb' }}>
              <div style={{ display: 'flex', gap: 4, marginBottom: 10, background: '#eef0f3', borderRadius: 6, padding: 3 }}>
                {(["login", "register"] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => { setMode(m); setError("") }}
                    style={{
                      flex: 1, padding: '6px 0', fontSize: 12, fontWeight: 600, borderRadius: 4, border: 'none', cursor: 'pointer',
                      background: mode === m ? '#fff' : 'transparent', color: mode === m ? '#111827' : '#6b7280',
                      boxShadow: mode === m ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                    }}
                  >
                    {m === "login" ? "Log in" : "Sign up"}
                  </button>
                ))}
              </div>

              <div>
                <label style={LABEL}>
                  Username
                  <input style={INPUT} value={formUser} onChange={(e) => setFormUser(e.target.value)} autoComplete="off" />
                </label>
              </div>
              <div style={{ marginTop: 10 }}>
                <label style={LABEL}>
                  Password
                  <input style={INPUT} type="password" value={formPass} onChange={(e) => setFormPass(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') submit() }} autoComplete="off" />
                </label>
              </div>

              <button
                onClick={submit}
                disabled={busy}
                style={{ marginTop: 12, width: '100%', padding: '9px 0', fontSize: 12, fontWeight: 600, color: '#fff', background: '#6366f1', border: 'none', borderRadius: 6, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1 }}
              >
                {busy ? "Please wait…" : mode === "login" ? "Log in & connect" : "Create account & connect"}
              </button>
            </div>
          )}

          {error && <div style={{ marginTop: 8, fontSize: 11, color: '#ef4444' }}>{error}</div>}
          <div style={{ marginTop: 10, fontSize: 10, color: '#9ca3af', textAlign: 'center' }}>
            Verify your Gmail account to start tracking.
          </div>
        </div>
      )}
    </div>
  )
}

export default IndexPopup
