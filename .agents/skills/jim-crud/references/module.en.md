# Standalone CRUD module

Use a trusted module with shared MySQL, Redis and grants. Check CRUD with test order QA-001 via the host. Verify tenant boundaries and reconcile uncertain writes before retrying.

In server, inspect `pnpm jim plan .agents/skills/jim-crud/references/module.json` or use inspect_module + jim://codegen/examples/module (options.moduleEnabled=true). Review generation, registration, migrations and grants individually. Build and test locally.

Preview init and switch. An operator adds `--apply DIGEST` with each fresh digest. Configure JIM_MODULES_CONFIG=.env.modules.json on the host. Keep files, secrets and digests private.

1. `pnpm jim module init fulfillment-order fulfillment/order`
2. `pnpm jim module start fulfillment-order blue` (another terminal)
3. `pnpm jim module switch fulfillment-order remote`
4. Restart the host, test the endpoint, then run `pnpm jim module status fulfillment-order`
5. `pnpm jim module switch fulfillment-order local` then restart the host before stopping the worker.

inspect_modules / preview_module_change read sanitized settings only. Local status checks the disk build, not live traffic.
