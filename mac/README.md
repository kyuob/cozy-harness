# Cozy Harness for Mac

## 한국어

1. Apple Silicon Mac에서 macOS 13 이상을 사용하세요. 기존 버전이 실행 중이면 메뉴 막대에서 먼저 종료합니다.
2. DMG를 열거나 ZIP의 압축을 풀고 `CozyHarness.app`을 응용 프로그램 폴더로 옮겨 엽니다. Bun이나 Xcode를 따로 설치할 필요가 없습니다.
3. **시작하기**를 누르고 **데모만 사용**을 선택해 둘러보세요. 실제 세션을 보려면 Codex, Claude Code, Antigravity / Gemini 중 원하는 항목을 선택합니다. ‘설치 감지’는 실행 파일을 찾았다는 뜻입니다. 로그인이나 잔여 사용량은 확인하지 않습니다.
4. 메뉴 막대를 누르면 작은 화면이 열립니다. 오른쪽 클릭으로 메인 창, 설정, 도구 연결, 테마, 이름표, 말풍선, 소리와 종료 메뉴를 엽니다. 도구 선택 변경은 앱을 종료하고 다시 열 때 적용됩니다.
5. **설정**에서 로그인 시 열기, 메뉴 막대로만 시작, 자동 업데이트를 선택할 수 있습니다. macOS가 승인을 요구하면 시스템 설정에서 허용하세요.

**1.0 또는 베타에서 전환하기** — 기존 앱을 종료하고 1.1로 교체한 뒤 작업공간을 선택하세요. 1.1은 기존 테마와 표시 설정 키를 그대로 쓰며 기존 `~/.cozy-harness/state.json`은 건드리지 않습니다. 도구별 카드로 이전 기록을 자동 복사하지 않습니다. 도구 선택과 로그인 항목을 확인하고 실제 회의 전에는 각 CLI에 직접 로그인하세요.

실행할 때 GitHub에서 새 버전과 변경 내역을 확인합니다. **이 버전 건너뛰기**는 해당 버전만 제외하고 **나중에 알리기**는 다음 실행 때 다시 묻습니다. 메뉴 막대 아이콘을 오른쪽 클릭하고 **업데이트 확인…**을 선택하면 건너뛴 버전도 직접 설치할 수 있습니다.

**업데이트 설치**를 누르면 ZIP과 앱 서명, 공증을 검증하고 앱을 교체한 뒤 다시 엽니다. 자동 업데이트를 켜면 다음 실행부터 자동으로 진행합니다. 회의가 진행 중이면 재시작을 미룹니다.

자동 업데이트에는 쓰기 권한이 있는 응용 프로그램 폴더가 필요합니다. 업데이트가 실패하면 기존 앱을 유지합니다. 디오라마 데이터에 접근하는 토큰은 앱을 열 때마다 새로 만듭니다.

### 대시보드

메인 창에서 **대시보드**를 누르거나 메뉴 막대 아이콘을 오른쪽 클릭해 여세요. ⌘1은 디오라마, ⌘2는 대시보드입니다. 데모만 사용해도 직접 등록한 폴더에서는 실제 지표를 읽습니다.

- **폴더 추가**에서 신뢰하는 작업공간을 선택하세요. 최대 32개까지 등록할 수 있습니다. 폴더를 옮겼으면 다시 선택하세요. 새로고침을 누르거나 대시보드를 열어 두면 5분마다 다시 집계합니다.
- **저장소**는 설치된 Git으로 작업 트리와 로컬 추적 정보를 읽습니다. 원격에서 가져오지 않으므로 마지막 동기화 이후 원격 변경은 모릅니다. 별도 작업 트리와 일부 사용자 설정이 있는 저장소는 제외됩니다. 폴더 수정일은 마지막 코드 변경일과 다를 수 있습니다.
- **서비스**에서 감시 도구가 작성한 JSON 보고서를 직접 연결할 수 있습니다. 30분 넘게 새 보고가 없으면 현재 상태를 미확인으로 표시합니다.
- **활동 기록**에는 최대 31일치 일별 수치가 이 Mac에 저장됩니다. 앱이 실행 중이면 창을 닫아도 등록한 폴더의 하루 기록을 남깁니다. 일부만 읽은 수치는 카드에 표시하고 기록과 기간 비교에서 제외합니다. 점은 기록이 없는 날입니다. **목록에서 제거**는 등록 정보, 보고서 연결과 앱의 추세 기록을 지웁니다. 원본 프로젝트에는 영향을 주지 않습니다.
- **위젯 초기 설정**은 원하는 정보를 더 보고 싶을 때만 사용하세요. 기본 대시보드는 폴더를 고르면 바로 쓸 수 있습니다.
  1. **스킬 저장**을 눌러 위젯 설정 안내가 담긴 폴더를 저장하세요. Finder에서 저장한 폴더가 선택됩니다.
  2. Codex나 Claude Code에서 같은 프로젝트를 열고 저장한 폴더를 첨부하거나 경로를 알려 주세요. **요청문 복사**를 눌러 대화에 붙여 넣고, 원하는 정보와 자료 위치를 덧붙여 보내세요.
  3. 에이전트가 설정을 저장하면 **새로고침**을 누르세요. 메뉴가 **내 위젯**으로 바뀌고 **한눈에 보기**에도 위젯이 나타납니다. 나중에 **위젯 추가 및 변경 방법**을 열어 안내를 다시 볼 수 있습니다.

대시보드는 직접 에이전트를 호출하거나 프로젝트 스크립트를 실행하지 않습니다.

다른 운영체제에서는 [AI 도서관의 프롬프트](https://kyuob.com/blog/#workspace-dashboards)를 자신의 에이전트에게 전달하세요.

### 데이터와 사용량

- ‘데모만 사용’은 실제 세션을 감시하지 않습니다. 연결한 도구의 최근 기록을 읽어 카드로 만들고 `~/.cozy-harness/mac-*.json`에 도구 조합별로 보관합니다. 연결 해제 후에도 이전 카드는 디스크에 남습니다. 화면을 공유할 때는 요청 내용과 파일 경로가 보일 수 있습니다.
- 실제 회의에서는 질문과 첨부 자료, 참여 도구와 예상 호출 수를 먼저 확인하세요. 승인하면 선택한 CLI가 자료를 외부 AI 서비스로 보낼 수 있습니다. 토론에서는 다른 참여자의 답변도 전달됩니다. 개별 CLI의 권한과 계정 정책이 적용되며 구독 한도나 비용에 영향을 줄 수 있습니다.
- 내장 서버는 이 Mac에서만 연결을 받습니다. 로컬 훅은 선택한 도구 이름을 확인하지만 발신자를 인증하지 않습니다. 신뢰하는 Mac에서만 사용하고 브라우저를 여는 링크를 공유하지 마세요. 기존 훅 설정은 자동으로 변경하지 않습니다.

## English

On Apple Silicon with macOS 13 or later, quit the previous version, open the DMG or extract the ZIP, move `CozyHarness.app` to Applications and open it. Bun is bundled. Click **Get started** and choose **Demo only** for a first look. Connect individual tools to watch recent local sessions. Detection checks for executables. Sign in to each CLI yourself before a live meeting.

Click the menu bar item for a compact view. Right-click for the main window, settings, tool selection, themes, nameplates, banter, sound and Quit. New connections take effect on relaunch. Open at login, menu-bar-only startup and automatic updates are optional. Approve the login item in System Settings if prompted.

- Demo-only startup skips real session monitoring. Connected tools keep separate sets of task cards in `~/.cozy-harness/mac-*.json`. Disconnecting leaves earlier cards on disk. Prompts and paths may be visible while sharing your screen.
- Check the prompt, attached context, participants and estimated calls before confirming a live Council run. Your CLIs can send data to external providers, including participants’ responses during discussion. Their permissions, quotas and charges apply.
- A private helper listens on loopback. A per-launch token protects dashboard data. Local hooks check provider selection but do not authenticate the sender. Use a trusted Mac and keep browser launch links private. No hook configuration is installed automatically.
- The app checks GitHub at launch. Review the release notes, skip this version, ask again at next launch or install and reopen. Right-click the menu bar item and choose **Check for Updates…** to revisit a skipped version.
- Enable automatic updates for verified installation and relaunch at startup. A running Council meeting postpones the restart. Keep the app in a writable Applications folder.

**Upgrading from 1.0 or the beta** — Quit the previous app, replace it and select a workspace. Version 1.1 uses the same theme and display preference keys. It leaves `~/.cozy-harness/state.json` in place and starts separate card files for each tool selection. Check your connections and login item after replacing the app.

### Dashboard

Choose **Dashboard** in the main window or right-click the menu bar item. Use ⌘1 for Diorama and ⌘2 for Dashboard. Add up to 32 trusted project folders. Even in demo mode a selected folder shows real local data. Re-select moved folders. Refresh manually or leave Dashboard open for five-minute refreshes. While the app is running, it saves a daily sample for registered folders even with the window closed. Partial counts remain visible on cards and are excluded from new samples and comparisons.

Git uses local tracking information. Linked worktrees and some custom configurations are excluded. Folder modification times can differ from the most recent code change. Connect a monitor report under **Services**. Reports older than 30 minutes are marked stale. The app keeps up to 31 days of numerical history on your Mac. Dots mark missing samples. Forgetting a folder removes the registration, report link and local trends while preserving the project.

**Widget setup** is optional. Choose a folder to use the built-in dashboard.

1. Click **Save skill**. Finder selects the folder containing the setup instructions.
2. Open the same project in Codex or Claude Code and share the saved folder or its path. Click **Copy prompt**, paste it into the chat and add the metric and data source you want to use.
3. Click **Refresh** after your agent saves the settings. The menu changes to **My widgets**. The widgets also appear in **Overview**. Open **How to add or edit widgets** to see the instructions again.

The dashboard runs no project scripts or model calls. On other operating systems use the [AI Library prompt](https://kyuob.com/blog/#workspace-dashboards) with your own agent.

## Build from source

Use an Apple Silicon Mac, a current Xcode toolchain, Bun 1.3.13 and Python 3. Run these commands at the repository root.

```sh
bun install --frozen-lockfile --ignore-scripts
sh scripts/check-all.sh
sh mac/check.sh
open dist/mac-11/build/CozyHarness.app
```

`sh mac/build.sh` builds just the local ad-hoc app. `sh mac/check.sh` also builds, checks the helper with and without a port conflict, starts a demo instance with temporary preferences and exercises the update reader. Use a logged-in Mac session. The optional `--soak` flag adds a three-minute idle memory sample.

The app tries port 4318 or the configured port. If another server owns it, the app listens on a free port. External hooks still target their original port. Quit the other server and relaunch to restore the expected route. For custom HTTP hooks see the [standalone CLI guide](../docs/HOOKS.md).

See [release checks](../docs/RELEASE-1.1.md) for direct distribution.
