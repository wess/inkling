import { ArrowRight, Link2 } from "lucide-react"
import { useEffect, useState } from "react"
import { type DatasetView, isView } from "../../datasets/index.ts"
import { api, type ContentType, type VisualPage } from "../api.ts"
import { loadRows, type Row } from "./model.ts"

export type Placement = {
  section?: string
  field?: string
  view?: DatasetView
  label: string
}

export type Destination = {
  page: ContentType
  section?: string
  label: string
  field?: string
}

export function destinations(types: ContentType[], pages: Record<string, VisualPage>, source: string) {
  const places: Destination[] = []
  for (const page of types) {
    const sections = pages[page.name]?.sections ?? []
    for (const section of sections) {
      if (section.collection?.type === source) places.push({ page, section: section.id, label: section.label })
    }
    for (const field of page.fields) {
      if (field.type !== "dataset") continue
      const section = sections.find(item => item.fields.includes(field.key))
      places.push({ page, section: section?.id, label: section?.label ?? field.label, field: field.key })
    }
  }
  return places.sort((a, b) => Number(a.page.kind !== "single") - Number(b.page.kind !== "single"))
}

type Props = {
  places: Destination[]
  view: DatasetView
  name: string
  preview: boolean
  disabled: boolean
  openPage: (type: string, id: string | null, placement: Placement) => void
}

export function Places({ places, view, name, preview, disabled, openPage }: Props) {
  const [target, setTarget] = useState<Destination>()
  const [entries, setEntries] = useState<Row[]>([])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [id, setId] = useState("")
  const [linked, setLinked] = useState<Destination[]>([])
  useEffect(() => {
    let active = true
    const singles = places.filter(p => p.field && p.page.kind === "single")
    const pages = [...new Set(singles.map(p => p.page.name))]
    async function check() {
      try {
        const current = new Map(
          await Promise.all(pages.map(async page => [page, (await api.entries(page, { limit: 1 })).data[0]] as const)),
        )
        if (active)
          setLinked(
            singles.filter(p => {
              const saved = current.get(p.page.name)?.data[p.field ?? ""]
              return isView(saved) && saved.source === view.source
            }),
          )
      } catch (err) {
        if (active) setError((err as Error).message)
      }
    }
    void check()
    return () => {
      active = false
    }
  }, [places, view.source])
  useEffect(() => {
    if (!target) return
    const controller = new AbortController()
    setBusy(true)
    setError("")
    setId("")
    setEntries([])
    loadRows(target.page.name, controller.signal)
      .then(rows => {
        if (controller.signal.aborted) return
        setEntries(rows)
        if (target.page.kind === "single") setId(rows[0]?.id ?? "")
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(err.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false)
      })
    return () => controller.abort()
  }, [target])
  const connected = places.filter(place => !place.field || linked.includes(place))
  const options = places.filter(place => place.field)
  const [placing, setPlacing] = useState(false)
  const current = entries.find(row => row.id === id)
  const existing = target?.field && current?.data[target.field]
  const pageLabel = (place: Destination) => `${place.page.label} › ${place.label}`
  async function choose(place: Destination, apply: boolean) {
    if (!apply && place.page.kind === "single") {
      setTarget(undefined)
      setError("")
      setBusy(true)
      try {
        const { data } = await api.entries(place.page.name, { limit: 1 })
        if (!data.length) throw new Error("This page hasn’t been created yet.")
        openPage(place.page.name, data[0].id, { section: place.section, label: name })
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setBusy(false)
      }
      return
    }
    setTarget(place)
    setPlacing(apply)
  }
  if (!preview && !connected.length && !error) return null
  return (
    <fieldset className="sheetplaces" disabled={disabled || (busy && !target)}>
      {connected.length > 0 && (
        <div className="wrap">
          <Link2 size={15} />
          <strong>Connected to</strong>
          {connected.map(place => (
            <button key={places.indexOf(place)} className="btn sm" type="button" onClick={() => choose(place, false)}>
              {pageLabel(place)} <ArrowRight size={13} />
            </button>
          ))}
        </div>
      )}
      {preview && options.length > 0 && (
        <div className="wrap">
          <strong>Use on a page</strong>
          <select
            aria-label="Page and section"
            value={placing && target ? places.indexOf(target) : ""}
            onChange={e => choose(places[Number(e.target.value)], true)}
          >
            <option value="" disabled>
              Choose a page and section…
            </option>
            {options.map(place => (
              <option key={places.indexOf(place)} value={places.indexOf(place)}>
                {pageLabel(place)}
                {place.section ? ` · ${place.page.fields.find(f => f.key === place.field)?.label}` : ""}
              </option>
            ))}
          </select>
        </div>
      )}
      {target && (!placing || preview) && (
        <div className="wrap">
          {!placing && <strong>{pageLabel(target)}</strong>}
          {busy
            ? "Finding pages…"
            : target.page.kind === "collection" &&
              (entries.length ? (
                <select aria-label="Choose an entry" value={id} onChange={e => setId(e.target.value)}>
                  <option value="" disabled>
                    Choose a {target.page.label.toLowerCase()}…
                  </option>
                  {entries.map(row => (
                    <option value={row.id} key={row.id}>
                      {row.title}
                    </option>
                  ))}
                </select>
              ) : (
                "No entries yet."
              ))}
          {placing && isView(existing) && <span>This will replace the current view. Review it before saving.</span>}
          <button
            className="btn primary sm"
            type="button"
            disabled={busy || !!error || (!id && (target.page.kind === "collection" || !placing))}
            onClick={() =>
              openPage(target.page.name, id || null, {
                section: target.section,
                label: name,
                ...(placing ? { field: target.field, view } : {}),
              })
            }
          >
            {placing ? "Review on page" : "Open section"}
          </button>
          <button
            className="btn ghost sm"
            type="button"
            onClick={() => {
              setTarget(undefined)
              setError("")
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {disabled && <span>Save your rows before opening a page.</span>}
      {error && <p role="alert">{error}</p>}
      {preview && !options.length && (
        <span>
          {connected.length
            ? "These sections use their own design. The sample below is only a preview."
            : "No page is set up for this dataset yet. Ask your site designer to add a place for it."}
        </span>
      )}
    </fieldset>
  )
}
