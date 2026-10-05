from __future__ import annotations

import asyncio
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable
from urllib.parse import urlparse

import httpx

from .cloud import CloudBridge
from .config import Config, state_dir

CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0
UPDATE_BUCKET = "mv-agent-releases"
UPDATE_CHANNEL = "stable"
UPDATE_PLATFORM = "windows-x64"
MAX_UPDATE_BYTES = 110 * 1024 * 1024
MIN_UPDATE_BYTES = 1024 * 1024


@dataclass(slots=True)
class UpdateManifest:
    version: str
    channel: str
    platform: str
    download_url: str
    sha256: str
    size_bytes: int | None
    notes: str
    mandatory: bool
    published_at: str | None


def _version_tuple(value: str) -> tuple[int, ...]:
    raw = str(value or "").strip().lower().lstrip("v")
    core = raw.split("+", 1)[0].split("-", 1)[0]
    parts: list[int] = []
    for piece in core.split("."):
        digits = "".join(ch for ch in piece if ch.isdigit())
        parts.append(int(digits or "0"))
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts[:4])


def is_newer_version(candidate: str, current: str) -> bool:
    return _version_tuple(candidate) > _version_tuple(current)


def managed_executable_path() -> Path:
    base = os.getenv("LOCALAPPDATA") or os.getenv("APPDATA") or str(Path.home())
    return Path(base) / "MoedaVerde" / "App" / "MoedaVerde.exe"


def updates_dir() -> Path:
    path = state_dir() / "Updates"
    path.mkdir(parents=True, exist_ok=True)
    return path


def current_executable_path() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve()
    return Path(sys.argv[0]).resolve()


def _same_path(a: Path, b: Path) -> bool:
    try:
        return os.path.normcase(str(a.resolve())) == os.path.normcase(str(b.resolve()))
    except Exception:
        return os.path.normcase(str(a)) == os.path.normcase(str(b))


def _ps_quote(value: str | Path) -> str:
    return "'" + str(value).replace("'", "''") + "'"


def _create_shortcuts(target: Path) -> None:
    if os.name != "nt":
        return
    desktop = Path(os.getenv("USERPROFILE", str(Path.home()))) / "Desktop" / "MoedaVerde.lnk"
    start_dir = Path(os.getenv("APPDATA", str(Path.home()))) / "Microsoft" / "Windows" / "Start Menu" / "Programs"
    start_dir.mkdir(parents=True, exist_ok=True)
    start_link = start_dir / "MoedaVerde.lnk"
    script = (
        "$ErrorActionPreference='SilentlyContinue';"
        "$w=New-Object -ComObject WScript.Shell;"
        f"$targets=@({_ps_quote(desktop)},{_ps_quote(start_link)});"
        "foreach($p in $targets){"
        "if(-not(Test-Path -LiteralPath $p)){"
        "$s=$w.CreateShortcut($p);"
        f"$s.TargetPath={_ps_quote(target)};"
        f"$s.WorkingDirectory={_ps_quote(target.parent)};"
        f"$s.IconLocation={_ps_quote(str(target)+',0')};"
        "$s.Description='MoedaVerde';$s.Save()"
        "}}"
    )
    try:
        subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-Command", script],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=CREATE_NO_WINDOW,
            timeout=12,
        )
    except Exception:
        pass


def bootstrap_managed_install(argv: list[str] | None = None) -> bool:
    """Copy the first downloaded EXE to a stable per-user app path and relaunch it.

    Returns True when a managed copy was launched and the caller should exit.
    """
    argv = list(argv or sys.argv[1:])
    if os.name != "nt" or not getattr(sys, "frozen", False):
        return False
    if os.getenv("MV_PORTABLE") == "1":
        return False
    skip_flags = {"--self-test", "--self-test-updater", "--post-update"}
    if any(flag in argv for flag in skip_flags):
        return False

    current = current_executable_path()
    target = managed_executable_path()
    if _same_path(current, target):
        return False

    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".installing.exe")
        shutil.copy2(current, tmp)
        os.replace(tmp, target)
        _create_shortcuts(target)
        subprocess.Popen(
            [str(target), "--managed-start"],
            cwd=str(target.parent),
            close_fds=True,
            creationflags=CREATE_NO_WINDOW,
        )
        return True
    except Exception:
        # Portable fallback: never block the user from opening MoedaVerde.
        return False


def _allowed_download_url(config: Config, url: str) -> bool:
    try:
        parsed = urlparse(url)
        base = urlparse(config.supabase_url)
        expected_prefix = f"/storage/v1/object/public/{UPDATE_BUCKET}/"
        return (
            parsed.scheme == "https"
            and parsed.netloc.lower() == base.netloc.lower()
            and parsed.path.startswith(expected_prefix)
        )
    except Exception:
        return False


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class UpdateManager:
    def __init__(self, config: Config, current_version: str, channel: str = UPDATE_CHANNEL) -> None:
        self.config = config
        self.current_version = current_version
        self.channel = channel

    async def check(self) -> dict:
        bridge = CloudBridge(self.config)
        try:
            await bridge.register()
            data = await bridge.call(
                "update_manifest",
                current_version=self.current_version,
                channel=self.channel,
                update_platform=UPDATE_PLATFORM,
            )
        finally:
            await bridge.close()

        raw = data.get("release")
        if not raw:
            return {"available": False, "manifest": None}

        manifest = UpdateManifest(
            version=str(raw.get("version") or "").strip(),
            channel=str(raw.get("channel") or self.channel),
            platform=str(raw.get("platform") or UPDATE_PLATFORM),
            download_url=str(raw.get("download_url") or "").strip(),
            sha256=str(raw.get("sha256") or "").lower().strip(),
            size_bytes=int(raw["size_bytes"]) if raw.get("size_bytes") is not None else None,
            notes=str(raw.get("notes") or ""),
            mandatory=bool(raw.get("mandatory")),
            published_at=raw.get("published_at"),
        )
        self._validate_manifest(manifest)
        return {
            "available": is_newer_version(manifest.version, self.current_version),
            "manifest": manifest,
        }

    def _validate_manifest(self, manifest: UpdateManifest) -> None:
        if not manifest.version:
            raise RuntimeError("Manifesto de atualização sem versão.")
        if manifest.channel not in {"stable", "beta"}:
            raise RuntimeError("Canal de atualização inválido.")
        if manifest.platform != UPDATE_PLATFORM:
            raise RuntimeError("Atualização incompatível com este Windows.")
        if len(manifest.sha256) != 64 or any(ch not in "0123456789abcdef" for ch in manifest.sha256):
            raise RuntimeError("SHA-256 da atualização é inválido.")
        if not _allowed_download_url(self.config, manifest.download_url):
            raise RuntimeError("Origem da atualização não é autorizada.")
        if manifest.size_bytes is not None and not (MIN_UPDATE_BYTES <= manifest.size_bytes <= MAX_UPDATE_BYTES):
            raise RuntimeError("Tamanho da atualização fora do limite esperado.")

    async def download(
        self,
        manifest: UpdateManifest,
        progress: Callable[[int, int | None], None] | None = None,
    ) -> Path:
        self._validate_manifest(manifest)
        release_dir = updates_dir() / manifest.version
        release_dir.mkdir(parents=True, exist_ok=True)
        final = release_dir / f"MoedaVerde-{manifest.version}.exe"
        part = final.with_suffix(".part")

        if final.exists():
            if sha256_file(final) == manifest.sha256:
                return final
            final.unlink(missing_ok=True)

        total_expected = manifest.size_bytes
        downloaded = 0
        timeout = httpx.Timeout(connect=20.0, read=180.0, write=30.0, pool=20.0)
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            async with client.stream("GET", manifest.download_url, headers={"User-Agent": "MoedaVerde-Updater"}) as response:
                response.raise_for_status()
                header_len = response.headers.get("content-length")
                total = int(header_len) if header_len and header_len.isdigit() else total_expected
                if total is not None and total > MAX_UPDATE_BYTES:
                    raise RuntimeError("Arquivo de atualização excede o limite permitido.")
                with part.open("wb") as fh:
                    async for chunk in response.aiter_bytes(1024 * 512):
                        if not chunk:
                            continue
                        fh.write(chunk)
                        downloaded += len(chunk)
                        if downloaded > MAX_UPDATE_BYTES:
                            raise RuntimeError("Arquivo de atualização excede o limite permitido.")
                        if progress:
                            progress(downloaded, total)

        if downloaded < MIN_UPDATE_BYTES:
            part.unlink(missing_ok=True)
            raise RuntimeError("Download da atualização ficou incompleto.")
        if total_expected is not None and downloaded != total_expected:
            part.unlink(missing_ok=True)
            raise RuntimeError("Tamanho da atualização não confere.")

        actual = sha256_file(part)
        if actual != manifest.sha256:
            part.unlink(missing_ok=True)
            raise RuntimeError("SHA-256 não confere. Atualização descartada.")

        os.replace(part, final)
        return final

    def schedule_apply(self, package: Path, manifest: UpdateManifest) -> Path:
        self._validate_manifest(manifest)
        package = package.resolve()
        if not package.exists():
            raise RuntimeError("Pacote de atualização não foi encontrado.")
        if sha256_file(package) != manifest.sha256:
            raise RuntimeError("Pacote local falhou na verificação SHA-256.")

        target = current_executable_path()
        if not getattr(sys, "frozen", False):
            raise RuntimeError("Auto-update só é aplicado no executável compilado.")

        work = updates_dir() / "apply"
        work.mkdir(parents=True, exist_ok=True)
        stamp = f"{int(time.time())}-{os.getpid()}"
        script = work / f"apply-{stamp}.ps1"
        marker = work / f"ok-{stamp}.txt"
        backup = target.with_suffix(".previous.exe")
        new_file = target.with_suffix(".next.exe")
        failed = target.with_suffix(".failed.exe")

        script.write_text(
            self.render_apply_script(
                wait_pid=os.getpid(),
                target=target,
                package=package,
                backup=backup,
                new_file=new_file,
                failed=failed,
                marker=marker,
                from_version=self.current_version,
                to_version=manifest.version,
            ),
            encoding="utf-8-sig",
        )

        subprocess.Popen(
            [
                "powershell.exe",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-WindowStyle",
                "Hidden",
                "-File",
                str(script),
            ],
            cwd=str(target.parent),
            close_fds=True,
            creationflags=CREATE_NO_WINDOW,
        )
        return script

    @staticmethod
    def render_apply_script(
        *,
        wait_pid: int,
        target: Path,
        package: Path,
        backup: Path,
        new_file: Path,
        failed: Path,
        marker: Path,
        from_version: str,
        to_version: str,
    ) -> str:
        q = _ps_quote
        return f"""$ErrorActionPreference = 'Stop'
$waitPid = {int(wait_pid)}
$target = {q(target)}
$package = {q(package)}
$backup = {q(backup)}
$newFile = {q(new_file)}
$failed = {q(failed)}
$marker = {q(marker)}
$fromVersion = {q(from_version)}
$toVersion = {q(to_version)}

for($i=0; $i -lt 240; $i++) {{
  if(-not (Get-Process -Id $waitPid -ErrorAction SilentlyContinue)) {{ break }}
  Start-Sleep -Milliseconds 250
}}
if(Get-Process -Id $waitPid -ErrorAction SilentlyContinue) {{ exit 31 }}

try {{
  Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $newFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $failed -Force -ErrorAction SilentlyContinue
  Copy-Item -LiteralPath $package -Destination $newFile -Force
  if(Test-Path -LiteralPath $backup) {{ Remove-Item -LiteralPath $backup -Force }}
  if(Test-Path -LiteralPath $target) {{ Move-Item -LiteralPath $target -Destination $backup -Force }}
  Move-Item -LiteralPath $newFile -Destination $target -Force

  $args = @('--post-update', ('"' + $marker + '"'), '--updated-from', $fromVersion)
  $p = Start-Process -FilePath $target -ArgumentList $args -WorkingDirectory (Split-Path -Parent $target) -PassThru

  $healthy = $false
  for($i=0; $i -lt 100; $i++) {{
    if(Test-Path -LiteralPath $marker) {{ $healthy = $true; break }}
    if($p.HasExited) {{ break }}
    Start-Sleep -Milliseconds 250
  }}

  if($healthy) {{
    Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $package -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
    exit 0
  }}

  if(-not $p.HasExited) {{ Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }}
  if(Test-Path -LiteralPath $target) {{ Move-Item -LiteralPath $target -Destination $failed -Force }}
  if(Test-Path -LiteralPath $backup) {{ Move-Item -LiteralPath $backup -Destination $target -Force }}
  Start-Process -FilePath $target -ArgumentList @('--rollback-from', $toVersion) -WorkingDirectory (Split-Path -Parent $target)
  exit 41
}} catch {{
  try {{
    if(Test-Path -LiteralPath $target) {{ Move-Item -LiteralPath $target -Destination $failed -Force }}
    if(Test-Path -LiteralPath $backup) {{ Move-Item -LiteralPath $backup -Destination $target -Force }}
    if(Test-Path -LiteralPath $target) {{
      Start-Process -FilePath $target -ArgumentList @('--rollback-from', $toVersion) -WorkingDirectory (Split-Path -Parent $target)
    }}
  }} catch {{}}
  exit 42
}}
"""


def updater_self_test() -> None:
    cfg = Config()
    assert is_newer_version("0.3.0", "0.2.9")
    assert not is_newer_version("0.2.9", "0.3.0")
    assert not is_newer_version("0.3.0", "0.3.0")

    allowed = cfg.supabase_url.rstrip("/") + f"/storage/v1/object/public/{UPDATE_BUCKET}/stable/test.exe"
    assert _allowed_download_url(cfg, allowed)
    assert not _allowed_download_url(cfg, "https://example.com/test.exe")

    with tempfile.TemporaryDirectory() as td:
        p = Path(td) / "package.exe"
        p.write_bytes(b"MoedaVerde updater self-test" * 1024)
        digest = sha256_file(p)
        assert len(digest) == 64
        script = UpdateManager.render_apply_script(
            wait_pid=1234,
            target=Path(td) / "MoedaVerde.exe",
            package=p,
            backup=Path(td) / "MoedaVerde.previous.exe",
            new_file=Path(td) / "MoedaVerde.next.exe",
            failed=Path(td) / "MoedaVerde.failed.exe",
            marker=Path(td) / "ok.txt",
            from_version="0.2.9",
            to_version="0.3.0",
        )
        assert "--post-update" in script
        assert "--rollback-from" in script
        assert "Move-Item" in script


if __name__ == "__main__":
    updater_self_test()
    print("UPDATER SELF-TEST OK")
