# Build and install an Inkling plugin

Inkling already includes a plugin system. Plugins can add content types,
settings, admin panels, routes, database migrations, and hooks. Bundled plugins
ship with Inkling; an operator enables them under **Advanced setup → Plugins**.
Their screens appear under **More tools**.

## Publish with Klatch

Klatch connects an Inkling site to its own social publishing workspace.
Administrators open **More tools → Klatch → Social accounts** and select
**Connect**. The provider asks for permission and returns to Inkling. For
Facebook, choose the Page to use. Administrators can reconnect or disconnect
accounts from the same screen.

Editors and admins use that screen to upload photos or videos, publish,
schedule, and cancel scheduled posts. Scheduled posts stay tied to the account
selected when scheduling.

Operators provision each managed workspace with Klatch 0.3.0 or newer and
install its `KLATCH_WORKSPACE_ID` and `KLATCH_WORKSPACE_TOKEN` in the site's
server environment. Enable the Klatch plugin using `PLUGIN_AUTOENABLE` or
under **Advanced setup → Plugins**. On the managed fleet this is handled by
the operator through Foreman. For a self-hosted service, set `KLATCH_URL` to
its HTTPS origin.

## Define a plugin

Import the public API from `inkling/plugins`. It exports `definePlugin`, the
`Plugin`, `PluginContext`, setting and panel types, and route guards. Install
Inkling and Atlas as dependencies of the project that contains your plugin.
Use the Atlas version pinned by your Inkling release.

```ts
import { get, json, pipeline } from "@wess/atlas/server"
import { can, definePlugin, requireAuth, requireCan } from "inkling/plugins"

export default definePlugin({
  name: "hello",
  version: "1.0.0",
  label: "Hello",
  settings: [{ key: "greeting", label: "Greeting", type: "text", default: "Hello" }],
  panels: [{ id: "settings", label: "Settings", kind: "settings" }],
  routes: ctx => {
    const read = pipeline(requireAuth(ctx.db), requireCan(can.readContent, "read content"))
    return [
      get("/greet", read(async c =>
        json(c, 200, { message: await ctx.getSetting("greeting", "Hello") }),
      )),
    ]
  },
})
```

The name must contain lowercase letters and digits, start with a letter, and
match its directory. The default export or a named `plugin` export is loaded.

The example answers at `/ext/hello/greet`, requires a signed-in account with
content-read permission, and offers an editable greeting in its Settings panel.
Plugin routes are **not automatically authenticated**. Apply the guards for the
audience: `requireAuth` plus `requireCan` for staff, or `requireApiKey` for a
published-content integration. `auth(c)` reads the identity after authentication;
`can` contains Inkling's role predicates. Public routes need their own input
validation and rate limiting.

## Install it

In a standalone Inkling checkout, put the file at `plugins/hello/index.ts`.
A plugin installed from another package can use a wrapper there:

```ts
export { default } from "your-plugin-package"
```

For an embedded site, create a plugin directory in the **host project** and
pass its absolute path. To replace the bundled set:

```ts
import { createInkling } from "inkling"

const inkling = await createInkling({
  adminBase: "/admin",
  pluginDir: `${import.meta.dir}/plugins`,
})
```

The directory contains one subdirectory per plugin. `pluginDir` replaces the
bundled directory; it does not merge with it. Keep any plugins the site still
needs in the selected directory, including their migrations.

To add plugins beside the bundled ones instead, pass `sitePluginDir`:

```ts
const inkling = await createInkling({
  adminBase: "/admin",
  sitePluginDir: `${import.meta.dir}/plugins`,
})
```

It is scanned after `pluginDir`. The bundled plugins stay available, a site
plugin with the same name as a bundled one replaces it, and each plugin's
migrations are read from the directory it was found in. Without an
explicit directory, Inkling loads the plugins shipped inside its own package.
Relative `pluginDir` and `PLUGIN_DIR` values resolve against the Inkling package,
not the host project's working directory.

After adding a file to a running install, restart it or call
`POST /api/plugins/reload` with an account allowed to manage plugins. Then open
**Advanced setup → Plugins** and press **Enable**. Enabling and disabling a
known plugin take effect without restarting. Changes to already imported code
need a process restart; rescanning is not a code hot-reload mechanism.

This is a trusted server-code extension system. There is no upload-from-browser
installer or marketplace. The operator installs the code; site managers switch
its features on and off.

## Settings and screens

Settings are scoped to the plugin. Use `ctx.getSetting`, `ctx.setSetting`, and
`ctx.allSettings`. Declare credentials as `type: "secret"`: Inkling seals them
at rest, masks them in API responses, and gives the plugin plaintext. A blank
secret field preserves the current value; `null` explicitly removes it.

Panels are declarative, using `settings`, `collection`, `table`, `stats`,
`connections`, or `guide`. A plugin does not inject React into the admin bundle.
Use a `guide` for setup steps and `connections` for account authorization.
All panel endpoints still need appropriate authentication guards.

### A screen of its own

When a plugin's job is a workflow rather than a setting, give it a `page` panel.
The plugin serves a browser module; the admin imports it at runtime and hands it
the panel's element.

```ts
import { get, json, pipeline } from "@wess/atlas/server"
import { can, definePlugin, pageModule, requireAuth, requireCan } from "inkling/plugins"

export default definePlugin({
  name: "pulls",
  version: "1.0.0",
  panels: [{ id: "lists", label: "Pull lists", kind: "page", module: "/ext/pulls/page.js", role: "editor" }],
  routes: ctx => {
    const staff = pipeline(requireAuth(ctx.db), requireCan(can.publishContent, "publish content"))
    return [
      get("/page.js", pageModule(`${import.meta.dir}/page.ts`)),
      get("/customers", staff(async c => json(c, 200, { data: [] }))),
    ]
  },
})
```

```ts
// page.ts — runs in the admin.
import type { PluginPage } from "inkling/plugins"

const mount: PluginPage = (element, host) => {
  const show = async (path: string) => {
    const { data } = await host.request<{ data: unknown[] }>("customers")
    element.textContent = `${path || "home"}: ${data.length} customers`
  }
  void show(host.path)
  return { update: show }
}
export default mount
```

- `module` must sit under the plugin's own `/ext/<name>/`. `pageModule(entry)`
  bundles the entry into one ES module and serves it with a script content type.
  The module itself is public; guard the routes it calls.
- `host.request(path)` carries the admin's session. A path without a leading
  slash resolves against `/ext/<name>/`.
- `host.path` is everything after `/plugins/<name>/<panel>/`. Route on it and
  move with `host.navigate(path)`, so reload and back/forward work. Later
  navigation arrives through the returned `update`; `unmount` runs when the
  panel is left.
- `role` is the least role that sees the panel in the navigation: `author`,
  `editor`, or `admin` (the default). It is not access control — the routes are.
- The page renders inside the admin, so the admin's classes (`card`, `btn`,
  tables) are available. The module must build to a single file.

## Hooks, migrations, and lifecycle

- `register(ctx)` attaches notification handlers with `ctx.on` or transformations
  with `ctx.filter`. Notification failures are logged; failing filters preserve
  the input. The registry clears plugin hooks before registering them again.
- `requires` lists plugins that must be enabled first. Disable is refused while
  an enabled plugin still depends on this one.
- `migrations/<version>/up.sql` and `down.sql` live inside the scanned plugin
  directory. Their migration names are scoped as `plugin:<name>/<version>`.
- `install(ctx)` runs when enabling a version that differs from the recorded
  installed version, after migrations and declared content are provisioned.
- Disable stops routes and hooks and hides plugin panels while retaining data.
  It does not delete the plugin's content types or unpublish existing content.
- Uninstall is destructive: it invokes `uninstall`, rolls back plugin migrations,
  and removes owned content types, taxonomies, settings, and the registry row.
  It requires a disabled plugin and an explicit name confirmation in the API.

File uploads currently use Inkling's local-disk or S3-compatible storage driver.
Plugins can observe `media.afterUpload` and `media.afterDelete`; these are
notifications, not storage replacement hooks. No Stohr integration ships in
this release.

See the [plugin tutorial](https://wess.io/inkling/tutorials/#plugin),
[architecture](https://raw.githubusercontent.com/wess/inkling/main/docs/ARCHITECTURE.md),
and [bundled examples](https://github.com/wess/inkling/tree/main/plugins).

The Ecommerce plugin (`commerce`) provides the existing catalog plus editorial
shop pages. The optional `square` plugin connects a merchant account and supplies
live catalog data and hosted checkout. It requires `commerce`, remains off until
enabled, and starts with checkout paused. See [Ecommerce and Square](commerce.md)
for setup, storefront routes, and supported product types.
