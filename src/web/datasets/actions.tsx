import { Pencil, Trash2, X } from "lucide-react"
import { useState } from "react"
import type { Column } from "../../datasets/index.ts"
import { Cell, type Picker } from "./grid.tsx"

type Props = {
  count: number
  columns: Column[]
  picker: Picker
  total: number
  selectAll: () => void
  clear: () => void
  fill: (field: Column, value: unknown) => void
  remove: () => void
  drafts: number
  publish: () => void
}

export function Actions({ count, columns, picker, total, selectAll, clear, fill, remove, drafts, publish }: Props) {
  const [editing, setEditing] = useState(false)
  const [key, setKey] = useState("")
  const [value, setValue] = useState<unknown>()
  const field = columns.find(column => column.key === key)
  const empty = value === undefined || value === null || value === ""
  function close() {
    setEditing(false)
    setKey("")
    setValue(undefined)
  }
  return (
    <div className="wrap sheetactions">
      <strong>{count} selected</strong>
      {editing ? (
        <>
          <select
            aria-label="Column to edit"
            value={key}
            onChange={e => {
              setKey(e.target.value)
              setValue(undefined)
            }}
          >
            <option value="" disabled>
              Choose column
            </option>
            {columns.map(column => (
              <option key={column.key} value={column.key}>
                {column.label}
              </option>
            ))}
          </select>
          {field && (
            <>
              {field.type === "boolean" ? (
                <select
                  aria-label="New value"
                  value={String(value ?? "")}
                  onChange={e => setValue(e.target.value === "true")}
                >
                  <option value="" disabled>
                    Choose value
                  </option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              ) : (
                <Cell key={key} {...{ field, picker, value }} label="New value" update={setValue} />
              )}
              <button
                type="button"
                className="btn primary sm"
                disabled={empty || (key === "$title" && !String(value).trim())}
                onClick={() => {
                  fill(field, value)
                  close()
                }}
              >
                Apply to {count}
              </button>
              {key !== "$title" && field.type !== "boolean" && (
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    fill(field, field.type === "media" ? null : field.type === "gallery" ? [] : "")
                    close()
                  }}
                >
                  Clear cells
                </button>
              )}
            </>
          )}
          <button type="button" className="btn ghost sm" onClick={close}>
            Cancel
          </button>
        </>
      ) : (
        <>
          {total > count && (
            <button type="button" className="btn ghost sm" onClick={selectAll}>
              Select all {total} editable rows
            </button>
          )}
          <button type="button" className="btn sm" onClick={() => setEditing(true)}>
            <Pencil size={13} />
            Bulk edit
          </button>
          {drafts > 0 && (
            <button type="button" className="btn sm" onClick={publish}>
              Publish selected drafts ({drafts})
            </button>
          )}
          <button type="button" className="btn danger sm" onClick={remove}>
            <Trash2 size={13} />
            Delete rows
          </button>
          <button type="button" className="btn ghost sm rowend" onClick={clear}>
            <X size={13} />
            Clear selection
          </button>
        </>
      )}
    </div>
  )
}
