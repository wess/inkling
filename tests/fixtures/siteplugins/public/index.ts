import { definePlugin } from "../../../../src/plugins/define.ts"

// Same name as a plugin in tests/fixtures/plugins: the site's copy should win.
export default definePlugin({ name: "public", version: "9.9.9", label: "Site public" })
