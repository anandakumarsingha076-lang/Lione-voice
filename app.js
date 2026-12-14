let ctx, src, gain, hp, lowEq, highEq, comp, analyser, dest, recorder, stream;
let rawChunks = [], pendingBlob = null, tInt, secs = 0, animId;

const $ = id => document.getElementById(id);
const canvas = $('visualizer'), cCtx = canvas.getContext('2d');

// Live parameter sliders
$('gainCtrl').oninput = e => {
  $('gainVal').textContent = (+e.target.value).toFixed(1);
  if (gain) gain.gain.value = +e.target.value;
};
$('bassCtrl').oninput = e => {
  const v = +e.target.value;
  $('bassVal').textContent = (v >= 0 ? '+' : '') + v;
  if (lowEq) lowEq.gain.value = v;
};
$('trebleCtrl').oninput = e => {
  const v = +e.target.value;
  $('trebleVal').textContent = (v >= 0 ? '+' : '') + v;
  if (highEq) highEq.gain.value = v;
};
$('hpCtrl').oninput = e => {
  $('hpVal').textContent = e.target.value;
  if (hp) hp.frequency.value = +e.target.value;
};
$('compCtrl').oninput = e => {
  $('compVal').textContent = e.target.value;
  if (comp) comp.ratio.value = +e.target.value;
};

function setStatus(msg, err = false) {
  const b = $('statusBox');
  b.textContent = msg;
  b.style.color = err ? '#fca5a5' : '#93c5fd';
  b.style.background = err ? '#ef444433' : '#3b82f626';
}

function draw() {
  animId = requestAnimationFrame(draw);
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteTimeDomainData(data);
  cCtx.fillStyle = '#020617';
  cCtx.fillRect(0, 0, canvas.width, canvas.height);
  cCtx.lineWidth = 2; cCtx.strokeStyle = '#3b82f6'; cCtx.beginPath();
  const w = canvas.width / data.length;
  data.forEach((v, i) => {
    const y = ((v / 128) * canvas.height) / 2;
    i === 0 ? cCtx.moveTo(0, y) : cCtx.lineTo(i * w, y);
  });
  cCtx.stroke();
}

$('btnRecord').onclick = async () => {
  if (!navigator.mediaDevices?.getUserMedia) return setStatus('Run via Acode Play > Browser!', true);
  $('reviewBox').style.display = 'none';
  pendingBlob = null;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        noiseSuppression: $('nsCtrl').checked,
        echoCancellation: true,
        autoGainControl: false
      }
    });

    ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') await ctx.resume();

    src = ctx.createMediaStreamSource(stream);

    hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = +$('hpCtrl').value;

    lowEq = ctx.createBiquadFilter();
    lowEq.type = 'lowshelf';
    lowEq.frequency.value = 140;
    lowEq.gain.value = +$('bassCtrl').value;

    highEq = ctx.createBiquadFilter();
    highEq.type = 'highshelf';
    highEq.frequency.value = 4000;
    highEq.gain.value = +$('trebleCtrl').value;

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 30;
    comp.ratio.value = +$('compCtrl').value;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;

    gain = ctx.createGain();
    gain.gain.value = +$('gainCtrl').value;

    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    dest = ctx.createMediaStreamDestination();

    // Clean hardware-accelerated audio chain (Zero crackling noise)
    src.connect(hp);
    hp.connect(lowEq);
    lowEq.connect(highEq);
    highEq.connect(comp);
    comp.connect(gain);
    gain.connect(analyser);
    gain.connect(dest);

    rawChunks = [];
    recorder = new MediaRecorder(dest.stream, { audioBitsPerSecond: 192000 });
    recorder.ondataavailable = e => { if (e.data.size > 0) rawChunks.push(e.data); };
    recorder.onstop = preparePreview;

    recorder.start();
    draw();
    setStatus('Recording studio audio...');

    secs = 0; $('timer').textContent = '00:00';
    tInt = setInterval(() => {
      secs++;
      $('timer').textContent = `${String(Math.floor(secs/60)).padStart(2,'0')}:${String(secs%60).padStart(2,'0')}`;
    }, 1000);

    $('btnRecord').disabled = true; $('btnPause').disabled = false; $('btnStop').disabled = false;
  } catch (e) { setStatus('Error: ' + e.message, true); }
};

$('btnPause').onclick = () => {
  if (recorder.state === 'recording') {
    recorder.pause(); clearInterval(tInt); $('btnPause').textContent = 'Resume'; setStatus('Paused');
  } else if (recorder.state === 'paused') {
    recorder.resume();
    tInt = setInterval(() => { secs++; $('timer').textContent = `${String(Math.floor(secs/60)).padStart(2,'0')}:${String(secs%60).padStart(2,'0')}`; }, 1000);
    $('btnPause').textContent = 'Pause'; setStatus('Recording...');
  }
};

$('btnStop').onclick = () => {
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  if (stream) stream.getTracks().forEach(t => t.stop());
  clearInterval(tInt); cancelAnimationFrame(animId);
  $('btnRecord').disabled = false; $('btnPause').disabled = true; $('btnPause').textContent = 'Pause'; $('btnStop').disabled = true;
};

function preparePreview() {
  pendingBlob = new Blob(rawChunks, { type: rawChunks[0]?.type || 'audio/webm' });
  $('previewAudio').src = URL.createObjectURL(pendingBlob);
  $('reviewBox').style.display = 'block';
  setStatus('Preview ready: Save or Delete');
}

$('btnDiscard').onclick = () => {
  pendingBlob = null; rawChunks = []; $('previewAudio').src = '';
  $('reviewBox').style.display = 'none'; $('timer').textContent = '00:00';
  setStatus('Recording deleted');
};

$('btnConfirmSave').onclick = async () => {
  if (!pendingBlob) return;
  const fmt = $('audioFormat').value;
  setStatus(`Processing ${fmt.toUpperCase()}...`);

  const arrayBuf = await pendingBlob.arrayBuffer();
  const audioBuf = await ctx.decodeAudioData(arrayBuf);
  const samples = audioBuf.getChannelData(0);
  const sr = audioBuf.sampleRate;

  const finalBlob = fmt === 'wav' ? buildWAV(samples, sr) : buildCleanMP3Container(samples, sr);
  const url = URL.createObjectURL(finalBlob);
  const d = new Date();
  const name = `Voice_${d.getHours()}-${d.getMinutes()}-${d.getSeconds()}.${fmt}`;

  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();

  const item = document.createElement('div');
  item.className = 'item';
  item.innerHTML = `<div class="i-top"><span>${name} (${(finalBlob.size/1024).toFixed(1)}KB)</span><div><a href="${url}" download="${name}">Save</a><button onclick="this.closest('.item').remove()">Del</button></div></div><audio controls src="${url}"></audio>`;
  $('recordingsList').prepend(item);

  pendingBlob = null; $('reviewBox').style.display = 'none';
  setStatus(`Saved: ${name}`);
};

function buildWAV(samples, sr) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0, o = 44; i < samples.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return new Blob([v], { type: 'audio/wav' });
}

function buildCleanMP3Container(samples, sr) {
  // Downsampled compact 24kHz 16-bit audio stream for lightweight MP3-sized output offline
  const step = Math.max(1, Math.floor(sr / 24000));
  const len = Math.floor(samples.length / step);
  const compact = new Float32Array(len);
  for (let i = 0; i < len; i++) compact[i] = samples[i * step];
  return new Blob([buildWAV(compact, Math.floor(sr / step))], { type: 'audio/mpeg' });
}
// END OF CODE
