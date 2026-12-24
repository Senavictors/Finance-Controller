import * as React from 'react'

import { createDragTracker, isScrolledToTop } from './drag-tracker'
import { decideSheetRelease } from './sheet-release'
import { animateSpring, SPRINGS } from './spring'

/** Deslocamento (px) antes de decidir se o toque no corpo é arrasto ou rolagem. */
const SLOP_PX = 6
/** Nestes elementos o toque no corpo pertence ao controle, não à sheet. */
const NO_DRAG = 'input, textarea, select, [data-no-drag]'

type Tracker = ReturnType<typeof createDragTracker>

/**
 * Arrastar para fechar. Cabeçalho: Pointer Events (toque e mouse). Corpo: touch events, o
 * único jeito de impedir a rolagem do Safari depois de iniciada a decisão. Escreve só
 * `transform` (`--fc-sheet-dy`) e `opacity` do scrim, direto no DOM.
 */
export function useSheetDrag(open: boolean, onOpenChange: (open: boolean) => void) {
  const popupRef = React.useRef<HTMLDivElement>(null)
  const backdropRef = React.useRef<HTMLDivElement>(null)
  const header = React.useRef<{ pointerId: number; tracker: Tracker } | null>(null)
  const offset = React.useRef(0)
  const cancelSpring = React.useRef<() => void>(() => {})
  const latest = React.useRef({ open, onOpenChange })

  React.useLayoutEffect(() => {
    latest.current = { open, onOpenChange }
  })

  const paint = React.useCallback((y: number) => {
    const popup = popupRef.current
    if (!popup) return
    offset.current = y
    popup.style.setProperty('--fc-sheet-dy', `${y}px`)
    const height = popup.offsetHeight || 1
    backdropRef.current?.style.setProperty('opacity', String(1 - Math.max(0, y) / height))
  }, [])

  const setDragging = React.useCallback((dragging: boolean) => {
    for (const node of [popupRef.current, backdropRef.current]) {
      node?.toggleAttribute('data-dragging', dragging)
    }
  }, [])

  const begin = React.useCallback(() => {
    cancelSpring.current()
    setDragging(true)
  }, [setDragging])

  const settle = React.useCallback(() => {
    setDragging(false)
    backdropRef.current?.style.removeProperty('opacity')
  }, [setDragging])

  const snapBack = React.useCallback(
    (velocity: number) => {
      setDragging(true)
      cancelSpring.current = animateSpring({
        from: offset.current,
        to: 0,
        velocity: velocity * 1000,
        config: SPRINGS.snappy,
        onUpdate: paint,
        onDone: settle,
      })
    },
    [paint, setDragging, settle],
  )

  const finish = React.useCallback(
    (tracker: Tracker, time: number, cancelled: boolean) => {
      const { distance, velocity } = tracker.release(time)
      const height = popupRef.current?.offsetHeight ?? 0
      if (cancelled || decideSheetRelease({ distance, velocity, height }) === 'stay') {
        snapBack(cancelled ? 0 : velocity)
        return
      }
      // A saída é a transição CSS, que parte de onde o dedo soltou.
      settle()
      latest.current.onOpenChange(false)
      // Se quem controla recusou fechar, a sheet volta ao lugar.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (latest.current.open) snapBack(0)
        }),
      )
    },
    [settle, snapBack],
  )

  React.useEffect(() => {
    if (open) {
      // Reaberta antes de desmontar: descarta o deslocamento do arrasto anterior.
      popupRef.current?.style.removeProperty('--fc-sheet-dy')
      return
    }
    header.current = null
    cancelSpring.current()
    settle()
  }, [open, settle])

  const endHeader = (event: React.PointerEvent) => {
    const state = header.current
    if (!state || state.pointerId !== event.pointerId) return
    header.current = null
    finish(state.tracker, event.timeStamp, event.type !== 'pointerup')
  }

  const headerHandlers = {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return
      header.current = {
        pointerId: event.pointerId,
        tracker: createDragTracker(event.clientY, event.timeStamp),
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      begin()
    },
    onPointerMove: (event: React.PointerEvent) => {
      const state = header.current
      if (!state || state.pointerId !== event.pointerId) return
      paint(state.tracker.move(event.clientY, event.timeStamp))
    },
    onPointerUp: endHeader,
    onPointerCancel: endHeader,
    onLostPointerCapture: endHeader,
    // Não tira o foco do campo: o teclado do iOS continua aberto.
    onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
  }

  /** Ref do corpo rolável. */
  const bodyRef = React.useCallback(
    (body: HTMLDivElement | null) => {
      if (!body) return
      let start: { x: number; y: number; t: number; target: HTMLElement } | null = null
      let tracker: Tracker | null = null

      const onStart = (event: TouchEvent) => {
        const touch = event.touches[0]
        const target = event.target as HTMLElement
        start =
          event.touches.length === 1 && touch && !target.closest(NO_DRAG)
            ? { x: touch.clientX, y: touch.clientY, t: event.timeStamp, target }
            : null
      }
      const onMove = (event: TouchEvent) => {
        const touch = event.touches[0]
        if (!touch) return
        if (!tracker) {
          if (!start) return
          const dx = touch.clientX - start.x
          const dy = touch.clientY - start.y
          if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP_PX) return
          if (dy <= Math.abs(dx) || !isScrolledToTop(start.target, body)) {
            start = null
            return
          }
          tracker = createDragTracker(start.y, start.t)
          begin()
        }
        if (event.cancelable) event.preventDefault()
        paint(tracker.move(touch.clientY, event.timeStamp))
      }
      const onEnd = (event: TouchEvent) => {
        start = null
        if (!tracker) return
        const done = tracker
        tracker = null
        finish(done, event.timeStamp, event.type === 'touchcancel')
      }

      body.addEventListener('touchstart', onStart, { passive: true })
      body.addEventListener('touchmove', onMove, { passive: false })
      body.addEventListener('touchend', onEnd)
      body.addEventListener('touchcancel', onEnd)
      return () => {
        body.removeEventListener('touchstart', onStart)
        body.removeEventListener('touchmove', onMove)
        body.removeEventListener('touchend', onEnd)
        body.removeEventListener('touchcancel', onEnd)
      }
    },
    [begin, finish, paint],
  )

  return { popupRef, backdropRef, bodyRef, headerHandlers }
}
