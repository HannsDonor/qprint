function Get-QPrintPairingId([Uri]$Server, [string]$PrinterName) {
    $identity = $Server.AbsoluteUri.TrimEnd('/') + "`n" + $PrinterName.ToUpperInvariant()
    $hasher = [Security.Cryptography.SHA256]::Create()
    try {
        $hash = $hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($identity))
        return [BitConverter]::ToString($hash, 0, 12).Replace('-', '').ToLowerInvariant()
    } finally {
        $hasher.Dispose()
    }
}

function Approve-QPrintReaderInBrowser([Uri]$Server, [string]$PrinterName) {
    $baseUrl = $Server.AbsoluteUri.TrimEnd('/')
    $endpoint = $baseUrl + '/api/agent/pairing'
    $request = Invoke-RestMethod -UseBasicParsing -Uri $endpoint -Method Post -TimeoutSec 10 -MaximumRedirection 0 `
        -ContentType 'application/json; charset=utf-8' -Body (@{ printerName = $PrinterName } | ConvertTo-Json -Compress)
    if ($request.ticket -notmatch '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$' -or $request.token -notmatch '^[A-Za-z0-9_-]{43}$' `
        -or $request.expiresIn -lt 1 -or $request.expiresIn -gt 300) {
        throw 'QPrint returned an invalid pairing request.'
    }

    $approvalUrl = $baseUrl + '/owner/queue/pair?ticket=' + [Uri]::EscapeDataString($request.ticket)
    Start-Process -FilePath $approvalUrl
    Write-Host 'Approve the printer in your browser. The reader will connect automatically.'
    $headers = @{ Authorization = 'Bearer ' + $request.token }
    $deadline = [DateTime]::UtcNow.AddSeconds($request.expiresIn)
    do {
        try {
            $response = Invoke-WebRequest -UseBasicParsing -Uri $endpoint -Method Post -TimeoutSec 8 -MaximumRedirection 0 -Headers $headers
            if ($response.StatusCode -eq 204) {
                return ConvertTo-SecureString -String $request.token -AsPlainText -Force
            }
        } catch {
            $failure = $_.Exception.Response
            $status = if ($failure) { [int]$failure.StatusCode } else { 0 }
            if ($status -eq 409) { throw 'The shop pairing changed. Start the reader again to approve a new request.' }
            if ($status -eq 410) { break }
            if ($status -ge 400 -and $status -lt 500 -and $status -ne 423) { throw }
        }
        Start-Sleep -Seconds 3
    } while ([DateTime]::UtcNow -lt $deadline)

    throw 'The printer approval window expired. Start the reader again when the printer and shop are ready.'
}

function Save-QPrintReaderToken([string]$Path, [SecureString]$Token) {
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path))
    $temporaryPath = $Path + '.tmp'
    [IO.File]::WriteAllText($temporaryPath, (ConvertFrom-SecureString -SecureString $Token))
    Move-Item -LiteralPath $temporaryPath -Destination $Path -Force
}

function Format-QPrintWindowsArgument([string]$Value) {
    '"' + ($Value -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}

function Get-QPrintBackgroundReader([string]$ReaderPath, [Uri]$Server, [string]$PrinterName, [string]$PdfRenderer) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = if ($PSVersionTable.PSEdition -eq 'Desktop') { Join-Path $PSHOME 'powershell.exe' } else { Join-Path $PSHOME 'pwsh.exe' }
    $start.WorkingDirectory = Split-Path -LiteralPath $ReaderPath
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $arguments = @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
        '-File', (Format-QPrintWindowsArgument $ReaderPath), '-Server', (Format-QPrintWindowsArgument $Server.AbsoluteUri),
        '-PrinterName', (Format-QPrintWindowsArgument $PrinterName), '-RememberPairing', '-Background')
    if ($PdfRenderer) { $arguments += @('-PdfRenderer', (Format-QPrintWindowsArgument $PdfRenderer)) }
    $start.Arguments = $arguments -join ' '
    return $start
}

function Save-QPrintStartupShortcut([string]$Directory, [string]$PairingId, [Diagnostics.ProcessStartInfo]$Reader) {
    if (-not $Directory -or -not (Test-Path -LiteralPath $Directory -PathType Container)) { throw 'The Windows Startup folder was not found.' }

    $hostPath = Join-Path ([Environment]::SystemDirectory) 'wscript.exe'
    $launcher = Join-Path $Reader.WorkingDirectory 'Start-QPrintReaderHidden.js'
    $command = (Format-QPrintWindowsArgument $Reader.FileName) + ' ' + $Reader.Arguments
    $arguments = @('//B', '//NoLogo', '//E:JScript', (Format-QPrintWindowsArgument $launcher), (Format-QPrintWindowsArgument $command)) -join ' '
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut((Join-Path $Directory "QPrint Printer Reader $PairingId.lnk"))
    if ($shortcut.TargetPath -ieq $hostPath -and $shortcut.Arguments -ceq $arguments) { return }
    $shortcut.TargetPath = $hostPath
    $shortcut.Arguments = $arguments
    $shortcut.WorkingDirectory = $Reader.WorkingDirectory
    $shortcut.Description = 'Start the paired QPrint printer reader quietly at Windows sign-in'
    $shortcut.Save()
}
