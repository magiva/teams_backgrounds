param(
    [ValidateSet("register", "unregister")]
    [string]$Action = "register"
)

$ErrorActionPreference = "Stop"

$hostPath = Join-Path $PSScriptRoot "bin\teams_backgrounds_vcam_host.exe"
$sourceDll = Join-Path $PSScriptRoot "bin\teams_backgrounds_vcam.dll"
$installDirectory = Join-Path $env:ProgramData "Teams Backgrounds\Virtual Camera"
$registeredDll = Join-Path $installDirectory "teams_backgrounds_vcam.dll"

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $scriptPath = $PSCommandPath
    $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$scriptPath`" -Action $Action"
    $currentPowerShell = (Get-Process -Id $PID).Path
    $elevated = Start-Process -FilePath $currentPowerShell `
        -Verb RunAs -ArgumentList $arguments -PassThru -Wait
    if ($elevated.ExitCode -ne 0) {
        throw "Elevated virtual-camera registration failed with exit code $($elevated.ExitCode)."
    }
    return
}

if (-not (Test-Path -LiteralPath $hostPath -PathType Leaf)) {
    throw "The development virtual-camera host is missing: $hostPath"
}

if ($Action -eq "register") {
    if (-not (Test-Path -LiteralPath $sourceDll -PathType Leaf)) {
        throw "The development virtual-camera DLL is missing: $sourceDll"
    }

    New-Item -ItemType Directory -Path $installDirectory -Force | Out-Null
    $acl = Get-Acl -LiteralPath $installDirectory
    $rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
        "NT AUTHORITY\LOCAL SERVICE",
        [System.Security.AccessControl.FileSystemRights]::ReadAndExecute,
        [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor
            [System.Security.AccessControl.InheritanceFlags]::ObjectInherit,
        [System.Security.AccessControl.PropagationFlags]::None,
        [System.Security.AccessControl.AccessControlType]::Allow
    )
    $acl.SetAccessRule($rule)
    Set-Acl -LiteralPath $installDirectory -AclObject $acl
    Copy-Item -LiteralPath $sourceDll -Destination $registeredDll -Force

    & $hostPath register $registeredDll
    if ($LASTEXITCODE -ne 0) {
        throw "Could not register the service-readable virtual-camera DLL (exit code $LASTEXITCODE)."
    }
    Write-Host "Registered the virtual-camera source from $registeredDll"
    return
}

if (Test-Path -LiteralPath $registeredDll -PathType Leaf) {
    & $hostPath unregister $registeredDll
    if ($LASTEXITCODE -ne 0) {
        throw "Could not unregister the development virtual-camera DLL (exit code $LASTEXITCODE)."
    }
    Remove-Item -LiteralPath $registeredDll -Force
    Write-Host "Unregistered and removed $registeredDll"
}
