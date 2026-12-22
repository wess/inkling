import { ArrowUp, LayoutGrid } from "lucide-react"

export type Site = { title: string; admin: string }

export function SitePicker({ sites, name, open }: { sites: Site[]; name: string; open: () => void }) {
  return (
    <section className="stack">
      <h1>Choose a site</h1>
      <p className="dim2">Each site keeps its own sign-in. You may need to sign in when you switch.</p>
      <div className="sitechoices">
        <button type="button" onClick={open}>
          <LayoutGrid aria-hidden="true" />
          <strong>{name}</strong>
          <span>{location.hostname}</span>
          <b>Continue here</b>
        </button>
        {sites.map(({ title, admin }) => {
          const url = new URL(admin)
          url.pathname = `${url.pathname.replace(/\/$/, "")}/home`
          return (
            <a href={url.href} key={admin} referrerPolicy="no-referrer">
              <ArrowUp style={{ transform: "rotate(45deg)" }} aria-hidden="true" />
              <strong>{title}</strong>
              <span>{url.hostname}</span>
              <b>Open site</b>
            </a>
          )
        })}
      </div>
    </section>
  )
}
