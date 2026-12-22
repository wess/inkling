import {
  type Column,
  cellText,
  compare,
  type DatasetView,
  distinct,
  isImage,
  type RecordRow,
  titleColumn,
  viewColumns,
} from "./index.ts"

const safeUrl = (url: unknown): url is string =>
  typeof url === "string" && /^(https?:\/\/|\/[^/\\]|mailto:|#)/i.test(url)

// The host may have neither JSX nor browser globals. Use the same DOM operations
// with a server document and with Studio's preview document.
export function datasetElement(
  doc: Document,
  view: DatasetView,
  fields: readonly Column[],
  rows: readonly RecordRow[],
  label: string,
): HTMLElement {
  const element = (tag: string, attributes: Record<string, string> = {}, text?: string) => {
    const node = doc.createElement(tag)
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
    if (text !== undefined) node.textContent = text
    return node
  }
  const columns = viewColumns(view, fields)
  const sortable = columns.filter(field => !isImage(field.type))
  const sort = sortable.find(field => field.key === view.sort) ?? titleColumn
  const cards = view.layout === "cards"
  const ordered = [...rows].sort((a, b) =>
    compare(cellText(a, sort), cellText(b, sort), sort.type === "number", !!view.descending),
  )
  const root = element("section", { class: "inkdataset", "aria-label": label })
  const controls = element("div", { class: "inktools", hidden: "" })
  controls.append(element("input", { type: "search", "aria-label": `Search ${label}`, placeholder: `Search ${label}` }))
  const order = element("select", { "aria-label": "Sort by", "data-sort": "" })
  for (const field of sortable) {
    const option = element(
      "option",
      { value: field.key, "data-number": String(field.type === "number") },
      `Sort by ${field.label}`,
    )
    if (field.key === sort.key) option.setAttribute("selected", "")
    order.append(option)
    if (!view.filters?.includes(field.key)) continue
    const filter = element("select", { "data-filter": field.key, "aria-label": `Filter by ${field.label}` })
    filter.append(element("option", { value: "" }, `All · ${field.label}`))
    for (const value of distinct(rows.map(row => cellText(row, field))))
      filter.append(element("option", { value }, value))
    controls.append(filter)
  }
  controls.append(
    order,
    element(
      "button",
      {
        type: "button",
        "data-direction": "",
        "aria-label": "Descending order",
        "aria-pressed": String(!!view.descending),
      },
      view.descending ? "↓ Descending" : "↑ Ascending",
    ),
    element("button", { type: "button", "data-reset": "" }, "Reset"),
    element("output", {}, `${rows.length} of ${rows.length}`),
  )

  const scroll = element("div", { class: "inkscroll" })
  const list = element(cards ? "div" : "tbody", { "data-records": "" })
  if (cards) {
    list.className = "inkcards"
    scroll.append(list)
  } else {
    const table = element("table")
    const head = element("thead")
    const labels = element("tr")
    for (const field of columns) labels.append(element("th", { scope: "col" }, field.label))
    head.append(labels)
    table.append(head, list)
    scroll.append(table)
  }
  for (const row of ordered) {
    const item = element(cards ? "article" : "tr")
    for (const field of columns) {
      const text = cellText(row, field)
      const cell = element(cards ? "div" : "td")
      const column = { "data-column": field.key }
      if (isImage(field.type)) {
        const value = row.data[field.key]
        const images = Array.isArray(value) ? value : [value]
        cell.className = "inkimages"
        for (const image of images) {
          if (safeUrl(image?.url))
            cell.append(element("img", { loading: "lazy", src: image.url, alt: image.alt ?? "" }))
        }
      } else if (cards && field.key === "$title") cell.append(element("h3", column, text))
      else {
        if (cards && text) cell.append(element("span", {}, field.label))
        if (field.type === "url" && safeUrl(text)) cell.append(element("a", { ...column, href: text }, text))
        else if (text) cell.append(element("bdi", column, text))
      }
      item.append(cell)
    }
    list.append(item)
  }
  const empty = element("p", {}, rows.length ? "No matches. Try another search or reset the filters." : "No items yet.")
  if (rows.length) empty.setAttribute("hidden", "")
  root.append(controls, scroll, empty)
  return root
}
