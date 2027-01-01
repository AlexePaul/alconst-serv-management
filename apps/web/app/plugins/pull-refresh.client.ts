/**
 * Trage în jos pentru actualizare, pe ecranele tactile. Aplicația instalată nu are buton de
 * reîncărcare, iar gestul este cel pe care îl știe toată lumea din celelalte aplicații.
 */
const TRIGGER = 72
const MAX = 110

export default defineNuxtPlugin(() => {
  if (!window.matchMedia('(pointer: coarse)').matches) return

  const indicator = document.createElement('div')
  indicator.setAttribute('aria-hidden', 'true')
  indicator.className = 'pull-refresh'
  document.body.append(indicator)

  let start: { x: number, y: number } | null = null
  let distance = 0
  let refreshing = false

  function draw(value: number, animate: boolean) {
    indicator.style.transition = animate ? 'transform 200ms ease-out, opacity 200ms' : 'none'
    indicator.style.transform = `translate(-50%, ${value}px) rotate(${value * 3}deg)`
    indicator.style.opacity = String(Math.min(1, value / TRIGGER))
  }

  /** Zona care se derulează în pagină; ferestrele deschise sunt în afara #__nuxt. */
  function scroller(target: EventTarget | null): Element | null {
    return target instanceof Element ? target.closest('#__nuxt [data-slot="body"]') : null
  }

  document.addEventListener('touchstart', (event) => {
    const touch = event.touches[0]
    const body = scroller(event.target)
    start = !refreshing && touch && event.touches.length === 1 && body?.scrollTop === 0
      ? { x: touch.clientX, y: touch.clientY }
      : null
    distance = 0
  }, { passive: true })

  document.addEventListener('touchmove', (event) => {
    const touch = event.touches[0]
    if (!start || !touch) return
    const dx = Math.abs(touch.clientX - start.x)
    const dy = touch.clientY - start.y
    if (distance === 0 && (dy < 0 || dx > dy)) {
      if (dx > 10 || dy < -10) start = null
      return
    }
    distance = Math.min(MAX, Math.max(0, dy * 0.5))
    draw(distance, false)
  }, { passive: true })

  async function release() {
    if (!start) return
    start = null
    if (distance < TRIGGER) {
      draw(0, true)
      return
    }
    refreshing = true
    draw(TRIGGER, true)
    indicator.classList.add('is-refreshing')
    try {
      // Cel puțin o jumătate de secundă, ca actualizarea să fie vizibilă.
      await Promise.all([refreshNuxtData(), new Promise(resolve => setTimeout(resolve, 500))])
    } finally {
      refreshing = false
      indicator.classList.remove('is-refreshing')
      draw(0, true)
    }
  }
  document.addEventListener('touchend', release, { passive: true })
  document.addEventListener('touchcancel', () => {
    start = null
    if (!refreshing) draw(0, true)
  }, { passive: true })
})
