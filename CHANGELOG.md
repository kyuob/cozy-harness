# Changelog

All notable changes to Cozy Harness. Dates are in KST.

## [npm 1.1.4](https://www.npmjs.com/package/cozy-harness/v/1.1.4) — 2026-12-23

- Published the first stable release of the standalone diorama CLI on npm. Run `bunx cozy-harness` with Bun 1.2 or later and open the address it prints in a WebGL browser.
- Both the `latest` and `beta` tags pointed to 1.1.4 at release.

## [Linux 1.0.0](https://github.com/kyuob/cozy-harness/releases/tag/linux-v1.0.0) — 2026-12-23

- First stable Linux desktop release for Ubuntu 24.04 x86-64. Install the DEB for a GTK4 dashboard and five diorama themes with WebKitGTK.
- Explore the demo in English or Korean. Connect local tools individually and review daily goals, Git changes, services and widgets.
- Enable startup at sign-in with the DEB. On desktops with a compatible tray, keep tracking projects after closing the window.
- The [Linux guide](docs/LINUX.md) covers checksums, manual updates and the AppImage's system requirements.

## [Windows 1.2.1.0 · Microsoft Store](https://apps.microsoft.com/detail/9n2mkp98wm2x) — 2026-12-23

- The dashboard records daily activity for registered folders while Cozy Harness runs in the system tray, even with the window closed.
- Larger workspaces can now track more goals. If a scan is incomplete, cards show the counts available so far. Only complete counts enter daily history and comparisons with 7, 14 or 30 days ago.
- Closed goals no longer appear in the open task list. Disk space shows both GB and percentage, with warnings when space runs low.
- Korean demo logs show the agent name once per entry.

## [1.1.4](https://github.com/kyuob/cozy-harness/releases/tag/v1.1.4) — 2026-12-22

- The Mac dashboard counts goals in larger workspaces and keeps daily records for registered folders while the app is running, even with the window closed.
- Cards show available counts when a scan is incomplete. Daily history and 7, 14 and 30 day comparisons use verified totals. Resolved warnings clear from the current day.
- Closed goals leave the open task list. Disk space now shows both GB and percentage, with warnings when space runs low.
- Korean demo events show the agent name once per log entry.

## [1.1.3](https://github.com/kyuob/cozy-harness/releases/tag/v1.1.3) — 2026-12-20

- On Mac, review release notes at launch, skip one version, ask again next launch, or install the update and reopen the app.
- Automatic updates keep your existing preference and defer restarts while a Council meeting is running.

## [1.1.2](https://github.com/kyuob/cozy-harness/releases/tag/v1.1.2) — 2026-12-19

- Check for a new release from the menu bar or Settings, even with automatic updates off. Open the verified release link to download a DMG. Previously chosen update preferences are preserved.

## [1.1.1](https://github.com/kyuob/cozy-harness/releases/tag/v1.1.1) — 2026-12-19

- The Mac dashboard now shows **Widget setup** until the selected folder has widgets. Three steps explain how to save the skill, share the prompt with your project agent and refresh the dashboard.
- Switching folders keeps setup open. Once widgets appear, the menu changes to **My widgets** and you can reopen the instructions above the cards.

## [1.1.0](https://github.com/kyuob/cozy-harness/releases/tag/v1.1.0) — 2026-12-18

- Published the first stable Mac download with Developer ID signing and Apple notarization. The existing diorama CLI and web client are unchanged.

- Added a native Mac dashboard beside the diorama, including workspace registration and local status, goals, Git and service reports.
- Added 7, 14 and 30 day comparisons. Missing samples stay empty.
- Added local JSON widgets and an exportable Dashboard Builder skill for project agents.
- The dashboard is specific to the Mac app. See the [AI Library prompt](https://kyuob.com/blog/#workspace-dashboards) for other systems.

## [1.0.0] — Release candidate

- Added an Apple Silicon desktop app for macOS 13 and later with a new icon, English and Korean setup, resizable main window and menu bar view.
- Choose which local sessions to follow or start with demo data. A separate helper runs on loopback, handles busy ports and stops when the app exits.
- Added opt-in login startup and verified updates on quit.
- Live Council requests now require a short-lived preview and confirmation. Review the context, files, participants and expected calls before sending. Confirmed runs use the approved snapshot without automatic file enrichment.
- Kept the standalone CLI and added local packaging, isolated startup tests and checks for the signed download.

## [0.5.0-beta.8] — 2026-12-16

- **Live 3-Engine Council Mode (Phase 2):** Trigger real multi-AI discussions across locally signed-in `Codex`, `Claude`, and `AGY`/`Gemini` CLIs with zero API keys (`💬 회의` drawer, Round 1 parallel answers → Round 2 anonymized peer feedback → moderator synthesis, single-agent synthesis shortcut, and offline Demo mode).
- **Smart Workspace Context Pack & Round-2 File Enrichment:** Automatically gathers bounded, secret-redacted workspace evidence (docs, file tree, git log/status, TODO/keyword snippets with `path:line`), blocks sensitive paths (`.env*`, keys, symlinks escaping root), and safely injects Round-1 `NEED_FILES` requests into Round-2 debate for all engines.
- **Live Diorama Bubbles & Progress UI:** Pauses idle Banter while Council runs, displays live 1-line reaction bubbles above the 2.5D characters, and shows real-time per-agent status chips (`⏳ 생각 중…` / `✅ 완료`) and a prominent Stop button.
- **UI Polish:** Removed the web Workspace drawer button/shortcut and added a pre-paint `compact` script so the macOS menu bar popover opens with zero top-bar flash.

## [0.5.0-beta.7] — 2026-12-15

- **Character speech bubbles (Banter, Phase 1 + 1.5):** Client-only, zero-token bilingual (`ko`/`en`) speech bubbles driven by live/demo state transitions, real completion evidence (`changedFiles`, passed `checks`), delayed same-workspace peer reactions, and `requires_action` priority prompts.
- **Relationship memory & daily recap:** Local `localStorage` memory tracks live provider-pair collaboration tiers (3 tiers + error rescue praise) and 7-day completion totals for a once-per-day first-visit recap conversation without polluting stats with demo activity.
- **Controls:** Enabled by default in both the full dashboard and compact menu bar popover (`💬 말풍선 / Banter` toggle and `B` shortcut; `Shift+B` toggles the task board).

## [0.5.0-beta.6] — 2026-12-14

- Discover Orca-managed Antigravity session transcripts (`~/Library/Application Support/orca/agy-sessions/*/brain` and `~/.config/orca/agy-sessions/*/brain`) alongside `~/.gemini/antigravity-cli/brain`.
- Double-tap an empty area of the diorama stage to reset the camera to overview.

## [0.5.0-beta.5] — 2026-12-12

- Live task rows preview the session request. Select an agent or a completed item to see the request, recent activity and last reported result when available.
- Attaching to an ongoing session can recover an earlier request from the transcript. Request and result previews may appear in the local dashboard and saved completion cards.
- Open the compact task board using the upper-left clipboard button. Click an empty part of the stage to dismiss the board and inspector. Dragging the scene still pans it.

## [0.5.0-beta.4] — 2026-12-11

- **Workspace panel** (🗂️ button, `W`, menu bar → Workspace): agents, skills, rule file sizes, TODOs, hooks and optional `.ai-state` progress for the projects your live sessions are working in. Also in the compact popover.
- A session's workspace is the nearest folder with `AGENTS.md`, `CLAUDE.md`, `.claude/` or `.ai-state/`, else its Git root, else the folder itself (never your home folder). Non-Git projects work too.

## [0.5.0-beta.3] — 2026-12-10

- Completion cards can display task-scoped verification results in Korean and English. Senders can update a retained card after a restart.
- `doctor` reports missing hook events by provider. `doctor --probe` checks sender-to-dashboard delivery without creating a session. Setup repairs partial installations and preserves unreadable configurations.
- Setup can save a custom port for the dashboard, hooks, diagnostics and macOS menu bar. Starting a second server leaves the existing listener running.
- The transcript watcher drains large writes so completion events at the end of a log reach the dashboard.
- Failed order submissions preserve the input. Failed character-position saves show a retry message.

## [0.5.0-beta.2] — 2026-12-10

### Added
- **Menu bar shows all three counts at a glance:** `❓ waiting  🍳 working  ✅ done` (real agents only; done = finished tasks not yet acknowledged on the board).
- **Menu bar right-click controls:** Theme submenu, Nameplates, Task Board (the popover widens to show it), and Sound on/off. Choices are remembered and apply to an open popover right away.
- **Menu Bar Display** (right-click): "Full" `❓ 🍳 ✅` (default) or "Working only" `🍳 3`, which still adds `❓` while an approval is waiting.
- The page accepts `?theme=<id>&labels=1&board=1` and exposes `window.cozyHarness.setTheme / setLabels / setBoard`.

### Changed
- In the popover (`?compact=1`) the page no longer plays its own chime; the app's sound setting decides, so you never hear it twice.

## [0.5.0-beta.1] — 2026-12-10

### Changed
- **Live is the default mode, and Hybrid is gone.** Mixing real agents with simulated staff made the room look busy when nothing was running. Live shows only your real sessions; Demo (simulated staff only) stays for a first look and screenshots. Keyboard: `1` Live, `2` Demo. A request for `hybrid` is treated as `live`.
- The menu bar app counts only real agents, in any mode.
- README: npm install in Quickstart and a menu bar popover screenshot.

## [0.5.0-beta.0] — 2026-12-10

### Added
- **Every species has its own sheet.** `dog`, `redpanda` and `otter` now have dedicated 2×2 sheets in all five themes, drawn to match each theme's outfits. A scene no longer shows the same character twice.
- **State sheets.** `spriteSheets.<species>.states.<state>` swaps in a dedicated sheet while an agent is in that state (for example `requires_action`). States without one keep the base sheet. The Botanical Library ships `requires_action` sheets as the first example.
- **Floor snapping.** Themes can describe `walkable` floor polygons and furniture `colliders`. A character dropped on furniture or off the diorama moves to the nearest open floor. All five themes ship floor data.
- **Reset positions.** The theme menu has "↺ Reset character positions" for the current theme.
- **Approval alerts toggle.** The 🔔 button cycles sound → sound + desktop notification (only while the tab is in the background) → muted.
- **Theme tools.** `bun run theme:new <id> --from <theme>`, `bun run theme:ingest` and `bun run theme:preview <id> --grid`.
- **Single-file binary and npm package.** `bun run compile` builds a self-contained `cozy-harness` executable. The npm package runs with `bunx cozy-harness`.
- **macOS menu bar app (beta).** `mac/` holds a small Swift app that shows working and waiting counts in the menu bar and opens the diorama in a popover.

### Changed
- Saved drag positions remember which version of the theme they were made for. If the theme's layout or background changes, old positions are ignored instead of leaving characters in the wrong spot.
- The scene draws at 24 fps while nothing moves and returns to full speed while the camera, a drag or a walking character is moving. Idle CPU dropped by roughly three quarters in testing.
- `theme:ingest` keeps stages at 2720×1530 (it used to shrink them to 1664×936).
- README images were resized (5.7 MB → 1.3 MB) and the unused gallery image was removed.

### Removed
- The 3-part `animatedCast` rig (body, head and arm). All themes use 2×2 sheets, and the validator rejects `animatedCast`.
- Furniture occluder layers are no longer used by the bundled themes.

## [0.4.0] — 2026-12

- 2720×1530 tabletop dioramas for all five themes, 2×2 four-frame sheets for every theme, drag-and-drop character positioning.

## [0.3.0]

- `setup` / `doctor` CLI, jump to the active agent in VS Code, keyboard shortcuts.

## [0.2.0]

- First open-source release.
