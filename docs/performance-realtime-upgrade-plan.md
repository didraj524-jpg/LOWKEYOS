# CampusOS performance and live-update upgrade

## Goal

Make page changes feel faster, show shared updates without requiring manual refresh, and move large file transfers away from the Render web process where the existing B2 setup allows it. Keep the existing React + Express + PostgreSQL + B2 architecture, preserve offline support, and add no paid service or database schema change in the first pass.

## What the current code already does

- `client/src/api.js` centralizes API requests and stores selected GET responses for offline use. The client already refreshes a page when it is activated, but it has no shared live-event connection.
- Library/PYQ uploads already request a short-lived B2 upload URL and upload directly from the browser when direct-upload credentials are configured. If that path is unavailable or fails, the file goes through Render.
- Campus Board, Course Q&A, and syllabus image uploads currently use multipart requests through Render. Board images/PDFs have browser optimization and server-side checks; students have a monthly quota. Q&A images and syllabus images have their own size rules.
- Preview blobs are stored in the user's browser's persistent offline cache, so a cached preview can avoid another B2 download. Uncached downloads and previews are currently streamed through the server.
- `render.yaml` declares the web service as `free`. Render documents that a free service sleeps after 15 minutes without inbound traffic and takes about a minute to wake. A persistent client connection therefore cannot remove cold starts when nobody is using the app; constant keep-alive traffic would defeat the sleep behavior and use the free instance-hour allowance.

## Proposed design

### 1. Faster navigation and data refresh

- Keep route-level loading and the existing offline cache. Avoid fetching the same page data again when it is already fresh and no change signal has arrived.
- Add a small authenticated Server-Sent Events (SSE) endpoint for one-way “data changed” hints. Use `fetch()` streaming rather than native `EventSource`, so the existing bearer token stays in an Authorization header instead of a URL.
- Broadcast hints only after successful shared writes (posts/comments, polls/votes, syllabus, official timetable/deadlines, resources, and support messages). Do not send full records over the stream.
- On a hint, refresh only relevant data for the currently visible tab and update notification counts. On a hidden tab or lost connection, do no periodic polling; reconnect when visible and fetch current state to catch up.
- Make events best-effort: if a deploy/restart or sleeping service drops the stream, the client reconnects when the app becomes active again or on the next real API request, then reconciles with normal API reads. There is no timed reconnect/poll loop, so an idle visible tab on Render Free can miss updates until its next request. The existing manual refresh remains available.
- First implementation can use an in-process broadcaster and no schema change. This fits one Render process but is not durable fan-out across multiple instances. Reassess with a broker only if CampusOS later runs multiple server instances.

### 2. Faster and less costly file transfer

- Keep direct B2 upload for Library/PYQs and diagnose/configure its separate scoped S3-compatible upload key and bucket CORS if the current live settings do not enable it. Never print or commit credential values.
- Extend direct upload to eligible attachments only after preserving existing validation, auth, quota reservation, cleanup, and metadata behavior. For Board/Q&A, do not let browser-to-B2 uploads bypass the existing server-side limits or compression rules.
- For B2 downloads/previews, authenticate and authorize through CampusOS first, then return a short-lived, object-specific B2 download URL. The browser fetches the file directly from B2, reducing Render bandwidth and relay time. Preserve normal download accounting and do not expose permanent public objects.
- Set safe private cache headers for immutable, versioned object keys. Reuse the existing IndexedDB preview cache; key it by object/version so replaced content cannot show stale bytes. Keep local-storage fallback behavior.
- Retain the server upload/download path as a compatible fallback for local development and any B2/CORS failure.
- Do not promise 50 MB in five seconds: transfer speed depends on a user's network and the file's size. The architectural improvement removes the extra Render relay; it cannot increase the user's internet bandwidth.

## Rollout order

1. **Baseline and guardrails:** map each page's reads/writes and current upload policies; confirm the direct B2 configuration exists without exposing values; confirm no schema migration is needed.
2. **Navigation efficiency:** use data freshness/invalidation so page activation avoids unnecessary full reads while explicit refresh and offline fallbacks still work.
3. **Live change hints:** add authenticated SSE with reconnect/visibility handling, then connect the high-value shared sections first (Board, polls, syllabus, timetable, deadlines, and notifications). Add support message hints with role-appropriate refreshes.
4. **Direct file downloads:** add short-lived B2 URLs behind existing authenticated routes; preserve previews, view counts, file names, and fallback behavior.
5. **Upload expansion:** extend direct upload section-by-section, starting with flows that can safely preserve current compression, quotas, and validation. Keep server fallback enabled.
6. **Release gradually:** deploy the navigation/SSE layer separately from file-transfer changes so a failure can be isolated and rolled back without undoing the other improvement.

## Compatibility and cost boundaries

- No new paid provider, subscription, npm dependency, or database schema is required for the first pass.
- SSE itself does not query Neon on a timer. It holds a connection and sends events after writes. The client connects only while authenticated and the app is visible, disconnects when hidden or signed out, and does not run timed retries. On Render Free, the stream can still be ended by idle spin-down; without a paid always-on service or periodic inbound traffic, uninterrupted real-time delivery cannot be guaranteed.
- Direct B2 transfer requires correct bucket CORS and a narrowly scoped B2 key on the server. Signed URLs are temporary bearer links and must have short expiry and narrow object scope.
- Keep existing file size, compression, monthly quota, and admin exemption rules unchanged unless a separate decision is made.
- If live notification delivery must work across multiple server instances or survive process restarts without catch-up reads, an external broker/durable event log would be needed later and may add cost.

## Implementation acceptance checklist

- Navigating between tabs does not repeatedly fetch unchanged datasets, and manual refresh still works.
- New shared changes appear on an open, visible client without polling loops while its stream is connected; after disconnects, it catches up on the next activation or API request.
- Hidden tabs do not hold SSE connections open or issue periodic requests.
- Existing offline Notes/timetable behavior remains available where currently supported.
- Library direct uploads still use completion only after a successful direct transfer; fallback uploads do not complete an aborted B2 object.
- Direct previews/downloads require CampusOS auth to obtain a signed URL; ordinary downloads are still accounted for once; previews remain cached per object version.
- Board student quota/compression and other existing upload restrictions remain enforced, including on direct paths.
- Any direct path failure falls back cleanly without orphaned objects or duplicate records.
- No secrets, signed URLs, or bearer tokens are written into source, logs, browser-visible permanent URLs, or documentation.
