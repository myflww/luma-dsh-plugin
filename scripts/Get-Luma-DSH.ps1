[CmdletBinding()]
param(
    [string]$Directory = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Luma-DSH'),
    [string]$SourceDirectory,
    [switch]$PrepareOnly,
    [switch]$Rollback,
    [string]$Base,
    [string]$DshCli
)
$ErrorActionPreference = 'Stop'
if (![string]::IsNullOrEmpty($SourceDirectory)) { $SourceDirectory = [IO.Path]::GetFullPath($SourceDirectory) } else { $SourceDirectory = $PSScriptRoot }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repo = 'myflww/luma-dsh-plugin'
$version = '0.6.10'
$catalogName = "Luma-DSH-$version-Files.json"
$catalogDigest = '92241a69e9c8b40b96db4986a6123887b005de36b01e0b09705e7252574e4c92'
$root = [IO.Directory]::CreateDirectory([IO.Path]::GetFullPath($Directory)).FullName
$final = Join-Path $root "DesktopPlugin-$version"
$cache = Join-Path $root 'Downloads'
$profileHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path ([Environment]::GetFolderPath('UserProfile')) '.dsh' }
$profileDir = Join-Path $profileHome 'profiles\desktop'
$rollbackPath = Join-Path $root "previous-$version.json"
function Extended([string]$absolute) {
    if ($absolute.StartsWith('\\')) { return '\\?\UNC\' + $absolute.Substring(2) }
    return '\\?\' + $absolute
}
function Hash-File([string]$file) {
    $stream = [IO.File]::OpenRead((Extended $file))
    $hash = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
    finally { $hash.Dispose(); $stream.Dispose() }
}
function Get-ReleaseAsset([string]$tag, [string]$name, [string]$destination, [string]$expected) {
    [IO.Directory]::CreateDirectory($destination) | Out-Null
    $target = Join-Path $destination $name
    $temporary = $target + '.partial'
    $backup = $target + '.' + [guid]::NewGuid().ToString('N') + '.previous'
    $url = 'https://github.com/' + $repo + '/releases/download/' + [Uri]::EscapeDataString($tag) + '/' + [Uri]::EscapeDataString($name)
    $assetLock = [IO.File]::Open($target + '.lock', 'OpenOrCreate', 'Write', 'None')
    try {
        if ([IO.File]::Exists($target) -and (Hash-File $target) -ceq $expected) { return }
        $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
        for ($attempt = 1; $attempt -le 3; $attempt++) {
            try {
                Write-Host "正在下载 $tag / $name"
                if (![IO.File]::Exists($temporary) -or (Hash-File $temporary) -cne $expected) {
                    if ($curl) {
                        $httpStatus = & $curl.Source -q --fail --silent --show-error --location --connect-timeout 30 --speed-time 90 --speed-limit 1 --continue-at - --write-out '%{http_code}' --output $temporary --url $url
                        $downloadCode = $LASTEXITCODE
                        if (($downloadCode -in @(33,36) -or $httpStatus -eq '416') -and [IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
                        if ($downloadCode -ne 0) { throw "下载未完成 ($downloadCode)：$name" }
                    } else {
                        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $temporary -ErrorAction Stop
                    }
                }
                if ((Hash-File $temporary) -cne $expected) {
                    [IO.File]::Delete($temporary)
                    throw "下载文件完整性校验失败，正在重新获取：$name"
                }
                if ([IO.File]::Exists($target)) { [IO.File]::Replace($temporary, $target, $backup) }
                else { [IO.File]::Move($temporary, $target) }
                return
            } catch {
                if ($attempt -eq 3) { throw }
                Start-Sleep -Seconds (2 * $attempt)
            }
        }
    } finally {
        $assetLock.Dispose()
        if ([IO.File]::Exists($backup)) { [IO.File]::Delete($backup) }
    }
}
function Registered-Directory {
    $descriptor = Join-Path $profileDir 'package.json'
    if (!(Test-Path -LiteralPath $descriptor -PathType Leaf)) { return }
    $registration = Get-Content -Raw -LiteralPath $descriptor -Encoding UTF8 | ConvertFrom-Json
    if ($registration.dsh.profile.bundles -notcontains '@luma/dsh-plugin' -or $registration.dependencies.'@luma/dsh-plugin' -notmatch '^(?:link|file):(.+)$') { return }
    $path = $Matches[1]
    if (![IO.Path]::IsPathRooted($path)) { $path = Join-Path $profileDir $path }
    return [IO.Path]::GetFullPath($path)
}
function Register-Plugin([string]$packagePath) {
    if ($PrepareOnly) { return }
    $cli = $DshCli
    if (!$cli) {
        $shortcuts = @(foreach ($kind in 'Desktop','CommonDesktopDirectory','Programs','CommonPrograms') {
            $location = [Environment]::GetFolderPath($kind)
            if ($location) {
                Join-Path $location 'DeepSeek Harness.lnk'
                Join-Path $location 'DeepSeek Harness\DeepSeek Harness.lnk'
            }
        })
        foreach ($shortcut in $shortcuts) {
            if (Test-Path -LiteralPath $shortcut -PathType Leaf) {
                $exe = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut).TargetPath
                if ($exe -and [IO.Path]::GetFileName($exe) -ieq 'DeepSeek Harness.exe') {
                    $candidate = Join-Path ([IO.Path]::GetDirectoryName($exe)) 'resources\runtime\cli\bin\dsh.cmd'
                    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $cli = $candidate; break }
                }
            }
        }
    }
    if (!$cli) { throw "请在 DSH 插件页添加 $packagePath，或使用 -DshCli 参数指定桌面安装目录中的 resources\runtime\cli\bin\dsh.cmd。" }
    $version = (& $cli --version | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or !$version) { throw "DSH CLI 无法启动。可从桌面插件页添加目录 $packagePath。" }
    Write-Host "正在使用当前 DeepSeek Harness CLI ($version) 安装 Luma。"
    $installArgs = @('plugin','--profile','desktop','add',$packagePath,'--offline','--ignore-scripts')
    $metadata = Join-Path $profileDir 'node_modules\.modules.yaml'
    if (Test-Path -LiteralPath $metadata -PathType Leaf) {
        $modules = Get-Content -LiteralPath $metadata -Raw -Encoding UTF8
        $store = if ($modules.TrimStart().StartsWith('{')) { ($modules | ConvertFrom-Json).storeDir }
            elseif ($modules -match '(?m)^storeDir:\s*([^\r\n]+)') { $Matches[1].Trim().Trim('"').Trim("'") }
        if ($store -and [IO.Path]::IsPathRooted($store) -and (Split-Path $store -Leaf) -match '^v\d+$') {
            $installArgs += @('--store-dir',(Split-Path $store -Parent))
        }
    }
    & $cli @installArgs
    if ($LASTEXITCODE -ne 0) { throw "DSH 未完成安装。首次使用请先打开一次 DSH 桌面客户端，再重试安装器，也可从插件页添加目录 $packagePath。" }
    $registered = Registered-Directory
    if ($registered -ine [IO.Path]::GetFullPath($packagePath)) { throw "DSH 登记的插件路径与所选目录不一致：$registered" }
    $link = Get-Item -LiteralPath (Join-Path $profileDir 'node_modules\@luma\dsh-plugin')
    $linkTarget = @($link.Target)[0]
    if (!$linkTarget) { throw '无法核对 DSH 桌面档案中的插件链接。' }
    if (![IO.Path]::IsPathRooted($linkTarget)) { $linkTarget = Join-Path $link.Parent.FullName $linkTarget }
    if ([IO.Path]::GetFullPath($linkTarget) -ine $registered) { throw "当前 DSH 插件链接指向其他目录：$linkTarget" }
    Write-Host '已添加到桌面 DSH。重新打开 DSH 后，从侧栏进入 Luma 办公室。'
}
function Can-Rollback([string]$path) {
    if (!$path -or ![IO.Directory]::Exists($path) -or [IO.Path]::GetFullPath($path) -ieq $final) { return $false }
    $descriptor = Join-Path $path 'package.json'
    if (!(Test-Path -LiteralPath $descriptor -PathType Leaf)) { return $false }
    $package = Get-Content -LiteralPath $descriptor -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($package.name -cne '@luma/dsh-plugin') { return $false }
    foreach ($file in 'cordis.patch.yml','native-desktop\server.mjs','native-desktop\client.mjs') {
        if (!(Test-Path -LiteralPath (Join-Path $path $file) -PathType Leaf)) { return $false }
    }
    return (Test-Path -LiteralPath (Join-Path $path 'public') -PathType Container)
}
function Resolve-Asset([string]$name,[string]$digest) {
    $path = Join-Path $SourceDirectory $name
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        if ((Hash-File $path) -cne $digest) { throw "离线文件校验失败 $name" }
        return $path
    }
    Get-ReleaseAsset "v$version" $name $cache $digest
    return (Join-Path $cache $name)
}
if ($Rollback) {
    if ($PrepareOnly) { throw '回退需要注册已经保留的插件目录。' }
    $previous = if ($Base) { (Get-Item -LiteralPath $Base).FullName } elseif (Test-Path -LiteralPath $rollbackPath) { (Get-Content -LiteralPath $rollbackPath -Raw -Encoding UTF8 | ConvertFrom-Json).path }
    if (!(Can-Rollback $previous)) { throw '请使用 -Base 指定可用的旧插件目录。' }
    Register-Plugin $previous
    return
}
$catalogPath = Resolve-Asset $catalogName $catalogDigest
$catalog = Get-Content -LiteralPath $catalogPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ($catalog.version -cne $version -or $catalog.package -cne '@luma/dsh-plugin') { throw '版本清单不匹配。' }
$records = @{}
foreach ($row in $catalog.files) {
    $key = [string]$row.path
    if ($key -match '(^/|[:\\]|(^|/)\.\.?(/|$)|//)' -or $records.ContainsKey($key)) { throw "无效资源路径 $key" }
    $records[$key] = $row
}
function Verify-Directory([string]$folder) {
    foreach ($key in $records.Keys) {
        $item = Join-Path $folder $key
        if (![IO.File]::Exists((Extended $item)) -or (Hash-File $item) -cne $records[$key].sha256) { throw "安装文件校验失败 $key" }
    }
}
if ([IO.Directory]::Exists($final)) { Verify-Directory $final }
else {
    $stage = [IO.Directory]::CreateDirectory((Join-Path $root ('.luma-stage-'+[guid]::NewGuid().ToString('N')))).FullName
    $seen = @{}
    try {
        foreach ($part in $catalog.parts) {
            $file = Resolve-Asset $part.name $part.sha256
            $zip = [IO.Compression.ZipFile]::OpenRead((Extended $file))
            try {
                foreach ($entry in $zip.Entries) {
                    $key = $entry.FullName
                    $row = $records[$key]
                    if (!$row -or $seen.ContainsKey($key) -or $entry.Length -ne $row.bytes) { throw "归档内容不匹配 $key" }
                    $seen[$key] = $true
                    $path = Join-Path $stage $key
                    [IO.Directory]::CreateDirectory((Extended ([IO.Path]::GetDirectoryName($path)))) | Out-Null
                    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,(Extended $path),$false)
                }
            } finally { $zip.Dispose() }
        }
        if ($seen.Count -ne $records.Count) { throw '下载的文件不完整。' }
        Verify-Directory $stage
        [IO.Directory]::Move($stage,$final)
    } finally {
        if ([IO.Directory]::Exists($stage) -and [IO.Path]::GetDirectoryName($stage) -eq $root -and [IO.Path]::GetFileName($stage) -match '^\.luma-stage-[0-9a-f]{32}$') { [IO.Directory]::Delete((Extended $stage),$true) }
    }
}
Write-Host "已校验 $($records.Count) 个文件：$final"
if (!$PrepareOnly) {
    $previous = Registered-Directory
    if (Can-Rollback $previous) {
        $receipt = $rollbackPath + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
        [IO.File]::WriteAllText($receipt,(@{path=$previous} | ConvertTo-Json))
        if ([IO.File]::Exists($rollbackPath)) { [IO.File]::Replace($receipt,$rollbackPath,$null) } else { [IO.File]::Move($receipt,$rollbackPath) }
    }
    Register-Plugin $final
}
