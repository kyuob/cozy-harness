# Cozy Harness menu bar app (beta)

![Menu bar popover](../docs/overlay-menubar.jpg)

A small native AppKit app (one Swift file, no Xcode project) that sits in the macOS menu bar.

- **Menu bar:** `🍳 3` (real agents working; demo staff are never counted) or `🍳 3 · ❓1` when a live agent is waiting for approval. A soft "Glass" sound plays when the waiting count goes up.
- **Click:** the diorama in a 560×315 popover (`/?compact=1` — header and station bar hidden).
- **Right-click:** Open in Browser, Quit.
- **Server:** if nothing answers on `127.0.0.1:4318`, the app starts the bundled `cozy-harness` executable from its Resources folder and stops it on quit. The server also exits by itself if the app disappears (it watches `COZY_HARNESS_PARENT_PID`).

## Build

```sh
sh mac/build.sh      # needs Bun and the Xcode command line tools (swiftc)
open dist/CozyHarness.app
```

The app is ad-hoc signed for your own Mac. Sharing it with others needs a Developer ID signature and notarization, which this script does not do.

`COZY_HARNESS_PORT=4321` (environment) makes the app watch and start a server on another port.

## Why not Tauri

The roadmap first suggested Tauri. A plain Swift app does the same job (status item + popover + WKWebView + child process) without a Rust toolchain, and the app is only the server binary plus about 110 KB.
