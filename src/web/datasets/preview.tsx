import { useEffect, useState } from "react"
import { bindDataset } from "../../datasets/bind.ts"
import type { DatasetView } from "../../datasets/index.ts"
import { Dataset } from "../../datasets/view.tsx"
import { api, type ContentType, type Media } from "../api.ts"
import type { Row } from "./model.ts"
import { ViewOptions } from "./options.tsx"
import "../../datasets/datasets.css"

function attach(node: HTMLDivElement | null) {
  const section = node?.querySelector<HTMLElement>(".inkdataset")
  if (section) return bindDataset(section)
}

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
  const [media, setMedia] = useState(new Map<string, Media>())
  const [failure, setFailure] = useState("")
  const images = type.fields.filter(f => f.type === "media" && view.columns.includes(f.key))
  const ids = [
    ...new Set(
      rows
        .flatMap(row => images.map(f => row.data[f.key]))
        .filter((id): id is string => typeof id === "string" && !!id),
    ),
  ].join(",")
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
  const records = images.length
    ? rows.map(row => {
        const data = { ...row.data }
        for (const f of images) data[f.key] = media.get(String(data[f.key]))
        return { ...row, data }
      })
    : rows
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
        <p className="dim2">
          Choose this sheet in a page’s Dataset view field, or copy this setup into your site template.
        </p>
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
      </div>
      <div className="card cardbody stack" key={snippet + rows.map(row => row.id).join(",")} ref={attach}>
        <p className="dim2">Preview includes drafts and unsaved edits. Only published rows appear on the website.</p>
        {failure && <p role="alert">{failure}</p>}
        <Dataset view={view} label={type.pluralLabel} fields={type.fields} rows={records} />
      </div>
    </div>
  )
}
