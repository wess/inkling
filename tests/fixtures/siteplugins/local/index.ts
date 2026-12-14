import { from } from "@wess/atlas/db/query"
import { definePlugin } from "../../../../src/plugins/define.ts"

// A site's own plugin, with migrations beside it rather than in the bundled tree.
export default definePlugin({
  name: "local",
  version: "1.0.0",
  install: async ctx => {
    await ctx.db.execute(from("local_install").insert({ id: "ready" }))
  },
})
