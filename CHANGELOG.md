# Changelog

## 0.1.15 | 2026-12-28

- Skip scans on style and text updates while no dialog exists. Keep watching for new and hidden dialogs.

## 0.1.14 | 2026-12-27

- Detect an existing prompt when the site opens its dialog or changes its role or button type.

## 0.1.13 | 2026-12-12

* Avoid extra timers while a scan or continuation is pending. Keep the 50 ms retry delay when the worker is busy.
* Stop clicks on stale prompts after a song change and check replacement prompts separately.
* Stop watching the document after a debugger or messaging failure.

## 0.1.12 | 2026-11-04

* Keep one debugger connection per continuation operation instead of reconnecting for every early click.
* Revalidate the target and click point on every retry, including temporarily covered controls.
* Let later prompts work after an earlier prompt exhausts its 12-second budget. Navigation, debugger errors, and user cancellation still stop the current operation.
* Add browser regressions for connection count and recovery after exhaustion, plus worker tests for retries and navigation between attempts.

## 0.1.11 | 2026-11-04

* Fix continuation after Songsterr began requiring `event.isTrusted`.
* Add the `debugger` permission and a worker that revalidates the free action in an isolated world before sending browser input, then detaches.
* Reject requests from other origins, frames, or extension pages. Stop automation after debugger errors or cancellation.
* Test trusted input, permission boundaries, and actual prompt dismissal. Document the new permission and browser banner.

## 0.1.10 - 2026-10-05

- Add privacy, data-control, and free-use information to the repository and release ZIP. Runtime detection is unchanged.

## 0.1.9 - 2026-09-18

- Dismisses the interruption prompt roughly 100-160 ms sooner. No behaviour change beyond timing.
- Measured the real floor on live Songsterr by activating the link on every animation frame: the page starts accepting the click after 449/458/720/2229/2286/2306 ms. The rest of the old 613-2420 ms was the extension's own 200 ms retry spacing.
- The retry interval is now 50 ms, so at most 50 ms is added on top of whenever Songsterr becomes ready, instead of up to 200 ms.
- The per-prompt cap is now a 12 s budget rather than 60 attempts, so shortening the interval cannot shorten how long a slow prompt is pursued.

## 0.1.8 - 2026-09-18

- Fixed the prompt staying on screen during real Songsterr playback even though the extension had already clicked the right link.
- Root cause: Songsterr cancels a click that lands before its own handler is effective without dismissing the prompt. Earlier versions read that cancellation as success, recorded the target as handled and never tried again.
- Activation is now verified by outcome. The validated free action is re-activated on a rate-limited interval until the prompt is actually gone, and stops immediately once it is.
- Dropped the generated `.w_eHuW_continueLink` selector. That class is a per-build CSS-module hash and the whole naming scheme has already changed once on the live site.
- Identification no longer depends on the headline sentence, which Songsterr has also rewritten; a visible Upgrade link or Use Synth control now corroborates the prompt, so app builds without a `/plus` link still work.
- Test fixtures now dismiss the prompt when the free action is activated, so a release that clicks without dismissing can no longer pass CI.

## 0.1.5 - 2026-09-16

- Fixed intermittent prompts that appeared before Songsterr attached the page click handler.
- Split activation into a tiny MAIN-world bridge while keeping semantic dialog detection in the isolated content script.
- Retries only the exact validated free continuation target on animation frames until the page handler consumes the click or the prompt changes/disappears.
- Keeps empty-link fallback navigation suppressed during unsuccessful probes without using millisecond delays or generated CSS classes.
- Added a regression covering handlers that become ready several render frames after the prompt appears with no intervening DOM mutation.

## 0.1.4 - 2026-09-15

- Replaced fixed timing and animation waits with DOM-driven continuation handling.
- Detects relevant Songsterr dialog mutations, lets the current DOM commit settle, revalidates the exact free action, then activates it without any millisecond delay or polling.
- Ignores generated entry-animation classes and does not wait for CSS animations.
- Added regressions for progressive mounting, hidden-to-visible dialogs, DOM changes before activation, repeated prompts, and production code remaining free of timer-based scheduling.
- Reduced synthetic insertion-to-click latency to a 0.6 ms median and 0.8 ms p95 across 200 Chromium runs in CI.

## 0.1.3 - 2026-09-15

- Treat every recognized continuation prompt identically; there is no position- or count-based handling.
- Retry the same validated free continuation action while its dialog remains open, covering late Songsterr click-handler mounting.
- Prevent the empty-link fallback navigation during retries so an early click cannot reload the page before Songsterr is ready.
- Added regression coverage where every repeated prompt gets the same deliberately late handler.

## 0.1.2 - 2026-09-15

- Fixed intermittent missed continuation prompts caused by mount/readiness races.
- Rechecks recognized prompts across visibility and attribute changes.
- Waits for Songsterr's UI to finish mounting before activation.
- Added regression coverage for late-mounted prompt handlers.

## 0.1.1 - 2026-09-12

- Fixed continuation blocked by a stale entry-animation class on redesigned dialogs.
- Added a custom continuation icon at 16, 32, 48, and 128 pixels.
- Added a Download latest version button to the README.
- Publish standard GitHub releases with installable ZIPs and checksums.

## 0.1.0 - 2026-09-12

- Initial Brave / Chromium Manifest V3 extension.
- Automatically activates the exact free Original Audio continuation action.
- Validates dialog context without generated CSS classes; ignores unrelated, hidden, and disabled controls.
- Handles delayed text, replacement prompts, and SPA root replacement.
- No runtime dependencies, additional permissions, polling, CSS hiding, or network interception.
- Includes browser checks, release ZIPs, and SHA-256 checksums.
