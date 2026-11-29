param(
    [Parameter(Mandatory=$true)][string]$Compiler,
    [string]$Backend = (Join-Path $PSScriptRoot '..\..\Backend')
)
$ErrorActionPreference = 'Stop'
$taskFirmware = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskJsonInclude = Join-Path $taskFirmware '.pio\libdeps\esp32dev\ArduinoJson\src'
if (!(Test-Path -LiteralPath $taskJsonInclude)) { throw 'Build esp32dev with PlatformIO first to install ArduinoJson.' }
$taskPrefix = @()
if ([IO.Path]::GetFileNameWithoutExtension($Compiler) -eq 'zig') { $taskPrefix = @('c++', '-target', 'x86_64-windows-gnu') }
foreach ($taskName in @('reliability_test','protocol_test','oled_pages_test')) {
    $taskSource = Join-Path $PSScriptRoot "$taskName.cpp"
    $taskExe = Join-Path $PSScriptRoot "$taskName.exe"
    & $Compiler @taskPrefix '-std=c++11' '-Wall' '-Wextra' '-Werror' "-I$taskFirmware\include" "-I$taskJsonInclude" $taskSource '-o' $taskExe
    if ($LASTEXITCODE -ne 0) { throw "$taskName compilation failed" }
    if ($taskName -eq 'protocol_test') {
        $taskPackets = & $taskExe
        if ($LASTEXITCODE -ne 0) { throw 'Protocol tests failed' }
        $taskFixturePath = Join-Path $PSScriptRoot 'protocol_fixtures.json'
        [IO.File]::WriteAllLines($taskFixturePath, [string[]]$taskPackets, [Text.UTF8Encoding]::new($false))
    } else {
        & $taskExe
        if ($LASTEXITCODE -ne 0) { throw 'Controller tests failed' }
    }
}
& node (Join-Path $PSScriptRoot 'backend_contract_test.cjs') ([IO.Path]::GetFullPath($Backend)) $taskFixturePath
if ($LASTEXITCODE -ne 0) { throw 'Local V1 backend contract test failed' }
& node (Join-Path $PSScriptRoot 'backend_live_ml_contract_test.cjs') ([IO.Path]::GetFullPath($Backend)) $taskFixturePath
if ($LASTEXITCODE -ne 0) { throw 'Local live ML backend contract test failed' }
