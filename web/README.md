# QPrint

QPrint lets customers upload PDFs, Word (.docx), JPG, or PNG files and use one order QR at any participating print shop. The shop directory lists open shops and starting prices.

## Local setup

1. Start MySQL from XAMPP and make sure the `qprint_db` schema is imported. For an existing database, run [`qprint_printing_pricing_migration.sql`](../qprint_printing_pricing_migration.sql) once to add the finishing-price table.
2. Copy `.env.example` to `.env.local`, set `SESSION_PASSWORD` to a random value of at least 32 characters (for example, `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), and set the MySQL connection values if they differ from the XAMPP defaults.
3. Install dependencies and start the site:

```powershell
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Start a customer order at [http://localhost:3000/order](http://localhost:3000/order).

JPG and PNG files become one printable page each. Customers can choose the sheet size and check how the image fits in the preview. Word uploads are converted to PDF by LibreOffice on the server before checkout, so customers can verify the resulting page breaks and fonts. On Windows, QPrint uses LibreOffice's default Program Files installation. On Linux, make `soffice` available on the server's path. Set `QPRINT_LIBREOFFICE_PATH` in `.env.local` for a different installation. If LibreOffice is unavailable, customers can upload a PDF instead. Keep LibreOffice updated and run public deployments under a restricted account.

In Laragon, start MySQL. Run [Enable-QPrint-Laragon.cmd](scripts/Enable-QPrint-Laragon.cmd) once to set up quiet startup when Laragon opens. To start the site and open it directly, double-click [Open-QPrint.vbs](scripts/Open-QPrint.vbs). It opens the browser once QPrint is listening at [http://127.0.0.1:3000](http://127.0.0.1:3000). Startup logs are in `storage/setup/qprint-startup.log`.

Apply [migration 006](migrations/006_portable_orders.sql) to an existing database before deploying this version. It allows a new order to wait for payment without a shop assignment.

Uploaded PDFs are validated and stored under the ignored `storage/documents/` directory, outside `public/`. The order API saves a print job and its settings and returns a QR token. The database stores the token's SHA-256 hash. The counter scan prices the order using the shop's current rates. Confirming payment assigns the order, saves the rate and payment records, and adds the order to the shop's queue in one transaction. Orders already assigned to a shop use their saved prices.

Apply [migration 013](migrations/013_mixed_paper_orders.sql), or run [Apply-QPrintQueueMigration.cmd](scripts/Apply-QPrintQueueMigration.cmd) against the local database, before using this version. **Use document sizes** keeps the paper sizes of selected pages in a single order. **Paper by file** lets the customer override a file's size. The queue groups pages by size in the order each size first appears. Staff check each run, confirm the next paper when prompted, and mark the order ready after checking the last run. The order uses one QR and one payment.

Shop owners can register at `/register/shop` or sign in at `/login`. Registration creates the owner account, shop profile, and Document Printing service in a single MySQL transaction. The owner dashboard at `/owner` and catalog at `/owner/services` are scoped to the signed-in user's shop. Every shop uses the same 16 print combinations (four paper sizes, two color modes, and single- or double-sided printing); owners set the per-page rates. Optional photocopying, lamination, binding, and other services are managed separately. Shops appear in Find a Shop after their print rates are saved. Owners configure supported paper sizes, four document-printing rates (black-and-white/colored, single-/double-sided), and optional stapled or laminated finishing charges. Paper size and orientation do not change the base rate; copies multiply the per-page price. Existing orders keep their price snapshots. Owners whose shop profile has been cleared can sign in with their existing account and add a new shop. Owner sessions use an encrypted, HTTP-only cookie shared across the site, expire after five hours, and can be ended immediately with Sign out; configure a private `SESSION_PASSWORD` before deployment.

## Counter mode and GCash

Run [`migrations/001_shop_payment_qr.sql`](migrations/001_shop_payment_qr.sql) against the QPrint database to enable payment QR storage. The shop owner can save a PNG or JPG of the shop's GCash QR in **Services & pricing**.

Apply [migration 008](migrations/008_paymongo_qr_payments.sql) before connecting a shop to PayMongo. Set `PAYMONGO_SHOPS` in the server's private environment as a JSON object keyed by QPrint shop ID.

```dotenv
PAYMONGO_SHOPS='{"1":{"publicKey":"pk_test_...","secretKey":"sk_test_...","webhookSecret":"..."}}'
```

Register the `payment.paid` event on each connected shop's PayMongo account at `https://your-qprint-host/api/paymongo/webhook/1`. Replace `1` with the matching shop ID, save the signing secret in that shop's configuration, and restart QPrint. Use matching test credentials while testing. Use live credentials and the live endpoint's signing secret when the shop is ready to accept money.

At the counter, look up the order, choose **QR Ph · GCash and banking apps**, then generate its payment QR. It uses the quoted total and lasts five minutes. A verified payment enters the paid queue and updates **Track order**. Cash is confirmed by staff, and unconnected shops can use their current manual GCash QR.

Allow camera access on HTTPS or localhost. The **Scanner** switch in the owner header controls one camera across the dashboard, services, orders, scanner, queue and storefront editor. Turning it off keeps it off until you turn it back on. The customer display and printer setup pages never start the camera. Use **QR scanner** for the camera preview, camera selection, QR image upload or manual entry.

Present a QPrint order QR to open **Review payment** or **Confirm handover** on the current page. Scanning pauses during review. After payment, owners can follow **View in queue** to the paid order on the separate **Printing queue** page. Only restricted counter sessions have an inline queue. An idle quote closes after two minutes for cash or five minutes for GCash. Use **Keep quote open** during the warning or **Refresh price** to update a quote without rescanning. When staff choose **GCash**, the shop's saved QR is displayed for the customer. Staff confirm after receiving payment.

## Live Windows printer queue

Apply [`migrations/002_shop_printer_monitor.sql`](migrations/002_shop_printer_monitor.sql) and [`migrations/004_printer_browser_pairing.sql`](migrations/004_printer_browser_pairing.sql) to the QPrint database. Start the reader on the Windows PC connected to the printer. On first launch, it opens QPrint in a browser for the shop owner to sign in and select **Approve printer**. One Windows reader can be paired per shop.

For development, run the reader from the project root. It uses the Windows default printer unless `-PrinterName` is supplied. For a hosted QPrint site, pass its HTTPS URL with `-Server`.

```powershell
.\agent\Watch-QPrintPrinter.ps1 -PrinterName 'HP Smart Tank 520_540 series' -RememberPairing
```

On the shop PC, run [Start-QPrintPrinter.cmd](../agent/Start-QPrintPrinter.cmd), choose a printer, and approve the connection. At Windows sign-in QPrint starts the printer connection quietly. Use **Printer settings** in **Printing queue** to choose another installed printer. The counter checks the selected printer's reported paper sizes and color support and confirms that the files are available before payment.

Use `-RememberPairing` when running the script directly in a terminal to keep foreground diagnostics visible and save the pairing for future Windows sign-ins. Add `-Probe` to read the printer locally without a token or network request. The reader reports the job IDs, status, and counts from the Windows spooler. QPrint receives the order code when it appears in a Windows job title.

Expand a paid order to see print settings and download the files. Print from Windows using those settings. The downloaded name starts with the QPrint order code, so QPrint can match it when the Windows job title includes the code. Open **Printer details** in the order and choose **Link to this order** if the title omits the code. Click **Mark ready for pickup** after checking the physical output. The queue shows page counts when reported by the printer.

## Print next and pickup tracking

Apply [`migrations/003_print_dispatch.sql`](migrations/003_print_dispatch.sql) after the printer monitor migration. On the shop PC, use Windows PowerShell with `-PdfRenderer Windows` to send jobs using the built-in PDF renderer. You can also pass the path to Poppler's `pdftoppm.exe` if the shop uses it.

```powershell
.\agent\Watch-QPrintPrinter.ps1 -PrinterName 'HP Smart Tank 520_540 series' -PdfRenderer Windows -RememberPairing
```

Apply [migration 005](migrations/005_mixed_colors_and_auto_print.sql) for mixed-color orders and [migration 010](migrations/010_print_shop_automation.sql) for paper-aware printing. Restart the Windows reader after updating its files. The shop owner can turn on **Auto-print paid orders** at the top of **Printing queue**. It starts off by default.

Confirm the first paper size on the selected printer. When payment clears, the reader can send the next matching job as soon as Windows reports that the printer is idle. Short and Letter use the same size. Long and Legal are different. A different size needs one confirmation to continue, including for a retry. Manual mode keeps **Print next** for matching sizes.

QPrint remembers the staff confirmation because the Windows driver only lists supported sizes. Use **Reset paper** before changing the tray yourself. Changing printers, restarting the updated reader, requesting a test page or reporting a jam or empty tray clears the confirmation.

Apply [migration 007](migrations/007_counter_printer_automation.sql) after migration 003 and restart the updated Windows reader. Under **Printer settings**, the owner can use **Print A4 test page** while the printer is idle and loaded with A4 paper. If the printer reports that an order finished, the queue shows **Check prints**. Verify the physical pages before marking the order ready.

**Print next** sends one paid order. With auto-print enabled, the reader continues to the next paid order after a preparation failure. If a job might already have reached Windows, the queue waits for staff to check the output. Apply [migration 009](migrations/009_print_order_hold.sql) to enable **Put on hold** and continue with other orders when the printer is idle. On a local Windows setup, start MySQL and run [Apply-QPrintQueueMigration.cmd](scripts/Apply-QPrintQueueMigration.cmd). Staff can return to the held order to retry it or mark it ready after checking the prints.

Apply [migration 014](migrations/014_print_cancellation.sql) and restart the Windows reader to use **Cancel print** on QPrint jobs already sending or still in the Windows queue. The button is beside the order in **Printing queue**. After cancellation is confirmed, the order leaves the active queue and counter display. Open **Canceled prints** below the queue to review or retry the paid order while its files are available. Pending or unconfirmed cancellations stay visible in the queue. Check the output after canceling because the printer may finish pages it already received.

[Migration 010](migrations/010_print_shop_automation.sql) enables printer selection, matching print batches, and restart recovery. The local migration launcher includes it. Restart the Windows reader after updating it. Auto-print starts each batch with the oldest waiting order and can include up to four nearby orders using the same paper size. Each order goes to Windows as its own print job with its own print settings. When the next batch uses a different paper size, load it and confirm the paper in **Printing queue**. After a reader restart, QPrint resumes attempts that were still preparing and flags attempts that may have reached Windows for review.

The owner dashboard shows the day's cash and QR payments, plus the orders waiting to print or ready for pickup. The payment totals use Philippine time.

An order can include up to 20 unprotected PDFs, with a 20 MB limit per PDF and 50 MB total. Restart the Windows reader once after updating QPrint to print orders longer than 200 pages. **Automatic** checks the selected pages for color in the customer's browser. Customers can choose **Black & white** or **Color** as the default or use **Change color by page** to adjust individual pages and ranges. The counter calculates charges for black & white and color when the customer shows the QR. The reader keeps the PDF page order and repeats the same settings for each copy. The confirmation links to the customer's private live status page. Use **Counter display** to show order codes and statuses on a shop screen.

## Order deadlines and pickup

New order QR codes allow one hour from submission to pay. All PDFs in one order share a deadline. Confirming payment sets their deadline to seven days from payment. When the customer picks up the order, scan their order QR again and choose **Mark collected**, or use the same action in **Print orders**. QPrint removes the uploaded files 24 hours after pickup or seven days after payment, whichever comes first. Existing orders use their saved deadlines until the next applicable order action.

Owners can enable **Priority printing** in **Services & pricing** and set a fee per order, including ₱0. The review step shows the option for participating shops and includes the fee in the estimate. Once paid, a priority job moves ahead of standard jobs waiting to print.

Run [Apply-QPrintQueueMigration.cmd](scripts/Apply-QPrintQueueMigration.cmd) to apply [migration 011](migrations/011_customer_order_updates.sql) locally. The order link shows the estimated number of orders ahead. Customers can opt in to a one-time browser pickup alert on an HTTPS deployment or localhost. The alert goes out after staff mark the prints ready. QPrint removes subscriptions after delivery or expiry. Pickup alerts use the existing `SESSION_PASSWORD` to derive their signing key. A deployed shop can set `PICKUP_PUSH_CONTACT` to a mailto or HTTPS contact.

The shop loses PDF download access after collection. From the private tracking link, **Print again** creates a new unpaid QR with the same settings while the original upload is still available. The new order pays separately, uses the same stored PDFs, and inherits their existing deletion deadline. Once the files expire, the customer needs to upload their own copies.

During order review, **Preview on paper** fits the selected pages onto the chosen paper size and orientation. **Find a shop for this order** compares open shops, reported printer support, estimated prices, and current queue counts. The same QR works at any participating shop.

Run [Apply-QPrintQueueMigration.cmd](scripts/Apply-QPrintQueueMigration.cmd) to apply [migration 012](migrations/012_order_edits_and_shop_settings.sql). Customers can use **Edit order** on their tracking page before payment and keep the same QR. After an edit, refresh any open counter quote before accepting payment. Staff confirm the amount received in cash before the order can print.

Apply [migration 016](migrations/016_shop_storefronts.sql) and [migration 017](migrations/017_storefront_studio.sql) before publishing storefronts. The local migration launcher includes both. In **Storefront**, choose a template under **Design**, then use **Sections** to edit the header, upload up to six gallery photos, reorder sections or turn them off. Rates and weekly hours come from **Services & pricing**. The editor saves drafts in the current browser for the current shop revision. **Publish changes** makes the design public.

Under **Share**, publish a custom address and download a QR poster. Generate customer posters on the public domain because the QR includes the current site's address. Previous links and numeric shop addresses continue to work.

Owners set **Shop hours** and **Print presets** in **Services & pricing**. A preset saves paper size, orientation, and color for a PDF print job. Staff choose and apply it before payment. **Orders paused** overrides the schedule for new payments. The paid orders can still print and be collected.

Use **Reprint pages** after checking a paid order's printout. Count pages across the selected pages of all files in one copy. QPrint sends one copy of those pages and keeps the original payment and file deadlines.

## Optional Google sign-in and saved orders

Open **Saved orders** on the home or order page and choose **Sign in with Google**. While connected, QPrint backs up submitted orders, original documents, selected pages, and print settings directly to the account’s private Drive app folder (`drive.appdata`). Wait for **Order backed up to Google Drive** before closing the tab. On another browser or device, sign in to the same Google account, open a saved order, and choose **Restore as new draft**. The draft goes through the usual review and gets a new QR code after submission. **Track original order** uses the original order’s tracking link and its usual expiry rules.

Google access stays connected while the order page is open and can expire. Choose **Sign out** to clear the connection from QPrint. QPrint keeps access tokens in browser memory, and the order backup feature does not add a customer database account. Customers can still print as guests. The separate **Save a copy to Google Drive** button after checkout uses `drive.file` to put original files in visible **My Drive**. Those standalone copies, including previously saved copies, have no order record or settings attached.

1. In [Google Cloud Console](https://console.cloud.google.com/), enable the **Google Drive API** and configure the OAuth consent screen. If the app is **External** and in **Testing**, add the Google accounts you plan to test with as test users.
2. Create a **Web application** OAuth client. Add the exact QPrint origin to **Authorized JavaScript origins**, including the port for local development. For example, register `http://127.0.0.1:3000` if that's the address you open, and `http://localhost` and `http://localhost:3000` if you also use `localhost`. Register the HTTPS origin for a deployed site. This flow needs no redirect URI, API key, or client secret.
3. Set `NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID` to the client ID ending in `.apps.googleusercontent.com` in `.env.local`. Restart the dev server, or rebuild for deployment. Leaving the value blank hides the Drive option.
4. Sign in from **Saved orders**, place a sample order, and wait for the backup confirmation. Then open QPrint in a private window or on another device, sign in to the same account, and restore the order. Check the file, page ranges, and print settings in the new draft before submitting it.

## Project files

- `app/` — landing page, customer order flow, and API routes.
- `lib/db.ts` — MySQL connection pool.
- `storage/documents/` — private runtime PDF storage (not committed).
