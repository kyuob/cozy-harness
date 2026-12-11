# Cozy Harness

![Cozy Harness — Sunlit Atrium Buffet 2.5D diorama](docs/banner.jpg)

[English](#english) · [한국어](#한국어)

## English

Cozy Harness is an open-source **2.5D miniature diorama AI agent harness** that turns live coding agent sessions (Claude Code, Codex CLI, Antigravity CLI, or custom HTTP hooks) into bustling miniature worlds staffed by cute animal specialists.

### Quickstart

Requires [Bun](https://bun.sh/) `>= 1.2` and a browser with WebGL enabled.

**From npm** ([cozy-harness](https://www.npmjs.com/package/cozy-harness)):

```sh
bun add -g cozy-harness      # or: npm i -g cozy-harness  (Bun must still be installed)
cozy-harness setup           # connect Claude Code / Codex / Antigravity hooks
cozy-harness                 # start the dashboard
```

Just trying it? `bunx cozy-harness` runs it without installing. For hooks, use the global install above so the hook path stays the same.

**From source:**

```sh
bun install
bun run dev
```

Open [http://127.0.0.1:4318](http://127.0.0.1:4318) by default. For a different port, run `PORT=4320 cozy-harness setup` (source checkout: `PORT=4320 bun run setup`), then start the dashboard normally and open `http://127.0.0.1:4320`. Setup remembers the port for the dashboard, installed hooks, and doctor. An explicit `COZY_HARNESS_URL` still overrides the hook destination.

- **Completion evidence:** Send task-scoped test/build results and inspect them on a completion card. `cozy-harness doctor --probe` checks sender delivery. [Examples](docs/HOOKS.md#task-verification-on-a-completion-card)
- **One-command hook setup & diagnostics:** run `bun run setup` (supports `--dry-run`, `--claude`, `--codex`, `--antigravity`) and `bun run doctor` to verify transcript sources, hooks, and server health.
- **Keyboard shortcuts:** `T` cycle theme · `L` toggle nameplates · `B` toggle task board · `W` toggle workspace · `1`/`2` Live/Demo · `0` overview camera · `?` shortcuts help · `Esc` close.

- **Workspace panel:** Open 🗂️ or press `W` to inspect the projects your live sessions work in (agents, skills, rule files, TODOs, hooks; non-Git folders too). In the browser, `?workspace=1` opens the panel on load.

- **Live** (default): only your real agent sessions, from local transcripts and HTTP hooks ([Hook setup](docs/HOOKS.md)). A quiet room means no agent is working.
- **Demo**: simulated staff only — for a first look, screenshots or testing a theme.

### Other ways to run

- **Standalone binary:** `bun run compile` writes `dist/cozy-harness-<os>-<arch>/` — a `cozy-harness` executable (Bun runtime included, no install needed) with `public/` and `themes/` beside it. `cozy-harness setup` points hooks at that executable.
- **macOS menu bar (beta):** `sh mac/build.sh` builds `dist/CozyHarness.app`. The menu bar always shows `❓ waiting  🍳 working  ✅ done`; click it for the diorama in a popover, use the upper-left 📋 button for the task board. Right-click to switch to a short working-only title, or for theme, nameplates, sound, "Open in Browser" and "Quit". It starts its own server if nothing is running on the configured port (default 4318) and stops it on quit. The app is ad-hoc signed for local use, not notarized. See [mac/README.md](mac/README.md).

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

- The server binds to `127.0.0.1` by default. The dashboard and HTTP hook endpoint are unauthenticated.
- The server reads recent local JSONL transcripts from `~/.claude/projects` (Claude Code), `~/.codex/sessions` (Codex CLI), and `~/.gemini/antigravity-cli/brain` (Antigravity CLI).
- Up to 50 queued orders and 50 unacknowledged live deliverables persist across restarts at `~/.cozy-harness/state.json` (`0600` permissions; override with `COZY_HARNESS_STATE_PATH`).
- Evidence cards run read-only Git commands in the session's working directory with `--no-optional-locks` and `-c core.fsmonitor=false`.

Released under the [MIT License](LICENSE).

---

## 한국어

Cozy Harness는 Claude Code, Codex CLI, Antigravity CLI 등 AI 코딩 에이전트의 실시간 작업을 귀여운 동물 스태프가 일하는 **2.5D 미니어처 디오라마**로 시각화하는 오픈소스 AI 에이전트 하네스입니다.

### 빠른 시작

[Bun](https://bun.sh/) `1.2` 이상과 WebGL이 되는 브라우저가 필요합니다.

**npm으로 설치** ([cozy-harness](https://www.npmjs.com/package/cozy-harness)):

```sh
bun add -g cozy-harness      # 또는 npm i -g cozy-harness (Bun은 설치돼 있어야 합니다)
cozy-harness setup           # Claude Code / Codex / Antigravity 훅 연결
cozy-harness                 # 대시보드 실행
```

한번 써보기만 하려면 `bunx cozy-harness`로 설치 없이 실행할 수 있습니다. 훅을 연결할 때는 경로가 바뀌지 않도록 위의 전역 설치를 쓰세요.

**소스에서 실행:**

```sh
bun install
bun run dev
```

브라우저에서 [http://127.0.0.1:4318](http://127.0.0.1:4318)을 여세요.

- **다른 포트로 실행:** `PORT=4320 cozy-harness setup`(소스 설치는 `PORT=4320 bun run setup`)을 한 번 실행하면 서버·훅·doctor가 해당 포트를 사용합니다. 서버 실행 후 `http://127.0.0.1:4320`을 여세요.
- **완료 카드 검증:** 작업별 테스트·빌드 결과를 카드에서 확인합니다. `cozy-harness doctor --probe`로 훅 송신기에서 대시보드까지의 전달도 확인할 수 있습니다. [사용 예시](docs/HOOKS.md#task-verification-on-a-completion-card)
- **훅 자동 연결 & 진단:** `bun run setup`(`--dry-run` 지원)으로 Claude/Codex/Antigravity 훅을 안전하게 자동 병합하고, `bun run doctor`로 연결 상태를 점검할 수 있습니다.
- **키보드 단축키:** `T` 테마 전환 · `L` 이름표 · `B` 주문표 · `W` 워크스페이스 · `1`/`2` Live/Demo 전환 · `0` 전체 시점 · `?` 단축키 도움말 · `Esc` 닫기.
- **워크스페이스 패널:** 🗂️ 또는 `W`로 실제 세션이 작업 중인 프로젝트의 에이전트·스킬·규칙 파일·할 일·훅을 봅니다(git이 아닌 폴더도 됩니다). 브라우저에서는 `?workspace=1`로 바로 열 수 있습니다.

- **Live**(기본값): 로컬 세션 로그와 HTTP 훅에서 받은 실제 에이전트만 표시 ([훅 설정 가이드](docs/HOOKS.md)). 무대가 조용하면 일하는 에이전트가 없다는 뜻입니다.
- **Demo**: 가짜 직원만 표시 — 처음 구경하거나 스크린샷·테마 확인용

### 다른 실행 방법

- **단일 실행 파일:** `bun run compile`이 `dist/cozy-harness-<os>-<arch>/`에 `cozy-harness` 실행 파일(Bun 포함, 설치 불필요)과 옆에 `public/`·`themes/` 폴더를 만듭니다. `cozy-harness setup`은 훅을 이 실행 파일로 연결합니다.
- **맥 상단바 (베타):** `sh mac/build.sh`로 `dist/CozyHarness.app`을 만듭니다. 상단바에 `❓ 대기  🍳 진행 중  ✅ 완료` 개수가 항상 보이고, 누르면 디오라마가 열립니다. 왼쪽 위 📋 버튼으로 주문표를 열고 닫습니다. 오른쪽 클릭하면 상단바 표시(전체 / 진행 중만)·테마·이름표·소리 설정과 "브라우저로 열기"·"종료"가 나옵니다. 설정한 포트(기본 4318)에 서버가 없으면 직접 띄우고 종료할 때 함께 끕니다. 로컬용 임시 서명이며 공증은 하지 않았습니다. 자세한 내용은 [mac/README.md](mac/README.md).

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

- 서버는 기본적으로 `127.0.0.1`에서만 연결을 받습니다(대시보드·HTTP 훅 인증 없음).
- `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/brain`의 최근 로컬 JSONL 세션 로그를 읽습니다.
- 대기 중인 주문과 실제 미확인 결과물을 최대 50개씩 `~/.cozy-harness/state.json`(`0600` 권한, `COZY_HARNESS_STATE_PATH`로 변경 가능)에 저장합니다.
- 완료 시 작업 디렉터리에서 `--no-optional-locks`와 `-c core.fsmonitor=false` 옵션으로 읽기 전용 Git 명령만 실행합니다.

[MIT 라이선스](LICENSE)로 배포합니다.
