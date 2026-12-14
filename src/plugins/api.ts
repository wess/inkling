export { auth, requireAuth, requireCan } from "../auth/guard.ts"
export { can } from "../auth/roles.ts"
export { requireApiKey } from "../keys/index.ts"
export type {
  Plugin,
  PluginConnections,
  PluginContentType,
  PluginContext,
  PluginGuide,
  PluginGuidePart,
  PluginGuideStep,
  PluginPage,
  PluginPageHandle,
  PluginPageHost,
  PluginPageRole,
  PluginPanel,
  PluginSetting,
  PluginStats,
  PluginTaxonomy,
} from "./define.ts"
export { definePlugin } from "./define.ts"
export { pageModule } from "./page.ts"
