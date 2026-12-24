# Standalone calculation service

Move only pure computation. The host authenticates and writes data. Test quantity=3 and unitValue=125 with warehouse:parcel:calculate and verify total=375.

In server, inspect `pnpm jim plan .agents/skills/jim-crud/references/service.json` or use inspect_module + jim://codegen/examples/service (options.serviceEnabled=true). Review generation, registration, migrations and grants individually. Build and test locally.

Preview init and switch. An operator adds `--apply DIGEST` with each fresh digest. Configure JIM_SERVICES_CONFIG=.env.services.json on the host. Keep files, secrets and digests private.

1. `pnpm jim service init warehouse-parcel warehouse/warehouse-parcel`
2. `pnpm jim service start warehouse-parcel blue` (another terminal)
3. `pnpm jim service switch warehouse-parcel remote`
4. Restart the host, test the endpoint, then run `pnpm jim service status warehouse-parcel`
5. `pnpm jim service switch warehouse-parcel local` then restart the host before stopping the worker.

inspect_services / preview_service_change read sanitized settings only. Local status checks the disk build, not live traffic.
