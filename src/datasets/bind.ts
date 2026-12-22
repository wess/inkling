import { compare } from "./index.ts"

// Read only the displayed cells. The page never needs a key or the full entry payload.
export function bindDataset(root: HTMLElement): () => void {
  const controls = root.querySelector<HTMLElement>(".inktools")
  if (!controls) return () => {}
  const search = controls.querySelector("input")
  const filters = Array.from(controls.querySelectorAll<HTMLSelectElement>("[data-filter]"))
  const sort = controls.querySelector<HTMLSelectElement>("[data-sort]")
  const direction = controls.querySelector<HTMLButtonElement>("[data-direction]")
  const reset = controls.querySelector<HTMLButtonElement>("[data-reset]")
  const output = controls.querySelector("output")
  const list = root.querySelector<HTMLElement>("[data-records]")
  const empty = root.querySelector("p")
  if (!search || !sort || !direction || !reset || !output || !list || !empty) return () => {}
  const initial = { sort: sort.value, descending: direction.getAttribute("aria-pressed") === "true" }
  let descending = initial.descending
  const rows = Array.from(list.children, element => {
    const values = new Map(
      Array.from(
        element.querySelectorAll<HTMLElement>("[data-column]"),
        cell => [cell.dataset.column, cell.textContent ?? ""] as const,
      ),
    )
    return { element: element as HTMLElement, values, text: [...values.values()].join(" ").toLowerCase() }
  })
  const filter = () => {
    const query = search.value.trim().toLowerCase()
    let count = 0
    for (const row of rows) {
      const show =
        row.text.includes(query) &&
        filters.every(
          input => !input.value || row.values.get(input.dataset.filter) === input.selectedOptions[0]?.textContent,
        )
      row.element.hidden = !show
      if (show) count++
    }
    empty.hidden = count > 0
    output.textContent = `${count} of ${rows.length}`
  }
  const order = () => {
    const key = sort.value
    const numeric = sort.selectedOptions[0].dataset.number === "true"
    const sorted = [...rows].sort((a, b) =>
      compare(a.values.get(key) ?? "", b.values.get(key) ?? "", numeric, descending),
    )
    list.replaceChildren(...sorted.map(row => row.element))
    direction.setAttribute("aria-pressed", String(descending))
    direction.textContent = descending ? "↓ Descending" : "↑ Ascending"
  }
  controls.hidden = !rows.length
  const controller = new AbortController()
  const options = { signal: controller.signal }
  search.addEventListener("input", filter, options)
  for (const input of filters) input.addEventListener("change", filter, options)
  sort.addEventListener("change", order, options)
  direction.addEventListener(
    "click",
    () => {
      descending = !descending
      order()
    },
    options,
  )
  reset.addEventListener(
    "click",
    () => {
      search.value = ""
      for (const input of filters) input.value = ""
      sort.value = initial.sort
      descending = initial.descending
      order()
      filter()
    },
    options,
  )
  return () => controller.abort()
}
