"""Build self-contained ZIP volumes and a checked Windows installer from a verified DSH plugin."""
import argparse
import hashlib
import json
import shutil
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parent
CHUNK_BYTES = 256 * 1024 * 1024

def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def stable_asset(path):
    return path.startswith("public/") and not path.startswith("public/luma-office/luma-plugin-art/")

def write_volume(output, files, package):
    rows = []
    with zipfile.ZipFile(output, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=4) as archive:
        for file in files:
            path = file.relative_to(package).as_posix()
            entry = zipfile.ZipInfo(path, (2020, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            entry.compress_type = zipfile.ZIP_DEFLATED
            with file.open("rb") as stream, archive.open(entry, "w") as target:
                shutil.copyfileobj(stream, target, 1024 * 1024)
            rows.append({"path":path, "bytes":file.stat().st_size, "sha256":digest(file)})
    return rows

def volumes(files, size_limit):
    group, size = [], 0
    for file in files:
        length = file.stat().st_size
        if length > size_limit:
            raise ValueError(f"Individual asset exceeds the volume limit: {file}")
        if size + length > size_limit and group:
            yield group
            group, size = [], 0
        group.append(file)
        size += length
    if group:
        yield group

def build(package, target, size_limit=CHUNK_BYTES):
    descriptor = json.loads((package/"package.json").read_text(encoding="utf-8-sig"))
    if descriptor["name"] != "@luma/dsh-plugin":
        raise ValueError("Select a built Luma plugin directory")
    version = descriptor["version"]
    prefix = "Luma-DSH-" + version
    target.mkdir(parents=True, exist_ok=False)
    files = sorted((p for p in package.rglob("*") if p.is_file()), key=lambda p: p.relative_to(package).as_posix())
    parts, records = [], []
    for label, common in (("Art",True),("Plugin",False)):
        entries = [p for p in files if stable_asset(p.relative_to(package).as_posix()) == common]
        for i, group in enumerate(volumes(entries, size_limit), 1):
            output = target/f"{prefix}-{label}-{i:02d}.zip"
            records.extend(write_volume(output, group, package))
            parts.append({"name":output.name,"bytes":output.stat().st_size,"sha256":digest(output)})
    catalog = target/(prefix+"-Files.json")
    catalog.write_text(json.dumps({"package":descriptor["name"],"version":version,"parts":parts,"files":records},ensure_ascii=False,indent=2)+"\n",encoding="utf8")
    template = (ROOT/"Install-Standalone.template.ps1").read_text(encoding="utf-8-sig")
    installer = target/"Get-Luma-DSH.ps1"
    installer.write_text(template.replace("__VERSION__",version).replace("__CATALOG_SHA256__",digest(catalog)),encoding="utf-8-sig")
    start = '@echo off\r\ncd /d "%~dp0"\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Get-Luma-DSH.ps1"\r\nif errorlevel 1 pause\r\n'
    with zipfile.ZipFile(target/(prefix+"-Installer.zip"),"x",compression=zipfile.ZIP_DEFLATED) as z:
        z.write(installer,installer.name)
        z.write(catalog,catalog.name)
        for name in ("LICENSE.md","THIRD_PARTY_NOTICES.md"):
            z.write(ROOT.parent/name,name)
        help_text = (f"Luma {version} Windows\r\n\r\n"
                     "完整解压本安装器，双击 Install-Luma-DSH.cmd。\r\n"
                     "离线安装时，将本次发行的所有 Art、Plugin 编号 ZIP 放在同一目录。\r\n"
                     "使用 -PrepareOnly 仅提取并校验文件。注册后重新启动 DSH。\r\n")
        z.writestr("安装说明.txt",help_text.encode("utf-8-sig"))
        z.writestr("Install-Luma-DSH.cmd",start)
    hashes = [f"{digest(f)}  {f.name}" for f in sorted(target.iterdir()) if f.is_file()]
    (target/"SHA256SUMS.txt").write_text("\n".join(hashes)+"\n",encoding="utf8")
    print(f"Created {len(parts)} standalone volumes for {len(records)} files")

if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package",type=Path)
    parser.add_argument("output",type=Path)
    args=parser.parse_args()
    build(args.package.resolve(),args.output.resolve())
