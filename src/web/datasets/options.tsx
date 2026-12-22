import { useEffect, useState } from "react"
import { type DatasetView, isImage, isView, sheetColumns, validColumns, viewColumns } from "../../datasets/index.ts"
import { api, type ContentType } from "../api.ts"

export function defaultView(type: ContentType): DatasetView {
  const fields = sheetColumns(type.fields).slice(1)
  const images = fields.filter(field => isImage(field.type))
  const details = fields.filter(field => !isImage(field.type))
  const brief = details.filter(field => !["textarea", "url"].includes(field.type) && !/slug$/i.test(field.key))
  return {
    source: type.name,
    columns: [...images, ...(images.length ? brief : details).slice(0, 3)].slice(0, 100).map(field => field.key),
    ...(images.length ? { layout: "cards" } : {}),
  }
}

const toggle = (keys: string[], key: string) => (keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key])

export function ViewOptions({
  type,
  view,
  change,
}: {
  type: ContentType
  view: DatasetView
  change: (view: DatasetView) => void
}) {
  const fields = sheetColumns(type.fields).slice(1)
  const filters = view.filters ?? []
  const sortable = viewColumns(view, type.fields).filter(field => !isImage(field.type))
  return (
    <div className="stack viewoptions">
      <label>
        Layout
        <select
          aria-label="Layout"
          value={view.layout ?? "table"}
          onChange={e => change({ ...view, layout: e.target.value === "cards" ? "cards" : "table" })}
        >
          <option value="table">Table</option>
          <option value="cards">Cards</option>
        </select>
      </label>
      <div className="row">
        <label>
          Sort by
          <select
            aria-label="Default sort"
            value={view.sort ?? "$title"}
            onChange={e => change({ ...view, sort: e.target.value })}
          >
            {sortable.map(field => (
              <option key={field.key} value={field.key}>
                {field.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Order
          <select
            aria-label="Default order"
            value={view.descending ? "desc" : "asc"}
            onChange={e => change({ ...view, descending: e.target.value === "desc" })}
          >
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
        </label>
      </div>
      <p className="dim2">Title is always shown. Visitors can search and sort the displayed columns.</p>
      {fields.length ? (
        <table>
          <thead>
            <tr>
              <th>Column</th>
              <th>Show</th>
              <th>Filter</th>
            </tr>
          </thead>
          <tbody>
            {fields.map(({ key, label, type }) => {
              const shown = view.columns.includes(key)
              return (
                <tr key={key}>
                  <td>{label}</td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Show ${label}`}
                      checked={shown}
                      onChange={() =>
                        change({
                          ...view,
                          columns: toggle(view.columns, key),
                          filters: filters.filter(k => k !== key),
                          sort: view.sort === key ? "$title" : view.sort,
                        })
                      }
                    />
                  </td>
                  <td>
                    {!isImage(type) && (
                      <input
                        type="checkbox"
                        aria-label={`Allow filtering by ${label}`}
                        checked={filters.includes(key)}
                        onChange={() =>
                          change({
                            ...view,
                            columns: shown ? view.columns : [...view.columns, key],
                            filters: toggle(filters, key),
                          })
                        }
                      />
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : null}
    </div>
  )
}

export function DatasetField({
  value,
  onChange,
  base,
}: {
  value: unknown
  onChange: (value: unknown) => void
  base: string
}) {
  const [types, setTypes] = useState<ContentType[]>([])
  const [error, setError] = useState("")
  useEffect(() => {
    async function load() {
      try {
        setTypes((await api.types()).filter(type => type.kind === "collection"))
      } catch (err) {
        setError((err as Error).message)
      }
    }
    void load()
  }, [])
  const view = isView(value) ? value : null
  const type = types.find(t => t.name === view?.source)
  return (
    <div className="stack">
      {error && <p role="alert">{error}</p>}
      <select
        aria-label="Dataset"
        value={view?.source ?? ""}
        onChange={e => {
          const source = types.find(t => t.name === e.target.value)
          onChange(source ? defaultView(source) : null)
        }}
      >
        <option value="">Choose a dataset…</option>
        {types.map(t => (
          <option key={t.name} value={t.name}>
            {t.pluralLabel}
          </option>
        ))}
      </select>
      {view && type && !validColumns(view, type.fields) && (
        <div className="note warn">
          The columns have changed.{" "}
          <button type="button" className="btn sm" onClick={() => onChange(defaultView(type))}>
            Reset view
          </button>
        </div>
      )}
      {view && type ? (
        <>
          <a href={`${base}/datasets/${type.name}`} target="_blank" rel="noreferrer">
            Open {type.pluralLabel} spreadsheet in a new tab
          </a>
          <ViewOptions type={type} view={view} change={onChange} />
        </>
      ) : (
        <small>Choose the spreadsheet to show here. Only published rows appear on the website.</small>
      )}
    </div>
  )
}
