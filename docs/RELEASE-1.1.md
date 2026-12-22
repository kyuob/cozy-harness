# Cozy Harness 1.1 for Mac

[Download version 1.1.1, build 111](https://github.com/kyuob/cozy-harness/releases/tag/v1.1.1) for Apple Silicon with macOS 13 or later. See [Mac setup](../mac/README.md) for upgrade and usage instructions. On other systems use the existing [AI Library prompt](https://kyuob.com/blog/#workspace-dashboards) with your agent.

Version 1.1.1 adds a three-step **Widget setup** guide for folders without widgets. After the project agent saves the widget configuration, refresh to see **My widgets**. You can reopen the guide above your widgets.

## What ships

- `CozyHarness-1.1.1-arm64.dmg` contains the same signed and notarized app as the ZIP and a shortcut to Applications. The disk image itself is unsigned. Verify the image with `shasum -a 256 -c CozyHarness-1.1.1-arm64.dmg.sha256`.

- `CozyHarness-1.1.1-arm64.zip` contains the Developer ID app, its helper, the diorama and the five Dashboard Builder files.
- `CozyHarness-1.1.1-source.zip` includes the [builder skill](../skills/cozy-dashboard-builder/SKILL.md), project code, dependency lock, themes, icon, tests and licenses. Source builds are ad-hoc signed.
- Run `shasum -a 256 -c SHA256SUMS` from the folder containing both ZIPs. Extract the app and check it from the parent folder.

```sh
codesign --verify --deep --strict CozyHarness.app
spctl --assess --type execute -vv CozyHarness.app
xcrun stapler validate CozyHarness.app
```

## Workspace access

The native dashboard uses the folders registered in this app. The local web server receives no new routes. The app reads registered folders even in demo mode. While running, it can save a daily sample with the window closed. Forget a folder to clear its selection, monitor link and app history. The app keeps folder references and settings in its preferences. It saves daily counts without source paths in `~/Library/Application Support/CozyHarnessHistory` under per-registration identifiers. Custom widget values are excluded. Repeated readings on one day replace that day's counts. A partial scan shows the counts it could verify. Only complete metrics update the daily record and enter comparisons. A resolved warning disappears from the same day’s sample.

- The overview lists first-level project folders and uses directory timestamps as an approximation. Old folders are suggestions only. Nothing is archived automatically.
- Discovery looks up to three levels deep, stops at a repository, and limits the number of folders, repositories, bytes and time spent. Some nested repositories, linked worktrees and repositories with custom Git settings are excluded. Missing Git tools can also prevent a status reading. Ahead and behind use local tracking refs. The dashboard does not fetch from remotes.
- Workflow reads workspace assignments and goal files under `.ai-state`, and checklist documents such as TODO and ROADMAP. Assignments describe recorded ownership. They do not prove an agent process is running. Harness reads workspace-level rule files and counts supported skill, agent and hook definitions.
- Services read an explicitly selected monitor JSON or `.cozy/data/services.json`. Use Unix seconds for `last_run`. The dashboard does not poll network services. An example monitor report follows.

```json
{"last_run":1797600000,"services":{"build":{"name":"Build","status":"ok"}}}
```

- My widgets reads version 1 of `.cozy/dashboard.json` using the [schema](../skills/cozy-dashboard-builder/references/schema.json). Place the [sample layout](../skills/cozy-dashboard-builder/references/layout.json) there and the [sample data](../skills/cozy-dashboard-builder/references/metrics.json) at `.cozy/data/metrics.json` in a scratch workspace to see three examples. Use distinct titles. Keep the layout under 32 KiB and each data file under 64 KiB. Data must be updated separately. The app reads the files when refreshed and never executes widget code.

## Maintainer checks

Run the [source checks](../mac/README.md) in a logged-in Mac session. The native tests use disposable fixtures. They check all eight dashboard sections offscreen, file boundaries, cancellation, trend calculations, widget examples and helper lifetime. Use the same approved Developer ID procedure as [1.0](RELEASE-1.0.md), with the current output directory `dist/mac-11`, build 111 and version 1.1.1. Keep the private Xcode archive under `dist/mac-11/apple/CozyHarness.xcarchive` and the exported app under `dist/mac-11/apple/approved/`. Package it with `mac/package.py` using stored regular entries. From the original checkout run `python3 -B mac/verify-release.py` after generating the checksum manifest. It checks the private Apple receipt, both executables, bundled skill files, update reader and system extractor. Verify a fresh source extraction separately.

On macOS 26.7.2, Apple accepted the notarization without issues. Both the app and helper are covered. System and updater extraction matched. Gatekeeper checks used local copies with a quarantine attribute. The 1.1.1 app satisfied the 1.1.0 designated signing requirement.

The deployment target is checked in both binaries. Browser download, Finder extraction and first launch on another Mac, a macOS 13 hardware run, interactive folder-picker flows and the live public update remain unverified. Keep a prior verified download to allow manual rollback.

The [MIT license](../LICENSE) covers project code. Retain [Bun notices](../mac/Bun-LICENSE.md), [Bun sources](https://github.com/oven-sh/bun/tree/bun-v1.3.13), theme credits and the bundled Three.js license under `Contents/Resources/Three-LICENSE.txt`.
