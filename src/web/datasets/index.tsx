import { ChevronLeft, Plus, Table2 } from "lucide-react"
import { useMemo, useState } from "react"
import { can } from "../../auth/roles.ts"
import type { ContentType, Identity, VisualPage } from "../api.ts"
import { Columns } from "./columns.tsx"
import type { Picker } from "./grid.tsx"
import { destinations, type Placement } from "./places.tsx"
import { Sheet } from "./sheet.tsx"
import "./style.css"

export type Workspace = {
  me: Identity
  open: (name?: string) => void
  edit: (type: string, id: string) => void
  picker: Picker
  openPage: (type: string, id: string | null, placement: Placement) => void
}

export function Datasets({
  name,
  types,
  visualPages,
  refresh,
  ...workspace
}: Workspace & {
  name?: string
  types: ContentType[]
  visualPages: Record<string, VisualPage>
  refresh: () => Promise<void>
}) {
  const [adding, setAdding] = useState(false)
  const type = types.find(t => t.name === name && t.kind === "collection")
  const places = useMemo(() => (name ? destinations(types, visualPages, name) : []), [types, visualPages, name])
  const { open, me } = workspace
  const manage = can.manageTypes(me.role)
  return (
    <div className="stack sheets">
      <div className="wrap">
        {name ? (
          <button type="button" className="btn ghost sm" onClick={() => open()}>
            <ChevronLeft size={15} />
            Datasets
          </button>
        ) : (
          <h1>Datasets</h1>
        )}
        {!name && manage && !adding && (
          <button type="button" className="btn primary rowend" onClick={() => setAdding(true)}>
            <Plus size={15} />
            New dataset
          </button>
        )}
      </div>
      {adding ? (
        <Columns
          type={type}
          cancel={() => setAdding(false)}
          done={async result => {
            await refresh()
            setAdding(false)
            if (!type) open(result.name)
          }}
        />
      ) : type ? (
        <Sheet
          {...workspace}
          places={places}
          type={type}
          addColumns={manage && !type.ownerPlugin ? () => setAdding(true) : undefined}
        />
      ) : name ? (
        <p role="alert">This dataset is unavailable.</p>
      ) : (
        <>
          <p className="dim2">Open a collection as a spreadsheet. Each row is an entry you can use on your pages.</p>
          <div className="card sheetlist">
            {types
              .filter(t => t.kind === "collection")
              .map(t => (
                <button type="button" key={t.id} onClick={() => open(t.name)}>
                  <Table2 size={17} />
                  <strong>{t.pluralLabel}</strong>
                  <span className="dim2">
                    {["Title", ...t.fields.slice(0, 4).map(f => f.label)].join(", ")}
                    {t.fields.length > 4 ? "…" : ""}
                  </span>
                </button>
              ))}
            {!types.some(t => t.kind === "collection") && (
              <p className="cardbody">
                {manage
                  ? "Create a dataset to add your first rows."
                  : "An administrator can create your first dataset."}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
