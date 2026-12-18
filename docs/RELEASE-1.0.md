# Cozy Harness 1.0 for Mac

## Candidate

Version 1.0.0, build 100. Direct download for Apple Silicon, targeting macOS 13 and later. Developer ID signatures cover the native app and its helper. Apple accepted the notarization with no reported issues. The app has a stapled ticket. Public release is pending.

The app and the CLI are separate distribution channels. A local build from source has an ad-hoc signature. Keep it separate from the signed download.

## Files

- `CozyHarness-1.0.0-arm64.zip` contains a single `CozyHarness.app` and its runtime.
- `CozyHarness-1.0.0-source.zip` has a single `CozyHarness-1.0.0` directory with source, tests, themes, licenses, icon and build instructions.
- `SHA256SUMS` lists both ZIP files. Check the files together with `shasum -a 256 -c SHA256SUMS` in the download directory. Checksums detect file changes. Also check the application signature and Gatekeeper.

After extraction, run these checks from the folder containing the app. Look for a successful signature verification and an accepted Notarized Developer ID assessment.

```sh
codesign --verify --deep --strict CozyHarness.app
spctl --assess --type execute -vv CozyHarness.app
xcrun stapler validate CozyHarness.app
```

## Release checks

1. Start with the [Mac build instructions](../mac/README.md). Before a new release, increase the version in `package.json` and the build number in `mac/build.sh`. Update the expected build number in `mac/verify-release.py`.
2. Use an authorized Developer ID distribution workflow for the entire bundle, including the helper in `Contents/Helpers`. Verify both hardened signatures and timestamps. Submit only the distribution app to Apple and export the notarized app with its ticket.
3. Keep the private Xcode archive at `dist/mac-1/apple/CozyHarness.xcarchive` and the accepted export under `dist/mac-1/apple/approved/`. Keep signing material, receipts, private logs, session data, dependency caches and generated builds out of source archives.
4. Prepare the signed ZIP with `python3 -B mac/package.py dist/mac-1/apple/approved/CozyHarness.app dist/mac-1/download/CozyHarness-1.0.0-arm64.zip`. Create the download directory first. Use only regular files and the stored ZIP method. The updater recognizes exactly two executable paths.
5. Package the reviewed source tree, including newly added files. Extract it into an empty folder and repeat the build and tests. Compare the rebuilt resources with the signed app. Create the checksum file from both ZIPs. Run `python3 -B mac/verify-release.py` from the original checkout after `sh mac/check.sh`. This check needs the matching private receipt, a logged-in Mac, Xcode and `syspolicy_check`.
6. Check both the system extractor and the update reader, distribution policy on quarantined copies, package integrity and isolated demo startup. Keep the last known working ZIP. If a new build fails, quit it, replace the app in Applications with a verified previous copy and turn off automatic updates while investigating.

A public release requires separate approval. For opt-in updates, the GitHub repository is `kyuob/cozy-harness`. A stable release needs a `v1.0.0` style tag, the exact arm64 asset name and GitHub's SHA-256 asset digest. Drafts and prereleases are skipped. The running app requires a newer numeric version, matching bundle identity, designated signing requirement and a successful macOS assessment.

## Coverage and notices

Local checks cover the current Apple Silicon host. The minimum deployment target is checked in both binaries. Test on macOS 13 hardware, check login registration, review the interactive Korean and English flows, try a real provider session with consent and exercise the live update path on an authorized release before claiming those scenarios are verified.

Project code uses the [MIT license](../LICENSE). See [Bun 1.3.13 notices](../mac/Bun-LICENSE.md), [Bun source](https://github.com/oven-sh/bun/tree/bun-v1.3.13) and each theme's `CREDITS.md`. The bundled Three.js license is at `CozyHarness.app/Contents/Resources/Three-LICENSE.txt`. Dependencies retain their own terms.
