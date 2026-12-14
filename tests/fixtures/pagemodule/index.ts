// A page module as a plugin would write one: a default export that owns the
// element it is given. Imports a sibling so the test proves it is bundled in.
import { greeting } from "./greeting.ts"

export default (element: HTMLElement) => {
  element.textContent = greeting
}
