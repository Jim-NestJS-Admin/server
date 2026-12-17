# Module development
## approval Document approval
Enable document approval in Options. Use a required boolean named enabled. Organization scope and soft deletion are enabled automatically. Choose only required public fields reviewers need. Select 1–20 header fields and 3–20 fields in a single child table. Map an integer quantity and a two-decimal money unit price. The server calculates totals and prevents self-review of itemized documents.
Read jim://codegen/examples/supply. Use reviewFields for the header and reviewLines.fields for lines. Include both quantity and unitPrice. Compare snapshots after rejection and resubmission.
## generator Generate and install
Check module_dependencies first. For example, member requires cms. Read installation.steps with inspect_module or pnpm jim plan spec.json. The --approval flag only requests advice. Set reviewFields to generate approval. Offline tools never access a database.
Inspect preview_spec in development. Only after approval, send the unchanged specification and fingerprint to write_spec. Register the module, migrations, menu, navigation and translations. Regenerate OpenAPI and the client. Obtain separate approval for migrations and permission changes.
After generation call preview_install. In server, run pnpm jim install spec.json. Review the digest and all three registry files before repeating the command with --apply <digest>. Use --requires area/item for another installed component or --disable to deactivate without deleting data. Rebuild and restart. Obtain separate approval for migrations, menu sync and grants.
## verification Verify the result
Run project_doctor and audit_module. When audit_module sets isError=true, check ready and any missing items. Only pass permission codes in grants. run_checks executes fixed scripts from a trusted checkout. Check rollback, concurrent decisions, revocation, desktop and narrow screens. Missing evidence is not a pass. Keep developer tools separate from business tokens.
