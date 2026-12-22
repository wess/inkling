import { isFieldKey, isHandle } from "../ids/index.ts"

export type Column = {
  key: string
  type: string
  label: string
  options?: readonly { value: string; label: string }[]
}

export type DatasetView = {
  source: string
  columns: string[]
  filters?: string[]
  sort?: string
  descending?: boolean
  layout?: "table" | "cards"
}

export type RecordRow = { id: string; title: string; data: Record<string, unknown> }

export const titleColumn = { key: "$title", type: "text", label: "Title" }
const types = new Set(["text", "textarea", "number", "boolean", "date", "select", "url", "email", "media", "gallery"])
export const isImage = (type: string) => type === "media" || type === "gallery"
export const sheetColumns = (fields: readonly Column[]): Column[] => [
  titleColumn,
  ...fields.filter(field => types.has(field.type)),
]

const keys = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= 100 &&
  new Set(value).size === value.length &&
  value.every(key => typeof key === "string" && isFieldKey(key))

export const isView = (value: unknown): value is DatasetView => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return (
    Object.keys(v).every(key => ["source", "columns", "filters", "sort", "descending", "layout"].includes(key)) &&
    typeof v.source === "string" &&
    isHandle(v.source) &&
    keys(v.columns) &&
    (v.filters === undefined || (keys(v.filters) && v.filters.every(key => (v.columns as string[]).includes(key)))) &&
    (v.sort === undefined || v.sort === "$title" || (typeof v.sort === "string" && v.columns.includes(v.sort))) &&
    (v.descending === undefined || typeof v.descending === "boolean") &&
    (v.layout === undefined || v.layout === "table" || v.layout === "cards")
  )
}

export const viewColumns = (view: DatasetView, fields: readonly Column[]): Column[] => {
  const byKey = new Map(sheetColumns(fields).map(field => [field.key, field]))
  return [titleColumn, ...view.columns.flatMap(key => byKey.get(key) ?? [])]
}

export const validColumns = (view: DatasetView, fields: readonly Column[]): boolean => {
  const columns = viewColumns(view, fields)
  return (
    columns.length === view.columns.length + 1 &&
    columns.every(field => !isImage(field.type) || (view.sort !== field.key && !view.filters?.includes(field.key)))
  )
}

export const cellText = (row: RecordRow, field: Column): string => {
  if (field.key === "$title") return row.title
  const value = row.data[field.key]
  if (value == null || isImage(field.type)) return ""
  if (field.type === "boolean") return value ? "Yes" : "No"
  return field.options?.find(option => option.value === value)?.label ?? String(value)
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" })
export const compare = (a: string, b: string, numeric: boolean, descending: boolean): number => {
  if (!a || !b) return Number(!a) - Number(!b)
  return (descending ? -1 : 1) * (numeric ? Number(a) - Number(b) : collator.compare(a, b))
}

export const distinct = (values: string[]): string[] => [...new Set(values.filter(Boolean))].sort(collator.compare)
