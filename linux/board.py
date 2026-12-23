"""Read-only workspace metrics. The GTK process runs scans off the UI thread."""
import hashlib
import json
import os
import re
import shutil
import stat
import tempfile
import time
import unicodedata
from datetime import date, timedelta
from pathlib import Path

SKIP = {"node_modules", "vendor", "build", "dist", "target", "out", "__pycache__"}
STATUSES = {"ok", "fail", "unknown"}
MAX_GOALS = 65536


def folder(path):
    root = Path(path)
    if (not root.is_absolute() or root in (Path("/"), Path.home())
            or root.resolve(strict=True) != root or not root.is_dir()):
        raise ValueError("Choose a project folder")
    return root


def atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False) as out:
        try:
            json.dump(data, out, ensure_ascii=False)
            out.flush()
            os.replace(out.name, path)
        finally:
            Path(out.name).unlink(missing_ok=True)


def read(path, limit=131072):
    # Check each component and reject pipes, devices, links and oversized inputs.
    if path.resolve(strict=True) != path:
        raise ValueError("Link")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as source:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            raise ValueError("Unsupported input")
        raw = source.read(limit + 1)
        if len(raw) > limit:
            raise ValueError("Input grew")
        return raw.decode("utf-8")


def obj(path, limit=131072):
    try:
        data = json.loads(read(path, limit))
        if isinstance(data, dict):
            return data
    except (OSError, ValueError, RecursionError, RuntimeError):
        pass
    return None


def entries(path, limit, dirs=True, strict=False):
    items = []
    complete = True
    try:
        if path.resolve(strict=False) != path:
            return [], False
        with os.scandir(path) as stream:
            for i, entry in enumerate(stream):
                if i >= limit:
                    return sorted(items), False
                if entry.name.startswith("."):
                    continue
                if entry.is_symlink():
                    if strict:
                        complete = False
                    continue
                if (entry.is_dir(follow_symlinks=False) if dirs else entry.is_file(follow_symlinks=False)):
                    items.append(Path(entry.path))
    except FileNotFoundError:
        return [], True
    except (OSError, RuntimeError):
        return sorted(items), False
    return sorted(items), complete


def goal_counts(root):
    names, listed = entries(root / ".ai-state/goals", MAX_GOALS, strict=True)
    deadline = time.monotonic() + 30
    done = checked = closed = 0
    for item in names:
        if time.monotonic() >= deadline:
            break
        status = (obj(item / "goal.json", 524288) or {}).get("status")
        if isinstance(status, str) and status.strip():
            checked += 1
            done += status in ("done", "complete", "completed")
            closed += status == "closed"
    return done, checked, closed, len(names) if listed else None


def git_status(path):
    # libgit2 reads status without running Git hooks, filters or shell commands.
    try:
        import pygit2
    except ImportError:
        return None
    meta = path / ".git"
    try:
        if meta.resolve(strict=True) != meta or not meta.is_dir():
            return None
        if any((meta / name).is_symlink() for name in ("config", "HEAD", "objects", "index", "refs")):
            return None
        if any((meta / name).exists() for name in ("commondir", "objects/info/alternates", "config.worktree")):
            return None
        if re.search(r"(?im)^\s*(\[\s*(include|includeif|filter|extensions)\b|worktree\s*=)", read(meta / "config", 65536)):
            return None
        repo = pygit2.Repository(str(meta))
        if not repo.workdir or Path(repo.workdir).resolve() != path:
            return None
        return bool(repo.status(untracked_files="normal"))
    except (OSError, ValueError, KeyError, pygit2.GitError, RuntimeError):
        return None


def repositories(root):
    stack, results = [(root, 0)], []
    deadline = time.monotonic() + 10
    complete = True
    visited = 0
    while stack and visited < 384 and len(results) < 32 and time.monotonic() < deadline:
        path, depth = stack.pop()
        visited += 1
        if os.path.lexists(path / ".git"):
            results.append((str(path.relative_to(root)) if depth else path.name, git_status(path)))
        elif depth < 3:
            children, valid = entries(path, 1024)
            complete &= valid
            stack.extend((p, depth + 1) for p in reversed(children) if p.name not in SKIP)
    return results, complete and not stack and all(flag is not None for _, flag in results)


def safe_title(s):
    return (isinstance(s, str) and 0 < len(s) <= 40 and s == s.strip()
            and not re.search(r"[<>:/\\]", s)
            and all(not unicodedata.category(c).startswith("C") for c in s))


def number(value):
    return type(value) is int and 0 <= value <= 1_000_000_000


def widgets(root):
    config = root / ".cozy/dashboard.json"
    if not os.path.lexists(config):
        return []
    data = obj(config, 32768)
    if (not data or set(data) != {"version", "widgets"} or not number(data["version"]) or data["version"] != 1
            or not isinstance(data["widgets"], list) or len(data["widgets"]) > 16):
        return None
    seen, result = set(), []
    for item in data["widgets"]:
        if not isinstance(item, dict) or item.keys() - {"title", "source", "field", "type", "target", "direction"}:
            return None
        title, source, field, kind = (item.get(k) for k in ("title", "source", "field", "type"))
        target = item.get("target")
        if (not safe_title(title) or unicodedata.normalize("NFC", title) in seen
                or not isinstance(source, str) or not re.fullmatch(r"data/[A-Za-z][\w-]{0,47}\.json", source, re.ASCII)
                or not isinstance(field, str) or not re.fullmatch(r"[A-Za-z][\w-]{0,47}(\.[A-Za-z][\w-]{0,47}){0,4}", field, re.ASCII)
                or kind not in ("number", "status")
                or ("target" in item and (not number(target) or kind != "number"))
                or ("direction" in item and (target is None or item["direction"] not in ("above", "below")))):
            return None
        seen.add(unicodedata.normalize("NFC", title))
        value = obj(root / ".cozy" / source, 65536)
        for key in field.split("."):
            value = value.get(key) if isinstance(value, dict) else None
        label = "—"
        if kind == "number" and number(value):
            label = f"{value:,}"
            if target is not None:
                below = item.get("direction") == "below"
                met = value <= target if below else value >= target
                label += ("  ✓ " if met else "  · ") + ("≤ " if below else "≥ ") + f"{target:,}"
        if kind == "status" and isinstance(value, str) and value in STATUSES:
            label = value
        result.append((title, label))
    return result


def services(root):
    report = obj(root / ".cozy/data/services.json") or {}
    stamp = report.get("last_run")
    fresh = type(stamp) in (float, int) and time.time() - 1800 <= stamp <= time.time() + 60
    items = report.get("services")
    if not isinstance(items, dict):
        return []
    result = []
    for key, item in list(items.items())[:64]:
        if key == "disk" or not isinstance(item, dict):
            continue
        name = item.get("name", key)
        status = item.get("status")
        if safe_title(name):
            result.append((name, status if fresh and isinstance(status, str) and status in STATUSES else "unknown"))
    return result


def merge(history, day, verified):
    start, end = (day - timedelta(days=30)).isoformat(), day.isoformat()
    kept = {k: v for k, v in history.items() if start <= k <= end and isinstance(v, dict)}
    # Snapshot keys absent from verified were unavailable. Keep only those older values.
    row = kept.get(end, {}).copy()
    for key, value in verified.items():
        if value is None:
            row.pop(key, None)
        else:
            row[key] = value
    if row:
        kept[end] = row
    else:
        kept.pop(end, None)
    return kept


def disk(free, total):
    pct, gb = int(100 * free / total), free / 1e9
    level = "bad" if pct < 5 or gb < 10 else "warn" if pct < 15 or gb < 20 else ""
    return f"{pct}% · {gb:.1f} GB", level


def due(roots, recorded, retry_at, day, now):
    return [p for p in roots if recorded.get(p) != day and retry_at.get(p, 0) <= now]


def scan(path, state_dir, today=None):
    root = folder(path)
    today = today or date.today()
    history_path = state_dir / ("history-" + hashlib.sha256(os.fsencode(root)).hexdigest() + ".json")
    done, checked, closed, total = goal_counts(root)
    projects, listed = entries(root, 2048)
    count = sum(p.name not in SKIP for p in projects)
    repos, complete = repositories(root)
    changed = sum(flag is True for _, flag in repos)
    claims, valid = entries(root / ".ai-state/active", 512, dirs=False, strict=True)
    active = 0
    for claim in claims:
        if claim.suffix != ".md" or claim.name == "README.md":
            continue
        try:
            active += bool(re.search(r"(?m)^-\s+Status:\s+in_progress\s*$", read(claim)))
        except (OSError, ValueError, RuntimeError):
            valid = False
    verified = {}
    if listed:
        verified["projects"] = count
    if complete:
        verified["changed"] = changed
    if valid:
        verified["active"] = active
    if checked == total:
        verified["done"] = done
    old = obj(history_path) if os.path.lexists(history_path) else {}
    if old is None or not all(isinstance(row, dict) for row in old.values()):
        raise ValueError("Unreadable history")
    history = merge(old, today, verified)
    atomic_json(history_path, history)
    deltas = {}
    for n in (7, 14, 30):
        before = history.get((today - timedelta(days=n)).isoformat(), {}).get("done")
        deltas[n] = done - before if "done" in verified and number(before) else None
    space = shutil.disk_usage(root)
    return dict(done=done, checked=checked, total=total, closed=closed, active=active, projects=count,
                changed=changed, repos=repos, verified=verified, changes=deltas, services=services(root),
                widgets=widgets(root), space=disk(space.free, space.total))
