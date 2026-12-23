# Cozy Harness for Linux 1.0.0

[Ubuntu 24.04 x86-64 · DEB](https://github.com/kyuob/cozy-harness/releases/download/linux-v1.0.0/cozy-harness-desktop-amd64.deb) · [SHA256SUMS](https://github.com/kyuob/cozy-harness/releases/download/linux-v1.0.0/SHA256SUMS) · [GitHub Release](https://github.com/kyuob/cozy-harness/releases/tag/linux-v1.0.0)

## Ubuntu 24.04 · 한국어

Ubuntu 24.04 x86-64에는 DEB 설치판을 권장합니다. 앱 메뉴에서 **코지 하네스**를 열면 데모로 시작합니다. Bun과 npm을 따로 설치할 필요가 없습니다. 기존 CLI의 설정과 카드는 그대로 유지합니다. 업데이트하려면 새 DEB 파일을 받아 같은 방법으로 설치하세요.

DEB와 `SHA256SUMS`를 같은 폴더에 저장하고 그 폴더에서 아래 명령을 실행하세요. DEB 파일의 체크섬이 일치할 때만 설치하세요.

```sh
grep '  cozy-harness-desktop-amd64.deb$' SHA256SUMS | sha256sum --check - &&
  sudo apt install ./cozy-harness-desktop-amd64.deb
cozy-harness-desktop
```

- **Ctrl+1**로 디오라마를 엽니다. 테마를 바꾸거나 데모 작업을 살펴보세요.
- **Ctrl+2**로 대시보드를 열고 프로젝트 폴더를 추가하세요. 홈 전체와 심볼릭 링크는 등록할 수 없습니다. 등록 해제는 프로젝트 원본을 지우지 않습니다.
- `Ctrl+,`로 설정을 열고 언어와 연결할 도구를 선택한 후 저장하세요. 도구를 선택하면 해당 도구의 최근 로컬 작업 기록을 읽습니다. 실제 회의를 승인하면 선택한 서비스에 질문과 자료가 전송될 수 있습니다.
- DEB 설치판은 설정에서 로그인 시 자동 시작을 켜고 끌 수 있습니다. 직접 만든 시작 항목은 덮어쓰지 않습니다.
- 트레이에서 계속 실행하는 옵션은 기본적으로 꺼져 있습니다. 지원하는 환경에서 켜면 창을 닫아도 기록을 남깁니다. **Ctrl+Q**로 완전히 종료합니다.
- 제거하려면 자동 시작을 끄고 `sudo apt remove cozy-harness-desktop`을 실행하세요. 사용자 설정과 작업 기록은 남습니다.

## Ubuntu 24.04 · English

Download the DEB and `SHA256SUMS` into the same directory and run the commands above from there. Open **Cozy Harness** from the application menu. The bundled service runs without a system Bun or npm installation. It starts with simulated activity. No shell hooks are installed.

| Key | Action |
|---|---|
| Ctrl+1 | Return to the diorama and switch among the five themes |
| Ctrl+2 | Add a project folder to the dashboard or review its history |
| Ctrl+, | Choose a language and opt in to local activity from Claude Code, Codex or Antigravity |
| Ctrl+Q | Quit the application and stop its helper |

Settings and activity are kept in `$XDG_STATE_HOME/cozy-harness` (default `~/.local/state/cozy-harness`). Selected tools can show local paths, prompts and results. Approving a live council may share the selected material with providers and incur usage charges. Removing a folder stops automatic scans and keeps its history. Remove the package with `sudo apt remove cozy-harness-desktop`.

The Linux dashboard reads goal and assignment files under `.ai-state`, checks Git repositories up to three levels deep, and reads local service reports and widgets from `.cozy/data/services.json` and `.cozy/dashboard.json`. It does not execute workspace scripts. Incomplete totals remain visible but do not replace verified daily counts. Comparisons use the exact day 7, 14 or 30 days earlier. Background recording requires a running app. Enable the tray option on desktops with a StatusNotifier host, or keep the window open. The DEB can start at sign-in through an opt-in XDG autostart entry. Turn that option off before removal. Updates currently require installing a newer build.

## AppImage

[CozyHarness-x86_64.AppImage](https://github.com/kyuob/cozy-harness/releases/download/linux-v1.0.0/CozyHarness-x86_64.AppImage) · [AppArmor profile](https://github.com/kyuob/cozy-harness/releases/download/linux-v1.0.0/cozy-harness-appimage.apparmor)

Ubuntu 24.04에서는 DEB를 권장합니다. WebKit의 콘텐츠 격리에 필요한 사용자 네임스페이스 권한을 설치된 앱 실행 경로에만 등록합니다. AppImage는 GTK4, WebKitGTK, Python GI와 별도 실행 권한 설정이 필요할 수 있습니다. GitHub에서는 관리자 소유의 고정 경로에 전용 AppArmor 프로필을 적용하고 압축 해제 방식으로 실행했습니다. 다운로드 폴더에서 바로 실행하는 방식은 검증하지 않았습니다.

The AppImage includes the service and application resources. It relies on the distribution for WebKitGTK, GTK4, Python bindings and system graphics drivers. The following commands assume the host already permits WebKit's bubblewrap sandbox. The Ubuntu QA runner used a dedicated AppArmor profile for the administrator-owned path `/opt/cozy-harness/CozyHarness-x86_64.AppImage`. On systems restricting unprivileged user namespaces, use the DEB with its dedicated launcher profile. Keep the WebKit sandbox and system-wide restrictions enabled.

```sh
sudo apt install python3-gi python3-pygit2 gir1.2-gtk-4.0 gir1.2-webkit-6.0 zenity fonts-noto-cjk fonts-noto-color-emoji
grep '  CozyHarness-x86_64.AppImage$' SHA256SUMS | sha256sum --check - &&
  chmod +x CozyHarness-x86_64.AppImage &&
  ./CozyHarness-x86_64.AppImage --appimage-extract-and-run
```

### Ubuntu 24.04 · AppArmor

AppImage를 꼭 써야 한다면 관리자와 함께 프로필을 검토하세요. 아래 명령은 프로필과 실행 파일을 관리자 소유의 고정 경로에 설치합니다. 두 파일과 `SHA256SUMS`를 같은 릴리스에서 내려받으세요. 홈 폴더나 Python 전체에 권한을 부여하지 마세요.

For the Ubuntu configuration tested in CI, review the profile and use the fixed, administrator-owned paths below. Download both files and `SHA256SUMS` from the same release. Install the system dependencies listed above first. The final command runs as your regular user.

```sh
(
  set -e
  grep '  CozyHarness-x86_64.AppImage$' SHA256SUMS | sha256sum --check -
  grep '  cozy-harness-appimage.apparmor$' SHA256SUMS | sha256sum --check -
  sudo install -Dm755 CozyHarness-x86_64.AppImage /opt/cozy-harness/CozyHarness-x86_64.AppImage
  sudo install -m644 cozy-harness-appimage.apparmor /etc/apparmor.d/cozy-harness-appimage
  sudo apparmor_parser --replace /etc/apparmor.d/cozy-harness-appimage
  /opt/cozy-harness/CozyHarness-x86_64.AppImage --appimage-extract-and-run
)
```

The diorama requires WebGL 2. If it fails to open, check the graphics driver. The native dashboard is independent of the WebGL scene.

## Build and check

Use a clean checkout on Ubuntu 24.04 x86-64 with Bun 1.3.13 and the dependencies above. The first build downloads the pinned AppImage runtime and checks its SHA-256 digest. See [Linux desktop QA](../.github/workflows/linux.yml) for the isolated virtual display and installed-package tests.

```sh
sudo apt install desktop-file-utils imagemagick squashfs-tools curl
bun install --frozen-lockfile
bash linux/check.sh
bash linux/build.sh
```

Packages and checksums are written to `dist/linux/`. The standalone CLI remains available separately. Never run the installation and removal tests on a workstation with an existing installation.
