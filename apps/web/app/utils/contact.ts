/** Linkul care pornește un apel; null dacă nu există un număr utilizabil. */
export function phoneHref(phone: string | null | undefined): string | null {
  const digits = phone?.replace(/[^\d+]/g, '') ?? ''
  return digits.length >= 3 ? `tel:${digits}` : null
}

/**
 * Linkul de navigare către o adresă. Pe Android, `geo:` lasă telefonul să deschidă aplicația
 * preferată (Waze, Google Maps); în rest se deschide Google Maps, direct pe traseu.
 */
export function directionsHref(address: string | null | undefined, android = false): string | null {
  const place = address?.trim()
  if (!place) return null
  const query = encodeURIComponent(place)
  return android ? `geo:0,0?q=${query}` : `https://www.google.com/maps/dir/?api=1&destination=${query}`
}
