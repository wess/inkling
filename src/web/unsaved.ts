import { useEffect } from "react"

export const useUnsavedWarning = (dirty: boolean): void => {
  useEffect(() => {
    document.body.dataset.unsaved = dirty ? "true" : "false"
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty) return
      event.preventDefault()
    }
    addEventListener("beforeunload", beforeUnload)
    return () => {
      delete document.body.dataset.unsaved
      removeEventListener("beforeunload", beforeUnload)
    }
  }, [dirty])
}
