# Cozy Harness

![Cozy Harness — Sunlit Atrium Buffet 2.5D diorama](docs/banner.jpg)

[English](#english) · [한국어](#한국어)

## English

Cozy Harness is an open-source **2.5D miniature diorama AI agent harness** that turns live coding agent sessions (Claude Code, Codex CLI, Antigravity CLI, or custom HTTP hooks) into bustling miniature worlds staffed by cute animal specialists.

### Quickstart

Requires [Bun](https://bun.sh/) `>= 1.2` and a browser with WebGL enabled.

```sh
bun install
bun run dev
```

Open [http://127.0.0.1:4318](http://127.0.0.1:4318) (set `PORT=4320 bun run dev` if port `4318` is in use).

- **One-command hook setup & diagnostics:** run `bun run setup` (supports `--dry-run`, `--claude`, `--codex`, `--antigravity`) and `bun run doctor` to verify transcript sources, hooks, and server health.
- **Keyboard shortcuts:** `T` cycle theme · `L` toggle nameplates · `B` toggle task board · `1`/`2`/`3` Hybrid/Live/Demo · `0` overview camera · `?` shortcuts help · `Esc` close.

- **Hybrid** (default): live local sessions + simulated staff together
- **Live**: real sessions from local transcripts and HTTP hooks ([Hook setup](docs/HOOKS.md))
- **Demo**: simulated activity across all stations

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
2. Watch staff work at their stations or stroll along open-floor corridors as tools run.
3. Click any completed deliverable in the central hub (or in **Served**) to inspect its **Evidence Card**: Git branch, sample of changed files from a read-only check at completion, and a VS Code link to the session's working directory.

Choose **Accept** to acknowledge the result, **Follow-up** to queue a follow-up ticket, or **Dismiss** to clear it and record the dismissal.

### Create a custom theme pack

Use [themes/buffet/theme.json](themes/buffet/theme.json) as a template for `themes/<id>/theme.json`:

- Set `schemaVersion` to `1`, `stage.mode` to `"living"` (recommended: handcrafted artwork with seated cast + live workstation FX) or `"sprites"`, and match `id` to the folder name.
- Provide `stage/bg.webp` (16:9 diorama) and map `zones.*.anchors` + `hubSlots` + `CREDITS.md`.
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

[Bun](https://bun.sh/)을 설치한 뒤 프로젝트 디렉터리에서 실행하세요:

```sh
bun install
bun run dev
```

브라우저에서 [http://127.0.0.1:4318](http://127.0.0.1:4318)을 여세요.

- **훅 자동 연결 & 진단:** `bun run setup`(`--dry-run` 지원)으로 Claude/Codex/Antigravity 훅을 안전하게 자동 병합하고, `bun run doctor`로 연결 상태를 점검할 수 있습니다.
- **키보드 단축키:** `T` 테마 전환 · `L` 이름표 · `B` 주문표 · `1`/`2`/`3` 모드 전환 · `0` 전체 시점 · `?` 단축키 도움말 · `Esc` 닫기.

- **Hybrid**(기본값): 실제 로컬 세션 + 시뮬레이션 스태프 함께 표시
- **Live**: 로컬 세션 로그 및 HTTP 훅에서 받은 실제 세션만 표시 ([훅 설정 가이드](docs/HOOKS.md))
- **Demo**: 시뮬레이션 활동만 표시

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
2. **진행중** 탭과 디오라마에서 에이전트 활동을 확인합니다. (역할에 따라 고정 근무·구역 순찰·홀 순회로 다르게 움직입니다.)
3. 중앙 허브나 **완료** 탭에서 결과물을 클릭하면 **작업 근거 카드**(읽기 전용 Git 브랜치·변경 파일 일부·VS Code 작업 폴더 열기 링크)가 표시됩니다.

**수락**으로 확인을 마치거나 **후속 주문**으로 새 작업을 등록하고, **무시**로 정리할 수 있습니다.

### 새 테마 팩 만들기

[themes/buffet/theme.json](themes/buffet/theme.json)을 참고해 `themes/<id>/theme.json`을 구성하세요.

- `schemaVersion: 1`, `stage.mode: "living"`, 폴더명과 동일한 `id`, 무대(`stage/bg.webp`), `zones.*.anchors`, `hubSlots`, 출처 파일(`CREDITS.md`)을 준비합니다. (`sprites` 모드일 때만 `cast`, `deliverables`, `occluders`, `walkGraph` 필요)
- `bun run theme:validate`로 검증하고 `http://127.0.0.1:4318/?debug=stage`에서 통로와 깊이선을 눈으로 확인할 수 있습니다.

### 로컬 개인정보 보호 및 보안 안내

- 서버는 기본적으로 `127.0.0.1`에서만 연결을 받습니다(대시보드·HTTP 훅 인증 없음).
- `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/brain`의 최근 로컬 JSONL 세션 로그를 읽습니다.
- 대기 중인 주문과 실제 미확인 결과물을 최대 50개씩 `~/.cozy-harness/state.json`(`0600` 권한, `COZY_HARNESS_STATE_PATH`로 변경 가능)에 저장합니다.
- 완료 시 작업 디렉터리에서 `--no-optional-locks`와 `-c core.fsmonitor=false` 옵션으로 읽기 전용 Git 명령만 실행합니다.

[MIT 라이선스](LICENSE)로 배포합니다.
