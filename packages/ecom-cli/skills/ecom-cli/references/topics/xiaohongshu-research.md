# Xiaohongshu research

Use the selected Ecom instance's native browser session. Run the commands through the Skill-owned Ecom CLI entry. Replace `$INSTANCE`, `$CONTAINER`, `$SEARCH_TASK_ID` and `$NOTE_ID` with actual values. Select a Xiaohongshu container by its stable ID from `containers list` and verify its platform with `containers inspect`.

```sh
ecom-cli doctor --instance "$INSTANCE" --json
ecom-cli xhs auth status --instance "$INSTANCE" --container "$CONTAINER" --json
ecom-cli xhs search --instance "$INSTANCE" --container "$CONTAINER" \
  --keyword 午睡枕 --via page --pages 2 --json
ecom-cli xhs note get --instance "$INSTANCE" --container "$CONTAINER" \
  --search-task-id "$SEARCH_TASK_ID" --id "$NOTE_ID" --comments none --json
```

`doctor` reports `xhsResearchProtocol: 1` on a compatible desktop build. The search result contains `keyword`, `items`, `pagination`, and the pinned `instance` and `container`. Use the returned `taskId` and `items[].id` for card reads. Keep any access links local. `items[].url` is the canonical public address. `pagination.pages` are the pages actually returned and `pagination.hasMore` is the latest platform flag. Require `xhsTaskProtocol: 1` for managed reads. Older builds return `BROWSER_UPGRADE_REQUIRED` before navigation.

## Fixed CDP workflow for result cards

1. Use the commands above. Take `$SEARCH_TASK_ID` from the search receipt and `$NOTE_ID` from the selected item. The CLI verifies the selected Ecom profile’s loopback endpoint. If the receipt contains `cardUnavailable`, report it and stop. Never substitute another browser.
2. The CLI binds the native task, account, tab and CDP target. It checks Agent control, matches the original search keyword and a unique visible cover by note ID, and clicks the cover once. For the next note it can dismiss the prior detail in the same result list. No second detail page is loaded.
3. The CLI waits for the requested route, visible detail and matching full note in the page’s note data map. It checks the publication time, description and media fields to exclude card previews. With comments enabled it observes the task’s normal comment responses for this note and cursor. Validate the returned note ID, task and tab against the search receipt. Check media coverage and any partial failure.
4. Use only this implemented sequence. If the site changes, report the failing step and task ID for maintenance. Do not rediscover the API, experiment with page scripts, or replay requests during collection.
5. After a successful search-only job or the last successful card, if `searchTaskOpen` is true run `ecom-cli task finish --instance "$INSTANCE" --task-id "$SEARCH_TASK_ID" --json`. Keep interrupted tasks for handback.

Use `xhs search --help --json` for the live list of filters. `--start-page` loads earlier pages in sequence and returns the requested range. `--pages` is the maximum to return. Search pages contain up to 20 cards and the requested range can end at page 40. Add `--output NEW.xlsx` for a workbook with notes and a search summary. Geographic filters depend on the current site's location permission and browser signals.

`xhs note get` accepts `--url` or `--id`. For a search result, require `searchTaskOpen: true` and pass the search task ID explicitly. The CLI can also match an ID or note URL to the most recent search in that instance and container. It clicks one matching cover on the original tab, checks the displayed note ID and returns `navigation: search-card`. A subsequent note can close the previous detail overlay on that same search page. Inactive task tabs may expire after five minutes. If the page closed, the results changed or the card is unavailable, stop and review the task. Never retry through a direct URL. After manual handback add `--task-id` with the same UUID to read the existing note without clicking. Standalone links and IDs without a matching search use direct lookup. A short share URL is resolved only when it points directly to a supported note. The result includes `noteId`, `note.title`, `note.description`, `note.images` in platform order, `note.coverUrl`, and `note.video` with duration, dimensions, and direct URL when supplied. Available dynamic-photo streams are associated with their image index. `rawNote` preserves the site's fields with credential fields redacted. Video URLs are inputs for downstream media processing and can expire.

The default `--comments all` reads the web-visible comment list and reply threads. Check `completeness.topLevelPaginationEnded` and `completeness.pendingReplyThreads` before reporting complete comments. `--comments none` skips comment pagination and is appropriate for style research that only needs the note and its assets. Use `--output NEW.json --download-media` to save direct CDN assets in the adjacent `.media` directory. The result records per-file status, bytes, and SHA-256. A failed download or interrupted comment traversal preserves the note and any completed data with `complete: false` and a nonzero exit status.

The command returns `taskId`, `tabId`, `taskState`, and `pageClosed`. Use task status to distinguish a completed read from tab closure. A signed-in storefront cannot confirm access to a note. On a login prompt, verification, access restriction or rate limit, stop the batch. Preserve `error.recovery.taskId` or `completeness.failure.recovery.taskId`. Use the Agent panel to take over the original task, check the platform state and hand back control. For a permitted read, add `--task-id ID` to the original command in the same instance and container. Preserve the original target and use a fresh output path. This attaches to the original document and consumes available data without navigating or replaying filters, pagination or comment actions. A missing checkpoint or unavailable response requires caller review. Keep partial exports and resume outstanding note IDs only after access is confirmed. The application controls cadence and batch selection.
