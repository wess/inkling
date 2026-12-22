import { type Column, cellText, compare, type RecordRow } from "../../datasets/index.ts"
import { api, type ContentType, type Entry, type Identity } from "../api.ts"

export type Row = RecordRow & { saved?: Entry }
export type Sort = { key: string; descending: boolean }
export type Filters = Record<string, string>

export const fromEntry = (saved: Entry): Row => ({ id: saved.id, saved, title: saved.title, data: saved.data })
export const newRow = (type: ContentType): Row => ({
  id: crypto.randomUUID(),
  title: "",
  data: Object.fromEntries(type.fields.filter(f => f.default !== undefined).map(f => [f.key, f.default])),
})
export const canEdit = (row: Row, me: Identity): boolean =>
  me.role !== "viewer" &&
  (me.role !== "author" ||
    !row.saved ||
    (row.saved.authorId === me.id && !["published", "scheduled"].includes(row.saved.status)))

export const changeCell = (row: Row, field: Column, value: unknown): Row =>
  field.key === "$title" ? { ...row, title: String(value) } : { ...row, data: { ...row.data, [field.key]: value } }

export const patch = (row: Row): Partial<Entry> | null => {
  const data = Object.fromEntries(Object.entries(row.data).filter(([key, value]) => value !== row.saved?.data[key]))
  const title = row.title === row.saved?.title ? row.title : row.title.trim()
  if (row.saved && title === row.saved.title && !Object.keys(data).length) return null
  return { ...(title !== row.saved?.title ? { title } : {}), data }
}

export const loadRows = async (source: string, signal: AbortSignal): Promise<Row[]> => {
  const rows: Row[] = []
  for (let page = 1; !signal.aborted; page++) {
    const result = await api.entries(source, { page, limit: 100, sort: "sort_order", order: "asc" })
    rows.push(...result.data.map(fromEntry))
    if (!result.data.length || rows.length >= result.meta.total) break
  }
  return rows
}

export const visibleRows = (rows: Row[], fields: Column[], query: string, filters: Filters, sort?: Sort): Row[] => {
  const q = query.trim().toLowerCase()
  const active = fields.filter(field => Object.hasOwn(filters, field.key) && filters[field.key])
  const result = rows.filter(
    row =>
      (!q || fields.some(field => cellText(row, field).toLowerCase().includes(q))) &&
      active.every(field => cellText(row, field) === filters[field.key]),
  )
  const field = fields.find(f => f.key === sort?.key)
  if (field && sort)
    result.sort((a, b) => compare(cellText(a, field), cellText(b, field), field.type === "number", sort.descending))
  return result
}

function parseCell(field: Column, text: string): unknown {
  const value = text.trim()
  if (field.type === "media") {
    if (value) throw new Error("Choose images from the media library.")
    return null
  }
  if (field.type === "boolean") {
    if (/^(yes|true|1)$/i.test(value)) return true
    if (/^(no|false|0|)$/i.test(value)) return false
    throw new Error(`Use Yes or No in ${field.label}.`)
  }
  if (field.type === "select" && value) {
    const option = field.options?.find(o => o.value === value || o.label === value)
    if (!option) throw new Error(`“${value}” isn't a choice for ${field.label}.`)
    return option.value
  }
  if (field.type === "number" && value && !Number.isFinite(Number(value)))
    throw new Error(`Check the number in ${field.label}.`)
  return text
}

// A long text cell copied from a spreadsheet may contain quoted tabs or line breaks.
function cells(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [],
    value = ""
  let quoted = false
  const input = text.replaceAll("\r\n", "\n").replace(/\n$/, "")
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (ch === '"' && quoted) {
      if (input[i + 1] === '"') {
        value += '"'
        i++
      } else quoted = false
    } else if (ch === '"' && !value) quoted = true
    else if (!quoted && (ch === "\t" || ch === "\n")) {
      row.push(value)
      value = ""
      if (ch === "\n") {
        rows.push(row)
        row = []
      }
    } else value += ch
  }
  if (quoted) throw new Error("Check the quotation marks in the pasted cells.")
  rows.push([...row, value])
  return rows
}

// A rectangular paste follows the visible order, including a user's current sort.
export function pasteRows(
  text: string,
  start: Row,
  first: number,
  visible: Row[],
  fields: Column[],
  type: ContentType,
  me: Identity,
): Row[] {
  const lines = cells(text)
  const offset = visible.indexOf(start)
  return lines.map((line, index) => {
    const row = visible[offset + index] ?? newRow(type)
    if (!canEdit(row, me)) throw new Error("The selection includes a read-only row.")
    return line.reduce((next, value, i) => {
      const field = fields[first + i]
      if (!field) throw new Error("Add more columns before pasting.")
      if (field.type === "media" && !value) return next
      return changeCell(next, field, parseCell(field, value))
    }, row)
  })
}
