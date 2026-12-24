# Cozy Harness

![Cozy Harness — Sunlit Atrium Buffet 2.5D diorama](docs/banner.jpg)

[English](#english) · [한국어](#한국어) · [Windows, Mac and Linux downloads](https://kyuob.com/tools/cozy-harness/)

## English

Cozy Harness is an open-source **2.5D miniature diorama AI agent harness** that turns live coding agent sessions (Claude Code, Codex CLI, Antigravity CLI, or custom HTTP hooks) into bustling miniature worlds staffed by cute animal specialists.

### Mac app

**[Download Cozy Harness 1.1.4 for Mac](https://github.com/kyuob/cozy-harness/releases/download/v1.1.4/CozyHarness-1.1.4-arm64.zip)** · Apple Silicon · macOS 13 or later · [Release notes and checksums](https://github.com/kyuob/cozy-harness/releases/tag/v1.1.4)

Unzip the download and move `CozyHarness.app` to Applications. Open it and choose Demo only or connect your local tools. The runtime is included. See the [Mac guide](mac/README.md) for the menu bar, privacy and updates.

Switch between Diorama and Dashboard with ⌘1 and ⌘2. Choose a project folder to review tasks, repositories, services, history and custom widgets. Start with **Widget setup**. After you add widgets and refresh, the menu becomes **My widgets**.

### Windows app

**[Get Cozy Harness free from the Microsoft Store](https://apps.microsoft.com/detail/9n2mkp98wm2x)** · Windows 11 x64 · Microsoft Edge WebView2 · [Store privacy notice](docs/WINDOWS-STORE.md#privacy)

Cozy Harness **1.2.1.0** for Windows is now available in the Microsoft Store. The dashboard keeps daily records for registered folders while the app runs in the system tray, even with the window closed.

Choose **Start demo** to explore without connecting an AI account. Press **Ctrl+1** for the diorama or **Ctrl+2** for the dashboard. The Microsoft Store handles updates. The Store app and the GitHub beta keep separate settings and activity histories.

For testing, the [unsigned GitHub beta 1.2.0-preview.1](https://github.com/kyuob/cozy-harness/releases/tag/win-v1.2.0-preview.1) is still available as a Setup EXE or ZIP with SHA-256 checksums. See the [Windows guide](docs/WINDOWS.md) and [code signing policy](docs/WINDOWS.md#code-signing-policy).

### Linux app

**[Download Cozy Harness 1.0.0 for Ubuntu 24.04 x86-64 (DEB)](https://github.com/kyuob/cozy-harness/releases/download/linux-v1.0.0/cozy-harness-desktop-amd64.deb)** · [Linux guide](docs/LINUX.md) · [AppImage and checksums](https://github.com/kyuob/cozy-harness/releases/tag/linux-v1.0.0)

Open **Cozy Harness** to try the demo. Press **Ctrl+1** for the diorama or **Ctrl+2** to add a project to the dashboard. Choose which tools to connect in Settings. The app includes Bun. The AppImage needs system libraries and may need a dedicated AppArmor profile.

On other operating systems you can give your own agent the [AI Library prompt](https://kyuob.com/blog/#workspace-dashboards) to create a dashboard.

### Dashboard examples

In this Mac example, the team has finished 36 of 42 goals, up 8 in a week. Two repositories have changes and one commit is waiting to be pushed. All screenshots use sample folders and data.

![Mac overview with project counts, Git changes and seven days of history](docs/dashboard/mac-overview-en.png)

<details>
<summary>Mac · My widgets</summary>

Track project-specific targets, such as finishing 14 screens or keeping broken links at zero.

![Mac widgets showing targets for screens, translations, tests and links](docs/dashboard/mac-widgets-en.png)

</details>

<details>
<summary>Windows · Overview and My widgets</summary>

![Windows dashboard with active assignments, completed goals and service status](docs/dashboard/windows-overview-en.png)

![Windows widgets comparing six project metrics with their targets](docs/dashboard/windows-widgets-en.png)

</details>

<details>
<summary>Linux · Ubuntu dashboard</summary>

![Linux dashboard with goal counts, a modified repository, services and a review widget](docs/dashboard/linux-overview-en.png)

</details>

### Standalone diorama CLI

Requires [Bun](https://bun.sh/) `>= 1.2` and a browser with WebGL enabled.

**Install from npm** [![Latest version of cozy-harness on npm](https://img.shields.io/npm/v/cozy-harness/latest)](https://www.npmjs.com/package/cozy-harness)

```sh
bun add -g cozy-harness      # or: npm i -g cozy-harness  (Bun must still be installed)
cozy-harness setup           # connect Claude Code / Codex / Antigravity hooks
cozy-harness                 # start the diorama
```

Just trying it? `bunx cozy-harness` runs it without installing. For hooks, use the global install above so the hook path stays the same.

**From source:**

```sh
bun install
bun run dev
```

Open [http://127.0.0.1:4318](http://127.0.0.1:4318) by default. For a different port, run `PORT=4320 cozy-harness setup` (source checkout: `PORT=4320 bun run setup`), then start the diorama normally and open `http://127.0.0.1:4320`. Setup remembers the port for the diorama, installed hooks, and doctor. An explicit `COZY_HARNESS_URL` still overrides the hook destination.

- **Completion evidence:** Send task-scoped test/build results and inspect them on a completion card. `cozy-harness doctor --probe` checks sender delivery. [Examples](docs/HOOKS.md#task-verification-on-a-completion-card)
- **One-command hook setup & diagnostics:** run `bun run setup` (supports `--dry-run`, `--claude`, `--codex`, `--antigravity`) and `bun run doctor` to verify transcript sources, hooks, and server health.
- **Keyboard shortcuts** — `T` theme · `L` nameplates · `B` banter · `Shift+B` task board · `1`/`2` Live/Demo · `0` overview · `?` help · `Esc` close.

- **Council** — Try a demo or review the files, context and expected number of calls before starting a live discussion. Selected CLIs can send content to providers and consume your allowance.

- **Live** (default): only your real agent sessions, from local transcripts and HTTP hooks ([Hook setup](docs/HOOKS.md)). A quiet room means no agent is working.
- **Demo**: simulated staff only — for a first look, screenshots or testing a theme.

### Other ways to run

- **Standalone binary:** `bun run compile` writes `dist/cozy-harness-<os>-<arch>/` — a `cozy-harness` executable (Bun runtime included, no install needed) with `public/` and `themes/` beside it. `cozy-harness setup` points hooks at that executable.
- **Mac source build** — `sh mac/build.sh` creates an ad-hoc build at `dist/mac-11/build/CozyHarness.app`. Keep this local build separate from the signed download.

![Cozy Harness menu bar popover](docs/overlay-menubar.jpg)

### Five built-in Living Diorama theme packs

Switch themes live from the theme menu to swap the entire **Living Diorama** — handcrafted artwork, animated animal specialists, rising steam wisps, and central hub deliverables — without editing code. Supports up to **15 concurrent agent workstations** (12 department stations + 3 central hub stations) per theme.

- **Sunlit Atrium Buffet** (default) — shown in the top banner above

#### Co-Working Loft
![Cozy Harness — Co-Working Loft 2.5D diorama](docs/theme-coworking.jpg)

#### Skyport Terminal
![Cozy Harness — Skyport Terminal 2.5D diorama](docs/theme-airport.jpg)

#### Creative Studio HQ
![Cozy Harness — Creative Studio HQ 2.5D diorama](docs/theme-studio.jpg)

#### Botanical Library
![Cozy Harness — Botanical Library 2.5D diorama](docs/theme-library.jpg)

### Orders → Active Work → Central Hub Deliverables

1. Queue a task in **Orders** and copy its prompt to your coding agent.
2. Watch staff work at their stations as tools run — each one plays a small 4-frame animation that speeds up while working and settles when idle.
3. Click any completed deliverable in the central hub (or in **Served**) to inspect its **Evidence Card**: Git branch, sample of changed files from a read-only check at completion, and a VS Code link to the session's working directory.

Choose **Accept** to acknowledge the result, **Follow-up** to queue a follow-up ticket, or **Dismiss** to clear it and record the dismissal.

### Arrange your staff

- **Drag** any character to a new spot on the floor. Positions are saved per theme in `~/.cozy-harness/state.json`.
- Reset one character with **↺ Reset Position** in its inspector card, or every character in the current theme with **↺ Reset character positions** at the bottom of the theme menu.
- When a theme's artwork or anchors change, positions saved for the old version are ignored automatically, so nobody ends up standing on a table.

### Create a custom theme pack

The quickest start is to copy an existing pack and swap the art:

```bash
bun run theme:new my-cafe --from library   # copy a pack (drops floor/collider data tied to the old stage)
# put my-cafe_bg.png and my-cafe_<species>_2x2.png (optional my-cafe_<species>_<state>_2x2.png) in _inbox/
bun run theme:ingest                       # stage -> 2720x1530 webp, sheets -> 512x512 webp, theme.json wired
bun run theme:preview my-cafe --grid       # writes _preview/my-cafe.png with characters, floor and colliders drawn
bun run theme:validate
```

`theme:ingest` and `theme:preview` are Python scripts and need `pip install pillow numpy`.

Or use [themes/buffet/theme.json](themes/buffet/theme.json) as a template for `themes/<id>/theme.json` by hand:

- Set `schemaVersion` to `1`, `stage.mode` to `"living"` (recommended: handcrafted artwork with seated cast + live workstation FX) or `"sprites"`, and match `id` to the folder name.
- Provide `stage/bg.webp` (16:9 diorama), 2×2 character sheets in `sheets/<species>_2x2.webp` wired through `spriteSheets`, and map `zones.*.anchors` + `hubSlots` + `CREDITS.md`. Place every anchor where the character's feet touch open floor.
- Optional: `spriteSheets.<species>.states.<state>` (e.g. `thinking`, `requires_action`) swaps in a dedicated sheet for that state. `walkable` floor polygons and `colliders` (draw furniture down to its legs) make dragged characters snap onto open floor.
- For `"sprites"` mode only: also provide `cast/*.webp`, `deliverables/*.webp`, and optional `occluders` (`stage/fg/*.webp`), `hubDepthY`, `colliders`, and `walkGraph`.
- Validate with `bun run theme:validate` and inspect anchors/zones live at `http://127.0.0.1:4318/?debug=stage`.

See [CONTRIBUTING.md](CONTRIBUTING.md) for details.

### Local Privacy & Security Notice

- The standalone CLI listens on `127.0.0.1` by default. Its diorama and hook endpoint have no authentication. The Mac app checks a per-launch token for diorama data and accepts local hooks from connected providers without a token. Only use it on a trusted Mac.
- The server reads recent transcripts for connected providers, including `~/.claude/projects`, `~/.codex/sessions` and Antigravity session folders. The app keeps cards in `~/.cozy-harness/mac-*.json` for each tool selection. Demo-only startup skips live transcript monitoring.
- The CLI stores up to 50 queued orders and 50 unacknowledged deliverables in `~/.cozy-harness/state.json` (mode `0600`, configurable with `COZY_HARNESS_STATE_PATH`).
- Evidence cards run read-only Git commands in the session's working directory with `--no-optional-locks` and `-c core.fsmonitor=false`.

Released under the [MIT License](LICENSE).

---

## 한국어

Cozy Harness는 Claude Code, Codex CLI, Antigravity CLI 등 AI 코딩 에이전트의 실시간 작업을 귀여운 동물 스태프가 일하는 **2.5D 미니어처 디오라마**로 시각화하는 오픈소스 AI 에이전트 하네스입니다.

### Mac 앱

**[Cozy Harness 1.1.4 Mac 앱 다운로드](https://github.com/kyuob/cozy-harness/releases/download/v1.1.4/CozyHarness-1.1.4-arm64.zip)** · Apple Silicon · macOS 13 이상 · [릴리스 노트와 체크섬](https://github.com/kyuob/cozy-harness/releases/tag/v1.1.4)

압축을 풀고 `CozyHarness.app`을 응용 프로그램 폴더로 옮겨 실행하세요. 첫 화면에서 데모로 둘러보거나 사용할 도구만 연결하면 됩니다. Bun은 앱에 들어 있습니다. [Mac 사용 안내](mac/README.md)에서 메뉴 막대와 기록 보관, 업데이트 방법을 확인할 수 있습니다.

⌘1로 디오라마, ⌘2로 대시보드를 엽니다. 프로젝트 폴더를 선택하면 작업, 저장소, 서비스, 기간별 기록을 볼 수 있습니다. **위젯 초기 설정**을 따라 위젯을 추가하고 새로고침하면 메뉴가 **내 위젯**으로 바뀝니다.

### Windows 앱

**[Microsoft Store에서 무료로 설치하기](https://apps.microsoft.com/detail/9n2mkp98wm2x)** · Windows 11 x64 · Microsoft Edge WebView2 · [스토어판 개인정보 처리방침](docs/WINDOWS-STORE.md#privacy)

Windows용 Cozy Harness **1.2.1.0**이 Microsoft Store에 정식 출시됐습니다. 창을 닫아도 앱이 시스템 트레이에서 실행 중이면 대시보드에 등록한 폴더의 활동을 매일 기록합니다.

**데모로 시작**을 누르면 AI 계정을 연결하지 않고도 둘러볼 수 있습니다. **Ctrl+1**로 디오라마를, **Ctrl+2**로 대시보드를 엽니다. Microsoft Store에서 업데이트를 관리합니다. 스토어판과 GitHub 베타판은 설정과 작업 기록을 따로 저장합니다.

테스트용 [GitHub 베타 1.2.0-preview.1](https://github.com/kyuob/cozy-harness/releases/tag/win-v1.2.0-preview.1)에는 **코드 서명이 없습니다.** 설치용 EXE, ZIP과 SHA-256 체크섬을 제공합니다. [Windows 사용 안내](docs/WINDOWS.md)와 [코드 서명 정책](docs/WINDOWS.md#code-signing-policy)을 먼저 확인하세요.

### Linux 앱

**[Ubuntu 24.04 x86-64용 Cozy Harness 1.0.0 다운로드(DEB)](https://github.com/kyuob/cozy-harness/releases/download/linux-v1.0.0/cozy-harness-desktop-amd64.deb)** · [Linux 설치 안내](docs/LINUX.md) · [AppImage와 체크섬](https://github.com/kyuob/cozy-harness/releases/tag/linux-v1.0.0)

**코지 하네스**를 열면 데모로 시작합니다. **Ctrl+1**로 디오라마를 열고 **Ctrl+2**로 대시보드에 프로젝트를 추가하세요. 설정에서 연결할 도구를 선택할 수 있습니다. Bun은 앱에 포함됩니다. AppImage는 시스템 라이브러리가 필요하며 환경에 따라 별도의 AppArmor 프로필을 설정해야 합니다.

다른 운영체제에서 대시보드가 필요하면 [AI 도서관의 프롬프트](https://kyuob.com/blog/#workspace-dashboards)를 자신의 에이전트에게 전달하세요.

### 대시보드 예시

아래 Mac 화면에서는 목표 42개 중 36개를 완료했어요. 일주일 전보다 8개 늘었고, 변경된 저장소는 2개, 아직 푸시하지 않은 커밋은 1개입니다. 모든 화면은 예시 폴더와 데이터로 구성했습니다.

![프로젝트 수와 Git 변경 사항, 7일간의 기록을 보여 주는 Mac 한눈에 보기](docs/dashboard/mac-overview-ko.png)

<details>
<summary>Mac · 내 위젯</summary>

화면 14개 완성, 깨진 링크 0개처럼 프로젝트에 맞는 목표를 정하고 현재 수치와 비교할 수 있어요.

![화면, 번역, 테스트, 링크 점검 결과와 목표를 보여 주는 Mac 내 위젯](docs/dashboard/mac-widgets-ko.png)

</details>

<details>
<summary>Windows · 한눈에 보기와 내 위젯</summary>

![진행 중인 작업과 완료한 목표, 서비스 상태를 보여 주는 Windows 대시보드](docs/dashboard/windows-overview-ko.png)

![여섯 가지 프로젝트 지표를 목표와 비교하는 Windows 내 위젯](docs/dashboard/windows-widgets-ko.png)

</details>

<details>
<summary>Linux · Ubuntu 대시보드</summary>

![완료한 목표와 변경된 저장소, 서비스 상태, 검토 건수를 보여 주는 Linux 대시보드](docs/dashboard/linux-overview-ko.png)

</details>

### 독립 실행 디오라마 CLI

[Bun](https://bun.sh/) `1.2` 이상과 WebGL이 되는 브라우저가 필요합니다.

**npm으로 설치** [![cozy-harness npm 최신 버전](https://img.shields.io/npm/v/cozy-harness/latest)](https://www.npmjs.com/package/cozy-harness)

```sh
bun add -g cozy-harness      # 또는 npm i -g cozy-harness (Bun은 설치돼 있어야 합니다)
cozy-harness setup           # Claude Code / Codex / Antigravity 훅 연결
cozy-harness                 # 디오라마 실행
```

한번 써보기만 하려면 `bunx cozy-harness`로 설치 없이 실행할 수 있습니다. 훅을 연결할 때는 경로가 바뀌지 않도록 위의 전역 설치를 쓰세요.

**소스에서 실행:**

```sh
bun install
bun run dev
```

브라우저에서 [http://127.0.0.1:4318](http://127.0.0.1:4318)을 여세요.

- **다른 포트로 실행:** `PORT=4320 cozy-harness setup`(소스 설치는 `PORT=4320 bun run setup`)을 한 번 실행하면 서버·훅·doctor가 해당 포트를 사용합니다. 서버 실행 후 `http://127.0.0.1:4320`을 여세요.
- **완료 카드 검증:** 작업별 테스트·빌드 결과를 카드에서 확인합니다. `cozy-harness doctor --probe`로 훅 송신기에서 디오라마까지의 전달도 확인할 수 있습니다. [사용 예시](docs/HOOKS.md#task-verification-on-a-completion-card)
- **훅 자동 연결 & 진단:** `bun run setup`(`--dry-run` 지원)으로 Claude/Codex/Antigravity 훅을 안전하게 자동 병합하고, `bun run doctor`로 연결 상태를 점검할 수 있습니다.
- **키보드 단축키** — `T` 테마 · `L` 이름표 · `B` 말풍선 · `Shift+B` 주문표 · `1`/`2` Live/Demo · `0` 전체 시점 · `?` 도움말 · `Esc` 닫기.
- **회의** — 데모를 먼저 사용해 보세요. 실제 회의를 시작하기 전에 파일 목록과 참고 자료, 예상 호출 횟수를 확인할 수 있습니다. 선택한 CLI가 외부 서비스로 내용을 보내며 계정 사용량이 차감될 수 있습니다.

- **Live**(기본값): 로컬 세션 로그와 HTTP 훅에서 받은 실제 에이전트만 표시 ([훅 설정 가이드](docs/HOOKS.md)). 무대가 조용하면 일하는 에이전트가 없다는 뜻입니다.
- **Demo**: 가짜 직원만 표시 — 처음 구경하거나 스크린샷·테마 확인용

### 다른 실행 방법

- **단일 실행 파일:** `bun run compile`이 `dist/cozy-harness-<os>-<arch>/`에 `cozy-harness` 실행 파일(Bun 포함, 설치 불필요)과 옆에 `public/`·`themes/` 폴더를 만듭니다. `cozy-harness setup`은 훅을 이 실행 파일로 연결합니다.
- **Mac 소스 빌드** — `sh mac/build.sh`로 만든 `dist/mac-11/build/CozyHarness.app`은 로컬 개발용 임시 서명본입니다. 배포용 ZIP과 구분해 보관하세요.

![맥 상단바 팝오버](docs/overlay-menubar.jpg)

### 기본 제공 리빙 디오라마 테마 팩 5종

코드 수정 없이 테마 메뉴에서 즉시 전환할 수 있으며, **리빙 디오라마**(애니메이션 동물 스태프·김·중앙 완료 결과물)가 통째로 바뀝니다. 테마당 최대 **15개 에이전트 워크스테이션 슬롯**(부서 12자리 + 중앙 허브 3자리)을 지원합니다.

- **선릿 아트리움 뷔페**(기본값) — 상단 대표 배너 참고

#### 오픈 공용 오피스 (Co-Working Loft)
![Cozy Harness — 오픈 공용 오피스 2.5D 디오라마](docs/theme-coworking.jpg)

#### 스카이포트 공항 (Skyport Terminal)
![Cozy Harness — 스카이포트 공항 2.5D 디오라마](docs/theme-airport.jpg)

#### 크리에이티브 회사 (Creative Studio HQ)
![Cozy Harness — 크리에이티브 회사 2.5D 디오라마](docs/theme-studio.jpg)

#### 보태니컬 도서관 (Botanical Library)
![Cozy Harness — 보태니컬 도서관 2.5D 디오라마](docs/theme-library.jpg)

### 주문 → 진행 중 → 중앙 허브 완료 결과물

1. **주문** 탭에서 작업을 등록하고 프롬프트를 복사해 코딩 에이전트에 전달합니다.
2. **진행중** 탭과 디오라마에서 에이전트 활동을 확인합니다. 스태프는 자기 자리에서 4프레임 동작을 하며, 작업 중에는 빨라지고 대기 중에는 멈춥니다.
3. 중앙 허브나 **완료** 탭에서 결과물을 클릭하면 **작업 근거 카드**(읽기 전용 Git 브랜치·변경 파일 일부·VS Code 작업 폴더 열기 링크)가 표시됩니다.

**수락**으로 확인을 마치거나 **후속 주문**으로 새 작업을 등록하고, **무시**로 정리할 수 있습니다.

### 스태프 위치 옮기기

- 캐릭터를 **드래그**해 바닥의 원하는 자리로 옮길 수 있습니다. 위치는 테마별로 `~/.cozy-harness/state.json`에 저장됩니다.
- 한 명만 되돌리려면 캐릭터 정보 카드의 **↺ 기본 위치로 복원**을, 현재 테마 전체를 되돌리려면 테마 메뉴 맨 아래 **↺ 이 테마 캐릭터 위치 초기화**를 누릅니다.
- 테마의 그림이나 기본 위치가 바뀌면 예전 버전에서 저장한 위치는 자동으로 무시됩니다. 그래서 캐릭터가 테이블 위에 올라가 있는 일이 생기지 않습니다.

### 새 테마 팩 만들기

기존 테마를 복사해 그림만 바꾸는 것이 가장 빠릅니다.

```bash
bun run theme:new my-cafe --from library   # 테마 복사 (예전 무대에 맞춘 바닥·충돌 데이터는 지움)
# _inbox/에 my-cafe_bg.png, my-cafe_<종>_2x2.png (선택: my-cafe_<종>_<상태>_2x2.png) 넣기
bun run theme:ingest                       # 무대 2720x1530 webp, 시트 512x512 webp 변환 + theme.json 연결
bun run theme:preview my-cafe --grid       # _preview/my-cafe.png에 캐릭터·바닥·충돌 영역을 그려 줌
bun run theme:validate
```

`theme:ingest`와 `theme:preview`는 파이썬 스크립트라 `pip install pillow numpy`가 필요합니다.

직접 만들 때는 [themes/buffet/theme.json](themes/buffet/theme.json)을 참고해 `themes/<id>/theme.json`을 구성하세요.

- `schemaVersion: 1`, `stage.mode: "living"`, 폴더명과 동일한 `id`, 무대(`stage/bg.webp`), 2×2 캐릭터 시트(`sheets/<종>_2x2.webp`, `spriteSheets`로 연결), `zones.*.anchors`, `hubSlots`, 출처 파일(`CREDITS.md`)을 준비합니다. 앵커는 캐릭터 발이 빈 바닥에 닿는 자리에 둡니다. (`sprites` 모드일 때만 `cast`, `deliverables`, `occluders`, `walkGraph` 필요)
- 선택: `spriteSheets.<종>.states.<상태>`(예: `thinking`, `requires_action`)를 넣으면 그 상태일 때 전용 시트로 바뀝니다. `walkable` 바닥 폴리곤과 `colliders`(가구는 다리까지 포함)를 넣으면 드래그한 캐릭터가 빈 바닥으로 맞춰집니다.
- `bun run theme:validate`로 검증하고 `http://127.0.0.1:4318/?debug=stage`에서 통로와 깊이선을 눈으로 확인할 수 있습니다.

### 로컬 개인정보 보호 및 보안 안내

- 독립 실행 CLI는 기본적으로 `127.0.0.1`에 연결되며 디오라마와 HTTP 훅에 인증이 없습니다. Mac 앱은 실행할 때마다 디오라마 데이터 접근용 토큰을 새로 만듭니다. 선택한 도구에서 보내는 로컬 훅은 토큰 없이 받으므로 신뢰하는 Mac에서 사용하세요.
- 연결한 도구의 최근 세션 기록을 읽습니다. Mac 앱은 도구 조합별로 `~/.cozy-harness/mac-*.json`에 카드를 보관합니다. 시작할 때 ‘데모만 사용’을 선택하면 실제 세션 기록을 읽지 않습니다.
- CLI는 대기 중인 주문과 미확인 결과물을 최대 50개씩 `~/.cozy-harness/state.json`에 저장합니다. 파일 권한은 `0600`이며 `COZY_HARNESS_STATE_PATH`로 위치를 바꿀 수 있습니다.
- 완료 시 작업 디렉터리에서 `--no-optional-locks`와 `-c core.fsmonitor=false` 옵션으로 읽기 전용 Git 명령만 실행합니다.

[MIT 라이선스](LICENSE)로 배포합니다.
