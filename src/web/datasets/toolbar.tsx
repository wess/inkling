import { Plus, Search, X } from "lucide-react"
import { type Column, cellText, distinct, isImage } from "../../datasets/index.ts"
import type { Filters, Row, Sort } from "./model.ts"

export type Selection = { query: string; filters: Filters; sort?: Sort }
export const clear: Selection = { query: "", filters: {} }

export function Toolbar({
  rows,
  columns,
  selection,
  apply,
  add,
  addColumns,
}: {
  rows: Row[]
  columns: Column[]
  selection: Selection
  apply: (selection: Selection) => void
  add?: () => void
  addColumns?: () => void
}) {
  const { query, filters } = selection
  const available = columns.filter(f => !isImage(f.type) && !Object.hasOwn(filters, f.key))
  return (
    <div className="wrap sheetbar">
      <div className="search">
        <Search size={14} />
        <input
          type="search"
          placeholder="Search rows"
          aria-label="Search rows"
          value={query}
          onChange={e => apply({ ...selection, query: e.target.value })}
        />
      </div>
      {columns
        .filter(f => Object.hasOwn(filters, f.key))
        .map(field => (
          <div className="row" key={field.key}>
            <select
              aria-label={`Filter by ${field.label}`}
              value={filters[field.key]}
              onChange={e => apply({ ...selection, filters: { ...filters, [field.key]: e.target.value } })}
            >
              <option value="">All · {field.label}</option>
              {distinct(rows.map(row => cellText(row, field))).map(value => (
                <option value={value} key={value}>
                  {value}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label={`Remove ${field.label} filter`}
              className="btn ghost sm"
              onClick={() => {
                const next = { ...filters }
                delete next[field.key]
                apply({ ...selection, filters: next })
              }}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      {available.length > 0 && (
        <select
          aria-label="Add filter"
          value=""
          onChange={e => apply({ ...selection, filters: { ...filters, [e.target.value]: "" } })}
        >
          <option disabled value="">
            Add filter
          </option>
          {available.map(field => (
            <option key={field.key} value={field.key}>
              {field.label}
            </option>
          ))}
        </select>
      )}
      {(query || selection.sort || Object.keys(filters).length > 0) && (
        <button type="button" className="btn ghost" onClick={() => apply(clear)}>
          Reset
        </button>
      )}
      <div className="rowend">
        {addColumns && (
          <button type="button" className="btn" onClick={addColumns}>
            <Plus size={14} />
            Add column
          </button>
        )}
        {add && (
          <button type="button" className="btn" onClick={add}>
            <Plus size={14} />
            Add row
          </button>
        )}
      </div>
    </div>
  )
}
