import type { Account, FacebookPage } from "./client.ts"
import { button, field, node } from "./view.ts"

type Actions = {
  connect: (account: Account) => void
  disconnect: (account: Account) => void
  choose: (pageId: string) => void
}

export const renderAccounts = (
  target: HTMLElement,
  accounts: Account[],
  pages: FacebookPage[],
  canConnect: boolean,
  actions: Actions,
): void => {
  target.classList.add("klatchaccounts")
  target.replaceChildren()

  if (!canConnect && !accounts.some(account => account.connected))
    target.append(node("p", "dim", "Ask an administrator to connect your social accounts."))

  if (canConnect && pages.length) {
    const form = node("form", "stack")
    const select = node("select")
    select.required = true
    const placeholder = node("option", "", "Choose a Page")
    placeholder.value = ""
    select.append(placeholder)
    for (const page of pages) {
      const option = node("option", "", page.name)
      option.value = page.id
      select.append(option)
    }
    const submit = button("Connect this Facebook Page", "btn primary")
    submit.type = "submit"
    form.append(field("Facebook Page", select), submit)
    form.onsubmit = event => {
      event.preventDefault()
      if (select.value) actions.choose(select.value)
    }
    target.append(form)
  }

  for (const account of accounts) {
    const row = node("div", "wrap")
    const label = node("span", "row")
    label.append(node("strong", "", account.name))
    label.append(
      node(
        "span",
        account.connected ? "pill on" : "pill",
        account.connected
          ? (account.handle ?? "Connected")
          : account.configured
            ? "Disconnected"
            : (account.unavailableReason ?? "Unavailable"),
      ),
    )
    row.append(label)
    if (canConnect && account.configured) {
      const connect = button(`${account.connected ? "Reconnect" : "Connect"} ${account.name}`, "btn sm")
      connect.onclick = () => actions.connect(account)
      row.append(connect)
    }
    if (canConnect && account.connected) {
      const disconnect = button(`Disconnect ${account.name}`, "btn sm")
      disconnect.onclick = () => actions.disconnect(account)
      row.append(disconnect)
    }
    target.append(row)
  }
}
