import { useEffect, useRef } from './react-shim.js'

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled])', 'select:not([disabled])',
  'textarea:not([disabled])', '[contenteditable="true"]', '[tabindex]:not([tabindex="-1"])',
].join(',')

/**
 * Minimal dialog focus management: remember the trigger, move focus inside,
 * keep Tab within the top dialog, and restore focus when the dialog closes.
 * A suspended trap stops handling Tab without releasing the remembered focus
 * (used when a confirmation dialog opens above a drawer).
 */
export function useFocusTrap(containerRef, { active = true, suspended = false, initialFocusRef = null } = {}) {
  const previousRef = useRef(null)
  const suspendedRef = useRef(suspended)
  const initialRef = useRef(initialFocusRef)
  suspendedRef.current = suspended
  initialRef.current = initialFocusRef

  useEffect(() => {
    if (!active || typeof document === 'undefined') return undefined
    previousRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusTimer = window.setTimeout(() => {
      const root = containerRef.current
      if (root === null) return
      const target = initialRef.current?.current
        ?? root.querySelector('[data-kb-autofocus]')
        ?? root
      try { target.focus?.({ preventScroll: true }) } catch { /* focus is best-effort */ }
    }, 0)

    const onKey = (event) => {
      if (suspendedRef.current || event.key !== 'Tab') return
      const root = containerRef.current
      if (root === null) return
      const items = [...root.querySelectorAll(FOCUSABLE)].filter(element =>
        !element.hasAttribute('disabled')
        && element.getAttribute('aria-hidden') !== 'true'
        && element.getClientRects().length > 0)
      if (items.length === 0) {
        event.preventDefault()
        try { root.focus?.({ preventScroll: true }) } catch { /* no focusable fallback */ }
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const current = document.activeElement
      if (current === root) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
        return
      }
      if (event.shiftKey) {
        if (current === first || !root.contains(current)) {
          event.preventDefault()
          last.focus()
        }
      } else if (current === last || !root.contains(current)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKey, true)
    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('keydown', onKey, true)
      const previous = previousRef.current
      previousRef.current = null
      if (previous !== null && previous.isConnected && typeof previous.focus === 'function') {
        try { previous.focus({ preventScroll: true }) } catch { /* trigger may be gone */ }
      }
    }
  }, [active])
}
