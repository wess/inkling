export const node = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text?: string,
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag)
  el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

export const button = (label: string, classes = "btn") => {
  const el = node("button", classes, label)
  el.type = "button"
  return el
}

export const field = (title: string, input: HTMLElement) => {
  const label = node("label", "f")
  label.append(node("span", "fl", title), input)
  return label
}

export const card = (title: string, content: HTMLElement) => {
  const box = node("section", "card")
  const head = node("div", "cardhead")
  head.append(node("h2", "", title))
  box.append(head, content)
  return box
}
