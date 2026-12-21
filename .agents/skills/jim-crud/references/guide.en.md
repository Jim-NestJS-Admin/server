# Module development
## approval Document approval
Enable approval in Options. Keep a required enabled boolean, organization scope and soft deletion. Choose 1–20 public reviewFields on the header. The single child table must have distinct, required public reviewLines.fields.
For unpriced lines, select 1–20 fields and omit quantity and unitPrice. The equipment inspection example jim://codegen/examples/inspection uses item and result. From server, run `pnpm jim plan ../.agents/skills/jim-crud/references/inspection.json --approval` for a workspace install. For the server bundle replace `../.agents/` with `.agents/` throughout. Use the spec next to the active skill if copies differ.
Optional demo with --with-examples. Plan two purchase lines with jim://codegen/examples/receiving. Read document.pricing for amount limits. Check the supplier in the write transaction. Post the approved snapshot once per tenant and document. Run node examples/delivery/check.mjs for local recovery checks.
For priced lines, select 3–20 fields including both an integer quantity and a two-decimal money unitPrice. See jim://codegen/examples/supply. The server calculates totals. Both variants prevent self-review. Compare both snapshots after rejection and resubmission.
## generator Generate and install

For English instructions, add `--lang en` to both `pnpm codegen` commands or pass `"lang": "en"` to `preview_spec` and `write_spec` in development mode. The default is Chinese. Keep the spec identical and review a fresh fingerprint after any file changes.
Start with jim://codegen/examples/resource or pnpm jim plan .agents/skills/jim-crud/references/resource.json. Treat skipped and failed as incomplete. Review written files, keep edits and preview again.
Check module_dependencies first. For example, member requires cms. Read installation.steps with inspect_module or pnpm jim plan spec.json. The --approval flag only requests advice. Set reviewFields to generate approval. Offline tools never access a database.
Check the loopback database and output paths. Set NODE_ENV=development and CODEGEN_ENABLED=true, remove --offline and reconnect before calling validate_spec and preview_spec. Only after approval, send the unchanged specification and fingerprint to write_spec. Register the module, migrations, menu, navigation and translations. Regenerate OpenAPI and the client. Obtain separate approval for migrations and permission changes.
After generation review the .jim.json file and use preview_module_sync plus pnpm jim sync. After approval use pnpm jim sync --apply DIGEST. For a legacy module without a declaration call preview_install. In server, run pnpm jim install spec.json. Review the digest and all three registry files before repeating the command with --apply <digest>. Use --requires area/item for another installed component or --disable to deactivate without deleting data. Rebuild and restart. Obtain separate approval for migrations, menu sync and grants.
## verification Verify the result
Run project_doctor and audit_module. When audit_module sets isError=true, check ready and any missing items. Only pass permission codes in grants. run_checks executes fixed scripts from a trusted checkout. Check rollback, concurrent decisions, revocation, desktop and narrow screens. Missing evidence is not a pass. Keep developer tools separate from business tokens.

For existing modules, compare both specs with plan_upgrade or pnpm jim upgrade before.json after.json. Pass the preview_spec result with --preview preview.json. Stop for skip-modified files, removals, permission changes or backfills. After authorized writes, preview again and add --check to require unchanged files. Follow with audit_module, authorized run_checks and browser testing. Preview and confirm --disable before --uninstall. Review grants separately. Source and data remain.

For the first local bootstrap use a private BOOTSTRAP_PASSWORD or jim init --setup. Check project_doctor bootstrap status. For inspection approval, use JIM_INSPECTION_E2E=1 only in a disposable project with a separate test database.

Paths assume a workspace install. For the server bundle replace `../.agents/` with `.agents/`. Copy `../.agents/skills/jim-crud/references/inspection.json` to `inspection-v2.json` in server. Keep the original. Append this nullable field to the main `fields` array.

```json
{"property":"location","column":"location","type":"string","label":"巡检地点","length":80,"nullable":true}
```

Build server and run the read-only comparison.

```sh
pnpm jim upgrade ../.agents/skills/jim-crud/references/inspection.json inspection-v2.json --from 1.0.0 --to 1.1.0
node dist/scripts/codegen-mcp.js --offline
```

Call `plan_upgrade` with both JSON objects as `before` and `after` and the same `versions.from` and `versions.to`. Compare the digest, `minimumBump=minor`, `add:equipment_inspection.location` and `databaseChanged=false`.

Use `preview_spec` in the full development MCP to check actual files. Back up and reconcile each `skip-modified` file or move custom logic to an extension. Review the SQL. Save only `spec` and the complete list of file keys and actions (`files[].key`, `files[].action`) in a local `preview.json`. Keep write tokens out of the file. Pass it to the CLI with `--preview preview.json` or as the `preview` object in `plan_upgrade`. Review `compatibility`. The `migrationOrder` list covers only this preview and may contain just Update.

After an authorized write, run `pnpm jim audit inspection-v2.json --approval` in server. Check the full `migrations` list in order, starting with CreateEquipmentInspection, then CreateEquipmentLine, then UpdateEquipmentInspection. Review the new `pnpm jim sync` plan and confirm registration with its digest. Repeat the preview, refresh `preview.json` and add `--check` to the upgrade command. The generator never executes migrations. An unchanged preview still requires checking migration records and old data.

**Rollback** requires a separate check that the previous code can use the new schema. Keep applied migrations and compatible columns when reverting code. Test backup restoration and reconcile subsequent writes before recovering data. A down migration can discard new values.

### Three inspection releases and migration history

Keep all three specifications. V2 adds a nullable 80-character string named `location` to the parent. Copy V2 to V3 and append the following field to `children[0].fields`. Check both labels, 巡检备注 and Remark.

```json
{"property":"remark","column":"remark","type":"string","label":"巡检备注","length":120,"nullable":true}
```

Upgrade one version at a time. Review local edits and the generated diff before authorizing registration, builds and versioned migrations. Use `pnpm jim audit v3.json --approval` to verify registration. Without `--grants`, `checks.package` is `null` and the command can exit with code 1 even when registration is complete. Inspect `checks.migrations` and each migration’s `registered` flag separately. Resolve other blockers before treating the module as ready. In `history.json`, set `registered` to this module’s registered filenames in timestamp order, including `.ts`. Set `applied` to the class names for this module alone, in execution order from the database migration table. Include both Create files and both Update files. Keep the actual execution order when comparing it with the plan.

```sh
pnpm jim upgrade v2.json v3.json --from 1.1.0 --to 1.2.0 --preview preview.json --history history.json --check
```

Pass the same `before`, `after`, `versions`, `preview`, `history` and `check: true` to development MCP `plan_upgrade`. Compare the digests. Offline checks rely on the supplied lists. Without history, a clean preview cannot verify database state. Resolve diverging history against the actual schema and migration records. Review `remainingMigrations` for pending files. Check for partially applied DDL before retrying. Never fabricate records or overwrite manual edits. Disabling and re-enabling should preserve manifest formatting.

On an isolated copy, verify repeatability, old records and approval snapshots, null defaults and new writes. Restore a backup into a second empty copy. Compare parents, details, snapshots and migration records, then read the old fields. Check compatibility separately before a code rollback.

### Check new columns against migration records

Build in the exported server first. The audit can return exit code 1 without `--grants`. Confirm that the JSON belongs to this module and inspect each check before continuing.

```sh
node dist/scripts/jim.js audit v3.json --approval > audit.json
node dist/scripts/jim.js upgrade v2.json v3.json --history history.json --audit audit.json > report.json
```

Optionally add an `observed` array alongside `registered` and `applied` in `history.json`. Include one entry per new column using your actual migration filename. V2 to V3 adds only the line remark.

```json
{
  "table": "equipment_line",
  "column": "remark",
  "migration": "1866886546296-UpdateEquipmentLine-48378d3b48.ts",
  "actual": { "type": "varchar(120)", "nullable": true }
}
```

Read `COLUMN_TYPE` and `IS_NULLABLE` from `information_schema.columns` on the disposable copy. Set `actual: null` only after confirming the table exists and the column is absent. Omit `observed` when there is no inspection. Include location when comparing V1 with V3. Pass the same `history` and `audit` objects to MCP `plan_upgrade`. In the preview step, open “Review upgrade report” and paste the CLI JSON or the structured MCP report. Exclude credentials and write tokens.

- For `grants_unknown`, audit again with a package grant list and check roles and field access separately.
- For `registration` or `diverged`, compare files, module registration and database history in execution order.
- `pending` identifies unrecorded migrations. Stop replay if `schema` or `blocked` is present. An existing column without its migration record produces `schema:unrecorded`. Preserve the affected copy. Restore the previous backup into another empty database, run versioned migrations and repeat to verify no new changes. Compare documents, lines and approval snapshots using the previous build.
- Newly generated incremental migrations check every column to be added before the first change. If a column already exists, inspect the backup and migration records before retrying. Previously generated files keep their original behavior.
- Offline checks only compare supplied evidence. A valid plan cannot establish release readiness. The tool never edits the database, inserts migration records or grants access.

### Upgrade reports and schema checks

Create the preview from the exact target spec. Run `jim upgrade before.json after.json --preview preview.json --history history.json --audit audit.json` or pass `before`, `after`, `preview`, `history` and `audit` to the development MCP tool `plan_upgrade`. Keep the full preview local because it carries the write confirmation value.

In `diagnostics.version=3`, `target` and `preview` contain digests of the target spec and preview fingerprint. The wizard needs a secure context to compute them. Check both values even for the same module. Regenerate older reports and supply the current preview, audit, migration history and applicable observations. Offline checks cannot establish live readiness or access.

The CLI (`jim upgrade`) and development MCP (`plan_upgrade`) share the v3 report. Check `evidence.columns` and `evidence.indexes` separately. Title and label edits need neither (`not_applicable`). Supply `history.observed` for new columns and `history.indexes` for added or removed unique indexes. Each index entry takes a registered filename in `migration`, a `table`, a `column` and an `actual` value. Use `null` for an absent index or `{"unique":true,"columns":["tenant_id","code","active_guard"]}` with the real column in place of code. Mixed changes need both sets. Supply `missing` evidence and stop replay on `conflict`. A `verified` result covers only the supplied data. Column edits and unique constraint changes still need review.

New incremental migrations acquire a named lock per table on one connection and check structure and duplicate active rows before DDL. Only cooperating runners honor that lock. Pause other writers and rehearse restoration from a separate backup. If DDL took effect without a migration record, stop replay and compare approval snapshots and migration history against the backup.

New incremental migrations read the schema before the first DDL statement. They check added columns, previous definitions of changed columns, and index names, column order and uniqueness for index creation and removal. Stop on drift. Check migration order and restore an independent backup. Verify existing documents and approval snapshots before resuming. Preserve delivered migrations and execution records. These checks cannot undo MySQL DDL or prevent concurrent changes after inspection.

Run pnpm jim deployment or inspect_deployment before a Docker delivery. These are offline checks of deploy/stack. Keep credentials private. Separate initialization from upgrades and record real container, HTTPS and independent restore results.

Use customer.json next to this guide to practice field permissions. Run pnpm jim plan with the path relative to server. Check code, name, phone and enabled. Mask phone by default and exclude it from keyword and exact filters. Grant only page and info to the reader. Check lists, details, search and denied exports. Reuse one code in two tenants. Each administrator's export must stay within that tenant. Check package grants and refresh the session before testing. After revocation, retest the open page and its old token.
