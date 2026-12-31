"""Generate one host-native runtime candidate; never publish or overwrite an artifact."""

import ast
from hashlib import sha256
from importlib.metadata import version
import json
from pathlib import Path
import platform
import re
import subprocess
import sys
from tempfile import mkdtemp
import tomllib

from packaging.requirements import Requirement

ROOT = Path(__file__).resolve().parents[3]
KEEP = ROOT / "fixtures/projects/the-sunken-keep.v1.json"
KEEP_ART = KEEP.with_name("the-sunken-keep.png")


def windows_system_library(path: str) -> bool:
    """Windows11 provides API sets/UCRT; users install Microsoft's x64 VC runtime."""
    name = path.replace("\\", "/").rsplit("/", 1)[-1].lower()
    return bool(re.fullmatch(
        r"(?:api-ms-win-[a-z0-9-]+|ucrtbase|vcruntime140(?:_[0-9]+)?|"
        r"msvcp140(?:_[0-9]+|_atomic_wait|_codecvt_ids)?|concrt140|vcomp140)\.dll", name))


def windows_spec(source: str) -> str:
    """Filter Analysis inputs before EXE/COLLECT, never mutate an attested bundle."""
    tree = ast.parse(source)
    analyses = [index for index, node in enumerate(tree.body)
                if isinstance(node, ast.Assign) and len(node.targets) == 1
                and isinstance(node.targets[0], ast.Name) and node.targets[0].id == "a"
                and isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Name)
                and node.value.func.id == "Analysis"]
    if len(analyses) != 1:
        raise ValueError("runtime_windows_spec_analysis_changed")
    policy = ast.parse(
        "from services.runtime.scripts.build_desktop_runtime import windows_system_library\n"
        "a.binaries = [entry for entry in a.binaries if not windows_system_library(entry[0])]\n"
        "a.datas = [entry for entry in a.datas if not windows_system_library(entry[0])]\n")
    tree.body[analyses[0] + 1:analyses[0] + 1] = policy.body
    return ast.unparse(tree) + "\n"


def freeze_runtime(destination: Path, work: Path) -> None:
    arguments = build_arguments(destination, work)
    if platform.system() != "Windows":
        subprocess.run(arguments, cwd=ROOT, check=True)
        return
    # Use the freezer's own CLI recipe; only the Windows native-library policy differs.
    options = arguments[3:]
    for flag in ("--distpath", "--workpath"):
        index = options.index(flag)
        del options[index:index + 2]
    subprocess.run([sys.executable, "-m", "PyInstaller.utils.cliutils.makespec", *options],
                   cwd=ROOT, check=True, stdout=sys.stderr)
    spec = work / "spec/stt-runtime.spec"
    spec.write_text(windows_spec(spec.read_text(encoding="utf-8")), encoding="utf-8")
    subprocess.run([sys.executable, "-m", "PyInstaller", "--distpath", str(destination),
                    "--workpath", str(work / "work"), str(spec)], cwd=ROOT, check=True)


def build_arguments(destination: Path, work: Path) -> list[str]:
    """Allowlist runtime code/data; never collect the whole repository or dev extras."""
    metadata = tomllib.loads((ROOT / "pyproject.toml").read_text())
    arguments = [
        sys.executable, "-m", "PyInstaller", "--onedir", "--noupx", "--name", "stt-runtime",
        "--distpath", str(destination), "--workpath", str(work / "work"),
        "--specpath", str(work / "spec"), "--paths", str(ROOT),
        "--collect-submodules", "services.runtime.stt_runtime",
        "--add-data", f"{ROOT / 'services/runtime/alembic.ini'}:services/runtime",
        "--add-data", f"{work / 'aurora-gate.json'}:services/runtime/stt_runtime",
        "--add-data", f"{KEEP}:services/runtime/stt_runtime",
        "--add-data", f"{KEEP_ART}:services/runtime/stt_runtime",
    ]
    # Ship only the two reviewed profiles, never a user's rules or local library.
    presets = Path("services/runtime/stt_runtime/tabletop/presets")
    for filename in ("basic-d20.sttrules", "5e-2024.sttrules"):
        arguments.extend(["--add-data", f"{ROOT / presets / filename}:{presets.as_posix()}"])
    # Include only authored migration inputs, not stale caches or bytecode.
    migrations = ROOT / "services/runtime/migrations"
    for path in sorted(migrations.rglob("*")):
        if path.is_file() and path.suffix in (".py", ".mako") and "__pycache__" not in path.parts:
            target = Path("services/runtime/migrations") / path.relative_to(migrations).parent
            arguments.extend(["--add-data", f"{path}:{target.as_posix()}"])
    for dependency in metadata["project"]["dependencies"]:
        arguments.extend(["--recursive-copy-metadata", Requirement(dependency).name])
    for excluded in ("pytest", "httpx", "tkinter", "IPython"):
        # HTTPX is test-only here; agents use the stdlib provider transport.
        arguments.extend(["--exclude-module", excluded])
    arguments.append(str(ROOT / "services/runtime/desktop_entry.py"))
    return arguments


def artifact_manifest(candidate: Path) -> dict:
    """Record actual distributable bytes without machine paths or private Git history."""
    files = []
    for path in sorted(candidate.rglob("*")):
        if platform.system() == "Windows" and windows_system_library(path.name):
            raise ValueError("runtime_windows_system_library_bundled")
        if path.is_symlink():
            # PyInstaller emits relative native-library aliases on some platforms.
            target = path.resolve()
            if path.readlink().is_absolute() or not target.is_relative_to(candidate.resolve()):
                raise ValueError("runtime_bundle_external_symlink")
            files.append({"path": path.relative_to(candidate).as_posix(),
                          "symlink": path.readlink().as_posix()})
        elif path.is_file():
            files.append({"path": path.relative_to(candidate).as_posix(),
                          "bytes": path.stat().st_size,
                          "sha256": sha256(path.read_bytes()).hexdigest()})
    inputs = {KEEP, KEEP_ART, ROOT / "pyproject.toml", ROOT / "uv.lock", Path(__file__),
              ROOT / "services/runtime/desktop_entry.py", ROOT / "services/runtime/alembic.ini"}
    for directory in ("services/runtime/stt_runtime", "services/runtime/migrations"):
        inputs.update((ROOT / directory).rglob("*.py"))
    inputs.update((ROOT / "services/runtime/migrations").rglob("*.mako"))
    sources = [{"path": path.relative_to(ROOT).as_posix(), "sha256": sha256(path.read_bytes()).hexdigest()}
               for path in sorted(inputs)]
    metadata = tomllib.loads((ROOT / "pyproject.toml").read_text())
    dependencies = {Requirement(item).name: version(Requirement(item).name)
                    for item in metadata["project"]["dependencies"]}
    return {"schema_version": 1, "system": platform.system(), "machine": platform.machine(),
            "python": platform.python_version(), "pyinstaller": version("pyinstaller"),
            "lock_sha256": sha256((ROOT / "uv.lock").read_bytes()).hexdigest(),
            "sources": sources, "runtime_dependencies": dependencies, "files": files}


def prepare_example(work: Path) -> None:
    """Validate both offline examples; only Gate needs generation at build time."""
    from services.runtime.stt_runtime.project_fixture import load_project_fixture

    fixture = work / "aurora-gate.json"
    subprocess.run(["node", str(ROOT / "tools/aurora-gate.mjs"), str(fixture)], cwd=ROOT, check=True)
    load_project_fixture(fixture)
    keep = load_project_fixture(KEEP)
    rules = keep.project_metadata["stt_tabletop"]
    if (keep.slug != "the-sunken-keep" or not keep.gm_parties or not KEEP_ART.is_file()
            or keep.manifest.settings.ui_locale != "en" or keep.manifest.settings.content_locale != "en"
            or rules["language"] != "en" or not rules["bilingual"]):
        raise ValueError("invalid_keep_example")


def main() -> None:
    output = ROOT / "dist/desktop-runtime"
    output.mkdir(parents=True, exist_ok=True)
    # Every attempt gets a new owned directory; failed candidates are not overwritten.
    destination = Path(mkdtemp(prefix="candidate-", dir=output))
    work = ROOT / "build/desktop-runtime"
    work.mkdir(parents=True, exist_ok=True)
    workspace = Path(mkdtemp(prefix="build-", dir=work))
    prepare_example(workspace)
    freeze_runtime(destination, workspace)
    candidate = destination / "stt-runtime"
    report = artifact_manifest(candidate)
    (destination / "manifest.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"candidate": str(candidate), "manifest": str(destination / 'manifest.json'),
                      "collection_toc": str(workspace / "work/stt-runtime/COLLECT-00.toc")}))


if __name__ == "__main__":
    main()
