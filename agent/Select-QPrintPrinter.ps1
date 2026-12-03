function Get-QPrintInstalledPrinters {
    Add-Type -AssemblyName System.Drawing
    [System.Drawing.Printing.PrinterSettings]::InstalledPrinters |
        Where-Object { $_ -and $_.Length -le 150 } | Sort-Object -Unique | Select-Object -First 32
}

function Select-QPrintWindowsPrinter {
    param([string[]]$Printers)
    if (-not $Printers.Count) { throw 'Windows has no printers installed. Add your printer in Windows and reopen QPrint setup.' }
    Add-Type -AssemblyName System.Windows.Forms
    $form = [Windows.Forms.Form]::new()
    $list = [Windows.Forms.ListBox]::new()
    $button = [Windows.Forms.Button]::new()
    try {
        $form.Text = 'Choose a printer for QPrint'
        $form.StartPosition = 'CenterScreen'
        $form.ClientSize = [Drawing.Size]::new(440, 286)
        $form.MinimizeBox = $false
        $list.Location = [Drawing.Point]::new(14, 14)
        $list.Size = [Drawing.Size]::new(412, 216)
        [void]$list.Items.AddRange($Printers)
        $default = [Drawing.Printing.PrinterSettings]::new().PrinterName
        $list.SelectedIndex = [Math]::Max(0, $list.Items.IndexOf($default))
        $button.Text = 'Use this printer'
        $button.Size = [Drawing.Size]::new(135, 34)
        $button.Location = [Drawing.Point]::new(291, 237)
        $button.DialogResult = [Windows.Forms.DialogResult]::OK
        $form.Controls.Add($list)
        $form.Controls.Add($button)
        $form.AcceptButton = $button
        if ($form.ShowDialog() -eq [Windows.Forms.DialogResult]::OK) { [string]$list.SelectedItem }
    } finally {
        $form.Dispose()
    }
}
