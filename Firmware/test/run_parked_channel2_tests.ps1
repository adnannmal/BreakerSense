param(
    [Parameter(Mandatory=$true)][string]$Compiler,
    [string]$Backend = (Join-Path $PSScriptRoot '..\..\Backend')
)
$ErrorActionPreference = 'Stop'
$taskFirmware = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskJsonInclude = Join-Path $taskFirmware '.pio\libdeps\esp32dev\ArduinoJson\src'
if (!(Test-Path -LiteralPath $taskJsonInclude)) {
    $taskJsonInclude = Join-Path $taskFirmware '.pio\libdeps\esp32dev_parked_channel2\ArduinoJson\src'
}
if (!(Test-Path -LiteralPath $taskJsonInclude)) { throw 'Build a normal firmware profile first to install ArduinoJson.' }
$taskPrefix = @()
if ([IO.Path]::GetFileNameWithoutExtension($Compiler) -eq 'zig') { $taskPrefix = @('c++', '-target', 'x86_64-windows-gnu') }
$taskExe = Join-Path $PSScriptRoot 'parked_channel_test.exe'
& $Compiler @taskPrefix '-std=c++11' '-Wall' '-Wextra' '-Werror' '-DBREAKER_REPORT_PARKED_CHANNEL2=1' "-I$taskFirmware\include" "-I$taskJsonInclude" (Join-Path $PSScriptRoot 'parked_channel_test.cpp') '-o' $taskExe
if ($LASTEXITCODE -ne 0) { throw 'Parked-channel protocol compilation failed' }
$taskPackets = & $taskExe
if ($LASTEXITCODE -ne 0) { throw 'Parked-channel protocol checks failed' }
$taskFixturePath = Join-Path $PSScriptRoot 'parked_protocol_fixtures.json'
[IO.File]::WriteAllLines($taskFixturePath, [string[]]$taskPackets, [Text.UTF8Encoding]::new($false))
& node (Join-Path $PSScriptRoot 'parked_channel_contract.cjs') ([IO.Path]::GetFullPath($Backend)) $taskFixturePath
if ($LASTEXITCODE -ne 0) { throw 'Parked-channel disposable backend contract failed' }
