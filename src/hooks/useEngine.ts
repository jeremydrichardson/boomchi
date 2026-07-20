import { useCallback, useRef, useSyncExternalStore } from 'react'
import { engine } from '../audio/engine'

export function useEngine() {
  const version = useSyncExternalStore(
    (cb) => engine.subscribe(cb),
    () => engine.version,
    () => engine.version,
  )
  // Keep stable reference while forcing re-render via version read
  const eng = useRef(engine)
  void version
  return eng.current
}

export function useEngineCallback<Args extends unknown[]>(
  fn: (...args: Args) => void,
) {
  return useCallback((...args: Args) => fn(...args), [fn])
}
