# Cozy Harness for Windows

**[Get Cozy Harness 1.2.1.0 free from the Microsoft Store](https://apps.microsoft.com/detail/9n2mkp98wm2x)** · Windows 11 x64 · Microsoft Edge WebView2

Open Cozy Harness and choose **Start demo** to try it without connecting an AI account. The Store manages updates. The Store app keeps its settings, cards and dashboard history separate from the GitHub beta. See the [Store privacy notice](WINDOWS-STORE.md#privacy).

Windows 11 x64에서 [Microsoft Store](https://apps.microsoft.com/detail/9n2mkp98wm2x)를 열어 Cozy Harness 정식판 **1.2.1.0**을 무료로 설치하세요. Microsoft Edge WebView2가 필요합니다. **데모로 시작**을 누르면 AI 계정 없이 예시 작업을 볼 수 있습니다. 업데이트는 스토어에서 관리하며, 설정과 카드, 대시보드 기록은 GitHub 베타판과 별도로 저장합니다. [스토어판 개인정보 처리방침](WINDOWS-STORE.md#privacy)

### Direct download for testing

The [unsigned GitHub beta](https://github.com/kyuob/cozy-harness/releases/tag/win-v1.2.0-preview.1) includes a per-user installer, a portable ZIP and SHA-256 checksums. The EXE and ZIP installation, update and rollback instructions below apply only to this channel.

The Windows host uses .NET 10 WPF and WebView2 with the existing Three.js diorama. A bundled Bun executable runs the local service. You do not need to run a server or install a development toolchain.

## Implementation and acceptance

| Step | Required result |
| --- | --- |
| M0 | Cross-build a Windows service probe and a WPF WebView2 probe. Identify native tests and signing prerequisites. |
| M1 | Show the five existing themes in a restricted WebView. Bind an authenticated loopback session to the app lifetime. |
| M2 | Tray, compact view, start screen, login preference, Korean and English controls. |
| M3 | Connect only selected local history sources. Treat installed executables, login and history as distinct. |
| M4 | Observe synthetic sessions, cards and notifications without real prompts. |
| M5 | Allow only explicitly confirmed meetings. Support cancellation of the entire launched tree. |
| M6 | Read local workspaces, Git state, activity and services. Reject unsafe paths. |
| M7 | Reuse the widget schema, examples and setup guide. Never execute workspace code. |
| M8 | Explicit WSL history access scoped to one distribution. Test native Windows separately. |
| M9 | Per-user installation, opt-in verified updates and rollback. Never promote a Windows-only build to the Mac latest feed. |
| M10 | Validate packaged contents, licenses, regressions, actual Windows behavior and trusted release signing separately. |

Windows QA must cover a clean standard user, Korean and space-containing paths, a junction outside the selected folder, missing optional tools, cancellation, tray exit, duplicate launches, offline startup, update rejection and upgrade from a previous build. Only Windows runs can establish runtime compatibility. A cross-compiled executable alone is insufficient.

## M0 prerequisites

From the repository root, run `bun build --compile --target=bun-windows-x64 windows/Probe/probe.ts --outfile windows/out/Probe.exe` after creating windows/out, then `dotnet build windows/Probe/Probe.csproj -c Release`. Always specify the .exe extension when cross-building. scripts/compile.ts builds the separate CLI and derives the suffix from the host, so desktop builds use a separate entry and explicit target. Do not ship the CLI or probes.

The Mac arm64 baseline used Bun 1.3.13, SDK 10.0.405 (official osx-arm64 tarball SHA-512 `4930fde3d05c805ea811953d18fdad639dc5b06d865a24a5cbfa19552ec136b5cd30795d73c9cac5df4ec7e3f8c9236df154d2edb3ee3adbee0156f674cf4543`) and Microsoft.Web.WebView2 1.0.4402.50. The PE32+ x64 and managed WPF build checks passed. Native validation requires Windows 11 x64, WebView2 Evergreen, a test user, Git for Windows, optional WSL and disposable agent fixtures. Public signing requires a Windows trusted code-signing identity with an exact publisher match, Windows SDK signing tools, timestamping and a clean-device trust check. The [initial Windows Server 2025 run](https://github.com/kyuob/cozy-harness/actions/runs/50569142391) passed the automated checks. Interactive Windows 11 and publisher validation remain open.

## GitHub 베타판 설치와 제거

1. Windows 11 x64와 [WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)이 필요합니다. 현재 공개 베타에는 코드 서명이 없습니다. 출처와 해시를 확인할 수 있는 시험 환경에서만 사용하세요. 보안 정책이 차단하면 실행을 중단하세요.
2. 설치형은 현재 계정의 시작 메뉴에 바로 가기를 추가합니다. ZIP은 새 폴더에 전부 풀고 CozyHarness.exe를 실행합니다. 보조 실행 파일을 따로 시작할 필요가 없습니다.
3. **데모로 시작**을 누르면 예시 작업이 나타납니다. **도구 연결**에서는 Claude Code, Codex, Antigravity 중 기록을 읽을 도구를 선택합니다. 도구 감지 결과만으로는 로그인 여부나 남은 사용량을 알 수 없습니다. 변경 후 트레이에서 종료하고 다시 실행하세요.
4. WSL 기록도 보려면 Python 3이 있는 배포판의 이름을 입력하세요. 비워 두면 WSL을 시작하지 않습니다. 실제 회의는 Windows에서 실행되며 선택한 도구의 계정과 사용량을 씁니다. 전달 내용을 먼저 확인하세요.
5. 대시보드에서 프로젝트 폴더를 선택하세요. 위젯 초기 설정에서 스킬 사본과 요청문을 에이전트에 전달하고 설정이 저장되면 새로고침하세요. 폴더 접근 권한, 연결 경로, 데이터 크기 제한으로 일부 집계가 빠질 수 있습니다.
6. 창을 닫으면 트레이에 남습니다. 제거하려면 설정에서 로그인 시 열기를 끄고 트레이에서 종료하세요. 설치형은 시작 메뉴의 Cozy Harness 바로 가기와 `%LOCALAPPDATA%\Programs\CozyHarness`를 지웁니다. ZIP은 압축을 푼 전용 폴더를 지우세요. 설정과 카드까지 지우려는 경우에만 `%LOCALAPPDATA%\CozyHarness`를 별도로 지우세요. 프로젝트의 위젯 파일과 원래 도구 기록은 유지됩니다.

## Installation and removal

These steps cover the **GitHub beta** only. For the Store app, use Installed apps in Windows Settings to uninstall Cozy Harness.

Choose **one** package. Check the downloaded file against the release SHA-256 list with `Get-FileHash -Algorithm SHA256 -Path .\filename` in PowerShell. A matching hash checks the download against the published file. It does not authenticate a publisher. If Windows blocks execution, leave the security controls in place.

Run the Setup EXE to install for your Windows account, or extract the full ZIP to a new folder and open `CozyHarness.exe`. Start in demo mode. To remove it, disable opening at sign-in and quit from the tray. Remove the Start menu shortcut and `%LOCALAPPDATA%\Programs\CozyHarness` for an installed copy or remove the extracted folder for a ZIP copy. Only delete `%LOCALAPPDATA%\CozyHarness` if you also want to discard local settings, cards, browser data and dashboard history. Project widgets and original tool histories remain in place.

## Build and verify

Start in a clean checkout with the pinned toolchain above. Keep generated files outside the source tree when collecting release inputs. Move aside any prior windows/out directory before rebuilding.

```sh
bun install --frozen-lockfile
bun run theme:validate
bun run typecheck
dotnet run --project windows/Tests/Tests.csproj -c Release
bun windows/build.ts
bun windows/smoke.ts
bun windows/smoke.ts --fixtures
dotnet run --project windows/Pack/Pack.csproj -c Release
dotnet publish windows/Setup/Setup.csproj -c Release -r win-x64 -o windows/out/installer
```

The desktop ZIP is windows/out/CozyHarness.zip. The self-contained per-user installer is windows/out/installer/CozySetup.exe. Mac builds run the service tests against the TypeScript entry point and produce an unsigned Windows application. Bun can stamp the helper icon and product metadata only on Windows. Never submit a Mac cross-build for production signing.

The manual [Windows checks](../.github/workflows/windows.yml) build on Windows Server 2025 with read-only repository permission. They test the Windows helper and fixtures, check product metadata, extract the embedded payload in a temporary folder, find WebView2 and exercise the WPF resource dictionary and job-bound service without opening a window. On Windows use PowerShell 7 to run `./windows/verify.ps1` after building. The default job retains no packages. A maintainer dispatching from main may enable `retain_packages` to store just the tested unsigned EXE and ZIP as a GitHub Actions artifact for one day. Signing and release publication are separate operations.

### Windows 11 acceptance still required

- Use an ordinary account in an isolated Windows 11 x64 test environment. Check Korean and English, non-ASCII paths, DPI scaling, WebGL rendering of all themes, offline demo, missing WebView2, tray exit, second launch, compact mode and login preference.
- Check provider selection and synthetic sessions. Exercise a meeting only with explicit approval and disposable data. Cancel a long-running test worker and check that no child remains. Try an unavailable WSL distribution and then a selected distribution containing fixtures.
- Test a junction escaping the selected workspace, read-only folders, service snapshots, widget setup and invalid data. Verify a fresh install, failed installation, upgrade, rollback, removal and preservation of user data. Check Authenticode, timestamp, signer rotation, tampering, SmartScreen and the public download on a clean device before declaring release readiness.

## Update channel and rollback

Only stable `win-vX.Y.Z` tags with an uploaded `CozyHarness-X.Y.Z-windows-x64-Setup.exe` and a SHA-256 digest qualify. The client looks at the 30 most recent releases. Keep Windows releases off the Mac latest-release channel. The preview supports manual checks only. On a stable signed build, enabling automatic updates checks GitHub on startup and daily. Pending installs run on exit after size, hash, Windows trust, exact signer and product checks. Turn automatic updates off to cancel a pending install.

After an upgrade, quit the new build and use `%LOCALAPPDATA%\Programs\CozyHarness\Previous.lnk` to try the prior version. Reinstall a verified prior package to restore its Start menu entry. Review the login preference afterwards. When the leaf certificate changes, automatic installation stops. Verify the published new signer and checksum independently and install manually.

## Privacy

The app stores preferences, activity cards, dashboard history and browser data under the current user's LocalAppData. Treat those local files as sensitive. Demo uses synthetic sessions. Connected histories and dashboard scans are local. Configuring WSL can start that distribution. The app serves its interface over loopback. A confirmed meeting can send the question and selected context through the chosen tool to its provider. Inspect the preview and the tool's own account and privacy settings first. Local filtering cannot guarantee the removal of every secret. GitHub receives network requests on update checks and downloads. WebView2 is a separately managed Microsoft component.

See [Microsoft](https://privacy.microsoft.com/privacystatement), [GitHub](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement), [Anthropic](https://www.anthropic.com/legal/privacy), [OpenAI](https://openai.com/policies/privacy-policy/) and [Google](https://policies.google.com/privacy) for third-party terms applicable to your configuration.

## Code signing policy

**The GitHub beta is unsigned.** SignPath Foundation has not approved or signed this release. Verify the checksums on the matching [release page](https://github.com/kyuob/cozy-harness/releases/tag/win-v1.2.0-preview.1). See [Privacy](#privacy) for data handling and [Installation and removal](#installation-and-removal) for the system changes.

[kyuob](https://github.com/kyuob) is the repository owner, author and reviewer for outside contributions, including build scripts. The owner controls release publication. No signing account or signing automation is active for this preview. The proposed signing approver is [kyuob](https://github.com/kyuob).

Before enabling signing, require multifactor authentication for repository and signing access, a protected source ref, a verified build origin and manual approval for each signing request. Confirm eligibility under the [SignPath Foundation terms](https://signpath.org/terms) and verify the licenses and origin of all bundled software.

The proposed process signs only the project's desktop executable and assembly, then builds and verifies the archive and separately signs the installer. The bundled Bun helper stays outside the signing request pending review. Preserve third-party signatures and exclude vendor binaries from signing targets. Check the approved certificate, timestamp, product name, version and extracted contents before publishing new hashes. The [example steps](../windows/signpath-steps.yml.example) are inactive.
