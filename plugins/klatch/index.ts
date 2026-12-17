import { badRequest, get, httpError, json, parseJson, pipeline, post } from "@wess/atlas/server"
import { auth, requireAuth, requireCan, requireHuman } from "../../src/auth/guard.ts"
import { can } from "../../src/auth/roles.ts"
import { config } from "../../src/config/index.ts"
import { body, noStore, requireText, text } from "../../src/http/index.ts"
import { definePlugin } from "../../src/plugins/define.ts"
import { pageModule } from "../../src/plugins/page.ts"
import { createAudit } from "../../src/security/index.ts"
import {
  type Activity,
  type Attachment,
  type FacebookPage,
  type Receipt,
  uploadPath,
  workspaceClient,
} from "./client.ts"

const client = () => {
  const api = workspaceClient()
  if (!api) throw httpError(503, "Ask your website manager to connect this site's Klatch workspace.")
  return api
}

export default definePlugin({
  name: "klatch",
  label: "Klatch",
  version: "1.1.0",
  description: "Publish to your site's social accounts through Klatch.",
  panels: [
    {
      id: "publishing",
      label: "Klatch",
      icon: "send",
      kind: "page",
      role: "editor",
      module: "/ext/klatch/page.js",
    },
  ],
  routes: ({ db }) => {
    const access = pipeline(
      noStore,
      requireAuth(db),
      requireHuman,
      requireCan(can.publishSocial, "publish with Klatch"),
    )
    const manage = pipeline(
      noStore,
      requireAuth(db),
      requireHuman,
      requireCan(can.manageSocial, "connect social accounts"),
    )
    const write = (handler: Parameters<typeof access>[0]) => access(pipeline(parseJson)(handler))
    const audit = createAudit(db)

    return [
      get("/page.js", pageModule(`${import.meta.dir}/page.ts`)),
      get(
        "/workspace",
        access(async c => {
          const api = workspaceClient()
          if (!api) return json(c, 200, { connected: false })
          const [{ accounts, managed }, { items }] = await Promise.all([
            api.workspace(),
            api.request<{ items: Activity[] }>("/api/activity"),
          ])
          const { pages } =
            managed && can.manageSocial(auth(c).role)
              ? await api.request<{ pages: FacebookPage[] }>("/api/accounts/facebook/choices")
              : { pages: [] }
          return json(c, 200, { connected: true, managed, accounts, items, pages })
        }),
      ),
      post(
        "/accounts/:network/connect",
        manage(async c => json(c, 200, { url: await client().connect(c.params.network ?? "") })),
      ),
      post(
        "/accounts/:network/disconnect",
        manage(async c => {
          const api = client()
          const { accounts, managed } = await api.workspace()
          const network = accounts.find(account => account.id === c.params.network && account.connected)?.id
          if (!managed || !network) throw badRequest("Choose a connected social account.")
          await api.request(`/api/accounts/${network}/disconnect`, {})
          await audit.log({ event: "klatch.disconnected", userId: auth(c).id, metadata: { network } })
          return json(c, 200, { ok: true })
        }),
      ),
      post(
        "/accounts/facebook/choose",
        manage(
          pipeline(parseJson)(async c => {
            const pageId = requireText(body(c), "pageId", "Facebook Page")
            const api = client()
            const { managed } = await api.workspace()
            if (!managed) throw badRequest("Connect a managed workspace first.")
            await api.request("/api/accounts/facebook/choose", { pageId })
            await audit.log({
              event: "klatch.connected",
              userId: auth(c).id,
              metadata: { network: "facebook", pageId },
            })
            return json(c, 200, { ok: true })
          }),
        ),
      ),
      post(
        "/media",
        access(async c => {
          if (!c.headers.get("content-type")?.startsWith("multipart/form-data"))
            throw badRequest("Choose a photo or video to upload.")
          const form = await c.request.formData().catch(() => null)
          const file = form?.get("file")
          if (!(file instanceof File) || !/^(image|video)\//.test(file.type) || !file.size)
            throw badRequest("Choose a photo or video to upload.")
          if (file.size > Math.min(config.maxUploadBytes, 100 * 1024 * 1024))
            throw httpError(413, "This file is larger than the site's upload limit.")
          const api = client()
          await api.workspace()
          const upload = new FormData()
          upload.set("file", file)
          return json(c, 201, await api.request<Attachment>("/api/media", upload))
        }),
      ),
      post(
        "/posts",
        write(async c => {
          const data = body(c)
          const caption = requireText(data, "caption", "Post text")
          const networks = data.networks
          if (!Array.isArray(networks) || !networks.length || networks.some(n => typeof n !== "string"))
            throw badRequest("Choose at least one connected account.")
          const ids = [...new Set<string>(networks)]
          const scheduledAt = text(data, "scheduledAt")
          if (data.scheduledAt !== undefined && !(Date.parse(scheduledAt) > Date.now()))
            throw badRequest("Choose a future time for this post.")
          const mediaUrl =
            typeof data.mediaUrl === "string" && uploadPath.test(data.mediaUrl) ? data.mediaUrl : undefined
          const mime = text(data, "mediaMimeType")
          const mediaType = mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : undefined
          if (data.mediaUrl !== undefined && (!mediaUrl || !mediaType))
            throw badRequest("Choose a photo or video uploaded through Klatch.")

          const api = client()
          const { accounts } = await api.workspace()
          for (const id of ids) {
            const account = accounts.find(account => account.id === id && account.connected)
            if (!account) throw badRequest("Choose only accounts connected in this Klatch workspace.")
            if (caption.length > account.maxCaptionLength)
              throw badRequest(`${account.name} captions must be ${account.maxCaptionLength} characters or fewer.`)
            if (account.requiresMedia && !mediaType) throw badRequest(`${account.name} requires a photo or video.`)
          }
          const receipt = await api.request<Receipt>(scheduledAt ? "/api/schedule" : "/api/publish", {
            caption,
            networks: ids,
            ...(data.destinations !== undefined ? { destinations: data.destinations } : {}),
            ...(scheduledAt ? { scheduledAt: new Date(scheduledAt).toISOString() } : {}),
            ...(mediaUrl ? { mediaUrl, mediaType, mediaMimeType: mime } : {}),
          })
          await audit.log({
            event: scheduledAt ? "klatch.scheduled" : "klatch.publish_requested",
            userId: auth(c).id,
            metadata: {
              postId: receipt.id,
              networks: ids,
              results: receipt.results?.map(({ network, status }) => ({ network, status })),
            },
          })
          return json(c, 200, {
            message: receipt.message,
            results: receipt.results?.map(({ network, ok, status }) => ({ network, ok, status })),
          })
        }),
      ),
      post(
        "/posts/:id/cancel",
        access(async c => {
          const id = c.params.id ?? ""
          if (!/^[1-9]\d*$/.test(id)) throw badRequest("Choose a scheduled post.")
          const api = client()
          await api.workspace()
          await api.request(`/api/schedule/${id}/cancel`, {})
          await audit.log({ event: "klatch.canceled", userId: auth(c).id, metadata: { postId: Number(id) } })
          return json(c, 200, { ok: true })
        }),
      ),
    ]
  },
})
