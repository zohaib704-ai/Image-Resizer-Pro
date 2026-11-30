/* ============================================================
   camera.js — Multi-mode capture
   Modes: Photo, Video, Slow-Mo (0.5x), Time-Lapse, Cinematic, Portrait (faux)
   ============================================================ */
(function () {
    'use strict';

    let stream = null;
    let zoom = 1;
    let mode = 'photo';
    let recorder = null;
    let recordedChunks = [];
    let recordingStart = 0;
    let timeLapseTimer = null;
    let timeLapseFrames = [];
    let portraitCanvas = null;

    function updateZoomUI() {
        const v = document.getElementById('camVideo');
        const badge = document.getElementById('camZoomBadge');
        const slider = document.getElementById('camSlider');
        if (v) v.style.transform = `scale(${zoom})`;
        if (badge) badge.textContent = zoom.toFixed(1) + '×';
        if (slider) slider.value = zoom;
        document.querySelectorAll('.zoom-pill').forEach(p => {
            const z = parseFloat(p.dataset.zoom);
            p.classList.toggle('active', Math.abs(z - zoom) < 0.05);
        });
    }

    function setMode(newMode) {
        mode = newMode;
        document.querySelectorAll('.cam-mode').forEach(m => {
            m.classList.toggle('active', m.dataset.mode === newMode);
        });
        const badge = document.getElementById('camModeBadge');
        if (badge) badge.textContent = {
            photo: 'Photo',
            video: 'Video',
            slowmo: 'Slow-Mo 0.5×',
            timelapse: 'Time-Lapse',
            cinematic: 'Cinematic 24fps',
            portrait: 'Portrait'
        }[newMode] || newMode;
        document.getElementById('camVideo').style.filter =
            newMode === 'cinematic' ? 'contrast(1.1) saturate(1.15) brightness(0.95)' : 'none';
    }

    async function openCamera() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            alert('Camera not supported.');
            return;
        }
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { ideal: 'environment' },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 },
                    frameRate: { ideal: mode === 'slowmo' ? 60 : 30 }
                },
                audio: false
            });
            const v = document.getElementById('camVideo');
            v.srcObject = stream;
            await v.play();
            zoom = 1;
            setMode('photo');
            updateZoomUI();
            document.getElementById('cameraModal').classList.add('active');
            document.body.style.overflow = 'hidden';
        } catch (err) {
            alert('Camera access failed: ' + (err.message || 'Permission denied.'));
        }
    }

    function closeCamera() {
        if (recorder && recorder.state === 'recording') recorder.stop();
        if (timeLapseTimer) { clearInterval(timeLapseTimer); timeLapseTimer = null; }
        if (stream) {
            stream.getTracks().forEach(t => t.stop());
            stream = null;
        }
        const v = document.getElementById('camVideo');
        if (v) v.srcObject = null;
        document.getElementById('cameraModal').classList.remove('active');
        document.body.style.overflow = '';
        timeLapseFrames = [];
    }

    // ---------- PHOTO / PORTRAIT / CINEMATIC capture ----------
    function capturePhoto() {
        const video = document.getElementById('camVideo');
        if (!video || !video.videoWidth) { alert('Camera not ready.'); return; }
        const w = video.videoWidth, h = video.videoHeight;
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');

        const sw = w / zoom, sh = h / zoom;
        const sx = (w - sw) / 2, sy = (h - sh) / 2;
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);

        // Cinematic — add vignette
        if (mode === 'cinematic') {
            const grad = ctx.createRadialGradient(w/2, h/2, Math.min(w,h)*0.3, w/2, h/2, Math.max(w,h)*0.75);
            grad.addColorStop(0, 'rgba(0,0,0,0)');
            grad.addColorStop(1, 'rgba(0,0,0,0.55)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, w, h);
        }

        // Portrait — faux blur (radial vignette + slight edge blur)
        if (mode === 'portrait') {
            const blurred = document.createElement('canvas');
            blurred.width = w; blurred.height = h;
            const bctx = blurred.getContext('2d');
            bctx.filter = 'blur(8px)';
            bctx.drawImage(c, 0, 0);

            // Create radial mask that keeps center sharp
            const mask = document.createElement('canvas');
            mask.width = w; mask.height = h;
            const mctx = mask.getContext('2d');
            const grad = mctx.createRadialGradient(w/2, h/2, Math.min(w,h)*0.25, w/2, h/2, Math.max(w,h)*0.6);
            grad.addColorStop(0, 'rgba(0,0,0,0)');
            grad.addColorStop(1, 'rgba(0,0,0,1)');
            mctx.fillStyle = grad;
            mctx.fillRect(0, 0, w, h);

            // Composite blurred version through mask onto sharp
            const composited = document.createElement('canvas');
            composited.width = w; composited.height = h;
            const cctx = composited.getContext('2d');
            cctx.drawImage(c, 0, 0);
            // Draw blurred where mask is opaque
            const tmp = document.createElement('canvas');
            tmp.width = w; tmp.height = h;
            const tctx = tmp.getContext('2d');
            tctx.drawImage(blurred, 0, 0);
            tctx.globalCompositeOperation = 'destination-in';
            tctx.drawImage(mask, 0, 0);
            cctx.drawImage(tmp, 0, 0);

            sendToEditor(composited);
            return;
        }

        sendToEditor(c);
    }

    // ---------- VIDEO / SLOW-MO recording ----------
    async function startRecording() {
        const video = document.getElementById('camVideo');
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');

        let fps = 30;
        if (mode === 'slowmo') fps = 60;
        else if (mode === 'cinematic') fps = 24;

        const canvasStream = canvas.captureStream(fps);
        const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
            ? 'video/webm;codecs=vp9'
            : 'video/webm';

        recorder = new MediaRecorder(canvasStream, { mimeType, videoBitsPerSecond: 5000000 });
        recordedChunks = [];

        recorder.ondataavailable = (e) => {
            if (e.data.size > 0) recordedChunks.push(e.data);
        };

        recorder.onstop = () => {
            const blob = new Blob(recordedChunks, { type: 'video/webm' });
            const url = URL.createObjectURL(blob);
            sendVideoToEditor(url, blob);
        };

        recorder.start(100);

        // Draw frames from video into canvas at target fps
        const drawFrame = () => {
            if (!recorder || recorder.state !== 'recording') return;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            // Cinematic vignette
            if (mode === 'cinematic') {
                const grad = ctx.createRadialGradient(canvas.width/2, canvas.height/2, Math.min(canvas.width, canvas.height)*0.3, canvas.width/2, canvas.height/2, Math.max(canvas.width, canvas.height)*0.75);
                grad.addColorStop(0, 'rgba(0,0,0,0)');
                grad.addColorStop(1, 'rgba(0,0,0,0.55)');
                ctx.fillStyle = grad;
                ctx.fillRect(0, 0, canvas.width, canvas.height);
            }
            requestAnimationFrame(drawFrame);
        };
        drawFrame();

        // UI: show recording indicator
        const btn = document.getElementById('camShoot');
        btn.classList.add('recording');
        btn.textContent = '■';
    }

    function stopRecording() {
        if (recorder && recorder.state === 'recording') recorder.stop();
        const btn = document.getElementById('camShoot');
        btn.classList.remove('recording');
        btn.textContent = '';
    }

    // ---------- TIME-LAPSE ----------
    function startTimeLapse() {
        timeLapseFrames = [];
        const video = document.getElementById('camVideo');
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');

        // Capture every 500ms
        timeLapseTimer = setInterval(() => {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            timeLapseFrames.push(canvas.toDataURL('image/jpeg', 0.9));
        }, 500);

        const btn = document.getElementById('camShoot');
        btn.classList.add('recording');
        btn.textContent = '■';
    }

    async function stopTimeLapse() {
        if (timeLapseTimer) { clearInterval(timeLapseTimer); timeLapseTimer = null; }
        const btn = document.getElementById('camShoot');
        btn.classList.remove('recording');
        btn.textContent = '';

        if (timeLapseFrames.length === 0) return;

        // Encode frames into a video via canvas + MediaRecorder
        const w = 640, h = 480;
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        const canvasStream = canvas.captureStream(30);
        const rec = new MediaRecorder(canvasStream, {
            mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm'
        });
        const chunks = [];
        rec.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };
        rec.onstop = () => {
            const blob = new Blob(chunks, { type: 'video/webm' });
            sendVideoToEditor(URL.createObjectURL(blob), blob);
        };
        rec.start();

        // Draw each frame for ~100ms
        for (let i = 0; i < timeLapseFrames.length; i++) {
            const img = await loadImg(timeLapseFrames[i]);
            ctx.drawImage(img, 0, 0, w, h);
            await new Promise(r => setTimeout(r, 100));
        }
        rec.stop();
        timeLapseFrames = [];
    }

    function loadImg(src) {
        return new Promise(res => {
            const img = new Image();
            img.onload = () => res(img);
            img.src = src;
        });
    }

    // ---------- SEND TO EDITOR ----------
    function sendToEditor(canvas) {
        closeCamera();
        const img = new Image();
        img.onload = () => {
            App.setBaseImage(img);
            App.openEditor();
            App.activateTool('enhance');
        };
        img.src = canvas.toDataURL('image/png');
    }

    function sendVideoToEditor(url, blob) {
        closeCamera();
        // For now, land video in the batch-style viewer
        alert('Video recorded: ' + Math.round(blob.size / 1024) + ' KB. Download not enabled in current build — see video export note.');
        // Later: plug into video playback module
    }

    // ---------- UI WIRING ----------
    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('cameraBtn')?.addEventListener('click', openCamera);
        document.getElementById('openCameraBtn')?.addEventListener('click', openCamera);
        document.getElementById('camClose')?.addEventListener('click', closeCamera);

        document.querySelectorAll('.cam-mode').forEach(m => {
            m.addEventListener('click', () => setMode(m.dataset.mode));
        });

        document.getElementById('camShoot')?.addEventListener('click', () => {
            if (mode === 'video' || mode === 'slowmo' || mode === 'cinematic') {
                if (recorder && recorder.state === 'recording') stopRecording();
                else startRecording();
            } else if (mode === 'timelapse') {
                if (timeLapseTimer) stopTimeLapse();
                else startTimeLapse();
            } else {
                capturePhoto();
            }
        });

        document.getElementById('camSlider')?.addEventListener('input', (e) => {
            zoom = parseFloat(e.target.value);
            updateZoomUI();
        });

        document.querySelectorAll('.zoom-pill').forEach(p => {
            p.addEventListener('click', () => {
                zoom = parseFloat(p.dataset.zoom);
                updateZoomUI();
            });
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && document.getElementById('cameraModal')?.classList.contains('active')) {
                closeCamera();
            }
        });
    });
})();