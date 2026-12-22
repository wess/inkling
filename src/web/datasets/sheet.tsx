import { Eye, Table2 } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { can } from "../../auth/roles.ts"
import { type Column, sheetColumns } from "../../datasets/index.ts"
import { type ApiError, api, type ContentType } from "../api.ts"
import { useUnsavedWarning } from "../unsaved.ts"
import { Actions } from "./actions.tsx"
import { Grid } from "./grid.tsx"
import type { Workspace } from "./index.tsx"
import {
  canEdit,
  deleteRows,
  fillRows,
  fromEntry,
  loadRows,
  newRow,
  pasteRows,
  patch,
  type Row,
  visibleRows,
} from "./model.ts"
import { defaultView } from "./options.tsx"
import { type Destination, Places } from "./places.tsx"
import { Preview } from "./preview.tsx"
import { clear, type Selection, Toolbar } from "./toolbar.tsx"

const size = 50
export function Sheet({
  me,
  type,
  picker,
  edit,
  addColumns,
  places,
  openPage,
}: Workspace & { places: Destination[]; type: ContentType; addColumns?: () => void }) {
  const columns = useMemo(() => sheetColumns(type.fields), [type.fields])
  const [rows, setRows] = useState<Row[]>([])
  const [selection, setSelection] = useState<Selection>(clear)
  const [order, setOrder] = useState<string[] | null>(null)
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState("Loading rows…")
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [preview, setPreview] = useState(false)
  const [view, setView] = useState(() => defaultView(type))
  const [selected, setSelected] = useState<string[]>([])
  const write = can.writeContent(me.role)
  const publish = can.publishContent(me.role)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const loaded = await loadRows(type.name, controller.signal)
        if (!controller.signal.aborted) setRows(loaded)
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message)
      } finally {
        if (!controller.signal.aborted) setBusy("")
      }
    }
    void load()
    return () => controller.abort()
  }, [type.name])
  const pending = rows.filter(row => patch(row))
  const live = pending.filter(row => row.saved?.status === "published").length
  useUnsavedWarning(!!pending.length || (!!busy && rows.length > 0))
  const byId = new Map(rows.map(row => [row.id, row]))
  const visible = order ? order.flatMap(id => byId.get(id) ?? []) : rows
  const offset = page * size
  const current = visible.slice(offset, offset + size)
  const drafts = current.filter(row => row.saved?.status === "draft").map(row => row.id)
  const chosen = selected.flatMap(id => byId.get(id) ?? [])
  const toPublish = chosen.filter(row => row.saved?.status === "draft")
  const editable = chosen.length ? visible.filter(row => canEdit(row, me)) : []
  // Keep the active cell in place while typing in a filtered or sorted column.
  function apply(next: Selection) {
    setSelection(next)
    setOrder(next === clear ? null : visibleRows(rows, columns, next.query, next.filters, next.sort).map(row => row.id))
    setPage(0)
    setSelected([])
  }
  function change(row: Row) {
    setRows(rows.map(r => (r.id === row.id ? row : r)))
    setMessage("")
  }
  function add() {
    apply(clear)
    setRows([...rows, newRow(type)])
    setPage(Math.floor(rows.length / size))
    requestAnimationFrame(() =>
      document.querySelector<HTMLInputElement>(".sheetgrid tbody tr:last-child td:nth-child(2) input")?.focus(),
    )
  }
  function paste(text: string, row: Row, column: number) {
    try {
      const changes = pasteRows(text, row, column, visible, columns, type, me)
      if (
        changes.length > 1 &&
        changes.some(item => item.saved) &&
        !confirm(`Paste over ${changes.filter(item => item.saved).length} existing rows? Review before saving.`)
      )
        return
      const replacements = new Map(changes.map(item => [item.id, item]))
      const extra = changes.filter(item => !byId.has(item.id))
      setRows([...rows.map(r => replacements.get(r.id) ?? r), ...extra])
      if (order) setOrder([...order, ...extra.map(r => r.id)])
      setError("")
      setMessage(`Pasted ${changes.length} rows. Review before saving.`)
    } catch (err) {
      setError((err as Error).message)
    }
  }
  function fill(field: Column, value: unknown) {
    setRows(fillRows(rows, selected, me, field, value))
    setError("")
    setMessage(`Updated ${field.label} in ${chosen.length} selected rows. Review before saving.`)
  }
  async function remove(work: Row[]) {
    const saved = work.filter(row => row.saved)
    const published = saved.filter(row => row.saved?.status === "published").length
    const unsaved = work.filter(row => patch(row)).length
    const prompt = [
      work.length === 1 ? `Delete “${work[0].title || "Untitled row"}”?` : `Delete ${work.length} selected rows?`,
      saved.length && "Saved rows move to Trash immediately.",
      published && `This removes ${published} published ${published === 1 ? "row" : "rows"} from the website.`,
      unsaved && "Unsaved changes to these rows will be lost.",
    ]
      .filter(Boolean)
      .join(" ")
    if ((saved.length || work.some(row => row.title || Object.keys(row.data).length)) && !confirm(prompt)) return
    setError("")
    setMessage("")
    const { removed, errors } = await deleteRows(work, setBusy)
    const remaining = visible.filter(row => !removed.has(row.id))
    setRows(rows.filter(row => !removed.has(row.id)))
    if (order) setOrder(remaining.map(row => row.id))
    setPage(Math.min(page, Math.max(0, Math.ceil(remaining.length / size) - 1)))
    setSelected(selected.filter(id => !removed.has(id)))
    setBusy("")
    if (errors.length) setError(`${work.length - removed.size} could not be deleted. ${errors[0]}`)
    if (removed.size) setMessage(`Deleted ${removed.size} ${removed.size === 1 ? "row" : "rows"}.`)
  }
  async function save(publishing = false) {
    const work = publishing ? toPublish : pending
    if (publishing && !confirm(`Publish ${work.length} selected drafts to the website?`)) return
    if (
      !publishing &&
      live &&
      !confirm(`Saving will change ${live} published ${live === 1 ? "row" : "rows"} on the website. Continue?`)
    )
      return
    setMessage("")
    setError("")
    const updated = [...rows]
    let count = 0
    let lastOrder = rows.reduce((max, row) => Math.max(max, row.saved?.sortOrder ?? 0), 0)
    try {
      for (const row of work) {
        setBusy(`${publishing ? "Publishing" : "Saving"} ${count + 1} of ${work.length}…`)
        const input = patch(row) ?? {}
        const saved = publishing
          ? await api.publishEntry(row.id)
          : row.saved
            ? await api.updateEntry(row.id, input)
            : await api.createEntry(type.name, { ...input, sortOrder: ++lastOrder })
        updated[rows.indexOf(row)] = fromEntry(saved)
        count++
      }
      if (order) {
        const next = visibleRows(updated, columns, selection.query, selection.filters, selection.sort)
        setOrder(next.map(row => row.id))
        setPage(Math.min(page, Math.max(0, Math.ceil(next.length / size) - 1)))
      }
      setMessage(`${publishing ? "Published" : "Saved"} ${count} ${count === 1 ? "row" : "rows"}.`)
    } catch (err) {
      const failed = work[count]
      const index = rows.indexOf(failed)
      const fields = ((err as ApiError).details as { fields?: { key: string; message: string }[] })?.fields
      setError(
        `Stopped at row ${index + 1} (${failed.title}). ${fields?.map(f => `${columns.find(c => c.key === f.key)?.label ?? f.key} ${f.message}`).join(", ") || (err as Error).message} ${count} completed. Remaining changes are still here.`,
      )
      apply(clear)
      setPage(Math.floor(index / size))
    } finally {
      setRows(updated)
      setSelected([])
      setBusy("")
    }
  }
  const blank = pending.some(row => !row.title.trim())
  return (
    <>
      <div className="wrap sheethead">
        <h1>{type.pluralLabel}</h1>
        <div className="rowend">
          <button type="button" className="btn" disabled={!!busy} onClick={() => setPreview(!preview)}>
            {preview ? (
              <>
                <Table2 size={14} />
                Spreadsheet
              </>
            ) : (
              <>
                <Eye size={14} />
                {places.some(place => place.field) ? "Use on a page" : "View & filters"}
              </>
            )}
          </button>
          {write && (
            <button
              type="button"
              className="btn primary"
              disabled={!!busy || !pending.length || blank}
              onClick={() => save()}
            >
              Save rows{pending.length ? ` (${pending.length})` : ""}
            </button>
          )}
        </div>
      </div>
      {!busy && (places.length > 0 || preview) && (
        <Places
          {...{ places, view, preview, openPage }}
          name={type.pluralLabel}
          disabled={!!busy || pending.length > 0}
        />
      )}
      {write && !preview && (
        <p className="dim2">
          {blank
            ? "Enter a title for each new row. Paste cells from a spreadsheet to fill several rows at once."
            : live
              ? `Saving changes ${live} published ${live === 1 ? "row" : "rows"} on the website. New rows start as drafts.`
              : columns.some(field => field.type === "media" || field.type === "gallery")
                ? "Click the picture beside a title to add or change it. New rows start as drafts."
                : "Paste cells from a spreadsheet or edit a row. New rows start as drafts."}
        </p>
      )}
      {error && (
        <p className="note err" role="alert">
          {error}
        </p>
      )}
      {(busy || message) && <p role="status">{busy || message}</p>}
      {preview ? (
        <Preview {...{ type, rows, view }} change={setView} />
      ) : (
        <fieldset className="card sheet" disabled={!!busy}>
          <Toolbar
            {...{ rows, columns, selection, apply }}
            add={write ? add : undefined}
            addColumns={pending.length ? undefined : addColumns}
          />
          {chosen.length > 0 && (
            <Actions
              {...{ columns, picker, fill }}
              count={chosen.length}
              total={editable.length}
              selectAll={() => setSelected(editable.map(row => row.id))}
              clear={() => setSelected([])}
              remove={() => remove(chosen)}
              drafts={publish && !pending.length ? toPublish.length : 0}
              publish={() => save(true)}
            />
          )}
          <Grid
            {...{ picker, me, offset, columns, change, paste, selected, setSelected }}
            rows={current}
            sort={selection.sort}
            order={key =>
              apply({
                ...selection,
                sort: { key, descending: selection.sort?.key === key && !selection.sort.descending },
              })
            }
            edit={id => edit(type.name, id)}
            remove={row => remove([row])}
            advance={() => {
              if (offset + current.length >= visible.length) return add()
              setPage(page + 1)
              setSelected([])
              requestAnimationFrame(() =>
                document
                  .querySelector<HTMLInputElement>(".sheetgrid tbody tr:first-child td:nth-child(2) input")
                  ?.focus(),
              )
            }}
          />
          {!busy && !visible.length && (
            <p className="cardbody">
              {rows.length
                ? "No matching rows. Reset your search and filters."
                : write
                  ? "Add a row to start your spreadsheet."
                  : "No rows yet."}
            </p>
          )}
          <div className="pager wrap">
            {visible.length ? `${offset + 1}–${offset + current.length} of ${visible.length}` : "0 rows"}
            {publish && !pending.length && !chosen.length && drafts.length > 0 && (
              <button type="button" className="btn sm" onClick={() => setSelected(drafts)}>
                Select page drafts
              </button>
            )}
            {visible.length > size && (
              <div className="rowend">
                <button
                  type="button"
                  className="btn sm"
                  disabled={!page}
                  onClick={() => {
                    setPage(page - 1)
                    setSelected([])
                  }}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn sm"
                  disabled={offset + size >= visible.length}
                  onClick={() => {
                    setPage(page + 1)
                    setSelected([])
                  }}
                >
                  Next
                </button>
              </div>
            )}
          </div>
        </fieldset>
      )}
    </>
  )
}
