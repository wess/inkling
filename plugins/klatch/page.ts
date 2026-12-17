import type { PluginPage } from "../../src/plugins/define.ts"
import { renderAccounts } from "./accounts.ts"
import type { Account, Activity, Attachment, FacebookPage, Receipt, Workspace } from "./client.ts"
import { button, card, field, node } from "./view.ts"

const stateLabels: Record<string, string> = {
  scheduled: "Scheduled",
  published: "Published",
  processing: "Processing",
  dispatching: "Publishing",
  needs_attention: "Needs attention",
  failed: "Failed",
  canceled: "Canceled",
}

const date = (value: string) => {
  const parsed = new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`)
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleString()
}

const accountName = (account: Account) => (account.handle ? `${account.name} (${account.handle})` : account.name)

const networkNames = (value: string, accounts: Account[]) => {
  try {
    const ids: unknown = JSON.parse(value)
    if (Array.isArray(ids))
      return ids.map(id => accounts.find(account => account.id === id)?.name ?? String(id)).join(", ")
  } catch {
    // older activity rows can lack destination data
  }
  return ""
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Klatch could not complete the request."

export const mount: PluginPage = (target, host) => {
  const status = node("div", "note info", "Loading Klatch…")
  status.setAttribute("role", "status")
  const header = node("div", "wrap")
  const refresh = button("Refresh")
  header.append(refresh)
  const accountBody = node("div", "cardbody stack")
  const accountCard = card("Social accounts", accountBody)
  accountCard.hidden = true

  const grid = node("div", "g2")
  grid.hidden = true
  const form = node("form", "cardbody stack")
  const destinations = node("div", "stack")
  destinations.setAttribute("role", "group")
  destinations.setAttribute("aria-label", "Post to")
  const caption = node("textarea")
  caption.rows = 6
  caption.required = true
  const file = node("input")
  file.type = "file"
  file.accept = "image/jpeg,image/png,image/webp,image/gif,image/heic,video/mp4,video/quicktime,video/webm"
  const when = node("input")
  when.type = "datetime-local"
  const submit = button("Publish now", "btn primary")
  submit.type = "submit"
  const controls = node("div", "wrap")
  controls.append(submit)
  form.append(
    node("strong", "", "Post to"),
    destinations,
    field("Post text", caption),
    field("Photo or video", file),
    field("Schedule for (optional, local time)", when),
    controls,
  )
  const history = node("div", "cardbody stack")
  grid.append(card("Create a post", form), card("Recent posts", history))

  const view = node("div", "stack")
  view.append(node("h1", "", "Klatch"), header, status, accountCard, grid)
  target.replaceChildren(view)

  let accounts: Account[] = []
  let items: Activity[] = []
  let selected = new Set<string>()
  let attachment: Attachment | undefined
  const canConnect = host.role === "owner" || host.role === "admin"
  let managed = false
  let pages: FacebookPage[] = []
  let connected = false
  let busy = false
  let gone = false

  const message = (text: string, style = "info") => {
    status.textContent = text
    status.className = text ? `note ${style}` : ""
    status.hidden = !text
  }

  const controlsState = () => {
    refresh.disabled = busy
    submit.disabled = busy || !connected || !selected.size
    submit.textContent = when.value ? "Schedule post" : "Publish now"
    for (const input of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"))
      input.disabled = busy || !connected || input.dataset.off === "true"
    for (const control of view.querySelectorAll<HTMLButtonElement | HTMLSelectElement>(
      "article button, .klatchaccounts button, .klatchaccounts select",
    ))
      control.disabled = busy || !connected
  }

  const show = (workspace: Workspace) => {
    connected = workspace.connected
    accountCard.hidden = !connected
    grid.hidden = !connected
    grid.classList.toggle("grid", connected)
    if (!workspace.connected) {
      message("Social publishing is waiting for your website manager to finish setup.")
      return
    }
    managed = workspace.managed
    pages = workspace.pages
    renderAccounts(accountBody, workspace.accounts, pages, managed && canConnect, {
      connect: account =>
        void run(async () => {
          const { url } = await host.request<{ url: string }>(`accounts/${account.id}/connect`, { method: "POST" })
          if (!gone) location.assign(url)
        }),
      disconnect: account => {
        if (!window.confirm(`Disconnect ${accountName(account)} from this website?`)) return
        void run(async () => {
          await host.request(`accounts/${account.id}/disconnect`, { method: "POST" })
          await load()
          message(`${account.name} disconnected.`, "ok")
        })
      },
      choose: pageId =>
        void run(async () => {
          await host.request("accounts/facebook/choose", { body: { pageId } })
          await load()
          message("Facebook Page connected.", "ok")
        }),
    })
    accounts = workspace.accounts
    items = workspace.items
    selected = new Set(
      accounts.filter(account => account.connected && selected.has(account.id)).map(account => account.id),
    )
    destinations.replaceChildren(
      ...accounts.map(account => {
        const label = node("label", "row")
        const box = node("input")
        box.type = "checkbox"
        box.checked = selected.has(account.id)
        box.dataset.off = String(!account.connected)
        box.onchange = () => {
          if (box.checked) selected.add(account.id)
          else selected.delete(account.id)
          controlsState()
        }
        const detail = node("span")
        detail.append(node("strong", "", account.connected ? accountName(account) : account.name))
        const help = account.connected
          ? account.requiresMedia
            ? " Requires a photo or video."
            : ""
          : account.configured
            ? " Connect under Social accounts."
            : ` ${account.unavailableReason ?? "Unavailable."}`
        if (help) detail.append(node("small", "dim", help))
        label.append(box, detail)
        return label
      }),
    )
    history.replaceChildren(
      ...items.slice(0, 50).map(item => {
        const row = node("article", "stack")
        const meta = node("div", "wrap")
        const label = stateLabels[item.state] ?? item.state
        meta.append(
          node("span", item.state === "scheduled" || item.state === "published" ? `pill ${item.state}` : "pill", label),
          node("small", "dim", date(item.scheduled_at ?? item.updated_at ?? item.created_at)),
        )
        row.append(meta, node("strong", "", item.title))
        const names = networkNames(item.networks, accounts)
        if (names) row.append(node("small", "dim", names))
        if (item.detail && ["needs_attention", "failed"].includes(item.state))
          row.append(node("small", "dim", item.detail))
        if (item.state === "scheduled") {
          const cancel = button("Cancel schedule", "btn sm")
          cancel.setAttribute("aria-label", `Cancel schedule for ${item.title}`)
          cancel.onclick = () => {
            if (!window.confirm(`Cancel the scheduled post “${item.title}”?`)) return
            void run(async () => {
              await host.request(`posts/${item.id}/cancel`, { method: "POST" })
              show({
                connected: true,
                managed,
                pages,
                accounts,
                items: items.map(post =>
                  post.id === item.id
                    ? { ...post, state: "canceled", scheduled_at: null, updated_at: new Date().toISOString() }
                    : post,
                ),
              })
              message("Schedule canceled.", "ok")
            })
          }
          const actions = node("div")
          actions.append(cancel)
          row.append(actions)
        }
        return row
      }),
    )
    if (!items.length) history.append(node("p", "dim", "No posts yet."))
  }

  const load = async () => {
    const workspace = await host.request<Workspace>("workspace")
    if (!gone) show(workspace)
  }

  const run = async (work: () => Promise<void>) => {
    if (busy || gone) return
    busy = true
    controlsState()
    try {
      await work()
    } catch (error) {
      if (!gone) message(errorMessage(error), "err")
    } finally {
      busy = false
      if (!gone) controlsState()
    }
  }

  refresh.onclick = () =>
    void run(async () => {
      message("")
      await load()
    })
  when.oninput = controlsState
  file.onchange = () => {
    attachment = undefined
  }
  form.onsubmit = event => {
    event.preventDefault()
    if (busy || !selected.size) return
    const text = caption.value.trim()
    if (!text) return message("Write the post text first.", "warn")
    const destinationNames = accounts.filter(account => selected.has(account.id)).map(accountName)
    const scheduled = when.value ? new Date(when.value) : undefined
    if (scheduled && !(scheduled.getTime() > Date.now())) return message("Choose a future time.", "warn")
    if (!scheduled && !window.confirm(`Publish now to ${destinationNames.join(", ")}?`)) return

    void run(async () => {
      message(scheduled ? "Scheduling post…" : "Sending post…")
      const media = file.files?.[0]
      if (media && !attachment) {
        const upload = new FormData()
        upload.set("file", media)
        attachment = await host.request<Attachment>("media", { form: upload })
      }
      if (gone) return
      const receipt = await host.request<Receipt>("posts", {
        body: {
          caption: text,
          networks: [...selected],
          destinations: Object.fromEntries(
            accounts
              .filter(account => selected.has(account.id))
              .map(account => [account.id, account.account_id ?? null]),
          ),

          ...(scheduled ? { scheduledAt: scheduled.toISOString() } : {}),
          ...(attachment ? { mediaUrl: attachment.url, mediaMimeType: attachment.type } : {}),
        },
      })
      if (gone) return
      form.reset()
      attachment = undefined
      selected.clear()
      for (const checkbox of destinations.querySelectorAll("input")) checkbox.checked = false
      const missed = receipt.results?.filter(result => !result.ok && result.status !== "processing") ?? []
      const labels = missed.map(
        result => accounts.find(account => account.id === result.network)?.name ?? result.network,
      )
      const note = labels.length
        ? `${receipt.message} Check ${labels.join(", ")} under Social accounts before trying again.`
        : receipt.message
      message(note, missed.length ? "warn" : "ok")
      try {
        await load()
      } catch {
        if (!gone) message(`${note} Use Refresh to update recent posts.`, "warn")
      }
    })
  }

  void run(load).then(() => {
    if (gone || !connected || status.textContent !== "Loading Klatch…") return
    const result = host.path
    if (["connected", "canceled", "problem", "choose"].includes(result)) host.navigate("")
    if (result === "connected") message("Social account connected.", "ok")
    else if (result === "canceled") message("Connection canceled.")
    else if (result === "problem")
      message("The provider could not connect this account. Check your account permissions and try again.", "warn")
    else if (result === "choose" && !pages.length)
      message("The Facebook Page choice expired. Connect Facebook again.", "warn")
    else message("")
  })
  return {
    unmount: () => {
      gone = true
    },
  }
}
