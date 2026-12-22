import { type Column, cellText, compare, type DatasetView, distinct, type RecordRow, viewColumns } from "./index.ts"

const safeUrl = (url: unknown): url is string =>
  typeof url === "string" && /^(https?:\/\/|\/[^/\\]|mailto:|#)/i.test(url)

const cell = (row: RecordRow, field: Column, text: string) => {
  const value = row.data[field.key]
  if (field.type === "media") {
    const image = value as { url?: string; alt?: string } | null
    return safeUrl(image?.url) ? <img loading="lazy" src={image.url} alt={image.alt ?? ""} /> : null
  }
  if (field.type === "url" && safeUrl(text)) return <a href={text}>{text}</a>
  return text
}

export const Dataset = ({
  view,
  fields,
  rows,
  label,
}: {
  view: DatasetView
  fields: readonly Column[]
  rows: readonly RecordRow[]
  label: string
}) => {
  const columns = viewColumns(view, fields)
  const sortable = columns.filter(field => field.type !== "media")
  const sort = sortable.find(field => field.key === view.sort) ?? columns[0]
  const cards = view.layout === "cards"
  const ordered = [...rows].sort((a, b) =>
    compare(cellText(a, sort), cellText(b, sort), sort.type === "number", !!view.descending),
  )
  return (
    <section className="inkdataset" aria-label={label}>
      <div className="inktools" hidden>
        <input aria-label={`Search ${label}`} type="search" placeholder={`Search ${label}`} />
        {sortable
          .filter(field => view.filters?.includes(field.key))
          .map(field => (
            <select key={field.key} aria-label={`Filter by ${field.label}`} data-filter={field.key}>
              <option value="">All · {field.label}</option>
              {distinct(rows.map(row => cellText(row, field))).map(value => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          ))}
        <select aria-label="Sort by" data-sort="" defaultValue={sort.key}>
          {sortable.map(field => (
            <option key={field.key} value={field.key} data-number={field.type === "number"}>
              Sort by {field.label}
            </option>
          ))}
        </select>
        <button type="button" data-direction="" aria-label="Descending order" aria-pressed={!!view.descending}>
          {view.descending ? "↓ Descending" : "↑ Ascending"}
        </button>
        <button type="button" data-reset="">
          Reset
        </button>
        <output>
          {rows.length} of {rows.length}
        </output>
      </div>
      <div className="inkscroll">
        {cards ? (
          <div className="inkcards" data-records="">
            {ordered.map(row => (
              <article key={row.id}>
                {columns.map(field => {
                  const text = cellText(row, field)
                  return (
                    <div key={field.key} data-column={field.key} data-value={text}>
                      {field.key === "$title" ? (
                        <h3>{text}</h3>
                      ) : (
                        <>
                          {text ? <span>{field.label}</span> : null}
                          {cell(row, field, text)}
                        </>
                      )}
                    </div>
                  )
                })}
              </article>
            ))}
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                {columns.map(field => (
                  <th scope="col" key={field.key}>
                    {field.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody data-records="">
              {ordered.map(row => (
                <tr key={row.id}>
                  {columns.map(field => {
                    const text = cellText(row, field)
                    return (
                      <td key={field.key} data-column={field.key} data-value={text}>
                        {cell(row, field, text)}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p hidden={rows.length > 0}>
        {rows.length ? "No matches. Try another search or reset the filters." : "No items yet."}
      </p>
    </section>
  )
}
