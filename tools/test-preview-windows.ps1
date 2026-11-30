# Disposable native signing test: no project key, release or persistent trust.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Disposable signing test requires GitHub-hosted CI' }
$temporary = Join-Path ([IO.Path]::GetTempPath()) ('stt-sign-test-' + [Guid]::NewGuid().ToString('N'))
$certificate = $null
$oldPfx = $env:STT_WINDOWS_PFX_BASE64
$oldPassword = $env:STT_WINDOWS_PFX_PASSWORD
try {
    [IO.Directory]::CreateDirectory($temporary) | Out-Null
    Write-Output '[preview-signing-test] Generating disposable certificate.'
    $certificate = New-SelfSignedCertificate -Subject ('CN=Disposable STT test ' + [Guid]::NewGuid()) -Type CodeSigningCert -CertStoreLocation Cert:\CurrentUser\My -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -KeyExportPolicy Exportable -NotAfter ([DateTime]::UtcNow.AddDays(1))
    $thumbprint = $certificate.Thumbprint
    $sha = $certificate.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256).ToLowerInvariant()
    $password = [Guid]::NewGuid().ToString('N')
    $env:STT_WINDOWS_PFX_BASE64 = [Convert]::ToBase64String($certificate.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx, $password))
    $env:STT_WINDOWS_PFX_PASSWORD = $password
    Write-Output '[preview-signing-test] Removing the initial owned certificate/key.'
    Remove-Item -LiteralPath "Cert:\CurrentUser\My\$thumbprint" -DeleteKey -Force -Confirm:$false
    $installer = Join-Path $temporary 'test-installer.exe'
    # Build our own tiny PE: Windows catalog signatures on copied system binaries
    # can take precedence over the embedded test signature being verified.
    $source = Join-Path $temporary 'SigningFixture.cs'
    [IO.File]::WriteAllText($source, 'public static class SigningFixture { public static void Main() {} }')
    & "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /target:exe "/out:$installer" $source
    if ($LASTEXITCODE -ne 0) { throw 'Disposable PE fixture compilation failed' }
    $output = Join-Path $temporary 'legal-signing-output'
    Write-Output '[preview-signing-test] Exercising the installer signing helper.'
    & "$PSScriptRoot/sign-preview-windows.ps1" -Installer $installer -CertificateSha256 $sha -Output $output
    $record = Get-Content -Raw (Join-Path $output 'windows-signature.json') | ConvertFrom-Json
    if (-not $record.signature_valid -or -not $record.self_signed -or $record.timestamped) { throw 'Invalid signing receipt' }
    if ($record.package_sha256 -cne (Get-FileHash $installer -Algorithm SHA256).Hash.ToLowerInvariant()) { throw 'Package hash did not follow signing' }
    if ($record.certificate_sha256 -cne $sha -or (Get-FileHash (Join-Path $output 'windows.cer') -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha) { throw 'Wrong exported certificate' }
    foreach ($path in @("Cert:\CurrentUser\My\$thumbprint", "Cert:\LocalMachine\Root\$thumbprint")) {
        if (Test-Path -LiteralPath $path) { throw 'Signing leaked a certificate into the runner store' }
    }
    $before = (Get-FileHash $installer -Algorithm SHA256).Hash
    $rejected = $false
    try { & "$PSScriptRoot/sign-preview-windows.ps1" -Installer $installer -CertificateSha256 ('0' * 64) -Output (Join-Path $temporary 'rejected') }
    catch { $rejected = $true }
    if (-not $rejected -or (Get-FileHash $installer -Algorithm SHA256).Hash -cne $before) { throw 'Wrong certificate identity changed the installer' }
    Write-Output 'Disposable Authenticode signing, identity rejection and certificate cleanup passed.'
} finally {
    $env:STT_WINDOWS_PFX_BASE64 = $oldPfx
    $env:STT_WINDOWS_PFX_PASSWORD = $oldPassword
    if ($null -ne $certificate) {
        try {
            $path = "Cert:\CurrentUser\My\$($certificate.Thumbprint)"
            if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -DeleteKey -Force -Confirm:$false }
        } finally {
            if (Test-Path -LiteralPath "Cert:\LocalMachine\Root\$($certificate.Thumbprint)") {
                & certutil.exe -f -delstore Root $certificate.Thumbprint | Out-Null
                if ($LASTEXITCODE -ne 0) { throw 'Disposable test trust cleanup failed' }
            }
        }
        $certificate.Dispose()
    }
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Recurse -Force }
}
