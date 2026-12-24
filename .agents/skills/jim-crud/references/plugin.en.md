# Business plugins

Open Platform → Plugin management. Read the plugin topic with read_guide. Host source registration is unnecessary. JIM_PLUGINS points to a trust file containing only public key references and permitted plugin IDs. Trust reviewed publishers only.

1. In a built development server run `pnpm jim plugin create fulfillment ./my-plugin` or export plugin.json from an ordinary single-table specification in the generator. This maps fields only. Original data, constraints and permissions do not migrate. Stop for sensitive fields or complex grants.
2. Pass only the public declaration as manifest to inspect_plugin. Omit scripts and file references. Check /plugin/fulfillment/order, plugin-fulfillment:order:page and the other action permissions. The tool reads no files, executes nothing, verifies no signature and grants no access. Never give an agent keys, packages or business data.
3. Run `pnpm jim plugin check ./my-plugin/plugin.json`, review and run `pnpm jim plugin build ./my-plugin/plugin.json ./orders.json`. Optional validateFile and pageFile use adjacent order.validate.js and order.page.js. Test runtime behavior separately.
4. A publisher signs the .jim package offline. A platform administrator uploads, installs and enables it. Never sign or operate the plugin for them. Use QA-001 in a test tenant to verify writes, read-only denial, tenant isolation and data retention after upgrade and rollback. Check uncertain writes first.
