interface ExportPDFOptions {
  element: HTMLElement;
  filename: string;
  orientation?: 'portrait' | 'landscape';
}

function isAppleTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    (window.navigator as any).standalone === true ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches)
  );
}

async function deliverGeneratedPDF(pdf: any, safeFilename: string): Promise<void> {
  const isIOS = isAppleTouchDevice();
  const isStandalone = isStandalonePWA();

  if (isIOS || isStandalone) {
    const blob: Blob = pdf.output('blob');
    // Prefer native Share Sheet on iOS / Home Screen standalone PWA (allows 1-tap Save to Files, WhatsApp, Print)
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
      try {
        const file = new File([blob], safeFilename, { type: 'application/pdf' });
        const canShareFiles = typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });
        if (canShareFiles) {
          await navigator.share({
            files: [file],
            title: safeFilename,
          });
          return;
        }
      } catch (shareErr: any) {
        if (shareErr?.name === 'AbortError') return; // User intentionally closed Share Sheet
      }
    }

    if (!isStandalone && typeof window !== 'undefined') {
      const blobUrl = URL.createObjectURL(blob);
      const win = window.open(blobUrl, '_blank', 'noopener');
      if (win) {
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        return;
      }
      URL.revokeObjectURL(blobUrl);
    }
  }

  pdf.save(safeFilename);
}

/**
 * Downloads a DOM element as a high-quality, full-page A4 PDF.
 * Engineered to prevent iOS/WebKit canvas limits, Devanagari letter-spacing breaks,
 * mobile scroll cutoffs, and multi-page header/row slicing.
 */
export async function downloadElementAsPDF({
  element,
  filename,
  orientation = 'portrait',
}: ExportPDFOptions): Promise<void> {
  const [html2canvasModule, jsPDFModule] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);
  const html2canvas = html2canvasModule.default;
  const jsPDF = jsPDFModule.default;

  const isLandscape = orientation === 'landscape';
  const standardA4WidthPx = isLandscape ? 1123 : 794;

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-99999px';
  container.style.top = '0';
  container.style.width = `${standardA4WidthPx}px`;
  container.style.minWidth = `${standardA4WidthPx}px`;
  container.style.maxWidth = `${standardA4WidthPx}px`;
  container.style.background = '#FFFFFF';
  container.style.zIndex = '-99999';
  container.style.overflow = 'visible';
  container.style.boxSizing = 'border-box';
  container.style.pointerEvents = 'none';
  container.style.letterSpacing = 'normal';

  const clone = element.cloneNode(true) as HTMLElement;
  clone.classList.remove('hidden');
  clone.style.position = 'static';
  clone.style.left = '0';
  clone.style.top = '0';
  clone.style.display = 'block';
  clone.style.visibility = 'visible';
  clone.style.opacity = '1';
  clone.style.boxSizing = 'border-box';
  clone.style.width = `${standardA4WidthPx}px`;
  clone.style.minWidth = `${standardA4WidthPx}px`;
  clone.style.maxWidth = `${standardA4WidthPx}px`;
  clone.style.margin = '0';
  clone.style.boxShadow = 'none';
  clone.style.letterSpacing = 'normal';
  if (clone.id !== 'printable-receipt') {
    clone.style.border = 'none';
  }
  clone.style.background = '#FFFFFF';
  clone.style.height = 'auto';
  clone.style.overflow = 'visible';
  clone.style.transform = 'none';

  if (typeof window !== 'undefined') {
    const hindiEl = document.querySelector('.font-hindi');
    const resolvedHindiFont = hindiEl
      ? window.getComputedStyle(hindiEl).fontFamily
      : `'Noto Sans Devanagari', 'Mukta', 'Nirmala UI', 'Mangal', sans-serif`;
    clone.style.fontFamily = resolvedHindiFont;
  }

  // Normalize box-sizing and neutralize non-zero letter-spacing on non-mono descendants so Devanagari matras never detach
  clone.querySelectorAll('*').forEach((el) => {
    const htmlEl = el as HTMLElement;
    htmlEl.style.boxSizing = 'border-box';
    if (!htmlEl.classList.contains('font-mono')) {
      htmlEl.style.letterSpacing = '0px';
    }
  });

  clone.querySelectorAll('.print\\:block').forEach((el) => {
    el.classList.remove('hidden');
    (el as HTMLElement).style.display = 'block';
    (el as HTMLElement).style.visibility = 'visible';
  });

  container.appendChild(clone);
  document.body.appendChild(container);

  try {
    if (typeof document !== 'undefined' && (document as any).fonts && (document as any).fonts.ready) {
      try {
        await (document as any).fonts.ready;
      } catch {}
    }
    await new Promise((resolve) => setTimeout(resolve, 150));

    clone.querySelectorAll('img').forEach((img) => {
      img.style.border = 'none';
      img.style.outline = 'none';
      img.style.boxShadow = 'none';
      img.style.filter = 'none';
    });

    const images = Array.from(clone.querySelectorAll('img'));
    await Promise.all(
      images.map((img) => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
          setTimeout(resolve, 1500);
        });
      })
    );

    const renderHeight = Math.max(clone.scrollHeight, clone.offsetHeight, 600);
    // Cap canvas area well below iOS Safari WebKit ~16.77M px ceiling so large reports never turn blank white
    const maxCanvasArea = 12_000_000;
    const areaScale = Math.sqrt(maxCanvasArea / Math.max(1, standardA4WidthPx * renderHeight));
    const dimScale = Math.min(4096 / standardA4WidthPx, 12000 / renderHeight);
    const captureScale = Math.max(0.7, Math.min(2, areaScale, dimScale));

    const canvas = await html2canvas(clone, {
      scale: captureScale,
      useCORS: true,
      logging: false,
      backgroundColor: '#FFFFFF',
      width: standardA4WidthPx,
      height: renderHeight,
      windowWidth: standardA4WidthPx,
      windowHeight: Math.max(1200, renderHeight + 100),
      scrollX: 0,
      scrollY: 0,
      x: 0,
      y: 0,
    });

    const pdf = new jsPDF({
      orientation: isLandscape ? 'landscape' : 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const pdfPageWidth = isLandscape ? 297 : 210;
    const pdfPageHeight = isLandscape ? 210 : 297;
    const margin = 8;
    const maxUsableWidth = pdfPageWidth - margin * 2;
    const maxUsableHeight = pdfPageHeight - margin * 2;

    const pageRatio = maxUsableHeight / maxUsableWidth;
    const nominalPageHeightPx = standardA4WidthPx * pageRatio;
    const scale = canvas.width / standardA4WidthPx;

    // Exclude thead rows so 2-row table headers never get split between rows
    const cloneRect = clone.getBoundingClientRect();
    const candidateElements = Array.from(
      clone.querySelectorAll('tbody tr:not([data-no-break]), tr.pdf-row:not([data-no-break]), .page-break, [data-pdf-block]')
    );
    const safeDomBreakPoints: number[] = [];
    candidateElements.forEach((el) => {
      if (el.hasAttribute('data-pdf-block') && el.parentElement?.closest('[data-pdf-block]')) {
        return;
      }
      const r = el.getBoundingClientRect();
      const relTop = r.top - cloneRect.top;
      if (relTop > 20) {
        safeDomBreakPoints.push(Math.round(relTop));
      }
    });
    safeDomBreakPoints.sort((a, b) => a - b);

    const totalDomHeight = Math.max(clone.scrollHeight, clone.offsetHeight);

    if (totalDomHeight <= nominalPageHeightPx) {
      const imgWidth = maxUsableWidth;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', margin, margin, imgWidth, imgHeight, undefined, 'FAST');
    } else if (totalDomHeight <= nominalPageHeightPx * 1.1 && safeDomBreakPoints.length <= 22) {
      const naturalImgHeight = (canvas.height * maxUsableWidth) / canvas.width;
      const fitScale = Math.min(1, maxUsableHeight / naturalImgHeight);
      const drawWidth = maxUsableWidth * fitScale;
      const drawHeight = naturalImgHeight * fitScale;
      const xOffset = margin + (maxUsableWidth - drawWidth) / 2;
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', xOffset, margin, drawWidth, drawHeight, undefined, 'FAST');
    } else {
      let currentDomY = 0;
      let pageIndex = 0;

      while (currentDomY < totalDomHeight) {
        if (totalDomHeight - currentDomY < 10) break; // Avoid trailing blank whitespace page
        const targetDomY = currentDomY + nominalPageHeightPx;
        let breakDomY = totalDomHeight;

        if (targetDomY < totalDomHeight) {
          let chosenBreak = -1;
          for (let i = safeDomBreakPoints.length - 1; i >= 0; i--) {
            const pt = safeDomBreakPoints[i];
            if (pt <= targetDomY && pt > currentDomY + nominalPageHeightPx * 0.25) {
              chosenBreak = pt;
              break;
            }
          }
          breakDomY = chosenBreak !== -1 ? chosenBreak : targetDomY;
        }

        const sliceStartCanvasY = Math.round(currentDomY * scale);
        const sliceEndCanvasY = Math.min(canvas.height, Math.round(breakDomY * scale));
        const sliceHeightCanvas = Math.max(1, sliceEndCanvasY - sliceStartCanvasY);

        const pageCanvas = document.createElement('canvas');
        pageCanvas.width = canvas.width;
        pageCanvas.height = sliceHeightCanvas;
        const ctx = pageCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
          ctx.drawImage(
            canvas,
            0,
            sliceStartCanvasY,
            canvas.width,
            sliceHeightCanvas,
            0,
            0,
            canvas.width,
            sliceHeightCanvas
          );
        }

        const sliceHeightMm = (sliceHeightCanvas / canvas.width) * maxUsableWidth;
        const pageImgData = pageCanvas.toDataURL('image/jpeg', 0.95);

        if (pageIndex > 0) {
          pdf.addPage();
        }
        pdf.addImage(pageImgData, 'JPEG', margin, margin, maxUsableWidth, sliceHeightMm, undefined, 'FAST');

        pageIndex++;
        currentDomY = breakDomY;
      }
    }

    const safeFilename = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
    await deliverGeneratedPDF(pdf, safeFilename);
  } finally {
    if (document.body.contains(container)) {
      document.body.removeChild(container);
    }
  }
}

function sanitizeHtmlForPrint(source: HTMLElement): string {
  const clone = source.cloneNode(true) as HTMLElement;

  const dangerousTags = clone.querySelectorAll('script, iframe, object, embed');
  dangerousTags.forEach((el) => el.remove());

  const allElements = clone.querySelectorAll('*');
  allElements.forEach((el) => {
    const attrNames = el.getAttributeNames();
    for (const attr of attrNames) {
      const lower = attr.toLowerCase();
      const val = el.getAttribute(attr)?.trim().toLowerCase() || '';
      if (lower.startsWith('on') || val.startsWith('javascript:')) {
        el.removeAttribute(attr);
      }
    }
  });

  return clone.innerHTML;
}

function fallbackIsolatedWindowPrint(element: HTMLElement): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const host = document.createElement('div');
  host.className = 'print-isolated';
  host.innerHTML = sanitizeHtmlForPrint(element);
  document.body.classList.add('has-print-isolated');
  document.body.appendChild(host);

  const cleanup = () => {
    document.body.classList.remove('has-print-isolated');
    if (document.body.contains(host)) {
      document.body.removeChild(host);
    }
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 10000);
}

/**
 * Prints a document element directly via an isolated iframe.
 * On touch phones / iPads (where hidden iframe printing is blocked), exports via mobile PDF share/download flow.
 */
export function printDocumentDirectly(
  element: HTMLElement,
  title = 'POGH Document',
  isMultiPage = false,
  orientation: 'portrait' | 'landscape' = 'portrait'
): void {
  const isTouchMobile =
    typeof window !== 'undefined' &&
    (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
      isAppleTouchDevice() ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 1024));

  if (isTouchMobile) {
    const safeTitle = title.replace(/[^a-zA-Z0-9_\u0900-\u097F]/g, '_');
    downloadElementAsPDF({
      element,
      filename: `${safeTitle}.pdf`,
      orientation,
    }).catch((err) => {
      console.warn('Mobile direct PDF export failed, falling back to isolated window.print', err);
      fallbackIsolatedWindowPrint(element);
    });
    return;
  }

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '-9999px';
  iframe.style.width = orientation === 'landscape' ? '1400px' : '1024px';
  iframe.style.height = orientation === 'landscape' ? '900px' : '1024px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    if (document.body.contains(iframe)) {
      document.body.removeChild(iframe);
    }
    fallbackIsolatedWindowPrint(element);
    return;
  }

  const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'));
  let stylesHtml = '';
  styles.forEach((style) => {
    stylesHtml += style.outerHTML;
  });

  const cleanElement = element.cloneNode(true) as HTMLElement;
  cleanElement.classList.remove('hidden');
  cleanElement.style.display = 'block';
  cleanElement.style.visibility = 'visible';
  cleanElement.style.position = 'static';
  cleanElement.style.left = '0';
  cleanElement.style.top = '0';
  cleanElement.style.width = '100%';
  cleanElement.style.minWidth = '0';
  cleanElement.style.maxWidth = '100%';
  cleanElement.style.margin = '0';
  cleanElement.style.padding = '0';
  cleanElement.querySelectorAll('.print\\:block').forEach((el) => {
    el.classList.remove('hidden');
    (el as HTMLElement).style.display = 'block';
  });

  const escapedTitle = title.replace(/[<>&"']/g, (ch) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[ch] || ch)
  );
  const sanitizedContent = sanitizeHtmlForPrint(cleanElement);

  doc.open();
  doc.write(`
    <!DOCTYPE html>
    <html lang="hi" class="${typeof document !== 'undefined' ? document.documentElement.className : ''}">
      <head>
        <meta charset="utf-8">
        <title>${escapedTitle}</title>
        <link rel="preconnect" href="https://fonts.googleapis.com">
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
        <link href="https://fonts.googleapis.com/css2?family=Mukta:wght@400;500;600;700;800&family=Noto+Sans+Devanagari:wght@400;500;600;700;800&family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
        ${stylesHtml}
        <style>
          @page {
            size: A4 ${orientation};
            margin: ${orientation === 'landscape' ? '5mm 6mm 5mm 6mm' : '8mm 10mm 8mm 10mm'};
          }
          *, *::before, *::after {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color-adjust: exact !important;
            box-sizing: border-box;
            letter-spacing: 0px !important;
            -webkit-font-smoothing: antialiased !important;
            -moz-osx-font-smoothing: grayscale !important;
            text-rendering: optimizeLegibility !important;
          }
          html, body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            font-family: 'Noto Sans Devanagari', 'Mukta', 'Nirmala UI', 'Mangal', 'Segoe UI', -apple-system, BlinkMacSystemFont, Arial, sans-serif !important;
            height: auto !important;
            overflow: visible !important;
            color: #000000 !important;
            font-size: 11.5px;
            line-height: 1.35;
          }
          #print-root {
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 auto !important;
            padding: 0 !important;
            ${
              isMultiPage
                ? ''
                : 'page-break-after: avoid !important; page-break-inside: avoid !important; break-after: avoid !important; break-inside: avoid !important;'
            }
          }
          table {
            border-collapse: collapse !important;
            width: 100% !important;
          }
          th, td {
            color: #000000 !important;
          }
          tr {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
          .page-break {
            page-break-before: always !important;
            break-before: page !important;
          }
          .no-print {
            display: none !important;
          }
        </style>
      </head>
      <body>
        <div id="print-root">
          ${sanitizedContent}
        </div>
      </body>
    </html>
  `);
  doc.close();

  const triggerPrint = () => {
    const cleanup = () => {
      if (document.body.contains(iframe)) {
        document.body.removeChild(iframe);
      }
    };
    try {
      if (iframe.contentWindow) {
        iframe.contentWindow.onafterprint = cleanup;
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      }
    } catch (e) {
      console.warn('Iframe print failed, falling back to isolated window.print()', e);
      cleanup();
      fallbackIsolatedWindowPrint(element);
      return;
    }
    setTimeout(cleanup, 15000);
  };

  const iframeDoc = iframe.contentWindow?.document;
  const waitForImages = async (docRef: Document) => {
    const imgs = Array.from(docRef.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
          setTimeout(resolve, 1500);
        });
      })
    );
  };

  if (iframeDoc) {
    const fontsPromise =
      'fonts' in iframeDoc && iframeDoc.fonts.ready
        ? Promise.race([
            iframeDoc.fonts.ready.catch(() => {}),
            new Promise<void>((resolve) => setTimeout(resolve, 1500)),
          ])
        : Promise.resolve();
    Promise.all([fontsPromise, waitForImages(iframeDoc)]).then(() => {
      setTimeout(triggerPrint, 200);
    });
  } else {
    setTimeout(triggerPrint, 500);
  }
}
