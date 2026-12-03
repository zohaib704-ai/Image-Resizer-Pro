/* ============================================================
   batch.js — Multi-image batch compression
   Adds a "Batch Compress" panel that processes multiple images
   in memory, with per-file size comparison and quality control.
   ============================================================ */
(function () {
    'use strict';

    const Batch = {
        files: [],           // { file, name, originalSize, preview, outBlob, outSize }
        quality: 0.8,
        format: 'image/jpeg',

        async addFiles(fileList) {
            for (const file of fileList) {
                if (!file.type.startsWith('image/')) continue;
                const preview = URL.createObjectURL(file);
                this.files.push({
                    file, name: file.name,
                    originalSize: file.size,
                    preview,
                    outBlob: null,
                    outSize: null
                });
            }
            this.render();
        },

        removeFile(index) {
            const f = this.files[index];
            if (f) {
                URL.revokeObjectURL(f.preview);
                if (f.outBlob) URL.revokeObjectURL(f.outUrl);
            }
            this.files.splice(index, 1);
            this.render();
        },

        clear() {
            this.files.forEach(f => {
                URL.revokeObjectURL(f.preview);
                if (f.outUrl) URL.revokeObjectURL(f.outUrl);
            });
            this.files = [];
            this.render();
        },

        async compressAll() {
            const q = this.quality;
            const fmt = this.format;
            const results = [];

            for (const f of this.files) {
                const compressed = await this._compressFile(f.file, q, fmt);
                if (f.outUrl) URL.revokeObjectURL(f.outUrl);
                f.outBlob = compressed.blob;
                f.outSize = compressed.blob.size;
                f.outUrl = URL.createObjectURL(compressed.blob);
                f.outDimensions = compressed.dimensions;
                results.push(f);
            }
            this.render();
            return results;
        },

        _compressFile(file, quality, format) {
            return new Promise((resolve) => {
                const img = new Image();
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext('2d');
                    if (format === 'image/jpeg') {
                        ctx.fillStyle = '#ffffff';
                        ctx.fillRect(0, 0, canvas.width, canvas.height);
                    }
                    ctx.drawImage(img, 0, 0);
                    canvas.toBlob((blob) => {
                        resolve({
                            blob,
                            dimensions: { w: img.width, h: img.height }
                        });
                    }, format, quality);
                };
                img.src = URL.createObjectURL(file);
            });
        },

        downloadAll() {
            const ready = this.files.filter(f => f.outBlob);
            if (ready.length === 0) { alert('Compress first.'); return; }
            ready.forEach(f => {
                const a = document.createElement('a');
                const ext = this.format.split('/')[1];
                a.download = f.name.replace(/\.[^.]+$/, '') + `-compressed.${ext}`;
                a.href = f.outUrl;
                a.click();
            });
        },

        render() {
            // Mobile debug banner
            let dbg = document.getElementById('mobile-debug');
            if (!dbg) {
                dbg = document.createElement('div');
                dbg.id = 'mobile-debug';
                dbg.style.cssText = 'position:fixed;bottom:10px;left:10px;background:#000;color:#0f0;padding:8px 12px;z-index:99999;font-size:13px;border-radius:6px;';
                document.body.appendChild(dbg);
            }
            dbg.textContent = `Files in array: ${this.files.length}`;

            const list = document.getElementById('batchList');
            const stats = document.getElementById('batchStats');
            if (!list) return;

            if (this.files.length === 0) {
                list.innerHTML = '<p class="hint">No files selected. Click "Add Images" above.</p>';
                if (stats) stats.textContent = '';
                return;
            }

            let totalIn = 0, totalOut = 0, done = 0;
            list.innerHTML = this.files.map((f, i) => {
                totalIn += f.originalSize;
                if (f.outSize) { totalOut += f.outSize; done++; }
                const saved = f.outSize
                    ? Math.round((1 - f.outSize / f.originalSize) * 100)
                    : null;
                return `
                <div class="batch-item">
                    <img src="${f.preview}" alt="" class="batch-thumb">
                    <div class="batch-info">
                        <div class="batch-name mono">${this._esc(f.name)}</div>
                        <div class="batch-size mono">
                            ${this._fmt(f.originalSize)}
                            ${f.outSize ? ` → <strong>${this._fmt(f.outSize)}</strong>` : ''}
                            ${saved !== null ? `<span class="batch-saved">−${saved}%</span>` : ''}
                        </div>
                    </div>
                    <button class="batch-remove" data-index="${i}" aria-label="Remove">✕</button>
                </div>`;
            }).join('');

            if (stats) {
                if (done > 0) {
                    const totalSaved = Math.round((1 - totalOut / totalIn) * 100);
                    stats.innerHTML = `
                        <span><strong>${done}/${this.files.length}</strong> compressed</span>
                        <span>${this._fmt(totalIn)} → <strong>${this._fmt(totalOut)}</strong></span>
                        <span class="batch-total-saved">Total saved: ${totalSaved}%</span>
                    `;
                } else {
                    stats.innerHTML = `<span>${this.files.length} file${this.files.length > 1 ? 's' : ''} ready · ${this._fmt(totalIn)} total</span>`;
                }
            }

            list.querySelectorAll('.batch-remove').forEach(btn => {
                btn.addEventListener('click', () => this.removeFile(parseInt(btn.dataset.index)));
            });
        },

        _esc(s) { return s.replace(/[<>&"]/g, c => ({ '<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;' })[c]); },
        _fmt(bytes) {
            if (bytes < 1024) return bytes + ' B';
            if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
            return (bytes / 1048576).toFixed(2) + ' MB';
        }
    };

    window.Batch = Batch;

    document.addEventListener('DOMContentLoaded', () => {
        const addBtn = document.getElementById('batchAddBtn');
        const fileInput = document.getElementById('batchFileInput');
        const compressBtn = document.getElementById('batchCompressBtn');
        const downloadBtn = document.getElementById('batchDownloadBtn');
        const clearBtn = document.getElementById('batchClearBtn');
        const quality = document.getElementById('batchQuality');
        const qualityLbl = document.getElementById('v-batchQuality');
        const format = document.getElementById('batchFormat');

        if (addBtn && fileInput) {
            addBtn.addEventListener('click', () => fileInput.click());
            fileInput.addEventListener('change', async (e) => {
                alert('Selected files count: ' + (e.target.files ? e.target.files.length : 0));
                const files = Array.from(e.target.files || []);
                e.target.value = '';
                if (files.length) await Batch.addFiles(files);
            });
        }

        if (quality) {
            quality.addEventListener('input', () => {
                Batch.quality = parseFloat(quality.value) / 100;
                if (qualityLbl) qualityLbl.textContent = quality.value + '%';
            });
        }

        if (format) {
            format.addEventListener('change', () => { Batch.format = format.value; });
        }

        if (compressBtn) {
            compressBtn.addEventListener('click', async () => {
                if (Batch.files.length === 0) { alert('Add images first.'); return; }
                compressBtn.disabled = true;
                compressBtn.textContent = 'Compressing…';
                try {
                    await Batch.compressAll();
                } catch (err) {
                    console.error(err);
                    alert('Compression failed: ' + err.message);
                }
                compressBtn.disabled = false;
                compressBtn.textContent = 'Compress All';
            });
        }

        if (downloadBtn) {
            downloadBtn.addEventListener('click', () => Batch.downloadAll());
        }

        if (clearBtn) {
            clearBtn.addEventListener('click', () => Batch.clear());
        }
    });
})();
