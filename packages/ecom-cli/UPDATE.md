# Update @lumyne/ecom-cli

Use the global entry from INSTALL.md. Inspect `ecom-cli skill status --agent NAME --target PATH --json` for the current Agent only. For a Skill-only refresh or migration from a managed private runtime, run `ecom-cli skill update --agent NAME --target PATH --json`. This preserves the previous directory outside discovery. Use INSTALL.md for predecessor scope migration.

For an authorized package upgrade run `ecom-cli update install --agent NAME --target PATH --yes --json`. A newer stable latest (or explicit stable --version) changes the global CLI for every caller. The new installer updates only the selected Agent’s Skill. Other Agents may detect a version mismatch and refresh their own Skills independently. Recheck the global version, Skill hashes and host discovery as in INSTALL.md.

Automatic checks only notify, at most daily. Set ECOM_CLI_UPDATE_CHECK=0 to disable them. On failure inspect the operation journal, global version and exact target status before retrying. Resolve ownership, local edits or locks first. If npm succeeded and Skill activation failed, retry skill update alone. Keep backups and preserve local changes before any explicit rollback. A global rollback affects all callers.
