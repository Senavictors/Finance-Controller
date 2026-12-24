/** Cookies de preferência do dispositivo (lidos no servidor para não piscar valores). */
export const PRIVACY_COOKIE = 'fc-privacy'
export const BACKGROUND_COOKIE = 'fc-privacy-bg'
export const CELEBRATIONS_COOKIE = 'fc-celebrations'

export type DevicePreferences = {
  hidden: boolean
  hideOnBackground: boolean
  celebrations: boolean
}

export const DEFAULT_PREFERENCES: DevicePreferences = {
  hidden: false,
  hideOnBackground: true,
  celebrations: true,
}

export function readPreferences(get: (name: string) => string | undefined): DevicePreferences {
  return {
    hidden: get(PRIVACY_COOKIE) === '1',
    hideOnBackground: get(BACKGROUND_COOKIE) !== '0',
    celebrations: get(CELEBRATIONS_COOKIE) !== '0',
  }
}
