/* ============================================================
   ocr.js — OCR with region selection
   Users can draw a rectangle on the current canvas and OCR only that region.
   ============================================================ */
(function () {
    'use strict';
    let worker = null;
    let selRect = null;      // { x, y, w, h } in canvas coordinates
    let drawing = false;
    let dragStart = null;

    function initRegionSelector() {
        const canvas = document.getElementById('canvas');
        if (!canvas) return;

        canvas.style.cursor = 'crosshair';

        const toCanvasCoords = (e) => {
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width;
            const scaleY = canvas.height / rect.height;
            return {
                x: (e.clientX - rect.left) * scaleX,
                y: (e.clientY - rect.top) * scaleY
            };
        };

        const down = (e) => {
            if (!App.baseImage) return;
            drawing = true;
            dragStart = toCanvasCoords(e);
            selRect = null;
        };

        const move = (e) => {
            if (!drawing) return;
            const cur = toCanvasCoords(e);
            selRect = {
                x: Math.min(dragStart.x, cur.x),
                y: Math.min(dragStart.y, cur.y),
                w: Math.abs(cur.x - dragStart.x),
                h: Math.abs(cur.y - dragStart.y)
            };
            drawOverlay();
        };

        const up = () => {
            if (drawing && selRect && (selRect.w < 5 || selRect.h < 5)) selRect = null;
            drawing = false;
            drawOverlay();
        };

        canvas.addEventListener('mousedown', down);
        canvas.addEventListener('mousemove', move);
        canvas.addEventListener('mouseup', up);
        canvas.addEventListener('mouseleave', up);

        // Draw selection overlay on top of the canvas without disturbing the base image
        function drawOverlay() {
            // The base canvas holds the image. We'll add an absolutely positioned overlay canvas
            let overlay = document.getElementById('selOverlay');
            if (!overlay) {
                overlay = document.createElement('canvas');
                overlay.id = 'selOverlay';
                overlay.style.cssText = 'position:absolute;pointer-events:none;';
                canvas.parentElement.style.position = 'relative';
                canvas.parentElement.appendChild(overlay);
            }
            overlay.width = canvas.width;
            overlay.height = canvas.height;
            // Match display size
            overlay.style.width = canvas.offsetWidth + 'px';
            overlay.style.height = canvas.offsetHeight + 'px';
            overlay.style.left = canvas.offsetLeft + 'px';
            overlay.style.top = canvas.offsetTop + 'px';

            const octx = overlay.getContext('2d');
            octx.clearRect(0, 0, overlay.width, overlay.height);
            if (selRect) {
                // Dim outside region
                octx.fillStyle = 'rgba(28,26,21,0.55)';
                octx.fillRect(0, 0, overlay.width, overlay.height);
                octx.clearRect(selRect.x, selRect.y, selRect.w, selRect.h);
                // Draw border
                octx.strokeStyle = '#b9401a';
                octx.lineWidth = 3;
                octx.setLineDash([8, 4]);
                octx.strokeRect(selRect.x, selRect.y, selRect.w, selRect.h);
            }
        }

        // Expose for OCR handler
        window._ocrGetRegion = () => selRect;
        window._ocrClearRegion = () => { selRect = null; drawOverlay(); };
    }

    document.addEventListener('DOMContentLoaded', () => {
        const startBtn = document.getElementById('ocrStart');
        const copyBtn = document.getElementById('ocrCopy');
        const progress = document.getElementById('ocrProgress');
        const result = document.getElementById('ocrResult');
        const langSel = document.getElementById('ocrLang');

        // Initialize region selector when OCR panel opens
        const ocrPanel = document.querySelector('.tool-panel[data-tool="ocr"]');
        if (ocrPanel) {
            const observer = new MutationObserver(() => {
                if (ocrPanel.classList.contains('active')) initRegionSelector();
            });
            observer.observe(ocrPanel, { attributes: true, attributeFilter: ['class'] });
        }

        if (startBtn) {
            startBtn.addEventListener('click', async () => {
                if (!App.baseImage) { alert('Load an image first.'); return; }
                if (typeof Tesseract === 'undefined') {
                    alert('OCR library not loaded.');
                    return;
                }

                const lang = langSel.value;
                const region = window._ocrGetRegion && window._ocrGetRegion();

                progress.style.display = 'flex';
                progress.textContent = 'Loading OCR engine (first time ~10s)…';
                result.textContent = '';

                try {
                    if (worker) { try { await worker.terminate(); } catch (e) {} worker = null; }
                    worker = await Tesseract.createWorker(lang, 1, {
                        logger: (m) => {
                            if (m.status === 'recognizing text') {
                                progress.textContent = `Reading… ${Math.round(m.progress * 100)}%`;
                            }
                        }
                    });

                    let source;
                    if (region) {
                        // Extract the selected region into a new canvas
                        const canvas = App.getCurrentCanvas();
                        const c = document.createElement('canvas');
                        c.width = region.w;
                        c.height = region.h;
                        const ctx = c.getContext('2d');
                        ctx.drawImage(canvas, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
                        source = c.toDataURL('image/png');
                    } else {
                        source = App.getCurrentDataURL();
                    }

                    const { data: { text } } = await worker.recognize(source);
                    result.textContent = text.trim() || '(No text detected)';
                    progress.style.display = 'none';
                } catch (err) {
                    progress.textContent = 'Error: ' + (err.message || err);
                }
            });
        }

        if (copyBtn) {
            copyBtn.addEventListener('click', () => {
                const t = result.textContent;
                if (!t || t === '(No text extracted yet)' || t === '(No text detected)') return;
                navigator.clipboard.writeText(t).then(() => {
                    copyBtn.textContent = '✓ Copied';
                    setTimeout(() => copyBtn.textContent = 'Copy Text', 1800);
                });
            });
        }
    });
})();