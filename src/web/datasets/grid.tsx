import { ArrowDown, ArrowUp, ArrowUpDown, ExternalLink, Image, X } from "lucide-react"
import { type ReactNode, useState } from "react"
import { type Column, cellText } from "../../datasets/index.ts"
import type { Identity } from "../api.ts"
import { canEdit, changeCell, type Row, type Sort } from "./model.ts"

export type Picker = (props: {
  value: string | null
  onPick: (value: string | string[] | null) => void
  onClose: () => void
}) => ReactNode
type Props = {
  rows: Row[]
  offset: number
  columns: Column[]
  me: Identity
  sort?: Sort
  order: (key: string) => void
  change: (row: Row) => void
  paste: (text: string, row: Row, column: number) => void
  edit: (id: string) => void
  remove: (row: Row) => void
  picker: Picker
  selected: string[]
  setSelected: (ids: string[]) => void
  advance: () => void
}

export function Cell({
  field,
  value,
  label,
  update,
  picker,
}: {
  field: Column
  value: unknown
  label: string
  update: (value: unknown) => void
  picker: Picker
}) {
  const [picking, setPicking] = useState(false)
  if (field.type === "media")
    return (
      <>
        <button type="button" className="btn ghost sm" aria-label={label} onClick={() => setPicking(true)}>
          <Image size={14} />
          {value ? "Replace" : "Choose"}
        </button>
        {value ? (
          <button type="button" className="btn ghost sm" aria-label={`Clear ${label}`} onClick={() => update(null)}>
            <X size={13} />
          </button>
        ) : null}
        {picking &&
          picker({ value: typeof value === "string" ? value : null, onPick: update, onClose: () => setPicking(false) })}
      </>
    )
  if (field.type === "boolean")
    return <input type="checkbox" aria-label={label} checked={!!value} onChange={e => update(e.target.checked)} />
  if (field.type === "select")
    return (
      <select aria-label={label} value={String(value ?? "")} onChange={e => update(e.target.value)}>
        <option value="">—</option>
        {field.options?.map(o => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    )
  if (field.type === "textarea")
    return <textarea aria-label={label} rows={1} value={String(value ?? "")} onChange={e => update(e.target.value)} />
  return (
    <input
      aria-label={label}
      type={field.type === "url" ? "text" : field.type}
      step={field.type === "number" ? "any" : undefined}
      value={String(value ?? "")}
      onChange={e => update(e.target.value)}
    />
  )
}

export function Grid({
  rows,
  offset,
  columns,
  sort,
  order,
  me,
  change,
  paste,
  edit,
  remove,
  picker,
  advance,
  selected,
  setSelected,
}: Props) {
  const editable = rows.filter(row => canEdit(row, me)).map(row => row.id)
  const checked = new Set(selected)
  const count = editable.filter(id => checked.has(id)).length
  return (
    <div className="sheetgrid">
      <table>
        <thead>
          <tr>
            <th scope="col">
              {editable.length > 0 && (
                <input
                  type="checkbox"
                  aria-label="Select editable rows on this page"
                  title="Select editable rows on this page"
                  checked={count === editable.length}
                  ref={el => {
                    if (el) el.indeterminate = count > 0 && count < editable.length
                  }}
                  onChange={e => setSelected(e.target.checked ? editable : [])}
                />
              )}
              #
            </th>
            {columns.map(field => {
              const active = sort?.key === field.key
              const Icon = active ? (sort.descending ? ArrowDown : ArrowUp) : ArrowUpDown
              return (
                <th
                  scope="col"
                  key={field.key}
                  aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
                >
                  {field.type === "media" ? (
                    field.label
                  ) : (
                    <button type="button" onClick={() => order(field.key)}>
                      {field.label}
                      <Icon size={13} />
                    </button>
                  )}
                </th>
              )
            })}
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.id} className={checked.has(row.id) ? "picked" : undefined}>
              <td>
                {canEdit(row, me) && (
                  <input
                    type="checkbox"
                    aria-label={`Select ${row.title || `row ${offset + i + 1}`}`}
                    checked={checked.has(row.id)}
                    onChange={e =>
                      setSelected(e.target.checked ? [...selected, row.id] : selected.filter(id => id !== row.id))
                    }
                  />
                )}
                {row.saved ? (
                  <button
                    type="button"
                    title="Open entry"
                    aria-label={`Open ${row.title}`}
                    onClick={() => edit(row.id)}
                  >
                    {offset + i + 1}
                    <ExternalLink size={11} />
                  </button>
                ) : (
                  <button type="button" aria-label={`Remove row ${offset + i + 1}`} onClick={() => remove(row)}>
                    {offset + i + 1}
                    <X size={12} />
                  </button>
                )}
              </td>
              {columns.map((field, j) => (
                <td
                  key={field.key}
                  onPaste={e => {
                    const text = e.clipboardData.getData("text/plain")
                    if (!/[\t\n]/.test(text) || (field.type === "textarea" && !text.includes("\t"))) return
                    e.preventDefault()
                    paste(text, row, j)
                  }}
                  onKeyDown={e => {
                    if (e.key !== "Enter" || field.type === "textarea" || !(e.target instanceof HTMLInputElement))
                      return
                    e.preventDefault()
                    const next = e.currentTarget.parentElement?.nextElementSibling?.children[j + 1]
                    if (next) next.querySelector("input")?.focus()
                    else if (j === 0) advance()
                  }}
                >
                  {canEdit(row, me) ? (
                    <Cell
                      {...{ field, picker }}
                      value={field.key === "$title" ? row.title : row.data[field.key]}
                      update={value => change(changeCell(row, field, value))}
                      label={`${field.label}, row ${offset + i + 1}`}
                    />
                  ) : (
                    cellText(row, field)
                  )}
                </td>
              ))}
              <td>
                <span className={`pill ${row.saved?.status ?? "draft"}`}>{row.saved?.status ?? "New"}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
