# Tagged-draft installer signing only. Never sign the hash-verified runtime or
# leave a trusted root/private key behind on the disposable Windows CI runner.
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$CertificateSha256,
    [Parameter(Mandatory)][string]$Output
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Preview signing requires a disposable GitHub-hosted runner' }
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Hosted signing requires an elevated runner' }
$myStore = $null
$rootStore = $null
$certificate = $null
$inspected = $null
$addedMy = $false
$addedRoot = $false
$pfx = $null
try {
    if ($CertificateSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid pinned certificate identity' }
    if (-not $env:STT_WINDOWS_PFX_BASE64 -or -not $env:STT_WINDOWS_PFX_PASSWORD) { throw 'Signing secrets are missing' }
    $item = Get-Item -LiteralPath $Installer
    if ($item.Extension -ne '.exe' -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid installer' }
    $pfx = [Convert]::FromBase64String($env:STT_WINDOWS_PFX_BASE64)
    $flags = [Security.Cryptography.X509Certificates.X509KeyStorageFlags]
    $inspected = [Security.Cryptography.X509Certificates.X509Certificate2]::new($pfx, $env:STT_WINDOWS_PFX_PASSWORD, $flags::EphemeralKeySet)
    $sha = $inspected.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256).ToLowerInvariant()
    if ($sha -cne $CertificateSha256 -or -not $inspected.HasPrivateKey) { throw 'Certificate does not match the reviewed signer' }
    if ($inspected.Subject -cne $inspected.Issuer) { throw 'Expected the approved self-signed preview certificate' }
    if ($inspected.NotBefore.ToUniversalTime() -gt [DateTime]::UtcNow -or $inspected.NotAfter.ToUniversalTime() -le [DateTime]::UtcNow) { throw 'Certificate is not currently valid' }
    $eku = @($inspected.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' })
    if ($eku.Count -ne 1 -or '1.3.6.1.5.5.7.3.3' -notin @($eku[0].EnhancedKeyUsages | ForEach-Object { $_.Value })) { throw 'Certificate is not for code signing' }
    $thumbprint = $inspected.Thumbprint
    $myStore = [Security.Cryptography.X509Certificates.X509Store]::new('My', 'CurrentUser')
    $rootStore = [Security.Cryptography.X509Certificates.X509Store]::new('Root', 'LocalMachine')
    $myStore.Open('ReadWrite')
    $rootStore.Open('ReadOnly')
    foreach ($store in @($myStore, $rootStore)) {
        if (@($store.Certificates | Where-Object Thumbprint -eq $thumbprint).Count) { throw 'Refusing to replace a pre-existing certificate' }
    }
    # Persist only after identity/purpose checks. The provider's DeleteKey cleanup
    # below removes the owned private key as well as its certificate-store entry.
    $certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::new($pfx, $env:STT_WINDOWS_PFX_PASSWORD, ($flags::UserKeySet -bor $flags::PersistKeySet))
    $myStore.Add($certificate)
    $addedMy = $true
    [IO.Directory]::CreateDirectory($Output) | Out-Null
    $public = Join-Path $Output 'windows.cer'
    $receipt = Join-Path $Output 'windows-signature.json'
    if ((Test-Path -LiteralPath $public) -or (Test-Path -LiteralPath $receipt)) { throw 'Refusing to overwrite signing output' }
    [IO.File]::WriteAllBytes($public, $certificate.Export([Security.Cryptography.X509Certificates.X509ContentType]::Cert))
    # CurrentUser Root protection prompts even through certutil. GitHub-hosted
    # Windows VMs run elevated; use machine trust only there, with an exact owned
    # thumbprint and finally cleanup. Never change user trust/security policies.
    Write-Output '[preview-signing] Adding owned temporary trust without UI.'
    & certutil.exe -f -addstore Root $public | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Noninteractive temporary trust import failed (certutil exit $LASTEXITCODE)" }
    $addedRoot = $true
    Write-Output '[preview-signing] Signing installer and verifying Authenticode.'
    $signed = Set-AuthenticodeSignature -LiteralPath $item.FullName -Certificate $certificate -HashAlgorithm SHA256 -IncludeChain Signer
    if ($signed.Status -ne 'Valid') { throw 'Authenticode signing failed' }
    $verified = Get-AuthenticodeSignature -LiteralPath $item.FullName
    if ($verified.Status -ne 'Valid' -or $verified.SignerCertificate.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256).ToLowerInvariant() -cne $sha) { throw 'Authenticode verification failed' }
    if ($null -ne $verified.TimeStamperCertificate) { throw 'Unexpected timestamp authority' }
    $record = @{ schema_version = 1; certificate_sha256 = $sha; package_sha256 = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant(); self_signed = $true; signature_valid = $true; timestamped = $false }
    [IO.File]::WriteAllText($receipt, ($record | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
} finally {
    # A failed root-store cleanup must not prevent private-key cleanup, and a
    # provider failure must not retain certificate handles or the PFX buffer.
    try {
        if ($addedRoot) {
            Write-Output '[preview-signing] Removing owned temporary trust without UI.'
            & certutil.exe -f -delstore Root $thumbprint | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "Noninteractive temporary trust cleanup failed (certutil exit $LASTEXITCODE)" }
        }
    } finally {
        try {
            if ($addedMy) { Remove-Item -LiteralPath "Cert:\CurrentUser\My\$thumbprint" -DeleteKey -Force -Confirm:$false }
        } finally {
            if ($null -ne $certificate) { $certificate.Dispose() }
            if ($null -ne $inspected) { $inspected.Dispose() }
            if ($null -ne $myStore) { $myStore.Close() }
            if ($null -ne $rootStore) { $rootStore.Close() }
            if ($null -ne $pfx) { [Array]::Clear($pfx, 0, $pfx.Length) }
        }
    }
}
