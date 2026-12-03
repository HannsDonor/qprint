function ConvertFrom-QPrintWindowsPdf([string]$Pdf, [string]$Directory, [scriptblock]$OnProgress) {
    if ($PSVersionTable.PSEdition -ne 'Desktop') {
        throw 'Start the reader with Windows PowerShell to use the built-in PDF renderer.'
    }

    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $pdfType = [Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
    $optionsType = [Windows.Data.Pdf.PdfPageRenderOptions,Windows.Data.Pdf,ContentType=WindowsRuntime]
    $encoderType = [Windows.Graphics.Imaging.BitmapEncoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]

    # Windows PowerShell needs explicit WinRT task overloads for these projected objects.
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Length -eq 1
    }
    $loadTask = ($asTask | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }).MakeGenericMethod($pdfType)
    $renderTask = $asTask | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' }

    $inputFile = [IO.File]::OpenRead($Pdf)
    try {
        $source = [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($inputFile)
        $pdfDocument = $loadTask.Invoke($null, @($pdfType::LoadFromStreamAsync($source))).GetAwaiter().GetResult()
        if ($pdfDocument.PageCount -lt 1) {
            throw 'The PDF has an invalid page count.'
        }

        for ($index = 0; $index -lt $pdfDocument.PageCount; $index++) {
            $page = $pdfDocument.GetPage($index)
            try {
                $options = $optionsType::new()
                $options.BitmapEncoderId = $encoderType::PngEncoderId
                if ($page.Size.Width -gt $page.Size.Height) { $options.DestinationWidth = 1800 }
                else { $options.DestinationHeight = 1800 }

                $pagePath = Join-Path $Directory ('page-' + ($index + 1) + '.png')
                $outputFile = [IO.File]::Create($pagePath)
                try {
                    $target = [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($outputFile)
                    [void]$renderTask.Invoke($null, @($page.RenderToStreamAsync($target, $options))).GetAwaiter().GetResult()
                    if ($outputFile.Length -eq 0) { throw 'Windows could not render a page of this PDF.' }
                } finally {
                    $outputFile.Dispose()
                }
                $pagePath
                if ($OnProgress) { & $OnProgress }
            } finally {
                $page.Dispose()
            }
        }
    } finally {
        $inputFile.Dispose()
    }
}
