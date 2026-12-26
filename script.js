// =========================================
// 1. KONFIGURASI & REGISTRASI PWA
// =========================================
const MODEL_URL = 'https://justadudewhohacks.github.io/face-api.js/models';
const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwuT9M10_LdHxmJ_3sxKy719NGw2cWW-7mwIm5ewZWtug-v1e2AyackI_vrUX0zfuJt9A/exec';
const WEB_APP_URL = APPS_SCRIPT_URL;

const DB_NAME = 'AbsenWajahDB';
const DB_VERSION = 1;
const STORE_SISWA = 'siswa';
const STORAGE_ABSEN_KEY = 'absen_wajah_rekap_v2';
const STORAGE_KEY_ANTREAN = 'absen_digital_antrean_v1';
const STORAGE_KEY_HITUNG_SCAN = 'absen_digital_hitung_scan_v1';
const STORAGE_KEY_MASTER_SISWA = 'absen_digital_master_siswa_v1';
const STORAGE_KEY_REKAP_RIWAYAT = 'absen_digital_rekap_riwayat_v1';
const STORAGE_MODE_KEY = 'absen_active_mode_v1';
const AUTO_SEND_DELAY_MS = 10 * 60 * 1000; // 10 menit

const FOTO_CONFIG = {
  folder: 'foto',
  fallback: 'foto/default-gray.svg',
  kelasBinaan: new Set(['XII B2'])
};

let activeMode = (localStorage.getItem(STORAGE_MODE_KEY) === 'face') ? 'face' : 'qr';

// State Face-ID
let db = null;
let modelLoaded = false;
let stream = null;
let scanInterval = null;
let faceMatcher = null;
let lastUnknownNotif = 0;
let lastFaceScanNisn = '';
let lastFaceScanTime = 0;
let isFaceProcessing = false;
let targetNisnForPhoto = null;
let isSendingSheets = false;
let isAutoIndexingFaces = false;

// State QR / Barcode
let cacheSiswa = {};
let scanner = null;
let isProcessingScan = false;
let isSendingBatch = false;
let kameraAktif = false;
let qrObserver = null;

// Timer Auto-Kirim 10 Menit (bersama)
let autoSendInterval = null;
let autoSendTargetTime = null;
let popupScanTimer = null;

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

function hideSplashScreen() {
  const splash = document.getElementById('splash-screen');
  if (!splash) return;
  setTimeout(() => splash.classList.add('hide'), 750);
}

// =========================================
// 1B. CUSTOM POP-UP CANTIK (PENGGANTI ALERT & CONFIRM)
// =========================================
function injectPopupStyles() {
  if (document.getElementById('customPopupStyle')) return;
  const style = document.createElement('style');
  style.id = 'customPopupStyle';
  style.textContent = `
    .cp-overlay {
      position: fixed; inset: 0; background: rgba(15, 23, 42, 0.55);
      backdrop-filter: blur(4px); display: flex; align-items: center;
      justify-content: center; z-index: 99999; padding: 16px;
      animation: cpFadeIn 0.2s ease;
    }
    .cp-box {
      background: #ffffff; border-radius: 20px; width: 100%; max-width: 340px;
      padding: 22px 20px 18px; text-align: center;
      box-shadow: 0 20px 40px rgba(0,0,0,0.22);
      animation: cpPop 0.22s cubic-bezier(.2,.9,.3,1.2);
      font-family: system-ui, -apple-system, sans-serif;
    }
    .cp-icon {
      width: 56px; height: 56px; border-radius: 50%; margin: 0 auto 12px;
      display: flex; align-items: center; justify-content: center;
      font-size: 28px; font-weight: 800; color: #fff;
    }
    .cp-icon.info { background: linear-gradient(135deg, #0ea5e9, #2563eb); }
    .cp-icon.success { background: linear-gradient(135deg, #22c55e, #16a34a); }
    .cp-icon.warn { background: linear-gradient(135deg, #f43f5e, #dc2626); }
    .cp-title { font-size: 1.08rem; font-weight: 800; color: #0f172a; margin: 0 0 8px; }
    .cp-msg { font-size: 0.9rem; color: #475569; line-height: 1.48; margin: 0 0 18px; white-space: pre-line; text-align: center; }
    .cp-btns { display: flex; gap: 10px; justify-content: center; }
    .cp-btn {
      flex: 1; border: none; border-radius: 12px; padding: 11px 14px;
      font-size: 0.9rem; font-weight: 700; color: #fff; cursor: pointer;
    }
    .cp-btn-blue { background: linear-gradient(135deg, #2563eb, #1d4ed8); }
    .cp-btn-red { background: linear-gradient(135deg, #ef4444, #dc2626); }
    @keyframes cpFadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes cpPop { from { transform: scale(0.85); opacity: 0; } to { transform: scale(1); opacity: 1; } }
  `;
  document.head.appendChild(style);
}

function showPopup({ title = 'Informasi', message = '', type = 'info', okText = 'Oke', cancelText = null }) {
  injectPopupStyles();
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'cp-overlay';
    const iconSymbol = type === 'success' ? '✓' : (type === 'warn' ? '!' : 'ℹ');

    overlay.innerHTML = `
      <div class="cp-box">
        <div class="cp-icon ${type}">${iconSymbol}</div>
        <h3 class="cp-title">${title}</h3>
        <p class="cp-msg">${message}</p>
        <div class="cp-btns">
          ${cancelText ? `<button type="button" class="cp-btn cp-btn-red" data-act="cancel">${cancelText}</button>` : ''}
          <button type="button" class="cp-btn cp-btn-blue" data-act="ok">${okText}</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const close = (val) => { overlay.remove(); resolve(val); };
    overlay.querySelector('[data-act="ok"]').addEventListener('click', () => close(true));
    const btnCancel = overlay.querySelector('[data-act="cancel"]');
    if (btnCancel) btnCancel.addEventListener('click', () => close(false));
  });
}

// =========================================
// 2. INDEXEDDB (FACE-ID) & MASTER LOKAL (QR)
// =========================================
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains(STORE_SISWA)) {
        database.createObjectStore(STORE_SISWA, { keyPath: 'nisn' });
      }
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

function getAllSiswaIDB() {
  return new Promise((resolve, reject) => {
    if (!db) return resolve([]);
    const tx = db.transaction(STORE_SISWA, 'readonly');
    const req = tx.objectStore(STORE_SISWA).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function saveSiswaIDB(siswa) {
  return new Promise((resolve, reject) => {
    if (!db) return resolve();
    const tx = db.transaction(STORE_SISWA, 'readwrite');
    const req = tx.objectStore(STORE_SISWA).put(siswa);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function deleteSiswaIDB(nisn) {
  return new Promise((resolve, reject) => {
    if (!db) return resolve();
    const tx = db.transaction(STORE_SISWA, 'readwrite');
    const req = tx.objectStore(STORE_SISWA).delete(nisn);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function simpanMasterLokal() {
  try {
    localStorage.setItem(STORAGE_KEY_MASTER_SISWA, JSON.stringify(cacheSiswa));
  } catch (e) {}
}

function muatMasterDariLokal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MASTER_SISWA);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') cacheSiswa = parsed;
    }
  } catch (e) {
    cacheSiswa = {};
  }
}

async function getAllSiswaUnified() {
  if (activeMode === 'face') {
    const list = await getAllSiswaIDB();
    if (list.length > 0) return list;
  }
  return Object.values(cacheSiswa).filter((s) => s && s.nisn);
}

function getUniqueKelasListFromArray(siswaList) {
  return [...new Set(
    siswaList
      .map((s) => String(s.kelas || '').trim().toUpperCase())
      .filter((k) => k !== '')
  )].sort();
}

async function panggilServer(payload) {
  const res = await fetch(APPS_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  });
  return res.json();
}

async function syncMasterFromAppsScript(showFeedback = false) {
  try {
    const json = await panggilServer({ action: 'getDaftarSiswa' });
    const serverList = Array.isArray(json.data) ? json.data : [];
    if (serverList.length === 0) return;

    const existingIDB = await getAllSiswaIDB();
    const existingMap = {};
    existingIDB.forEach((s) => { existingMap[String(s.nisn).trim()] = s; });

    let count = 0;
    for (const s of serverList) {
      if (!s || !s.nisn) continue;
      const nisn = String(s.nisn).trim();
      const old = existingMap[nisn];
      const nama = String(s.nama || (old && old.nama) || '').trim().toUpperCase();
      const kelas = String(s.kelas || (old && old.kelas) || '').trim().toUpperCase();
      const jk = String(s.jk || (old && old.jk) || '').trim().toUpperCase();
      const agama = String(s.agama || (old && old.agama) || '').trim().toUpperCase();

      cacheSiswa[nisn] = { nisn, nama, kelas, jk, agama };
      if (db) {
        await saveSiswaIDB({
          nisn, nama, kelas, jk, agama,
          descriptor: old ? old.descriptor : null
        });
      }
      count++;
    }

    simpanMasterLokal();
    await populateKelasHomeDropdown();
    await populateKelasDropdownById('selectKelasData');
    await updateCounters();
    await rebuildFaceMatcher();

    if (activeMode === 'face' && modelLoaded) {
      autoIndexFacesFromGitHub();
    }

    if (showFeedback) {
      await showPopup({
        title: 'Sinkron Master Selesai',
        message: `${count} data siswa disinkronkan dari Apps Script.`,
        type: 'success',
        okText: 'Oke'
      });
    }
  } catch (err) {
    if (showFeedback) {
      await showPopup({
        title: 'Gagal Tarik Data',
        message: 'Tidak dapat terhubung ke Apps Script. Data lokal tetap dipakai.',
        type: 'warn',
        okText: 'Tutup'
      });
    }
  }
}

// =========================================
// 3. HELPER, FOTO XII B2, BACAAN KELAS & POPUP SAMA
// =========================================
function getarHP(pola) {
  if ('vibrate' in navigator) {
    try { navigator.vibrate(pola); } catch (e) {}
  }
}

function getTodayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getKegiatanAktif() {
  return document.getElementById('selectKegiatan').value;
}

function getKelasHomeAktif() {
  return (document.getElementById('selectKelasHome').value || '').trim().toUpperCase();
}

function isKegiatanShalat(kegiatan) {
  return kegiatan === 'SHALAT DZUHUR' || kegiatan === 'SHALAT ASHAR';
}

function isNonMuslim(siswa) {
  const agama = String(siswa.agama || '').trim().toUpperCase();
  return agama !== '' && agama !== 'ISLAM';
}

function getStatusListForKegiatan(kegiatan) {
  const list = ['Hadir', 'Sakit', 'Izin', 'Alpa'];
  if (kegiatan === 'PIKET HARIAN') list.push('Terlambat');
  if (isKegiatanShalat(kegiatan)) list.push('Haid', 'Tidak shalat');
  return list;
}

function setStatus(text, isWarn = false) {
  const el = document.getElementById('statusBar');
  if (!el) return;
  el.textContent = text;
  if (isWarn) el.classList.add('status-warn');
  else el.classList.remove('status-warn');
}

function formatNamaBicara(nama) {
  if (!nama) return '';
  return String(nama).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).trim();
}

function angkaKeKata(digit) {
  const map = {
    '0': 'nol', '1': 'satu', '2': 'dua', '3': 'tiga', '4': 'empat',
    '5': 'lima', '6': 'enam', '7': 'tujuh', '8': 'delapan', '9': 'sembilan'
  };
  return map[digit] || digit;
}

function formatKelasBicara(kelas) {
  if (!kelas) return '';
  let teks = String(kelas).trim().toUpperCase();

  teks = teks.replace(/\bXII\b/g, 'dua belas ');
  teks = teks.replace(/\bXI\b/g, 'sebelas ');
  teks = teks.replace(/\bX\b/g, 'sepuluh ');

  teks = teks.replace(/([A-Z])(\d)/g, '$1 $2').replace(/(\d)([A-Z])/g, '$1 $2');
  teks = teks.replace(/\d/g, (d) => ` ${angkaKeKata(d)} `);

  return teks.replace(/\s+/g, ' ').trim();
}

function normalisasiBacaanOtomatis(teks) {
  if (!teks) return '';
  return String(teks).replace(/\b(XII|XI|X)(\s*[-_]?\s*[A-Z]?\s*\d*)\b/gi, (match) => {
    return formatKelasBicara(match);
  });
}

function ucapkanTeks(teks) {
  if (!teks || !('speechSynthesis' in window)) return;
  try {
    const teksSiap = normalisasiBacaanOtomatis(teks);
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(teksSiap);
    utter.lang = 'id-ID';
    utter.rate = 0.96;
    const voices = window.speechSynthesis.getVoices() || [];
    const idVoice = voices.find((v) => v.lang && v.lang.toLowerCase().includes('id'));
    if (idVoice) utter.voice = idVoice;
    window.speechSynthesis.speak(utter);
  } catch (e) {}
}

function getFotoCandidates(siswa) {
  const nisn = String(siswa?.nisn || '').trim();
  const kelas = String(siswa?.kelas || '').trim().toUpperCase();
  if (!nisn || !FOTO_CONFIG.kelasBinaan.has(kelas)) {
    return [FOTO_CONFIG.fallback];
  }
  return [
    `${FOTO_CONFIG.folder}/${nisn}.jpg`,
    `${FOTO_CONFIG.folder}/${nisn}.png`,
    FOTO_CONFIG.fallback
  ];
}

function tampilkanPopupScan(nisn, pesan, isBerhasil, siswaOverride = null) {
  const overlay = document.getElementById('popupScan');
  const card = document.getElementById('popupCard');
  const fotoWrap = document.getElementById('popupFotoWrap');
  const namaEl = document.getElementById('popupNama');
  const kelasEl = document.getElementById('popupKelas');
  const statusEl = document.getElementById('popupStatus');
  if (!overlay || !card || !fotoWrap) return;

  const nisnBersih = String(nisn || '').trim();
  const dataSiswa = siswaOverride || cacheSiswa[nisnBersih] || { nisn: nisnBersih, nama: '', kelas: '' };

  namaEl.textContent = dataSiswa.nama ? dataSiswa.nama : (`NISN: ${nisnBersih}`);
  kelasEl.textContent = dataSiswa.kelas ? dataSiswa.kelas : '';
  statusEl.textContent = pesan;

  if (isBerhasil) card.classList.remove('gagal');
  else card.classList.add('gagal');

  const candidates = getFotoCandidates({ ...dataSiswa, nisn: nisnBersih });
  fotoWrap.innerHTML = '';
  const img = document.createElement('img');
  img.alt = `Foto ${nisnBersih}`;
  let idx = 0;

  img.onerror = () => {
    idx += 1;
    if (idx < candidates.length) {
      img.src = candidates[idx];
    } else {
      img.onerror = null;
      img.src = FOTO_CONFIG.fallback;
    }
  };
  img.src = candidates[0];
  fotoWrap.appendChild(img);

  overlay.classList.add('show');
  clearTimeout(popupScanTimer);
  popupScanTimer = setTimeout(() => {
    tutupPopupScan();
  }, 2500);
}

function tutupPopupScan() {
  const overlay = document.getElementById('popupScan');
  if (overlay) overlay.classList.remove('show');
}

// =========================================
// 4. ANTREAN OFFLINE & RIWAYAT REKAP LOKAL
// =========================================
function ambilAntrean() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ANTREAN);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function simpanAntrean(list) {
  localStorage.setItem(STORAGE_KEY_ANTREAN, JSON.stringify(list));
  updateCounters();
}

function getAllRekapData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_REKAP_RIWAYAT);
    if (raw) return JSON.parse(raw);
    const legacy = localStorage.getItem(STORAGE_ABSEN_KEY);
    return legacy ? JSON.parse(legacy) : {};
  } catch (e) {
    return {};
  }
}

function getAbsenHariIni() {
  const all = getAllRekapData();
  const tgl = getTodayKey();
  if (all[tgl] && Array.isArray(all[tgl])) return all[tgl];

  return ambilAntrean()
    .filter((a) => a.tanggal === tgl)
    .map((a) => {
      const s = cacheSiswa[a.nisn] || {};
      return {
        tanggal: a.tanggal,
        jam: a.waktu || '',
        nisn: a.nisn,
        nama: s.nama || `NISN: ${a.nisn}`,
        kelas: s.kelas || '',
        kegiatan: a.kegiatan,
        status: a.keterangan || 'HADIR'
      };
    });
}

function saveAbsenHariIni(list) {
  const all = getAllRekapData();
  all[getTodayKey()] = list;
  localStorage.setItem(STORAGE_KEY_REKAP_RIWAYAT, JSON.stringify(all));
  localStorage.setItem(STORAGE_ABSEN_KEY, JSON.stringify(all));
}

function cekSudahAbsen(nisn, kegiatan) {
  const nisnStr = String(nisn).trim();
  const tgl = getTodayKey();
  const adaDiAntrean = ambilAntrean().some(
    (item) => item.nisn === nisnStr && item.kegiatan === kegiatan && item.tanggal === tgl
  );
  if (adaDiAntrean) return true;
  return getAbsenHariIni().some(
    (item) => String(item.nisn).trim() === nisnStr && item.kegiatan === kegiatan
  );
}

function catatAbsenUnified(siswaOrNisn, status = 'HADIR', kegiatanOverride = null, silent = false) {
  const siswa = typeof siswaOrNisn === 'object' && siswaOrNisn !== null
    ? siswaOrNisn
    : (cacheSiswa[String(siswaOrNisn).trim()] || { nisn: String(siswaOrNisn).trim(), nama: `NISN: ${String(siswaOrNisn).trim()}`, kelas: '', jk: '', agama: '' });

  const nisnStr = String(siswa.nisn).trim();
  const kegiatan = kegiatanOverride || getKegiatanAktif();
  const kelasHome = getKelasHomeAktif();
  const kelasSiswa = String(siswa.kelas || '').trim().toUpperCase();

  if (!silent && kelasHome !== '' && kelasSiswa && kelasSiswa !== kelasHome) {
    const kelasBicara = formatKelasBicara(kelasHome);
    const pesanTolak = `${siswa.nama || nisnStr} kamu bukan anggota ${kelasHome}`;
    setStatus(pesanTolak, true);
    getarHP([120, 60, 120]);
    ucapkanTeks(`${formatNamaBicara(siswa.nama) || nisnStr} kamu bukan anggota kelas ${kelasBicara}`);
    tampilkanPopupScan(nisnStr, pesanTolak, false, siswa);
    if (activeMode === 'qr') jalankanEfek('boom');
    return false;
  }

  if (isKegiatanShalat(kegiatan) && isNonMuslim(siswa)) {
    if (!silent) setStatus(`${siswa.nama || nisnStr} (Non-Muslim) tidak wajib ${kegiatan}.`);
    return false;
  }

  const statusUpper = String(status || 'HADIR').toUpperCase();
  const tgl = getTodayKey();
  const jam = new Date().toLocaleTimeString('id-ID', { hour12: false });

  const antrean = ambilAntrean();
  const idxAntre = antrean.findIndex((a) => a.nisn === nisnStr && a.kegiatan === kegiatan && a.tanggal === tgl);
  if (idxAntre === -1) {
    antrean.push({ nisn: nisnStr, kegiatan, keterangan: statusUpper, tanggal: tgl, waktu: jam });
    simpanAntrean(antrean);
  }

  const rekapList = getAbsenHariIni();
  const idxRekap = rekapList.findIndex((r) => String(r.nisn).trim() === nisnStr && r.kegiatan === kegiatan);
  if (idxRekap === -1) {
    rekapList.push({
      tanggal: tgl,
      jam,
      nisn: nisnStr,
      nama: siswa.nama || `NISN: ${nisnStr}`,
      kelas: siswa.kelas || '',
      kegiatan,
      status: statusUpper
    });
    saveAbsenHariIni(rekapList);
  }

  updateCounters();
  if (!silent) {
    setStatus(`${statusUpper}: ${siswa.nama || nisnStr} (${siswa.kelas || '-'}) - ${kegiatan}`);
  }
  return true;
}

// =========================================
// 5. EFEK ANIMASI (QR)
// =========================================
function bersihkanEfek() {
  const lama = document.getElementById('fxLayer');
  if (lama) lama.remove();
}

function jalankanEfek(jenis) {
  if (!kameraAktif || activeMode !== 'qr') { bersihkanEfek(); return; }
  bersihkanEfek();
  const layer = document.createElement('div');
  layer.id = 'fxLayer';
  layer.className = 'fx-layer';
  document.body.appendChild(layer);

  if (jenis === 'petasan') {
    const simbol = ['🎉', '🎊', '✨', '🎆', '🥳', '⭐'];
    for (let i = 0; i < 18; i++) {
      const el = document.createElement('span');
      el.className = 'fx-confetti';
      el.textContent = simbol[i % simbol.length];
      el.style.left = (Math.random() * 94) + '%';
      el.style.animationDuration = (2.2 + Math.random() * 2.0).toFixed(2) + 's';
      el.style.animationDelay = (Math.random() * 2.5).toFixed(2) + 's';
      layer.appendChild(el);
    }
  } else if (jenis === 'boom') {
    const badge = document.createElement('div');
    badge.className = 'fx-boom-badge';
    badge.textContent = '💥 BOOM!';
    layer.appendChild(badge);
  } else if (jenis === 'api') {
    const bg = document.createElement('div');
    bg.className = 'fx-fire-bg';
    layer.appendChild(bg);
    for (let i = 0; i < 40; i++) {
      const api = document.createElement('span');
      api.className = 'fx-fire-emoji';
      api.textContent = '🔥';
      api.style.left = (Math.random() * 94) + '%';
      api.style.top = (Math.random() * 94) + '%';
      api.style.fontSize = (28 + Math.random() * 34).toFixed(0) + 'px';
      api.style.animationDuration = (0.9 + Math.random() * 1.1).toFixed(2) + 's';
      api.style.animationDelay = (Math.random() * 1.6).toFixed(2) + 's';
      layer.appendChild(api);
    }
  }
}

function ambilDataHitungScan() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_HITUNG_SCAN);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function tambahHitungScan(nisn, kegiatan) {
  const data = ambilDataHitungScan();
  const key = `${getTodayKey()}|${kegiatan}|${String(nisn).trim()}`;
  const jumlahBaru = (data[key] || 1) + 1;
  data[key] = jumlahBaru;
  localStorage.setItem(STORAGE_KEY_HITUNG_SCAN, JSON.stringify(data));
  return jumlahBaru;
}

// =========================================
// 6. AUTO-KIRIM 10 MENIT & KIRIM KE SHEETS
// =========================================
function stopAutoSendTimer() {
  if (autoSendInterval) {
    clearInterval(autoSendInterval);
    autoSendInterval = null;
  }
  autoSendTargetTime = null;
  const badge = document.getElementById('countdownTimer');
  if (badge) badge.classList.add('hidden');
}

function updateAutoSendUI() {
  if (!autoSendTargetTime) return;
  const badge = document.getElementById('countdownTimer');
  if (!badge) return;

  const sisaMs = autoSendTargetTime - Date.now();
  if (sisaMs <= 0) {
    stopAutoSendTimer();
    kirimKeSheets(true);
    return;
  }
  const totalDetik = Math.ceil(sisaMs / 1000);
  const menit = String(Math.floor(totalDetik / 60)).padStart(2, '0');
  const detik = String(totalDetik % 60).padStart(2, '0');
  badge.textContent = `Auto-kirim: ${menit}:${detik}`;
  badge.classList.remove('hidden');
}

function startAutoSendTimer() {
  stopAutoSendTimer();
  if (ambilAntrean().length === 0) return;
  autoSendTargetTime = Date.now() + AUTO_SEND_DELAY_MS;
  updateAutoSendUI();
  autoSendInterval = setInterval(updateAutoSendUI, 1000);
}

async function kirimKeSheets(isAuto = false) {
  if (isSendingBatch || isSendingSheets) return;
  const antrean = ambilAntrean();

  if (antrean.length === 0) {
    if (!isAuto) {
      await showPopup({
        title: 'Belum Ada Antrean',
        message: 'Tidak ada data antrean baru yang perlu dikirim ke Google Sheets.',
        type: 'info',
        okText: 'Oke'
      });
    }
    return;
  }

  if (!isAuto) {
    const jadi = await showPopup({
      title: 'Kirim ke Google Sheets?',
      message: `Kirim ${antrean.length} data absen dari antrean ke Google Sheets?\n\nData yang sudah ada tidak akan digandakan.`,
      type: 'info',
      okText: 'Kirim',
      cancelText: 'Batal'
    });
    if (!jadi) return;
  }

  stopAutoSendTimer();
  isSendingBatch = true;
  isSendingSheets = true;

  const btn = document.getElementById('btnKirimSheets');
  const textAsli = btn ? btn.textContent : 'KIRIM';
  if (btn) { btn.disabled = true; btn.textContent = 'MENGIRIM...'; }
  setStatus(isAuto ? 'Auto-kirim: mengirim antrean ke Sheets...' : 'Mengirim antrean ke Sheets...');

  const perKegiatan = {};
  antrean.forEach((item) => {
    if (!perKegiatan[item.kegiatan]) perKegiatan[item.kegiatan] = [];
    perKegiatan[item.kegiatan].push({
      nisn: item.nisn,
      keterangan: item.keterangan,
      jam: item.waktu || ''
    });
  });

  let totalInserted = 0;
  let totalSkipped = 0;
  let punyaHitunganServer = false;

  try {
    for (const keg of Object.keys(perKegiatan)) {
      const itemsKeg = perKegiatan[keg];
      const res = await panggilServer({
        action: 'simpanAbsenMassal',
        payload: { kegiatan: keg, items: itemsKeg }
      });

      const inserted = (res && typeof res.inserted === 'number')
        ? res.inserted
        : (res && typeof res.added === 'number' ? res.added : null);

      if (inserted !== null) {
        punyaHitunganServer = true;
        totalInserted += inserted;
        totalSkipped += (res && typeof res.skipped === 'number')
          ? res.skipped
          : Math.max(0, itemsKeg.length - inserted);
      } else {
        totalInserted += itemsKeg.length;
      }
    }

    simpanAntrean([]);
    localStorage.removeItem(STORAGE_KEY_HITUNG_SCAN);

    const statusText = punyaHitunganServer
      ? (totalInserted === 0
          ? `0 terkirim (${totalSkipped} sudah ada di Sheet)`
          : `${totalInserted} terkirim` + (totalSkipped > 0 ? ` (${totalSkipped} sudah ada)` : ''))
      : `${totalInserted} data terkirim`;

    setStatus(`SELESAI! ${statusText} ✓`);
    getarHP([80, 50, 80]);
    ucapkanTeks(totalInserted === 0 ? '0 terkirim, data sudah ada' : `Berhasil mengirim ${totalInserted} data absen`);

    if (!isAuto) {
      await showPopup({
        title: totalInserted === 0 ? '0 Terkirim' : 'Berhasil Dikirim!',
        message: punyaHitunganServer
          ? (totalInserted === 0
              ? `0 terkirim. Semua ${totalSkipped} data sudah ada di Google Sheets.`
              : `${totalInserted} data baru terkirim.` + (totalSkipped > 0 ? `\n${totalSkipped} data sudah ada (dilewati).` : ''))
          : `${totalInserted} data absen diproses ke Google Sheets.`,
        type: totalInserted === 0 ? 'info' : 'success',
        okText: 'Oke'
      });
    }
  } catch (err) {
    setStatus('Belum ada sinyal (data tetap aman di HP).', true);
    if (!isAuto) {
      await showPopup({
        title: 'Belum Terkirim',
        message: 'Pastikan ada koneksi internet. Data tetap aman tersimpan di HP.',
        type: 'warn',
        okText: 'Tutup'
      });
    }
    if (!kameraAktif && ambilAntrean().length > 0) startAutoSendTimer();
  } finally {
    isSendingBatch = false;
    isSendingSheets = false;
    if (btn) { btn.disabled = false; btn.textContent = textAsli; }
  }
}

window.addEventListener('online', () => {
  if (ambilAntrean().length > 0 && !isSendingBatch) {
    setTimeout(() => {
      if (ambilAntrean().length > 0 && !isSendingBatch) kirimKeSheets(true);
    }, 2000);
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && autoSendTargetTime) updateAutoSendUI();
});

// =========================================
// 7. ENGINE QR / BARCODE & LOGIKA ABSEN BERSAMA
// =========================================
function prosesHasilAbsen(nisn, siswaData = null, isFace = false) {
  const kegiatan = getKegiatanAktif();
  const kelasHome = getKelasHomeAktif();
  const nisnBersih = String(nisn).trim();
  const dataSiswa = siswaData || cacheSiswa[nisnBersih];
  const namaTampil = dataSiswa && dataSiswa.nama ? dataSiswa.nama : nisnBersih;
  const namaBicara = dataSiswa && dataSiswa.nama ? formatNamaBicara(dataSiswa.nama) : '';
  const kelasSiswa = dataSiswa ? String(dataSiswa.kelas || '').trim().toUpperCase() : '';

  if (kelasHome !== '' && dataSiswa && kelasSiswa !== kelasHome) {
    const kelasBicara = formatKelasBicara(kelasHome);
    const pesanTolak = `${namaTampil} kamu bukan anggota ${kelasHome}`;
    setStatus(pesanTolak, true);
    getarHP([120, 60, 120]);
    ucapkanTeks(`${namaBicara || nisnBersih} kamu bukan anggota kelas ${kelasBicara}`);
    tampilkanPopupScan(nisnBersih, pesanTolak, false, dataSiswa);
    if (!isFace) jalankanEfek('boom');
    return { status: 'wrong_class', label: namaTampil };
  }

  if (cekSudahAbsen(nisnBersih, kegiatan)) {
    const ke = tambahHitungScan(nisnBersih, kegiatan);
    let pesanLayar = `SUDAH ABSEN (${ke}x) - ${kegiatan}`;
    let teksSuara = '';
    let jenisEfek = 'boom';

    if (ke >= 2 && ke <= 5) {
      pesanLayar = `STOP! Sudah Absen ${ke}x - ${kegiatan}`;
      teksSuara = namaBicara ? `Stop, berhenti ${namaBicara}, kamu sudah absen ${ke} kali` : `Stop, berhenti, kamu sudah absen ${ke} kali`;
      jenisEfek = 'boom';
    } else if (ke >= 6) {
      pesanLayar = `WOI! Sudah Absen ${ke}x - ${kegiatan}`;
      teksSuara = namaBicara ? `Woi, ${namaBicara}, kamu sudah absen ${ke} kali` : `Woi, kamu sudah absen ${ke} kali`;
      jenisEfek = 'api';
    } else {
      teksSuara = namaBicara ? `Sudah Absen ${namaBicara}` : 'Sudah Absen';
    }

    setStatus(pesanLayar, true);
    getarHP([100, 80, 100]);
    ucapkanTeks(teksSuara);
    tampilkanPopupScan(nisnBersih, pesanLayar, false, dataSiswa);
    if (!isFace) jalankanEfek(jenisEfek);
    return { status: 'duplicate', label: namaTampil };
  }

  catatAbsenUnified(dataSiswa || nisnBersih, 'HADIR', kegiatan, false);
  const pesan = `TERSIMPAN LOKAL - ${kegiatan}`;
  setStatus(pesan, false);
  getarHP(150);
  ucapkanTeks(namaBicara ? `${namaBicara} Berhasil Absen` : 'Berhasil Absen');
  tampilkanPopupScan(nisnBersih, pesan, true, dataSiswa);
  if (!isFace) jalankanEfek('petasan');
  return { status: 'saved', label: namaTampil };
}

function hapusTeksSelectCamera() {
  const reader = document.getElementById('reader');
  if (!reader) return;
  const walker = document.createTreeWalker(reader, NodeFilter.SHOW_TEXT, null, false);
  let node;
  while ((node = walker.nextNode())) {
    if (node.parentElement && (node.parentElement.tagName === 'OPTION' || node.parentElement.tagName === 'SELECT')) continue;
    if (/select camera/i.test(node.nodeValue)) node.nodeValue = '';
  }
}

function pasangListenerTombolKamera() {
  const btnStart = document.getElementById('html5-qrcode-button-camera-start');
  const btnStop = document.getElementById('html5-qrcode-button-camera-stop');

  if (btnStart && !btnStart.dataset.timerBound) {
    btnStart.dataset.timerBound = '1';
    btnStart.addEventListener('click', () => { kameraAktif = true; stopAutoSendTimer(); });
  }
  if (btnStop && !btnStop.dataset.timerBound) {
    btnStop.dataset.timerBound = '1';
    btnStop.addEventListener('click', () => { kameraAktif = false; bersihkanEfek(); startAutoSendTimer(); });
  }
}

function onScanSuccess(decodedText) {
  if (activeMode !== 'qr' || isProcessingScan) return;
  isProcessingScan = true;
  kameraAktif = true;
  if (scanner) { try { scanner.pause(); } catch (e) {} }
  stopAutoSendTimer();

  const nisnBersih = String(decodedText).trim();
  const dataSiswa = cacheSiswa[nisnBersih];
  prosesHasilAbsen(nisnBersih, dataSiswa, false);

  setTimeout(() => {
    tutupPopupScan();
    isProcessingScan = false;
    if (scanner && activeMode === 'qr') { try { scanner.resume(); } catch (e) {} }
    setStatus('Menunggu hasil scan...', false);
  }, 2500);
}

function startQrScanner() {
  if (scanner || typeof Html5QrcodeScanner === 'undefined') return;
  const readerEl = document.getElementById('reader');
  if (!readerEl) return;

  if (!qrObserver) {
    qrObserver = new MutationObserver(() => {
      hapusTeksSelectCamera();
      pasangListenerTombolKamera();
    });
  }
  qrObserver.observe(readerEl, { childList: true, subtree: true });

  scanner = new Html5QrcodeScanner('reader', { fps: 10, qrbox: 250 });
  scanner.render(onScanSuccess);
  setTimeout(() => { hapusTeksSelectCamera(); pasangListenerTombolKamera(); }, 300);
}

async function stopQrScanner() {
  kameraAktif = false;
  bersihkanEfek();
  if (qrObserver) {
    try { qrObserver.disconnect(); } catch (e) {}
  }
  if (scanner) {
    try { await scanner.clear(); } catch (e) {}
    scanner = null;
  }
  const readerEl = document.getElementById('reader');
  if (readerEl) readerEl.innerHTML = '';
}

// =========================================
// 8. ENGINE FACE-ID & KONVERSI OTOMATIS FOTO GITHUB
// =========================================
async function loadModels() {
  const statusEl = document.getElementById('statusModel');
  if (typeof faceapi === 'undefined') {
    if (statusEl) statusEl.textContent = 'face-api.js belum termuat';
    return;
  }
  try {
    if (statusEl) statusEl.textContent = 'Memuat model AI...';
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
      faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL)
    ]);
    modelLoaded = true;
    if (statusEl) statusEl.textContent = 'Model AI Siap ✓';
    await rebuildFaceMatcher();
    if (activeMode === 'face') {
      autoIndexFacesFromGitHub();
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = 'Gagal muat model (cek internet)';
  }
}

async function rebuildFaceMatcher() {
  if (typeof faceapi === 'undefined' || !modelLoaded) return;
  const siswaList = await getAllSiswaIDB();
  const labeled = [];
  for (const s of siswaList) {
    if (s.descriptor && s.descriptor.length === 128) {
      labeled.push(new faceapi.LabeledFaceDescriptors(s.nisn, [new Float32Array(s.descriptor)]));
    }
  }
  faceMatcher = labeled.length > 0 ? new faceapi.FaceMatcher(labeled, 0.55) : null;
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal muat: ' + src));
    img.src = src;
  });
}

async function autoIndexFacesFromGitHub() {
  if (isAutoIndexingFaces || !modelLoaded || !db) return;
  isAutoIndexingFaces = true;

  const statusEl = document.getElementById('statusModel');
  try {
    const allSiswa = await getAllSiswaIDB();
    const pending = allSiswa.filter((s) => {
      const kelas = String(s.kelas || '').trim().toUpperCase();
      const hasDesc = Array.isArray(s.descriptor) && s.descriptor.length === 128;
      return FOTO_CONFIG.kelasBinaan.has(kelas) && !hasDesc;
    });

    if (pending.length === 0) {
      if (statusEl) statusEl.textContent = 'Model AI Siap ✓';
      return;
    }

    let berhasil = 0;
    for (let i = 0; i < pending.length; i++) {
      if (activeMode !== 'face') break;

      const siswa = pending[i];
      const nisn = String(siswa.nisn || '').trim();
      if (!nisn) continue;

      if (statusEl) {
        statusEl.textContent = `Menyiapkan wajah (${i + 1}/${pending.length})...`;
      }

      const urls = [
        `${FOTO_CONFIG.folder}/${nisn}.jpg`,
        `${FOTO_CONFIG.folder}/${nisn}.png`
      ];

      let img = null;
      for (const url of urls) {
        try {
          img = await loadImageElement(url);
          break;
        } catch (e) {}
      }
      if (!img) continue;

      try {
        const detection = await faceapi
          .detectSingleFace(img, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 }))
          .withFaceLandmarks()
          .withFaceDescriptor();

        if (detection) {
          siswa.descriptor = Array.from(detection.descriptor);
          await saveSiswaIDB(siswa);
          berhasil++;
        }
      } catch (e) {}
    }

    if (berhasil > 0) {
      await rebuildFaceMatcher();
      const modalData = document.getElementById('modalData');
      if (modalData && !modalData.classList.contains('hidden')) {
        await renderSiswaData();
      }
    }

    if (statusEl) {
      statusEl.textContent = berhasil > 0
        ? `Model AI Siap ✓ (+${berhasil} wajah)`
        : 'Model AI Siap ✓';
    }
  } finally {
    isAutoIndexingFaces = false;
  }
}

async function loadCameraList() {
  const select = document.getElementById('cameraSelect');
  if (!select || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoDevices = devices.filter((d) => d.kind === 'videoinput');
    select.innerHTML = '';
    if (videoDevices.length === 0) {
      select.innerHTML = '<option value="user">Kamera Depan</option><option value="environment">Kamera Belakang</option>';
      return;
    }
    videoDevices.forEach((device, idx) => {
      const opt = document.createElement('option');
      opt.value = device.deviceId;
      opt.textContent = device.label || `camera ${idx + 1}`;
      select.appendChild(opt);
    });
  } catch (err) {
    select.innerHTML = '<option value="user">Kamera Depan</option><option value="environment">Kamera Belakang</option>';
  }
}

async function startFaceCamera() {
  if (!modelLoaded) {
    await showPopup({
      title: 'Tunggu Sebentar',
      message: 'Model AI masih dimuat, tunggu sebentar ya.',
      type: 'info',
      okText: 'Oke'
    });
    return;
  }

  stopAutoSendTimer();
  stopFaceCamera(false);

  const selectVal = document.getElementById('cameraSelect').value;
  const constraints = { video: true, audio: false };
  if (selectVal === 'user' || selectVal === 'environment') {
    constraints.video = { facingMode: selectVal };
  } else if (selectVal) {
    constraints.video = { deviceId: { exact: selectVal } };
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
    const video = document.getElementById('video');
    video.srcObject = stream;

    document.getElementById('cameraPlaceholder').classList.add('hidden');
    document.getElementById('cameraContainer').classList.remove('hidden');
    document.getElementById('btnStartScan').classList.add('hidden');
    document.getElementById('btnStopScan').classList.remove('hidden');
    setStatus(`Scanning wajah (${getKegiatanAktif()})...`);

    video.onloadedmetadata = () => {
      video.play();
      loadCameraList();
      startFaceScanningLoop();
    };
  } catch (err) {
    await showPopup({
      title: 'Kamera Tidak Dapat Diakses',
      message: err.message,
      type: 'warn',
      okText: 'Tutup'
    });
  }
}

function stopFaceCamera(triggerTimer = true) {
  if (scanInterval) {
    clearInterval(scanInterval);
    scanInterval = null;
  }
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  const camContainer = document.getElementById('cameraContainer');
  const camPlaceholder = document.getElementById('cameraPlaceholder');
  const btnStop = document.getElementById('btnStopScan');
  const btnStart = document.getElementById('btnStartScan');
  if (camContainer) camContainer.classList.add('hidden');
  if (camPlaceholder) camPlaceholder.classList.remove('hidden');
  if (btnStop) btnStop.classList.add('hidden');
  if (btnStart) btnStart.classList.remove('hidden');

  if (triggerTimer) {
    setStatus('Scanning dihentikan.');
    startAutoSendTimer();
  }
}

function triggerUnknownFaceNotif() {
  const now = Date.now();
  if (now - lastUnknownNotif > 4000) {
    lastUnknownNotif = now;
    setStatus('WAJAH TIDAK TERDETEKSI / TERDAFTAR', true);
    ucapkanTeks('Wajah tidak terdaftar.');
  }
}

function startFaceScanningLoop() {
  const video = document.getElementById('video');
  const overlay = document.getElementById('overlay');

  scanInterval = setInterval(async () => {
    if (activeMode !== 'face' || !modelLoaded || isFaceProcessing || video.paused || video.ended) return;

    const displaySize = { width: video.clientWidth, height: video.clientHeight };
    if (displaySize.width === 0 || displaySize.height === 0) return;
    faceapi.matchDimensions(overlay, displaySize);

    const detection = await faceapi
      .detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 }))
      .withFaceLandmarks()
      .withFaceDescriptor();

    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!detection) return;

    const resized = faceapi.resizeResults(detection, displaySize);
    const box = resized.detection.box;

    let label = 'Wajah tidak terdaftar';
    if (faceMatcher) {
      const bestMatch = faceMatcher.findBestMatch(detection.descriptor);
      if (bestMatch.label !== 'unknown') {
        const nisn = bestMatch.label;
        const now = Date.now();
        if (nisn === lastFaceScanNisn && now - lastFaceScanTime < 2600) {
          label = 'Memproses...';
        } else {
          isFaceProcessing = true;
          lastFaceScanNisn = nisn;
          lastFaceScanTime = now;
          try {
            const list = await getAllSiswaIDB();
            const siswa = list.find((s) => s.nisn === nisn);
            if (siswa) {
              const hasil = prosesHasilAbsen(nisn, siswa, true);
              label = hasil.label || siswa.nama;
            }
          } finally {
            setTimeout(() => { isFaceProcessing = false; }, 1200);
          }
        }
      } else {
        triggerUnknownFaceNotif();
      }
    } else {
      triggerUnknownFaceNotif();
    }

    const drawBox = new faceapi.draw.DrawBox(box, { label });
    drawBox.draw(overlay);
  }, 500);
}

async function scanFromFile(file) {
  if (!modelLoaded) {
    await showPopup({ title: 'Tunggu Sebentar', message: 'Model AI belum siap.', type: 'info', okText: 'Oke' });
    return;
  }
  try {
    const img = await faceapi.bufferToImage(file);
    const detection = await faceapi
      .detectSingleFace(img, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 }))
      .withFaceLandmarks()
      .withFaceDescriptor();
    if (!detection || !faceMatcher) {
      setStatus('WAJAH TIDAK TERDETEKSI / TERDAFTAR', true);
      ucapkanTeks('Wajah tidak terdaftar.');
      return;
    }
    const bestMatch = faceMatcher.findBestMatch(detection.descriptor);
    if (bestMatch.label === 'unknown') {
      setStatus('WAJAH TIDAK TERDETEKSI / TERDAFTAR', true);
      ucapkanTeks('Wajah tidak terdaftar.');
      return;
    }
    const list = await getAllSiswaIDB();
    const siswa = list.find((s) => s.nisn === bestMatch.label);
    if (siswa) {
      prosesHasilAbsen(siswa.nisn, siswa, true);
    }
  } catch (err) {
    await showPopup({ title: 'Gagal Memproses Gambar', message: err.message, type: 'warn', okText: 'Tutup' });
  }
}

// =========================================
// 9. SAKELAR MODE QR <-> FACE-ID
// =========================================
async function applyModeUI(mode) {
  activeMode = (mode === 'face') ? 'face' : 'qr';
  localStorage.setItem(STORAGE_MODE_KEY, activeMode);
  document.body.setAttribute('data-mode', activeMode);

  const subtitle = document.getElementById('modeSubtitle');
  const labelBtn = document.getElementById('switchModeLabel');
  const iconBtn = document.getElementById('switchModeIcon');
  const labelRekap = document.getElementById('labelDataRekap');

  if (activeMode === 'face') {
    if (subtitle) subtitle.textContent = '(FACE ID)';
    if (labelBtn) labelBtn.textContent = 'QR';
    if (iconBtn) iconBtn.textContent = '▦';
    if (labelRekap) labelRekap.textContent = 'Rekap Excel, Lihat Rekapan & Backup Wajah';

    await stopQrScanner();
    await loadCameraList();
    if (!modelLoaded) {
      loadModels().then(() => syncMasterFromAppsScript(false));
    } else {
      autoIndexFacesFromGitHub();
    }
    setStatus('Mode FACE-ID aktif. Tekan Start Scanning.');
  } else {
    if (subtitle) subtitle.textContent = '(BARCODE)';
    if (labelBtn) labelBtn.textContent = 'FACE-ID';
    if (iconBtn) iconBtn.textContent = '☺';
    if (labelRekap) labelRekap.textContent = 'Rekap Excel, Lihat Rekapan & Backup Data';

    stopFaceCamera(false);
    startQrScanner();
    setStatus('Mode QR / BARCODE aktif. Menunggu hasil scan...');
  }

  await populateKelasHomeDropdown();
  await updateCounters();
}

// =========================================
// 10. DROPDOWN, COUNTER & MODAL
// =========================================
async function populateKelasHomeDropdown() {
  const kelasSet = getUniqueKelasListFromArray(await getAllSiswaUnified());
  const select = document.getElementById('selectKelasHome');
  if (!select) return;
  const prevVal = (select.value || '').trim().toUpperCase();
  select.innerHTML = '<option value="">Semua Kelas</option>';
  kelasSet.forEach((k) => {
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = k;
    select.appendChild(opt);
  });
  select.value = (prevVal && kelasSet.includes(prevVal)) ? prevVal : '';
}

async function populateKelasDropdownById(id, defaultLabel = '-- Pilih Kelas --') {
  const kelasSet = getUniqueKelasListFromArray(await getAllSiswaUnified());
  const select = document.getElementById(id);
  if (!select) return;
  const prevVal = (select.value || '').trim().toUpperCase();
  select.innerHTML = `<option value="">${defaultLabel}</option>`;
  kelasSet.forEach((k) => {
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = k;
    select.appendChild(opt);
  });
  if (prevVal && kelasSet.includes(prevVal)) select.value = prevVal;
}

async function updateCounters() {
  const siswaList = await getAllSiswaUnified();
  const absenList = getAbsenHariIni();
  const kegiatan = getKegiatanAktif();
  const kelasHome = getKelasHomeAktif();
  const isShalat = isKegiatanShalat(kegiatan);

  const nisnSudah = new Set(absenList.filter((a) => a.kegiatan === kegiatan).map((a) => String(a.nisn).trim()));
  const filtered = siswaList.filter((s) => {
    const kelasSiswa = String(s.kelas || '').trim().toUpperCase();
    if (kelasHome && kelasSiswa !== kelasHome) return false;
    if (isShalat && isNonMuslim(s)) return false;
    return true;
  });

  const elBelum = document.getElementById('countBelum');
  const elRekap = document.getElementById('countRekap');
  if (elBelum) elBelum.textContent = filtered.filter((s) => !nisnSudah.has(String(s.nisn).trim())).length;
  if (elRekap) elRekap.textContent = absenList.length;
}

async function renderManualTable(kelas) {
  const tbody = document.getElementById('tbodyManualGrid');
  tbody.innerHTML = '';
  if (!kelas) return;

  const kegiatan = document.getElementById('selectKegiatanGrid').value;
  const statuses = getStatusListForKegiatan(kegiatan);
  const isShalat = isKegiatanShalat(kegiatan);

  const siswaList = (await getAllSiswaUnified())
    .filter((s) => String(s.kelas || '').trim().toUpperCase() === kelas)
    .sort((a, b) => a.nama.localeCompare(b.nama));

  const absenList = getAbsenHariIni().filter((a) => a.kegiatan === kegiatan);
  const mapSudah = {};
  absenList.forEach((a) => { mapSudah[String(a.nisn).trim()] = a; });

  siswaList.forEach((s, idx) => {
    const rec = mapSudah[String(s.nisn).trim()];
    const savedStatus = rec ? String(rec.status).toUpperCase() : '';
    const nonMuslimDisabled = isShalat && isNonMuslim(s);
    const isLocked = nonMuslimDisabled || Boolean(rec);

    const tr = document.createElement('tr');
    if (nonMuslimDisabled) tr.classList.add('row-nonmuslim');
    else if (rec) tr.classList.add('row-saved');

    const radiosHtml = statuses.map((st) => {
      const isChecked = savedStatus === st.toUpperCase();
      return `
        <label class="radio-pill ${isChecked ? 'selected' : ''}" style="${isLocked ? 'opacity:0.65; cursor:not-allowed;' : ''}">
          <input type="radio" name="status_${s.nisn}" value="${st}" data-nisn="${s.nisn}" ${isChecked ? 'checked' : ''} ${isLocked ? 'disabled' : ''} />
          <span>${st}</span>
        </label>
      `;
    }).join('');

    tr.innerHTML = `
      <td class="td-no">${idx + 1}</td>
      <td class="td-nama">
        <strong>${s.nama}</strong>
        <small>NISN: ${s.nisn}${s.jk ? ` • ${s.jk}` : ''}${s.agama ? ` • ${s.agama}` : ''}</small>
        ${nonMuslimDisabled ? '<span class="badge-nonmuslim">Non-Muslim</span>' : (rec ? `<span class="badge-tercatat">✓ ${rec.status} (${rec.jam})</span>` : '')}
      </td>
      <td class="td-status"><div class="radio-group">${radiosHtml}</div></td>
    `;
    tbody.appendChild(tr);
  });

  tbody.querySelectorAll('input[type="radio"]:not(:disabled)').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      const group = e.target.closest('.radio-group');
      group.querySelectorAll('.radio-pill').forEach((lbl) => lbl.classList.remove('selected'));
      e.target.closest('.radio-pill').classList.add('selected');
    });
  });
}

async function renderSiswaData() {
  const selectedKelas = (document.getElementById('selectKelasData').value || '').trim().toUpperCase();
  const container = document.getElementById('listSiswaData');
  container.innerHTML = '';

  if (!selectedKelas) {
    container.innerHTML = '<small style="color:#64748b;">Pilih kelas terlebih dahulu untuk melihat data siswa.</small>';
    return;
  }

  const allSiswa = await getAllSiswaUnified();
  const list = allSiswa
    .filter((s) => String(s.kelas || '').trim().toUpperCase() === selectedKelas)
    .sort((a, b) => a.nama.localeCompare(b.nama));

  if (list.length === 0) {
    container.innerHTML = '<small style="color:#64748b;">Tidak ada siswa di kelas ini.</small>';
    return;
  }

  list.forEach((s) => {
    const hasFace = Array.isArray(s.descriptor) && s.descriptor.length === 128;
    const item = document.createElement('div');
    item.className = 'list-item';
    item.innerHTML = `
      <div>
        <strong>${s.nama}</strong>
        <small>${s.nisn} • ${s.kelas}${s.jk ? ` • ${s.jk}` : ''}${s.agama ? ` • ${s.agama}` : ''}</small>
        ${activeMode === 'face' ? `<div style="font-size:0.74rem; font-weight:700; color:${hasFace ? '#16a34a' : '#d97706'};">${hasFace ? '✓ Wajah terdaftar' : 'Belum ada wajah'}</div>` : ''}
      </div>
      <div style="display:flex; gap:4px; flex-wrap:wrap; justify-content:flex-end;">
        <button class="btn-sm btn-amber" data-edit="${s.nisn}">Edit</button>
        ${activeMode === 'face' ? `<button class="btn-sm btn-green" data-photo="${s.nisn}">${hasFace ? 'Ulang' : 'Daftar'}</button>` : ''}
        <button class="btn-sm btn-red" data-del="${s.nisn}">×</button>
      </div>
    `;
    container.appendChild(item);
  });

  container.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const siswa = list.find((x) => x.nisn === btn.getAttribute('data-edit'));
      if (!siswa) return;
      document.getElementById('editSiswaNisn').value = siswa.nisn;
      document.getElementById('editSiswaNisnShow').value = siswa.nisn;
      document.getElementById('editSiswaNama').value = siswa.nama;
      document.getElementById('editSiswaKelas').value = siswa.kelas;
      document.getElementById('editSiswaJk').value = siswa.jk || '';
      document.getElementById('editSiswaAgama').value = siswa.agama || '';
      document.getElementById('modalEditSiswa').classList.remove('hidden');
    });
  });

  container.querySelectorAll('[data-photo]').forEach((btn) => {
    btn.addEventListener('click', () => {
      targetNisnForPhoto = btn.getAttribute('data-photo');
      document.getElementById('facePhotoInput').click();
    });
  });

  container.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nisn = btn.getAttribute('data-del');
      const yakin = await showPopup({
        title: 'Hapus Siswa?',
        message: `Hapus siswa dengan NISN ${nisn} dari aplikasi?`,
        type: 'warn',
        okText: 'Hapus',
        cancelText: 'Batal'
      });
      if (yakin) {
        delete cacheSiswa[nisn];
        simpanMasterLokal();
        await deleteSiswaIDB(nisn);
        await populateKelasHomeDropdown();
        await populateKelasDropdownById('selectKelasData');
        await renderSiswaData();
        await rebuildFaceMatcher();
        await updateCounters();
      }
    });
  });
}

async function renderBelum() {
  const siswaList = await getAllSiswaUnified();
  const absenList = getAbsenHariIni();
  const kegiatan = getKegiatanAktif();
  const kelasHome = getKelasHomeAktif();
  const isShalat = isKegiatanShalat(kegiatan);
  const nisnSudah = new Set(absenList.filter((a) => a.kegiatan === kegiatan).map((a) => String(a.nisn).trim()));

  const belumList = siswaList.filter((s) => {
    const kelasSiswa = String(s.kelas || '').trim().toUpperCase();
    if (kelasHome && kelasSiswa !== kelasHome) return false;
    if (isShalat && isNonMuslim(s)) return false;
    return !nisnSudah.has(String(s.nisn).trim());
  });

  const container = document.getElementById('listBelum');
  container.innerHTML = `<div style="font-size:0.8rem; font-weight:700; color:#14532d; margin-bottom:6px;">Kegiatan: ${kegiatan} | Kelas: ${kelasHome || 'Semua Kelas'}</div>`;

  if (belumList.length === 0) {
    container.innerHTML += '<small style="color:#16a34a;">Semua siswa sudah absen (atau belum ada data master).</small>';
    return;
  }

  belumList.forEach((s) => {
    const item = document.createElement('div');
    item.className = 'list-item';
    item.innerHTML = `
      <div><strong>${s.nama}</strong><small>${s.nisn} • ${s.kelas}</small></div>
      <button class="btn-sm btn-green" data-hadir-belum="${s.nisn}">Hadir</button>
    `;
    container.appendChild(item);
  });

  container.querySelectorAll('[data-hadir-belum]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nisn = btn.getAttribute('data-hadir-belum');
      const siswa = siswaList.find((x) => x.nisn === nisn) || cacheSiswa[nisn] || nisn;
      catatAbsenUnified(siswa, 'HADIR');
      await renderBelum();
    });
  });
}

function renderRekap() {
  const list = getAbsenHariIni();
  const selectedKelas = (document.getElementById('selectKelasRekap').value || '').trim().toUpperCase();
  const keyword = (document.getElementById('searchRekap').value || '').trim().toUpperCase();
  const container = document.getElementById('listRekap');
  container.innerHTML = '';

  if (!selectedKelas) {
    container.innerHTML = '<small style="color:#64748b;">Pilih kelas terlebih dahulu untuk menampilkan data rekap.</small>';
    return;
  }

  const filtered = list
    .map((a, idx) => ({ ...a, originalIndex: idx }))
    .filter((a) => {
      if (String(a.kelas || '').trim().toUpperCase() !== selectedKelas) return false;
      if (keyword && !String(a.nama || '').toUpperCase().includes(keyword)) return false;
      return true;
    });

  if (filtered.length === 0) {
    container.innerHTML = '<small style="color:#64748b;">Tidak ada data absen yang cocok.</small>';
    return;
  }

  filtered.forEach((a) => {
    const item = document.createElement('div');
    item.className = 'list-item';
    item.innerHTML = `
      <div><strong>${a.nama}</strong><small>${a.kelas} • ${a.kegiatan} • <b>${a.status}</b></small></div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:0.78rem; font-weight:700; color:#16a34a;">${a.jam}</span>
        <button class="btn-sm btn-amber" data-edit-absen="${a.originalIndex}" style="padding:5px 8px;">Edit</button>
      </div>
    `;
    container.appendChild(item);
  });

  container.querySelectorAll('[data-edit-absen]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-edit-absen'));
      const rec = list[idx];
      if (!rec) return;

      document.getElementById('editAbsenIndex').value = idx;
      document.getElementById('editAbsenInfo').textContent = `${rec.nama} (${rec.kelas}) — ${rec.kegiatan}`;

      const select = document.getElementById('editAbsenStatus');
      select.innerHTML = '';
      getStatusListForKegiatan(rec.kegiatan).forEach((st) => {
        const opt = document.createElement('option');
        opt.value = st.toUpperCase();
        opt.textContent = st.toUpperCase();
        if (st.toUpperCase() === String(rec.status).toUpperCase()) opt.selected = true;
        select.appendChild(opt);
      });
      document.getElementById('modalEditAbsen').classList.remove('hidden');
    });
  });
}

// =========================================
// 11. EXPORT EXCEL (12 SHEET) & LIHAT REKAPAN
// =========================================
const NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

function getNamaBulanFromDate(dateStr) {
  const parts = String(dateStr).split('-');
  return parts.length === 3 ? (NAMA_BULAN[parseInt(parts[1], 10) - 1] || '') : '';
}

function formatDateDMY(dateStr) {
  const parts = String(dateStr).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateStr;
}

function statusToCode(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'HADIR') return 'H';
  if (s === 'SAKIT') return 'S';
  if (s === 'IZIN') return 'I';
  if (s === 'ALPA') return 'A';
  if (s === 'TERLAMBAT') return 'T';
  if (s === 'HAID') return 'HAID';
  if (s === 'TIDAK SHALAT') return 'TS';
  return s;
}

function getAllAbsenRecords() {
  const allData = getAllRekapData();
  const out = [];
  Object.keys(allData).sort().forEach((tgl) => {
    (allData[tgl] || []).forEach((r) => out.push({ ...r, tanggal: r.tanggal || tgl }));
  });
  return out;
}

async function renderTabelRekapanPopup() {
  const wrap = document.getElementById('excelTableWrap');
  const kelas = (document.getElementById('selectKelasRekapan').value || '').trim().toUpperCase();
  const kegiatan = document.getElementById('selectKegiatanRekapan').value;
  if (!kelas) { wrap.innerHTML = '<small style="color:#64748b; padding:12px; display:block;">Belum ada data kelas.</small>'; return; }

  const siswaList = (await getAllSiswaUnified())
    .filter((s) => String(s.kelas || '').trim().toUpperCase() === kelas)
    .sort((a, b) => a.nama.localeCompare(b.nama));
  const allRecords = getAllAbsenRecords().filter((r) => String(r.kelas || '').trim().toUpperCase() === kelas && r.kegiatan === kegiatan);

  let html = '<table class="excel-table"><thead><tr><th>NO</th><th>NISN</th><th class="col-nama-left">NAMA</th>';
  if (kegiatan === 'MATEMATIKA') {
    const mtkDates = [...new Set(allRecords.map((r) => r.tanggal))].sort();
    const maxP = Math.max(10, mtkDates.length);
    for (let i = 1; i <= maxP; i++) html += `<th>P${i}</th>`;
    html += '</tr></thead><tbody>';
    siswaList.forEach((s, idx) => {
      html += `<tr><td>${idx + 1}</td><td>${s.nisn}</td><td class="col-nama-left">${s.nama}</td>`;
      for (let i = 0; i < maxP; i++) {
        const tgl = mtkDates[i];
        const rec = tgl ? allRecords.find((r) => r.nisn === s.nisn && r.tanggal === tgl) : null;
        html += `<td>${rec ? `${statusToCode(rec.status)} ${formatDateDMY(tgl)}` : ''}</td>`;
      }
      html += '</tr>';
    });
  } else {
    const isShalat = isKegiatanShalat(kegiatan);
    const bulanSet = new Set(allRecords.map((r) => getNamaBulanFromDate(r.tanggal)).filter(Boolean));
    const bulanList = bulanSet.size > 0 ? NAMA_BULAN.filter((b) => bulanSet.has(b)) : [NAMA_BULAN[new Date().getMonth()]];
    html += '<th>BULAN</th>';
    for (let d = 1; d <= 31; d++) html += `<th>${d}</th>`;
    html += isShalat ? '<th>L/P</th><th>H</th><th>S</th><th>I</th><th>A</th><th>HAID</th><th>TS</th>' : '<th>L/P</th><th>H</th><th>S</th><th>I</th><th>A</th><th>T</th>';
    html += '</tr></thead><tbody>';
    let no = 1;
    bulanList.forEach((bulan) => {
      siswaList.forEach((s) => {
        let h = 0, sk = 0, iz = 0, a = 0, t = 0, haid = 0, ts = 0, daysHtml = '';
        for (let d = 1; d <= 31; d++) {
          const dayStr = String(d).padStart(2, '0');
          const rec = allRecords.find((r) => r.nisn === s.nisn && getNamaBulanFromDate(r.tanggal) === bulan && String(r.tanggal).endsWith(`-${dayStr}`));
          if (rec) {
            const st = String(rec.status).toUpperCase();
            if (st === 'HADIR') h++; else if (st === 'SAKIT') sk++; else if (st === 'IZIN') iz++; else if (st === 'ALPA') a++; else if (st === 'TERLAMBAT') t++; else if (st === 'HAID') haid++; else if (st === 'TIDAK SHALAT') ts++;
            daysHtml += `<td>${statusToCode(st)}</td>`;
          } else daysHtml += '<td></td>';
        }
        html += `<tr><td>${no++}</td><td>${s.nisn}</td><td class="col-nama-left">${s.nama}</td><td>${bulan}</td>${daysHtml}`;
        html += isShalat ? `<td>${s.jk || ''}</td><td>${h}</td><td>${sk}</td><td>${iz}</td><td>${a}</td><td>${haid}</td><td>${ts}</td></tr>` : `<td>${s.jk || ''}</td><td>${h}</td><td>${sk}</td><td>${iz}</td><td>${a}</td><td>${t}</td></tr>`;
      });
    });
  }
  html += '</tbody></table>';
  wrap.innerHTML = html;
}

async function downloadExcelRekap() {
  if (typeof XLSX === 'undefined') {
    await showPopup({
      title: 'Excel Belum Siap',
      message: 'Library Excel (SheetJS) belum termuat.',
      type: 'warn',
      okText: 'Tutup'
    });
    return;
  }

  const siswaList = (await getAllSiswaUnified()).sort((a, b) =>
    String(a.kelas || '').localeCompare(String(b.kelas || '')) ||
    String(a.nama || '').localeCompare(String(b.nama || ''))
  );
  const allRecords = getAllAbsenRecords();
  const wb = XLSX.utils.book_new();

  // 1. MASTER SISWA
  const masterRows = [['NISN', 'NAMA', 'KELAS', 'L/P', 'AGAMA']];
  siswaList.forEach((s) => {
    masterRows.push([s.nisn, s.nama || '', s.kelas || '', s.jk || '', s.agama || '']);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(masterRows), 'MASTER SISWA');

  // 2. HASIL ABSEN
  const hasilRows = [['TANGGAL', 'JAM', 'NISN', 'NAMA', 'KELAS', 'KEGIATAN', 'STATUS']];
  allRecords.forEach((r) => {
    hasilRows.push([
      r.tanggal || '',
      r.jam || '',
      r.nisn || '',
      r.nama || '',
      r.kelas || '',
      r.kegiatan || '',
      r.status || ''
    ]);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(hasilRows), 'HASIL ABSEN');

  // 3-8. 6 SHEET KEGIATAN (urut kebawah per siswa & bulan, grid 1-31, total di ujung kanan)
  const daftarKegiatan = [
    'PIKET HARIAN',
    'LITERASI',
    'GERTAZ',
    'MATEMATIKA',
    'SHALAT DZUHUR',
    'SHALAT ASHAR'
  ];

  const now = new Date();
  const bulanBerjalan = NAMA_BULAN[now.getMonth()];
  const tahunBulanBerjalan = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const siswaMetaMap = {};
  siswaList.forEach((s) => {
    siswaMetaMap[String(s.nisn).trim()] = s;
  });

  const buatRekapBulanan = (recordsKeg, isShalat, isPiket) => {
    const grup = new Map();

    recordsKeg.forEach((r) => {
      const tgl = String(r.tanggal || '').trim();
      const parts = tgl.split('-');
      const ym = parts.length >= 2 ? `${parts[0]}-${parts[1]}` : tahunBulanBerjalan;
      const dayNum = parts.length === 3 ? parseInt(parts[2], 10) : 0;
      const namaBulan = getNamaBulanFromDate(tgl) || bulanBerjalan;
      const bulanLabel = parts.length === 3 ? `${namaBulan} ${parts[0]}` : namaBulan;

      const nisn = String(r.nisn || '').trim();
      if (!nisn) return;

      const meta = siswaMetaMap[nisn] || {};
      const nama = String(r.nama || meta.nama || `NISN: ${nisn}`).trim();
      const kelas = String(r.kelas || meta.kelas || '').trim().toUpperCase();
      const key = `${ym}|${nisn}`;

      if (!grup.has(key)) {
        grup.set(key, {
          ym,
          bulanLabel,
          nisn,
          nama,
          kelas,
          days: {},
          H: 0, S: 0, I: 0, A: 0, T: 0, HAID: 0, TS: 0
        });
      }

      const rowObj = grup.get(key);
      const st = String(r.status || '').toUpperCase();
      const code = statusToCode(st);

      if (dayNum >= 1 && dayNum <= 31) {
        rowObj.days[dayNum] = code;
      }

      if (code === 'H') rowObj.H++;
      else if (code === 'S') rowObj.S++;
      else if (code === 'I') rowObj.I++;
      else if (code === 'A') rowObj.A++;
      else if (code === 'T') rowObj.T++;
      else if (code === 'HAID') rowObj.HAID++;
      else if (code === 'TS') rowObj.TS++;
    });

    const sortedRows = Array.from(grup.values()).sort((a, b) =>
      a.ym.localeCompare(b.ym) ||
      a.kelas.localeCompare(b.kelas) ||
      a.nama.localeCompare(b.nama)
    );

    const dayHeaders = Array.from({ length: 31 }, (_, i) => String(i + 1));
    const tailHeaders = isShalat
      ? ['H', 'S', 'I', 'A', 'HAID', 'TS']
      : (isPiket ? ['H', 'S', 'I', 'A', 'T'] : ['H', 'S', 'I', 'A']);

    const aoa = [['NO', 'NISN', 'NAMA', 'KELAS', 'BULAN', ...dayHeaders, ...tailHeaders]];

    sortedRows.forEach((item, idx) => {
      const dayCells = dayHeaders.map((d) => item.days[parseInt(d, 10)] || '');
      const tailCells = isShalat
        ? [item.H, item.S, item.I, item.A, item.HAID, item.TS]
        : (isPiket ? [item.H, item.S, item.I, item.A, item.T] : [item.H, item.S, item.I, item.A]);

      aoa.push([idx + 1, item.nisn, item.nama, item.kelas, item.bulanLabel, ...dayCells, ...tailCells]);
    });

    return { aoa, rows: sortedRows };
  };

  const rekapPerKegiatan = {};

  daftarKegiatan.forEach((keg) => {
    const isShalat = isKegiatanShalat(keg);
    const isPiket = keg === 'PIKET HARIAN';
    const recKeg = allRecords.filter((r) => String(r.kegiatan || '').toUpperCase() === keg);

    const hasil = buatRekapBulanan(recKeg, isShalat, isPiket);
    rekapPerKegiatan[keg] = hasil.rows;
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(hasil.aoa), keg.slice(0, 31));
  });

  // 9-12. 4 SHEET TOTAL BULANAN TERPISAH
  const buildTotalSheet = (sheetName, kegiatan, isShalat, isPiket) => {
    const semuaRows = rekapPerKegiatan[kegiatan] || [];
    const rowsBulanIni = semuaRows.filter((r) => r.ym === tahunBulanBerjalan);
    const sumber = rowsBulanIni.length > 0 ? rowsBulanIni : semuaRows;

    const mapSiswa = new Map();
    sumber.forEach((r) => {
      const key = `${r.kelas}|${r.nisn}`;
      if (!mapSiswa.has(key)) {
        mapSiswa.set(key, {
          nisn: r.nisn,
          nama: r.nama,
          kelas: r.kelas,
          bulan: r.bulanLabel,
          H: 0, S: 0, I: 0, A: 0, T: 0, HAID: 0, TS: 0
        });
      }
      const acc = mapSiswa.get(key);
      acc.H += r.H;
      acc.S += r.S;
      acc.I += r.I;
      acc.A += r.A;
      acc.T += r.T;
      acc.HAID += r.HAID;
      acc.TS += r.TS;
    });

    const tailHeaders = isShalat
      ? ['H', 'S', 'I', 'A', 'HAID', 'TS']
      : (isPiket ? ['H', 'S', 'I', 'A', 'T'] : ['H', 'S', 'I', 'A']);

    const aoa = [['NO', 'NISN', 'NAMA', 'KELAS', 'BULAN', ...tailHeaders]];

    Array.from(mapSiswa.values())
      .sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama))
      .forEach((item, idx) => {
        const tailCells = isShalat
          ? [item.H, item.S, item.I, item.A, item.HAID, item.TS]
          : (isPiket ? [item.H, item.S, item.I, item.A, item.T] : [item.H, item.S, item.I, item.A]);
        aoa.push([idx + 1, item.nisn, item.nama, item.kelas, item.bulan, ...tailCells]);
      });

    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheetName);
  };

  buildTotalSheet('TotalPiketHarian', 'PIKET HARIAN', false, true);
  buildTotalSheet('TotalMtk', 'MATEMATIKA', false, false);
  buildTotalSheet('TotalShalatDzuhur', 'SHALAT DZUHUR', true, false);
  buildTotalSheet('TotalShalatAshar', 'SHALAT ASHAR', true, false);

  XLSX.writeFile(wb, `ABSEN_${activeMode.toUpperCase()}_${getTodayKey()}.xlsx`);
}

async function clearAppCacheAndReload() {
  const yakin = await showPopup({
    title: 'Hapus Cache Aplikasi?',
    message: 'Muat ulang aplikasi versi terbaru?\n\nData siswa dan rekap absen TIDAK akan terhapus.',
    type: 'info',
    okText: 'Muat Ulang',
    cancelText: 'Batal'
  });
  if (!yakin) return;
  try {
    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister()));
    }
    window.location.replace(`${window.location.href.split('?')[0]}?update=${Date.now()}`);
  } catch (err) {
    window.location.reload(true);
  }
}

// =========================================
// 12. INISIALISASI & EVENT LISTENERS
// =========================================
document.addEventListener('DOMContentLoaded', async () => {
  hideSplashScreen();
  muatMasterDariLokal();

  try {
    db = await openDB();
    const idbList = await getAllSiswaIDB();
    idbList.forEach((s) => {
      cacheSiswa[s.nisn] = { nisn: s.nisn, nama: s.nama, kelas: s.kelas, jk: s.jk || '', agama: s.agama || '' };
    });
    simpanMasterLokal();
  } catch (e) {}

  await applyModeUI(activeMode);

  document.getElementById('btnSwitchMode').addEventListener('click', async () => {
    const nextMode = activeMode === 'qr' ? 'face' : 'qr';
    await applyModeUI(nextMode);
  });

  syncMasterFromAppsScript(false);

  document.getElementById('selectKegiatan').addEventListener('change', () => {
    updateCounters();
    setStatus(`Pilih kegiatan: ${getKegiatanAktif()}`);
  });
  document.getElementById('selectKelasHome').addEventListener('change', () => {
    updateCounters();
    setStatus(`Filter kelas: ${getKelasHomeAktif() || 'Semua Kelas'}`);
  });

  document.getElementById('btnStartScan').addEventListener('click', startFaceCamera);
  document.getElementById('btnStopScan').addEventListener('click', () => stopFaceCamera(true));
  document.getElementById('btnKirimSheets').addEventListener('click', () => kirimKeSheets(false));
  document.getElementById('btnClearCache').addEventListener('click', clearAppCacheAndReload);
  document.getElementById('btnExportExcel').addEventListener('click', downloadExcelRekap);
  document.getElementById('btnExportExcel2').addEventListener('click', downloadExcelRekap);

  document.getElementById('scanFileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) {
      await scanFromFile(file);
      e.target.value = '';
    }
  });

  document.getElementById('btnInfo').addEventListener('click', async () => {
    await showPopup({
      title: 'Panduan Aplikasi',
      message: '• Tombol pojok kiri atas: pindah mode QR ↔ FACE-ID.\n• Pilih Kegiatan & Kelas di halaman awal.\n• KIRIM: Kirim antrean absen ke Google Sheets (auto-kirim 10 menit).\n• DATA: Import CSV, Bulk Foto (Face-ID), Lihat Rekapan, Excel, Backup/Restore.\n• INPUT MANUAL & Rekap: Edit status dan data siswa.',
      type: 'info',
      okText: 'Mengerti'
    });
  });

  document.getElementById('btnOpenManual').addEventListener('click', async () => {
    document.getElementById('selectKegiatanGrid').value = getKegiatanAktif();
    await populateKelasDropdownById('selectKelasGrid', '-- Pilih Kelas --');
    const kelasHome = getKelasHomeAktif();
    if (kelasHome) {
      document.getElementById('selectKelasGrid').value = kelasHome;
      await renderManualTable(kelasHome);
    }
    document.getElementById('modalManual').classList.remove('hidden');
  });
  document.getElementById('selectKegiatanGrid').addEventListener('change', () => renderManualTable(document.getElementById('selectKelasGrid').value));
  document.getElementById('selectKelasGrid').addEventListener('change', (e) => renderManualTable(e.target.value));

  document.getElementById('btnSaveGrid').addEventListener('click', async () => {
    const checkedRadios = Array.from(document.querySelectorAll('#tbodyManualGrid input[type="radio"]:checked:not(:disabled)'));
    if (checkedRadios.length === 0) {
      await showPopup({ title: 'Belum Ada Pilihan', message: 'Pilih status kehadiran terlebih dahulu.', type: 'info', okText: 'Oke' });
      return;
    }
    const kegiatan = document.getElementById('selectKegiatanGrid').value;
    checkedRadios.forEach((radio) => catatAbsenUnified(radio.getAttribute('data-nisn'), radio.value, kegiatan, true));
    await renderManualTable(document.getElementById('selectKelasGrid').value);
    await updateCounters();
    await showPopup({ title: 'Berhasil Disimpan!', message: `${checkedRadios.length} data absen baru masuk ke antrean.`, type: 'success', okText: 'Oke' });
  });

  document.getElementById('btnData').addEventListener('click', async () => {
    await populateKelasDropdownById('selectKelasData');
    await renderSiswaData();
    document.getElementById('modalData').classList.remove('hidden');
  });
  document.getElementById('selectKelasData').addEventListener('change', renderSiswaData);

  document.getElementById('btnBelum').addEventListener('click', async () => {
    await renderBelum();
    document.getElementById('modalBelum').classList.remove('hidden');
  });

  document.getElementById('btnRekap').addEventListener('click', async () => {
    await populateKelasDropdownById('selectKelasRekap');
    document.getElementById('searchRekap').value = '';
    renderRekap();
    document.getElementById('modalRekap').classList.remove('hidden');
  });
  document.getElementById('selectKelasRekap').addEventListener('change', renderRekap);
  document.getElementById('searchRekap').addEventListener('input', renderRekap);

  document.getElementById('btnLihatRekapan').addEventListener('click', async () => {
    await populateKelasDropdownById('selectKelasRekapan', '-- Pilih Kelas --');
    const kelasHome = getKelasHomeAktif();
    if (kelasHome) document.getElementById('selectKelasRekapan').value = kelasHome;
    document.getElementById('selectKegiatanRekapan').value = getKegiatanAktif();
    await renderTabelRekapanPopup();
    document.getElementById('modalLihatRekapan').classList.remove('hidden');
  });
  document.getElementById('selectKelasRekapan').addEventListener('change', renderTabelRekapanPopup);
  document.getElementById('selectKegiatanRekapan').addEventListener('change', renderTabelRekapanPopup);

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => document.getElementById(btn.dataset.close).classList.add('hidden'));
  });

  document.getElementById('formAddSiswa').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nisn = document.getElementById('inputNisn').value.trim();
    const nama = document.getElementById('inputNama').value.trim().toUpperCase();
    const kelas = document.getElementById('inputKelas').value.trim().toUpperCase();
    if (!nisn || !nama) return;

    cacheSiswa[nisn] = { nisn, nama, kelas, jk: '', agama: '' };
    simpanMasterLokal();
    await saveSiswaIDB({ nisn, nama, kelas, jk: '', agama: '', descriptor: null });

    e.target.reset();
    await populateKelasHomeDropdown();
    await populateKelasDropdownById('selectKelasData');
    document.getElementById('selectKelasData').value = kelas;
    await renderSiswaData();
    await updateCounters();
    await showPopup({ title: 'Berhasil Ditambahkan!', message: `Siswa ${nama} (${kelas}) tersimpan.`, type: 'success', okText: 'Oke' });
  });

  document.getElementById('formEditSiswa').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nisn = document.getElementById('editSiswaNisn').value;
    const nama = document.getElementById('editSiswaNama').value.trim().toUpperCase();
    const kelas = document.getElementById('editSiswaKelas').value.trim().toUpperCase();
    const jk = document.getElementById('editSiswaJk').value;
    const agama = document.getElementById('editSiswaAgama').value;

    cacheSiswa[nisn] = { nisn, nama, kelas, jk, agama };
    simpanMasterLokal();
    const existingIDB = (await getAllSiswaIDB()).find((s) => s.nisn === nisn);
    await saveSiswaIDB({ nisn, nama, kelas, jk, agama, descriptor: existingIDB ? existingIDB.descriptor : null });

    document.getElementById('modalEditSiswa').classList.add('hidden');
    await populateKelasHomeDropdown();
    await populateKelasDropdownById('selectKelasData');
    await renderSiswaData();
    await updateCounters();
    await showPopup({ title: 'Data Diperbarui!', message: `Data ${nama} berhasil disimpan.`, type: 'success', okText: 'Oke' });
  });

  document.getElementById('formEditAbsen').addEventListener('submit', (e) => {
    e.preventDefault();
    const idx = Number(document.getElementById('editAbsenIndex').value);
    const newStatus = document.getElementById('editAbsenStatus').value;
    const list = getAbsenHariIni();
    if (!list[idx]) return;
    list[idx].status = newStatus;
    list[idx].jam = new Date().toLocaleTimeString('id-ID', { hour12: false });
    saveAbsenHariIni(list);
    document.getElementById('modalEditAbsen').classList.add('hidden');
    renderRekap();
    updateCounters();
  });

  document.getElementById('csvInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    const existingIDB = await getAllSiswaIDB();
    const existingMap = {};
    existingIDB.forEach((s) => { existingMap[s.nisn] = s; });

    let count = 0;
    for (let i = 0; i < lines.length; i++) {
      const cols = lines[i].split(/[;,]/).map((c) => c.trim().replace(/^"|"$/g, ''));
      if (cols.length < 2) continue;
      if (i === 0 && cols[0].toUpperCase().includes('NISN')) continue;
      const nisn = cols[0];
      const nama = cols[1].toUpperCase();
      const kelas = (cols[2] || '').toUpperCase();
      const jk = (cols[3] || '').toUpperCase();
      const agama = (cols[4] || '').toUpperCase();
      const old = existingMap[nisn];

      cacheSiswa[nisn] = { nisn, nama, kelas, jk, agama };
      await saveSiswaIDB({ nisn, nama, kelas, jk, agama, descriptor: old ? old.descriptor : null });
      count++;
    }
    simpanMasterLokal();
    await populateKelasHomeDropdown();
    await populateKelasDropdownById('selectKelasData');
    await renderSiswaData();
    await updateCounters();
    await showPopup({ title: 'Import CSV Selesai!', message: `Berhasil mengimport ${count} data siswa.`, type: 'success', okText: 'Oke' });
    e.target.value = '';
  });

  document.getElementById('facePhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file || !targetNisnForPhoto) return;
    if (!modelLoaded) {
      await showPopup({ title: 'Tunggu Sebentar', message: 'Model AI belum selesai dimuat.', type: 'info', okText: 'Oke' });
      return;
    }
    try {
      const img = await faceapi.bufferToImage(file);
      const detection = await faceapi
        .detectSingleFace(img, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 }))
        .withFaceLandmarks()
        .withFaceDescriptor();
      if (!detection) {
        await showPopup({ title: 'Wajah Tidak Terdeteksi', message: 'Gunakan foto menghadap depan dengan cahaya cukup.', type: 'warn', okText: 'Tutup' });
        return;
      }
      const list = await getAllSiswaIDB();
      const siswa = list.find((s) => s.nisn === targetNisnForPhoto);
      if (siswa) {
        siswa.descriptor = Array.from(detection.descriptor);
        await saveSiswaIDB(siswa);
        await renderSiswaData();
        await rebuildFaceMatcher();
        await showPopup({ title: 'Wajah Terdaftar!', message: `Wajah ${siswa.nama} berhasil didaftarkan.`, type: 'success', okText: 'Oke' });
      }
    } catch (err) {
      await showPopup({ title: 'Gagal Memproses Foto', message: err.message, type: 'warn', okText: 'Tutup' });
    } finally {
      e.target.value = '';
      targetNisnForPhoto = null;
    }
  });

  document.getElementById('bulkFaceInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;
    if (!modelLoaded) {
      await showPopup({ title: 'Tunggu Sebentar', message: 'Model AI belum selesai dimuat.', type: 'info', okText: 'Oke' });
      e.target.value = '';
      return;
    }
    const statusEl = document.getElementById('bulkStatus');
    const allSiswa = await getAllSiswaIDB();
    let berhasil = 0, gagal = 0, tidakCocok = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const nisnFile = file.name.replace(/\.[^/.]+$/, '').trim();
      statusEl.textContent = `Memproses ${i + 1} / ${files.length}: ${file.name}...`;
      const siswa = allSiswa.find((s) => s.nisn === nisnFile);
      if (!siswa) { tidakCocok++; continue; }
      try {
        const img = await faceapi.bufferToImage(file);
        const detection = await faceapi
          .detectSingleFace(img, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 }))
          .withFaceLandmarks()
          .withFaceDescriptor();
        if (!detection) { gagal++; continue; }
        siswa.descriptor = Array.from(detection.descriptor);
        await saveSiswaIDB(siswa);
        berhasil++;
      } catch (err) {
        gagal++;
      }
    }
    await renderSiswaData();
    await rebuildFaceMatcher();
    statusEl.textContent = `Selesai! Berhasil: ${berhasil} | Gagal deteksi: ${gagal} | NISN tidak ditemukan: ${tidakCocok}`;
    await showPopup({ title: 'Proses Foto Selesai!', message: `✓ Berhasil: ${berhasil}\n✗ Gagal deteksi wajah: ${gagal}\n? NISN tidak cocok: ${tidakCocok}`, type: 'success', okText: 'Oke' });
    e.target.value = '';
  });

  document.getElementById('btnClearAbsen').addEventListener('click', async () => {
    const yakin = await showPopup({
      title: 'Hapus Rekap Hari Ini?',
      message: 'Yakin hapus semua rekap absen & antrean hari ini di HP?',
      type: 'warn',
      okText: 'Hapus',
      cancelText: 'Batal'
    });
    if (yakin) {
      saveAbsenHariIni([]);
      simpanAntrean([]);
      stopAutoSendTimer();
      renderRekap();
      await updateCounters();
    }
  });

  document.getElementById('btnBackupJson').addEventListener('click', async () => {
    const list = await getAllSiswaUnified();
    const blob = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `BACKUP_SISWA_${getTodayKey()}.json`;
    link.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('restoreJsonInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const list = JSON.parse(await file.text());
      for (const s of list) {
        if (s.nisn && s.nama) {
          cacheSiswa[s.nisn] = { nisn: s.nisn, nama: s.nama, kelas: s.kelas || '', jk: s.jk || '', agama: s.agama || '' };
          await saveSiswaIDB(s);
        }
      }
      simpanMasterLokal();
      await populateKelasHomeDropdown();
      await populateKelasDropdownById('selectKelasData');
      await renderSiswaData();
      await rebuildFaceMatcher();
      await updateCounters();
      await showPopup({ title: 'Restore Berhasil!', message: `Berhasil restore ${list.length} data siswa.`, type: 'success', okText: 'Oke' });
    } catch (err) {
      await showPopup({ title: 'File Tidak Valid', message: 'Pastikan file backup JSON benar.', type: 'warn', okText: 'Tutup' });
    } finally {
      e.target.value = '';
    }
  });
});
