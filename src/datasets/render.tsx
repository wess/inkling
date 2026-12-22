import type { Connection } from "@wess/atlas/db/query"
import { renderToStaticMarkup } from "react-dom/server"
// content
import { byName, present } from "../contenttypes/index.ts"
import { isView, type RecordRow } from "./index.ts"
import { Dataset } from "./view.tsx"

export async function renderDataset(
  db: Connection,
  handle: (req: Request) => Response | Promise<Response>,
  key: string | null,
  base: string,
  value: unknown,
  locale?: string,
): Promise<string> {
  if (!isView(value)) return ""
  if (!key) throw new Error("Set siteKeyName to render datasets")
  const source = await byName(db, value.source)
  if (source?.kind !== "collection") return ""
  const type = present(source)
  const rows: RecordRow[] = []
  const url = new URL(`http://localhost/content/${type.name}?limit=100&sort=id&order=asc`)
  if (locale) url.searchParams.set("locale", locale)
  for (let page = 1; ; page++) {
    url.searchParams.set("page", String(page))
    const response = await handle(new Request(url, { headers: { "x-api-key": key } }))
    if (!response.ok) throw new Error(`Dataset ${type.name} unavailable (${response.status})`)
    const result = (await response.json()) as { data: RecordRow[]; meta: { total: number } }
    rows.push(...result.data)
    if (!result.data.length || rows.length >= result.meta.total) break
  }
  const prefix = base === "/" ? "" : base
  return renderToStaticMarkup(
    <>
      <link rel="stylesheet" href={`${prefix}/datasets.css`} />
      <Dataset view={value} label={type.pluralLabel} fields={type.fields} rows={rows} />
      <script type="module" src={`${prefix}/datasets.js`} />
    </>,
  )
}
