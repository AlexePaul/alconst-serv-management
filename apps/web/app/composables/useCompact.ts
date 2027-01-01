/** Ecran de telefon sau tabletă: bara de navigare de jos este vizibilă (sub 1024px). */
export function useCompact() {
  return useState('ui:compact', () => {
    if (!import.meta.client) return false
    return window.matchMedia('(max-width: 1023px)').matches
  })
}
