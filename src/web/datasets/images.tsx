import { useEffect, useState } from "react"
import { type Column, isImage } from "../../datasets/index.ts"
import { api, type Media } from "../api.ts"
import type { Row } from "./model.ts"

export const imageIds = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((id): id is string => typeof id === "string" && !!id)
    : typeof value === "string" && value
      ? [value]
      : []
export function useImages(rows: Row[], columns: Column[]) {
  const [media, setMedia] = useState(new Map<string, Media>())
  const [failure, setFailure] = useState("")
  const images = columns.filter(field => isImage(field.type))
  const ids = [...new Set(rows.flatMap(row => images.flatMap(f => imageIds(row.data[f.key]))))].join(",")
  useEffect(() => {
    let active = true
    async function load() {
      setFailure("")
      if (!ids) return
      const pending = ids.split(",")
      const found = new Map<string, Media>()
      try {
        while (active && pending.length) {
          const result = await api.media({ ids: pending.splice(0, 100).join(","), limit: 100 })
          for (const item of result.data) found.set(item.id, item)
        }
        if (active) setMedia(found)
      } catch (error) {
        if (active) setFailure((error as Error).message)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [ids])
  return { media, failure }
}

export function Thumbnail({ item }: { item?: Media }) {
  if (!item) return null
  if (!item.mime.startsWith("image/")) return <span className="sheetfile">{item.filename}</span>
  return <img className="sheetimage" loading="lazy" src={item.url} alt={item.alt || item.filename} />
}
