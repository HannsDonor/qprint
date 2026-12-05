if (-not ('QPrint.PdfPrinter' -as [type])) {
    $printingReferences = if ($PSVersionTable.PSEdition -eq 'Desktop') { @('System.dll', 'System.Drawing.dll') } else {
        @((Join-Path $PSHOME 'ref\System.Runtime.dll'), [System.Drawing.Printing.PrintDocument].Assembly.Location,
            (Join-Path $PSHOME 'ref\System.Drawing.Primitives.dll'), (Join-Path $PSHOME 'ref\System.ComponentModel.Primitives.dll'),
            (Join-Path $PSHOME 'ref\System.Collections.dll'))
        foreach ($library in 'System.Private.Windows.GdiPlus.dll', 'System.Private.Windows.Core.dll') {
            $assembly = Join-Path $PSHOME $library
            if (Test-Path -LiteralPath $assembly) { $assembly }
        }
    }
    Add-Type -ReferencedAssemblies $printingReferences -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Printing;
using System.IO;

namespace QPrint {
    public static class PdfPrinter {
        private static PaperSize FindPaper(System.Collections.IEnumerable sizes, string paper) {
            int width, height;
            switch (paper) {
                case "A0": width = 3311; height = 4681; break;
                case "A1": width = 2339; height = 3311; break;
                case "A2": width = 1654; height = 2339; break;
                case "A3": width = 1169; height = 1654; break;
                case "A4": width = 827; height = 1169; break;
                case "A5": width = 583; height = 827; break;
                case "Long": width = 850; height = 1300; break;
                case "Short": case "Letter": width = 850; height = 1100; break;
                case "Legal": width = 850; height = 1400; break;
                default: throw new ArgumentException("Unknown paper size.");
            }
            foreach (PaperSize size in sizes) {
                if (Math.Abs(size.Width - width) <= 4 && Math.Abs(size.Height - height) <= 4) return size;
            }
            throw new InvalidOperationException("The printer driver does not offer " + paper + " paper.");
        }

        public static string[] SupportedPapers(string printer) {
            var settings = new PrinterSettings { PrinterName = printer };
            if (!settings.IsValid) throw new InvalidOperationException("The selected Windows printer is unavailable.");
            var result = new System.Collections.Generic.List<string>();
            var sizes = settings.PaperSizes;
            foreach (var paper in new[] { "A0", "A1", "A2", "A3", "A4", "A5", "Long", "Short", "Letter", "Legal" }) {
                try { FindPaper(sizes, paper); result.Add(paper); }
                catch (InvalidOperationException) { }
            }
            return result.ToArray();
        }

        private static PrintDocument Create(string printer, string paper, string color, string orientation) {
            PrintDocument document = new PrintDocument();
            try {
                document.PrinterSettings.PrinterName = printer;
                if (!document.PrinterSettings.IsValid) throw new InvalidOperationException("The selected Windows printer is unavailable.");
                if (color == "colored" && !document.PrinterSettings.SupportsColor) throw new InvalidOperationException("The printer driver reports no color support.");
                document.PrinterSettings.Copies = 1;
                if (document.PrinterSettings.CanDuplex) document.PrinterSettings.Duplex = Duplex.Simplex;
                document.DefaultPageSettings.PaperSize = FindPaper(document.PrinterSettings.PaperSizes, paper);
                document.DefaultPageSettings.Color = color == "colored";
                document.DefaultPageSettings.Landscape = orientation == "landscape";
                document.DefaultPageSettings.Margins = new Margins(0, 0, 0, 0);
                document.PrintController = new StandardPrintController();
                return document;
            } catch { document.Dispose(); throw; }
        }

        public static void Validate(string printer, string paper, string color, string orientation) {
            using (PrintDocument document = Create(printer, paper, color, orientation)) { }
        }

        public static bool Send(string printer, string name, string paper, string color, string orientation, int copies, string[] pages, string[] pageColors, Func<bool> shouldCancel) {
            if (pages.Length == 0 || copies < 1 || copies > 999) throw new ArgumentException("Invalid print pages or copies.");
            if (color == "mixed" && (pageColors == null || pageColors.Length != pages.Length ||
                Array.Exists(pageColors, value => value != "colored" && value != "black_white"))) {
                throw new ArgumentException("The selected color modes do not match the PDF pages.");
            }
            using (PrintDocument document = Create(printer, paper, color == "mixed" ? "colored" : color, orientation))
            using (ImageAttributes grayscale = new ImageAttributes()) {
                grayscale.SetColorMatrix(new ColorMatrix(new float[][] {
                    new float[] { .299f, .299f, .299f, 0, 0 },
                    new float[] { .587f, .587f, .587f, 0, 0 },
                    new float[] { .114f, .114f, .114f, 0, 0 },
                    new float[] { 0, 0, 0, 1, 0 },
                    new float[] { 0, 0, 0, 0, 1 }
                }));
                document.DocumentName = name;
                int next = 0;
                bool canceled = false;
                Func<bool> pageInColor = () => color == "mixed" ? pageColors[next % pages.Length] == "colored" : color == "colored";
                if (color == "mixed") document.QueryPageSettings += (sender, args) => {
                    args.PageSettings.Color = pageInColor();
                };
                document.PrintPage += (sender, args) => {
                    if (shouldCancel != null && shouldCancel()) {
                        canceled = args.Cancel = true;
                        return;
                    }
                    using (Image image = Image.FromFile(pages[next % pages.Length])) {
                        RectangleF area = args.Graphics.VisibleClipBounds;
                        if (area.Width <= 0 || area.Height <= 0) throw new InvalidOperationException("The printer has no printable area for this paper.");
                        float scale = Math.Min(area.Width / image.Width, area.Height / image.Height);
                        float width = image.Width * scale, height = image.Height * scale;
                        RectangleF target = new RectangleF(area.X + (area.Width - width) / 2, area.Y + (area.Height - height) / 2, width, height);
                        if (pageInColor()) args.Graphics.DrawImage(image, target);
                        else args.Graphics.DrawImage(image, Rectangle.Round(target), 0, 0, image.Width, image.Height, GraphicsUnit.Pixel, grayscale);
                    }
                    next++;
                    args.HasMorePages = next < pages.Length * copies;
                };
                document.Print();
                if (!canceled && next != pages.Length * copies) throw new IOException("Windows ended the job before all pages were sent.");
                return !canceled;
            }
        }
    }
}
'@
}

function ConvertFrom-QPrintPdf([string]$Renderer, [string]$Pdf, [string]$Directory, [scriptblock]$OnProgress) {
    $prefix = Join-Path $Directory 'page'
    $options = @('-png', '-cropbox', '-scale-to', '1800', ('"' + $Pdf + '"'), ('"' + $prefix + '"'))
    $process = Start-Process -FilePath $Renderer -ArgumentList $options -WindowStyle Hidden -PassThru
    try {
        $previousCount = 0
        while (-not $process.WaitForExit(5000)) {
            $count = @(Get-ChildItem -LiteralPath $Directory -File -Filter 'page-*.png').Count
            if ($OnProgress -and $count -gt $previousCount) { & $OnProgress }
            $previousCount = $count
        }
        if ($process.ExitCode -ne 0) { throw 'The PDF renderer could not prepare these pages.' }
    } finally {
        if (-not $process.HasExited) {
            $process.Kill()
            [void]$process.WaitForExit(5000)
        }
        $process.Dispose()
    }
    $pages = @(Get-ChildItem -LiteralPath $Directory -Filter 'page-*.png' | Sort-Object { [int]($_.BaseName -replace '^page-', '') })
    if ($pages.Count -eq 0) { throw 'The PDF renderer returned an invalid page count.' }
    return $pages.FullName
}
