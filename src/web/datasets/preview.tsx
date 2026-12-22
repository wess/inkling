import { useEffect, useRef, useState } from "react"
import { bindDataset } from "../../datasets/bind.ts"
import { type DatasetView, isImage } from "../../datasets/index.ts"
import { datasetElement } from "../../datasets/view.ts"
import type { ContentType } from "../api.ts"
import { imageIds, useImages } from "./images.tsx"
import type { Row } from "./model.ts"
import { ViewOptions } from "./options.tsx"
import "../../datasets/datasets.css"

export function Preview({
  type,
  rows,
  view,
  change,
}: {
  type: ContentType
  rows: Row[]
  view: DatasetView
  change: (view: DatasetView) => void
}) {
  const [message, setMessage] = useState("")
  const { media, failure } = useImages(
    rows,
    type.fields.filter(field => view.columns.includes(field.key)),
  )
  const preview = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!preview.current) return
    const images = type.fields.filter(f => isImage(f.type) && view.columns.includes(f.key))
    const records = images.length
      ? rows.map(row => {
          const data = { ...row.data }
          for (const f of images) {
            const items = imageIds(data[f.key]).flatMap(id => media.get(id) ?? [])
            data[f.key] = f.type === "gallery" ? items : items[0]
          }
          return { ...row, data }
        })
      : rows
    const section = datasetElement(document, view, type.fields, records, type.pluralLabel)
    preview.current.replaceChildren(section)
    return bindDataset(section)
  }, [type, view, rows, media])
  const snippet = `await cms.renderDataset(${JSON.stringify(view)})`
  return (
    <div className="sheetpreview">
      <div className="card cardbody stack">
        <h2>View settings</h2>
        <ViewOptions
          type={type}
          view={view}
          change={next => {
            change(next)
            setMessage("")
          }}
        />
        <details>
          <summary>For developers</summary>
          <textarea aria-label="Template code" readOnly value={snippet} onFocus={e => e.target.select()} />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(snippet)
                setMessage("Copied")
              } catch {
                setMessage("Select and copy the code above.")
              }
            }}
          >
            {message || "Copy template code"}
          </button>
        </details>
      </div>
      <div className="card cardbody stack">
        <p className="dim2">Preview includes drafts and unsaved edits. Only published rows appear on the website.</p>
        {failure && <p role="alert">{failure}</p>}
        <div ref={preview} />
      </div>
    </div>
  )
}
