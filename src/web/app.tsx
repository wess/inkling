import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Blocks,
  Bold,
  Bot,
  CalendarDays,
  Check,
  ChevronLeft,
  CircleHelp,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Inbox,
  Italic,
  Key,
  LayoutGrid,
  Link,
  List,
  ListOrdered,
  ListTree,
  Lock,
  Maximize2,
  Megaphone,
  Menu as MenuIcon,
  Minimize2,
  Minus,
  Pencil,
  Plus,
  Quote,
  Redo2,
  RotateCcw,
  Search,
  Send,
  Settings,
  Shapes,
  SlidersHorizontal as Sliders,
  Sparkles,
  Table2,
  Trash2,
  Undo2,
  Upload,
  Users,
  Webhook as WebhookIcon,
  X,
} from "lucide-react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { createRoot } from "react-dom/client"
import type { PluginPage, PluginPageHandle, PluginPageHost } from "../plugins/define.ts"
import { AccountMenu } from "./account.tsx"
import type {
  AgentKey,
  AgentProposal,
  AgentSelection,
  AiCredential,
  AiProvider,
  AuditEvent,
  ContentType,
  Entry,
  Field,
  Identity,
  Invitation,
  Media,
  MenuItem,
  Plugin,
  PluginConnectionsPayload,
  PluginGuidePayload,
  PluginGuideStep,
  PluginPanel,
  PluginSetting,
  PluginStatsPayload,
  SocialAccount,
  SocialAppInput,
  SocialNetwork,
  SocialOverview,
  SocialPost,
  SocialPostInput,
  SocialSetting,
  Stats,
  Taxonomy,
  Term,
  VisualPage,
  Webhook,
} from "./api.ts"
import { api, clearToken, getToken, request, setToken } from "./api.ts"
import { BillingScreen, type ClientBilling } from "./billing.tsx"
import { Datasets } from "./datasets/index.tsx"
import { DatasetField } from "./datasets/options.tsx"
import type { Placement } from "./datasets/places.tsx"
import { useDraft } from "./draft/index.ts"
import { fieldGroups } from "./fieldgroups.ts"
import type { HelpId } from "./help.ts"
import { HELP, helpFor } from "./help.ts"
import { HelpContent, HelpScreen } from "./helpview.tsx"
import { type ElementAnchor, InkyWindow } from "./inky/window.tsx"
import {
  activityLabel,
  attach,
  decide,
  type InkyContext,
  newConversation,
  readInky,
  send as sendToInky,
  setDraft,
  useInky,
} from "./inkystore.ts"
import { AcceptInvite } from "./invite.tsx"
import { keyFromLabel } from "./key.ts"
import { websiteNavigation } from "./navigation.ts"
import type { AdminOptions } from "./options.ts"
import { type Site, SitePicker } from "./sites.tsx"
import { useUnsavedWarning } from "./unsaved.ts"
import { VisualEditor } from "./visual/index.tsx"
import { SharedScreen } from "./website/index.tsx"
import { MenuLink } from "./website/link.tsx"

// Single-file admin SPA, following the same convention as the rest of the
// stack: hooks only, no component classes, no router dependency. Routing is a
// small hash-free history reader — the admin has ~10 screens and a router
// library would be more surface than the thing it routes.

// utilities

const cx = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ")

const ROLE_RANK: Record<string, number> = { viewer: 0, author: 1, editor: 2, admin: 3, owner: 4 }
const hasRole = (role: string, minimum: "author" | "editor" | "admin" | "owner"): boolean =>
  (ROLE_RANK[role] ?? -1) >= (ROLE_RANK[minimum] ?? 99)

// Relative time in whichever direction the moment lies. Plenty of what this
// formats is in the future — a scheduled publish, a key's expiry, when a social
// token renews — and a past-only version reports every one of them as "just
// now", because the difference goes negative and lands under the first
// threshold. That is worse than a wrong number: it reads as fine.
const ago = (iso: string | null): string => {
  if (!iso) return "—"
  const delta = Date.now() - new Date(iso).getTime()
  const past = delta >= 0
  const seconds = Math.round(Math.abs(delta) / 1000)
  const say = (value: string) => (past ? `${value} ago` : `in ${value}`)

  if (seconds < 60) return past ? "just now" : "in a moment"
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return say(`${minutes}m`)
  const hours = Math.round(minutes / 60)
  if (hours < 24) return say(`${hours}h`)
  const days = Math.round(hours / 24)
  if (days < 30) return say(`${days}d`)
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
}

const localDateTime = (date = new Date()): string =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

const previewUrl = (template: string | null, entry: Entry, type: ContentType, siteUrl: string): string | null => {
  if (!template) return null
  const rendered = template
    .replaceAll("{id}", encodeURIComponent(entry.id))
    .replaceAll("{locale}", encodeURIComponent(entry.locale))
    .replaceAll("{slug}", encodeURIComponent(entry.slug))
    .replaceAll("{type}", encodeURIComponent(type.name))
  try {
    return new URL(rendered, siteUrl || undefined).toString()
  } catch {
    return null
  }
}

const bytes = (size: number): string => {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

const temporaryPassword = (): string => {
  const alphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const random = crypto.getRandomValues(new Uint8Array(16))
  return `A7!${[...random].map(value => alphabet[value % alphabet.length]).join("")}z`
}

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

const errorOf = (error: unknown): string => {
  if (!(error instanceof Error)) return "Something went wrong"
  const details = (error as { details?: { entries?: { title: string }[] } }).details
  const titles = details?.entries?.map(entry => entry.title).filter(Boolean)
  return titles?.length ? `${error.message} Used in: ${titles.join(", ")}.` : error.message
}

// Field errors come back as { details: { fields: [{key, message}] } } so the
// editor can mark the specific inputs rather than showing one banner.
const fieldErrors = (error: unknown): Record<string, string> => {
  const details = (error as { details?: { fields?: { key: string; message: string }[] } })?.details
  return Object.fromEntries((details?.fields ?? []).map(f => [f.key, f.message]))
}

// routing

type Route =
  | { name: "dashboard" }
  | { name: "home" }
  | { name: "help" }
  | { name: "billing" }
  | { name: "activity" }
  | { name: "datasets"; type?: string }
  | { name: "collection"; type: string }
  | { name: "editor"; type: string; id: string | null; placement?: Placement }
  | { name: "media" }
  | { name: "types"; type?: string }
  | { name: "taxonomy" }
  | { name: "menus" }
  | { name: "website"; part?: string }
  | { name: "trash" }
  | { name: "webhooks" }
  | { name: "plugins" }
  // `rest` is a page panel's own sub-path, so its screens have addresses too.
  | { name: "plugin"; plugin: string; panel: string; rest?: string }
  | { name: "settings" }
  | { name: "keys" }
  | { name: "agents" }
  | { name: "users" }
  | { name: "ai" }
  // Social is five screens rather than one because they are five jobs: see what
  // is going out, write something, look at the month, and connect an account.
  | { name: "social" }
  | { name: "socialposts" }
  | { name: "socialcompose"; id: string | null }
  | { name: "socialcalendar" }
  | { name: "socialaccounts" }
  | { name: "socialsettings" }

// Where the admin is mounted, injected by src/web/serve.ts. Empty when Inkling
// owns the origin; "/admin" or similar when a site does. Every route the SPA
// reads or writes is relative to it.
const BASE: string = (window as Window & { __INKLING_BASE__?: string }).__INKLING_BASE__ ?? ""
const ADMIN: AdminOptions = (window as Window & { __INKLING_ADMIN__?: AdminOptions }).__INKLING_ADMIN__ ?? {}

const relative = (pathname: string): string =>
  BASE && pathname.startsWith(BASE) ? pathname.slice(BASE.length) || "/" : pathname

const parse = (path: string): Route => {
  const [, head, a, b, ...more] = relative(path).split("/")
  if (head === "datasets") return { name: "datasets", type: a }
  if (head === "c" && a)
    return b ? { name: "editor", type: a, id: b === "new" ? null : b } : { name: "collection", type: a }
  if (head === "home") return { name: "home" }
  if (head === "media") return { name: "media" }
  if (head === "help") return { name: "help" }
  if (head === "billing") return { name: "billing" }
  if (head === "activity") return { name: "activity" }
  if (head === "types") return { name: "types", type: a }
  if (head === "taxonomy") return { name: "taxonomy" }
  if (head === "website") return { name: "website", part: a }
  if (head === "menus") return { name: "menus" }
  if (head === "trash") return { name: "trash" }
  if (head === "webhooks") return { name: "webhooks" }
  if (head === "plugins")
    return a && b ? { name: "plugin", plugin: a, panel: b, rest: more.join("/") } : { name: "plugins" }
  if (head === "settings") return { name: "settings" }
  if (head === "keys") return { name: "keys" }
  if (head === "agents") return { name: "agents" }
  if (head === "users") return { name: "users" }
  if (head === "ai") return { name: "ai" }
  if (head === "social") {
    if (a === "posts") return { name: "socialposts" }
    if (a === "compose") return { name: "socialcompose", id: !b || b === "new" ? null : b }
    if (a === "calendar") return { name: "socialcalendar" }
    if (a === "accounts") return { name: "socialaccounts" }
    if (a === "settings") return { name: "socialsettings" }
    return { name: "social" }
  }
  return { name: "dashboard" }
}

const href = (route: Route): string => {
  switch (route.name) {
    case "website":
      return `/website${route.part ? `/${route.part}` : ""}`
    case "datasets":
      return route.type ? `/datasets/${route.type}` : "/datasets"
    case "collection":
      return `/c/${route.type}`
    case "editor":
      return `/c/${route.type}/${route.id ?? "new"}`
    case "plugin":
      return `/plugins/${route.plugin}/${route.panel}${route.rest ? `/${route.rest}` : ""}`
    case "types":
      return route.type ? `/types/${route.type}` : "/types"
    case "dashboard":
      return "/"
    case "social":
      return "/social"
    case "socialposts":
      return "/social/posts"
    case "socialcompose":
      return `/social/compose/${route.id ?? "new"}`
    case "socialcalendar":
      return "/social/calendar"
    case "socialaccounts":
      return "/social/accounts"
    case "socialsettings":
      return "/social/settings"
    default:
      return `/${route.name}`
  }
}

const useRoute = (): [Route, (route: Route) => void] => {
  const [route, setRoute] = useState(() => parse(location.pathname))

  useEffect(() => {
    const onPop = () => setRoute(parse(location.pathname))
    addEventListener("popstate", onPop)
    return () => removeEventListener("popstate", onPop)
  }, [])

  const go = useCallback((route: Route) => {
    if (document.body.dataset.unsaved === "true") {
      if (!confirm("Leave without saving your changes?")) return
      delete document.body.dataset.unsaved
    }
    const next = `${BASE}${href(route)}`
    history.pushState({}, "", next)
    setRoute(route)
    scrollTo(0, 0)
  }, [])

  return [route, go]
}

// primitives

const Spinner = () => (
  <div className="loading">
    <div className="spin" />
  </div>
)

const Note = ({ kind, children }: { kind: "err" | "ok" | "info" | "warn"; children: React.ReactNode }) => (
  <div className={`note ${kind}`}>{children}</div>
)

const Pill = ({ status }: { status: string }) => <span className={`pill ${status}`}>{status}</span>

// A "?" next to a label that most people will never press, and that the one
// person who needs it can find without leaving the screen.
//
// The `?` next to a control, and what happens when somebody presses it.
//
// It opens a modal rather than showing a tooltip, which is a deliberate step
// back from where this started. A tooltip has to be short, appears on hover,
// and vanishes when the pointer moves — three properties that between them mean
// a person on a phone cannot read it at all, and a person who needs more than a
// sentence never gets it. The reader here is often not technical, and the
// question behind the press is rarely "remind me": it is "what is this, and
// what happens to everything else if I touch it".
//
// So: press, read as long as you like, close. One interaction, the same on a
// desktop and a phone, and room for an example.
//
// The text comes from `./help.ts` by id rather than being written at the call
// site, so the writing has one place to live and one voice — see that file.
const Hint = ({ id, text, wide }: { id?: HelpId; text?: React.ReactNode; wide?: boolean }) => {
  const [open, setOpen] = useState(false)
  const entry = id ? HELP[id] : null

  // A hint with neither an id nor text is a mistake at the call site, and an
  // empty modal is a worse way to find out than nothing rendering.
  if (!entry && !text) return null

  return (
    <>
      <button
        type="button"
        className="hintdot"
        aria-label={entry ? `What is "${entry.title}"?` : "What is this?"}
        aria-haspopup="dialog"
        onClick={event => {
          // Hints sit inside <label>, and a press on a label focuses the field
          // it labels — which on a select is enough to open it behind the
          // modal.
          event.preventDefault()
          event.stopPropagation()
          setOpen(true)
        }}
      >
        ?
      </button>
      {open
        ? // Through a portal, because a `?` sits wherever its field sits — and
          // some of those fields live inside a collapsed <details>. Rendered in
          // place, the modal is a descendant of that element and is hidden with
          // it: the press appears to do nothing. The same goes for any ancestor
          // with overflow or a transform, which a fixed-position scrim escapes
          // only if it is not nested inside one.
          createPortal(
            <Modal title={entry?.title ?? "About this"} onClose={() => setOpen(false)} wide={wide}>
              {entry ? (
                <HelpContent entry={entry} />
              ) : (
                <div className="helpbody">
                  <p>{text}</p>
                </div>
              )}
            </Modal>,
            document.body,
          )
        : null}
    </>
  )
}

const Modal = ({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
  footer?: React.ReactNode
  wide?: boolean
}) => {
  const dialog = useRef<HTMLDivElement>(null)
  const titleId = useId()

  // Read through a ref rather than depending on it. Every caller passes an
  // inline arrow, so `onClose` is a new identity on each parent render — and a
  // dependency on it would tear the trap down and rebuild it after every
  // keystroke, refocusing the first control and pulling the caret out of the
  // field being typed into.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  }, [onClose])

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const focusable = () =>
      [
        ...(dialog.current?.querySelectorAll<HTMLElement>("button, [href], input, select, textarea, [tabindex]") ?? []),
      ].filter(element => !element.hasAttribute("disabled") && element.tabIndex >= 0)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current()
      if (event.key !== "Tab") return
      const controls = focusable()
      const first = controls[0]
      const last = controls.at(-1)
      if (!first || !last) return
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    addEventListener("keydown", onKey)
    focusable()[0]?.focus()
    return () => {
      removeEventListener("keydown", onKey)
      previous?.focus()
    }
    // Mount-once: the trap belongs to the modal being open, not to any prop.
  }, [])

  return (
    <div className="scrim">
      {/* Clicking outside closes; Escape is handled above. A button rather than
          a div with onClick so it is reachable by keyboard and assistive tech. */}
      <button type="button" className="scrimhit" aria-label="Close" onClick={onClose} />
      <div ref={dialog} className={cx("modal", wide && "lg")} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="modalhead">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="btn ghost sm rowend" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        <div className="modalbody">{children}</div>
        {footer ? <div className="modalfoot">{footer}</div> : null}
      </div>
    </div>
  )
}

const Empty = ({ title, hint, action }: { title: string; hint: string; action?: React.ReactNode }) => (
  <div className="empty">
    <h3>{title}</h3>
    <p>{hint}</p>
    {action}
  </div>
)

// media picker

type UploadState = { name: string; index: number; total: number; fraction: number } | null

// One file at a time so the bar means something, and so one bad file does not
// hide behind the others: failures are reported by name and the rest carry on.
const useUploader = (onDone: () => void, onError: (message: string) => void) => {
  const [state, setState] = useState<UploadState>(null)
  const run = async (files: FileList | File[] | null) => {
    const list = Array.from(files ?? [])
    if (list.length === 0) return
    for (const [index, file] of list.entries()) {
      const at = (fraction: number) => setState({ name: file.name, index: index + 1, total: list.length, fraction })
      at(0)
      await api.uploadMedia(file, {}, at).catch(error => onError(`${file.name}: ${errorOf(error)}`))
    }
    setState(null)
    onDone()
  }
  return { state, run }
}

const UploadBar = ({ state }: { state: UploadState }) =>
  state ? (
    <div className="card" style={{ padding: "10px 14px", marginBottom: 16 }} role="status" aria-live="polite">
      <div style={{ fontSize: 13, marginBottom: 6, display: "flex", justifyContent: "space-between", gap: 12 }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          Uploading {state.name}
          {state.total > 1 ? ` (${state.index} of ${state.total})` : ""}
        </span>
        <span>{state.fraction >= 1 ? "Processing…" : `${Math.round(state.fraction * 100)}%`}</span>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: "var(--line)", overflow: "hidden" }}>
        <div
          style={{
            height: "100%",
            width: `${Math.round(state.fraction * 100)}%`,
            background: "var(--accent)",
            transition: "width 0.12s linear",
          }}
        />
      </div>
    </div>
  ) : null

const MediaPicker = ({
  value,
  multiple,
  onPick,
  onClose,
  // Field media is images; a social post may also be a video, and a picker that
  // refuses to upload one would send an editor to a different screen mid-compose.
  accept = "image/*",
}: {
  value: string | string[] | null
  multiple: boolean
  onPick: (value: string | string[] | null) => void
  onClose: () => void
  accept?: string
}) => {
  const [items, setItems] = useState<Media[]>([])
  const [busy, setBusy] = useState(true)
  const [chosen, setChosen] = useState<string[]>(
    Array.isArray(value) ? value : typeof value === "string" && value ? [value] : [],
  )
  const [q, setQ] = useState("")
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)

  const load = useCallback(() => {
    setBusy(true)
    api
      .media({ limit: 48, page, q })
      .then(result => {
        setItems(result.data)
        setTotal(result.meta.total)
      })
      .finally(() => setBusy(false))
  }, [page, q])

  useEffect(load, [load])

  const [uploadError, setUploadError] = useState("")
  const uploader = useUploader(load, setUploadError)
  const upload = (files: FileList | null) => {
    setUploadError("")
    return uploader.run(files)
  }

  const toggle = (id: string) =>
    setChosen(current =>
      multiple
        ? current.includes(id)
          ? current.filter(x => x !== id)
          : [...current, id]
        : current[0] === id
          ? []
          : [id],
    )

  return (
    <Modal
      wide
      title={multiple ? "Choose images" : "Choose an image"}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onPick(multiple ? chosen : (chosen[0] ?? null))
              onClose()
            }}
          >
            {multiple ? `Use ${chosen.length} selected` : "Use image"}
          </button>
        </>
      }
    >
      <label className="drop" style={{ display: "block", marginBottom: 16 }}>
        <input type="file" multiple hidden onChange={event => upload(event.target.files)} accept={accept} />
        <Upload size={19} style={{ marginBottom: 6 }} />
        <div style={{ fontSize: 13 }}>Click to upload</div>
      </label>
      <UploadBar state={uploader.state} />
      {uploadError ? (
        <div role="alert" style={{ color: "var(--bad)", fontSize: 13, marginBottom: 12 }}>
          {uploadError}
        </div>
      ) : null}

      <div className="search" style={{ width: "100%", maxWidth: "none", marginBottom: 14 }}>
        <Search size={14} />
        <input
          type="search"
          placeholder="Search files…"
          value={q}
          onChange={event => {
            setQ(event.target.value)
            setPage(1)
          }}
        />
      </div>

      {busy ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Empty title="No media yet" hint="Upload something to get started." />
      ) : (
        <>
          <div className="mediagrid">
            {items.map(item => (
              <button
                type="button"
                key={item.id}
                className={cx("mediatile", chosen.includes(item.id) && "sel")}
                onClick={() => toggle(item.id)}
                style={{ padding: 0, font: "inherit", textAlign: "left" }}
              >
                <div className="mediathumb">
                  {item.mime.startsWith("image/") ? (
                    <img src={item.url} alt={item.alt ?? item.filename} loading="lazy" />
                  ) : (
                    <FileText size={22} />
                  )}
                </div>
                <div className="medianame">{item.filename}</div>
              </button>
            ))}
          </div>
          {total > 48 ? (
            <div className="pager mediapager">
              <span>
                {(page - 1) * 48 + 1}–{Math.min(page * 48, total)} of {total}
              </span>
              <div className="rowend">
                <button type="button" className="btn sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                <button
                  type="button"
                  className="btn sm"
                  disabled={page * 48 >= total}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </Modal>
  )
}

// field inputs

const MediaField = ({
  value,
  multiple,
  onChange,
}: {
  value: unknown
  multiple: boolean
  onChange: (value: unknown) => void
}) => {
  const [picking, setPicking] = useState(false)
  const [resolved, setResolved] = useState<Media[]>([])
  const ids = useMemo(
    () => (multiple ? ((value as string[]) ?? []) : value ? [value as string] : []),
    [value, multiple],
  )

  useEffect(() => {
    if (ids.length === 0) {
      setResolved([])
      return
    }
    // The editor stores ids; fetch just enough to show a thumbnail. The
    // delivery API expands these server-side, so this is admin-only work.
    void Promise.all(ids.map(mediaId => api.mediaItem(mediaId).catch(() => null))).then(items =>
      setResolved(items.filter((item): item is Media => item !== null)),
    )
  }, [ids])

  return (
    <>
      <div className="stack">
        {resolved.map(item => (
          <div className="mediapick" key={item.id}>
            {item.mime.startsWith("image/") ? (
              <img className="thumb" src={item.url} alt={item.alt ?? ""} />
            ) : (
              <div className="thumb" style={{ display: "grid", placeItems: "center" }}>
                <FileText size={17} />
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 550, overflow: "hidden", textOverflow: "ellipsis" }}>
                {item.filename}
              </div>
              <div className="dim2">{bytes(item.size)}</div>
            </div>
            <button
              type="button"
              className="btn ghost sm rowend"
              onClick={() => onChange(multiple ? ids.filter(x => x !== item.id) : null)}
              aria-label="Remove"
            >
              <X size={14} />
            </button>
          </div>
        ))}
        <button
          type="button"
          className="btn"
          data-media-pick
          onClick={() => setPicking(true)}
          style={{ alignSelf: "flex-start" }}
        >
          <ImageIcon size={14} /> {ids.length > 0 && !multiple ? "Replace" : "Choose"}
        </button>
      </div>
      {picking ? (
        <MediaPicker
          value={(value as string | string[] | null) ?? null}
          multiple={multiple}
          onPick={onChange}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  )
}

const ReferenceField = ({
  field,
  value,
  onChange,
  valueKey = "id",
}: {
  field: Field
  value: unknown
  onChange: (value: unknown) => void
  valueKey?: "id" | "slug"
}) => {
  const [entries, setEntries] = useState<Entry[]>([])
  const [busy, setBusy] = useState(true)
  const [q, setQ] = useState("")
  const multiple = field.multiple === true || Array.isArray(value)
  const chosen = useMemo(
    () => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []),
    [value],
  )

  useEffect(() => {
    if (!field.of) {
      setBusy(false)
      return
    }
    setBusy(true)
    api
      .entries(field.of, { limit: 50, q })
      .then(async result => {
        const selectedIds = multiple ? chosen : typeof value === "string" && value ? [value] : []
        const missing = selectedIds.filter(entryId => !result.data.some(entry => entry[valueKey] === entryId))
        const selected = await Promise.all(
          missing.map(async entryId => {
            if (valueKey === "id") return api.entry(entryId).catch(() => null)
            const found = await api.entries(field.of ?? "", { slug: entryId, limit: 1 })
            return found.data[0] ?? null
          }),
        )
        setEntries([...selected.filter((entry): entry is Entry => entry !== null), ...result.data])
      })
      .catch(() => setEntries([]))
      .finally(() => setBusy(false))
  }, [field.of, multiple, q, chosen, value, valueKey])

  if (!field.of) return <Note kind="warn">Choose a content type for this field in the content model.</Note>

  if (multiple) {
    return (
      <div className="referencepicker">
        <input
          type="search"
          aria-label={`Search ${field.label}`}
          placeholder="Search by title…"
          value={q}
          onChange={event => setQ(event.target.value)}
        />
        <div className="referencechoices">
          {busy ? <span className="dim2">Loading…</span> : null}
          {!busy && entries.length === 0 ? <span className="dim2">No matching entries.</span> : null}
          {entries.map(entry => (
            <label className="check" key={entry.id}>
              <input
                type="checkbox"
                checked={chosen.includes(entry.id)}
                onChange={() =>
                  onChange(chosen.includes(entry.id) ? chosen.filter(id => id !== entry.id) : [...chosen, entry.id])
                }
              />
              <span>{entry.title || "Untitled"}</span>
            </label>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="referencepicker">
      <input
        type="search"
        aria-label={`Search ${field.label}`}
        placeholder="Search by title…"
        value={q}
        onChange={event => setQ(event.target.value)}
      />
      <select
        aria-label={field.label}
        value={typeof value === "string" ? value : ""}
        disabled={busy}
        onChange={event => onChange(event.target.value || null)}
      >
        <option value="">{busy ? "Loading…" : "Nothing selected"}</option>
        {entries.map(entry => (
          <option key={entry.id} value={entry[valueKey]}>
            {entry.title || "Untitled"}
          </option>
        ))}
      </select>
    </div>
  )
}

const RICH_TAGS = new Set([
  "A",
  "B",
  "BLOCKQUOTE",
  "BR",
  "DIV",
  "EM",
  "FIGCAPTION",
  "FIGURE",
  "H2",
  "H3",
  "H4",
  "HR",
  "I",
  "IMG",
  "LI",
  "OL",
  "P",
  "STRONG",
  "U",
  "UL",
])

// Media filenames and alt text are user-supplied, and both end up inside an
// HTML string handed to execCommand — so they are escaped on the way in rather
// than trusted to be tag-free.
const escapeText = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

const escapeAttribute = (value: string): string => escapeText(value).replace(/"/g, "&quot;")

const safeRichUrl = (value: string): string | null => {
  const url = value.trim()
  if (url.startsWith("/") || url.startsWith("#")) return url
  try {
    const parsed = new URL(url)
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:" ? url : null
  } catch {
    return null
  }
}

const sanitizeRichHtml = (value: string): string => {
  const document = new DOMParser().parseFromString(value, "text/html")
  for (const element of document.body.querySelectorAll("script, style, iframe, object, embed, svg, math")) {
    element.remove()
  }
  for (const element of document.body.querySelectorAll("*")) {
    if (!RICH_TAGS.has(element.tagName)) {
      element.replaceWith(...element.childNodes)
      continue
    }
    const href = element.tagName === "A" ? safeRichUrl(element.getAttribute("href") ?? "") : null
    // An inline image is the one element whose attributes carry its meaning, so
    // src and alt are read before the wipe and put back afterwards.
    const source = element.tagName === "IMG" ? safeRichUrl(element.getAttribute("src") ?? "") : null
    const alt = element.tagName === "IMG" ? (element.getAttribute("alt") ?? "") : ""

    for (const attribute of [...element.attributes]) element.removeAttribute(attribute.name)

    if (element.tagName === "A" && href) {
      element.setAttribute("href", href)
      if (href.startsWith("http")) {
        element.setAttribute("target", "_blank")
        element.setAttribute("rel", "noreferrer")
      }
    }
    if (element.tagName === "IMG") {
      if (!source) {
        element.remove()
        continue
      }
      element.setAttribute("src", source)
      element.setAttribute("alt", alt)
    }
  }
  return document.body.innerHTML
}

const RichTextInput = ({
  id,
  label,
  value,
  onChange,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
}) => {
  const editor = useRef<HTMLDivElement>(null)
  const selection = useRef<Range | null>(null)
  // Where an image will land, as the index of the top-level block the caret was
  // in. A Range cannot be used: it is a live object, so when this element's
  // content is re-rendered while the picker holds focus, every saved range —
  // clone or not — collapses to the start and the image lands at the top of the
  // post. An index survives that, because the blocks come back in order.
  const insertAfter = useRef<number | null>(null)
  const [linkUrl, setLinkUrl] = useState("")
  const [picking, setPicking] = useState(false)
  const [focusMode, setFocusMode] = useState(false)
  const [counts, setCounts] = useState({ words: 0, minutes: 0 })

  const measure = useCallback((html: string) => {
    const words = html
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .split(/\s+/)
      .filter(Boolean).length
    setCounts({ words, minutes: Math.max(1, Math.round(words / 200)) })
  }, [])

  useEffect(() => {
    const node = editor.current
    if (!node || node === document.activeElement) return
    const clean = sanitizeRichHtml(value)
    if (node.innerHTML !== clean) node.innerHTML = clean
    measure(clean)
  }, [value, measure])

  const rememberSelection = () => {
    const node = editor.current
    // Same focus guard as the listener below — a selection the editor does not
    // own is not a caret worth remembering.
    if (!node || document.activeElement !== node) return
    const current = window.getSelection()
    if (current?.rangeCount && node.contains(current.anchorNode)) {
      selection.current = current.getRangeAt(0).cloneRange()
    }
  }

  // Discrete handlers miss the ways a caret can move, so the caret is tracked
  // continuously instead. The focus check is the load-bearing part: when the
  // media dialog takes focus the browser leaves a collapsed selection at the
  // start of this element, which still looks like a caret "inside the editor".
  // Capturing that overwrites the writer's real position and the image lands at
  // the top of the post. Only a selection this element actually owns counts.
  useEffect(() => {
    const capture = () => {
      const node = editor.current
      if (!node || document.activeElement !== node) return
      const current = window.getSelection()
      if (current?.rangeCount && node.contains(current.anchorNode)) {
        selection.current = current.getRangeAt(0).cloneRange()
      }
    }
    document.addEventListener("selectionchange", capture)
    return () => document.removeEventListener("selectionchange", capture)
  }, [])

  const sync = () => {
    if (!editor.current) return
    onChange(editor.current.innerHTML)
    measure(editor.current.innerHTML)
    rememberSelection()
  }

  const command = (name: string, argument?: string) => {
    editor.current?.focus()
    document.execCommand(name, false, argument)
    sync()
  }

  // Restores the caret the toolbar stole before inserting at it. Safe for
  // toolbar actions that never leave the page; anything that opens a dialog
  // must remember a block index instead, since a Range does not survive the
  // editor re-rendering. A stale range is worse than none — its nodes may have
  // been replaced — so it is checked against the live DOM, and anything
  // unusable appends to the end rather than landing at the top of the post.
  const insertAtCaret = (html: string) => {
    const node = editor.current
    if (!node) return
    node.focus()

    const current = window.getSelection()
    current?.removeAllRanges()

    const stored = selection.current
    if (stored && node.contains(stored.commonAncestorContainer)) {
      current?.addRange(stored)
    } else {
      const end = document.createRange()
      end.selectNodeContents(node)
      end.collapse(false)
      current?.addRange(end)
    }

    document.execCommand("insertHTML", false, html)
    sync()
  }

  const addLink = () => {
    const href = safeRichUrl(linkUrl)
    if (!href || !selection.current) return
    const current = window.getSelection()
    current?.removeAllRanges()
    current?.addRange(selection.current)
    command("createLink", href)
    setLinkUrl("")
  }

  // The index of the top-level block holding the caret, or null when the caret
  // is not in this editor.
  const caretBlock = (): number | null => {
    const node = editor.current
    const stored = selection.current
    if (!node || !stored || !node.contains(stored.startContainer)) return null

    let block: Node | null = stored.startContainer
    while (block && block.parentNode !== node) block = block.parentNode
    if (!block) return null
    return [...node.childNodes].indexOf(block as ChildNode)
  }

  const addImage = async (picked: string | string[] | null) => {
    const after = insertAfter.current
    insertAfter.current = null
    setPicking(false)

    const mediaId = Array.isArray(picked) ? picked[0] : picked
    if (!mediaId) return
    const item = await api.mediaItem(mediaId).catch(() => null)
    if (!item?.mime.startsWith("image/")) return

    const node = editor.current
    if (!node) return

    // The saved range is gone by now, but the block index survived — so a fresh
    // range is built from it and handed to execCommand. Going through the
    // browser's own editing command is what keeps the insert on the undo stack;
    // writing the nodes in by hand would put it beyond the reach of ⌘Z.
    node.focus()
    const range = document.createRange()
    // With an anchor the caret goes just after it; without one it falls to the
    // end of the post, which is why the collapse direction differs.
    const anchor = after === null ? null : node.childNodes[after]
    if (anchor) range.setStartAfter(anchor)
    else range.selectNodeContents(node)
    range.collapse(Boolean(anchor))

    const current = window.getSelection()
    current?.removeAllRanges()
    current?.addRange(range)

    const alt = escapeAttribute(item.alt ?? "")
    const caption = item.alt ? `<figcaption>${escapeText(item.alt)}</figcaption>` : ""
    // A paragraph after it, so there is somewhere to keep writing.
    document.execCommand(
      "insertHTML",
      false,
      `<figure><img src="${escapeAttribute(item.url)}" alt="${alt}" />${caption}</figure><p><br /></p>`,
    )
    sync()
  }

  const tool = (label: string, icon: React.ReactNode, name: string, argument?: string) => (
    <button
      type="button"
      className="richtool"
      aria-label={label}
      title={label}
      onMouseDown={event => {
        event.preventDefault()
        command(name, argument)
      }}
    >
      {icon}
    </button>
  )

  return (
    <div className={cx("richeditor", focusMode && "focusmode")}>
      <div className="richtools" role="toolbar" aria-label="Text formatting">
        {tool("Paragraph", <span className="richletter">P</span>, "formatBlock", "p")}
        {tool("Heading", <span className="richletter">H2</span>, "formatBlock", "h2")}
        {tool("Subheading", <span className="richletter">H3</span>, "formatBlock", "h3")}
        {tool("Minor heading", <span className="richletter">H4</span>, "formatBlock", "h4")}
        <span className="richdivide" aria-hidden="true" />
        {tool("Bold", <Bold size={14} />, "bold")}
        {tool("Italic", <Italic size={14} />, "italic")}
        {tool("Bulleted list", <List size={14} />, "insertUnorderedList")}
        {tool("Numbered list", <ListOrdered size={14} />, "insertOrderedList")}
        {tool("Quote", <Quote size={14} />, "formatBlock", "blockquote")}
        <span className="richdivide" aria-hidden="true" />
        <button
          type="button"
          className="richtool"
          aria-label="Insert image"
          title="Insert image"
          onMouseDown={event => {
            event.preventDefault()
            rememberSelection()
            insertAfter.current = caretBlock()
            setPicking(true)
          }}
        >
          <ImageIcon size={14} />
        </button>
        <button
          type="button"
          className="richtool"
          aria-label="Insert a divider"
          title="Insert a divider"
          onMouseDown={event => {
            event.preventDefault()
            insertAtCaret("<hr /><p><br /></p>")
          }}
        >
          <Minus size={14} />
        </button>
        <span className="richdivide" aria-hidden="true" />
        {tool("Undo", <Undo2 size={14} />, "undo")}
        {tool("Redo", <Redo2 size={14} />, "redo")}
        <span className="richlink">
          <input
            type="url"
            aria-label="Link URL"
            placeholder="Paste a link"
            value={linkUrl}
            onChange={event => setLinkUrl(event.target.value)}
            onFocus={rememberSelection}
            onKeyDown={event => {
              if (event.key === "Enter") {
                event.preventDefault()
                addLink()
              }
            }}
          />
          <button type="button" className="richtool" disabled={!safeRichUrl(linkUrl)} onClick={addLink}>
            <Link size={14} /> <span className="sr">Add link to selected text</span>
          </button>
        </span>
        <button
          type="button"
          className="richtool rowend"
          aria-label={focusMode ? "Leave focus mode" : "Focus mode"}
          aria-pressed={focusMode}
          title={focusMode ? "Leave focus mode" : "Focus mode"}
          onMouseDown={event => {
            event.preventDefault()
            setFocusMode(current => !current)
          }}
        >
          {focusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </div>
      {/* A textarea cannot expose browser rich-text editing commands. */}
      {/* biome-ignore lint/a11y/useSemanticElements: contenteditable is the semantic editing surface here */}
      <div
        id={id}
        ref={editor}
        className="richcontent"
        contentEditable
        role="textbox"
        tabIndex={0}
        aria-label={label}
        aria-multiline="true"
        data-placeholder="Start writing…"
        suppressContentEditableWarning
        onInput={sync}
        onMouseUp={rememberSelection}
        onKeyUp={rememberSelection}
        onKeyDown={event => {
          // Escape is the way out of focus mode without reaching for the mouse.
          if (event.key === "Escape" && focusMode) {
            event.preventDefault()
            setFocusMode(false)
          }
        }}
        onPaste={event => {
          event.preventDefault()
          document.execCommand("insertText", false, event.clipboardData.getData("text/plain"))
          sync()
        }}
        onBlur={() => {
          if (!editor.current) return
          const clean = sanitizeRichHtml(editor.current.innerHTML)
          editor.current.innerHTML = clean
          onChange(clean)
          measure(clean)
        }}
      />
      <div className="richfoot">
        <span className="richhint">Select text before adding a link. Pasted content is cleaned automatically.</span>
        <span className="richcount">
          {counts.words.toLocaleString()} {counts.words === 1 ? "word" : "words"} · {counts.minutes} min read
        </span>
      </div>
      {picking ? (
        <MediaPicker value={null} multiple={false} onPick={addImage} onClose={() => setPicking(false)} />
      ) : null}
    </div>
  )
}

const FieldInput = ({
  field,
  value,
  error,
  onChange,
  helpId,
}: {
  field: Field
  value: unknown
  error?: string
  onChange: (value: unknown) => void
  // Built-in help for a field this admin ships itself, like a site setting. A
  // field somebody defined for their own content type has no entry here — its
  // help is whatever they wrote in `field.help`, which renders as a caption
  // under the control rather than behind the `?`, because help an author wrote
  // for their colleagues should be read without having to go looking for it.
  helpId?: HelpId
}) => {
  const common = { id: `f-${field.key}`, "aria-label": field.label }

  const input = (() => {
    switch (field.type) {
      case "textarea":
      case "markdown":
        return (
          <textarea
            {...common}
            value={(value as string) ?? ""}
            rows={field.type === "textarea" ? 4 : 12}
            onChange={event => onChange(event.target.value)}
          />
        )

      case "richtext":
        return <RichTextInput id={common.id} label={field.label} value={(value as string) ?? ""} onChange={onChange} />

      case "number":
        return (
          <input
            {...common}
            type="number"
            value={value === null || value === undefined ? "" : String(value)}
            min={field.min}
            max={field.max}
            onChange={event => onChange(event.target.value === "" ? null : Number(event.target.value))}
          />
        )

      case "boolean":
        return (
          <label className="check">
            <input
              type="checkbox"
              aria-label={field.label}
              checked={value === true}
              onChange={event => onChange(event.target.checked)}
            />
            <span>{field.help ?? "Enabled"}</span>
          </label>
        )

      case "date":
        return (
          <input {...common} type="date" value={(value as string) ?? ""} onChange={e => onChange(e.target.value)} />
        )

      case "datetime":
        return (
          <input
            {...common}
            type="datetime-local"
            value={value ? String(value).slice(0, 16) : ""}
            onChange={event => onChange(event.target.value ? new Date(event.target.value).toISOString() : null)}
          />
        )

      case "select":
        return (
          <select {...common} value={(value as string) ?? ""} onChange={event => onChange(event.target.value)}>
            <option value="">—</option>
            {(field.options ?? []).map(option => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        )

      case "multiselect":
        return (
          <div className="wrap">
            {(field.options ?? []).map(option => {
              const list = (value as string[]) ?? []
              const on = list.includes(option.value)
              return (
                <button
                  type="button"
                  key={option.value}
                  className={cx("btn sm", on && "primary")}
                  onClick={() => onChange(on ? list.filter(x => x !== option.value) : [...list, option.value])}
                >
                  {on ? <Check size={12} /> : null}
                  {option.label}
                </button>
              )
            })}
          </div>
        )

      case "media":
        return <MediaField value={value} multiple={false} onChange={onChange} />

      case "gallery":
        return <MediaField value={value} multiple onChange={onChange} />

      case "reference":
        return <ReferenceField field={field} value={value} onChange={onChange} />

      case "color":
        return (
          <div className="row">
            <input
              type="color"
              value={(value as string) || "#000000"}
              onChange={event => onChange(event.target.value)}
              style={{ width: 42, height: 34, padding: 2, cursor: "pointer" }}
            />
            <input type="text" value={(value as string) ?? ""} onChange={event => onChange(event.target.value)} />
          </div>
        )

      case "dataset":
        return <DatasetField base={BASE} value={value} onChange={onChange} />
      case "json":
        return (
          <textarea
            {...common}
            className="mono"
            rows={6}
            value={typeof value === "string" ? value : JSON.stringify(value ?? null, null, 2)}
            onChange={event => onChange(event.target.value)}
          />
        )

      case "list":
        return <ListField field={field} value={value} onChange={onChange} />

      default:
        return (
          <input
            {...common}
            type={field.type === "email" ? "email" : field.type === "url" ? "text" : "text"}
            value={(value as string) ?? ""}
            onChange={event => onChange(event.target.value)}
          />
        )
    }
  })()

  return (
    <fieldset className="f">
      <legend className="fl">
        {field.label}
        {field.required ? <span className="req">*</span> : null}
        {helpId ? <Hint id={helpId} /> : null}
      </legend>
      {input}
      {error ? (
        <span className="fh" style={{ color: "var(--bad)" }}>
          {error}
        </span>
      ) : null}
      {!error && field.help && field.type !== "boolean" ? <span className="fh">{field.help}</span> : null}
    </fieldset>
  )
}

const ListField = ({
  field,
  value,
  onChange,
}: {
  field: Field
  value: unknown
  onChange: (value: unknown) => void
}) => {
  const rows = (value as Record<string, unknown>[]) ?? []
  const nested = field.fields ?? []

  const update = (index: number, key: string, next: unknown) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [key]: next } : row)))

  return (
    <div className="repeater">
      {rows.map((row, index) => (
        // Repeater rows have no stable identity, so the index is the key. Rows
        // are only ever appended or removed whole, never reordered in place.
        // biome-ignore lint/suspicious/noArrayIndexKey: rows carry no id
        <div className="repeatrow" key={index}>
          <div className="repeathead">
            <span className="repeatnum">#{index + 1}</span>
            <button
              type="button"
              className="btn ghost sm rowend"
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
              aria-label="Remove row"
            >
              <Trash2 size={13} />
            </button>
          </div>
          {nested.map(sub => (
            <FieldInput
              key={sub.key}
              field={sub}
              value={row[sub.key]}
              onChange={next => update(index, sub.key, next)}
            />
          ))}
        </div>
      ))}
      <div style={{ padding: 11 }}>
        <button type="button" className="btn sm" onClick={() => onChange([...rows, {}])}>
          <Plus size={13} /> Add row
        </button>
      </div>
    </div>
  )
}

// screens

const Dashboard = ({ go, types, role }: { go: (route: Route) => void; types: ContentType[]; role: string }) => {
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    api
      .stats()
      .then(setStats)
      .catch(() => setError(true))
  }, [])

  const content = types

  return (
    <div className="home">
      <div>
        <h1>
          {ADMIN.name ?? "Your website"} <Hint id="home.start" />
        </h1>
        <p className="dim">Choose what you want to update. You can return here any time.</p>
      </div>
      {ADMIN.guide ? (
        <div className="homeguide">
          <div>
            <strong>New here? Start with the site guide.</strong>
            <p>{ADMIN.guide.description}</p>
          </div>
          <button type="button" className="btn primary" onClick={() => go({ name: "help" })}>
            Open Help
          </button>
        </div>
      ) : null}
      <section aria-labelledby="homecontent">
        <h2 id="homecontent">Website content</h2>
        <div className="homecontent">
          {content.map(type => (
            <button
              type="button"
              className="contentchoice"
              key={type.id}
              onClick={() => go({ name: "collection", type: type.name })}
            >
              <FileText size={20} aria-hidden="true" />
              <span>
                <strong>{type.kind === "single" ? type.label : type.pluralLabel}</strong>
                <span className="contentdescription">
                  {type.description ||
                    (type.kind === "single"
                      ? `View and update your ${type.label.toLowerCase()}.`
                      : `Browse your ${type.pluralLabel.toLowerCase()} or add something new.`)}
                </span>
              </span>
              <span className="contentopen">Open</span>
            </button>
          ))}
        </div>
        {content.length === 0 ? (
          <p className="dim">
            Your website sections will appear here once they are set up.
            {hasRole(role, "admin")
              ? " Open Advanced setup to manage your content types, or ask the person who built your site."
              : " Ask the person who manages your site to set them up."}
          </p>
        ) : null}
      </section>
      <div className="homeactions">
        <button type="button" className="btn" onClick={() => go({ name: "website" })}>
          <MenuIcon size={16} /> Header & footer
        </button>
        <button type="button" className="btn" onClick={() => go({ name: "media" })}>
          <ImageIcon size={16} /> Photos & files
        </button>
        {ADMIN.showSocial !== false && hasRole(role, "author") ? (
          <button type="button" className="btn" onClick={() => go({ name: "socialcompose", id: null })}>
            <Send size={16} /> Write a social post
          </button>
        ) : null}
        <span className="homehelp dim">Need a hand? The (?) buttons explain each choice.</span>
      </div>
      <section aria-labelledby="homerecent">
        <h2 id="homerecent">Pick up where you left off</h2>
        {error ? (
          <Note kind="err">
            Recent content could not load. You can still open a section above, or reload this page to try again.
          </Note>
        ) : !stats ? (
          <Spinner />
        ) : stats.recent.length === 0 ? (
          <p className="dim">Your recently edited content will appear here. Start with a website section above.</p>
        ) : (
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Section</th>
                  <th>Status</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {stats.recent.map(row => (
                  <tr key={row.id}>
                    <td>
                      <button
                        type="button"
                        className="tablelink"
                        onClick={() => go({ name: "editor", type: row.type, id: row.id })}
                      >
                        {row.title || "Untitled"}
                      </button>
                    </td>
                    <td className="dim">{types.find(type => type.name === row.type)?.label ?? row.type}</td>
                    <td>
                      <Pill status={row.status} />
                    </td>
                    <td className="dim2">{ago(row.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {stats ? (
        <details className="homesummary">
          <summary>Content at a glance</summary>
          <p className="dim">
            {stats.published} published · {stats.drafts} drafts · {stats.review} awaiting review · {stats.scheduled}{" "}
            scheduled
          </p>
          <p className="dim">
            Drafts stay off your website until published. <Hint id="entry.status" />
          </p>
        </details>
      ) : null}
    </div>
  )
}

const Collection = ({ type, canWrite, go }: { type: ContentType; canWrite: boolean; go: (route: Route) => void }) => {
  const [entries, setEntries] = useState<Entry[]>([])
  const [busy, setBusy] = useState(true)
  const [status, setStatus] = useState("all")
  const [q, setQ] = useState("")
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [failure, setFailure] = useState("")
  const availability = type.fields.find(field => field.type === "select" && /availability/i.test(field.label))

  useEffect(() => {
    let active = true
    setBusy(true)
    setFailure("")
    api
      .entries(type.name, { status, q, limit: 50, page })
      .then(result => {
        if (!active) return
        setEntries(result.data)
        setTotal(result.meta.total)
      })
      .catch(error => {
        if (active) setFailure(errorOf(error))
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [type.name, status, q, page])

  // A single-entry type has no list worth showing — go straight to its editor.
  useEffect(() => {
    if (type.kind === "single" && !busy && !failure) {
      go({ name: "editor", type: type.name, id: entries[0]?.id ?? null })
    }
  }, [type.kind, type.name, busy, entries, go, failure])

  if (type.kind === "single" && !failure) return <Spinner />

  return (
    <>
      <div className="row collectionhead" style={{ marginBottom: 18 }}>
        <div>
          <h1>{type.pluralLabel}</h1>
          {type.description ? <p className="dim2">{type.description}</p> : null}
        </div>
        <div className="rowend">
          <div className="search">
            <Search size={14} />
            <input
              type="search"
              aria-label="Search titles"
              placeholder="Search titles…"
              value={q}
              onChange={event => {
                setQ(event.target.value)
                setPage(1)
              }}
            />
          </div>
          <select
            aria-label="Filter by publishing status"
            value={status}
            onChange={event => {
              setStatus(event.target.value)
              setPage(1)
            }}
            style={{ width: 132 }}
          >
            <option value="all">All statuses</option>
            <option value="draft">Draft</option>
            <option value="review">In review</option>
            <option value="scheduled">Scheduled</option>
            <option value="published">Published</option>
            <option value="archived">Archived</option>
          </select>
          <button type="button" className="btn" onClick={() => go({ name: "datasets", type: type.name })}>
            <Table2 size={14} /> Spreadsheet
          </button>
          {canWrite ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => go({ name: "editor", type: type.name, id: null })}
            >
              <Plus size={14} /> Add {type.label.toLowerCase()}
            </button>
          ) : null}
        </div>
      </div>

      <div className="card">
        {failure ? (
          <div className="cardbody">
            <p role="alert">Could not load this content. {failure}</p>
            <button type="button" className="btn" onClick={() => location.reload()}>
              Try again
            </button>
          </div>
        ) : busy ? (
          <Spinner />
        ) : entries.length === 0 ? (
          <Empty
            title={q || status !== "all" ? "No matching content" : `No ${type.pluralLabel.toLowerCase()} yet`}
            hint={
              q || status !== "all"
                ? "Try another search or choose All statuses."
                : canWrite
                  ? `Add your first ${type.label.toLowerCase()}. It starts as a draft.`
                  : "Content will appear here when your team adds it."
            }
            action={
              canWrite && !q && status === "all" ? (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => go({ name: "editor", type: type.name, id: null })}
                >
                  <Plus size={14} /> New {type.label.toLowerCase()}
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>Title</th>
                    {availability ? <th>{availability.label}</th> : null}
                    <th style={{ width: 110 }}>Status</th>
                    <th style={{ width: 120 }}>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map(entry => (
                    <tr key={entry.id}>
                      <td>
                        <button
                          type="button"
                          className="tablelink"
                          onClick={() => go({ name: "editor", type: type.name, id: entry.id })}
                        >
                          {entry.title || "Untitled"}
                        </button>
                      </td>
                      {availability ? (
                        <td>
                          {availability.options?.find(option => option.value === entry.data[availability.key])?.label ??
                            "Not set"}
                        </td>
                      ) : null}
                      <td>
                        <Pill status={entry.status} />
                      </td>
                      <td className="dim2">{ago(entry.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {total > 50 ? (
              <div className="pager">
                <span>
                  {(page - 1) * 50 + 1}–{Math.min(page * 50, total)} of {total}
                </span>
                <div className="rowend">
                  <button type="button" className="btn sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={page * 50 >= total}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </>
  )
}

const EntryTaxonomies = ({
  entryId,
  canEdit,
  toast,
}: {
  entryId: string
  canEdit: boolean
  toast: (message: string, bad?: boolean) => void
}) => {
  const [taxonomies, setTaxonomies] = useState<Taxonomy[]>([])
  const [terms, setTerms] = useState<Term[]>([])
  const [selected, setSelected] = useState<string[]>([])

  useEffect(() => {
    void Promise.all([api.taxonomies(), api.entryTerms(entryId)]).then(async ([groups, attached]) => {
      setTaxonomies(groups)
      setSelected(attached.map(term => term.id))
      const lists = await Promise.all(groups.map(group => api.terms(group.name)))
      setTerms(lists.flat())
    })
  }, [entryId])

  if (taxonomies.length === 0 || terms.length === 0) return null

  const toggle = async (termId: string) => {
    const previous = selected
    const next = selected.includes(termId) ? selected.filter(id => id !== termId) : [...selected, termId]
    setSelected(next)
    try {
      await api.setEntryTerms(entryId, next)
    } catch (error) {
      setSelected(previous)
      toast(errorOf(error), true)
    }
  }

  return (
    <div className="card">
      <div className="cardhead">
        <h3>Categories</h3>
      </div>
      <div className="cardbody taxonomychecks">
        {taxonomies.map(group => {
          const choices = terms.filter(term => term.taxonomyId === group.id)
          if (choices.length === 0) return null
          return (
            <fieldset key={group.id}>
              <legend>{group.label}</legend>
              {choices.map(term => (
                <label className="check" key={term.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(term.id)}
                    disabled={!canEdit}
                    onChange={() => void toggle(term.id)}
                  />
                  <span>{term.label}</span>
                </label>
              ))}
            </fieldset>
          )
        })}
      </div>
    </div>
  )
}

const Editor = ({
  placement,
  type,
  id,
  role,
  canEdit,
  canPublish,
  identityId,
  go,
  toast,
}: {
  placement?: Placement
  type: ContentType
  id: string | null
  role: string
  canEdit: boolean
  canPublish: boolean
  identityId: string
  go: (route: Route) => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const [entry, setEntry] = useState<Entry | null>(null)
  const [proposal, setProposal] = useState(placement?.view)
  const draft = useDraft(`${identityId}:${type.name}:${id ?? "new"}`)
  const { title, slug, locale, sortOrder, data } = draft.value
  const { dirty } = draft
  const setTitle = (value: string) => draft.set("title", value)
  const setSlug = (value: string) => draft.set("slug", value)
  const setLocale = (value: string) => draft.set("locale", value)
  const setSortOrder = (value: number) => draft.set("sortOrder", value)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [sharedDirty, setSharedDirty] = useState(false)
  const [sharedSaving, setSharedSaving] = useState(false)
  const sharedState = useCallback((dirty: boolean, saving: boolean) => {
    setSharedDirty(dirty)
    setSharedSaving(saving)
  }, [])
  const [scheduleAt, setScheduleAt] = useState("")
  const [siteUrl, setSiteUrl] = useState("")
  const [writers, setWriters] = useState<Identity[]>([])
  const [definition, setDefinition] = useState<VisualPage | null>(null)
  const [visual, setVisual] = useState(true)
  const [failure, setFailure] = useState("")
  const [action, setAction] = useState(false)
  const saveLock = useRef(false)
  // A page on the website, or scheduled for it, is an editor's to change; the
  // server refuses an author's save there, so the controls say so up front.
  const liveForEditors = !!entry && !canPublish && (entry.status === "published" || entry.status === "scheduled")
  const mayEdit = canEdit && !liveForEditors && (!entry || canPublish || entry.authorId === identityId)
  const locked = saving || action || sharedSaving || (mayEdit && !!draft.recovery)

  useEffect(() => {
    let active = true
    setDefinition(null)
    api
      .visualPages()
      .then(result => {
        if (active) setDefinition(result.data[type.name] ?? null)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [type.name])

  // Only an editor may reassign a byline, so only an editor needs the roster.
  useEffect(() => {
    if (!canPublish) return
    api
      .users()
      .then(result => setWriters(result.data))
      .catch(() => {})
  }, [canPublish])

  useEffect(() => {
    if (!type.previewUrl?.startsWith("/")) return
    api
      .settings()
      .then(result => setSiteUrl(typeof result.data.url === "string" ? result.data.url : ""))
      .catch(() => {})
  }, [type.previewUrl])

  useEffect(() => {
    if (!id) {
      setEntry(null)
      draft.reset({
        title: "",
        slug: "",
        locale: "en",
        sortOrder: 0,
        data: Object.fromEntries(type.fields.map(f => [f.key, f.default ?? null])),
      })
      setBusy(false)
      return
    }
    let active = true
    setBusy(true)
    api
      .entry(id)
      .then(row => {
        if (!active) return
        setEntry(row)
        draft.reset({ title: row.title, slug: row.slug, locale: row.locale, sortOrder: row.sortOrder, data: row.data })
      })
      .catch(error => {
        if (!active) return
        setFailure(errorOf(error))
        toast(errorOf(error), true)
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [id, type.fields, toast, draft.reset])

  const edit = (key: string, value: unknown) => {
    if (!mayEdit || locked) return
    draft.set("data", current => ({ ...current, [key]: value }), typeof value === "string" ? `field:${key}` : "")
    setErrors(current => {
      if (!current[key]) return current
      const { [key]: _, ...rest } = current
      if (Object.keys(rest).length === 0) setFailure("")
      return rest
    })
  }

  const save = async (): Promise<Entry | null> => {
    if (saveLock.current || !mayEdit || sharedDirty || sharedSaving || draft.recovery) return null
    saveLock.current = true
    setSaving(true)
    setErrors({})
    setFailure("")
    try {
      const payload = {
        title: title || "Untitled",
        slug: slug || slugify(title) || undefined,
        locale,
        sortOrder,
        data,
      }
      const saved = entry ? await api.updateEntry(entry.id, payload) : await api.createEntry(type.name, payload)
      setEntry(saved)
      draft.markSaved({
        title: saved.title,
        slug: saved.slug,
        locale: saved.locale,
        sortOrder: saved.sortOrder,
        data: saved.data,
      })
      toast(saved.status === "published" ? "Saved. Your website is updated." : "Draft saved")
      if (!entry) {
        delete document.body.dataset.unsaved
        go({ name: "editor", type: type.name, id: saved.id })
      }
      return saved
    } catch (error) {
      const fields = fieldErrors(error)
      setErrors(fields)
      setFailure(
        Object.keys(fields).length > 0
          ? "Not saved yet. Check the fields below, then save again."
          : `Not saved. ${errorOf(error)}`,
      )
      toast(Object.keys(fields).length > 0 ? "Some fields need attention" : errorOf(error), true)
    } finally {
      saveLock.current = false
      setSaving(false)
    }
    return null
  }

  const setStatus = async (publish: boolean) => {
    if (!entry || locked) return
    setAction(true)
    setFailure("")
    try {
      const target = publish && dirty ? await save() : entry
      if (!target) return
      const updated = publish ? await api.publishEntry(target.id) : await api.unpublishEntry(target.id)
      setEntry(updated)
      toast(publish ? "Published on your website" : "Taken off your website. Kept as a draft.")
    } catch (error) {
      setFailure(errorOf(error))
      toast(errorOf(error), true)
    } finally {
      setAction(false)
    }
  }

  const schedule = async () => {
    if (!entry || !scheduleAt) return
    try {
      const target = dirty ? await save() : entry
      if (!target) return
      const updated = await api.publishEntry(target.id, new Date(scheduleAt).toISOString())
      setEntry(updated)
      setScheduleAt("")
      toast("Scheduled")
    } catch (error) {
      toast(errorOf(error), true)
    }
  }

  const remove = async () => {
    if (
      !entry ||
      locked ||
      !confirm(
        `Move "${entry.title || "Untitled"}" to trash? It will be taken off the website. You can restore it from Trash.`,
      )
    )
      return
    setAction(true)
    setFailure("")
    try {
      await api.deleteEntry(entry.id)
      draft.clear()
      delete document.body.dataset.unsaved
      toast("Moved to trash and taken off your website")
      go({ name: "collection", type: type.name })
    } catch (error) {
      setFailure(`Could not move to trash. ${errorOf(error)}`)
      toast(errorOf(error), true)
    } finally {
      setAction(false)
    }
  }

  const preview = async () => {
    if (!type.previewUrl) return
    // Open synchronously so browsers allow the new tab after the API request.
    const tab = window.open("about:blank", "_blank")
    if (!tab) {
      toast("Allow pop-ups to open the preview", true)
      return
    }
    setPreviewing(true)
    try {
      const target = entry ?? (await save())
      if (!target) {
        tab.close()
        return
      }
      const link = await api.previewEntry(target.id, { title, slug: slug || target.slug, data })
      if (!link.siteUrl) throw new Error("Set a live page URL for this content type to preview it")
      tab.opener = null
      tab.location.replace(link.siteUrl)
    } catch (error) {
      tab.close()
      toast(errorOf(error), true)
    } finally {
      setPreviewing(false)
    }
  }

  // Cmd/Ctrl-S is the reflex in every editor; intercept it rather than letting
  // the browser open a save-page dialog over the admin.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "z" &&
        !target?.closest("input, textarea, [contenteditable='true']")
      ) {
        event.preventDefault()
        if (!mayEdit || locked || sharedDirty) return
        if (event.shiftKey) draft.redo()
        else draft.undo()
        setErrors({})
        setFailure("")
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault()
        if (!mayEdit || locked) return
        if (sharedDirty) {
          toast("Save your shared changes in the sidebar first")
          return
        }
        void save()
      }
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  })

  useUnsavedWarning(dirty || sharedDirty)

  if (busy) return <Spinner />

  if (id && !entry)
    return (
      <Note kind="warn">
        Could not open this content. {failure}{" "}
        <button type="button" className="btn" onClick={() => go({ name: "collection", type: type.name })}>
          Back to {type.pluralLabel}
        </button>
      </Note>
    )

  const liveUrl = entry?.status === "published" ? previewUrl(type.previewUrl, entry, type, siteUrl) : null

  return (
    <>
      <div className="row editortoolbar" style={{ marginBottom: 8 }}>
        <button type="button" className="btn ghost sm" onClick={() => go({ name: "collection", type: type.name })}>
          <ChevronLeft size={15} /> {type.pluralLabel}
        </button>
        <div className="rowend">
          <button
            type="button"
            className="btn"
            aria-label="Undo page change"
            disabled={!mayEdit || locked || sharedDirty || !draft.canUndo}
            onClick={() => {
              draft.undo()
              setErrors({})
              setFailure("")
            }}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn"
            aria-label="Redo page change"
            disabled={!mayEdit || locked || sharedDirty || !draft.canRedo}
            onClick={() => {
              draft.redo()
              setErrors({})
              setFailure("")
            }}
          >
            Redo
          </button>
          {entry ? <Pill status={entry.status} /> : <span className="pill">new</span>}
          {type.previewUrl ? (
            <button type="button" className="btn" disabled={locked || previewing} onClick={() => void preview()}>
              <ExternalLink size={14} /> {previewing ? "Opening preview…" : "Preview page"}
            </button>
          ) : null}
          {mayEdit ? (
            <button
              type="button"
              className="btn primary"
              onClick={save}
              disabled={locked || sharedDirty || (!dirty && !!entry)}
            >
              {saving ? <span className="spin" /> : null}
              {saving
                ? "Saving…"
                : sharedDirty
                  ? "Save shared edits first"
                  : !dirty && entry
                    ? "Saved"
                    : entry?.status === "published"
                      ? "Save live changes"
                      : !entry || entry.status === "draft"
                        ? "Save draft"
                        : "Save changes"}
            </button>
          ) : null}
        </div>
      </div>

      {proposal && placement?.field && mayEdit && (
        <Note kind="info">
          <div className="wrap">
            <strong>
              Show {placement.label} in {type.fields.find(field => field.key === placement.field)?.label}?
            </strong>
            {data[placement.field] ? "This replaces the current view. " : null}
            Review your changes before saving the page.
            <button
              type="button"
              className="btn primary sm"
              disabled={locked}
              onClick={() => {
                if (placement.field) edit(placement.field, proposal)
                setProposal(undefined)
              }}
            >
              Use {placement.label} here
            </button>
            <button type="button" className="btn sm" onClick={() => setProposal(undefined)}>
              Cancel
            </button>
          </div>
        </Note>
      )}
      {liveForEditors ? (
        <Note kind="info">
          {entry?.status === "scheduled"
            ? "This page is scheduled to go on the website. Ask an editor to change it."
            : "This page is on the website. Ask an editor to change it."}
        </Note>
      ) : null}

      {draft.recovery && mayEdit ? (
        <Note kind="warn">
          {draft.recoveryConflict
            ? "An earlier local draft was found. This page has changed since then. Restoring replaces the editing controls with that draft; review it before saving."
            : "Unsaved edits from your last visit are available in this tab."}
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn" onClick={draft.restore}>
              Restore local draft
            </button>
            <button type="button" className="btn" onClick={draft.discardRecovery}>
              Discard local draft
            </button>
          </div>
        </Note>
      ) : null}
      {draft.storageFailure && dirty ? (
        <Note kind="warn">This browser could not keep a recovery copy. Keep this tab open and save your edits.</Note>
      ) : null}
      {failure ? (
        <div className="editorfailure" role="alert">
          <strong>{failure}</strong>
          {Object.keys(errors).length > 0 ? (
            <ul>
              {Object.entries(errors).map(([key, message]) => (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => {
                      setVisual(false)
                      requestAnimationFrame(() => document.getElementById(`f-${key}`)?.focus())
                    }}
                  >
                    {type.fields.find(field => field.key === key)?.label ?? key}: {message}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {definition && entry ? (
        <fieldset className="editormodes" aria-label="Editor view">
          <button
            type="button"
            className={cx("btn", visual && "primary")}
            aria-pressed={visual}
            onClick={() => setVisual(true)}
          >
            Edit page
          </button>
          <button
            type="button"
            className={cx("btn", !visual && "primary")}
            aria-pressed={!visual}
            disabled={sharedDirty || sharedSaving}
            onClick={() => setVisual(false)}
          >
            All fields & publishing
          </button>
          <span className="editorstate" role="status">
            {draft.recovery && mayEdit
              ? "Local draft waiting for review"
              : sharedDirty
                ? "Unsaved shared changes — save in the sidebar"
                : dirty
                  ? "Unsaved page changes"
                  : "All changes saved"}
          </span>
        </fieldset>
      ) : null}
      {definition && entry && visual ? (
        <VisualEditor
          entry={entry}
          type={type}
          definition={definition}
          initialSection={placement?.section}
          openDataset={name => go({ name: "datasets", type: name })}
          title={title}
          slug={slug}
          data={data}
          errors={errors}
          disabled={!mayEdit || locked}
          edit={edit}
          role={role}
          onSharedState={sharedState}
          onSharedSaved={(entryId, values) => {
            if (entryId !== entry.id) return
            draft.sharedSaved(values)
            setEntry(current => (current ? { ...current, data: { ...current.data, ...values } } : current))
          }}
          sharedInputs={{
            renderField: (field, value, onChange) => <FieldInput field={field} value={value} onChange={onChange} />,
            renderMenu: (items, onChange) => <SharedMenuInput value={items} onChange={onChange} />,
          }}
          openCollection={name => go({ name: "collection", type: name })}
          renderField={field =>
            field.key === "$title" ? (
              <label className="f">
                <span className="fl">Title</span>
                <input
                  value={title}
                  onChange={event => {
                    setTitle(event.target.value)
                  }}
                />
              </label>
            ) : definition.references?.[field.key] ? (
              <div className="f">
                <span className="fl">{definition.references[field.key].label}</span>
                <ReferenceField
                  field={{
                    ...field,
                    of: definition.references[field.key].type,
                    label: definition.references[field.key].label,
                  }}
                  value={data[field.key]}
                  valueKey="slug"
                  onChange={value => edit(field.key, value)}
                />
              </div>
            ) : (
              <FieldInput
                field={field}
                value={data[field.key]}
                error={errors[field.key]}
                onChange={value => edit(field.key, value)}
              />
            )
          }
          actions={
            <>
              <span className="dim2">
                {entry.status === "published"
                  ? "This page is live. Save to update it."
                  : "This page is not published yet."}
              </span>
              {canPublish ? (
                <button
                  type="button"
                  className="btn"
                  disabled={locked}
                  onClick={() => void setStatus(entry.status !== "published")}
                >
                  {entry.status === "published" ? "Take off website" : "Publish page"}
                </button>
              ) : null}
              {mayEdit ? (
                <button type="button" className="btn danger" disabled={locked} onClick={() => void remove()}>
                  <Trash2 size={14} />
                  Move to trash
                </button>
              ) : null}
            </>
          }
        />
      ) : (
        <div className="editor">
          <fieldset className="editorset" disabled={!mayEdit || locked}>
            <div className="card">
              <div className="cardbody">
                <input
                  className="titleinput"
                  aria-label={`${type.label} title`}
                  placeholder={`${type.label} title`}
                  value={title}
                  onChange={event => {
                    setTitle(event.target.value)
                    if (!entry) setSlug(slugify(event.target.value))
                  }}
                />
                <div className="slugline">
                  <span>/</span>
                  <input
                    value={slug}
                    placeholder="slug"
                    aria-label="Web address"
                    onChange={event => {
                      setSlug(event.target.value)
                    }}
                  />
                  <Hint id="entry.slug" />
                </div>
              </div>
            </div>

            <div className="card">
              <div className="cardbody">
                {type.fields.length === 0 ? (
                  <Empty title="No fields defined" hint={`Add fields to "${type.label}" to start capturing content.`} />
                ) : (
                  (ADMIN.groupFields
                    ? fieldGroups(type.fields)
                    : [{ name: null, fields: type.fields.map(field => ({ field, label: field.label })) }]
                  ).map((group, index, groups) => {
                    const inputs = group.fields.map(({ field, label }) => (
                      <FieldInput
                        key={field.key}
                        field={label === field.label ? field : { ...field, label }}
                        value={data[field.key]}
                        error={errors[field.key]}
                        onChange={value => edit(field.key, value)}
                      />
                    ))
                    if (!group.name) return <div key={`plain-${group.fields[0]?.field.key}`}>{inputs}</div>
                    const first = groups.findIndex(item => item.name !== null)
                    return (
                      <details
                        className="editorgroup"
                        key={`${group.name}-${group.fields[0]?.field.key}`}
                        open={index === first || group.fields.some(({ field }) => Boolean(errors[field.key]))}
                      >
                        <summary>{group.name}</summary>
                        <div className="editorgroupfields">{inputs}</div>
                      </details>
                    )
                  })
                )}
              </div>
            </div>
          </fieldset>

          <div className="rail">
            <div className="card">
              <div className="cardhead">
                <h3>
                  Publishing
                  <Hint id="entry.status" />
                </h3>
              </div>
              <div className="cardbody stack">
                <p className="dim">
                  {entry?.status === "published"
                    ? "This content is published. Saving changes updates the published version."
                    : entry?.status === "scheduled"
                      ? "This content will publish at its scheduled time. Saving updates what will be published."
                      : "This content is not on your website. Save your work, then publish when it is ready."}
                  <Hint id="entry.save" />
                </p>
                {entry ? (
                  <>
                    <div className="dim2">
                      Created {ago(entry.createdAt)}
                      <br />
                      Updated {ago(entry.updatedAt)}
                      {entry.publishedAt ? (
                        <>
                          <br />
                          Published {ago(entry.publishedAt)}
                        </>
                      ) : null}
                    </div>
                    {canPublish && writers.length > 0 ? (
                      <label className="field">
                        <span className="fl">
                          Credited to
                          <Hint id="entry.author" />
                        </span>
                        <select
                          value={entry.authorId ?? ""}
                          onChange={async event => {
                            try {
                              setEntry(await api.updateEntry(entry.id, { authorId: event.target.value || null }))
                              toast("Byline updated")
                            } catch (error) {
                              toast(errorOf(error), true)
                            }
                          }}
                        >
                          <option value="">Nobody</option>
                          {writers.map(writer => (
                            <option key={writer.id} value={writer.id}>
                              {writer.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    {liveUrl ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => window.open(liveUrl, "_blank", "noopener,noreferrer")}
                      >
                        <ExternalLink size={14} /> View live
                      </button>
                    ) : null}
                    {mayEdit ? (
                      canPublish && entry.status === "published" ? (
                        <button type="button" className="btn" onClick={() => setStatus(false)}>
                          Take off website
                        </button>
                      ) : canPublish ? (
                        <>
                          <button type="button" className="btn primary" onClick={() => setStatus(true)}>
                            Publish now
                          </button>
                          <details className="schedulebox">
                            <summary>Schedule for later</summary>
                            <label className="f">
                              <span className="fl">
                                Publish at
                                <Hint id="entry.schedule" />
                              </span>
                              <input
                                type="datetime-local"
                                value={scheduleAt}
                                min={localDateTime()}
                                onChange={event => setScheduleAt(event.target.value)}
                              />
                            </label>
                            <button
                              type="button"
                              className="btn"
                              disabled={!scheduleAt}
                              onClick={() => void schedule()}
                            >
                              Schedule
                            </button>
                          </details>
                          {entry.status !== "review" ? (
                            <button
                              type="button"
                              className="btn"
                              onClick={async () => {
                                try {
                                  const target = dirty ? await save() : entry
                                  if (!target) return
                                  setEntry(await api.setEntryStatus(target.id, "review"))
                                  toast("Sent for review")
                                } catch (error) {
                                  toast(errorOf(error), true)
                                }
                              }}
                            >
                              Send for review
                            </button>
                          ) : null}
                        </>
                      ) : entry.status !== "review" ? (
                        <button
                          type="button"
                          className="btn primary"
                          onClick={async () => {
                            try {
                              const target = dirty ? await save() : entry
                              if (!target) return
                              setEntry(await api.setEntryStatus(target.id, "review"))
                              toast("Sent for review")
                            } catch (error) {
                              toast(errorOf(error), true)
                            }
                          }}
                        >
                          Send for review
                        </button>
                      ) : (
                        <Note kind="info">This is waiting for an editor to review it.</Note>
                      )
                    ) : (
                      <Note kind="info">
                        {canEdit
                          ? "You can view this entry, but only its author or an editor can change it."
                          : "Your role has read-only access."}
                      </Note>
                    )}
                    {mayEdit ? (
                      <button type="button" className="btn danger" onClick={remove}>
                        <Trash2 size={14} /> Move to trash
                      </button>
                    ) : null}
                  </>
                ) : (
                  <p className="dim2">Save this {type.label.toLowerCase()} before publishing it.</p>
                )}
              </div>
            </div>

            <details className="card editdetails">
              <summary>More options</summary>
              <div className="cardbody">
                <label className="f">
                  <span className="fl">
                    Language
                    <Hint id="entry.locale" />
                  </span>
                  <input
                    type="text"
                    value={locale}
                    disabled={!mayEdit}
                    placeholder="en"
                    onChange={event => {
                      setLocale(event.target.value)
                    }}
                  />
                  <span className="fh">A language code such as en or es-MX.</span>
                </label>
                <label className="f" style={{ marginBottom: 0 }}>
                  <span className="fl">
                    Display order
                    <Hint id="entry.sortOrder" />
                  </span>
                  <input
                    type="number"
                    value={sortOrder}
                    disabled={!mayEdit}
                    onChange={event => {
                      setSortOrder(Number(event.target.value) || 0)
                    }}
                  />
                  <span className="fh">Lower numbers appear first when a site sorts by display order.</span>
                </label>
              </div>
            </details>

            {entry ? <EntryTaxonomies entryId={entry.id} canEdit={mayEdit} toast={toast} /> : null}
            {entry ? (
              <Revisions
                entry={entry}
                fields={type.fields}
                canRestore={mayEdit}
                toast={toast}
                onRestore={() => location.reload()}
              />
            ) : null}
          </div>
        </div>
      )}
    </>
  )
}

const Revisions = ({
  entry,
  fields,
  canRestore,
  toast,
  onRestore,
}: {
  entry: Entry
  fields: Field[]
  canRestore: boolean
  toast: (message: string, bad?: boolean) => void
  onRestore: () => void
}) => {
  const [items, setItems] = useState<
    { id: string; title: string; authorName: string | null; note: string | null; createdAt: string }[]
  >([])
  const [viewing, setViewing] = useState<Awaited<ReturnType<typeof api.revision>> | null>(null)

  useEffect(() => {
    api
      .revisions(entry.id)
      .then(setItems)
      .catch(() => {})
  }, [entry.id])

  if (items.length === 0) return null

  return (
    <div className="card">
      <div className="cardhead">
        <h3>
          History <Hint id="entry.revisions" />
        </h3>
      </div>
      <div className="cardbody stack" style={{ gap: 9 }}>
        {items.slice(0, 8).map(item => (
          <div className="row" key={item.id} style={{ alignItems: "flex-start" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12.5 }}>{item.note ?? "Edited"}</div>
              <div className="dim2">
                {ago(item.createdAt)}
                {item.authorName ? ` · ${item.authorName}` : ""}
              </div>
            </div>
            <div className="rowend">
              <button
                type="button"
                className="btn ghost sm"
                onClick={() =>
                  void api
                    .revision(item.id)
                    .then(setViewing)
                    .catch(error => toast(errorOf(error), true))
                }
              >
                View
              </button>
              {canRestore ? (
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={async () => {
                    if (!confirm("Restore this version? The current one is saved to history first.")) return
                    try {
                      await api.restoreRevision(item.id)
                      onRestore()
                    } catch (error) {
                      toast(errorOf(error), true)
                    }
                  }}
                >
                  Restore
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      {viewing ? (
        <Modal title={`Version from ${new Date(viewing.createdAt).toLocaleString()}`} onClose={() => setViewing(null)}>
          <div className="revisionmeta">
            <span className="pill">{viewing.status}</span>
            <strong>{viewing.title || "Untitled"}</strong>
          </div>
          {fields.map(field => {
            const before = viewing.data[field.key]
            const current = entry.data[field.key]
            const changed = JSON.stringify(before) !== JSON.stringify(current)
            return (
              <div className={cx("revisionfield", changed && "changed")} key={field.key}>
                <div className="row">
                  <strong>{field.label}</strong>
                  {changed ? <span className="pill review rowend">changed</span> : null}
                </div>
                <pre>{typeof before === "string" ? before : JSON.stringify(before ?? null, null, 2)}</pre>
              </div>
            )
          })}
        </Modal>
      ) : null}
    </div>
  )
}

const MediaLibrary = ({
  canManage,
  toast,
}: {
  canManage: boolean
  toast: (message: string, bad?: boolean) => void
}) => {
  const [items, setItems] = useState<Media[]>([])
  const [busy, setBusy] = useState(true)
  const [over, setOver] = useState(false)
  const [active, setActive] = useState<Media | null>(null)
  const [q, setQ] = useState("")
  const [type, setType] = useState("")
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const filePicker = useRef<HTMLInputElement>(null)

  const load = useCallback(() => {
    setBusy(true)
    api
      .media({ limit: 60, page, q, type })
      .then(result => {
        setItems(result.data)
        setTotal(result.meta.total)
      })
      .finally(() => setBusy(false))
  }, [page, q, type])

  useEffect(load, [load])

  const uploader = useUploader(load, message => toast(message, true))
  const upload = uploader.run

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <h1>
          Photos &amp; files <Hint id="media.library" />
        </h1>
        <div className="rowend">
          <div className="search">
            <Search size={14} />
            <input
              type="search"
              placeholder="Search files…"
              value={q}
              onChange={event => {
                setQ(event.target.value)
                setPage(1)
              }}
            />
          </div>
          <select
            aria-label="File type"
            value={type}
            style={{ width: 125 }}
            onChange={event => {
              setType(event.target.value)
              setPage(1)
            }}
          >
            <option value="">All files</option>
            <option value="image">Images</option>
            <option value="video">Videos</option>
            <option value="audio">Audio</option>
          </select>
          {canManage ? (
            <label className="btn primary">
              <Upload size={14} /> Upload
              <input ref={filePicker} type="file" multiple hidden onChange={event => upload(event.target.files)} />
            </label>
          ) : null}
        </div>
      </div>

      {canManage ? (
        <button
          type="button"
          className={cx("drop", over && "over")}
          style={{ marginBottom: 18, width: "100%", font: "inherit" }}
          onDragOver={event => {
            event.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={event => {
            event.preventDefault()
            setOver(false)
            void upload(event.dataTransfer.files)
          }}
          onClick={() => filePicker.current?.click()}
        >
          Drop files here to upload
        </button>
      ) : null}

      <UploadBar state={uploader.state} />

      {busy ? (
        <Spinner />
      ) : items.length === 0 ? (
        <div className="card">
          <Empty
            title={q || type ? "No matching files" : "No photos or files yet"}
            hint={
              q || type
                ? "Try another search or choose All files."
                : "Upload pictures and documents, then choose them when editing your website content."
            }
          />
        </div>
      ) : (
        <>
          <div className="mediagrid">
            {items.map(item => (
              <button
                type="button"
                key={item.id}
                className="mediatile"
                style={{ padding: 0, font: "inherit", textAlign: "left" }}
                onClick={() => setActive(item)}
              >
                <div className="mediathumb">
                  {item.mime.startsWith("image/") ? (
                    <img src={item.url} alt={item.alt ?? item.filename} loading="lazy" />
                  ) : (
                    <FileText size={22} />
                  )}
                </div>
                <div className="medianame">{item.filename}</div>
              </button>
            ))}
          </div>
          {total > 60 ? (
            <div className="pager mediapager">
              <span>
                {(page - 1) * 60 + 1}–{Math.min(page * 60, total)} of {total}
              </span>
              <div className="rowend">
                <button type="button" className="btn sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                <button
                  type="button"
                  className="btn sm"
                  disabled={page * 60 >= total}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          ) : null}
        </>
      )}

      {active ? (
        <MediaDetail
          item={active}
          canManage={canManage}
          onClose={() => setActive(null)}
          onChange={() => {
            setActive(null)
            load()
          }}
          toast={toast}
        />
      ) : null}
    </>
  )
}

const MediaDetail = ({
  item,
  canManage,
  onClose,
  onChange,
  toast,
}: {
  item: Media
  canManage: boolean
  onClose: () => void
  onChange: () => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const [alt, setAlt] = useState(item.alt ?? "")
  const [caption, setCaption] = useState(item.caption ?? "")
  const [folder, setFolder] = useState(item.folder ?? "")

  return (
    <Modal
      title={item.filename}
      onClose={onClose}
      footer={
        canManage ? (
          <>
            <button
              type="button"
              className="btn danger"
              onClick={async () => {
                if (!confirm(`Delete ${item.filename}?`)) return
                await api.deleteMedia(item.id).catch(error => toast(errorOf(error), true))
                onChange()
              }}
            >
              <Trash2 size={14} /> Delete
            </button>
            <button
              type="button"
              className="btn primary rowend"
              onClick={async () => {
                await api.updateMedia(item.id, { alt, caption, folder }).catch(error => toast(errorOf(error), true))
                onChange()
              }}
            >
              Save
            </button>
          </>
        ) : undefined
      }
    >
      {item.mime.startsWith("image/") ? (
        <img
          src={item.url}
          alt={item.alt ?? ""}
          style={{ width: "100%", borderRadius: 8, marginBottom: 16, background: "var(--paper3)" }}
        />
      ) : null}

      <div className="dim2" style={{ marginBottom: 14 }}>
        {item.mime} · {bytes(item.size)}
        {item.width ? ` · ${item.width}×${item.height}` : ""}
      </div>

      <label className="f">
        <span className="fl">
          Alt text
          <Hint id="media.alt" />
        </span>
        <input
          disabled={!canManage}
          value={alt}
          onChange={event => setAlt(event.target.value)}
          placeholder="Describe this image"
        />
        <span className="fh">Read aloud by screen readers and shown if the image fails to load.</span>
      </label>

      <label className="f">
        <span className="fl">
          Caption
          <Hint id="media.caption" />
        </span>
        <input disabled={!canManage} value={caption} onChange={event => setCaption(event.target.value)} />
      </label>

      <label className="f">
        <span className="fl">
          Folder
          <Hint id="media.folder" />
        </span>
        <input disabled={!canManage} value={folder} onChange={event => setFolder(event.target.value)} />
        <span className="fh">An optional label for keeping a large library organized.</span>
      </label>

      <label className="f">
        <span className="fl">
          URL
          <Hint id="media.url" />
        </span>
        <input className="mono" readOnly value={item.url} onFocus={event => event.target.select()} />
      </label>
    </Modal>
  )
}

const Plugins = ({ go, toast }: { go: (route: Route) => void; toast: (message: string, bad?: boolean) => void }) => {
  const [items, setItems] = useState<Plugin[]>([])
  const [busy, setBusy] = useState(true)

  const load = useCallback(() => {
    setBusy(true)
    api
      .plugins()
      .then(setItems)
      .finally(() => setBusy(false))
  }, [])

  useEffect(load, [load])

  const toggle = async (plugin: Plugin) => {
    try {
      if (plugin.enabled) {
        await api.disablePlugin(plugin.name)
        toast(`${plugin.label} disabled`)
      } else {
        const result = await api.enablePlugin(plugin.name)
        toast(result.enabled.length > 1 ? `Enabled ${result.enabled.join(", ")}` : `${plugin.label} enabled`)
      }
      load()
    } catch (error) {
      toast(errorOf(error), true)
    }
  }

  if (busy) return <Spinner />

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <div>
          <h1>
            Plugins
            <Hint wide id="plugins.what" />
          </h1>
          <p className="dim2">Extensions loaded from the plugins directory.</p>
        </div>
      </div>

      <div className="grid g2">
        {items.map(plugin => (
          <div className="card" key={plugin.name}>
            <div className="cardbody">
              <div className="row" style={{ marginBottom: 7 }}>
                <h3>{plugin.label}</h3>
                <span className={cx("pill rowend", plugin.enabled ? "on" : "off")}>
                  {plugin.enabled ? "enabled" : "disabled"}
                </span>
              </div>

              <p className="dim2" style={{ minHeight: 34 }}>
                {plugin.error ? <span style={{ color: "var(--bad)" }}>{plugin.error}</span> : plugin.description}
              </p>

              <div className="dim2" style={{ margin: "10px 0" }}>
                v{plugin.version}
                {plugin.author ? ` · ${plugin.author}` : ""}
                {plugin.requires.length > 0 ? ` · needs ${plugin.requires.join(", ")}` : ""}
              </div>

              {plugin.contentTypes.length > 0 ? (
                <div className="wrap" style={{ marginBottom: 12 }}>
                  {plugin.contentTypes.map(name => (
                    <span className="pill" key={name}>
                      {name}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="row">
                <button type="button" className="btn" onClick={() => toggle(plugin)} disabled={!!plugin.error}>
                  {plugin.enabled ? "Disable" : "Enable"}
                </button>
                {/* Named after where it lands. A plugin with seven panels has
                    no obvious "open", and a button that says so beats one that
                    picks silently — which reads as a bug the first time the
                    first panel is not the one you wanted. Settings wins when
                    there is one, because configuring is why you came here. */}
                {plugin.enabled && plugin.panels.length > 0
                  ? (() => {
                      const target = plugin.panels.find(p => p.kind === "settings") ?? plugin.panels[0]
                      if (!target) return null
                      return (
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => go({ name: "plugin", plugin: plugin.name, panel: target.id })}
                        >
                          {target.label}
                        </button>
                      )
                    })()
                  : null}
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

// One series, so no legend — the heading names it — and no number on every
// column. Exact values are on hover and in the tiles above; the columns are
// here to show shape. A quiet day arrives as a zero-height column rather than
// being dropped, which is what keeps the horizontal axis honest.
const Bars = ({ label, points }: { label: string; points: { label: string; value: number }[] }) => {
  const ceiling = Math.max(...points.map(point => point.value), 1)
  // Thin the axis labels rather than rotating them — 90 columns cannot each
  // carry a date, and a rotated tick is harder to read than a missing one.
  const every = Math.max(1, Math.ceil(points.length / 7))

  return (
    <div className="card">
      <div className="cardhead">
        <h2>{label}</h2>
      </div>
      <div className="cardbody">
        <div className="chart">
          {/* A point's label is its day, which is distinct within any window a
              range switch can ask for, so it keys the column on its own. */}
          {points.map(point => (
            <div className="chartcol" key={point.label} title={`${point.label}: ${point.value}`}>
              <div className="charttip">
                <strong>{point.value}</strong> {point.label}
              </div>
              {/* A bar has a 2px floor so a single view is still visible, which
                  would otherwise make a day with none look like a day with one.
                  Zero gets no bar at all; the column is still hoverable. */}
              {point.value > 0 ? (
                <div className="chartbar" style={{ height: `${(point.value / ceiling) * 100}%` }} />
              ) : null}
            </div>
          ))}
        </div>
        <div className="chartaxis">
          {points.map((point, index) => (
            <span key={point.label}>{index % every === 0 || index === points.length - 1 ? point.label : ""}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

// A "stats" panel is a plugin's dashboard. The plugin does the aggregating and
// the formatting and hands back a PluginStats payload; this only lays it out,
// which is what lets a plugin add a dashboard to a bundle built before it
// existed. See src/plugins/define.ts#PluginStats.
const StatsPanel = ({ panel, toast }: { panel: PluginPanel; toast: (message: string, bad?: boolean) => void }) => {
  const ranges = panel.ranges ?? []
  const [days, setDays] = useState<number | undefined>(ranges[0])
  const [stats, setStats] = useState<PluginStatsPayload | null>(null)
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    if (!panel.endpoint) return
    setBusy(true)
    api
      .pluginStats(panel.endpoint, days)
      .then(setStats)
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [panel.endpoint, days, toast])

  if (!panel.endpoint) return <Note kind="warn">This panel does not declare an endpoint to read from.</Note>
  if (busy && !stats) return <Spinner />
  if (!stats) return <Empty title="Nothing to show" hint={panel.description ?? "This panel returned no data."} />

  return (
    <>
      {ranges.length > 0 ? (
        <div className="row" style={{ marginBottom: 16 }}>
          {ranges.map(range => (
            <button
              type="button"
              key={range}
              className={cx("btn sm", days === range ? "primary" : "ghost")}
              onClick={() => setDays(range)}
            >
              {range} days
            </button>
          ))}
        </div>
      ) : null}

      {stats.note ? (
        <div style={{ marginBottom: 16 }}>
          <Note kind="info">
            <div className="notebody">
              <p>{emphasize(stats.note)}</p>
            </div>
          </Note>
        </div>
      ) : null}

      <div className="grid g4" style={{ marginBottom: 20 }}>
        {stats.tiles.map(tile => (
          <div className="card stat" key={tile.label}>
            <div className="statnum">{tile.value}</div>
            <div className="statlabel">{tile.label}</div>
            {tile.hint ? <div className="stathint">{tile.hint}</div> : null}
          </div>
        ))}
      </div>

      {stats.series && stats.series.points.length > 0 ? (
        <div style={{ marginBottom: 20 }}>
          <Bars label={stats.series.label} points={stats.series.points} />
        </div>
      ) : null}

      <div className="grid g2">
        {(stats.tables ?? []).map(table => (
          <div className="card" key={table.label}>
            <div className="cardhead">
              <h2>{table.label}</h2>
            </div>
            {table.rows.length === 0 ? (
              <Empty title="Nothing yet" hint="No activity in this window." />
            ) : (
              <table>
                <thead>
                  <tr>
                    {table.columns.map(column => (
                      <th key={column.key}>{column.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {/* A stats table is a top-N of something grouped — a path, a
                      referrer, an event name — so its first column is the thing
                      being counted and is distinct across rows. */}
                  {table.rows.map(row => (
                    <tr key={String(row[table.columns[0]?.key ?? ""])}>
                      {table.columns.map(column => (
                        <td key={column.key}>{String(row[column.key] ?? "—")}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
      </div>
    </>
  )
}

// A "connections" panel is a list of things that can be authorized, each in one
// of three states: no developer app registered, registered but not connected,
// or connected. The SPA owns only the three verbs — start, return, disconnect —
// and every word on a row comes from the plugin, because only the plugin knows
// what it is connecting to. See src/plugins/define.ts#PluginConnections.
const ConnectionsPanel = ({
  panel,
  toast,
}: {
  panel: PluginPanel
  toast: (message: string, bad?: boolean) => void
}) => {
  const [payload, setPayload] = useState<PluginConnectionsPayload | null>(null)
  const [busy, setBusy] = useState(true)
  const [working, setWorking] = useState("")

  const endpoint = panel.endpoint

  const load = useCallback(() => {
    if (!endpoint) return
    setBusy(true)
    api
      .pluginConnections(endpoint)
      .then(setPayload)
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [endpoint, toast])

  useEffect(load, [load])

  // The provider redirects the browser back here with the outcome on the query
  // string, because a top-level navigation is the only thing it can do. Read it
  // once, say it out loud, then strip it so a refresh does not re-announce a
  // connection made ten minutes ago.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const outcome = params.get("connected")
    if (!outcome) return

    const reason = params.get("reason") ?? ""
    toast(
      outcome === "ok" ? `Connected${reason ? ` as ${reason}` : ""}` : reason || "That connection did not complete",
      outcome !== "ok",
    )
    window.history.replaceState(null, "", window.location.pathname)
  }, [toast])

  const connect = async (id: string) => {
    if (!endpoint) return
    setWorking(id)
    try {
      // A full-page navigation, not a popup: consent screens routinely refuse
      // to render in one, and a blocked popup is indistinguishable from a
      // button that does nothing.
      window.location.href = (await api.pluginConnect(endpoint, id)).url
    } catch (error) {
      toast(errorOf(error), true)
      setWorking("")
    }
  }

  const disconnect = async (row: NonNullable<PluginConnectionsPayload["connections"][number]["connection"]>) => {
    if (!endpoint) return
    setWorking(row.id)
    try {
      await api.pluginDisconnect(endpoint, row.id)
      toast("Disconnected")
      load()
    } catch (error) {
      toast(errorOf(error), true)
    } finally {
      setWorking("")
    }
  }

  if (!endpoint) return <Note kind="warn">This panel does not declare an endpoint to read from.</Note>
  if (busy && !payload) return <Spinner />
  if (!payload) return <Empty title="Nothing to connect" hint={panel.description ?? ""} />

  const unconfigured = payload.connections.filter(row => !row.configured)

  return (
    <>
      {payload.redirectUri ? (
        <Note kind="info">
          {/* One flex child, because .note lays its children out in a row —
              three siblings here become three columns. */}
          <div className="notebody">
            <b>Redirect URI</b>
            <p>
              Register this exact value with every provider below. A mismatch is the most common reason one of these
              refuses, and it fails with a message about our request rather than yours.
            </p>
            <code className="copyable">{payload.redirectUri}</code>
          </div>
        </Note>
      ) : null}

      <div className="card">
        <div className="cardhead">
          <h2>{panel.label}</h2>
          {panel.description ? <span className="dim2">{panel.description}</span> : null}
        </div>

        <div className="conns">
          {payload.connections.map(row => {
            const live = row.connection
            const stale = live?.error ?? null

            return (
              <div className="conn" key={row.id}>
                <div className="conninfo">
                  <div className="connname">
                    {row.label}
                    {live && !stale ? <span className="pill ok">Connected</span> : null}
                    {stale ? <span className="pill bad">Needs attention</span> : null}
                    {!row.configured ? <span className="pill">No app registered</span> : null}
                  </div>

                  <div className="connmeta">
                    {stale ? (
                      stale
                    ) : live ? (
                      <>
                        {live.account ? `${live.account} · ` : ""}
                        connected {ago(live.connectedAt)}
                        {live.expiresAt ? ` · renews ${ago(live.expiresAt)}` : " · does not expire"}
                      </>
                    ) : row.configured ? (
                      (row.scopes ?? []).join(" · ") || "Not connected"
                    ) : (
                      (row.hint ?? (
                        <>
                          Set <code>SOCIAL_OAUTH_{row.id.toUpperCase()}_CLIENT_ID</code> and <code>_CLIENT_SECRET</code>{" "}
                          to offer this one.
                        </>
                      ))
                    )}
                  </div>
                </div>

                <div className="row">
                  {row.configured ? (
                    <button
                      type="button"
                      className={cx("btn sm", live ? "ghost" : "primary")}
                      disabled={working === row.id}
                      onClick={() => connect(row.id)}
                    >
                      {live ? "Reconnect" : "Connect"}
                    </button>
                  ) : null}
                  {live ? (
                    <button
                      type="button"
                      className="btn sm ghost danger"
                      disabled={working === live.id}
                      onClick={() => disconnect(live)}
                    >
                      Disconnect
                    </button>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {unconfigured.length === payload.connections.length ? (
        <Note kind="warn">
          <div className="notebody">
            <b>Nothing is connectable yet</b>
            <p>
              Each of these needs a developer app registered with that network, against the redirect URI above. Most
              take a day or two to be approved. Add the id and secret to your environment and the network appears here
              ready to connect.
            </p>
          </div>
        </Note>
      ) : null}
    </>
  )
}

// A "guide" panel is the screen for the person who did not build the site: a
// walkthrough that knows how far along it is and collects what it asks for
// where it asks for it. Every word, every value, and the whole notion of "done"
// comes from the plugin — see src/plugins/define.ts#PluginGuide — and this owns
// four verbs: follow a link, save an answer, pick from a list, start a
// connection.
//
// It is deliberately a page rather than the modal the social guides use. Those
// are read once and closed; this one is worked through, comes back to be
// finished later, and has to still be there when somebody returns from a
// consent screen.
const GuideStepView = ({
  step,
  busy,
  onSave,
  onConnect,
}: {
  step: PluginGuideStep
  busy: boolean
  onSave: (endpoint: string, value: string) => Promise<void>
  onConnect: (endpoint: string, id: string) => void
}) => {
  // null means untouched, which is not the same as emptied — a stored value has
  // to be clearable, and an input that falls back to it whenever the box is
  // empty cannot be cleared at all.
  const [typed, setTyped] = useState<string | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)

  const input = step.input
  const choices = step.choices
  const connect = step.connect
  const picked = chosen ?? choices?.selected ?? ""
  // A secret is never echoed back, so its box starts empty however much is
  // stored behind it.
  const shown = typed ?? (input?.secret ? "" : (input?.value ?? ""))

  return (
    <li className={cx("guidestep", step.done === true && "isdone")}>
      <b>
        {step.done === undefined ? null : (
          <span className={cx("stepmark", step.done && "ok")}>{step.done ? <Check size={11} /> : null}</span>
        )}
        {step.title}
      </b>
      <p>{emphasize(step.body)}</p>

      {step.copy ? <code className="copyable">{step.copy}</code> : null}

      {input ? (
        <div className="guidechoice">
          <input
            type={input.secret ? "password" : "text"}
            autoComplete="off"
            spellCheck={false}
            placeholder={input.placeholder ?? ""}
            value={shown}
            onChange={event => setTyped(event.target.value)}
          />
          <button
            type="button"
            className="btn sm primary"
            disabled={busy || typed === null}
            onClick={async () => {
              await onSave(input.endpoint, shown)
              // Dropped rather than kept, so the reloaded step decides what the
              // box says — and a secret is not left sitting in the DOM.
              setTyped(null)
            }}
          >
            {input.action ?? "Save"}
          </button>
        </div>
      ) : null}

      {choices ? (
        choices.options.length === 0 ? (
          <p className="dim2">{choices.empty ?? "There is nothing to choose from yet."}</p>
        ) : (
          <div className="guidechoice">
            <select value={picked} onChange={event => setChosen(event.target.value)}>
              <option value="">Choose one…</option>
              {choices.options.map(option => (
                <option key={option.value} value={option.value}>
                  {option.hint ? `${option.label} — ${option.hint}` : option.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn sm primary"
              disabled={busy || picked === "" || picked === choices.selected}
              onClick={() => onSave(choices.endpoint, picked)}
            >
              {picked !== "" && picked === choices.selected ? "In use" : "Use this one"}
            </button>
          </div>
        )
      ) : null}

      {connect || step.link ? (
        <div className="row">
          {connect ? (
            <button
              type="button"
              className="btn sm primary guidelink"
              disabled={busy}
              onClick={() => onConnect(connect.endpoint, connect.id)}
            >
              {connect.label}
            </button>
          ) : null}
          {step.link ? (
            <a className="btn sm guidelink" href={step.link.url} target="_blank" rel="noreferrer noopener">
              {step.link.label} <ExternalLink size={13} />
            </a>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

const GuidePanel = ({ panel, toast }: { panel: PluginPanel; toast: (message: string, bad?: boolean) => void }) => {
  const [payload, setPayload] = useState<PluginGuidePayload | null>(null)
  const [busy, setBusy] = useState(true)
  const [working, setWorking] = useState(false)

  const endpoint = panel.endpoint

  const load = useCallback(() => {
    if (!endpoint) return
    setBusy(true)
    api
      .pluginGuide(endpoint)
      .then(setPayload)
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [endpoint, toast])

  useEffect(load, [load])

  // Where somebody lands coming back from a provider's consent screen, so it
  // reads the same return leg a connections panel does. Said once, then wiped
  // off the URL so a refresh does not re-announce it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const outcome = params.get("connected")
    if (!outcome) return

    const reason = params.get("reason") ?? ""
    toast(
      outcome === "ok" ? `Connected${reason ? ` as ${reason}` : ""}` : reason || "That did not finish",
      outcome !== "ok",
    )
    window.history.replaceState(null, "", window.location.pathname)
  }, [toast])

  const save = async (target: string, value: string) => {
    setWorking(true)
    try {
      await api.pluginGuideChoose(target, value)
      toast("Saved")
      load()
    } catch (error) {
      toast(errorOf(error), true)
    } finally {
      setWorking(false)
    }
  }

  const connect = async (target: string, id: string) => {
    setWorking(true)
    try {
      // A full-page navigation, not a popup: consent screens routinely refuse
      // to render in one, and a blocked popup is indistinguishable from a
      // button that does nothing.
      window.location.href = (await api.pluginConnect(target, id)).url
    } catch (error) {
      toast(errorOf(error), true)
      setWorking(false)
    }
  }

  if (!endpoint) return <Note kind="warn">This panel does not declare an endpoint to read from.</Note>
  if (busy && !payload) return <Spinner />
  if (!payload) return <Empty title="Nothing to set up" hint={panel.description ?? ""} />

  const required = payload.parts.filter(part => !part.optional).flatMap(part => part.steps)
  const checkable = required.filter(step => step.done !== undefined)
  const done = checkable.filter(step => step.done).length
  const finished = checkable.length > 0 && done === checkable.length

  return (
    <>
      <div className="card">
        <div className="cardhead">
          <h2>{panel.label}</h2>
          {checkable.length > 0 ? (
            <span className={cx("pill", finished && "ok")}>
              {finished ? "All set" : `${done} of ${checkable.length} done`}
            </span>
          ) : null}
        </div>
        <div className="cardbody">
          <p className="guidelead">{payload.summary}</p>
        </div>
      </div>

      {payload.parts.map(part => {
        const steps = part.steps.filter(step => step.done !== undefined)
        const complete = steps.length > 0 && steps.every(step => step.done)

        return (
          <div className="card" key={part.title} style={{ marginTop: 16 }}>
            <div className="cardhead">
              <h2>{part.title}</h2>
              {part.optional ? <span className="pill">Optional</span> : null}
              {complete ? <span className="pill ok">Done</span> : null}
            </div>
            <div className="cardbody">
              <div className="guide">
                {part.summary ? <p className="guidelead">{emphasize(part.summary)}</p> : null}
                {part.time ? (
                  <div className="guidetime">
                    <Clock size={13} /> {part.time}
                  </div>
                ) : null}

                <ol className="guidesteps">
                  {part.steps.map(step => (
                    <GuideStepView key={step.title} step={step} busy={working} onSave={save} onConnect={connect} />
                  ))}
                </ol>
              </div>
            </div>
          </div>
        )
      })}

      {payload.gotchas && payload.gotchas.length > 0 ? (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="cardhead">
            <h2>What usually goes wrong</h2>
          </div>
          <div className="cardbody">
            <div className="guide">
              <ul className="guidegotchas">
                {payload.gotchas.map(gotcha => (
                  <li key={gotcha.slice(0, 32)}>
                    <AlertTriangle size={13} />
                    <span>{emphasize(gotcha)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}

// A `secret` plugin setting. The input is always empty and the stored value is
// only ever a placeholder, because there is nothing here to edit — a credential
// is replaced, not amended, and a box pre-filled with four bullets is one a
// person has to clear before they can type. Saving an untouched field leaves
// what is stored alone; Remove is the only way to empty one.
const SecretInput = ({
  setting,
  hint,
  value,
  onChange,
}: {
  setting: PluginSetting
  hint: string
  value: unknown
  onChange: (value: unknown) => void
}) => {
  const stored = hint !== ""
  const cleared = value === null

  return (
    <fieldset className="f">
      <legend className="fl">
        {setting.label}
        {stored && !cleared ? (
          <span className="pill ok">
            <Lock size={10} /> Saved
          </span>
        ) : null}
      </legend>
      <div className="row">
        <input
          id={`f-${setting.key}`}
          aria-label={setting.label}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            cleared
              ? "Removed — press Save settings to confirm"
              : stored
                ? `${hint} — paste a new one to replace it`
                : ""
          }
          value={typeof value === "string" ? value : ""}
          onChange={event => onChange(event.target.value)}
        />
        {stored && !cleared ? (
          <button type="button" className="btn sm ghost danger" onClick={() => onChange(null)}>
            Remove
          </button>
        ) : null}
      </div>
      {setting.help ? <span className="fh">{setting.help}</span> : null}
      {setting.find ? <span className="fh">{emphasize(setting.find)}</span> : null}
    </fieldset>
  )
}

const panelRole = (panel: PluginPanel): "author" | "editor" | "admin" =>
  panel.kind === "page" ? (panel.role ?? "admin") : "admin"

// A page panel: the plugin's own module, imported at runtime and given this
// element. See PluginPageHost in src/plugins/define.ts for what it is handed.
//
// Mounted once per panel (the caller keys on it). Navigation inside the page
// arrives as `update`, not a remount, so the page keeps whatever it has loaded.
const PagePanel = ({
  plugin,
  panel,
  rest,
  role,
  go,
  toast,
}: {
  plugin: string
  panel: PluginPanel
  rest: string
  role: string
  go: (route: Route) => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const element = useRef<HTMLDivElement>(null)
  const handle = useRef<PluginPageHandle | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  // The mount effect runs once; these refs are how it reads the current values
  // without re-running, which would tear the page down on every navigation.
  const current = useRef({ rest, go, toast })
  current.current = { rest, go, toast }

  useEffect(() => {
    const target = element.current
    if (!target || !panel.module) return
    let gone = false
    const own = `/ext/${plugin}/`
    const host: PluginPageHost = {
      get path() {
        return current.current.rest
      },
      navigate: next => current.current.go({ name: "plugin", plugin, panel: panel.id, rest: next.replace(/^\/+/, "") }),
      request: (path, options) => request(path.startsWith("/") ? path : `${own}${path}`, options),
      toast: (message, bad) => current.current.toast(message, bad),
      role,
    }

    import(/* webpackIgnore: true */ panel.module)
      .then((module: { default?: PluginPage; mount?: PluginPage }) => {
        if (gone) return
        const mount = module.mount ?? module.default
        if (typeof mount !== "function") throw new Error("The page module exports no mount function.")
        handle.current = mount(target, host) ?? null
      })
      .catch(error => {
        if (!gone) setFailed(errorOf(error))
      })

    return () => {
      gone = true
      handle.current?.unmount?.()
      handle.current = null
      target.replaceChildren()
    }
  }, [plugin, panel.id, panel.module, role])

  useEffect(() => {
    handle.current?.update?.(rest)
  }, [rest])

  if (!panel.module) return <Note kind="warn">This panel does not declare a module to load.</Note>
  return (
    <>
      {failed ? <Note kind="warn">{`This screen could not load: ${failed}`}</Note> : null}
      <div ref={element} className="pluginpage" />
    </>
  )
}

// Plugins cannot ship React into a bundle that was built before they existed,
// so they describe panels declaratively and this renders them — or, for a
// "page", import the plugin's own module. See src/plugins/define.ts#PluginPanel.
const PluginPanelView = ({
  plugin,
  panel,
  types,
  go,
  toast,
}: {
  plugin: Plugin
  panel: PluginPanel
  types: ContentType[]
  go: (route: Route) => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const [values, setValues] = useState<Record<string, unknown>>(plugin.settingsValues ?? {})
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [busy, setBusy] = useState(panel.kind === "table")

  useEffect(() => {
    if (panel.kind !== "table" || !panel.endpoint) return
    setBusy(true)
    api
      .pluginTable(panel.endpoint)
      .then(setRows)
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [panel.kind, panel.endpoint, toast])

  if (panel.kind === "collection") {
    const type = types.find(t => t.name === panel.contentType)
    if (!type) return <Note kind="warn">This panel points at a content type that is not installed.</Note>
    return <Collection key={type.name} type={type} canWrite go={go} />
  }

  if (panel.kind === "stats") return <StatsPanel panel={panel} toast={toast} />

  if (panel.kind === "connections") return <ConnectionsPanel panel={panel} toast={toast} />

  if (panel.kind === "guide") return <GuidePanel panel={panel} toast={toast} />

  if (panel.kind === "table") {
    const columns = panel.columns ?? []
    return (
      <div className="card">
        <div className="cardhead">
          <h2>{panel.label}</h2>
        </div>
        {busy ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <Empty title="Nothing yet" hint={panel.description ?? "This panel has no records."} />
        ) : (
          <table>
            <thead>
              <tr>
                {columns.map(column => (
                  <th key={column.key}>{column.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={(row.id as string) ?? `row${index}`}>
                  {columns.map(column => (
                    <td key={column.key}>
                      {column.key.endsWith("At") ? ago(row[column.key] as string) : String(row[column.key] ?? "—")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    )
  }

  return (
    <div className="card">
      <div className="cardhead">
        <h2>{panel.label}</h2>
      </div>
      <div className="cardbody">
        {panel.description ? (
          <p className="dim2" style={{ marginBottom: 16 }}>
            {panel.description}
          </p>
        ) : null}

        {plugin.settings.length === 0 ? (
          <Empty title="No settings" hint="This plugin does not expose any options." />
        ) : (
          <>
            {plugin.settings.map(setting =>
              setting.type === "secret" ? (
                <SecretInput
                  key={setting.key}
                  setting={setting}
                  // The API hands back four characters of a stored secret and
                  // nothing else, so what arrived is the placeholder; what the
                  // person types is the only thing that ever leaves as a value.
                  hint={
                    typeof plugin.settingsValues?.[setting.key] === "string"
                      ? (plugin.settingsValues[setting.key] as string)
                      : ""
                  }
                  value={values[setting.key] === plugin.settingsValues?.[setting.key] ? "" : values[setting.key]}
                  onChange={value => setValues(current => ({ ...current, [setting.key]: value }))}
                />
              ) : (
                <FieldInput
                  key={setting.key}
                  field={{
                    key: setting.key,
                    type: setting.type,
                    label: setting.label,
                    help: setting.help,
                    options: setting.options,
                  }}
                  value={values[setting.key] ?? setting.default}
                  onChange={value => setValues(current => ({ ...current, [setting.key]: value }))}
                />
              ),
            )}
            <button
              type="button"
              className="btn primary"
              onClick={async () => {
                try {
                  await api.savePluginSettings(plugin.name, values)
                  toast("Settings saved")
                } catch (error) {
                  toast(errorOf(error), true)
                }
              }}
            >
              Save settings
            </button>
          </>
        )}
      </div>
    </div>
  )
}

const TaxonomiesScreen = ({ toast }: { toast: (message: string, bad?: boolean) => void }) => {
  const [groups, setGroups] = useState<Taxonomy[]>([])
  const [selectedName, setSelectedName] = useState("")
  const [terms, setTerms] = useState<Term[]>([])
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [groupForm, setGroupForm] = useState({ label: "", hierarchical: false })
  const [termForm, setTermForm] = useState({ id: "", label: "", description: "", parentId: "" })
  const [busy, setBusy] = useState(true)

  const loadGroups = useCallback(async () => {
    const next = await api.taxonomies()
    setGroups(next)
    setSelectedName(current => (next.some(group => group.name === current) ? current : (next[0]?.name ?? "")))
    setBusy(false)
  }, [])

  const loadTerms = useCallback(async () => {
    if (!selectedName) {
      setTerms([])
      return
    }
    setTerms(await api.terms(selectedName))
  }, [selectedName])

  useEffect(() => {
    void loadGroups().catch(error => {
      toast(errorOf(error), true)
      setBusy(false)
    })
  }, [loadGroups, toast])

  useEffect(() => {
    void loadTerms().catch(error => toast(errorOf(error), true))
  }, [loadTerms, toast])

  const selected = groups.find(group => group.name === selectedName)
  const resetTerm = () => setTermForm({ id: "", label: "", description: "", parentId: "" })

  if (busy) return <Spinner />

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <div>
          <h1>
            Categories
            <Hint wide id="taxonomy.what" />
          </h1>
          <p className="dim2">Organize content into groups visitors can browse and filter.</p>
        </div>
        <button type="button" className="btn primary rowend" onClick={() => setCreatingGroup(true)}>
          <Plus size={14} /> New group
        </button>
      </div>

      {groups.length === 0 ? (
        <div className="card">
          <Empty
            title="No category groups yet"
            hint="Create something like Product categories, Topics, or Regions, then add choices inside it."
            action={
              <button type="button" className="btn primary" onClick={() => setCreatingGroup(true)}>
                <Plus size={14} /> Create a category group
              </button>
            }
          />
        </div>
      ) : (
        <div className="configsplit">
          <aside className="configlist">
            {groups.map(group => (
              <button
                type="button"
                key={group.id}
                className={cx("configlistitem", selectedName === group.name && "on")}
                onClick={() => {
                  setSelectedName(group.name)
                  resetTerm()
                }}
              >
                <span>{group.label}</span>
                <small>{group.hierarchical ? "Nested" : "Flat"}</small>
              </button>
            ))}
          </aside>

          {selected ? (
            <div className="stack">
              <section className="card">
                <div className="cardhead">
                  <div>
                    <h2>{selected.label}</h2>
                    <p className="dim2">
                      {terms.length} {terms.length === 1 ? "choice" : "choices"}
                    </p>
                  </div>
                  {!selected.ownerPlugin ? (
                    <button
                      type="button"
                      className="btn danger sm rowend"
                      onClick={async () => {
                        if (!confirm(`Delete ${selected.label} and all its choices?`)) return
                        try {
                          await api.deleteTaxonomy(selected.name)
                          await loadGroups()
                          toast(`${selected.label} deleted`)
                        } catch (error) {
                          toast(errorOf(error), true)
                        }
                      }}
                    >
                      Delete group
                    </button>
                  ) : (
                    <span className="pill rowend">{selected.ownerPlugin} plugin</span>
                  )}
                </div>
                {terms.length === 0 ? (
                  <Empty
                    title="No choices yet"
                    hint={`Add the first choice editors can assign under ${selected.label}.`}
                  />
                ) : (
                  <div className="termlist">
                    {terms.map(term => (
                      <div className="termrow" key={term.id}>
                        <div>
                          <strong>{term.label}</strong>
                          <div className="dim2">
                            {term.parentId
                              ? `${terms.find(parent => parent.id === term.parentId)?.label ?? "Nested"} / `
                              : ""}
                            {term.slug}
                          </div>
                        </div>
                        <div className="rowend">
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() =>
                              setTermForm({
                                id: term.id,
                                label: term.label,
                                description: term.description ?? "",
                                parentId: term.parentId ?? "",
                              })
                            }
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn danger sm"
                            onClick={async () => {
                              if (!confirm(`Delete ${term.label}? It will be removed from every entry.`)) return
                              try {
                                await api.deleteTerm(term.id)
                                await loadTerms()
                              } catch (error) {
                                toast(errorOf(error), true)
                              }
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <form
                className="card cardbody"
                onSubmit={async event => {
                  event.preventDefault()
                  try {
                    if (termForm.id) {
                      await api.updateTerm(termForm.id, {
                        label: termForm.label,
                        description: termForm.description || undefined,
                      })
                      toast("Choice updated")
                    } else {
                      await api.createTerm(selected.name, {
                        label: termForm.label,
                        description: termForm.description || undefined,
                        parentId: termForm.parentId || undefined,
                      })
                      toast("Choice added")
                    }
                    resetTerm()
                    await loadTerms()
                  } catch (error) {
                    toast(errorOf(error), true)
                  }
                }}
              >
                <div className="formheading">
                  <h3>{termForm.id ? "Edit choice" : "Add a choice"}</h3>
                  {termForm.id ? (
                    <button type="button" className="btn ghost sm rowend" onClick={resetTerm}>
                      Cancel editing
                    </button>
                  ) : null}
                </div>
                <label className="f">
                  <span className="fl">Label</span>
                  <input
                    type="text"
                    value={termForm.label}
                    placeholder="Coffee"
                    required
                    onChange={event => setTermForm(current => ({ ...current, label: event.target.value }))}
                  />
                </label>
                {selected.hierarchical && !termForm.id ? (
                  <label className="f">
                    <span className="fl">
                      Parent choice
                      <Hint id="term.parent" />
                    </span>
                    <select
                      value={termForm.parentId}
                      onChange={event => setTermForm(current => ({ ...current, parentId: event.target.value }))}
                    >
                      <option value="">None—top level</option>
                      {terms.map(term => (
                        <option key={term.id} value={term.id}>
                          {term.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="f">
                  <span className="fl">Description</span>
                  <textarea
                    rows={2}
                    value={termForm.description}
                    placeholder="Optional note for editors or your website"
                    onChange={event => setTermForm(current => ({ ...current, description: event.target.value }))}
                  />
                </label>
                <button type="submit" className="btn primary">
                  {termForm.id ? "Save choice" : "Add choice"}
                </button>
              </form>
            </div>
          ) : null}
        </div>
      )}

      {creatingGroup ? (
        <Modal
          title="New category group"
          onClose={() => setCreatingGroup(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCreatingGroup(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={async () => {
                  try {
                    const created = await api.createTaxonomy(groupForm)
                    await loadGroups()
                    setSelectedName(created.name)
                    setCreatingGroup(false)
                    setGroupForm({ label: "", hierarchical: false })
                    toast(`${created.label} created`)
                  } catch (error) {
                    toast(errorOf(error), true)
                  }
                }}
              >
                Create group
              </button>
            </>
          }
        >
          <label className="f">
            <span className="fl">Name</span>
            <input
              type="text"
              value={groupForm.label}
              placeholder="Product categories"
              onChange={event => setGroupForm(current => ({ ...current, label: event.target.value }))}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={groupForm.hierarchical}
              onChange={event => setGroupForm(current => ({ ...current, hierarchical: event.target.checked }))}
            />
            <span>Allow choices inside other choices</span>
          </label>
          <Hint id="taxonomy.hierarchical" />
        </Modal>
      ) : null}
    </>
  )
}

type EditableMenuItem = Omit<MenuItem, "children"> & { key: string; children?: EditableMenuItem[] }

const editableMenuItems = (items: MenuItem[]): EditableMenuItem[] =>
  items.map(item => ({
    ...item,
    key: crypto.randomUUID(),
    children: item.children ? editableMenuItems(item.children) : undefined,
  }))

const storedMenuItems = (items: EditableMenuItem[]): MenuItem[] =>
  items.map(({ key: _, children, ...item }) => ({
    ...item,
    ...(children && children.length > 0 ? { children: storedMenuItems(children) } : {}),
  }))

const newMenuItem = (): EditableMenuItem => ({ key: crypto.randomUUID(), label: "New link", url: "/" })

const MenuItemEditor = ({
  item,
  index,
  count,
  depth,
  nested = true,
  onChange,
  onRemove,
  onMove,
}: {
  item: EditableMenuItem
  index: number
  count: number
  depth: number
  nested?: boolean
  onChange: (item: EditableMenuItem) => void
  onRemove: () => void
  onMove: (direction: -1 | 1) => void
}) => {
  const children = item.children ?? []
  return (
    <div className={cx("menuitemeditor", depth > 0 && "nested")}>
      <div className="menuitemfields">
        <label className="f">
          <span className="fl">Label</span>
          <input type="text" value={item.label} onChange={event => onChange({ ...item, label: event.target.value })} />
        </label>
        <MenuLink
          item={item}
          onChange={next => onChange({ ...item, label: next.label, url: next.url, entryId: next.entryId })}
        />
        <label className="check menuitemtarget">
          <input
            type="checkbox"
            checked={item.target === "_blank"}
            onChange={event => onChange({ ...item, target: event.target.checked ? "_blank" : "_self" })}
          />
          <span>Open in a new tab</span>
        </label>
      </div>
      <div className="menuitemactions">
        <button
          type="button"
          className="btn ghost sm"
          disabled={index === 0}
          onClick={() => onMove(-1)}
          aria-label="Move up"
        >
          <ArrowUp size={14} />
        </button>
        <button
          type="button"
          className="btn ghost sm"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
          aria-label="Move down"
        >
          <ArrowDown size={14} />
        </button>
        {nested && depth < 3 ? (
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => onChange({ ...item, children: [...children, newMenuItem()] })}
          >
            <Plus size={13} /> Sub-link
          </button>
        ) : null}
        <button type="button" className="btn ghost sm" onClick={onRemove} aria-label="Remove link">
          <Trash2 size={14} />
        </button>
      </div>
      {children.length > 0 ? (
        <div className="menuchildren">
          {children.map((child, childIndex) => (
            <MenuItemEditor
              key={child.key}
              item={child}
              index={childIndex}
              count={children.length}
              depth={depth + 1}
              onChange={next =>
                onChange({
                  ...item,
                  children: children.map((value, position) => (position === childIndex ? next : value)),
                })
              }
              onRemove={() =>
                onChange({ ...item, children: children.filter((_, position) => position !== childIndex) })
              }
              onMove={direction => {
                const target = childIndex + direction
                if (target < 0 || target >= children.length) return
                const next = [...children]
                ;[next[childIndex], next[target]] = [
                  next[target] as EditableMenuItem,
                  next[childIndex] as EditableMenuItem,
                ]
                onChange({ ...item, children: next })
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

const SharedMenuInput = ({ value, onChange }: { value: MenuItem[]; onChange: (items: MenuItem[]) => void }) => {
  const [items, setItems] = useState(() => editableMenuItems(value))
  const change = (next: EditableMenuItem[]) => {
    setItems(next)
    onChange(storedMenuItems(next))
  }
  return (
    <div className="menuitems">
      {items.map((item, index) => (
        <MenuItemEditor
          key={item.key}
          item={item}
          index={index}
          count={items.length}
          depth={0}
          nested={false}
          onChange={next => change(items.map((value, at) => (at === index ? next : value)))}
          onRemove={() => change(items.filter((_, at) => at !== index))}
          onMove={direction => {
            const next = [...items]
            const target = index + direction
            if (target < 0 || target >= items.length) return
            const moved = next[index]
            const other = next[target]
            if (!moved || !other) return
            next[index] = other
            next[target] = moved
            change(next)
          }}
        />
      ))}
      <button type="button" className="btn" onClick={() => change([...items, newMenuItem()])}>
        <Plus size={14} /> Add a link
      </button>
    </div>
  )
}

const MenusScreen = ({ toast }: { toast: (message: string, bad?: boolean) => void }) => {
  const [menus, setMenus] = useState<Awaited<ReturnType<typeof api.menus>>>([])
  const [selectedName, setSelectedName] = useState("")
  const [label, setLabel] = useState("")
  const [items, setItems] = useState<EditableMenuItem[]>([])
  const [creating, setCreating] = useState(false)
  const [newLabel, setNewLabel] = useState("")
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(true)
  useUnsavedWarning(dirty)

  const load = useCallback(async () => {
    const next = await api.menus()
    setMenus(next)
    setSelectedName(current => (next.some(menu => menu.name === current) ? current : (next[0]?.name ?? "")))
    setBusy(false)
  }, [])

  useEffect(() => {
    void load().catch(error => {
      toast(errorOf(error), true)
      setBusy(false)
    })
  }, [load, toast])

  const selected = menus.find(menu => menu.name === selectedName)
  useEffect(() => {
    if (!selected) return
    setLabel(selected.label)
    setItems(editableMenuItems(selected.items))
    setDirty(false)
  }, [selected])

  if (busy) return <Spinner />

  const setLinks = (next: EditableMenuItem[]) => {
    setItems(next)
    setDirty(true)
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <div>
          <h1>
            Menus
            <Hint id="menus.what" />
          </h1>
          <p className="dim2">Build navigation your website can place in its header, footer, or anywhere else.</p>
        </div>
        <button type="button" className="btn primary rowend" onClick={() => setCreating(true)}>
          <Plus size={14} /> New menu
        </button>
      </div>

      {menus.length === 0 ? (
        <div className="card">
          <Empty
            title="No menus yet"
            hint="Create a menu, add links in the order visitors should see them, and your site can render it."
            action={
              <button type="button" className="btn primary" onClick={() => setCreating(true)}>
                <Plus size={14} /> Create a menu
              </button>
            }
          />
        </div>
      ) : (
        <div className="configsplit">
          <aside className="configlist">
            {menus.map(menu => (
              <button
                type="button"
                key={menu.id}
                className={cx("configlistitem", selectedName === menu.name && "on")}
                onClick={() => {
                  if (dirty && !confirm("Switch menus without saving your changes?")) return
                  setSelectedName(menu.name)
                }}
              >
                <span>{menu.label}</span>
                <small>
                  {menu.items.length} {menu.items.length === 1 ? "link" : "links"}
                </small>
              </button>
            ))}
          </aside>

          {selected ? (
            <div>
              <div className="buildertop" style={{ marginBottom: 14 }}>
                <label className="menutitle">
                  <span className="definitionlabel">Menu name</span>
                  <input
                    value={label}
                    onChange={event => {
                      setLabel(event.target.value)
                      setDirty(true)
                    }}
                  />
                </label>
                <div className="builderactions">
                  <button
                    type="button"
                    className="btn danger"
                    onClick={async () => {
                      if (!confirm(`Delete ${selected.label}?`)) return
                      try {
                        await api.deleteMenu(selected.name)
                        await load()
                        toast(`${selected.label} deleted`)
                      } catch (error) {
                        toast(errorOf(error), true)
                      }
                    }}
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={!dirty}
                    onClick={async () => {
                      try {
                        await api.saveMenu(selected.name, label, storedMenuItems(items))
                        await load()
                        toast("Menu saved")
                      } catch (error) {
                        toast(errorOf(error), true)
                      }
                    }}
                  >
                    {dirty ? "Save menu" : "Saved"}
                  </button>
                </div>
              </div>

              {items.length === 0 ? (
                <div className="card">
                  <Empty
                    title="This menu is empty"
                    hint="Add the first link. You can nest sub-links under it later."
                    action={
                      <button type="button" className="btn primary" onClick={() => setLinks([newMenuItem()])}>
                        <Plus size={14} /> Add the first link
                      </button>
                    }
                  />
                </div>
              ) : (
                <div className="menuitems">
                  {items.map((item, index) => (
                    <MenuItemEditor
                      key={item.key}
                      item={item}
                      index={index}
                      count={items.length}
                      depth={0}
                      onChange={next => setLinks(items.map((value, position) => (position === index ? next : value)))}
                      onRemove={() => setLinks(items.filter((_, position) => position !== index))}
                      onMove={direction => {
                        const target = index + direction
                        if (target < 0 || target >= items.length) return
                        const next = [...items]
                        ;[next[index], next[target]] = [
                          next[target] as EditableMenuItem,
                          next[index] as EditableMenuItem,
                        ]
                        setLinks(next)
                      }}
                    />
                  ))}
                  <button type="button" className="btn" onClick={() => setLinks([...items, newMenuItem()])}>
                    <Plus size={14} /> Add link
                  </button>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {creating ? (
        <Modal
          title="New menu"
          onClose={() => setCreating(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCreating(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={async () => {
                  try {
                    const created = await api.createMenu(newLabel)
                    await load()
                    setSelectedName(created.name)
                    setCreating(false)
                    setNewLabel("")
                  } catch (error) {
                    toast(errorOf(error), true)
                  }
                }}
              >
                Create menu
              </button>
            </>
          }
        >
          <label className="f">
            <span className="fl">Name</span>
            <input value={newLabel} placeholder="Main navigation" onChange={event => setNewLabel(event.target.value)} />
          </label>
        </Modal>
      ) : null}
    </>
  )
}

const TrashScreen = ({
  types,
  canPurgeEntries,
  canPurgeMedia,
  toast,
}: {
  types: ContentType[]
  canPurgeEntries: boolean
  canPurgeMedia: boolean
  toast: (message: string, bad?: boolean) => void
}) => {
  const [tab, setTab] = useState<"entries" | "media">("entries")
  const [entryItems, setEntryItems] = useState<Entry[]>([])
  const [mediaItems, setMediaItems] = useState<Media[]>([])
  const [busy, setBusy] = useState(true)

  const load = useCallback(async () => {
    setBusy(true)
    const [nextEntries, nextMedia] = await Promise.all([api.trashEntries(), api.trashMedia()])
    setEntryItems(nextEntries)
    setMediaItems(nextMedia)
    setBusy(false)
  }, [])

  useEffect(() => {
    void load().catch(error => {
      toast(errorOf(error), true)
      setBusy(false)
    })
  }, [load, toast])

  return (
    <>
      <div style={{ marginBottom: 18 }}>
        <h1>
          Trash
          <Hint id="trash.what" />
        </h1>
        <p className="dim2">Restore something deleted by mistake, or remove it permanently.</p>
      </div>
      <div className="tabs">
        <button type="button" className={cx("tab", tab === "entries" && "on")} onClick={() => setTab("entries")}>
          Content ({entryItems.length})
        </button>
        <button type="button" className={cx("tab", tab === "media" && "on")} onClick={() => setTab("media")}>
          Media ({mediaItems.length})
        </button>
      </div>

      <div className="card tablewrap">
        {busy ? (
          <Spinner />
        ) : tab === "entries" ? (
          entryItems.length === 0 ? (
            <Empty
              title="No deleted content"
              hint="Entries moved to trash will wait here until you restore or permanently delete them."
            />
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Content type</th>
                  <th>Deleted</th>
                  <th aria-label="Actions" style={{ width: 210 }} />
                </tr>
              </thead>
              <tbody>
                {entryItems.map(entry => (
                  <tr key={entry.id}>
                    <td style={{ fontWeight: 550 }}>{entry.title || "Untitled"}</td>
                    <td className="dim">
                      {types.find(type => type.id === entry.contentTypeId)?.label ?? "Unknown content"}
                    </td>
                    <td className="dim2">{ago(entry.deletedAt)}</td>
                    <td>
                      <div className="row">
                        <button
                          type="button"
                          className="btn sm"
                          onClick={async () => {
                            try {
                              await api.restoreEntry(entry.id)
                              await load()
                              toast(`${entry.title} restored as a draft`)
                            } catch (error) {
                              toast(errorOf(error), true)
                            }
                          }}
                        >
                          <RotateCcw size={13} /> Restore
                        </button>
                        {canPurgeEntries ? (
                          <button
                            type="button"
                            className="btn danger sm"
                            onClick={async () => {
                              if (
                                !confirm(`Permanently delete "${entry.title}" and its history? This cannot be undone.`)
                              )
                                return
                              try {
                                await api.purgeEntry(entry.id)
                                await load()
                              } catch (error) {
                                toast(errorOf(error), true)
                              }
                            }}
                          >
                            Delete forever
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : mediaItems.length === 0 ? (
          <Empty
            title="No deleted media"
            hint="Deleted files stay recoverable here until you permanently remove them."
          />
        ) : (
          <table>
            <thead>
              <tr>
                <th>File</th>
                <th>Type</th>
                <th>Deleted</th>
                <th aria-label="Actions" style={{ width: 210 }} />
              </tr>
            </thead>
            <tbody>
              {mediaItems.map(item => (
                <tr key={item.id}>
                  <td style={{ fontWeight: 550 }}>{item.filename}</td>
                  <td className="dim">{item.mime}</td>
                  <td className="dim2">{ago(item.deletedAt)}</td>
                  <td>
                    <div className="row">
                      <button
                        type="button"
                        className="btn sm"
                        onClick={async () => {
                          try {
                            await api.restoreMedia(item.id)
                            await load()
                            toast(`${item.filename} restored`)
                          } catch (error) {
                            toast(errorOf(error), true)
                          }
                        }}
                      >
                        <RotateCcw size={13} /> Restore
                      </button>
                      {canPurgeMedia ? (
                        <button
                          type="button"
                          className="btn danger sm"
                          onClick={async () => {
                            if (!confirm(`Permanently delete ${item.filename}? This cannot be undone.`)) return
                            try {
                              await api.purgeMedia(item.id)
                              await load()
                            } catch (error) {
                              toast(errorOf(error), true)
                            }
                          }}
                        >
                          Delete forever
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

const WebhooksScreen = ({ toast }: { toast: (message: string, bad?: boolean) => void }) => {
  const emptyForm = { id: "", name: "", url: "", events: [] as string[], active: true }
  const [items, setItems] = useState<Webhook[]>([])
  const [events, setEvents] = useState<string[]>([])
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState(false)
  const [secret, setSecret] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)

  const load = useCallback(async () => {
    const result = await api.webhooks()
    setItems(result.data)
    setEvents(result.events)
    setBusy(false)
  }, [])

  useEffect(() => {
    void load().catch(error => {
      toast(errorOf(error), true)
      setBusy(false)
    })
  }, [load, toast])

  const open = (item?: Webhook) => {
    setForm(
      item
        ? { id: item.id, name: item.name, url: item.url, events: item.events, active: item.active }
        : { ...emptyForm },
    )
    setEditing(true)
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <div>
          <h1>
            Webhooks
            <Hint wide id="webhooks.what" />
          </h1>
          <p className="dim2">Notify another service when content or media changes.</p>
        </div>
        <button type="button" className="btn primary rowend" onClick={() => open()}>
          <Plus size={14} /> New webhook
        </button>
      </div>

      <div className="card tablewrap">
        {busy ? (
          <Spinner />
        ) : items.length === 0 ? (
          <Empty
            title="No webhooks yet"
            hint="Add an endpoint when another service needs to rebuild, clear a cache, or react to publishing."
            action={
              <button type="button" className="btn primary" onClick={() => open()}>
                <Plus size={14} /> Add a webhook
              </button>
            }
          />
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Endpoint</th>
                <th>Status</th>
                <th>Last delivery</th>
                <th aria-label="Actions" style={{ width: 210 }} />
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id}>
                  <td style={{ fontWeight: 550 }}>
                    {item.name}{" "}
                    <span className={cx("pill", item.active ? "on" : "off")}>{item.active ? "active" : "paused"}</span>
                  </td>
                  <td className="mono dim webhookurl">{item.url}</td>
                  <td>
                    {item.lastStatus === null ? (
                      <span className="dim2">Not sent</span>
                    ) : (
                      <span className={cx("pill", item.lastStatus >= 200 && item.lastStatus < 300 ? "on" : "archived")}>
                        {item.lastStatus || "Failed"}
                      </span>
                    )}
                  </td>
                  <td className="dim2">{ago(item.lastFiredAt)}</td>
                  <td>
                    <div className="row">
                      <button
                        type="button"
                        className="btn sm"
                        onClick={async () => {
                          try {
                            const result = await api.testWebhook(item.id)
                            toast(
                              result.delivered ? `Test returned ${result.status}` : "The endpoint could not be reached",
                              !result.delivered,
                            )
                            await load()
                          } catch (error) {
                            toast(errorOf(error), true)
                          }
                        }}
                      >
                        Test
                      </button>
                      <button type="button" className="btn sm" onClick={() => open(item)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn danger sm"
                        aria-label={`Delete ${item.name}`}
                        onClick={async () => {
                          if (!confirm(`Delete ${item.name}?`)) return
                          try {
                            await api.deleteWebhook(item.id)
                            await load()
                          } catch (error) {
                            toast(errorOf(error), true)
                          }
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing ? (
        <Modal
          title={form.id ? "Edit webhook" : "New webhook"}
          onClose={() => setEditing(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={!form.name || !form.url || form.events.length === 0}
                onClick={async () => {
                  try {
                    if (form.id) {
                      await api.updateWebhook(form.id, form)
                      toast("Webhook updated")
                    } else {
                      const created = await api.createWebhook(form)
                      setSecret(created.secret)
                      toast("Webhook created")
                    }
                    setEditing(false)
                    await load()
                  } catch (error) {
                    toast(errorOf(error), true)
                  }
                }}
              >
                {form.id ? "Save changes" : "Create webhook"}
              </button>
            </>
          }
        >
          <label className="f">
            <span className="fl">Name</span>
            <input
              value={form.name}
              placeholder="Website rebuild"
              onChange={event => setForm({ ...form, name: event.target.value })}
            />
          </label>
          <label className="f">
            <span className="fl">
              Endpoint URL
              <Hint id="webhooks.endpoint" />
            </span>
            <input
              type="url"
              value={form.url}
              placeholder="https://…"
              onChange={event => setForm({ ...form, url: event.target.value })}
            />
          </label>
          <fieldset className="webhookevents">
            <legend>
              Send when
              <Hint id="webhooks.events" />
            </legend>
            {events.map(event => (
              <label className="check" key={event}>
                <input
                  type="checkbox"
                  checked={form.events.includes(event)}
                  onChange={() =>
                    setForm({
                      ...form,
                      events: form.events.includes(event)
                        ? form.events.filter(value => value !== event)
                        : [...form.events, event],
                    })
                  }
                />
                <span>{event.replace(".", " ")}</span>
              </label>
            ))}
          </fieldset>
          <label className="check" style={{ marginTop: 16 }}>
            <input
              type="checkbox"
              checked={form.active}
              onChange={event => setForm({ ...form, active: event.target.checked })}
            />
            <span>Active</span>
          </label>
        </Modal>
      ) : null}

      {secret ? (
        <Modal
          title="Copy the signing secret"
          onClose={() => setSecret(null)}
          footer={
            <button type="button" className="btn primary" onClick={() => setSecret(null)}>
              Done
            </button>
          }
        >
          <Note kind="warn">
            This secret is shown once. Your endpoint uses it to verify that deliveries came from Inkling.
          </Note>
          <input
            className="mono"
            readOnly
            value={secret}
            style={{ marginTop: 14 }}
            onFocus={event => event.target.select()}
          />
        </Modal>
      ) : null}
    </>
  )
}

const ACTIVITY_LABELS: Record<string, string> = {
  "auth.setup": "Created the site",
  "auth.login": "Signed in",
  "auth.foreman": "Signed in through Foreman",
  "auth.login.failed": "Sign-in failed",
  "auth.login.throttled": "Sign-in was rate-limited",
  "auth.logout": "Signed out",
  "auth.password.changed": "Changed a password",
  "auth.sessions.revokedall": "Signed out all sessions",
  "content.created": "Created content",
  "content.updated": "Updated content",
  "content.published": "Published content",
  "content.unpublished": "Moved content to draft",
  "content.deleted": "Moved content to trash",
  "media.uploaded": "Uploaded media",
  "media.deleted": "Moved media to trash",
}

const activityDetail = (event: AuditEvent): string => {
  const metadata = event.metadata ?? {}
  for (const key of ["title", "filename", "email", "slug"]) {
    if (typeof metadata[key] === "string") return metadata[key]
  }
  return event.ip ?? "—"
}

const ActivityScreen = () => {
  const [items, setItems] = useState<AuditEvent[]>([])
  const [busy, setBusy] = useState(true)
  const [q, setQ] = useState("")
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)

  useEffect(() => {
    setBusy(true)
    const timer = setTimeout(() => {
      void api
        .audit({ q, page, limit: 50 })
        .then(result => {
          setItems(result.data)
          setTotal(result.meta.total)
        })
        .finally(() => setBusy(false))
    }, 180)
    return () => clearTimeout(timer)
  }, [page, q])

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <div>
          <h1>
            Activity
            <Hint id="activity.what" />
          </h1>
          <p className="dim2">A record of sign-ins, publishing, edits, and media changes.</p>
        </div>
        <div className="search rowend">
          <Search size={14} />
          <input
            type="search"
            value={q}
            placeholder="Filter activity…"
            onChange={event => {
              setQ(event.target.value)
              setPage(1)
            }}
          />
        </div>
      </div>
      <div className="card">
        {busy ? (
          <Spinner />
        ) : items.length === 0 ? (
          <Empty title="No activity yet" hint="Publishing and account activity will appear here." />
        ) : (
          <>
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>Activity</th>
                    <th>Item</th>
                    <th>User</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map(item => (
                    <tr key={item.id}>
                      <td>{ACTIVITY_LABELS[item.event] ?? item.event}</td>
                      <td className="dim">{activityDetail(item)}</td>
                      <td className="dim">{item.userName ?? "System"}</td>
                      <td className="dim2" title={new Date(item.createdAt).toLocaleString()}>
                        {ago(item.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {total > 50 ? (
              <div className="pager">
                <span>
                  {(page - 1) * 50 + 1}–{Math.min(page * 50, total)} of {total}
                </span>
                <div className="rowend">
                  <button type="button" className="btn sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={page * 50 >= total}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </>
  )
}

const SettingsScreen = ({ toast }: { toast: (message: string, bad?: boolean) => void }) => {
  const [values, setValues] = useState<Record<string, unknown>>({})
  const [schema, setSchema] = useState<{ key: string; label: string; type: string }[]>([])
  const [busy, setBusy] = useState(true)
  const [dirty, setDirty] = useState(false)
  useUnsavedWarning(dirty)

  useEffect(() => {
    api
      .settings()
      .then(result => {
        setValues(result.data)
        setSchema(result.schema)
      })
      .finally(() => setBusy(false))
  }, [])

  if (busy) return <Spinner />

  return (
    <>
      <h1 style={{ marginBottom: 18 }}>Settings</h1>
      <div className="card">
        <div className="cardbody">
          {schema.map(item => (
            <FieldInput
              key={item.key}
              field={{ key: item.key, type: item.type, label: item.label }}
              value={values[item.key]}
              helpId={helpFor(`settings.${item.key}`)}
              onChange={value => {
                setValues(current => ({ ...current, [item.key]: value }))
                setDirty(true)
              }}
            />
          ))}
          <button
            type="button"
            className="btn primary"
            onClick={async () => {
              try {
                await api.saveSettings(values)
                setDirty(false)
                toast("Settings saved")
              } catch (error) {
                toast(errorOf(error), true)
              }
            }}
          >
            Save
          </button>
        </div>
      </div>
    </>
  )
}

const Keys = ({ types, toast }: { types: ContentType[]; toast: (message: string, bad?: boolean) => void }) => {
  const [items, setItems] = useState<Awaited<ReturnType<typeof api.keys>>>([])
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState("")
  const [scopes, setScopes] = useState<string[]>([])
  const [expiresAt, setExpiresAt] = useState("")
  const [fresh, setFresh] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .keys()
      .then(setItems)
      .catch(() => {})
  }, [])

  useEffect(load, [load])

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <div>
          <h1>
            API keys
            <Hint wide id="keys.what" />
          </h1>
          <p className="dim2">Keys authenticate the delivery API that your website reads from.</p>
        </div>
        <button type="button" className="btn primary rowend" onClick={() => setCreating(true)}>
          <Plus size={14} /> New key
        </button>
      </div>

      <div className="card">
        {items.length === 0 ? (
          <Empty title="No keys yet" hint="Create a key so a site can read your published content." />
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Key</th>
                <th>Can read</th>
                <th>Last used</th>
                <th>Expires</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id}>
                  <td style={{ fontWeight: 550 }}>
                    {item.name}
                    {item.revokedAt ? (
                      <span className="pill archived" style={{ marginLeft: 8 }}>
                        revoked
                      </span>
                    ) : null}
                  </td>
                  <td className="mono dim">{item.prefix}…</td>
                  <td className="dim2">
                    {item.scopes.length === 0
                      ? "All content"
                      : item.scopes.map(scope => types.find(type => type.name === scope)?.label ?? scope).join(", ")}
                  </td>
                  <td className="dim2">{ago(item.lastUsedAt)}</td>
                  <td className="dim2">{item.expiresAt ? new Date(item.expiresAt).toLocaleDateString() : "Never"}</td>
                  <td>
                    {item.revokedAt ? null : (
                      <button
                        type="button"
                        className="btn danger sm"
                        onClick={async () => {
                          if (!confirm(`Revoke "${item.name}"? Anything using it stops working immediately.`)) return
                          await api.revokeKey(item.id)
                          load()
                        }}
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {creating ? (
        <Modal
          title="New API key"
          onClose={() => setCreating(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCreating(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={async () => {
                  try {
                    const created = await api.createKey(
                      name,
                      scopes,
                      expiresAt ? new Date(expiresAt).toISOString() : undefined,
                    )
                    setFresh(created.key)
                    setCreating(false)
                    setName("")
                    setScopes([])
                    setExpiresAt("")
                    load()
                  } catch (error) {
                    toast(errorOf(error), true)
                  }
                }}
              >
                Create
              </button>
            </>
          }
        >
          <label className="f">
            <span className="fl">Name</span>
            <input value={name} onChange={event => setName(event.target.value)} placeholder="Production website" />
            <span className="fh">Something that identifies where the key is used.</span>
          </label>
          <fieldset className="keyscopes">
            <legend>
              Content access
              <Hint wide id="keys.scope" />
            </legend>
            <p className="dim2">
              Leave every box clear to allow all published content, or choose only what this site needs.
            </p>
            {types.map(type => (
              <label className="check" key={type.id}>
                <input
                  type="checkbox"
                  checked={scopes.includes(type.name)}
                  onChange={() =>
                    setScopes(current =>
                      current.includes(type.name)
                        ? current.filter(scope => scope !== type.name)
                        : [...current, type.name],
                    )
                  }
                />
                <span>{type.label}</span>
              </label>
            ))}
          </fieldset>
          <label className="f" style={{ marginTop: 16 }}>
            <span className="fl">Expires</span>
            <input
              type="datetime-local"
              min={localDateTime()}
              value={expiresAt}
              onChange={event => setExpiresAt(event.target.value)}
            />
            <span className="fh">Optional. Leave blank for a key that does not expire.</span>
          </label>
        </Modal>
      ) : null}

      {fresh ? (
        <Modal
          title="Copy your key"
          onClose={() => setFresh(null)}
          footer={
            <button type="button" className="btn primary" onClick={() => setFresh(null)}>
              Done
            </button>
          }
        >
          <Note kind="warn">This is the only time the key is shown. Store it somewhere safe now.</Note>
          <input
            className="mono"
            readOnly
            value={fresh}
            style={{ marginTop: 14 }}
            onFocus={event => event.target.select()}
          />
        </Modal>
      ) : null}
    </>
  )
}

// Agent keys. The screen a person uses to hand a machine a way in, and the
// reason nobody has to paste an owner password into an MCP config any more.
//
// The grants come from the server rather than a list in this bundle, and are
// already filtered to what the signed-in role could confer — so the checkboxes
// cannot offer something the mint would refuse, and a capability added to the
// core shows up here without an admin release.
const AgentKeys = ({ toast }: { toast: (message: string, bad?: boolean) => void }) => {
  const [items, setItems] = useState<AgentKey[]>([])
  const [grantable, setGrantable] = useState<{ scope: string; label: string }[]>([])
  const [maxDays, setMaxDays] = useState(365)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState("")
  const [password, setPassword] = useState("")
  const [grants, setGrants] = useState<string[]>([])
  const [expiresAt, setExpiresAt] = useState("")
  const [fresh, setFresh] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .agentKeys()
      .then(result => {
        setItems(result.data)
        setGrantable(result.grantable)
        setMaxDays(result.maxDays)
      })
      .catch(() => {})
  }, [])

  useEffect(load, [load])

  const reset = () => {
    setName("")
    setPassword("")
    setGrants([])
    setExpiresAt("")
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <div>
          <h1>
            Agent keys
            <Hint wide id="agentkeys.what" />
          </h1>
          <p className="dim2">
            A key can never do more than you can, and never anything administrative — it cannot add a user, mint an API
            key, connect an account, or install a plugin, whatever you tick.
          </p>
        </div>
        <button type="button" className="btn primary rowend" onClick={() => setCreating(true)}>
          <Plus size={14} /> New agent key
        </button>
      </div>

      <div className="card">
        {items.length === 0 ? (
          <Empty
            title="No agent keys yet"
            hint="Create one so a program can work on this site without your password."
          />
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Key</th>
                <th>Can do</th>
                <th>Last used</th>
                <th>Expires</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {items.map(item => (
                <tr key={item.id}>
                  <td style={{ fontWeight: 550 }}>
                    {item.name}
                    {item.active ? null : (
                      <span className="pill archived" style={{ marginLeft: 8 }}>
                        {item.revokedAt ? "revoked" : "expired"}
                      </span>
                    )}
                  </td>
                  <td className="mono dim">{item.prefix}…</td>
                  <td className="dim2">{item.grants.join(", ")}</td>
                  <td className="dim2">
                    {ago(item.lastUsedAt)}
                    {item.lastIp ? <span className="dim"> · {item.lastIp}</span> : null}
                  </td>
                  <td className="dim2">{new Date(item.expiresAt).toLocaleDateString()}</td>
                  <td>
                    {item.revokedAt ? null : (
                      <button
                        type="button"
                        className="btn danger sm"
                        onClick={async () => {
                          if (!confirm(`Revoke "${item.name}"? Anything using it stops working immediately.`)) return
                          try {
                            await api.revokeAgentKey(item.id)
                            load()
                          } catch (error) {
                            toast(errorOf(error), true)
                          }
                        }}
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {creating ? (
        <Modal
          title="New agent key"
          onClose={() => {
            setCreating(false)
            reset()
          }}
          footer={
            <>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setCreating(false)
                  reset()
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={async () => {
                  try {
                    const created = await api.createAgentKey({
                      name,
                      password,
                      grants,
                      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : undefined,
                    })
                    setFresh(created.key)
                    setCreating(false)
                    reset()
                    load()
                  } catch (error) {
                    toast(errorOf(error), true)
                  }
                }}
              >
                Create
              </button>
            </>
          }
        >
          <label className="f">
            <span className="fl">Name</span>
            <input value={name} onChange={event => setName(event.target.value)} placeholder="Claude on my laptop" />
            <span className="fh">Which program holds it, so you know what you are cutting off later.</span>
          </label>

          <fieldset className="keyscopes">
            <legend>
              What it may do
              <Hint wide id="agentkeys.grants" />
            </legend>
            <p className="dim2">Nothing is granted by default — a key with no boxes ticked cannot be created.</p>
            {grantable.map(item => (
              <label className="check" key={item.scope}>
                <input
                  type="checkbox"
                  checked={grants.includes(item.scope)}
                  onChange={() =>
                    setGrants(current =>
                      current.includes(item.scope)
                        ? current.filter(scope => scope !== item.scope)
                        : [...current, item.scope],
                    )
                  }
                />
                <span>
                  {item.label} <span className="mono dim">{item.scope}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <label className="f" style={{ marginTop: 16 }}>
            <span className="fl">
              Expires
              <Hint id="agentkeys.expires" />
            </span>
            <input
              type="datetime-local"
              min={localDateTime()}
              value={expiresAt}
              onChange={event => setExpiresAt(event.target.value)}
            />
            <span className="fh">Leave blank for 90 days. {maxDays} is the most a key can last.</span>
          </label>

          <label className="f" style={{ marginTop: 16 }}>
            <span className="fl">Your password</span>
            <input
              type="password"
              value={password}
              autoComplete="current-password"
              onChange={event => setPassword(event.target.value)}
            />
            <span className="fh">
              Asked again because this creates a credential that outlives your session — so a borrowed browser cannot
              quietly make one.
            </span>
          </label>
        </Modal>
      ) : null}

      {fresh ? (
        <Modal
          title="Copy your agent key"
          onClose={() => setFresh(null)}
          footer={
            <button type="button" className="btn primary" onClick={() => setFresh(null)}>
              Done
            </button>
          }
        >
          <Note kind="warn">This is the only time the key is shown. Store it somewhere safe now.</Note>
          <input
            className="mono"
            readOnly
            value={fresh}
            style={{ marginTop: 14 }}
            onFocus={event => event.target.select()}
          />
          <p className="dim2" style={{ marginTop: 14 }}>
            For the MCP server, set <span className="mono">INKLING_KEY</span> to this value alongside{" "}
            <span className="mono">INKLING_URL</span>.
          </p>
        </Modal>
      ) : null}
    </>
  )
}

const UsersScreen = ({ me, toast }: { me: Identity; toast: (message: string, bad?: boolean) => void }) => {
  const [items, setItems] = useState<Identity[]>([])
  const [roles, setRoles] = useState<{ value: string; label: string }[]>([])
  const [invites, setInvites] = useState<Invitation[]>([])
  const [sending, setSending] = useState(false)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({ email: "", name: "", role: "editor" })
  const [fresh, setFresh] = useState<{ email: string; password: string } | null>(null)
  const [resetting, setResetting] = useState<Identity | null>(null)
  const [resetPassword, setResetPassword] = useState("")

  const load = useCallback(() => {
    api
      .users()
      .then(result => {
        setItems(result.data)
        setRoles(result.roles)
        setInvites(result.invites ?? [])
      })
      .catch(() => {})
  }, [])

  useEffect(load, [load])

  async function send(invite?: Invitation) {
    setSending(true)
    try {
      const { sent } = invite ? await api.resendInvite(invite.id) : await api.inviteUser(form)
      setCreating(false)
      load()
      toast(
        sent ? "Invitation emailed" : "Email failed. Check the mail connection, then resend the pending invitation.",
        !sent,
      )
    } catch (error) {
      toast(errorOf(error), true)
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <h1>Users</h1>
        <button
          type="button"
          className="btn primary rowend"
          onClick={() => {
            setForm({ email: "", name: "", role: "editor" })
            setCreating(true)
          }}
        >
          <Plus size={14} /> Invite user
        </button>
      </div>

      <div className="card">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th style={{ width: 150 }}>Role</th>
              <th style={{ width: 180 }} />
            </tr>
          </thead>
          <tbody>
            {invites.map(invite => (
              <tr key={invite.id}>
                <td>
                  {invite.name}{" "}
                  <span className="dim2">· {Date.parse(invite.expiresAt) > Date.now() ? "Invited" : "Expired"}</span>
                </td>
                <td className="dim">{invite.email}</td>
                <td>{roles.find(role => role.value === invite.role)?.label.split(" — ")[0]}</td>
                <td>
                  <div className="row">
                    <button type="button" className="btn sm" disabled={sending} onClick={() => void send(invite)}>
                      Resend
                    </button>
                    <button
                      type="button"
                      className="btn danger sm"
                      disabled={sending}
                      onClick={async () => {
                        if (!confirm(`Cancel the invitation for ${invite.email}?`)) return
                        try {
                          await api.cancelInvite(invite.id)
                          load()
                        } catch (error) {
                          toast(errorOf(error), true)
                        }
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {items.map(user => (
              <tr key={user.id}>
                <td style={{ fontWeight: 550 }}>
                  {user.name}
                  {user.id === me.id ? <span className="dim2"> · you</span> : null}
                </td>
                <td className="dim">{user.email}</td>
                <td>
                  <select
                    value={user.role}
                    disabled={user.id === me.id || ROLE_RANK[user.role] > ROLE_RANK[me.role]}
                    onChange={async event => {
                      try {
                        await api.updateUser(user.id, { role: event.target.value })
                        toast("Role updated")
                        load()
                      } catch (error) {
                        toast(errorOf(error), true)
                        load()
                      }
                    }}
                  >
                    {!roles.some(role => role.value === user.role) && <option value={user.role}>{user.role}</option>}
                    {roles.map(role => (
                      <option key={role.value} value={role.value}>
                        {role.label.split(" — ")[0]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {user.id !== me.id && ROLE_RANK[user.role] <= ROLE_RANK[me.role] ? (
                    <div className="row">
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => {
                          setResetPassword(temporaryPassword())
                          setResetting(user)
                        }}
                      >
                        Reset password
                      </button>
                      <button
                        type="button"
                        className="btn danger sm"
                        onClick={async () => {
                          if (
                            !confirm(
                              `Permanently remove ${user.email} from this site? Their content stays. Inviting them again creates a new account.`,
                            )
                          )
                            return
                          try {
                            await api.deleteUser(user.id)
                            load()
                          } catch (error) {
                            toast(errorOf(error), true)
                          }
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {creating ? (
        <Modal
          title="Invite a user"
          onClose={() => setCreating(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setCreating(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={sending || !form.name.trim() || !form.email.trim()}
                onClick={() => void send()}
              >
                {sending ? "Sending…" : "Send invite"}
              </button>
            </>
          }
        >
          <label className="f">
            <span className="fl">Name</span>
            <input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} />
          </label>
          <label className="f">
            <span className="fl">Email</span>
            <input
              type="email"
              value={form.email}
              onChange={event => setForm({ ...form, email: event.target.value })}
            />
          </label>
          <label className="f">
            <span className="fl">
              Role
              <Hint wide id="users.role" />
            </span>
            <select value={form.role} onChange={event => setForm({ ...form, role: event.target.value })}>
              {roles.map(role => (
                <option key={role.value} value={role.value}>
                  {role.label}
                </option>
              ))}
            </select>
          </label>
          <p className="dim">They’ll get a one-time link to set their password within seven days.</p>
        </Modal>
      ) : null}

      {resetting ? (
        <Modal
          title={`Reset ${resetting.name}'s password`}
          onClose={() => setResetting(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setResetting(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={resetPassword.length < 12}
                onClick={async () => {
                  try {
                    await api.updateUser(resetting.id, { password: resetPassword })
                    setFresh({ email: resetting.email, password: resetPassword })
                    setResetting(null)
                    toast("Password reset; existing sessions were signed out")
                  } catch (error) {
                    toast(errorOf(error), true)
                  }
                }}
              >
                Reset password
              </button>
            </>
          }
        >
          <Note kind="warn">This signs the user out everywhere. Share the new password with them securely.</Note>
          <label className="f" style={{ marginTop: 14 }}>
            <span className="fl">New temporary password</span>
            <input
              type="password"
              autoComplete="new-password"
              value={resetPassword}
              onChange={event => setResetPassword(event.target.value)}
            />
          </label>
          <button type="button" className="btn sm" onClick={() => setResetPassword(temporaryPassword())}>
            Generate another
          </button>
        </Modal>
      ) : null}

      {fresh ? (
        <Modal
          title="Share these sign-in details"
          onClose={() => setFresh(null)}
          footer={
            <button type="button" className="btn primary" onClick={() => setFresh(null)}>
              Done
            </button>
          }
        >
          <Note kind="warn">The temporary password is shown only here. Copy it before closing this window.</Note>
          <label className="f" style={{ marginTop: 14 }}>
            <span className="fl">Email</span>
            <input readOnly value={fresh.email} onFocus={event => event.target.select()} />
          </label>
          <label className="f">
            <span className="fl">Temporary password</span>
            <input className="mono" readOnly value={fresh.password} onFocus={event => event.target.select()} />
          </label>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              await navigator.clipboard.writeText(`${fresh.email}\n${fresh.password}`)
              toast("Sign-in details copied")
            }}
          >
            Copy both
          </button>
        </Modal>
      ) : null}
    </>
  )
}

const FIELD_TYPES = [
  { value: "text", label: "Short text" },
  { value: "textarea", label: "Long text" },
  { value: "richtext", label: "Rich text" },
  { value: "markdown", label: "Markdown" },
  { value: "number", label: "Number" },
  { value: "boolean", label: "On / off" },
  { value: "date", label: "Date" },
  { value: "datetime", label: "Date and time" },
  { value: "select", label: "One choice" },
  { value: "multiselect", label: "Multiple choices" },
  { value: "media", label: "Image or file" },
  { value: "gallery", label: "Image gallery" },
  { value: "reference", label: "Related content" },
  { value: "list", label: "Repeatable group" },
  { value: "color", label: "Color" },
  { value: "url", label: "Link" },
  { value: "email", label: "Email address" },
  { value: "dataset", label: "Dataset view" },
  { value: "json", label: "Structured data (JSON)" },
] as const

const blankField = (): Field => ({
  key: `field${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`,
  label: "New field",
  type: "text",
})

const FieldDefinitionEditor = ({
  field,
  index,
  count,
  types,
  depth = 0,
  onChange,
  onRemove,
  onMove,
}: {
  field: Field
  index: number
  count: number
  types: ContentType[]
  depth?: number
  onChange: (field: Field) => void
  onRemove: () => void
  onMove: (direction: -1 | 1) => void
}) => {
  const changeType = (type: string) => {
    const next: Field = {
      key: field.key,
      label: field.label,
      type,
      ...(field.help ? { help: field.help } : {}),
      ...(field.required ? { required: true } : {}),
    }
    if (type === "select" || type === "multiselect") next.options = [{ value: "option1", label: "Option 1" }]
    if (type === "reference") next.of = types[0]?.name ?? ""
    if (type === "list") next.fields = [blankField()]
    onChange(next)
  }

  const options = field.options ?? []
  const nested = field.fields ?? []

  return (
    <section className={cx("fielddefinition", depth > 0 && "nested")}>
      <div className="fielddefinitionhead">
        <span className="fieldnumber">{index + 1}</span>
        <input
          type="text"
          aria-label="Field label"
          value={field.label}
          onChange={event => {
            const label = event.target.value
            const generatedBefore = keyFromLabel(field.label)
            onChange({
              ...field,
              label,
              key: field.key.startsWith("field") || field.key === generatedBefore ? keyFromLabel(label) : field.key,
            })
          }}
          placeholder="Field label"
        />
        <select aria-label="Field type" value={field.type} onChange={event => changeType(event.target.value)}>
          {FIELD_TYPES.filter(option => depth === 0 || option.value !== "list").map(option => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <Hint wide id="field.type" />
        <div className="fieldactions">
          <button
            type="button"
            className="btn ghost sm"
            aria-label={`Move ${field.label} up`}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            className="btn ghost sm"
            aria-label={`Move ${field.label} down`}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDown size={14} />
          </button>
          <button type="button" className="btn ghost sm" aria-label={`Remove ${field.label}`} onClick={onRemove}>
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      <div className="fielddefinitionbody">
        <label className="f fieldhelp">
          <span className="fl">
            Help text
            <Hint id="field.helptext" />
          </span>
          <input
            type="text"
            value={field.help ?? ""}
            onChange={event => onChange({ ...field, help: event.target.value || undefined })}
            placeholder="Optional guidance shown below the field"
          />
        </label>

        <label className="check fieldrequired">
          <input
            type="checkbox"
            checked={field.required === true}
            onChange={event => onChange({ ...field, required: event.target.checked || undefined })}
          />
          <span>Required</span>
        </label>
        <Hint id="field.required" />

        {field.type === "select" || field.type === "multiselect" ? (
          <div className="fieldchoices">
            <div className="definitionlabel">
              Choices
              <Hint id="field.options" />
            </div>
            {options.map((option, optionIndex) => (
              // Choice rows carry no stored id and can be reordered only by replacing the whole field definition.
              // biome-ignore lint/suspicious/noArrayIndexKey: definition choices have no stable id
              <div className="choiceeditor" key={optionIndex}>
                <input
                  type="text"
                  aria-label={`Choice ${optionIndex + 1} label`}
                  value={option.label}
                  placeholder="Label"
                  onChange={event => {
                    const label = event.target.value
                    const next = [...options]
                    next[optionIndex] = {
                      ...option,
                      label,
                      value: option.value.startsWith("option") ? slugify(label) : option.value,
                    }
                    onChange({ ...field, options: next })
                  }}
                />
                <input
                  type="text"
                  className="mono"
                  aria-label={`Choice ${optionIndex + 1} stored value`}
                  value={option.value}
                  placeholder="value"
                  onChange={event => {
                    const next = [...options]
                    next[optionIndex] = { ...option, value: slugify(event.target.value) }
                    onChange({ ...field, options: next })
                  }}
                />
                <button
                  type="button"
                  className="btn ghost sm"
                  aria-label={`Remove choice ${option.label}`}
                  onClick={() => onChange({ ...field, options: options.filter((_, choice) => choice !== optionIndex) })}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn sm"
              onClick={() =>
                onChange({
                  ...field,
                  options: [
                    ...options,
                    { value: `option${options.length + 1}`, label: `Option ${options.length + 1}` },
                  ],
                })
              }
            >
              <Plus size={13} /> Add choice
            </button>
          </div>
        ) : null}

        {field.type === "reference" ? (
          <div className="fieldconfig">
            <label className="f">
              <span className="fl">
                Content to link to
                <Hint id="field.reference" />
              </span>
              <select value={field.of ?? ""} onChange={event => onChange({ ...field, of: event.target.value })}>
                <option value="">Choose a content type</option>
                {types.map(type => (
                  <option key={type.id} value={type.name}>
                    {type.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={field.multiple === true}
                onChange={event => onChange({ ...field, multiple: event.target.checked || undefined })}
              />
              <span>Allow several related entries</span>
            </label>
          </div>
        ) : null}

        {field.type === "list" ? (
          <div className="nestedfields">
            <div className="nestedfieldshead">
              <div>
                <div className="definitionlabel">
                  Fields in each item
                  <Hint id="field.list" />
                </div>
                <div className="dim2">For example, a label and link for each social profile.</div>
              </div>
              <button
                type="button"
                className="btn sm"
                onClick={() => onChange({ ...field, fields: [...nested, blankField()] })}
              >
                <Plus size={13} /> Add nested field
              </button>
            </div>
            {nested.map((child, childIndex) => (
              <FieldDefinitionEditor
                key={child.key}
                field={child}
                index={childIndex}
                count={nested.length}
                types={types}
                depth={depth + 1}
                onChange={next =>
                  onChange({
                    ...field,
                    fields: nested.map((item, position) => (position === childIndex ? next : item)),
                  })
                }
                onRemove={() => onChange({ ...field, fields: nested.filter((_, position) => position !== childIndex) })}
                onMove={direction => {
                  const target = childIndex + direction
                  if (target < 0 || target >= nested.length) return
                  const next = [...nested]
                  ;[next[childIndex], next[target]] = [next[target] as Field, next[childIndex] as Field]
                  onChange({ ...field, fields: next })
                }}
              />
            ))}
          </div>
        ) : null}

        {field.type === "number" || field.type === "text" || field.type === "textarea" || field.type === "list" ? (
          <div className="fieldlimits">
            <label className="f">
              <span className="fl">
                Minimum {field.type === "number" ? "value" : field.type === "list" ? "items" : "length"}
                <Hint id="field.min" />
              </span>
              <input
                type="number"
                value={field.min ?? ""}
                min={0}
                onChange={event =>
                  onChange({ ...field, min: event.target.value === "" ? undefined : Number(event.target.value) })
                }
              />
            </label>
            <label className="f">
              <span className="fl">
                Maximum {field.type === "number" ? "value" : field.type === "list" ? "items" : "length"}
                <Hint id="field.max" />
              </span>
              <input
                type="number"
                value={field.max ?? ""}
                min={0}
                onChange={event =>
                  onChange({ ...field, max: event.target.value === "" ? undefined : Number(event.target.value) })
                }
              />
            </label>
          </div>
        ) : null}

        <details className="fieldadvanced">
          <summary>Advanced</summary>
          <label className="f">
            <span className="fl">
              API field name
              <Hint id="field.key" />
            </span>
            <input
              type="text"
              className="mono"
              value={field.key}
              onChange={event => onChange({ ...field, key: event.target.value })}
            />
            <span className="fh">Used by site code. Lower camelCase, with no spaces.</span>
          </label>
          {field.type === "text" || field.type === "textarea" ? (
            <label className="f">
              <span className="fl">
                Validation pattern
                <Hint id="field.pattern" />
              </span>
              <input
                type="text"
                className="mono"
                value={field.pattern ?? ""}
                onChange={event => onChange({ ...field, pattern: event.target.value || undefined })}
                placeholder="Optional regular expression"
              />
            </label>
          ) : null}
        </details>
      </div>
    </section>
  )
}

const TypeBuilder = ({
  existing,
  types,
  go,
  onChanged,
  toast,
}: {
  existing: ContentType | null
  types: ContentType[]
  go: (route: Route) => void
  onChanged: () => Promise<void>
  toast: (message: string, bad?: boolean) => void
}) => {
  const [form, setForm] = useState(() => ({
    label: existing?.label ?? "",
    pluralLabel: existing?.pluralLabel ?? "",
    name: existing?.name ?? "",
    description: existing?.description ?? "",
    kind: existing?.kind ?? ("collection" as const),
    previewUrl: existing?.previewUrl ?? "",
    fields: existing?.fields ?? ([] as Field[]),
  }))
  const [nameTouched, setNameTouched] = useState(existing !== null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const initialForm = useRef("")
  if (!initialForm.current) initialForm.current = JSON.stringify(form)
  const dirty = JSON.stringify(form) !== initialForm.current
  useUnsavedWarning(!existing?.ownerPlugin && dirty)

  if (existing?.ownerPlugin) {
    return (
      <>
        <button type="button" className="btn ghost" onClick={() => go({ name: "types" })}>
          <ChevronLeft size={15} /> Content types
        </button>
        <div style={{ marginTop: 18 }}>
          <Note kind="info">This content type is managed by the {existing.ownerPlugin} plugin.</Note>
        </div>
      </>
    )
  }

  const setFields = (fields: Field[]) => setForm(current => ({ ...current, fields }))

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.label.trim()) {
      setError("Give this content type a name people will recognize.")
      return
    }
    if (existing) {
      const removed = existing.fields.filter(field => !form.fields.some(next => next.key === field.key))
      const newlyRequired = form.fields.filter(field => {
        const before = existing.fields.find(previous => previous.key === field.key)
        return field.required && !before?.required
      })
      if (
        (removed.length > 0 || newlyRequired.length > 0) &&
        !confirm(
          [
            removed.length > 0 ? `Removed fields: ${removed.map(field => field.label).join(", ")}.` : "",
            newlyRequired.length > 0
              ? `New required fields: ${newlyRequired.map(field => field.label).join(", ")}.`
              : "",
            "Existing entries may need attention before they can be published again. Save these changes?",
          ]
            .filter(Boolean)
            .join("\n\n"),
        )
      ) {
        return
      }
    }
    setBusy(true)
    setError("")
    try {
      const input = {
        label: form.label.trim(),
        pluralLabel: form.pluralLabel.trim() || form.label.trim(),
        name: form.name,
        description: form.description.trim() || null,
        kind: form.kind,
        previewUrl: form.previewUrl.trim() || null,
        fields: form.fields,
      }
      if (existing) await api.updateType(existing.name, input)
      else await api.createType(input)
      await onChanged()
      toast(existing ? `${form.label} updated` : `${form.label} is ready for content`)
      delete document.body.dataset.unsaved
      go({ name: "types" })
    } catch (caught) {
      setError(errorOf(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save}>
      <div className="buildertop">
        <button type="button" className="btn ghost" onClick={() => go({ name: "types" })}>
          <ChevronLeft size={15} /> Content types
        </button>
        <div className="builderactions">
          {existing ? (
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={async () => {
                if (!confirm(`Delete ${existing.label}? This only works when it has no entries.`)) return
                setBusy(true)
                try {
                  await api.deleteType(existing.name)
                  await onChanged()
                  toast(`${existing.label} deleted`)
                  delete document.body.dataset.unsaved
                  go({ name: "types" })
                } catch (caught) {
                  setError(errorOf(caught))
                  setBusy(false)
                }
              }}
            >
              Delete
            </button>
          ) : null}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Saving…" : existing ? "Save changes" : "Create content type"}
          </button>
        </div>
      </div>

      <div className="builderheading">
        <h1>{existing ? `Edit ${existing.label}` : "Create a content type"}</h1>
        <p>
          {existing
            ? "Change the fields editors see when working with this content."
            : "Start with what editors call it, then add only the fields they need."}
        </p>
      </div>

      {error ? <Note kind="err">{error}</Note> : null}

      <div className="typebuilder">
        <div className="stack">
          <section className="card cardbody typesetup">
            <div className="typeformgrid">
              <label className="f">
                <span className="fl">Name</span>
                <input
                  type="text"
                  value={form.label}
                  placeholder="Product"
                  onChange={event => {
                    const label = event.target.value
                    setForm(current => ({
                      ...current,
                      label,
                      pluralLabel:
                        !current.pluralLabel || current.pluralLabel === `${current.label}s`
                          ? `${label}${label.endsWith("s") ? "" : "s"}`
                          : current.pluralLabel,
                      name: nameTouched ? current.name : slugify(label).replace(/-/g, ""),
                    }))
                  }}
                />
                <span className="fh">Singular, as editors will see it.</span>
              </label>
              <label className="f">
                <span className="fl">
                  Plural name
                  <Hint id="type.plural" />
                </span>
                <input
                  type="text"
                  value={form.pluralLabel}
                  placeholder="Products"
                  onChange={event => setForm(current => ({ ...current, pluralLabel: event.target.value }))}
                />
              </label>
            </div>
            <label className="f">
              <span className="fl">
                Description
                <Hint id="type.description" />
              </span>
              <textarea
                rows={2}
                value={form.description}
                placeholder="What belongs here? A short note helps other editors choose the right place."
                onChange={event => setForm(current => ({ ...current, description: event.target.value }))}
              />
            </label>
            <fieldset className="kindchoice" disabled={existing !== null}>
              <legend>
                How many can there be?
                <Hint id="type.kind" />
              </legend>
              <label className={cx("kindoption", form.kind === "collection" && "selected")}>
                <input
                  type="radio"
                  name="kind"
                  checked={form.kind === "collection"}
                  onChange={() => setForm(current => ({ ...current, kind: "collection" }))}
                />
                <span>
                  <strong>A collection</strong>
                  <small>Many items, such as products, articles, or team members.</small>
                </span>
              </label>
              <label className={cx("kindoption", form.kind === "single" && "selected")}>
                <input
                  type="radio"
                  name="kind"
                  checked={form.kind === "single"}
                  onChange={() => setForm(current => ({ ...current, kind: "single" }))}
                />
                <span>
                  <strong>One page</strong>
                  <small>A single set of content, such as the homepage or contact page.</small>
                </span>
              </label>
            </fieldset>
            <details className="fieldadvanced">
              <summary>Advanced</summary>
              <label className="f">
                <span className="fl">
                  API name
                  <Hint id="type.name" />
                </span>
                <input
                  type="text"
                  className="mono"
                  value={form.name}
                  disabled={existing !== null}
                  onChange={event => {
                    setNameTouched(true)
                    setForm(current => ({ ...current, name: event.target.value }))
                  }}
                />
                <span className="fh">Site code uses this name. It cannot change after creation.</span>
              </label>
              <label className="f">
                <span className="fl">
                  Live page URL
                  <Hint id="type.previewUrl" />
                </span>
                <input
                  type="text"
                  value={form.previewUrl}
                  placeholder={form.kind === "single" ? "/about" : "/articles/{slug}"}
                  onChange={event => setForm(current => ({ ...current, previewUrl: event.target.value }))}
                />
                <span className="fh">
                  Opens from published entries. Use {"{slug}"}, {"{id}"}, {"{locale}"}, or {"{type}"} where needed.
                </span>
              </label>
            </details>
          </section>

          <section className="fieldssection">
            <div className="fieldssectionhead">
              <div>
                <h2>Fields</h2>
                <p className="dim2">These become the form editors fill in.</p>
              </div>
              <button type="button" className="btn" onClick={() => setFields([...form.fields, blankField()])}>
                <Plus size={14} /> Add field
              </button>
            </div>
            {form.fields.length === 0 ? (
              <div className="card">
                <Empty
                  title="What should editors fill in?"
                  hint="Add the first field—perhaps a summary, image, price, or call-to-action link."
                  action={
                    <button type="button" className="btn primary" onClick={() => setFields([blankField()])}>
                      <Plus size={14} /> Add the first field
                    </button>
                  }
                />
              </div>
            ) : (
              <div className="fielddefinitions">
                {form.fields.map((field, index) => (
                  <FieldDefinitionEditor
                    key={field.key}
                    field={field}
                    index={index}
                    count={form.fields.length}
                    types={types}
                    onChange={next =>
                      setFields(form.fields.map((item, position) => (position === index ? next : item)))
                    }
                    onRemove={() => setFields(form.fields.filter((_, position) => position !== index))}
                    onMove={direction => {
                      const target = index + direction
                      if (target < 0 || target >= form.fields.length) return
                      const next = [...form.fields]
                      ;[next[index], next[target]] = [next[target] as Field, next[index] as Field]
                      setFields(next)
                    }}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="builderpreview">
          <div className="card cardbody">
            <h3>Editor preview</h3>
            <p className="dim2" style={{ margin: "4px 0 16px" }}>
              A quick look at the form your team will use.
            </p>
            <label className="f">
              <span className="fl">Title</span>
              <input type="text" disabled placeholder={`Untitled ${form.label.toLowerCase() || "entry"}`} />
            </label>
            {form.fields.length === 0 ? <div className="previewempty">Your fields will appear here.</div> : null}
            {form.fields.slice(0, 8).map((field, index) => (
              // Preview mirrors schema order and has no persistent row identity.
              // biome-ignore lint/suspicious/noArrayIndexKey: preview-only field
              <div className="previewfield" key={index}>
                <span>{field.label || "Unnamed field"}</span>
                <small>{FIELD_TYPES.find(option => option.value === field.type)?.label ?? field.type}</small>
              </div>
            ))}
            {form.fields.length > 8 ? <div className="dim2">+ {form.fields.length - 8} more fields</div> : null}
          </div>
        </aside>
      </div>
    </form>
  )
}

const TypesScreen = ({
  types,
  editing,
  go,
  onChanged,
  toast,
}: {
  types: ContentType[]
  editing?: string
  go: (route: Route) => void
  onChanged: () => Promise<void>
  toast: (message: string, bad?: boolean) => void
}) => {
  if (editing) {
    const existing = editing === "new" ? null : (types.find(type => type.name === editing) ?? null)
    if (editing !== "new" && !existing) return <Note kind="warn">That content type no longer exists.</Note>
    return <TypeBuilder existing={existing} types={types} go={go} onChanged={onChanged} toast={toast} />
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <div>
          <h1>
            Content types
            <Hint wide id="types.what" />
          </h1>
          <p className="dim2">Decide what your team can create and which fields they fill in.</p>
        </div>
        <button type="button" className="btn primary rowend" onClick={() => go({ name: "types", type: "new" })}>
          <Plus size={14} /> New content type
        </button>
      </div>

      <div className="card tablewrap">
        <table>
          <thead>
            <tr>
              <th>Content</th>
              <th style={{ width: 120 }}>Shape</th>
              <th style={{ width: 90 }}>Fields</th>
              <th style={{ width: 150 }}>Managed by</th>
              <th aria-label="Actions" style={{ width: 130 }} />
            </tr>
          </thead>
          <tbody>
            {types.map(type => (
              <tr key={type.id}>
                <td>
                  <button
                    type="button"
                    className="tablelink"
                    onClick={() => go({ name: "collection", type: type.name })}
                  >
                    {type.label}
                  </button>
                  <div className="dim2">{type.description || type.pluralLabel}</div>
                </td>
                <td>
                  <span className="pill">{type.kind === "single" ? "one page" : "collection"}</span>
                </td>
                <td className="dim">{type.fields.length}</td>
                <td className="dim2">{type.ownerPlugin ? `${type.ownerPlugin} plugin` : "Your team"}</td>
                <td>
                  {type.ownerPlugin ? (
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => go({ name: "collection", type: type.name })}
                    >
                      View content
                    </button>
                  ) : (
                    <button type="button" className="btn sm" onClick={() => go({ name: "types", type: type.name })}>
                      <Pencil size={12} /> Edit fields
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {types.length === 0 ? (
          <Empty
            title="Create your first kind of content"
            hint="A content type can be a collection like Products, or one page like your Homepage."
            action={
              <button type="button" className="btn primary" onClick={() => go({ name: "types", type: "new" })}>
                <Plus size={14} /> Create a content type
              </button>
            }
          />
        ) : null}
      </div>
    </>
  )
}

// login

const Login = ({ onDone }: { onDone: (identity: Identity) => void }) => {
  // Focused on mount rather than with autoFocus: same result on a dedicated
  // sign-in page, without the attribute that hurts on shared pages.
  const emailRef = useRef<HTMLInputElement>(null)
  useEffect(() => emailRef.current?.focus(), [])

  const [setupRequired, setSetupRequired] = useState<boolean | null>(null)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .setupStatus()
      .then(result => setSetupRequired(result.required))
      .catch(() => setSetupRequired(false))
  }, [])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const result = setupRequired ? await api.setup(name, email, password) : await api.login(email, password)
      setToken(result.token)
      onDone(result.user)
    } catch (caught) {
      setError(errorOf(caught))
    } finally {
      setBusy(false)
    }
  }

  if (setupRequired === null) return <Spinner />

  return (
    <div className="login">
      <div className="loginbox">
        <div className="loginhead">
          <div className="brandmark">{ADMIN.name?.charAt(0) ?? "I"}</div>
          <h1>{ADMIN.name ?? "Inkling"}</h1>
          <p>{setupRequired ? "Create the owner account for this site." : "Sign in to update your website."}</p>
        </div>

        <form className="card" onSubmit={submit}>
          <div className="cardbody">
            {error ? (
              <div style={{ marginBottom: 14 }}>
                <Note kind="err">{error}</Note>
              </div>
            ) : null}

            {setupRequired ? (
              <label className="f">
                <span className="fl">Your name</span>
                <input
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={event => setName(event.target.value)}
                  required
                />
              </label>
            ) : null}

            <label className="f">
              <span className="fl">Email</span>
              <input
                ref={emailRef}
                type="email"
                autoComplete="username"
                value={email}
                onChange={event => setEmail(event.target.value)}
                required
              />
            </label>

            <label className="f" style={{ marginBottom: 18 }}>
              <span className="fl">Password</span>
              <input
                type="password"
                autoComplete={setupRequired ? "new-password" : "current-password"}
                value={password}
                onChange={event => setPassword(event.target.value)}
                required
              />
              {setupRequired ? <span className="fh">Use at least 12 characters.</span> : null}
            </label>

            <button
              type="submit"
              className="btn primary"
              style={{ width: "100%", justifyContent: "center" }}
              disabled={busy}
            >
              {busy ? <span className="spin" /> : null}
              {busy ? (setupRequired ? "Creating your site" : "Signing in") : setupRequired ? "Create site" : "Sign in"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// shell

const GlobalSearch = ({ go }: { go: (route: Route) => void }) => {
  const input = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<Awaited<ReturnType<typeof api.search>> | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        input.current?.focus()
        setOpen(true)
      }
    }
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    addEventListener("keydown", shortcut)
    addEventListener("mousedown", outside)
    return () => {
      removeEventListener("keydown", shortcut)
      removeEventListener("mousedown", outside)
    }
  }, [])

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults(null)
      return
    }
    const timer = setTimeout(() => {
      void api
        .search(query.trim())
        .then(setResults)
        .catch(() => setResults({ entries: [], media: [] }))
    }, 220)
    return () => clearTimeout(timer)
  }, [query])

  const count = (results?.entries.length ?? 0) + (results?.media.length ?? 0)
  const choose = (route: Route) => {
    setOpen(false)
    setQuery("")
    go(route)
  }

  return (
    <div className="search" ref={root}>
      <Search size={14} />
      <input
        ref={input}
        type="search"
        role="combobox"
        value={query}
        placeholder="Search content and media…"
        aria-label="Search content and media"
        aria-expanded={open && query.length >= 2}
        aria-controls="global-search-results"
        onFocus={() => setOpen(true)}
        onChange={event => {
          setQuery(event.target.value)
          setOpen(true)
        }}
      />
      <kbd>⌘K</kbd>
      {open && query.trim().length >= 2 ? (
        <div className="searchmenu" id="global-search-results">
          {!results ? (
            <div className="searchstate">Searching…</div>
          ) : count === 0 ? (
            <div className="searchstate">No matches for “{query}”</div>
          ) : (
            <>
              {results.entries.length > 0 ? <div className="searchlabel">Content</div> : null}
              {results.entries.map(entry => (
                <button
                  type="button"
                  className="searchresult"
                  key={entry.id}
                  onClick={() => choose({ name: "editor", type: entry.type.name, id: entry.id })}
                >
                  <FileText size={14} />
                  <span>
                    <strong>{entry.title || "Untitled"}</strong>
                    <small>{entry.type.label}</small>
                  </span>
                  <Pill status={entry.status} />
                </button>
              ))}
              {results.media.length > 0 ? <div className="searchlabel">Media</div> : null}
              {results.media.map(item => (
                <button type="button" className="searchresult" key={item.id} onClick={() => choose({ name: "media" })}>
                  <ImageIcon size={14} />
                  <span>
                    <strong>{item.filename}</strong>
                    <small>{item.mime}</small>
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

// Panel icons are declared by name so a plugin never imports from the bundle.
// An unknown name falls back to Blocks rather than failing — a plugin naming an
// icon this build has never heard of is a cosmetic miss, not a broken screen.
const ICONS: Record<string, typeof FileText> = {
  "shopping-bag": LayoutGrid,
  "corner-up-right": ListTree,
  "list-checks": List,
  "trending-up": Activity,
  "at-sign": Link,
  inbox: Inbox,
  search: Search,
  settings: Settings,
  sliders: Settings,
  link: Link,
  send: Send,
  calendar: LayoutGrid,
  target: Activity,
  briefcase: Users,
}

// Changing your own password, which is the one account action nobody else can
// do for you: the Users screen deliberately hides "Reset password" on your own
// row, and an owner has nobody above them to ask. `POST /auth/password` proves
// the current password rather than trusting the session, so this collects it.
const ChangePassword = ({ onClose, toast }: { onClose: () => void; toast: (text: string, bad?: boolean) => void }) => {
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [again, setAgain] = useState("")
  const [busy, setBusy] = useState(false)

  // Mirrors the server's rule (src/auth/index.ts) so the failure is immediate
  // rather than a round trip. The server still enforces it — this is courtesy.
  const tooShort = next.length > 0 && next.length < 12
  const mismatch = again.length > 0 && next !== again
  const ready = current.length > 0 && next.length >= 12 && next === again && !busy

  const submit = async () => {
    setBusy(true)
    try {
      await api.changePassword(current, next)
      toast("Password changed; your other sessions were signed out")
      onClose()
    } catch (error) {
      toast(errorOf(error), true)
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Change your password"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" disabled={!ready} onClick={submit}>
            {busy ? "Changing" : "Change password"}
          </button>
        </>
      }
    >
      <Note kind="info">
        This signs out everywhere else you are logged in. The session you are using now stays open.
      </Note>
      <label className="f" style={{ marginTop: 14 }}>
        <span className="fl">Current password</span>
        <input
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={event => setCurrent(event.target.value)}
        />
      </label>
      <label className="f">
        <span className="fl">New password</span>
        <input
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={event => setNext(event.target.value)}
        />
        <span className="fh">At least 12 characters.</span>
      </label>
      <label className="f">
        <span className="fl">Confirm new password</span>
        <input
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={event => setAgain(event.target.value)}
          // Enter should submit a three-field form rather than needing the mouse.
          onKeyDown={event => {
            if (event.key === "Enter" && ready) void submit()
          }}
        />
      </label>
      {tooShort ? <Note kind="warn">New password must be at least 12 characters.</Note> : null}
      {mismatch ? <Note kind="warn">The two new passwords do not match.</Note> : null}
    </Modal>
  )
}

// ai

const brief = (value: unknown, length = 220): string => {
  if (value === null || value === undefined || value === "") return "—"
  const rendered = typeof value === "string" ? value : JSON.stringify(value)
  return rendered.length > length ? `${rendered.slice(0, length)}…` : rendered
}

type Change = { key: string; before: unknown; after: unknown }

const labelsOf = (raw: unknown): string => {
  const walk = (nodes: unknown): string[] =>
    Array.isArray(nodes)
      ? nodes.flatMap(node => {
          const item = node as { label?: unknown; children?: unknown }
          const children = walk(item.children)
          const own = String(item.label ?? "?")
          return children.length > 0 ? [`${own} (${children.join(", ")})`] : [own]
        })
      : []
  return walk(raw).join(" · ") || "nothing"
}

const keysOf = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.map(field => String((field as { key?: unknown }).key ?? "?")) : []

// A client secret is a password. It has already reached the model to get this
// far, but it should not also be sitting in a diff on a shared screen.
const SECRET_KEYS = new Set(["clientSecret", "secret", "password"])

const patchRows = (patch: Record<string, unknown>, before: Record<string, unknown> = {}): Change[] =>
  Object.entries(patch).map(([key, after]) => ({
    key,
    before: SECRET_KEYS.has(key) ? "—" : (before[key] ?? null),
    after: SECRET_KEYS.has(key) ? "•••••• (kept out of this diff)" : after,
  }))

// What the person is being asked to approve, flattened out of whichever shape
// the proposal took. A content-model change is described by its field keys
// rather than its JSON, because "adds `subtitle`, drops `kicker`" is the part
// that decides whether the change is safe — and the same reasoning drives every
// case below: show the consequence, not the payload.
const changesIn = (proposal: AgentProposal): Change[] => {
  switch (proposal.kind) {
    case "entry.update": {
      const data = (proposal.patch.data ?? {}) as Record<string, unknown>
      const out: Change[] = []
      if (proposal.patch.title !== undefined) {
        out.push({ key: "title", before: proposal.before.title, after: proposal.patch.title })
      }
      if (proposal.patch.slug !== undefined) {
        out.push({ key: "slug", before: proposal.before.slug, after: proposal.patch.slug })
      }
      for (const [key, after] of Object.entries(data)) {
        if (key === "__layout" && after && typeof after === "object") {
          const before = (proposal.before[key] ?? {}) as Record<string, unknown>
          for (const [part, value] of Object.entries(after))
            out.push({
              key: part === "order" ? "Section order" : "Hidden sections",
              before: before[part] ?? [],
              after: value,
            })
        } else out.push({ key, before: proposal.before[key] ?? null, after })
      }
      return out
    }

    // The patch is already flat — only the fields that differ from the revision.
    case "entry.restore":
      return patchRows(proposal.patch, proposal.before)

    case "entry.untrash":
      return [{ key: "page", before: "in the trash", after: "back where it was" }]

    case "entry.create": {
      const data = (proposal.payload.data ?? {}) as Record<string, unknown>
      return [
        { key: "title", before: null, after: proposal.payload.title },
        ...Object.entries(data).map(([key, after]) => ({ key, before: null, after })),
      ]
    }

    case "entry.status":
      return [{ key: "status", before: proposal.from, after: proposal.to }]

    case "entry.delete":
      return [{ key: "page", before: proposal.entryTitle, after: "moved to the trash, restorable" }]

    case "entry.terms":
      return [
        {
          key: "filed under",
          before: proposal.before.join(", ") || "nothing",
          after: proposal.labels.join(", ") || "nothing",
        },
      ]

    case "type.update": {
      const before = keysOf(proposal.before.fields)
      const after = keysOf(proposal.patch.fields)
      return [
        { key: "added", before: null, after: after.filter(key => !before.includes(key)).join(", ") || "nothing" },
        { key: "removed", before: null, after: before.filter(key => !after.includes(key)).join(", ") || "nothing" },
        { key: "order", before: before.join(" → "), after: after.join(" → ") },
      ]
    }

    case "type.create":
      return [
        { key: "name", before: null, after: proposal.payload.name },
        { key: "label", before: null, after: proposal.payload.label },
        { key: "kind", before: null, after: proposal.payload.kind },
        { key: "sections", before: null, after: keysOf(proposal.payload.fields).join(", ") || "none" },
      ]

    case "media.update":
      return patchRows(proposal.patch, proposal.before)

    case "taxonomy.create":
      return [
        { key: "label", before: null, after: proposal.payload.label },
        { key: "nests", before: null, after: proposal.payload.hierarchical ? "yes" : "no" },
      ]

    case "term.create":
      return [
        { key: "label", before: null, after: proposal.payload.label },
        { key: "inside", before: null, after: proposal.taxonomyLabel },
      ]

    case "settings.update":
      return patchRows(proposal.patch, proposal.before)

    // "buttons: background" reads as what is changing; the stored key is not.
    case "design.update":
      return proposal.changes.map(change => ({
        key: `${change.surface} · ${change.property}`,
        before: proposal.before[`${change.surface}.${change.property}`] ?? "original design",
        after: change.value ?? "original design",
      }))

    // A menu is a tree, and a JSON dump of one is unreadable at review time.
    // The labels in order are what a person is actually approving.
    case "menu.update": {
      const out: Change[] = [
        { key: "items", before: labelsOf(proposal.before.items), after: labelsOf(proposal.patch.items) },
      ]
      if (proposal.patch.label !== undefined) {
        out.unshift({ key: "menu name", before: proposal.before.label, after: proposal.patch.label })
      }
      return out
    }

    case "menu.create":
      return [
        { key: "menu name", before: null, after: proposal.menuLabel },
        { key: "items", before: null, after: labelsOf(proposal.items) },
      ]

    case "menu.delete":
      return [{ key: "menu", before: proposal.menuLabel, after: "deleted — this cannot be undone" }]

    case "plugin.state":
      return [
        { key: proposal.pluginLabel, before: proposal.enabled ? "off" : "on", after: proposal.enabled ? "on" : "off" },
      ]

    case "plugin.settings":
      return patchRows(proposal.patch, proposal.before)

    case "person.role":
      return [{ key: proposal.personName, before: proposal.from, after: proposal.to }]

    case "key.create":
      return [
        { key: "name", before: null, after: proposal.payload.name },
        {
          key: "may read",
          before: null,
          after: (proposal.payload.scopes as string[])?.join(", ") || "every content type",
        },
        { key: "expires", before: null, after: proposal.payload.expiresAt ?? "never" },
      ]

    case "webhook.create":
      return [
        { key: "name", before: null, after: proposal.payload.name },
        { key: "posts to", before: null, after: proposal.payload.url },
        { key: "on", before: null, after: (proposal.payload.events as string[])?.join(", ") },
      ]

    case "webhook.update":
      return patchRows(proposal.patch, proposal.before)

    case "social.app":
      return patchRows(proposal.patch, proposal.before)

    case "social.post":
      return [
        { key: "goes to", before: null, after: proposal.accounts.join(", ") },
        { key: "caption", before: null, after: proposal.payload.caption },
        { key: "when", before: null, after: proposal.payload.scheduledAt ?? "saved as a draft" },
      ]

    // Nothing to diff — the card is a button, not a change.
    case "admin.open":
      return []
  }
}

const targetOf = (proposal: AgentProposal): string => {
  switch (proposal.kind) {
    case "entry.update":
    case "entry.restore":
    case "entry.untrash":
    case "entry.status":
    case "entry.delete":
    case "entry.terms":
      return proposal.entryTitle
    case "entry.create":
      return `New ${proposal.typeName}`
    case "type.create":
      return `New ${proposal.typeName} model`
    case "type.update":
      return `${proposal.typeName} model`
    case "media.update":
      return proposal.filename
    case "taxonomy.create":
      return "A new way to file content"
    case "term.create":
      return proposal.taxonomyLabel
    case "settings.update":
      return "Site details"
    case "design.update":
      return "How the site looks"
    case "menu.update":
    case "menu.delete":
      return `${proposal.menuLabel} menu`
    case "menu.create":
      return "New menu"
    case "plugin.state":
    case "plugin.settings":
      return `${proposal.pluginLabel} plugin`
    case "person.role":
      return proposal.personName
    case "key.create":
      return "New delivery key"
    case "webhook.create":
      return "New webhook"
    case "webhook.update":
      return proposal.webhookName
    case "social.app":
      return `${proposal.networkLabel} setup`
    case "social.post":
      return "New social post"
    // The button already says where it goes, so a second line repeating it is
    // noise on the one card that has no diff under it.
    case "admin.open":
      return ""
  }
}

// Screens with no parameters of their own. Anything Inky names outside this set
// and the three below is refused rather than routed, so a screen it invented
// does not become a blank page.
const PLAIN_SCREENS = new Set([
  "dashboard",
  "activity",
  "media",
  "taxonomy",
  "menus",
  "website",
  "trash",
  "webhooks",
  "plugins",
  "settings",
  "keys",
  "agents",
  "users",
  "ai",
  "social",
  "socialposts",
  "socialcalendar",
  "socialaccounts",
  "socialsettings",
])

const routeFor = (proposal: Extract<AgentProposal, { kind: "admin.open" }>): Route | null => {
  const type = proposal.typeName ?? ""
  switch (proposal.screen) {
    case "collection":
      return type ? { name: "collection", type } : null
    case "editor":
      return type ? { name: "editor", type, id: proposal.entryId ?? null } : null
    case "types":
      return type ? { name: "types", type } : { name: "types" }
    case "socialcompose":
      return { name: "socialcompose", id: proposal.entryId ?? null }
    default:
      return PLAIN_SCREENS.has(proposal.screen) ? ({ name: proposal.screen } as Route) : null
  }
}

const ProposalCard = ({
  proposal,
  decided,
  canApply,
  onApply,
  onDismiss,
  onPreview,
  pending,
  failure,
}: {
  proposal: AgentProposal
  decided: "applied" | "dismissed" | undefined
  // False when the signed-in role cannot apply *this* proposal. Inky's reach
  // now covers menus, plugins, keys, and social setup, so one flag for the
  // whole panel would grey out an entry edit an author is entitled to make.
  canApply: boolean
  onApply: () => void
  onDismiss: () => void
  onPreview?: () => void
  pending?: boolean
  failure?: string
}) => {
  const changes = changesIn(proposal)
  const target = targetOf(proposal)
  // Navigation is not a change: it has no diff, nothing to dismiss, and the
  // button stays live so it can be pressed again after wandering off.
  const navigational = proposal.kind === "admin.open"

  return (
    <div className={cx("proposal", !navigational && decided)}>
      <div className="row">
        <div style={{ minWidth: 0 }}>
          <div className="proposalhead">{proposal.summary}</div>
          {target ? (
            <div className="dim2" style={{ fontSize: 12 }}>
              {target}
            </div>
          ) : null}
        </div>
        <div className="row rowend">
          {navigational ? (
            <button type="button" className="btn sm" onClick={onApply}>
              <ExternalLink size={13} /> {(proposal as Extract<AgentProposal, { kind: "admin.open" }>).label}
            </button>
          ) : decided === "applied" ? (
            <>
              {onPreview ? (
                <button type="button" className="btn sm" onClick={onPreview}>
                  <ExternalLink size={13} /> Preview page
                </button>
              ) : null}
              <span className="pill published">applied</span>
            </>
          ) : decided === "dismissed" ? (
            <span className="pill archived">dismissed</span>
          ) : (
            <>
              <button type="button" className="btn sm" disabled={pending} onClick={onDismiss}>
                Dismiss
              </button>
              <button
                type="button"
                className="btn primary sm"
                disabled={!canApply || pending}
                title={canApply ? undefined : "Your role cannot make this change"}
                onClick={onApply}
              >
                <Check size={13} /> {pending ? "Applying…" : failure ? "Try again" : "Apply"}
              </button>
            </>
          )}
        </div>
      </div>

      {failure ? (
        <div className="editorfailure" role="alert">
          {failure}
        </div>
      ) : null}
      {changes.length > 0 ? (
        <table className="difftable">
          <tbody>
            {changes.map(change => (
              <tr key={change.key}>
                <td className="mono dim2">{change.key}</td>
                <td className="dim2 diffbefore">{brief(change.before)}</td>
                <td>{brief(change.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  )
}

// What the person is looking at when they ask is sent with every turn, so "this
// page" and "change this" resolve to something instead of Inky having to ask.
// The type lives with the conversation, in ./inkystore.ts.
export type { InkyContext }

// Inky, reachable from wherever you already are. The AI screen still exists and
// is the same panel — this is the version you can open without leaving the page
// you are asking about, which is the whole reason it knows what "this" means.
const describe = (route: Route, types: ContentType[]): InkyContext => {
  const labelOf = (name: string) => types.find(t => t.name === name)?.label ?? name
  switch (route.name) {
    case "editor":
      return route.id
        ? { screen: `editing a ${labelOf(route.type)}`, type: route.type, entryId: route.id }
        : { screen: `writing a new ${labelOf(route.type)}`, type: route.type }
    case "collection":
      return {
        screen: `looking at the list of ${types.find(t => t.name === route.type)?.pluralLabel ?? route.type}`,
        type: route.type,
      }
    case "types":
      return route.type
        ? { screen: `changing the shape of ${labelOf(route.type)} pages`, type: route.type }
        : { screen: "looking at the shapes their pages can take" }
    case "website":
      return { screen: `editing shared website details${route.part ? ` (${route.part})` : ""}` }
    case "menus":
      return { screen: "editing the site's navigation menus" }
    case "settings":
      return { screen: "editing the site-wide details" }
    case "media":
      return { screen: "in the media library" }
    case "taxonomy":
      return { screen: "organising categories" }
    case "trash":
      return { screen: "looking through deleted content" }
    default:
      return { screen: `on the ${route.name} screen` }
  }
}

const InkyDock = ({
  route,
  types,
  toast,
  go,
}: {
  route: Route
  types: ContentType[]
  toast: (message: string, bad?: boolean) => void
  go: (route: Route) => void
}) => {
  const [open, setOpen] = useState(false)
  const { target } = useInky()
  const [attached, setAttached] = useState<{
    target: AgentSelection
    anchor?: ElementAnchor
    restore?: () => void
    path: string
  } | null>(null)
  const selection = attached?.target ?? target
  const context = {
    ...describe(route, types),
    ...(selection?.shared ? { entryId: undefined, type: undefined } : {}),
    selection: selection ?? undefined,
  }
  const close = useCallback(() => {
    const restore = attached?.restore
    setOpen(false)
    setAttached(null)
    requestAnimationFrame(() => {
      if (restore) restore()
      else document.querySelector<HTMLButtonElement>(".dockbubble")?.focus({ preventScroll: true })
    })
  }, [attached])
  useEffect(() => {
    const ask = (event: Event) => {
      const detail = (event as CustomEvent<{ target: AgentSelection; anchor?: ElementAnchor; restore?: () => void }>)
        .detail
      setAttached({ ...detail, path: href(route) })
      setOpen(true)
    }
    window.addEventListener("inkling:ask", ask)
    return () => window.removeEventListener("inkling:ask", ask)
  }, [route])
  useEffect(() => {
    setAttached(current => (current?.path === href(route) ? current : null))
  }, [route])

  // Escape closes it, because a panel that covers the corner of the screen
  // should not need the mouse to dismiss.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, close])

  // The AI screen is this same panel full-size; two of them at once would run
  // two conversations behind one button.
  if (route.name === "ai") return null

  return (
    <>
      {open ? (
        <InkyWindow anchor={attached?.anchor} label={selection ? `Ask Inky about ${selection.label}` : "Ask Inky"}>
          <div className="dockhead">
            <Sparkles size={15} />
            <div className="inkysubject">
              <strong>Inky</strong>
              <span className="dockwhere">{selection ? `About: ${selection.label}` : context.screen}</span>
            </div>
            <button
              type="button"
              className="btn ghost sm rowend"
              data-inky-initial
              aria-label="Close Inky"
              onClick={close}
            >
              <X size={14} />
            </button>
          </div>
          {selection?.shared ? <p className="inkyselection">This item is shared across your website.</p> : null}
          <AgentPanel toast={toast} go={go} context={context} compact />
        </InkyWindow>
      ) : null}

      <button
        type="button"
        className={cx("dockbubble", open && "on")}
        aria-label={open ? "Close Inky" : "Ask Inky"}
        title={open ? "Close Inky" : "Ask Inky"}
        aria-expanded={open}
        onClick={() => {
          if (open) close()
          else setOpen(true)
        }}
      >
        {open ? <X size={20} /> : <Sparkles size={20} />}
      </button>
    </>
  )
}

const AgentPanel = ({
  toast,
  go,
  context,
  compact,
}: {
  toast: (message: string, bad?: boolean) => void
  go: (route: Route) => void
  context?: InkyContext
  compact?: boolean
}) => {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof api.agentStatus>> | null>(null)
  // The conversation is not this component's: it outlives it, so closing the
  // dock or following Inky to another screen does not end it. See inkystore.ts.
  const { turns, proposals, decided, draft, running } = useInky()
  // A delivery key and a webhook secret exist exactly once, at the moment they
  // are created. Everything else about a proposal can be looked at again.
  const [fresh, setFresh] = useState<{ title: string; value: string } | null>(null)
  const [created, setCreated] = useState<Record<string, string>>({})
  const [applying, setApplying] = useState<string | null>(null)
  const [applyErrors, setApplyErrors] = useState<Record<string, string>>({})
  const [batch, setBatch] = useState(false)
  const applyLock = useRef(false)
  const tail = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (
      compact &&
      context?.selection &&
      status?.configured &&
      document.activeElement?.hasAttribute("data-inky-initial")
    )
      composer.current?.focus({ preventScroll: true })
  }, [compact, context?.selection, status?.configured])

  useEffect(() => {
    api
      .agentStatus()
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [])

  // Every delta replaces the turns array, so this follows the answer as it is
  // written rather than only when a turn ends — otherwise a long one scrolls
  // out of view mid-sentence. Nothing to follow before the first turn.
  useEffect(() => {
    if (turns.length > 0) tail.current?.scrollIntoView({ block: "end" })
  }, [turns])

  // While this is mounted it is who an answer in flight reports to: toasts, and
  // the one thing Inky does rather than proposes — taking you to a screen. `go`
  // still asks about unsaved work.
  useEffect(
    () =>
      attach({
        toast,
        onProposal: proposal => {
          if (proposal.kind !== "admin.open") return
          const route = routeFor(proposal)
          if (route) go(route)
        },
      }),
    [toast, go],
  )

  const send = () => {
    void sendToInky(context)
    tail.current?.scrollIntoView({ block: "end", behavior: "smooth" })
  }

  // Applying sends the change through the ordinary admin routes — the same ones
  // the screens use — so it is validated, revisioned, and audited as this user's
  // change rather than as something a machine did. Two of them hand back a
  // secret that exists exactly once, which is what `fresh` is for.
  const apply = async (proposal: AgentProposal): Promise<boolean> => {
    if (applyLock.current || readInky().decided[proposal.id]) return false
    if (document.body.dataset.unsaved === "true") {
      setApplyErrors(current => ({
        ...current,
        [proposal.id]:
          "Save or discard your open edits first, then apply this change. This keeps your work from being overwritten.",
      }))
      return false
    }
    applyLock.current = true
    setApplying(proposal.id)
    setApplyErrors(current => ({ ...current, [proposal.id]: "" }))
    try {
      switch (proposal.kind) {
        case "entry.update":
          await api.updateEntry(proposal.entryId, proposal.patch as Partial<Entry>)
          break
        case "entry.create": {
          const saved = await api.createEntry(proposal.typeName, proposal.payload as Partial<Entry>)
          setCreated(current => ({ ...current, [proposal.id]: saved.id }))
          break
        }
        case "entry.restore":
          await api.restoreRevision(proposal.revisionId)
          break
        case "entry.untrash":
          await api.restoreEntry(proposal.entryId)
          break
        case "entry.status":
          // Publishing has its own route because it revalidates the entry
          // against its content type; the editorial statuses share one.
          await (proposal.to === "published"
            ? api.publishEntry(proposal.entryId)
            : api.setEntryStatus(proposal.entryId, proposal.to as "draft" | "review" | "archived"))
          break
        case "entry.delete":
          await api.deleteEntry(proposal.entryId)
          break
        case "entry.terms":
          await api.setEntryTerms(proposal.entryId, proposal.termIds)
          break
        case "type.update":
          await api.updateType(proposal.typeName, proposal.patch as Partial<ContentType>)
          break
        case "type.create":
          await api.createType(proposal.payload as Partial<ContentType>)
          break
        case "media.update":
          await api.updateMedia(proposal.mediaId, proposal.patch as Partial<Media>)
          break
        case "taxonomy.create":
          await api.createTaxonomy(proposal.payload as { label: string; hierarchical: boolean; name?: string })
          break
        case "term.create":
          await api.createTerm(proposal.taxonomyName, proposal.payload as { label: string })
          break
        case "settings.update":
          await api.saveSettings(proposal.patch)
          break
        case "design.update":
          await api.saveDesign(proposal.changes)
          break
        case "menu.update":
          await api.saveMenu(
            proposal.menuName,
            (proposal.patch.label as string) ?? proposal.menuLabel,
            (proposal.patch.items ?? []) as MenuItem[],
          )
          break
        case "menu.create":
          await api.createMenu(proposal.menuLabel, proposal.items as MenuItem[], proposal.menuName)
          break
        case "menu.delete":
          await api.deleteMenu(proposal.menuName)
          break
        case "plugin.state":
          await (proposal.enabled ? api.enablePlugin(proposal.pluginName) : api.disablePlugin(proposal.pluginName))
          break
        case "plugin.settings":
          await api.savePluginSettings(proposal.pluginName, proposal.patch)
          break
        case "person.role":
          await api.updateUser(proposal.userId, { role: proposal.to })
          break
        case "key.create": {
          const created = await api.createKey(
            String(proposal.payload.name ?? ""),
            (proposal.payload.scopes as string[]) ?? [],
            proposal.payload.expiresAt as string | undefined,
          )
          setFresh({ title: "Copy your delivery key", value: created.key })
          break
        }
        case "webhook.create": {
          const created = await api.createWebhook(
            proposal.payload as { name: string; url: string; events: string[]; active: boolean },
          )
          setFresh({ title: "Copy the signing secret", value: created.secret })
          break
        }
        case "webhook.update":
          await api.updateWebhook(proposal.webhookId, proposal.patch as Partial<Webhook>)
          break
        case "social.app": {
          const patch = proposal.patch
          // Built out rather than cast: the route reads an absent secret as
          // "keep the stored one", and an absent URL as "use the default".
          const input: SocialAppInput = {
            enabled: patch.enabled !== false,
            clientId: String(patch.clientId ?? ""),
            ...(patch.clientSecret === undefined ? {} : { clientSecret: String(patch.clientSecret) }),
            authorizeUrl: (patch.authorizeUrl as string | undefined) ?? null,
            tokenUrl: (patch.tokenUrl as string | undefined) ?? null,
            scopes: (patch.scopes as string | undefined) ?? null,
          }
          await api.saveSocialApp(proposal.network, input)
          break
        }
        case "social.post":
          await api.createSocialPost(proposal.payload as SocialPostInput)
          break
        // Not a change, so nothing is sent and nothing is decided — `go` asks
        // about unsaved work on the way, which is why it is the only mover.
        case "admin.open": {
          const route = routeFor(proposal)
          if (route) go(route)
          else toast("Inky asked for a screen that does not exist", true)
          return !!route
        }
      }

      decide(proposal.id, "applied")
      window.dispatchEvent(new Event("inkling:changed"))
      toast("Change applied")
      return true
    } catch (error) {
      const fields = fieldErrors(error)
      const detail = Object.entries(fields)
        .map(([key, message]) => `${key}: ${message}`)
        .join(". ")
      setApplyErrors(current => ({
        ...current,
        [proposal.id]: `Not applied. ${detail || errorOf(error)}. Your other changes are still here.`,
      }))
      toast(errorOf(error), true)
      return false
    } finally {
      applyLock.current = false
      setApplying(null)
    }
  }

  if (!status) return <Spinner />

  if (!status.configured)
    return (
      <Note kind="info">
        No AI provider is connected yet. Connect one under <strong>Providers</strong> and Inky turns on.
      </Note>
    )

  if (!status.supported)
    return (
      <Note kind="warn">
        Inky needs a provider that supports tool use, and {status.provider} is connected. The writing assistant in the
        entry editor still works.
      </Note>
    )

  if (!status.mayUse) return <Note kind="warn">Your role cannot use the assistant.</Note>

  // Whether *this* proposal's Apply will be accepted, decided by the same
  // capability the route will check rather than by a role comparison kept in
  // the browser — see `scopesFor`.
  const allowed = (proposal: AgentProposal) => status.scopes.includes(proposal.needs)

  const previewId = (proposal: AgentProposal): string | null => {
    switch (proposal.kind) {
      case "entry.update":
      case "entry.restore":
      case "entry.untrash":
      case "entry.status":
      case "entry.terms":
        return proposal.entryId
      case "entry.create":
        return created[proposal.id] ?? null
      default:
        return null
    }
  }

  const previewApplied = async (entryId: string) => {
    const tab = window.open("about:blank", "_blank")
    if (!tab) {
      toast("Allow pop-ups to open the preview", true)
      return
    }
    try {
      const link = await api.previewEntry(entryId)
      if (!link.siteUrl) throw new Error("Set a page URL for this content type to preview it")
      tab.opener = null
      tab.location.replace(link.siteUrl)
    } catch (error) {
      tab.close()
      toast(errorOf(error), true)
    }
  }

  // Navigation cards are not pending decisions: they have already happened, and
  // sweeping one into "Apply all" would move the screen mid-batch.
  const open = proposals.filter(
    proposal => proposal.kind !== "admin.open" && !decided[proposal.id] && allowed(proposal),
  )
  const refused = proposals.filter(proposal => !decided[proposal.id] && !allowed(proposal))

  return (
    <div className={cx("agent", compact && "agentcompact")}>
      <div className="agentlog">
        {turns.length === 0 ? (
          <div className="agentintro">
            <Sparkles size={22} />
            <h3>
              Hi, I'm Inky <Hint id="ai.reach" />
            </h3>
            {context?.selection ? (
              <p className="dim2">
                Tell me what you want to change about <strong>{context.selection.label}</strong>. I’ll read its saved
                content and prepare a change for you to review.
              </p>
            ) : (
              <p className="dim2">
                Tell me what you want in your own words — a page, its wording, what a page is made of, your navigation,
                your categories, who has an account, or getting a social network connected. I'll read your site, work
                out what that means, show you the change before anything is saved, and take you to the right screen when
                the last step is one only you can do.
              </p>
            )}
            <div className="agentseeds">
              {(context?.selection
                ? ["What can I change here?", "Help me update this"]
                : [
                    "Update the contact details in our footer",
                    "Make the homepage opening shorter and warmer",
                    "Help me set up posting to Instagram",
                    "Give our new designer an account that can publish",
                    "Which pages are missing a description?",
                  ]
              ).map(seed => (
                <button type="button" key={seed} className="btn sm" onClick={() => setDraft(seed)}>
                  {seed}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn, index) => (
            <div className={cx("turn", turn.role)} key={turn.id}>
              <div className="turnwho">
                {turn.role === "you" ? "You" : "Inky"}
                {turn.targetLabel ? ` · ${turn.targetLabel}` : ""}
              </div>
              {turn.tools.length > 0 ? (
                <div className="turntools">
                  {turn.tools.map(tool => (
                    <span key={tool.id}>{activityLabel(tool.name)}</span>
                  ))}
                </div>
              ) : null}
              <div className="turntext">{turn.text || (running && index === turns.length - 1 ? "Working…" : "")}</div>
            </div>
          ))
        )}
        <div ref={tail} />
      </div>

      {proposals.length > 0 ? (
        <div className="proposals">
          <div className="row" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Proposed changes</h3>
            <Hint id="ai.inky" />
            {open.length > 1 ? (
              <button
                type="button"
                className="btn sm rowend"
                disabled={batch || applying !== null}
                onClick={async () => {
                  setBatch(true)
                  try {
                    for (const proposal of open) if (!(await apply(proposal))) break
                  } finally {
                    setBatch(false)
                  }
                }}
              >
                {batch ? "Applying changes…" : "Apply all"}
              </button>
            ) : null}
          </div>
          {refused.length > 0 ? (
            <Note kind="warn">
              {refused.length === 1 ? "One of these needs" : `${refused.length} of these need`} a role above yours. Ask
              an admin, or dismiss {refused.length === 1 ? "it" : "them"}.
            </Note>
          ) : null}
          {proposals.map(proposal => (
            <ProposalCard
              key={proposal.id}
              proposal={proposal}
              decided={decided[proposal.id]}
              canApply={allowed(proposal) && applying === null && !batch}
              pending={applying === proposal.id}
              failure={applyErrors[proposal.id]}
              onApply={() => void apply(proposal)}
              onDismiss={() => decide(proposal.id, "dismissed")}
              onPreview={
                decided[proposal.id] === "applied" && previewId(proposal)
                  ? () => void previewApplied(previewId(proposal) as string)
                  : undefined
              }
            />
          ))}
          <p className="dim2" style={{ fontSize: 12 }}>
            Applied changes go through the same save you would make by hand, so each one is validated, recorded in
            Activity, and — for a page — leaves a revision you can restore from its history.
          </p>
        </div>
      ) : null}

      <div className="agentbar">
        <textarea
          ref={composer}
          value={draft}
          rows={2}
          aria-label={context?.selection ? `Message Inky about ${context.selection.label}` : "Message Inky"}
          placeholder={
            context?.selection
              ? "What would you like to change here?"
              : "Ask Inky for anything about this site — a page, your menu, your categories, connecting a network…"
          }
          disabled={running}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) send()
          }}
        />
        <button type="button" className="btn primary" disabled={running || !draft.trim()} onClick={send}>
          <Send size={14} /> {running ? "Working…" : "Send"}
        </button>
      </div>
      <p className="dim2" style={{ fontSize: 12 }}>
        {status.model} · ⌘↵ to send.{" "}
        {turns.length > 0 && !running ? (
          <>
            <button type="button" className="linkish" onClick={newConversation}>
              New conversation
            </button>
            .{" "}
          </>
        ) : null}
        Inky can read everything in this admin;{" "}
        <button type="button" className="linkish" onClick={() => go({ name: "activity" })}>
          every run is recorded in Activity
        </button>
        .
      </p>

      {fresh ? (
        <Modal
          title={fresh.title}
          onClose={() => setFresh(null)}
          footer={
            <button type="button" className="btn primary" onClick={() => setFresh(null)}>
              Done
            </button>
          }
        >
          <Note kind="warn">This is the only time it is shown. Store it somewhere safe now.</Note>
          <input
            className="mono"
            readOnly
            value={fresh.value}
            style={{ marginTop: 14 }}
            onFocus={event => event.target.select()}
          />
        </Modal>
      ) : null}
    </div>
  )
}

const AiProviders = ({ toast }: { toast: (message: string, bad?: boolean) => void }) => {
  const [testing, setTesting] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({})
  const [providers, setProviders] = useState<AiProvider[]>([])
  const [redirectUri, setRedirectUri] = useState("")
  const [items, setItems] = useState<AiCredential[]>([])
  const [busy, setBusy] = useState(true)
  const [choice, setChoice] = useState("anthropic")
  const [key, setKey] = useState("")
  const [model, setModel] = useState("")
  const [baseUrl, setBaseUrl] = useState("")

  const load = useCallback(async () => {
    const [catalog, credentials] = await Promise.all([api.aiProviders(), api.aiCredentials()])
    setProviders(catalog.data)
    setRedirectUri(catalog.redirectUri)
    setItems(credentials)
    setBusy(false)
  }, [])

  useEffect(() => {
    void load().catch(() => setBusy(false))
  }, [load])

  // The OAuth return leg drops the browser back here with an outcome in the
  // query string, since a redirect is the only channel it has. Reading it once
  // and clearing it keeps a refresh from repeating the message.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const outcome = params.get("connected")
    if (!outcome) return
    toast(outcome === "ok" ? "Provider connected" : (params.get("reason") ?? "Could not connect"), outcome !== "ok")
    history.replaceState({}, "", location.pathname)
  }, [toast])

  const selected = providers.find(provider => provider.name === choice)

  if (busy) return <Spinner />

  return (
    <>
      <div className="card">
        <div className="cardbody">
          <h3 style={{ marginTop: 0 }}>Connected</h3>
          {items.length === 0 ? (
            <Empty title="Nothing connected" hint="The writing assistant and Inky stay off until a provider is here." />
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Provider</th>
                  <th>Signed in as</th>
                  <th>Model</th>
                  <th>Last used</th>
                  <th style={{ width: 200 }} />
                </tr>
              </thead>
              <tbody>
                {items.map(item => (
                  <tr key={item.id}>
                    <td style={{ fontWeight: 550 }}>
                      {item.label}
                      {item.isDefault ? (
                        <span className="pill on" style={{ marginLeft: 8 }}>
                          default
                        </span>
                      ) : null}
                    </td>
                    <td className="dim2">
                      {item.authKind === "oauth" ? (item.account ?? "authorized account") : `key ${item.hint}`}
                    </td>
                    <td className="mono dim2">{item.model}</td>
                    <td className="dim2">{ago(item.lastUsedAt)}</td>
                    <td>
                      <div className="row">
                        <button
                          type="button"
                          className="btn sm"
                          disabled={testing !== null}
                          onClick={async () => {
                            setTesting(item.id)
                            try {
                              const result = await api.testAiCredential(item.id, true)
                              setTestResults(current => ({
                                ...current,
                                [item.id]: {
                                  ok: result.ok,
                                  text: result.ok
                                    ? "Editing tools connected"
                                    : (result.error ?? "The model could not use editing tools."),
                                },
                              }))
                              toast(
                                result.ok
                                  ? `${result.model} can use Inky’s editing tools`
                                  : (result.error ?? "The provider did not answer"),
                                !result.ok,
                              )
                              await load()
                            } catch (error) {
                              setTestResults(current => ({
                                ...current,
                                [item.id]: { ok: false, text: errorOf(error) },
                              }))
                            } finally {
                              setTesting(null)
                            }
                          }}
                        >
                          {testing === item.id ? "Testing…" : "Test Inky"}
                        </button>
                        {item.isDefault ? null : (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={async () => {
                              try {
                                await api.updateAiCredential(item.id, { isDefault: true })
                                await load()
                              } catch (error) {
                                toast(errorOf(error), true)
                              }
                            }}
                          >
                            Use this
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn danger sm"
                          onClick={async () => {
                            if (!confirm(`Disconnect ${item.label}? The assistant stops until another is connected.`))
                              return
                            try {
                              await api.deleteAiCredential(item.id)
                              await load()
                            } catch (error) {
                              toast(errorOf(error), true)
                            }
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      {testResults[item.id] ? (
                        <p role="status" className={testResults[item.id]?.ok ? "dim" : "bad"}>
                          {testResults[item.id]?.text}
                        </p>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card">
        <div className="cardbody">
          <h3 style={{ marginTop: 0 }}>Connect a provider</h3>
          <p className="dim2">
            This connection powers Inky for everyone on this website. Your editors do not need to set up their own
            provider. Test Inky after connecting to check that the model can use editing tools.
          </p>

          <label className="f">
            <span className="fl">
              Provider
              <Hint wide id="ai.provider" />
            </span>
            <select
              value={choice}
              onChange={event => {
                setChoice(event.target.value)
                setKey("")
                setModel("")
                setBaseUrl("")
              }}
            >
              {providers.map(provider => (
                <option key={provider.name} value={provider.name}>
                  {provider.label}
                </option>
              ))}
            </select>
            <span className="fh">{selected?.help}</span>
          </label>

          {selected?.oauth ? (
            <div className="connectrow">
              <button
                type="button"
                className="btn primary"
                onClick={async () => {
                  try {
                    const started = await api.startAiOauth(selected.name)
                    location.assign(started.url)
                  } catch (error) {
                    toast(errorOf(error), true)
                  }
                }}
              >
                <ExternalLink size={14} /> Continue with {selected.label}
              </button>
              <span className="dim2">
                Authorize an account instead of storing a key. You can come back and revoke it at any time.
              </span>
            </div>
          ) : null}

          {selected?.oauth ? <div className="or">or</div> : null}

          {selected?.needsKey ? (
            <label className="f">
              <span className="fl">
                API key
                <Hint id="ai.key" />
              </span>
              <input
                type="password"
                value={key}
                autoComplete="off"
                placeholder="sk-…"
                onChange={event => setKey(event.target.value)}
              />
              <span className="fh">
                Stored encrypted and never shown again. Rotating SECRET invalidates it, the same way it invalidates
                sessions.
              </span>
            </label>
          ) : null}

          {selected?.needsBaseUrl ? (
            <label className="f">
              <span className="fl">
                Base URL
                <Hint id="ai.baseUrl" />
              </span>
              <input
                value={baseUrl}
                placeholder="http://127.0.0.1:11434"
                onChange={event => setBaseUrl(event.target.value)}
              />
            </label>
          ) : null}

          <label className="f">
            <span className="fl">
              Model
              <Hint wide id="ai.model" />
            </span>
            <input
              value={model}
              placeholder={selected?.defaultModel}
              list={`models-${choice}`}
              onChange={event => setModel(event.target.value)}
            />
            <datalist id={`models-${choice}`}>
              {(selected?.models ?? []).map(name => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <span className="fh">Leave blank for {selected?.defaultModel}. Newer models can be typed in.</span>
          </label>

          <button
            type="button"
            className="btn primary"
            disabled={(selected?.needsKey ?? false) && key.trim().length < 8}
            onClick={async () => {
              try {
                await api.connectAiKey({
                  provider: choice,
                  key: key.trim() || undefined,
                  model: model.trim() || undefined,
                  baseUrl: baseUrl.trim() || undefined,
                })
                setKey("")
                toast("Provider connected")
                await load()
              } catch (error) {
                toast(errorOf(error), true)
              }
            }}
          >
            Connect with a key
          </button>
        </div>
      </div>

      <div className="card">
        <div className="cardbody">
          <h3 style={{ marginTop: 0 }}>Use your ChatGPT account</h3>
          <p className="dim2">
            You can connect this website inside ChatGPT and work there with your ChatGPT account.{" "}
            <a href="/mcp/setup" target="_blank" rel="noreferrer">
              Follow the connection guide
            </a>
            .
          </p>
          <p className="dim2">
            A “Sign in with ChatGPT” connection that powers Inky on this hosted website requires approval from OpenAI.
            It is not enabled here. An OpenAI API connection uses separate API billing.
          </p>
          <a href="https://developers.openai.com/siwc/token-sharing-open-source" target="_blank" rel="noreferrer">
            ChatGPT plan usage requirements
          </a>
        </div>
      </div>
      <details className="card">
        <summary className="cardbody">Advanced connection setup</summary>
        <div className="cardbody">
          <h3 style={{ marginTop: 0 }}>Using OAuth</h3>
          <p className="dim2">
            An OAuth button appears above only for providers this install has a registered client for. Register one with
            the provider using the redirect URI below, then set{" "}
            <span className="mono">AI_OAUTH_&lt;PROVIDER&gt;_CLIENT_ID</span> (and a secret, if the provider issues one)
            in your environment. There is no shared client a self-hosted CMS could ship — a redirect URI has to be
            registered against your own domain.
          </p>
          <div className="connectrow">
            <code className="mono">{redirectUri}</code>
            <button
              type="button"
              className="btn sm"
              onClick={async () => {
                await navigator.clipboard.writeText(redirectUri).catch(() => {})
                toast("Redirect URI copied")
              }}
            >
              <Copy size={13} /> Copy
            </button>
          </div>
        </div>
      </details>
    </>
  )
}

const AiScreen = ({
  role,
  toast,
  go,
}: {
  role: string
  toast: (message: string, bad?: boolean) => void
  go: (route: Route) => void
}) => {
  const mayManage = hasRole(role, "admin")
  // An operator arriving from an OAuth redirect should land on the tab that
  // shows them what happened, not on the agent.
  const [tab, setTab] = useState<"agent" | "providers">(
    mayManage && new URLSearchParams(location.search).has("connected") ? "providers" : "agent",
  )

  return (
    <>
      <div className="row" style={{ marginBottom: 18 }}>
        <div>
          <h1>AI</h1>
          <p className="dim2">Inky, who knows this site's content, and the provider they run on.</p>
        </div>
      </div>

      {mayManage ? (
        <div className="tabs">
          <button type="button" className={cx("tab", tab === "agent" && "on")} onClick={() => setTab("agent")}>
            Inky
          </button>
          <button type="button" className={cx("tab", tab === "providers" && "on")} onClick={() => setTab("providers")}>
            Providers
          </button>
        </div>
      ) : null}

      {tab === "providers" && mayManage ? <AiProviders toast={toast} /> : <AgentPanel toast={toast} go={go} />}
    </>
  )
}

// social

// A post's status maps onto the pill colours entries already use, because they
// mean the same things to the eye: green is out, blue is coming, amber wants
// looking at, red went wrong.
const SOCIAL_PILL: Record<string, string> = {
  draft: "draft",
  scheduled: "scheduled",
  publishing: "review",
  posted: "published",
  partial: "review",
  failed: "archived",
  canceled: "off",
}

const SOCIAL_WORD: Record<string, string> = {
  draft: "draft",
  scheduled: "scheduled",
  publishing: "sending",
  posted: "posted",
  partial: "part posted",
  failed: "failed",
  canceled: "canceled",
}

const SocialStatus = ({ status }: { status: string }) => (
  <span className={cx("pill", SOCIAL_PILL[status] ?? "draft")}>{SOCIAL_WORD[status] ?? status}</span>
)

// The same rules the server applies in src/social/networks.ts#violations,
// repeated here so the composer can say "X allows 280 characters" while it is
// being typed rather than after a round trip. The server stays the authority —
// this is only ever allowed to be *earlier*, never more permissive.
const socialProblems = (
  network: SocialNetwork,
  caption: string,
  shape: { images: number; videos: number },
): string[] => {
  const out: string[] = []
  const rule = network.media
  if (caption.length > network.limit) {
    out.push(
      `${network.label} allows ${network.limit.toLocaleString()} characters and this is ${caption.length.toLocaleString()}`,
    )
  }
  if (shape.videos > 1) out.push(`${network.label} takes one video per post`)
  if (shape.videos > 0 && !rule.video) out.push(`${network.label} does not take video`)
  if (shape.images > 0 && rule.images === 0) out.push(`${network.label} does not take images`)
  if (shape.images > rule.images && rule.images > 0) {
    out.push(`${network.label} takes up to ${rule.images} image${rule.images === 1 ? "" : "s"}`)
  }
  if (shape.images > 0 && shape.videos > 0 && !rule.coverImage) {
    out.push(`${network.label} takes images or a video, not both`)
  }
  if (shape.videos > 0 && shape.images === 0 && rule.coverImage) {
    out.push(`A ${network.label} video needs a cover image — ${network.label} will not make one`)
  }
  if (rule.requiresMedia === "video" && shape.videos === 0) out.push(`${network.label} needs a video`)
  if (rule.requiresMedia === "image" && shape.images === 0) out.push(`${network.label} needs an image`)
  if (rule.requiresMedia === "any" && shape.images + shape.videos === 0) {
    out.push(`${network.label} needs an image or a video`)
  }
  if (!rule.requiresMedia && caption.trim() === "" && shape.images + shape.videos === 0) {
    out.push(`${network.label} needs a caption or something to show`)
  }
  return out
}

const SocialTargets = ({ post }: { post: SocialPost }) => (
  <div className="socialtargets">
    {post.targets.map(target => (
      <span
        key={target.id}
        className={cx(
          "netchip sm",
          target.status === "posted" && "ok",
          target.status === "failed" && "bad",
          target.status === "publishing" && "busy",
        )}
        title={target.error ?? target.account ?? target.networkLabel}
      >
        {target.networkLabel}
        {target.status === "posted" && target.url ? (
          <a href={target.url} target="_blank" rel="noreferrer noopener" aria-label={`Open on ${target.networkLabel}`}>
            <ExternalLink size={11} />
          </a>
        ) : null}
        {target.status === "failed" ? <AlertTriangle size={11} /> : null}
      </span>
    ))}
  </div>
)

const SocialPostRow = ({ post, go }: { post: SocialPost; go: (route: Route) => void }) => {
  const failures = post.targets.filter(target => target.status === "failed")
  return (
    <div className="socialrow">
      <div style={{ minWidth: 0, flex: 1 }}>
        <button type="button" className="tablelink" onClick={() => go({ name: "socialcompose", id: post.id })}>
          {post.title}
        </button>
        <div className="dim2 socialcaption">{post.caption || "No caption"}</div>
        <div className="row" style={{ marginTop: 7, gap: 8 }}>
          <SocialStatus status={post.status} />
          <SocialTargets post={post} />
        </div>
        {failures.length > 0 ? (
          <div className="socialerror">
            {/* The network's own sentence, not a count. It is the whole
                diagnosis, and hiding it behind a click hides the fix. */}
            {failures[0]?.networkLabel}: {failures[0]?.error}
          </div>
        ) : null}
      </div>
      <div className="dim2 socialwhen">
        {post.status === "scheduled" ? (
          <>
            <Clock size={12} /> {ago(post.scheduledAt)}
          </>
        ) : post.publishedAt ? (
          ago(post.publishedAt)
        ) : (
          `edited ${ago(post.updatedAt)}`
        )}
      </div>
    </div>
  )
}

const SocialDashboard = ({
  go,
  canConnect,
  toast,
}: {
  go: (route: Route) => void
  canConnect: boolean
  toast: (message: string, bad?: boolean) => void
}) => {
  const [data, setData] = useState<SocialOverview | null>(null)
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    api
      .socialOverview()
      .then(setData)
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [toast])

  if (busy) return <Spinner />
  if (!data) return <Note kind="warn">The social dashboard could not be loaded.</Note>

  const nothingConnected = data.accounts.length === 0

  return (
    <>
      <div className="cardhead" style={{ padding: 0, border: 0, marginBottom: 16 }}>
        <h2>Social</h2>
        <div className="row rowend">
          <button type="button" className="btn" onClick={() => go({ name: "socialcalendar" })}>
            <CalendarDays size={14} /> Calendar
          </button>
          <button type="button" className="btn primary" onClick={() => go({ name: "socialcompose", id: null })}>
            <Plus size={14} /> New post
          </button>
        </div>
      </div>

      {nothingConnected ? (
        <Note kind="info">
          <div className="notebody">
            <b>No accounts are connected yet</b>
            <p>
              A post needs somewhere to go. Connect an account and it becomes an option in the composer — nothing else
              here changes.
            </p>
            {canConnect ? (
              <button type="button" className="btn primary sm" onClick={() => go({ name: "socialaccounts" })}>
                Connect an account
              </button>
            ) : (
              <span className="dim2">An admin connects accounts.</span>
            )}
          </div>
        </Note>
      ) : null}

      <div className="grid g4">
        {(
          [
            ["Drafts", data.counts.drafts],
            ["Scheduled", data.counts.scheduled],
            ["Posted", data.counts.posted],
            ["Need attention", data.counts.partial + data.counts.failed],
          ] as const
        ).map(([label, value]) => (
          <div className="card stat" key={label}>
            <div className="statnum">{value.toLocaleString()}</div>
            <div className="statlabel">{label}</div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="cardhead">
          <h2>Going out next</h2>
          <button type="button" className="btn ghost sm rowend" onClick={() => go({ name: "socialposts" })}>
            All posts
          </button>
        </div>
        <div className="cardbody">
          {data.upcoming.length === 0 ? (
            <Empty title="Nothing scheduled" hint="A post with a time on it appears here until it goes out." />
          ) : (
            data.upcoming.map(post => <SocialPostRow key={post.id} post={post} go={go} />)
          )}
        </div>
      </div>

      <div className="card">
        <div className="cardhead">
          <h2>Recently sent</h2>
        </div>
        <div className="cardbody">
          {data.recent.length === 0 ? (
            <Empty
              title="Nothing has gone out yet"
              hint="Write a post and send it, and it lands here with its links."
            />
          ) : (
            data.recent.map(post => <SocialPostRow key={post.id} post={post} go={go} />)
          )}
        </div>
      </div>

      {data.accounts.some(account => account.error) ? (
        <Note kind="warn">
          <div className="notebody">
            <b>A connection needs attention</b>
            {data.accounts
              .filter(account => account.error)
              .map(account => (
                <p key={account.id}>
                  {account.account ?? account.network}: {account.error}
                </p>
              ))}
            {canConnect ? (
              <button type="button" className="btn sm" onClick={() => go({ name: "socialaccounts" })}>
                Open accounts
              </button>
            ) : null}
          </div>
        </Note>
      ) : null}
    </>
  )
}

const SOCIAL_FILTERS = [
  { value: "", label: "All" },
  { value: "draft", label: "Drafts" },
  { value: "scheduled", label: "Scheduled" },
  { value: "posted", label: "Posted" },
  { value: "failed", label: "Failed" },
] as const

const SocialPosts = ({
  go,
  toast,
}: {
  go: (route: Route) => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const [posts, setPosts] = useState<SocialPost[]>([])
  const [status, setStatus] = useState("")
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    setBusy(true)
    api
      .socialPosts({ status, page, limit: 25 })
      .then(result => {
        setPosts(result.data)
        setTotal(result.meta.total)
      })
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [status, page, toast])

  return (
    <>
      <div className="cardhead" style={{ padding: 0, border: 0, marginBottom: 16 }}>
        <h2>Posts</h2>
        <button type="button" className="btn primary rowend" onClick={() => go({ name: "socialcompose", id: null })}>
          <Plus size={14} /> New post
        </button>
      </div>

      <div className="tabs">
        {SOCIAL_FILTERS.map(filter => (
          <button
            type="button"
            key={filter.value}
            className={cx("tab", status === filter.value && "on")}
            onClick={() => {
              setStatus(filter.value)
              setPage(1)
            }}
          >
            {filter.label}
          </button>
        ))}
      </div>

      <div className="card">
        <div className="cardbody">
          {busy ? (
            <Spinner />
          ) : posts.length === 0 ? (
            <Empty title="No posts here" hint="Write one and it shows up in this list whatever happens to it." />
          ) : (
            posts.map(post => <SocialPostRow key={post.id} post={post} go={go} />)
          )}
        </div>
      </div>

      {total > 25 ? (
        <div className="pager">
          <span>
            {(page - 1) * 25 + 1}–{Math.min(page * 25, total)} of {total}
          </span>
          <div className="rowend">
            <button type="button" className="btn sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button type="button" className="btn sm" disabled={page * 25 >= total} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        </div>
      ) : null}
    </>
  )
}

type Chosen = { caption: string | null; options: Record<string, unknown> }

// Moves one id one place. Found by id rather than by the thumbnail's position,
// because a piece of media deleted from the library resolves to nothing and the
// two lists stop lining up — reordering by grid position would then move a
// different file than the one under the arrow.
const swap = (ids: readonly string[], id: string, by: -1 | 1): string[] => {
  const from = ids.indexOf(id)
  const to = from + by
  if (from < 0 || to < 0 || to >= ids.length) return [...ids]
  const next = [...ids]
  next[from] = ids[to] as string
  next[to] = id
  return next
}

const SocialComposer = ({
  id,
  meId,
  canSend,
  canConnect,
  go,
  toast,
}: {
  id: string | null
  meId: string
  canSend: boolean
  canConnect: boolean
  go: (route: Route) => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const [networks, setNetworks] = useState<SocialNetwork[]>([])
  const [post, setPost] = useState<SocialPost | null>(null)
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState("")

  const [title, setTitle] = useState("")
  const [caption, setCaption] = useState("")
  const [link, setLink] = useState("")
  const [media, setMedia] = useState<string[]>([])
  const [when, setWhen] = useState("")
  const [selected, setSelected] = useState<Record<string, Chosen>>({})
  const [picking, setPicking] = useState(false)
  const [resolved, setResolved] = useState<Media[]>([])
  const [dirty, setDirty] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  useUnsavedWarning(dirty)

  useEffect(() => {
    setBusy(true)
    Promise.all([api.socialNetworks(), id ? api.socialPost(id) : Promise.resolve(null)])
      .then(([catalog, existing]) => {
        setNetworks(catalog.networks)
        setPost(existing)
        if (!existing) return
        setTitle(existing.title)
        setCaption(existing.caption)
        setLink(existing.link ?? "")
        setMedia(existing.media)
        setWhen(existing.scheduledAt ? localDateTime(new Date(existing.scheduledAt)) : "")
        setSelected(
          Object.fromEntries(
            existing.targets
              .filter(target => target.accountId !== null)
              .map(target => [target.accountId as string, { caption: target.caption, options: target.options }]),
          ),
        )
      })
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [id, toast])

  useEffect(() => {
    if (media.length === 0) {
      setResolved([])
      return
    }
    void Promise.all(media.map(mediaId => api.mediaItem(mediaId).catch(() => null))).then(items =>
      setResolved(items.filter((item): item is Media => item !== null)),
    )
  }, [media])

  const accounts = useMemo(
    () => networks.flatMap(network => network.accounts.map(account => ({ account, network }))),
    [networks],
  )

  const shape = useMemo(
    () => ({
      images: resolved.filter(item => item.mime.startsWith("image/")).length,
      videos: resolved.filter(item => item.mime.startsWith("video/")).length,
    }),
    [resolved],
  )

  const touch =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setDirty(true)
      setter(value)
    }

  const toggle = (accountId: string) => {
    setDirty(true)
    setSelected(current => {
      if (current[accountId]) {
        const { [accountId]: _dropped, ...rest } = current
        return rest
      }
      return { ...current, [accountId]: { caption: null, options: {} } }
    })
  }

  const chosen = accounts.filter(item => selected[item.account.id])

  // Every reason a network would refuse this, worked out as it is typed. The
  // send buttons stay live regardless — the server decides, and a client-side
  // rule that disagreed would lock someone out of a post that is actually fine.
  const problems = chosen.flatMap(item =>
    socialProblems(item.network, selected[item.account.id]?.caption ?? caption, shape).map(message => ({
      account: item.account.id,
      message,
    })),
  )

  const payload = (): SocialPostInput => ({
    title,
    caption,
    link: link.trim() || null,
    media,
    scheduledAt: when ? new Date(when).toISOString() : null,
    targets: chosen.map(item => ({
      accountId: item.account.id,
      caption: selected[item.account.id]?.caption ?? null,
      options: selected[item.account.id]?.options ?? {},
    })),
  })

  const persist = async (): Promise<SocialPost | null> => {
    setErrors({})
    try {
      const saved = post ? await api.updateSocialPost(post.id, payload()) : await api.createSocialPost(payload())
      setPost(saved)
      setDirty(false)
      return saved
    } catch (error) {
      setErrors(fieldErrors(error))
      toast(errorOf(error), true)
      return null
    }
  }

  const act = async (kind: string, run: () => Promise<unknown>) => {
    setSaving(kind)
    try {
      await run()
    } finally {
      setSaving("")
    }
  }

  const save = () =>
    act("save", async () => {
      const saved = await persist()
      if (!saved) return
      toast("Saved")
      // A new post has to become an existing one, or the next save creates a
      // second copy of it.
      if (!id) go({ name: "socialcompose", id: saved.id })
    })

  const schedule = () =>
    act("schedule", async () => {
      const saved = await persist()
      if (!saved) return
      try {
        setPost(await api.scheduleSocialPost(saved.id, new Date(when).toISOString()))
        toast("Scheduled")
        if (!id) go({ name: "socialcompose", id: saved.id })
      } catch (error) {
        toast(errorOf(error), true)
      }
    })

  const sendNow = () =>
    act("send", async () => {
      const saved = await persist()
      if (!saved) return
      if (
        !confirm(`Send this to ${chosen.length} account${chosen.length === 1 ? "" : "s"} now? This cannot be undone.`)
      )
        return
      try {
        const result = await api.publishSocialPost(saved.id)
        setPost(result.post)
        const failed = result.data.targets.filter(target => target.status === "failed")
        toast(
          failed.length === 0
            ? "Posted"
            : `${result.data.targets.length - failed.length} of ${result.data.targets.length} went out`,
          failed.length > 0,
        )
        if (!id) go({ name: "socialcompose", id: saved.id })
      } catch (error) {
        toast(errorOf(error), true)
      }
    })

  if (busy) return <Spinner />

  const sent = post?.targets.filter(target => target.status === "posted") ?? []
  const failed = post?.targets.filter(target => target.status === "failed") ?? []
  // Another author's post is read-only here; the server refuses the save anyway.
  const theirs = !!post && !canSend && post.createdBy !== meId
  const locked = post?.status === "publishing" || theirs

  return (
    <>
      <div className="cardhead" style={{ padding: 0, border: 0, marginBottom: 16 }}>
        <button type="button" className="btn ghost sm" onClick={() => go({ name: "socialposts" })}>
          <ChevronLeft size={14} /> Posts
        </button>
        <h2 style={{ marginLeft: 4 }}>{post ? post.title : "New post"}</h2>
        {post ? <SocialStatus status={post.status} /> : null}
        <div className="row rowend">
          {post && !theirs ? (
            <button
              type="button"
              className="btn ghost sm danger"
              onClick={async () => {
                if (!confirm("Delete this post? What has already gone out stays on the networks.")) return
                await api.deleteSocialPost(post.id).catch(error => toast(errorOf(error), true))
                setDirty(false)
                go({ name: "socialposts" })
              }}
            >
              <Trash2 size={14} />
            </button>
          ) : null}
        </div>
      </div>

      {theirs ? (
        <Note kind="info">Another author wrote this post. Only they or an editor can change it.</Note>
      ) : locked ? (
        <Note kind="info">This post is going out right now. It cannot be edited until it finishes.</Note>
      ) : null}

      {failed.length > 0 ? (
        <Note kind="err">
          <div className="notebody">
            <b>
              {failed.length} network{failed.length === 1 ? "" : "s"} refused this post
            </b>
            {failed.map(target => (
              <p key={target.id}>
                <b>{target.networkLabel}:</b> {target.error}
              </p>
            ))}
            <p className="dim2">
              Sending again retries only these — the {sent.length} that went out are not posted twice.
            </p>
          </div>
        </Note>
      ) : null}

      <div className="socialgrid">
        <div>
          <div className="card">
            <div className="cardbody">
              <div className="f">
                <label htmlFor="social-title">Internal title</label>
                <input
                  id="social-title"
                  type="text"
                  value={title}
                  disabled={locked}
                  placeholder="What this post is, for finding it later"
                  onChange={event => touch(setTitle)(event.target.value)}
                />
              </div>

              <div className="f">
                <label htmlFor="social-caption">
                  Caption
                  <Hint id="social.caption" />
                </label>
                <textarea
                  id="social-caption"
                  rows={7}
                  value={caption}
                  disabled={locked}
                  placeholder="Write the post…"
                  onChange={event => touch(setCaption)(event.target.value)}
                />
                <div className="row socialcounts">
                  {chosen.length === 0 ? (
                    <span className="dim2">{caption.length} characters</span>
                  ) : (
                    chosen.map(item => {
                      const text = selected[item.account.id]?.caption ?? caption
                      return (
                        <span
                          key={item.account.id}
                          className={cx("counter", text.length > item.network.limit && "over")}
                        >
                          {item.network.label} {text.length}/{item.network.limit.toLocaleString()}
                        </span>
                      )
                    })
                  )}
                </div>
                {errors.media ? <div className="fieldhelp req">{errors.media}</div> : null}
              </div>

              <div className="f">
                <label htmlFor="social-link">Link</label>
                <input
                  id="social-link"
                  type="url"
                  value={link}
                  disabled={locked}
                  placeholder="https://…"
                  onChange={event => touch(setLink)(event.target.value)}
                />
                <div className="fieldhelp">Appended to the caption on networks with no link field of their own.</div>
              </div>

              <div className="f">
                <label htmlFor="social-media">Media</label>
                <div className="socialmedia" id="social-media">
                  {resolved.map((item, index) => (
                    <div className="socialthumb" key={item.id}>
                      {item.mime.startsWith("image/") ? (
                        <img src={item.url} alt={item.alt ?? item.filename} />
                      ) : (
                        <div className="socialthumbicon">
                          <Send size={18} />
                          <span>{item.mime.split("/")[1]}</span>
                        </div>
                      )}
                      <div className="socialthumbbar">
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={index === 0 || locked}
                          aria-label="Move earlier"
                          onClick={() => touch(setMedia)(swap(media, item.id, -1))}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={index === resolved.length - 1 || locked}
                          aria-label="Move later"
                          onClick={() => touch(setMedia)(swap(media, item.id, 1))}
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={locked}
                          aria-label="Remove"
                          onClick={() => touch(setMedia)(media.filter(value => value !== item.id))}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                  <button type="button" className="btn socialadd" disabled={locked} onClick={() => setPicking(true)}>
                    <ImageIcon size={15} />
                    <span>Add</span>
                  </button>
                </div>
                <div className="fieldhelp">
                  Order is the order they appear. TikTok and YouTube take one video; X takes four images or one video.
                </div>
              </div>
            </div>
          </div>
        </div>

        <div>
          <div className="card">
            <div className="cardhead">
              <h2>Where it goes</h2>
            </div>
            <div className="cardbody">
              {accounts.length === 0 ? (
                <Empty
                  title="No accounts connected"
                  hint="A post needs somewhere to go."
                  action={
                    canConnect ? (
                      <button type="button" className="btn primary sm" onClick={() => go({ name: "socialaccounts" })}>
                        Connect an account
                      </button>
                    ) : undefined
                  }
                />
              ) : (
                // Real checkboxes in a real fieldset, drawn as chips. These are
                // several independent yes/no choices, which is what a checkbox
                // is — and the built-in element brings the state, the grouping,
                // and the keyboard for free. Faking it with buttons left the
                // answer carried by a colour and a tick, which a screen reader
                // announces as neither.
                <fieldset className="netpick">
                  <legend className="sr">Post to</legend>
                  {accounts.map(({ account, network }) => (
                    <label
                      key={account.id}
                      className={cx("netchip", selected[account.id] && "on", account.error !== null && "bad")}
                      title={account.error ?? undefined}
                    >
                      <input
                        type="checkbox"
                        className="sr"
                        checked={selected[account.id] !== undefined}
                        disabled={locked}
                        onChange={() => toggle(account.id)}
                      />
                      <span className="netchipbox" aria-hidden="true">
                        {selected[account.id] ? <Check size={11} /> : null}
                      </span>
                      {network.label}
                      <span className="netchipwho">{account.account ?? ""}</span>
                    </label>
                  ))}
                </fieldset>
              )}

              {errors.targets ? <div className="fieldhelp req">{errors.targets}</div> : null}

              {problems.length > 0 ? (
                <div className="socialproblems">
                  {problems.map(problem => (
                    <div key={`${problem.account}${problem.message}`}>
                      <AlertTriangle size={12} /> {problem.message}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          {chosen.map(item => {
            const state = selected[item.account.id] as Chosen
            const override = state.caption !== null
            const set = (next: Partial<Chosen>) => {
              setDirty(true)
              setSelected(current => ({ ...current, [item.account.id]: { ...state, ...next } }))
            }

            if (item.network.options.length === 0 && !override) {
              return (
                <div className="card socialnetcard" key={item.account.id}>
                  <div className="cardbody">
                    <div className="row">
                      <b>{item.network.label}</b>
                      <button type="button" className="btn ghost sm rowend" onClick={() => set({ caption })}>
                        Give it its own wording
                      </button>
                    </div>
                  </div>
                </div>
              )
            }

            return (
              <div className="card socialnetcard" key={item.account.id}>
                <div className="cardhead">
                  <h2>{item.network.label}</h2>
                  <span className="dim2 rowend">{item.account.account ?? ""}</span>
                </div>
                <div className="cardbody">
                  <div className="f">
                    <div className="row">
                      <label htmlFor={`cap-${item.account.id}`}>Caption</label>
                      <button
                        type="button"
                        className="btn ghost sm rowend"
                        onClick={() => set({ caption: override ? null : caption })}
                      >
                        {override ? "Follow the post" : "Give it its own wording"}
                      </button>
                    </div>
                    {override ? (
                      <textarea
                        id={`cap-${item.account.id}`}
                        rows={4}
                        value={state.caption ?? ""}
                        disabled={locked}
                        onChange={event => set({ caption: event.target.value })}
                      />
                    ) : null}
                  </div>

                  {item.network.options.map(spec => {
                    const value = state.options[spec.key]
                    const write = (next: unknown) => set({ options: { ...state.options, [spec.key]: next } })
                    const inputId = `${item.account.id}-${spec.key}`

                    if (spec.type === "boolean") {
                      return (
                        <label className="check" key={spec.key} htmlFor={inputId}>
                          <input
                            id={inputId}
                            type="checkbox"
                            checked={value === undefined ? spec.fallback === true : value === true}
                            disabled={locked}
                            onChange={event => write(event.target.checked)}
                          />
                          <span>{spec.label}</span>
                        </label>
                      )
                    }

                    return (
                      <div className="f" key={spec.key}>
                        <label htmlFor={inputId}>{spec.label}</label>
                        {spec.type === "select" ? (
                          <select
                            id={inputId}
                            value={String(value ?? spec.fallback ?? "")}
                            disabled={locked}
                            onChange={event => write(event.target.value)}
                          >
                            {(spec.choices ?? []).map(choice => (
                              <option key={choice.value} value={choice.value}>
                                {choice.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id={inputId}
                            type="text"
                            value={String(value ?? "")}
                            disabled={locked}
                            onChange={event => write(event.target.value)}
                          />
                        )}
                        {spec.help ? <div className="fieldhelp">{spec.help}</div> : null}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}

          <div className="card">
            <div className="cardbody">
              {canSend ? (
                <div className="f">
                  <label htmlFor="social-when">Send at</label>
                  <input
                    id="social-when"
                    type="datetime-local"
                    value={when}
                    disabled={locked}
                    onChange={event => touch(setWhen)(event.target.value)}
                  />
                  <div className="fieldhelp">Your local time. Leave it empty to keep this a draft.</div>
                </div>
              ) : (
                <div className="fieldhelp">An editor schedules and sends posts. Save it and it is ready for them.</div>
              )}

              <div className="row" style={{ marginTop: 12, flexWrap: "wrap" }}>
                <button type="button" className="btn" disabled={saving !== "" || locked} onClick={save}>
                  {saving === "save" ? "Saving…" : "Save"}
                </button>
                {canSend ? (
                  <>
                    <button
                      type="button"
                      className="btn"
                      disabled={saving !== "" || locked || !when || chosen.length === 0}
                      onClick={schedule}
                    >
                      <Clock size={14} /> {saving === "schedule" ? "Scheduling…" : "Schedule"}
                    </button>
                    <button
                      type="button"
                      className="btn primary"
                      disabled={saving !== "" || locked || chosen.length === 0}
                      onClick={sendNow}
                    >
                      <Send size={14} /> {saving === "send" ? "Sending…" : "Post now"}
                    </button>
                  </>
                ) : null}
                {canSend && post?.status === "scheduled" ? (
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={saving !== ""}
                    onClick={async () => {
                      setPost(await api.cancelSocialPost(post.id).catch(() => post))
                      setWhen("")
                      toast("Called back to draft")
                    }}
                  >
                    Call it back
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {sent.length > 0 ? (
            <div className="card">
              <div className="cardhead">
                <h2>Live</h2>
              </div>
              <div className="cardbody">
                {sent.map(target => (
                  <div className="row socialsent" key={target.id}>
                    <span className="pill published">{target.networkLabel}</span>
                    <span className="dim2">{ago(target.postedAt)}</span>
                    {target.url ? (
                      <a className="rowend" href={target.url} target="_blank" rel="noreferrer noopener">
                        Open <ExternalLink size={12} />
                      </a>
                    ) : (
                      <span className="dim2 rowend">No public link</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {picking ? (
        <MediaPicker
          value={media}
          multiple
          accept="image/*,video/*"
          onPick={value => touch(setMedia)(Array.isArray(value) ? value : value ? [value] : [])}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  )
}

const SocialCalendar = ({
  go,
  toast,
}: {
  go: (route: Route) => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const [month, setMonth] = useState(() => {
    const today = new Date()
    return new Date(today.getFullYear(), today.getMonth(), 1)
  })
  const [posts, setPosts] = useState<SocialPost[]>([])
  const [busy, setBusy] = useState(true)

  // The grid starts on the Sunday on or before the first, so a month always
  // draws as whole weeks. The server is asked for exactly that window, which is
  // why it takes a `from` rather than a month — it does no timezone arithmetic
  // and the browser is the only thing that knows where the operator is.
  const start = useMemo(() => {
    const first = new Date(month)
    first.setDate(1 - first.getDay())
    first.setHours(0, 0, 0, 0)
    return first
  }, [month])

  useEffect(() => {
    setBusy(true)
    api
      .socialCalendar(start.toISOString(), 42)
      .then(setPosts)
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [start, toast])

  const byDay = useMemo(() => {
    const map = new Map<string, SocialPost[]>()
    for (const post of posts) {
      if (!post.scheduledAt) continue
      const key = new Date(post.scheduledAt).toDateString()
      map.set(key, [...(map.get(key) ?? []), post])
    }
    return map
  }, [posts])

  const cells = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    return date
  })

  const shift = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1))
  const today = new Date().toDateString()

  return (
    <>
      <div className="cardhead" style={{ padding: 0, border: 0, marginBottom: 16 }}>
        <h2>{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
        <div className="row rowend">
          <button type="button" className="btn sm" onClick={() => shift(-1)}>
            Previous
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}
          >
            Today
          </button>
          <button type="button" className="btn sm" onClick={() => shift(1)}>
            Next
          </button>
          <button type="button" className="btn primary sm" onClick={() => go({ name: "socialcompose", id: null })}>
            <Plus size={14} /> New post
          </button>
        </div>
      </div>

      {busy ? <Spinner /> : null}

      <div className="card">
        <div className="calhead">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(day => (
            <span key={day}>{day}</span>
          ))}
        </div>
        <div className="calgrid">
          {cells.map(date => {
            const items = byDay.get(date.toDateString()) ?? []
            return (
              <div
                className={cx(
                  "calday",
                  date.getMonth() !== month.getMonth() && "off",
                  date.toDateString() === today && "now",
                )}
                key={date.toISOString()}
              >
                <div className="calnum">{date.getDate()}</div>
                {items.map(post => (
                  <button
                    type="button"
                    key={post.id}
                    className={cx("calpost", SOCIAL_PILL[post.status] ?? "draft")}
                    onClick={() => go({ name: "socialcompose", id: post.id })}
                    title={post.caption}
                  >
                    <span className="caltime">
                      {new Date(post.scheduledAt as string).toLocaleTimeString(undefined, {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </span>
                    {post.title}
                  </button>
                ))}
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}

const SocialAccounts = ({
  go,
  toast,
}: {
  go: (route: Route) => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const [payload, setPayload] = useState<Awaited<ReturnType<typeof api.socialAccounts>> | null>(null)
  const [busy, setBusy] = useState(true)
  const [working, setWorking] = useState("")

  const load = useCallback(() => {
    setBusy(true)
    api
      .socialAccounts()
      .then(setPayload)
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [toast])

  useEffect(load, [load])

  // The network redirects the browser back here with the outcome on the query
  // string, because a top-level navigation is the only thing it can do. Read it
  // once, say it out loud, then strip it so a refresh does not re-announce a
  // connection made ten minutes ago.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const outcome = params.get("connected")
    if (!outcome) return
    const reason = params.get("reason") ?? ""
    toast(
      outcome === "ok" ? `Connected${reason ? ` as ${reason}` : ""}` : reason || "That connection did not complete",
      outcome !== "ok",
    )
    window.history.replaceState(null, "", window.location.pathname)
  }, [toast])

  if (busy && !payload) return <Spinner />
  if (!payload) return <Note kind="warn">Accounts could not be loaded.</Note>

  const held = new Map(payload.accounts.map(account => [account.network, account]))
  const anyConfigured = payload.networks.some(network => network.configured)

  const connect = async (network: string) => {
    setWorking(network)
    try {
      // A full-page navigation, not a popup: consent screens routinely refuse
      // to render in one, and a blocked popup is indistinguishable from a
      // button that does nothing.
      window.location.href = (await api.connectSocial(network)).url
    } catch (error) {
      toast(errorOf(error), true)
      setWorking("")
    }
  }

  const disconnect = async (account: SocialAccount) => {
    if (!confirm("Disconnect this account? Scheduled posts aimed at it will fail until it is reconnected.")) return
    setWorking(account.id)
    try {
      await api.disconnectSocial(account.id)
      toast("Disconnected")
      load()
    } catch (error) {
      toast(errorOf(error), true)
    } finally {
      setWorking("")
    }
  }

  return (
    <>
      <Note kind="info">
        <div className="notebody">
          <b>Redirect URI</b>
          <p>
            Register this exact value with every network below. A mismatch is the most common reason one of these
            refuses, and it fails with a message about our request rather than yours.
          </p>
          <code className="copyable">{payload.redirectUri}</code>
        </div>
      </Note>

      <div className="card">
        <div className="cardhead">
          <h2>Accounts</h2>
          <span className="dim2">Tokens are sealed and renewed automatically.</span>
          <button type="button" className="btn sm rowend" onClick={() => go({ name: "socialsettings" })}>
            Social settings
          </button>
        </div>

        <div className="conns">
          {payload.networks.map(network => {
            const live = held.get(network.value)
            const stale = live?.error ?? null

            return (
              <div className="conn" key={network.value}>
                <div className="conninfo">
                  <div className="connname">
                    {network.label}
                    {live && !stale ? <span className="pill ok">Connected</span> : null}
                    {stale ? <span className="pill bad">Needs attention</span> : null}
                    {!network.configured ? <span className="pill">No app registered</span> : null}
                  </div>

                  <div className="connmeta">
                    {stale ? (
                      stale
                    ) : live ? (
                      <>
                        {live.account ? `${live.account} · ` : ""}
                        connected {ago(live.connectedAt)}
                        {live.expiresAt ? ` · renews ${ago(live.expiresAt)}` : " · does not expire"}
                      </>
                    ) : network.configured ? (
                      network.scopes.join(" · ")
                    ) : (
                      <>{network.help} Add its developer app under Social settings to offer this one.</>
                    )}
                  </div>
                </div>

                <div className="row">
                  {network.configured ? (
                    <button
                      type="button"
                      className={cx("btn sm", live ? "ghost" : "primary")}
                      disabled={working === network.value}
                      onClick={() => connect(network.value)}
                    >
                      {live ? "Reconnect" : "Connect"}
                    </button>
                  ) : null}
                  {live ? (
                    <button
                      type="button"
                      className="btn sm ghost danger"
                      disabled={working === live.id}
                      onClick={() => disconnect(live)}
                    >
                      Disconnect
                    </button>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {!anyConfigured ? (
        <Note kind="warn">
          <div className="notebody">
            <b>Nothing is connectable yet</b>
            <p>
              Each network needs a developer app registered with that network, against the redirect URI above. Social
              settings walks you through each one — they are independent, so a network you have finished works while the
              rest are still in review.
            </p>
            <button type="button" className="btn primary sm" onClick={() => go({ name: "socialsettings" })}>
              Open Social settings
            </button>
          </div>
        </Note>
      ) : null}
    </>
  )
}

// The guides carry **bold** for the two or three words that name a real thing,
// because a paragraph telling someone to find a button reads better when the
// button's name looks like one. Nothing else is interpreted — this is a fixed
// register we ship, not user content, and a general Markdown renderer here
// would be a much larger surface for one effect.
const emphasize = (text: string): React.ReactNode =>
  text.split(/\*\*(.+?)\*\*/g).map((part, index) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: split output is positional and never reordered
    index % 2 === 1 ? <b key={index}>{part}</b> : part,
  )

// What an operator is actually asked to do at the network's end. A tooltip is
// the wrong shape for this — it is six steps and the traps matter more than the
// steps — so it is a real dialog with room to read.
const SocialGuideModal = ({
  network,
  preamble,
  redirectUri,
  onClose,
}: {
  network: SocialSetting
  preamble: string
  redirectUri: string
  onClose: () => void
}) => (
  <Modal
    wide
    title={`Setting up ${network.label}`}
    onClose={onClose}
    footer={
      <>
        <a className="btn" href={network.console} target="_blank" rel="noreferrer noopener">
          Open {network.label} console <ExternalLink size={13} />
        </a>
        <button type="button" className="btn primary" onClick={onClose}>
          Got it
        </button>
      </>
    }
  >
    {network.guide ? (
      <div className="guide">
        <p className="guidelead">{network.guide.summary}</p>
        <div className="guidetime">
          <Clock size={13} /> {network.guide.time}
        </div>

        <div className="guidepre">
          {preamble.split("\n\n").map(paragraph => (
            <p key={paragraph.slice(0, 24)}>{emphasize(paragraph)}</p>
          ))}
          <code className="copyable">{redirectUri}</code>
        </div>

        <h3>Step by step</h3>
        <ol className="guidesteps">
          {network.guide.steps.map(step => (
            <li key={step.title}>
              <b>{step.title}</b>
              <p>{emphasize(step.body)}</p>
            </li>
          ))}
        </ol>

        {network.guide.gotchas.length > 0 ? (
          <>
            <h3>What usually goes wrong</h3>
            <ul className="guidegotchas">
              {network.guide.gotchas.map(gotcha => (
                <li key={gotcha.slice(0, 32)}>
                  <AlertTriangle size={13} />
                  <span>{emphasize(gotcha)}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    ) : (
      <Note kind="info">There is no walkthrough for this network yet.</Note>
    )}
  </Modal>
)

// One network's developer app. Collapsed to a row until someone opens it,
// because nine of these open at once is a wall of identical forms and the
// question this screen answers most often is "which of these is done".
const SocialAppRow = ({
  network,
  redirectUri,
  preamble,
  onSaved,
  toast,
}: {
  network: SocialSetting
  redirectUri: string
  preamble: string
  onSaved: () => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const [open, setOpen] = useState(false)
  const [guiding, setGuiding] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [busy, setBusy] = useState(false)
  const [clientId, setClientId] = useState(network.app.clientId)
  // Never prefilled, because it is never sent to us. Left empty on save it
  // means "keep the stored one".
  const [secret, setSecret] = useState("")
  const [authorizeUrl, setAuthorizeUrl] = useState(network.app.authorizeUrl ?? "")
  const [tokenUrl, setTokenUrl] = useState(network.app.tokenUrl ?? "")
  const [scopes, setScopes] = useState(network.app.scopes ?? "")

  const fromEnvironment = network.app.source === "environment"

  const save = async (enabled: boolean) => {
    setBusy(true)
    try {
      await api.saveSocialApp(network.value, {
        enabled,
        clientId: clientId.trim(),
        ...(secret === "" ? {} : { clientSecret: secret }),
        authorizeUrl: authorizeUrl.trim() || null,
        tokenUrl: tokenUrl.trim() || null,
        scopes: scopes.trim() || null,
      })
      setSecret("")
      toast(enabled ? `${network.label} is set up` : `${network.label} switched off`)
      onSaved()
    } catch (error) {
      toast(errorOf(error), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="conn socialapp">
      <div className="conninfo">
        <div className="connname">
          {network.label}
          {/* Deliberately next to the name rather than inside the form: the
              question "how do I even get these" comes before opening it. */}
          <button
            type="button"
            className="hintdot"
            aria-label={`How to set up ${network.label}`}
            title={`How to set up ${network.label}`}
            onClick={() => setGuiding(true)}
          >
            ?
          </button>
          {network.ready ? <span className="pill ok">Ready</span> : null}
          {!network.ready && network.app.clientId ? <span className="pill off">Switched off</span> : null}
          {!network.app.clientId ? <span className="pill">Not set up</span> : null}
          {fromEnvironment ? <span className="pill">From environment</span> : null}
        </div>
        <div className="connmeta">{network.help}</div>

        {open ? (
          <div className="socialappform">
            {fromEnvironment ? (
              <Note kind="info">
                This one is configured by <code>SOCIAL_OAUTH_{network.value.toUpperCase()}_CLIENT_ID</code> in your
                environment. Saving here takes over from it; clearing what you save falls back to it again.
              </Note>
            ) : null}

            <div className="f">
              <label htmlFor={`${network.value}-id`}>Client ID</label>
              <input
                id={`${network.value}-id`}
                type="text"
                value={clientId}
                autoComplete="off"
                onChange={event => setClientId(event.target.value)}
              />
            </div>

            <div className="f">
              <label htmlFor={`${network.value}-secret`}>Client secret</label>
              <input
                id={`${network.value}-secret`}
                type="password"
                value={secret}
                autoComplete="new-password"
                placeholder={network.app.hasSecret ? `Stored — ${network.app.secretHint ?? "••••"}` : "Not set"}
                onChange={event => setSecret(event.target.value)}
              />
              <div className="fieldhelp">
                {network.app.hasSecret
                  ? "Leave empty to keep the one already stored. It is sealed and never shown again."
                  : "Sealed with your SECRET before it is stored, and never returned to this screen."}
              </div>
            </div>

            <div className="f">
              <label htmlFor={`${network.value}-redirect`}>Redirect URI</label>
              <code className="copyable" id={`${network.value}-redirect`}>
                {redirectUri}
              </code>
              <div className="fieldhelp">
                Paste this into {network.label}'s console exactly. A mismatch is the most common reason one of these
                refuses, and it fails with a message about our request rather than yours.
              </div>
            </div>

            <div className="f">
              <div className="socialscopes">
                <b>Scopes this asks for</b>
                <div>{(scopes.trim() ? scopes.split(/[\s,]+/).filter(Boolean) : network.scopes).join(" · ")}</div>
              </div>
            </div>

            <button type="button" className="linkish" onClick={() => setAdvanced(value => !value)}>
              {advanced ? "Hide" : "Show"} endpoint overrides
            </button>

            {advanced ? (
              <>
                <div className="f">
                  <label htmlFor={`${network.value}-auth`}>Authorize URL</label>
                  <input
                    id={`${network.value}-auth`}
                    type="url"
                    value={authorizeUrl}
                    placeholder={network.defaults.authorizeUrl}
                    onChange={event => setAuthorizeUrl(event.target.value)}
                  />
                </div>
                <div className="f">
                  <label htmlFor={`${network.value}-token`}>Token URL</label>
                  <input
                    id={`${network.value}-token`}
                    type="url"
                    value={tokenUrl}
                    placeholder={network.defaults.tokenUrl}
                    onChange={event => setTokenUrl(event.target.value)}
                  />
                </div>
                <div className="f">
                  <label htmlFor={`${network.value}-scopes`}>Scopes</label>
                  <input
                    id={`${network.value}-scopes`}
                    type="text"
                    value={scopes}
                    placeholder={network.scopes.join(", ")}
                    onChange={event => setScopes(event.target.value)}
                  />
                  <div className="fieldhelp">
                    Comma-separated. Leave empty for the defaults above — they are what the publisher needs, and
                    trimming one usually shows up as a post that fails rather than a connection that refuses.
                  </div>
                </div>
              </>
            ) : null}

            <div className="row" style={{ marginTop: 12, flexWrap: "wrap" }}>
              <button type="button" className="btn primary" disabled={busy} onClick={() => save(true)}>
                {busy ? "Saving…" : network.ready ? "Save" : "Save and switch on"}
              </button>
              {network.ready ? (
                <button type="button" className="btn" disabled={busy} onClick={() => save(false)}>
                  Switch off
                </button>
              ) : null}
              {network.app.source === "admin" ? (
                <button
                  type="button"
                  className="btn ghost danger"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      !confirm(
                        `Forget ${network.label}'s app? Accounts already connected keep working until their tokens lapse.`,
                      )
                    )
                      return
                    await api.forgetSocialApp(network.value).catch(error => toast(errorOf(error), true))
                    setClientId("")
                    setSecret("")
                    toast(`${network.label} forgotten`)
                    onSaved()
                  }}
                >
                  Forget
                </button>
              ) : null}
              <a className="btn ghost rowend" href={network.console} target="_blank" rel="noreferrer noopener">
                {network.label} console <ExternalLink size={13} />
              </a>
            </div>
          </div>
        ) : null}
      </div>

      <div className="row">
        <button type="button" className="btn sm" onClick={() => setOpen(value => !value)}>
          {open ? "Close" : network.app.clientId ? "Edit" : "Set up"}
        </button>
      </div>

      {guiding ? (
        <SocialGuideModal
          network={network}
          preamble={preamble}
          redirectUri={redirectUri}
          onClose={() => setGuiding(false)}
        />
      ) : null}
    </div>
  )
}

const SocialSettings = ({
  go,
  toast,
}: {
  go: (route: Route) => void
  toast: (message: string, bad?: boolean) => void
}) => {
  const [payload, setPayload] = useState<Awaited<ReturnType<typeof api.socialSettings>> | null>(null)
  const [busy, setBusy] = useState(true)

  const load = useCallback(() => {
    setBusy(true)
    api
      .socialSettings()
      .then(setPayload)
      .catch(error => toast(errorOf(error), true))
      .finally(() => setBusy(false))
  }, [toast])

  useEffect(load, [load])

  if (busy && !payload) return <Spinner />
  if (!payload) return <Note kind="warn">Social settings could not be loaded.</Note>

  const ready = payload.networks.filter(network => network.ready)
  // Five of the nine fetch media from this origin rather than being handed it,
  // so a local PUBLIC_URL breaks them and only them — worth saying here rather
  // than as five identical publish failures later.
  const reachable = !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(payload.publicUrl)
  const fetchers = payload.networks.filter(network => network.fetchesMedia)

  return (
    <>
      <div className="cardhead" style={{ padding: 0, border: 0, marginBottom: 16 }}>
        <h2>Social settings</h2>
        <span className="dim2">
          {ready.length} of {payload.networks.length} networks ready
        </span>
        <button type="button" className="btn rowend" onClick={() => go({ name: "socialaccounts" })}>
          Accounts
        </button>
      </div>

      <Note kind="info">
        <div className="notebody">
          <b>Every network needs its own developer app</b>
          <p>
            An OAuth client is registered <i>with the network</i>, against a redirect URI on your domain, so there is
            nothing Inkling can ship instead. Set one up below, switch it on, then authorize the account itself under
            Accounts. Most take a day or more to be approved, and they are independent — turn on the ones you have.
          </p>
          <code className="copyable">{payload.redirectUri}</code>
        </div>
      </Note>

      {!reachable ? (
        <Note kind="warn">
          <div className="notebody">
            <b>PUBLIC_URL is a local address</b>
            <p>
              {fetchers.map(network => network.label).join(", ")} download media from your site rather than being handed
              it, so posts carrying images or video will fail from <code>{payload.publicUrl}</code>. Text-only posts and
              the other networks are unaffected.
            </p>
          </div>
        </Note>
      ) : null}

      <div className="card">
        <div className="conns">
          {payload.networks.map(network => (
            <SocialAppRow
              key={network.value}
              network={network}
              redirectUri={payload.redirectUri}
              preamble={payload.preamble}
              onSaved={load}
              toast={toast}
            />
          ))}
        </div>
      </div>
    </>
  )
}

const App = () => {
  const [sites, setSites] = useState<Site[] | null>(null)
  const [screenVersion, setScreenVersion] = useState(0)
  useEffect(() => {
    const changed = () => setScreenVersion(value => value + 1)
    addEventListener("inkling:changed", changed)
    return () => removeEventListener("inkling:changed", changed)
  }, [])
  const [me, setMe] = useState<Identity | null>(null)
  const [billing, setBilling] = useState<ClientBilling | null>(null)
  const [billingLoading, setBillingLoading] = useState(true)
  const [booted, setBooted] = useState(false)
  const [types, setTypes] = useState<ContentType[]>([])
  const [visualPages, setVisualPages] = useState<Record<string, VisualPage>>({})
  const [plugins, setPlugins] = useState<Plugin[]>([])
  const [route, navigate] = useRoute()
  const billingUser = me && hasRole(me.role, "admin") ? me.id : null
  const viewingBilling = route.name === "billing"
  useEffect(() => {
    if (!billingUser) {
      setBilling(null)
      return
    }
    if (viewingBilling) setBillingLoading(true)
    const abort = new AbortController()
    void request<ClientBilling>("/billing", { signal: abort.signal })
      .then(result => {
        if (!abort.signal.aborted) setBilling(result)
      })
      .catch(() => {
        if (!abort.signal.aborted) setBilling(null)
      })
      .finally(() => {
        if (!abort.signal.aborted) setBillingLoading(false)
      })
    return () => abort.abort()
  }, [billingUser, viewingBilling])
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const [navigationOpen, setNavigationOpen] = useState(false)

  const go = useCallback(
    (target: Route) => {
      navigate(target)
      setNavigationOpen(false)
    },
    [navigate],
  )

  const toast = useCallback((text: string, bad = false) => {
    setMessage({ text, bad })
    setTimeout(() => setMessage(null), 3200)
  }, [])

  const loadWorkspace = useCallback(async () => {
    const [nextTypes, nextPlugins, visual] = await Promise.all([
      api.types().catch(() => []),
      api.plugins().catch(() => []),
      api.visualPages().catch(() => ({ data: {} })),
    ])
    setTypes(nextTypes)
    setPlugins(nextPlugins)
    setVisualPages(visual.data)
  }, [])

  useEffect(() => {
    if (!getToken()) {
      setBooted(true)
      return
    }
    api
      .me()
      .then(identity => {
        setMe(identity)
        void loadWorkspace()
      })
      .catch(() => clearToken())
      .finally(() => setBooted(true))
  }, [loadWorkspace])

  useEffect(() => {
    if (!me) return
    const controller = new AbortController()
    void request<{ data: Site[] }>("/auth/sites", { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setSites(data.filter(site => new URL(site.admin).origin !== location.origin))
      })
      .catch(() => {
        if (!controller.signal.aborted) setSites([])
      })
    return () => controller.abort()
  }, [me])

  if (!booted || (me && !sites)) return <Spinner />

  if (!me)
    return (
      <Login
        onDone={identity => {
          setMe(identity)
          void loadWorkspace()
        }}
      />
    )

  const websiteNav = websiteNavigation(types, visualPages)
  const pluginCollections = types.filter(t => t.ownerPlugin)
  const enabledPlugins = plugins.filter(p => p.enabled && p.panels.length > 0)
  // What the navigation offers this person. A page panel names its own least
  // role; every other kind configures the plugin, which is an admin's job.
  const pluginPanels = enabledPlugins.flatMap(plugin =>
    plugin.panels
      // collection panels are listed above by content type.
      .filter(panel => panel.kind !== "collection" && hasRole(me.role, panelRole(panel)))
      .map(panel => ({ plugin, panel })),
  )

  const nav = (target: Route, label: string, Icon: typeof FileText, count?: number) => {
    const on =
      (route.name === target.name || (route.name === "editor" && target.name === "collection")) &&
      (target.name !== "collection" || (route as { type: string }).type === target.type) &&
      // Both halves: a plugin with four panels lit all four at once, because
      // only the plugin name was compared.
      (target.name !== "plugin" ||
        ((route as { plugin: string }).plugin === (target as { plugin: string }).plugin &&
          (route as { panel: string }).panel === (target as { panel: string }).panel))
    return (
      <button
        type="button"
        key={label}
        className={cx("navitem", on && "on")}
        aria-current={on ? "page" : undefined}
        onClick={() => go(target)}
      >
        <Icon size={15} />
        <span>{label}</span>
        {count !== undefined ? <span className="navcount">{count}</span> : null}
      </button>
    )
  }

  const screen = (() => {
    switch (route.name) {
      case "datasets":
        return (
          <Datasets
            key={route.type ?? ""}
            name={route.type}
            types={types}
            me={me}
            refresh={loadWorkspace}
            visualPages={visualPages}
            openPage={(type, id, placement) => go({ name: "editor", type, id, placement })}
            open={type => go({ name: "datasets", type })}
            edit={(type, id) => go({ name: "editor", type, id })}
            picker={props => <MediaPicker {...props} />}
          />
        )
      case "collection": {
        const stored = types.find(t => t.name === route.type)
        const type = stored
          ? {
              ...stored,
              pluralLabel: websiteNav.content.find(item => item.type.name === stored.name)?.label ?? stored.pluralLabel,
            }
          : undefined
        return type ? (
          <Collection key={type.name} type={type} canWrite={hasRole(me.role, "author")} go={go} />
        ) : (
          <Note kind="warn">That content type no longer exists.</Note>
        )
      }
      case "editor": {
        const stored = types.find(t => t.name === route.type)
        const type = stored
          ? {
              ...stored,
              pluralLabel: websiteNav.content.find(item => item.type.name === stored.name)?.label ?? stored.pluralLabel,
            }
          : undefined
        return type ? (
          <Editor
            key={`${type.name}:${route.id ?? "new"}`}
            type={type}
            role={me.role}
            id={route.id}
            placement={route.placement}
            canEdit={hasRole(me.role, "author")}
            canPublish={hasRole(me.role, "editor")}
            identityId={me.id}
            go={go}
            toast={toast}
          />
        ) : (
          <Note kind="warn">That content type no longer exists.</Note>
        )
      }
      case "media":
        return <MediaLibrary canManage={hasRole(me.role, "author")} toast={toast} />
      case "help":
        return <HelpScreen guide={ADMIN.guide} showConnections={ADMIN.showConnections !== false} />
      case "types":
        if (!hasRole(me.role, "admin")) return <Note kind="warn">An admin manages content types.</Note>
        return <TypesScreen types={types} editing={route.type} go={go} onChanged={loadWorkspace} toast={toast} />
      case "taxonomy":
        if (!hasRole(me.role, "editor")) return <Note kind="warn">An editor manages categories.</Note>
        return <TaxonomiesScreen toast={toast} />
      case "website":
        return (
          <SharedScreen
            partId={route.part}
            role={me.role}
            onSelect={part => go({ name: "website", part })}
            renderMenu={(items, change) => (
              <SharedMenuInput key={route.part ?? "first"} value={items} onChange={change} />
            )}
            renderField={(field, value, onChange) => <FieldInput field={field} value={value} onChange={onChange} />}
            fallback={
              <button type="button" className="btn" onClick={() => go({ name: "menus" })}>
                Open website menus
              </button>
            }
          />
        )
      case "menus":
        if (!hasRole(me.role, "editor")) return <Note kind="warn">An editor manages menus.</Note>
        return <MenusScreen toast={toast} />
      case "trash":
        if (!hasRole(me.role, "author")) return <Note kind="warn">Your role cannot restore deleted content.</Note>
        return (
          <TrashScreen
            types={types}
            canPurgeEntries={hasRole(me.role, "editor")}
            canPurgeMedia={hasRole(me.role, "admin")}
            toast={toast}
          />
        )
      case "webhooks":
        if (!hasRole(me.role, "admin")) return <Note kind="warn">An admin manages webhooks.</Note>
        return <WebhooksScreen toast={toast} />
      case "activity":
        if (!hasRole(me.role, "admin")) return <Note kind="warn">An admin can view site activity.</Note>
        return <ActivityScreen />
      case "billing":
        if (billingUser && billingLoading) return <Spinner />
        return billingUser && billing ? (
          <BillingScreen billing={billing} />
        ) : (
          <Note kind="warn">That page is unavailable.</Note>
        )
      case "plugins":
        if (!hasRole(me.role, "admin")) return <Note kind="warn">An admin manages plugins.</Note>
        return (
          <Plugins
            go={go}
            toast={(text, bad) => {
              toast(text, bad)
              void loadWorkspace()
            }}
          />
        )
      case "plugin": {
        const plugin = plugins.find(p => p.name === route.plugin)
        const panel = plugin?.panels.find(p => p.id === route.panel)
        if (!plugin || !panel || !plugin.enabled) {
          return hasRole(me.role, "admin") ? (
            <Note kind="warn">That plugin panel is not available.</Note>
          ) : (
            <Note kind="warn">An admin manages plugin settings.</Note>
          )
        }
        if (!hasRole(me.role, panelRole(panel))) {
          return <Note kind="warn">Your role does not include this screen.</Note>
        }
        if (panel.kind === "page") {
          return (
            <PagePanel
              key={`${plugin.name}/${panel.id}`}
              plugin={plugin.name}
              panel={panel}
              rest={route.rest ?? ""}
              role={me.role}
              go={go}
              toast={toast}
            />
          )
        }
        return <PluginPanelView plugin={plugin} panel={panel} types={types} go={go} toast={toast} />
      }
      case "settings":
        if (!hasRole(me.role, "admin")) return <Note kind="warn">An admin manages site settings.</Note>
        return <SettingsScreen toast={toast} />
      case "keys":
        if (!hasRole(me.role, "admin")) return <Note kind="warn">An admin manages API keys.</Note>
        return <Keys types={types} toast={toast} />
      // No role gate. An agent key can never exceed the account that mints it,
      // so anyone may mint one for themselves — and making an admin do it for
      // every editor is the friction that sends people back to sharing a
      // password, which is the thing this screen exists to replace.
      case "agents":
        return <AgentKeys toast={toast} />
      case "users":
        if (!hasRole(me.role, "admin")) return <Note kind="warn">An admin manages users.</Note>
        return <UsersScreen me={me} toast={toast} />
      case "ai":
        if (!hasRole(me.role, "author")) return <Note kind="warn">Your role cannot use the assistant.</Note>
        return <AiScreen role={me.role} toast={toast} go={go} />
      case "social":
        if (!hasRole(me.role, "author")) return <Note kind="warn">Your role cannot write social posts.</Note>
        return <SocialDashboard go={go} canConnect={hasRole(me.role, "admin")} toast={toast} />
      case "socialposts":
        if (!hasRole(me.role, "author")) return <Note kind="warn">Your role cannot write social posts.</Note>
        return <SocialPosts go={go} toast={toast} />
      case "socialcompose":
        if (!hasRole(me.role, "author")) return <Note kind="warn">Your role cannot write social posts.</Note>
        return (
          <SocialComposer
            id={route.id}
            meId={me.id}
            canSend={hasRole(me.role, "editor")}
            canConnect={hasRole(me.role, "admin")}
            go={go}
            toast={toast}
          />
        )
      case "socialcalendar":
        if (!hasRole(me.role, "author")) return <Note kind="warn">Your role cannot write social posts.</Note>
        return <SocialCalendar go={go} toast={toast} />
      case "socialaccounts":
        if (!hasRole(me.role, "admin")) return <Note kind="warn">An admin connects social accounts.</Note>
        return <SocialAccounts go={go} toast={toast} />
      case "socialsettings":
        if (!hasRole(me.role, "admin")) return <Note kind="warn">An admin sets up social networks.</Note>
        return <SocialSettings go={go} toast={toast} />
      case "dashboard":
        return sites?.length ? (
          <SitePicker sites={sites} name={ADMIN.name ?? location.hostname} open={() => go({ name: "home" })} />
        ) : (
          <Dashboard go={go} types={types} role={me.role} />
        )
      default:
        return <Dashboard go={go} types={types} role={me.role} />
    }
  })()

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <div className="brandmark">{ADMIN.name?.charAt(0) ?? "I"}</div>
          <span>{ADMIN.name ?? "Inkling"}</span>
          <button
            type="button"
            className="btn ghost mobilenav"
            aria-expanded={navigationOpen}
            aria-controls="navigation"
            onClick={() => setNavigationOpen(!navigationOpen)}
          >
            {navigationOpen ? <X size={18} /> : <MenuIcon size={18} />} Menu
          </button>
        </div>

        <nav id="navigation" aria-label="Main navigation" className={cx("navigation", navigationOpen && "open")}>
          <div className="navgroup">
            {sites?.length ? nav({ name: "dashboard" }, "Switch sites", LayoutGrid) : null}
            {nav({ name: sites?.length || route.name === "home" ? "home" : "dashboard" }, "Home", LayoutGrid)}
            {nav({ name: "datasets" }, "Datasets", Table2)}
            {nav({ name: "media" }, "Photos & files", ImageIcon)}
            {billingUser && billing ? nav({ name: "billing" }, "Billing", CreditCard) : null}
            {ADMIN.showAssistant !== false && hasRole(me.role, "author")
              ? nav({ name: "ai" }, "Ask Inky", Sparkles)
              : null}
            {nav({ name: "help" }, "Help", CircleHelp)}
          </div>

          {websiteNav.pages.length > 0 ? (
            <div className="navgroup">
              <div className="navlabel">Pages</div>
              {websiteNav.pages.map(({ type, label }) => nav({ name: "collection", type: type.name }, label, FileText))}
            </div>
          ) : null}
          {websiteNav.content.length > 0 ? (
            <div className="navgroup">
              <div className="navlabel">Content</div>
              {websiteNav.content.map(({ type, label }) =>
                nav({ name: "collection", type: type.name }, label, FileText),
              )}
            </div>
          ) : null}
          {websiteNav.shared.length > 0 ? (
            <details
              className="navgroup navsection"
              open={
                (route.name === "collection" || route.name === "editor") &&
                websiteNav.shared.some(({ type }) => type.name === route.type)
              }
            >
              <summary>Shared content</summary>
              {websiteNav.shared.map(({ type, label }) =>
                nav({ name: "collection", type: type.name }, label, FileText),
              )}
            </details>
          ) : null}

          {ADMIN.showSocial !== false && hasRole(me.role, "author") ? (
            <details
              className="navgroup navsection"
              key={`social-${route.name.startsWith("social")}`}
              open={route.name.startsWith("social")}
            >
              <summary>Social media</summary>
              {nav({ name: "social" }, "Overview", Megaphone)}
              {nav({ name: "socialposts" }, "Posts", Send)}
              {nav({ name: "socialcalendar" }, "Calendar", CalendarDays)}
              {hasRole(me.role, "admin") ? nav({ name: "socialaccounts" }, "Connected accounts", Link) : null}
              {hasRole(me.role, "admin") ? nav({ name: "socialsettings" }, "Network setup", Sliders) : null}
            </details>
          ) : null}

          {pluginPanels.length > 0 || pluginCollections.length > 0 ? (
            <details
              className="navgroup navsection"
              key={`tools-${route.name === "plugin" || ((route.name === "collection" || route.name === "editor") && pluginCollections.some(type => type.name === route.type))}`}
              open={
                route.name === "plugin" ||
                ((route.name === "collection" || route.name === "editor") &&
                  pluginCollections.some(type => type.name === route.type))
              }
            >
              <summary>More tools</summary>
              {pluginCollections.map(type =>
                nav(
                  { name: "collection", type: type.name },
                  type.kind === "single" ? type.label : type.pluralLabel,
                  FileText,
                ),
              )}
              {pluginPanels.map(({ plugin, panel }) =>
                nav(
                  { name: "plugin", plugin: plugin.name, panel: panel.id },
                  // A page is a screen in its own right, so it is named as one
                  // rather than as a setting of the plugin it came from.
                  panel.kind === "page" ? panel.label : `${plugin.label}: ${panel.label}`,
                  ICONS[panel.icon ?? ""] ?? Blocks,
                ),
              )}
            </details>
          ) : null}

          {hasRole(me.role, "author") ? (
            <details
              className="navgroup navsection"
              key={`manage-${["taxonomy", "menus", "website", "trash", "activity", "users", "settings"].includes(route.name)}`}
              open={["taxonomy", "menus", "website", "trash", "activity", "users", "settings"].includes(route.name)}
            >
              <summary>Manage website</summary>
              {hasRole(me.role, "editor") ? nav({ name: "taxonomy" }, "Categories", ListTree) : null}
              {nav({ name: "website" }, "Header & footer", MenuIcon)}
              {hasRole(me.role, "editor") ? nav({ name: "menus" }, "All menus", MenuIcon) : null}
              {hasRole(me.role, "author") ? nav({ name: "trash" }, "Trash", Trash2) : null}
              {hasRole(me.role, "admin") ? nav({ name: "activity" }, "Activity", Activity) : null}
              {hasRole(me.role, "admin") ? nav({ name: "users" }, "People & access", Users) : null}
              {hasRole(me.role, "admin") ? nav({ name: "settings" }, "Site settings", Settings) : null}
            </details>
          ) : null}
          <details
            className="navgroup navsection"
            key={`advanced-${["types", "plugins", "keys", "agents", "webhooks"].includes(route.name)}`}
            open={["types", "plugins", "keys", "agents", "webhooks"].includes(route.name)}
          >
            <summary>Advanced setup</summary>
            <p className="navexplain">For the person who connects and builds your site.</p>
            {hasRole(me.role, "admin") ? nav({ name: "types" }, "Content types", Shapes) : null}
            {hasRole(me.role, "admin")
              ? nav({ name: "plugins" }, "Plugins", Blocks, plugins.filter(p => p.enabled).length)
              : null}
            {hasRole(me.role, "admin") ? nav({ name: "keys" }, "API keys", Key) : null}
            {nav({ name: "agents" }, "Agent keys", Bot)}
            {hasRole(me.role, "admin") ? nav({ name: "webhooks" }, "Webhooks", WebhookIcon) : null}
          </details>
        </nav>

        <div className="sidefoot">
          <AccountMenu
            me={me}
            onPassword={() => setChangingPassword(true)}
            onSignOut={async () => {
              await api.logout().catch(() => {})
              clearToken()
              setSites(null)
              setMe(null)
            }}
          />
        </div>
      </aside>

      <main className="main">
        <header className="top">
          <GlobalSearch go={go} />
          <div className="topspacer" />
        </header>
        <div
          className={cx("body", route.name === "datasets" && "wide")}
          key={route.name === "ai" ? "ai" : screenVersion}
        >
          {screen}
        </div>
      </main>

      {changingPassword ? <ChangePassword onClose={() => setChangingPassword(false)} toast={toast} /> : null}

      {ADMIN.showAssistant !== false && hasRole(me.role, "author") ? (
        <InkyDock route={route} types={types} toast={toast} go={go} />
      ) : null}

      {message ? <div className={cx("toast", message.bad && "bad")}>{message.text}</div> : null}
    </div>
  )
}

const root = document.getElementById("root")
if (root) {
  const invitation = location.pathname === `${BASE}/invite`
  createRoot(root).render(invitation ? <AcceptInvite token={location.hash.slice(1)} home={`${BASE}/home`} /> : <App />)
}
