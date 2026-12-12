param(
    [ValidateLength(1, 150)][string]$PrinterName,
    [Uri]$Server = 'http://127.0.0.1:3000',
    [string]$PdfRenderer,
    [switch]$RememberPairing,
    [switch]$Setup,
    [switch]$Background,
    [switch]$Probe,
    [switch]$Once
)

$ErrorActionPreference = 'Stop'
if ($Setup) { $RememberPairing = $true }
. (Join-Path $PSScriptRoot 'Select-QPrintPrinter.ps1')

if ($Setup -and -not $PrinterName) {
    $PrinterName = Select-QPrintWindowsPrinter -Printers @(Get-QPrintInstalledPrinters)
    if (-not $PrinterName) { return }
}
if (-not $PrinterName) {
    Add-Type -AssemblyName System.Drawing
    $defaultPrinter = [System.Drawing.Printing.PrinterSettings]::new()
    if (-not $defaultPrinter.IsValid) { throw 'Windows could not find its default printer.' }
    $PrinterName = $defaultPrinter.PrinterName
}

if (-not ('QPrint.WindowsSpooler' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace QPrint {
    public static class WindowsSpooler {
        [StructLayout(LayoutKind.Sequential)]
        public struct SystemTime {
            public ushort Year, Month, DayOfWeek, Day, Hour, Minute, Second, Milliseconds;

            public DateTime AsUtc() {
                return new DateTime(Year, Month, Day, Hour, Minute, Second, Milliseconds, DateTimeKind.Utc);
            }
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct Job {
            public uint Id;
            public string PrinterName, MachineName, UserName, Document, DataType, StatusText;
            public uint Status, Priority, Position, TotalPages, PagesPrinted;
            public SystemTime Submitted;
        }

        public sealed class Snapshot {
            public uint? Status;
            public Job[] Jobs;
        }

        [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
        private static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);

        [DllImport("winspool.drv", SetLastError = true)]
        private static extern bool ClosePrinter(IntPtr handle);

        [DllImport("winspool.drv", EntryPoint = "GetPrinterW", SetLastError = true)]
        private static extern bool GetPrinter(IntPtr handle, uint level, IntPtr buffer, uint size, out uint needed);

        [DllImport("winspool.drv", EntryPoint = "EnumJobsW", SetLastError = true)]
        private static extern bool EnumJobs(IntPtr handle, uint first, uint count, uint level, IntPtr buffer, uint size, out uint needed, out uint returned);

        [DllImport("winspool.drv", EntryPoint = "SetJobW", ExactSpelling = true, SetLastError = true)]
        private static extern bool SetJob(IntPtr handle, uint jobId, uint level, IntPtr job, uint command);

        public static Snapshot Read(string name) {
            IntPtr handle;
            if (!OpenPrinter(name, out handle, IntPtr.Zero)) throw new Win32Exception();
            try {
                return new Snapshot { Status = ReadStatus(handle), Jobs = ReadJobs(handle) };
            } finally {
                ClosePrinter(handle);
            }
        }

        public static bool Cancel(string name, string documentName) {
            const uint JobDeletingOrDeleted = 0x00000104;
            const uint JobPrinted = 0x00000080;
            const uint JobControlDelete = 5;
            IntPtr handle;
            if (!OpenPrinter(name, out handle, IntPtr.Zero)) throw new Win32Exception();
            try {
                foreach (Job job in ReadJobs(handle)) {
                    if (!String.Equals(job.Document, documentName, StringComparison.Ordinal)) continue;
                    if ((job.Status & JobDeletingOrDeleted) != 0) return true;
                    if ((job.Status & JobPrinted) != 0) return false;
                    if (!SetJob(handle, job.Id, 0, IntPtr.Zero, JobControlDelete)) throw new Win32Exception();
                    return true;
                }
                return false;
            } finally {
                ClosePrinter(handle);
            }
        }

        private static uint? ReadStatus(IntPtr handle) {
            uint needed;
            GetPrinter(handle, 6, IntPtr.Zero, 0, out needed);
            if (needed < 4 || needed > 4096) return null;
            IntPtr buffer = Marshal.AllocHGlobal((int)needed);
            try {
                if (!GetPrinter(handle, 6, buffer, needed, out needed)) return null;
                return unchecked((uint)Marshal.ReadInt32(buffer));
            } finally {
                Marshal.FreeHGlobal(buffer);
            }
        }

        private static Job[] ReadJobs(IntPtr handle) {
            uint needed, returned;
            if (EnumJobs(handle, 0, 50, 1, IntPtr.Zero, 0, out needed, out returned)) return new Job[0];
            if (Marshal.GetLastWin32Error() != 122) throw new Win32Exception();

            for (int attempt = 0; attempt < 3; attempt++) {
                uint size = needed;
                if (size > 8388608) throw new InvalidOperationException("Print queue result is too large.");
                IntPtr buffer = Marshal.AllocHGlobal((int)size);
                try {
                    if (EnumJobs(handle, 0, 50, 1, buffer, size, out needed, out returned)) {
                        Job[] jobs = new Job[returned];
                        int step = Marshal.SizeOf(typeof(Job));
                        for (int index = 0; index < jobs.Length; index++) {
                            jobs[index] = (Job)Marshal.PtrToStructure(IntPtr.Add(buffer, index * step), typeof(Job));
                        }
                        return jobs;
                    }
                    if (Marshal.GetLastWin32Error() != 122) throw new Win32Exception();
                } finally {
                    Marshal.FreeHGlobal(buffer);
                }
            }
            throw new InvalidOperationException("Print queue changed during the read.");
        }
    }
}
'@
}

function Get-PrinterLabel([uint32]$Flags) {
    if ($Flags -band 0x00000008) { return 'Paper jam' }
    if ($Flags -band 0x00000010) { return 'Out of paper' }
    if ($Flags -band 0x00001080) { return 'Offline' }
    if ($Flags -band 0x00000001) { return 'Paused' }
    if ($Flags -band 0x007E1866) { return 'Needs attention' }
    if ($Flags -band 0x00000400) { return 'Printing' }
    if ($Flags -band 0x0000E300) { return 'Busy' }
    if ($Flags -eq 0) { return 'No issue reported' }
    return 'Status unavailable'
}

function Get-JobLabel([uint32]$Flags) {
    if ($Flags -band 0x00000104) { return 'Canceled' }
    if ($Flags -band 0x00000040) { return 'Out of paper' }
    if ($Flags -band 0x00000020) { return 'Offline' }
    if ($Flags -band 0x00000202) { return 'Needs attention' }
    if ($Flags -band 0x00000001) { return 'Paused' }
    if ($Flags -band 0x00000080) { return 'Driver reports printed' }
    if ($Flags -band 0x00001000) { return 'Sent to printer' }
    if ($Flags -band 0x00000010) { return 'Printing' }
    if ($Flags -band 0x00000008) { return 'Spooling' }
    return 'Waiting'
}

function Read-QPrintSnapshot {
    $snapshot = [QPrint.WindowsSpooler]::Read($PrinterName)
    $jobs = @(foreach ($job in ($snapshot.Jobs | Sort-Object Position, Id | Select-Object -First 50)) {
        try { $submitted = $job.Submitted.AsUtc().ToString('yyyy-MM-ddTHH:mm:ss.fffZ') } catch { continue }
        $orderCode = if ($job.Document -match '(?i)\b(QP-[0-9a-f]{10})\b') { $Matches[1].ToUpperInvariant() } else { $null }
        $attemptId = if ($job.Document -cmatch '^QP-[A-F0-9]{10} \[([a-f0-9]{32})\]$') { $Matches[1] } else { $null }
        @{
            spoolId = $job.Id
            submitted = $submitted
            orderCode = $orderCode
            attemptId = $attemptId
            status = Get-JobLabel $job.Status
            totalPages = $job.TotalPages
            pagesPrinted = $job.PagesPrinted
        }
    })
    $status = if ($null -eq $snapshot.Status) { 'Status unavailable' } else { Get-PrinterLabel $snapshot.Status }
    if ($status -in 'Status unavailable', 'No issue reported' -and 'Printing' -in $jobs.status) { $status = 'Printing' }
    @{ name = $PrinterName; status = $status; jobs = $jobs; canCancelPrint = $true }
}

if ($Probe) {
    Read-QPrintSnapshot | ConvertTo-Json -Depth 5
    return
}

if ($PdfRenderer) {
    if ($PdfRenderer -ne 'Windows') {
        $rendererCommand = Get-Command $PdfRenderer -CommandType Application -ErrorAction SilentlyContinue
        if ($rendererCommand) {
            $PdfRenderer = $rendererCommand.Source
        } elseif ([IO.Path]::GetFileName($PdfRenderer) -eq 'pdftoppm.exe' -and $PSVersionTable.PSEdition -eq 'Desktop') {
            $PdfRenderer = 'Windows'
        } else {
            throw 'The PDF renderer could not be found.'
        }
    }
    if ($PdfRenderer -eq 'Windows') {
        if ($PSVersionTable.PSEdition -ne 'Desktop') { throw 'Use Windows PowerShell for the built-in PDF renderer.' }
        . (Join-Path $PSScriptRoot 'Render-QPrintWindowsPdf.ps1')
    }
    . (Join-Path $PSScriptRoot 'Print-QPrintPdf.ps1')
}

if (-not $Server.IsAbsoluteUri -or $Server.UserInfo -or $Server.Query -or $Server.Fragment -or
    ($Server.Scheme -ne 'https' -and ($Server.Scheme -ne 'http' -or -not $Server.IsLoopback))) {
    throw 'Use an HTTPS QPrint URL or an HTTP localhost URL.'
}

$secureToken = $null
. (Join-Path $PSScriptRoot 'PrinterReaderPairing.ps1')
if ($RememberPairing) {
    $pairingId = Get-QPrintPairingId $Server $PrinterName
    $pairingDirectory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'QPrint\PrinterReaders'
    $pairingFile = Join-Path $pairingDirectory "$pairingId.token"
    if ($Background -and $env:USERPROFILE -and -not (Test-Path -LiteralPath $pairingFile -PathType Leaf)) {
        # A process with redirected app data can still reuse the signed-in user's pairing if Windows grants access.
        $profilePairingFile = Join-Path $env:USERPROFILE "AppData\Local\QPrint\PrinterReaders\$pairingId.token"
        if (Test-Path -LiteralPath $profilePairingFile -PathType Leaf) { $pairingFile = $profilePairingFile }
    }
    if (Test-Path -LiteralPath $pairingFile -PathType Leaf) {
        try { $secureToken = ConvertTo-SecureString -String ([IO.File]::ReadAllText($pairingFile)) }
        catch { if (-not $Background) { Write-Warning 'The saved pairing could not be read. Pair the reader again.' } }
    }
}
if (-not $secureToken) {
    if ($Background) { return }
    $secureToken = Approve-QPrintReaderInBrowser $Server $PrinterName
}
$tokenBuffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenBuffer) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenBuffer) }
if ($token -notmatch '^[A-Za-z0-9_-]{43}$') { throw 'This printer pairing is invalid. Start the reader again to approve it in your browser.' }
$endpoint = $Server.AbsoluteUri.TrimEnd('/') + '/api/agent/printer-status'
$dispatchEndpoint = $Server.AbsoluteUri.TrimEnd('/') + '/api/agent/dispatch'
$headers = @{ Authorization = "Bearer $token" }
$readerRunId = [Guid]::NewGuid().ToString('N')

function Get-QPrintPrinterInventory {
    $now = [DateTime]::UtcNow
    if ($script:lastInventoryName -ceq $PrinterName -and $script:inventoryExpires -gt $now) {
        return $script:printerInventory
    }
    $installed = @(try { Get-QPrintInstalledPrinters } catch { })
    $capabilities = $null
    if ($PdfRenderer -and $PrinterName -cin $installed) {
        try {
            $settings = [Drawing.Printing.PrinterSettings]::new()
            $settings.PrinterName = $PrinterName
            $capabilities = @{ paperSizes = @([QPrint.PdfPrinter]::SupportedPapers($PrinterName)); color = $settings.SupportsColor }
        } catch { }
    }
    $script:lastInventoryName = $PrinterName
    $script:inventoryExpires = $now.AddSeconds(10)
    $script:printerInventory = @{ installed = $installed; capabilities = $capabilities }
    return $script:printerInventory
}

function Publish-QPrintSnapshot($Report, [int]$TimeoutSec = 8) {
    $Report.readerRunId = $readerRunId
    $Report.canPrint = [bool]$PdfRenderer
    $Report.mixedColor = $Report.canPrint
    $Report.canTestPrint = $Report.canPrint
    $inventory = Get-QPrintPrinterInventory
    $Report.installed = $inventory.installed
    $Report.capabilities = $inventory.capabilities
    Invoke-RestMethod -UseBasicParsing -Method Post -Uri $endpoint -TimeoutSec $TimeoutSec -MaximumRedirection 0 -Headers $headers `
        -ContentType 'application/json; charset=utf-8' -Body ($Report | ConvertTo-Json -Depth 5 -Compress)
}

function Send-QPrintDispatch($Body, [int]$TimeoutSec = 15) {
    Invoke-RestMethod -UseBasicParsing -Method Post -Uri $dispatchEndpoint -TimeoutSec $TimeoutSec -MaximumRedirection 0 -Headers $headers `
        -ContentType 'application/json; charset=utf-8' -Body ($Body | ConvertTo-Json -Depth 5 -Compress)
}

function Update-QPrintPrintProgress($Command, [Diagnostics.Stopwatch]$Clock, [int]$TimeoutSec = 15) {
    if ($Command.testPrint -eq $true -or $Clock.Elapsed.TotalSeconds -lt 25) { return }
    $Clock.Restart()
    $Command.action = 'progress'
    Send-QPrintDispatch $Command $TimeoutSec
}

function Complete-QPrintCancellation($Attempt, [bool]$Aborted = $false) {
    if ($Attempt.attemptId -cnotmatch '^[a-f0-9]{32}$' -or $Attempt.jobCode -cnotmatch '^QP-[A-F0-9]{10}$') {
        throw 'The server returned an invalid print cancellation.'
    }
    $documentName = '{0} [{1}]' -f $Attempt.jobCode, $Attempt.attemptId
    try {
        $canceled = [QPrint.WindowsSpooler]::Cancel($PrinterName, $documentName) -or $Aborted
    } catch {
        $canceled = $false
    }
    Send-QPrintDispatch @{ action = 'cancel-result'; attemptId = $Attempt.attemptId; canceled = $canceled } | Out-Null
}

function Send-NextQPrintJob {
    $attempt = Send-QPrintDispatch @{ action = 'claim'; mixedColor = $true; testPrint = $true; readerRunId = $readerRunId }
    if (-not $attempt -or -not $attempt.attemptId) { return }
    $validJobCode = if ($attempt.testPrint -eq $true) { $attempt.jobCode -ceq 'QPrint test page' }
        else { $attempt.jobCode -cmatch '^QP-[A-F0-9]{10}$' }
    if ($attempt.attemptId -notmatch '^[a-f0-9]{32}$' -or $attempt.lease -notmatch '^[a-f0-9]{64}$' -or -not $validJobCode) {
        throw 'The server returned an invalid print attempt.'
    }
    $command = @{ attemptId = $attempt.attemptId; lease = $attempt.lease; action = 'pdf' }
    if ($attempt.testPrint -eq $true) { $command.testPrint = $true }
    $progressClock = [Diagnostics.Stopwatch]::StartNew()
    $onPagePrepared = { Update-QPrintPrintProgress $command $progressClock | Out-Null }
    $settings = $attempt.settings
    $directory = Join-Path ([IO.Path]::GetTempPath()) ('qprint-' + [Guid]::NewGuid().ToString('N'))
    $authorized = $false
    $aborted = $false
    $result = 'failed'
    $message = $null
    try {
        New-Item -ItemType Directory -Path $directory | Out-Null
        $pdf = Join-Path $directory 'selected.pdf'
        Invoke-WebRequest -UseBasicParsing -Method Post -Uri $dispatchEndpoint -TimeoutSec 90 -MaximumRedirection 0 -Headers $headers `
            -ContentType 'application/json; charset=utf-8' -Body ($command | ConvertTo-Json -Compress) -OutFile $pdf
        $validationColor = if ($settings.color -eq 'mixed') { 'colored' } else { $settings.color }
        [QPrint.PdfPrinter]::Validate($PrinterName, $settings.paper, $validationColor, $settings.orientation)
        $pages = @(
            if ($PdfRenderer -eq 'Windows') { ConvertFrom-QPrintWindowsPdf $pdf $directory $onPagePrepared }
            else { ConvertFrom-QPrintPdf $PdfRenderer $pdf $directory $onPagePrepared }
        )
        [string[]]$pageColors = @()
        if ($settings.color -eq 'mixed') {
            $pageColors = @($settings.pageColors)
            if ($pageColors.Count -ne $pages.Count -or @($pageColors | Where-Object { $_ -cnotin @('colored', 'black_white') }).Count -gt 0) {
                throw 'The color settings do not match the selected PDF pages.'
            }
        }
        $current = Read-QPrintSnapshot
        if ($current.status -ne 'No issue reported' -or $current.jobs.Count -gt 0) {
            Publish-QPrintSnapshot $current | Out-Null
            $command.action = 'release'
            Send-QPrintDispatch $command | Out-Null
            return
        }
        Publish-QPrintSnapshot $current | Out-Null
        $command.action = 'begin'
        Send-QPrintDispatch $command | Out-Null
        $authorized = $true
        $progressClock.Restart()
        $reportClock = [Diagnostics.Stopwatch]::StartNew()
        $shouldCancel = [Func[bool]]{
            if ($attempt.testPrint -eq $true -or $reportClock.Elapsed.TotalSeconds -lt 3) { return $false }
            $reportClock.Restart()
            try {
                $reported = Publish-QPrintSnapshot (Read-QPrintSnapshot) 2
                if ($reported.cancelPrint.attemptId -ceq $attempt.attemptId) { return $true }
            } catch { }
            try { return (Update-QPrintPrintProgress $command $progressClock 2).cancelPrint -eq $true }
            catch { return $false }
        }
        $documentName = if ($attempt.testPrint -eq $true) { $attempt.jobCode } else { '{0} [{1}]' -f $attempt.jobCode, $attempt.attemptId }
        $aborted = -not [QPrint.PdfPrinter]::Send($PrinterName, $documentName, $settings.paper, $settings.color, $settings.orientation,
            [int]$settings.copies, [string[]]$pages, $pageColors, $shouldCancel)
        $result = 'submitted'
    } catch {
        $result = if ($authorized) { 'review' } else { 'failed' }
        $message = if ($authorized) { 'Check Windows and the physical output. Printing may have started.' } else { $_.Exception.GetBaseException().Message }
        Write-Warning ('Print attempt needs attention for ' + $attempt.jobCode + '.')
    } finally {
        if (Test-Path -LiteralPath $directory) {
            Get-ChildItem -LiteralPath $directory -File | ForEach-Object { Remove-Item -LiteralPath $_.FullName -ErrorAction SilentlyContinue }
            Remove-Item -LiteralPath $directory -ErrorAction SilentlyContinue
        }
    }
    if ($aborted) {
        Complete-QPrintCancellation $attempt $true
        return
    }
    $command.action = 'finish'
    $command.state = $result
    $command.message = $message
    Send-QPrintDispatch $command | Out-Null
}

function Get-QPrintRetryWarning([string]$Stage, $Response) {
    if (-not $Response) {
        return "QPrint $Stage failed without an HTTP response. Check that the site is running at $Server. Retrying every 8 seconds."
    }
    $status = [int]$Response.StatusCode
    if ($Stage -eq 'printer report' -and $status -eq 503) {
        return 'QPrint could not save the printer report (HTTP 503). Check MySQL in Laragon and the QPrint server log. Retrying every 8 seconds.'
    }
    return "QPrint $Stage returned HTTP $status. Check the QPrint server log. Retrying every 8 seconds."
}

$connected = $false
$checkedPrintRecovery = $false
$lastRetryWarning = $null
$printerReadFailed = $false
$savePairing = $RememberPairing -and -not $Background -and -not $Once
$readerMutex = if ($RememberPairing) { [Threading.Mutex]::new($false, "Local\QPrintPrinter-$pairingId") }
$hasLock = $false
try {
    if ($Setup) {
        $reader = Get-QPrintBackgroundReader $PSCommandPath $Server $PrinterName $PdfRenderer
        Save-QPrintReaderToken $pairingFile $secureToken
        Save-QPrintStartupShortcut ([Environment]::GetFolderPath('Startup')) $pairingId $reader
        $process = [Diagnostics.Process]::Start($reader)
        $process.Dispose()
        Write-Host 'QPrint printer reader started in the background.'
        return
    }
    if ($readerMutex) {
        try { $hasLock = $readerMutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $hasLock = $true }
        if (-not $hasLock) {
            if (-not $Background) { Write-Host 'The QPrint reader is already running for this printer.' }
            return
        }
    }
    if ($Background -and $RememberPairing) {
        try {
            $reader = Get-QPrintBackgroundReader $PSCommandPath $Server $PrinterName $PdfRenderer
            Save-QPrintStartupShortcut ([Environment]::GetFolderPath('Startup')) $pairingId $reader
        } catch {
            # Keep running even if Windows prevents an existing shortcut from being updated.
        }
    }
    do {
        $stage = 'printer report'
        try {
            try {
                $report = Read-QPrintSnapshot
                $printerReadFailed = $false
            } catch {
                $report = @{ name = $PrinterName; status = 'Status unavailable'; jobs = @() }
                if (-not $Background -and -not $printerReadFailed) {
                    Write-Warning 'Windows could not read this printer. Check its name and the Print Spooler service.'
                }
                $printerReadFailed = $true
            }
            $reported = Publish-QPrintSnapshot $report
            if ($savePairing) {
                $savePairing = $false
                try {
                    Save-QPrintReaderToken $pairingFile $secureToken
                    $reader = Get-QPrintBackgroundReader $PSCommandPath $Server $PrinterName $PdfRenderer
                    Save-QPrintStartupShortcut ([Environment]::GetFolderPath('Startup')) $pairingId $reader
                    Write-Host 'Pairing saved. The reader will start when you sign into Windows.'
                } catch {
                    Write-Warning ('Could not save the automatic startup setup. ' + $_.Exception.Message)
                }
            }
            if (-not $connected -and -not $Background) { Write-Host 'Printer reader connected. Leave this window open.' }
            $connected = $true
            $stage = 'print dispatch'
            if ($reported.printerName -is [string] -and $reported.printerName -and $reported.printerName -cne $PrinterName) {
                $PrinterName = $reported.printerName
            } elseif ($reported.cancelPrint) {
                Complete-QPrintCancellation $reported.cancelPrint
            } elseif ($PdfRenderer -and (-not $checkedPrintRecovery -or ($report.status -eq 'No issue reported' -and $report.jobs.Count -eq 0))) {
                Send-NextQPrintJob
                $checkedPrintRecovery = $true
            }
            $lastRetryWarning = $null
            if (-not $Once) { Start-Sleep -Seconds 3 }
        } catch {
            if ($stage -eq 'printer report') { $connected = $false }
            $response = $_.Exception.Response
            if ($response -and [int]$response.StatusCode -eq 401) {
                if ($RememberPairing) { Remove-Item -LiteralPath $pairingFile -ErrorAction SilentlyContinue }
                if ($Background) { return }
                throw 'The printer pairing was revoked. Start the reader again and approve it in your browser.'
            }
            if ($Once) { throw }
            if (-not $Background) {
                $warning = Get-QPrintRetryWarning $stage $response
                if ($warning -ne $lastRetryWarning) {
                    Write-Warning $warning
                    $lastRetryWarning = $warning
                }
            }
            Start-Sleep -Seconds 8
        }
    } while (-not $Once)
} finally {
    if ($hasLock) { $readerMutex.ReleaseMutex() }
    if ($readerMutex) { $readerMutex.Dispose() }
    $secureToken.Dispose()
}
