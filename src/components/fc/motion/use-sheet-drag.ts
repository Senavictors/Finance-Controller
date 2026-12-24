import * as React from 'react'

import { createDragTracker } from './drag-tracker'
import { decideSheetRelease } from './sheet-release'
import { animateSpring, SPRINGS } from './spring'

type Tracker = ReturnType<typeof createDragTracker>

/**
 * Arrastar para fechar, só pela alça e pelo cabeçalho (Pointer Events: toque e mouse); o
 * corpo pertence à rolagem e aos campos. `requestClose` devolve `false` quando o fechamento
 * foi recusado (formulário alterado) e a sheet volta com a mola. Escreve só `transform`
 * (`--fc-sheet-dy`) e `opacity` do scrim, direto no DOM.
 */
export function useSheetDrag(open: boolean, requestClose: () => boolean) {
  const popupRef = React.useRef<HTMLDivElement>(null)
  const backdropRef = React.useRef<HTMLDivElement>(null)
  const header = React.useRef<{ pointerId: number; tracker: Tracker } | null>(null)
  const offset = React.useRef(0)
  const cancelSpring = React.useRef<() => void>(() => {})
  const latest = React.useRef({ open, requestClose })

  React.useLayoutEffect(() => {
    latest.current = { open, requestClose }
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
      if (!latest.current.requestClose()) {
        snapBack(velocity)
        return
      }
      // A saída é a transição CSS, que parte de onde o dedo soltou.
      settle()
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

  return { popupRef, backdropRef, headerHandlers }
}
