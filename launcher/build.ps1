$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
& $compiler /nologo /target:exe /optimize+ "/win32icon:$projectRoot\public\favicon.ico" "/out:$projectRoot\Start PixelPress.exe" "$PSScriptRoot\Program.cs"
if ($LASTEXITCODE -ne 0) { throw 'Launcher compilation failed.' }
