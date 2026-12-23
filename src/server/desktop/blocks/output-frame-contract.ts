export const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'cross-origin',
  'cache-control': 'no-store',
}

/** Credential-free bootstrap path served on the separate loopback block origin. */
export const OUTPUT_FRAME_BOOTSTRAP_PATH = '/__output-frame/v2/'

export const OUTPUT_FRAME_PERMISSIONS =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
