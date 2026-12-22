import { Plus, X } from "lucide-react"
import { useState } from "react"
import { api, type ContentType, type Field } from "../api.ts"
import { keyFromLabel } from "../key.ts"
import { useUnsavedWarning } from "../unsaved.ts"

const column = () => ({ id: crypto.randomUUID(), label: "", type: "text" })
const kinds = {
  text: "Text",
  number: "Number",
  date: "Date",
  boolean: "Yes / No",
  url: "Link",
  media: "Image",
  gallery: "Image gallery",
  textarea: "Long text",
  email: "Email",
}

export function Columns({
  type,
  done,
  cancel,
}: {
  type?: ContentType
  done: (type: ContentType) => Promise<void>
  cancel: () => void
}) {
  const [name, setName] = useState("")
  const [columns, setColumns] = useState([column()])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const dirty = !!name || columns.some(c => !!c.label)
  useUnsavedWarning(dirty)
  async function save() {
    setBusy(true)
    setError("")
    try {
      const fields: Field[] = columns
        .filter(c => c.label.trim())
        .map(c => ({ key: keyFromLabel(c.label), label: c.label.trim(), type: c.type }))
      if (type && !fields.length) throw new Error("Name a column first.")
      if (type && JSON.stringify((await api.type(type.name)).fields) !== JSON.stringify(type.fields))
        throw new Error("The columns changed elsewhere. Reload before adding columns.")
      const result = type
        ? await api.updateType(type.name, { fields: [...type.fields, ...fields] })
        : await api.createType({ label: name.trim(), pluralLabel: name.trim(), kind: "collection", fields })
      delete document.body.dataset.unsaved
      await done(result)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="card cardbody stack sheetcolumns"
      onSubmit={e => {
        e.preventDefault()
        void save()
      }}
    >
      <h2>{type ? "Add columns" : "New dataset"}</h2>
      {!type && (
        <label>
          Dataset name
          <input type="text" required placeholder="Books" value={name} onChange={e => setName(e.target.value)} />
        </label>
      )}
      <p className="dim2">
        {type
          ? "New columns will also appear in the entry editor."
          : "Title is included. Type the other column names or paste your header row here."}
      </p>
      {columns.map((c, index) => (
        <div className="row" key={c.id}>
          <input
            type="text"
            aria-label={`Column ${index + 1} name`}
            value={c.label}
            placeholder="Column name"
            onPaste={e => {
              const text = e.clipboardData.getData("text/plain").trim()
              if (!text.includes("\t")) return
              e.preventDefault()
              const headers = text.split("\n")[0].split("\t")
              if (!type && !index && headers[0].trim().toLowerCase() === "title") headers.shift()
              setColumns(
                columns.flatMap(item => (item === c ? headers.map(label => ({ ...column(), label })) : [item])),
              )
            }}
            onChange={e => setColumns(columns.map(item => (item === c ? { ...c, label: e.target.value } : item)))}
          />
          <select
            aria-label={`Column ${index + 1} type`}
            value={c.type}
            onChange={e => setColumns(columns.map(item => (item === c ? { ...c, type: e.target.value } : item)))}
          >
            {Object.entries(kinds).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn ghost sm"
            aria-label={`Remove column ${index + 1}`}
            onClick={() => setColumns(columns.filter(item => item !== c))}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <div className="wrap">
        <button type="button" className="btn" onClick={() => setColumns([...columns, column()])}>
          <Plus size={14} /> Add column
        </button>
        <div className="rowend">
          <button type="button" className="btn" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || (!type && !name.trim())}>
            {type ? "Save columns" : "Create dataset"}
          </button>
        </div>
      </div>
      {error && (
        <p className="note err" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
