'use client'

import * as React from 'react'

import {
  BACKGROUND_COOKIE,
  CELEBRATIONS_COOKIE,
  DEFAULT_PREFERENCES,
  PRIVACY_COOKIE,
  type DevicePreferences,
} from './preferences'

type PrivacyContextValue = DevicePreferences & {
  set(key: keyof DevicePreferences, value: boolean): void
}

const PrivacyContext = React.createContext<PrivacyContextValue>({
  ...DEFAULT_PREFERENCES,
  set: () => {},
})

const COOKIE: Record<keyof DevicePreferences, string> = {
  hidden: PRIVACY_COOKIE,
  hideOnBackground: BACKGROUND_COOKIE,
  celebrations: CELEBRATIONS_COOKIE,
}

export const usePrivacy = () => React.useContext(PrivacyContext)

export function PrivacyProvider({
  initial = DEFAULT_PREFERENCES,
  children,
}: {
  initial?: DevicePreferences
  children: React.ReactNode
}) {
  const [preferences, setPreferences] = React.useState(initial)
  const set = React.useCallback((key: keyof DevicePreferences, value: boolean) => {
    document.cookie = `${COOKIE[key]}=${value ? 1 : 0}; path=/; max-age=31536000; samesite=lax`
    setPreferences((current) => ({ ...current, [key]: value }))
  }, [])

  // No <html> para alcançar os sheets, que vivem em portal.
  React.useEffect(() => {
    document.documentElement.toggleAttribute('data-privacy', preferences.hidden)
  }, [preferences.hidden])

  // Máscara do alternador de apps (melhor esforço). Atributo direto no DOM: o iOS tira o
  // instantâneo antes de o React renderizar de novo.
  React.useEffect(() => {
    if (!preferences.hideOnBackground) return
    const root = document.documentElement
    const cover = () => root.setAttribute('data-masked', '')
    const reveal = () => root.removeAttribute('data-masked')
    const onVisibility = () => (document.visibilityState === 'hidden' ? cover() : reveal())
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', cover)
    window.addEventListener('pageshow', reveal)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', cover)
      window.removeEventListener('pageshow', reveal)
      reveal()
    }
  }, [preferences.hideOnBackground])

  const value = React.useMemo(() => ({ ...preferences, set }), [preferences, set])
  return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>
}
