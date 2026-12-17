$ErrorActionPreference = "Stop"

$kitRoot = Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10"
$sdkVersions = Get-ChildItem (Join-Path $kitRoot "Include") -Directory -ErrorAction SilentlyContinue |
    Where-Object {
        (Test-Path (Join-Path $_.FullName "um\Windows.h")) -and
        (Test-Path (Join-Path $_.FullName "um\mfvirtualcamera.h")) -and
        (Test-Path (Join-Path $kitRoot "Lib\$($_.Name)\um\x64\mfsensorgroup.lib"))
    } |
    Sort-Object { [version]($_.Name -replace '\.0$', '') } -Descending

if (-not $sdkVersions) {
    throw "The Windows SDK for Media Foundation virtual cameras is missing. Install a Windows 11 SDK that includes mfvirtualcamera.h and mfsensorgroup.lib."
}

$vsWhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $vsWhere)) {
    throw "Visual Studio Installer (vswhere.exe) was not found."
}

$vsRoot = & $vsWhere -latest -products "*" -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vsRoot) {
    throw "The Visual C++ x64 build tools are not installed."
}

$vcVars = Join-Path $vsRoot "VC\Auxiliary\Build\vcvarsall.bat"
if (-not (Test-Path $vcVars)) {
    throw "Visual C++ environment setup was not found: $vcVars"
}
$vcToolset = Get-ChildItem (Join-Path $vsRoot "VC\Tools\MSVC") -Directory |
    Sort-Object { [version]$_.Name } -Descending |
    Select-Object -First 1
if (-not $vcToolset) {
    throw "The Visual C++ compiler toolset was not found."
}

$source = Join-Path $PSScriptRoot "vcam_source.cpp"
$hostSource = Join-Path $PSScriptRoot "vcam_host.cpp"
$definition = Join-Path $PSScriptRoot "vcam_source.def"
$output = Join-Path $PSScriptRoot "bin"
New-Item -ItemType Directory -Force -Path $output | Out-Null
$dll = Join-Path $output "teams_backgrounds_vcam.dll"
$hostExe = Join-Path $output "teams_backgrounds_vcam_host.exe"
$sdkVersion = $sdkVersions[0].Name
$sdkInclude = Join-Path $kitRoot "Include\$sdkVersion"
$sdkLib = Join-Path $kitRoot "Lib\$sdkVersion"
$includePaths = @(
    (Join-Path $vcToolset.FullName "include"),
    (Join-Path $sdkInclude "ucrt"),
    (Join-Path $sdkInclude "shared"),
    (Join-Path $sdkInclude "um"),
    (Join-Path $sdkInclude "winrt"),
    (Join-Path $sdkInclude "cppwinrt")
) -join ";"
$libraryPaths = @(
    (Join-Path $vcToolset.FullName "lib\x64"),
    (Join-Path $sdkLib "ucrt\x64"),
    (Join-Path $sdkLib "um\x64")
) -join ";"

$commands = "call `"$vcVars`" x64 && set `"INCLUDE=$includePaths`" && set `"LIB=$libraryPaths`" && cl.exe /nologo /std:c++17 /EHsc /MT /DUNICODE /D_UNICODE /LD `"$source`" /link /DEF:`"$definition`" /OUT:`"$dll`" mfplat.lib mf.lib mfsensorgroup.lib mfuuid.lib ole32.lib advapi32.lib && cl.exe /nologo /std:c++17 /EHsc /MT /DUNICODE /D_UNICODE `"$hostSource`" /link /OUT:`"$hostExe`" mfplat.lib mfsensorgroup.lib mfuuid.lib ole32.lib"

$process = Start-Process -FilePath $env:ComSpec `
    -ArgumentList @("/d", "/s", "/c", "`"$commands`"") `
    -NoNewWindow -Wait -PassThru
if ($process.ExitCode -ne 0) {
    throw "The virtual-camera native components could not be built."
}
if (-not (Test-Path $dll) -or -not (Test-Path $hostExe)) {
    throw "The native build completed without producing both required binaries."
}

Write-Host "Built native virtual-camera components to $output"
