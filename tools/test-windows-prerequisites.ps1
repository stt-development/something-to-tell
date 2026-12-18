# Execute the real NSIS prerequisite logic against owned DLL-version fixtures.
param([Parameter(Mandatory = $true)][string]$Compiler)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$temporary = Join-Path ([IO.Path]::GetTempPath()) ('stt-prerequisites-' + [Guid]::NewGuid().ToString('N'))
$hook = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '../apps/desktop/src-tauri/windows/prerequisites.nsh'))
try {
    [IO.Directory]::CreateDirectory($temporary) | Out-Null
    foreach ($fixture in @(@('current', '14.40.33810.0'), @('old', '14.39.0.0'))) {
        $directory = Join-Path $temporary $fixture[0]
        [IO.Directory]::CreateDirectory($directory) | Out-Null
        $source = Join-Path $directory 'Fixture.cs'
        [IO.File]::WriteAllText($source, ('[assembly: System.Reflection.AssemblyFileVersion("' + $fixture[1] + '")] public class Fixture {}'))
        $dll = Join-Path $directory 'vcruntime140.dll'
        & "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /target:library /platform:x64 "/out:$dll" $source
        if ($LASTEXITCODE -ne 0) { throw 'Prerequisite fixture compilation failed' }
        Copy-Item $dll (Join-Path $directory 'vcruntime140_1.dll')
        Copy-Item $dll (Join-Path $directory 'msvcp140.dll')
    }
    $partial = Join-Path $temporary 'partial'
    [IO.Directory]::CreateDirectory($partial) | Out-Null
    Copy-Item (Join-Path $temporary 'current/vcruntime140.dll') $partial
    Copy-Item (Join-Path $temporary 'current/vcruntime140_1.dll') $partial
    foreach ($case in @(@('system', 0), @('current', 0), @('old', 1603), @('partial', 1603), @('missing', 1603), @('terms-declined', 1603), @('terms-accepted', 0), @('update-installed', 0), @('update-missing', 1603), @('update-zero', 1603), @('passive-fresh', 1603))) {
        $name = $case[0]
        $caseHook = $hook
        if ($name -ne 'system') {
            # Only replace the owned test's lookup directory, not version/decision/UI logic.
            $fixtureName = if ($name -match '^(terms-|update-|passive-)') { 'current' } else { $name }
            $directory = Join-Path $temporary $fixtureName
            foreach ($original in @('$WINDIR\Sysnative', '$SYSDIR')) {
                $needle = 'StrCpy $R6 "' + $original + '"'
                if (-not $caseHook.Contains($needle)) { throw 'Prerequisite directory contract changed' }
                $caseHook = $caseHook.Replace($needle, ('StrCpy $R6 "' + $directory + '"'))
            }
        }
        # Simulate the registry read only, retaining the release hook's decision logic.
        if ($name -match '^(update-|passive-)') {
            $version = switch ($name) {
                'update-missing' { '' }
                'update-zero' { '0.0.0.0' }
                default { '140.0.1.0' }
            }
            $caseHook = $caseHook.Replace('Call STT_ReadWebviewVersion', ('StrCpy $R1 "' + $version + '"'))
        }
        $include = Join-Path $temporary "$name.nsh"
        [IO.File]::WriteAllText($include, $caseHook)
        $output = Join-Path $temporary "$name.exe"
        $script = @'
Unicode true
OutFile "@OUTPUT@"
RequestExecutionLevel user
SilentInstall @MODE@
AutoCloseWindow true
Page instfiles
LoadLanguageFile "${NSISDIR}\Contrib\Language files\English.nlf"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\Russian.nlf"
!include "@HOOK@"
Function .onInit
  ; A preexisting register value must never be treated as consent to absent options.
  StrCpy $R1 "1"
FunctionEnd
Section
  !insertmacro NSIS_HOOK_PREINSTALL
  SetErrorLevel 0
SectionEnd
'@
        $nsi = Join-Path $temporary "$name.nsi"
        $mode = if ($name -match '^(update-|passive-)') { 'normal' } else { 'silent' }
        [IO.File]::WriteAllText($nsi, $script.Replace('@MODE@', $mode).Replace('@OUTPUT@', $output).Replace('@HOOK@', $include))
        & $Compiler -V2 -INPUTCHARSET UTF8 $nsi
        if ($LASTEXITCODE -ne 0) { throw "Prerequisite harness compilation failed: $name" }
        # Synthetic harness has no vendor payload; this tests only the explicit flag.
        $arguments = if ($name -eq 'terms-declined') { @('/S') } else { @('/S', '/ACCEPTWEBVIEW2TERMS=1') }
        if ($name.StartsWith('update-')) { $arguments = @('/P', '/UPDATE', '/R') }
        if ($name -eq 'passive-fresh') { $arguments = @('/P') }
        $process = Start-Process -FilePath $output -ArgumentList $arguments -PassThru
        try {
            if (-not $process.WaitForExit(30000)) {
                $process.Kill()
                throw "Prerequisite harness timed out: $name"
            }
            if ($process.ExitCode -ne $case[1]) { throw "Unexpected prerequisite result: $name / $($process.ExitCode)" }
        } finally { $process.Dispose() }
        Write-Output "Windows prerequisite case passed: $name"
    }
} finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Recurse -Force }
}
