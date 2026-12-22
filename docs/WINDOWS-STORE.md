# Cozy Harness for Microsoft Store

[Microsoft Store에서 무료로 설치하기](https://apps.microsoft.com/detail/9n2mkp98wm2x) · [Get Cozy Harness free from the Microsoft Store](https://apps.microsoft.com/detail/9n2mkp98wm2x)

## Privacy

### 개인정보 처리방침

Cozy Harness의 데모는 예시 작업을 표시합니다. 도구를 연결하면 선택한 도구의 최근 요청과 결과를 이 PC에서 읽어 작업 카드로 저장합니다. 대시보드는 지정한 프로젝트의 파일과 Git 정보를 확인합니다. WSL 배포판을 지정하면 해당 배포판을 시작하고 선택한 작업 기록을 읽을 수 있습니다.

설정, 카드, 대시보드 기록과 WebView2 데이터는 현재 Windows 사용자 계정의 앱 데이터에 저장됩니다. GitHub 배포판과 스토어판은 저장 위치가 다릅니다. 연결을 해제해도 기존 카드는 남습니다. 로컬 데이터를 삭제하려면 트레이에서 앱을 종료하고 Windows의 설치된 앱에서 Cozy Harness의 고급 옵션을 열어 초기화하세요. 외부 도구의 기록과 프로젝트 파일은 각 도구와 프로젝트에서 관리합니다.

실제 AI 회의를 승인하면 질문과 선택한 자료가 설치된 도구를 통해 해당 AI 서비스로 전송될 수 있습니다. 전송 전에 내용을 확인하고 비밀 정보는 제외하세요. 각 제공자의 계정 설정, 요금 및 개인정보 처리방침이 적용됩니다. Microsoft Store가 업데이트를 관리합니다.

설정에서 개인정보 처리방침을 열면 브라우저가 GitHub에 접속합니다. 신고 버튼은 이메일 초안을 엽니다. 대화나 파일은 자동으로 첨부되지 않습니다. 개인정보 문의와 부적절한 AI 답변 신고는 개인정보와 프로젝트 기밀을 제외하고 [kyuob@kyuob.com](mailto:kyuob@kyuob.com)으로 보내 주세요.

### English

Demo mode uses sample activity. Connecting tools lets Cozy Harness read selected local histories and save recent prompts and results as cards on this PC. The dashboard reads project files and Git information from folders you choose. Selecting a WSL distribution can start it and read selected histories there.

Settings, cards, dashboard history and WebView2 data stay in the current Windows user's app data. The Store and direct builds use separate profiles. Disconnecting a tool keeps existing cards. To clear local Store data, quit from the tray and use Reset in the app's advanced options in Windows Settings. Original tool histories and project files remain under your control.

Approving a live AI meeting may send questions and selected context through installed tools to their providers. Review the preview and remove secrets first. The providers' account settings, fees and privacy policies apply. Microsoft Store manages updates. Opening this notice contacts GitHub in your browser. The report button opens an email draft without attaching any conversation or files. For privacy requests or inappropriate AI replies, email [kyuob@kyuob.com](mailto:kyuob@kyuob.com) without personal or confidential project data.

See [Microsoft](https://privacy.microsoft.com/privacystatement), [GitHub](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement), [OpenAI](https://openai.com/policies/privacy-policy/), [Anthropic](https://www.anthropic.com/legal/privacy) and [Google](https://policies.google.com/privacy).

## Microsoft Store edition

**Cozy Harness** · Windows 11 x64 · Developer tools · Free

### 한국어

Codex, Claude Code, Antigravity의 작업을 작은 디오라마에서 확인하세요. 데모에는 계정이 필요 없습니다. 실제 AI 회의에는 해당 도구의 설치와 로그인, 인터넷 연결이 필요하며 사용료가 발생할 수 있습니다. Windows 11 x64와 Microsoft Edge WebView2가 필요합니다.

다섯 가지 테마 중 하나를 고르고 에이전트가 어떤 작업을 하고 있는지 살펴보세요. 승인 대기 중인 작업을 찾고, 완료된 결과를 카드로 확인하고, 프로젝트 대시보드에 원하는 위젯을 추가할 수 있습니다. 창을 닫아도 트레이에서 다시 열 수 있습니다.

AI 회의에서는 선택한 도구가 실시간으로 답변을 생성합니다. 전송할 내용을 먼저 확인하세요. AI 답변에는 오류가 있을 수 있습니다. 부적절한 답변은 설정에서 신고할 수 있습니다.

### English

Follow Codex, Claude Code and Antigravity in a miniature workspace. Try the demo without an account. Live meetings require installed and authenticated tools and internet access. Provider charges may apply. Requires Windows 11 x64 and Microsoft Edge WebView2.

Pick one of five themes, spot tasks waiting for approval and review completed work as cards. Add project widgets to your dashboard and reopen the workspace from the system tray.

Live meetings use generative AI. Preview what will be sent before you approve. Replies can contain mistakes. Report inappropriate content from Settings.

## Certification notes

- Choose **Start demo** on a clean installation. No provider credentials are needed. Open Settings to switch themes, open Dashboard, and use the tray icon to open the mini view or quit. Live provider access is optional. Do not send real project data in a test.
- **Restricted capability justification** — Cozy Harness uses `runFullTrust` for its WPF desktop window, system tray, bundled loopback service, user-selected project files and optional WSL integration. It can start installed AI tools for live meetings after user confirmation. The startup task is disabled by default. The Store handles app updates.
- **Live generative AI** — declare this in Partner Center and both listings. Check the report path under Settings and arrange review of incoming reports. Check current [Store policies](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies) before submission.
- Confirm the [public privacy URL](https://github.com/kyuob/cozy-harness/blob/main/docs/WINDOWS-STORE.md#privacy) is available before using it. Use the support address above. Complete the age rating, market selection and publisher declarations in Partner Center.

## Build and release checks

From a clean checkout on Windows x64 with the [pinned toolchain](WINDOWS.md#build-and-verify), Python 3, PowerShell 7, WebView2 and the Windows SDK, run the manual [Store checks](../.github/workflows/windows-store.yml) or run these steps locally.

```powershell
bun install --frozen-lockfile
bun windows/build.ts
bun windows/build.ts --store
bun windows/smoke.ts --store
bun windows/smoke.ts --store --fixtures
./windows/Store/pack.ps1
python windows/Store/verify.py --package windows/out/store/CozyHarness-x64.msix --compare-direct
```

The workflow has read-only repository permissions. Retaining the unsigned candidate for one day is opt-in on main. It never submits or signs the package. Use only a verified Windows build for submission. Mac cross-builds lack native Bun version resources and are for local packaging tests only.

The manifest uses the numeric Windows version with a final zero. A preview suffix does not increase it. Increment one of the first three components before the next submission. Check all three identity values against [Partner Center](https://learn.microsoft.com/en-us/windows/apps/publish/view-app-identity-details). Forks must replace the publisher, identity, contact details, policy links and matching checks.

Before release, test a registered package on Windows 11 x64 with a standard user. Confirm the demo, WebView2, tray, sign-in preference, provider and WSL selections, separate profiles, updates, reset and removal. Capture real Korean and English screenshots using synthetic data. Check the [submission checklist](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist). Obtain separate approval before submitting to Microsoft or publishing.

## Windows 11 visual checks

1. Run Store checks on main with one-day retention. Copy its numeric run ID and the SHA-256 of the MSIX printed by the job.
2. At the same commit, dispatch [Windows 11 visual checks](../.github/workflows/windows-visual.yml) with those two values. Use only the disposable GitHub-hosted Windows 11 ARM runner. It first launches the unpacked x64 executables. A separate QA host loads the packaged WPF shell for the interactive tests. It uses a synthetic project and never submits the meeting form.
3. Compare the candidate and driver commits. Check the OS, display, WebView2 and language lines. Select only opaque 1920 × 1080 frames marked `by WGC` for full-window review. A small display may produce individual WPF or WebView2 surfaces instead. Keep those and the mini view for diagnostics.
4. Download the one-day demo artifact and inspect both languages for clipping, personal data and accurate labels. Follow the [desktop screenshot requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/screenshots-and-images). Keep the images out of Git.

This test covers x64 execution under emulation and sample UI rendering. It does not register the package, exercise real providers or replace the standard-user and display scaling checks on Windows 11 x64.
