/**
 * Daily Finance & Consumption Register Web App
 * Firebase Auth & Cloud Firestore Engine + Local Fallback
 */

import {
  auth,
  db,
  googleProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot
} from "./firebase-config.js";

// ==========================================
// 1. STATE MANAGEMENT & STORAGE KEYS
// ==========================================
const STORAGE_KEYS = {
  ITEMS: 'dcr_items_v1',
  HISTORY: 'dcr_history_v1',
  SETTINGS: 'dcr_settings_v1',
};

const DEFAULT_ITEMS = [
  { id: 'tea', name: 'Tea (चाय)', emoji: '🍵', rate: 10, unit: 'कप', colorClass: 'item-tea' },
  { id: 'water', name: 'Water Bottle (पानी)', emoji: '💧', rate: 20, unit: 'बोतल', colorClass: 'item-water' },
  { id: 'coffee', name: 'Coffee (कॉफ़ी)', emoji: '☕', rate: 20, unit: 'कप', colorClass: 'item-coffee' },
  { id: 'snack', name: 'Snacks (नाश्ता)', emoji: '🍪', rate: 15, unit: 'प्लेट', colorClass: 'item-snack' }
];

let state = {
  currentUser: null,
  items: [],
  selectedItemId: 'tea',
  inputBuffer: '1',
  mode: 'quick', // 'quick' (1-tap instant add) or 'multi' (type buffer & submit)
  soundEnabled: true,
  history: [],
  selectedDateFilter: getTodayISODate(),
  firestoreUnsubscribers: []
};

// ==========================================
// 2. WEB AUDIO SYNTHESIZER (POS BEEP SOUNDS)
// ==========================================
class SoundFX {
  constructor() {
    this.ctx = null;
  }

  init() {
    if (!this.ctx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) {
        this.ctx = new AudioContext();
      }
    }
  }

  playKey() {
    if (!state.soundEnabled) return;
    try {
      this.init();
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(800, this.ctx.currentTime);
      gain.gain.setValueAtTime(0.08, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.08);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.08);
    } catch (e) {}
  }

  playSuccess() {
    if (!state.soundEnabled) return;
    try {
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(587.33, now); // D5
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.15); // A5
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    } catch (e) {}
  }

  playDelete() {
    if (!state.soundEnabled) return;
    try {
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(160, now + 0.12);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    } catch (e) {}
  }
}

const sfx = new SoundFX();

// ==========================================
// 3. DATE & TIME HELPERS
// ==========================================
function getTodayISODate() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function updateLiveClock() {
  const now = new Date();
  
  // Day Name
  const days = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
  const dayName = days[now.getDay()];
  const liveDayEl = document.getElementById('liveDay');
  if (liveDayEl) liveDayEl.textContent = dayName;

  // Large Date (08 AUGUST 2026)
  const months = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
  const dateStr = `${String(now.getDate()).padStart(2, '0')} ${months[now.getMonth()]} ${now.getFullYear()}`;
  const liveDateEl = document.getElementById('liveDate');
  if (liveDateEl) liveDateEl.textContent = dateStr;

  // Current Month & Year Banner
  const monthYearStr = `CURRENT MONTH: ${months[now.getMonth()]} ${now.getFullYear()}`;
  const curMonthEl = document.getElementById('currentMonthYear');
  if (curMonthEl) curMonthEl.textContent = monthYearStr;

  // Month Total Label in Grand Card
  const shortMonth = months[now.getMonth()].substring(0, 3);
  const monthTotalLabelEl = document.getElementById('monthTotalLabel');
  if (monthTotalLabelEl) monthTotalLabelEl.textContent = `इस माह का कुल (${shortMonth} Total)`;

  // Live 12-hour Time with Seconds
  let hours = now.getHours();
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12; // 0 should be 12
  const formattedHours = String(hours).padStart(2, '0');

  const liveClockEl = document.getElementById('liveClock');
  const liveAmPmEl = document.getElementById('liveAmPm');
  if (liveClockEl) liveClockEl.textContent = `${formattedHours}:${minutes}:${seconds}`;
  if (liveAmPmEl) liveAmPmEl.textContent = ampm;
}

// ==========================================
// 4. STORAGE & CLOUD FIRESTORE SYNC
// ==========================================
function loadSavedLocalData() {
  try {
    const savedItems = localStorage.getItem(STORAGE_KEYS.ITEMS);
    state.items = savedItems ? JSON.parse(savedItems) : DEFAULT_ITEMS;

    const savedHistory = localStorage.getItem(STORAGE_KEYS.HISTORY);
    state.history = savedHistory ? JSON.parse(savedHistory) : [];

    const savedSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (savedSettings) {
      const parsed = JSON.parse(savedSettings);
      state.soundEnabled = parsed.soundEnabled ?? true;
      state.mode = parsed.mode || 'quick';
    }
  } catch (e) {
    console.error('Failed to load local data:', e);
    state.items = DEFAULT_ITEMS;
    state.history = [];
  }
}

function saveLocalItems() {
  localStorage.setItem(STORAGE_KEYS.ITEMS, JSON.stringify(state.items));
}

function saveLocalHistory() {
  localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(state.history));
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify({
    soundEnabled: state.soundEnabled,
    mode: state.mode
  }));
}

// Setup Cloud Firestore Listeners
function setupFirestoreListeners(user) {
  // Clear previous listeners
  state.firestoreUnsubscribers.forEach(unsub => unsub());
  state.firestoreUnsubscribers = [];

  const statusBadge = document.getElementById('cloudStatusBadge');
  const statusText = document.getElementById('cloudStatusText');
  if (statusBadge) statusBadge.classList.add('connected');
  if (statusText) statusText.textContent = 'Cloud Connected';

  // 1. Listen to User's Custom Items
  const itemsCol = collection(db, 'users', user.uid, 'items');
  const unsubItems = onSnapshot(itemsCol, (snapshot) => {
    if (!snapshot.empty) {
      const cloudItems = [];
      snapshot.forEach(docSnap => {
        cloudItems.push(docSnap.data());
      });
      // Combine with defaults if any
      const merged = [...DEFAULT_ITEMS];
      cloudItems.forEach(ci => {
        const idx = merged.findIndex(m => m.id === ci.id);
        if (idx >= 0) {
          merged[idx] = ci;
        } else {
          merged.push(ci);
        }
      });
      state.items = merged;
      saveLocalItems();
      renderItemButtons();
      renderSummaryCards();
    }
  }, (err) => {
    console.warn('Firestore items sync warning:', err);
  });
  state.firestoreUnsubscribers.push(unsubItems);

  // 2. Listen to User's Transaction History
  const historyCol = collection(db, 'users', user.uid, 'history');
  const unsubHistory = onSnapshot(historyCol, (snapshot) => {
    const cloudHistory = [];
    snapshot.forEach(docSnap => {
      cloudHistory.push(docSnap.data());
    });
    // Sort descending by timestamp
    cloudHistory.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    state.history = cloudHistory;
    saveLocalHistory();
    renderSummaryCards();
    renderHistoryList();
  }, (err) => {
    console.warn('Firestore history sync warning:', err);
  });
  state.firestoreUnsubscribers.push(unsubHistory);
}

// ==========================================
// 5. FIREBASE AUTHENTICATION (GOOGLE SIGN-IN)
// ==========================================
function setupAuthListeners() {
  const googleSignInBtn = document.getElementById('googleSignInBtn');
  const signOutBtn = document.getElementById('signOutBtn');
  const userProfile = document.getElementById('userProfile');
  const userAvatar = document.getElementById('userAvatar');
  const userName = document.getElementById('userName');
  const statusBadge = document.getElementById('cloudStatusBadge');
  const statusText = document.getElementById('cloudStatusText');

  // Google Sign-In Click
  if (googleSignInBtn) {
    googleSignInBtn.addEventListener('click', async () => {
      try {
        sfx.playKey();
        const result = await signInWithPopup(auth, googleProvider);
        showToast(`🎉 स्वागत है, ${result.user.displayName}!`, 'success');
      } catch (err) {
        console.error('Google Sign-in Error:', err);
        showToast(`साइन-इन त्रुटि: ${err.message || 'Domain not authorized'}`, 'error');
      }
    });
  }

  // Sign Out Click
  if (signOutBtn) {
    signOutBtn.addEventListener('click', async () => {
      try {
        sfx.playKey();
        await signOut(auth);
        showToast('सफलतापूर्वक साइन-आउट कर दिया गया', 'info');
      } catch (err) {
        console.error('Sign Out Error:', err);
      }
    });
  }

  // Auth State Observer
  onAuthStateChanged(auth, (user) => {
    state.currentUser = user;
    if (user) {
      // User is signed in
      if (googleSignInBtn) googleSignInBtn.style.display = 'none';
      if (userProfile) userProfile.classList.remove('hidden');
      if (userAvatar) userAvatar.src = user.photoURL || 'https://www.gravatar.com/avatar/?d=mp';
      if (userName) userName.textContent = user.displayName || user.email || 'User';

      setupFirestoreListeners(user);
    } else {
      // User is signed out
      if (googleSignInBtn) googleSignInBtn.style.display = 'flex';
      if (userProfile) userProfile.classList.add('hidden');
      if (statusBadge) statusBadge.classList.remove('connected');
      if (statusText) statusText.textContent = 'Local Mode';

      state.firestoreUnsubscribers.forEach(unsub => unsub());
      state.firestoreUnsubscribers = [];
      loadSavedLocalData();
      renderItemButtons();
      renderSummaryCards();
      renderHistoryList();
    }
  });
}

// ==========================================
// 6. RENDER FUNCTIONS
// ==========================================
function getSelectedItem() {
  return state.items.find(i => i.id === state.selectedItemId) || state.items[0];
}

function renderItemButtons() {
  const container = document.getElementById('itemButtonsContainer');
  if (!container) return;

  container.innerHTML = state.items.map(item => {
    const isSelected = item.id === state.selectedItemId;
    return `
      <button class="item-toggle-btn ${item.colorClass || ''} ${isSelected ? 'active' : ''}" 
              data-id="${item.id}"
              aria-label="Select ${item.name}">
        <span class="item-check-indicator">✓</span>
        <span class="item-emoji">${item.emoji}</span>
        <span class="item-title">${item.name}</span>
        <span class="item-rate-tag">₹${item.rate} / ${item.unit}</span>
      </button>
    `;
  }).join('');

  // Attach click listeners to item buttons
  container.querySelectorAll('.item-toggle-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.playKey();
      state.selectedItemId = btn.getAttribute('data-id');
      renderItemButtons();
      updateActiveItemDisplay();
      updateCountScreen();
    });
  });

  updateActiveItemDisplay();
}

function updateActiveItemDisplay() {
  const item = getSelectedItem();
  if (!item) return;

  const nameEl = document.getElementById('activeItemName');
  const rateEl = document.getElementById('activeItemRate');
  const unitEl = document.getElementById('screenUnit');

  if (nameEl) nameEl.textContent = `${item.emoji} ${item.name}`;
  if (rateEl) rateEl.textContent = `₹${item.rate} / ${item.unit}`;
  if (unitEl) unitEl.textContent = item.unit;

  updateSubmitButtonText();
}

function updateSubmitButtonText() {
  const item = getSelectedItem();
  const btnText = document.getElementById('submitBtnText');
  const qty = parseInt(state.inputBuffer, 10) || 1;
  if (btnText && item) {
    btnText.textContent = `दर्ज करें (Add ${qty} ${item.name.split(' ')[0]})`;
  }
}

function updateCountScreen() {
  const item = getSelectedItem();
  const screenDisplay = document.getElementById('screenDisplay');
  const calcPreview = document.getElementById('calcPreview');

  const qty = parseInt(state.inputBuffer, 10) || 0;
  if (screenDisplay) screenDisplay.textContent = qty > 0 ? qty : '0';

  if (calcPreview && item) {
    const total = qty * item.rate;
    calcPreview.innerHTML = `कुल राशि: <strong>₹${total.toLocaleString('en-IN')}</strong> (${qty} × ₹${item.rate})`;
  }

  updateSubmitButtonText();
}

// ==========================================
// 7. KEYPAD ACTIONS & TRANSACTION ENGINE
// ==========================================
function handleKeypadInput(num) {
  sfx.playKey();

  if (state.mode === 'quick') {
    // Quick Mode: Directly record this tapped quantity!
    const qty = parseInt(num, 10);
    if (qty > 0) {
      logTransaction(qty);
    } else {
      showToast('मात्रा कम से कम 1 होनी चाहिए', 'error');
    }
  } else {
    // Multi-digit Type Mode: append to buffer
    if (state.inputBuffer === '0' || state.inputBuffer === '1' && state.inputBuffer.length === 1 && num !== '0') {
      state.inputBuffer = num;
    } else if (state.inputBuffer.length < 5) {
      state.inputBuffer += num;
    }
    updateCountScreen();
  }
}

function handleKeyClear() {
  sfx.playKey();
  state.inputBuffer = '1';
  updateCountScreen();
}

function handleKeyBackspace() {
  sfx.playKey();
  if (state.inputBuffer.length > 1) {
    state.inputBuffer = state.inputBuffer.slice(0, -1);
  } else {
    state.inputBuffer = '1';
  }
  updateCountScreen();
}

async function logTransaction(customQty = null) {
  const item = getSelectedItem();
  if (!item) return;

  const qty = customQty !== null ? customQty : (parseInt(state.inputBuffer, 10) || 1);
  if (qty <= 0) {
    showToast('कृपया मान्य संख्या दर्ज करें', 'error');
    return;
  }

  const now = new Date();
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  
  let hours = now.getHours();
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const timeFormatted = `${String(hours).padStart(2, '0')}:${minutes}:${seconds} ${ampm}`;
  const dateFormatted = `${String(now.getDate()).padStart(2, '0')} ${months[now.getMonth()]} ${now.getFullYear()}`;
  const isoDate = getTodayISODate();

  const entry = {
    id: 'tx_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
    itemId: item.id,
    itemName: item.name,
    itemEmoji: item.emoji,
    unit: item.unit,
    rate: item.rate,
    qty: qty,
    totalAmount: qty * item.rate,
    timestamp: now.getTime(),
    timeStr: timeFormatted,
    dateStr: dateFormatted,
    isoDate: isoDate,
    monthKey: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  };

  // 1. Optimistic Local Update
  state.history.unshift(entry);
  saveLocalHistory();
  sfx.playSuccess();

  // Reset buffer to 1 after adding
  state.inputBuffer = '1';
  updateCountScreen();
  renderSummaryCards();
  renderHistoryList();

  // 2. Cloud Firestore Sync (if signed in)
  if (state.currentUser) {
    try {
      const entryRef = doc(db, 'users', state.currentUser.uid, 'history', entry.id);
      await setDoc(entryRef, entry);
    } catch (err) {
      console.warn('Failed to sync transaction to Cloud Firestore:', err);
    }
  }

  showToast(`✅ ${qty} ${item.name} दर्ज हुआ (₹${entry.totalAmount})`, 'success');
}

async function deleteHistoryItem(id) {
  const index = state.history.findIndex(h => h.id === id);
  if (index !== -1) {
    sfx.playDelete();
    const removed = state.history.splice(index, 1)[0];
    saveLocalHistory();
    renderSummaryCards();
    renderHistoryList();

    // Remove from Firestore if user is authenticated
    if (state.currentUser) {
      try {
        const entryRef = doc(db, 'users', state.currentUser.uid, 'history', id);
        await deleteDoc(entryRef);
      } catch (err) {
        console.warn('Failed to delete transaction from Firestore:', err);
      }
    }

    showToast(`🗑️ ${removed.itemName} का रिकॉर्ड हटाया गया`, 'info');
  }
}

async function clearAllHistory() {
  if (state.history.length === 0) {
    showToast('हिस्ट्री में कोई रिकॉर्ड नहीं है', 'info');
    return;
  }

  const confirmMsg = confirm('क्या आप वाकई सभी रिकॉर्ड्स मिटाना चाहते हैं? (Are you sure you want to clear all records?)');
  if (confirmMsg) {
    sfx.playDelete();
    const idsToDelete = state.history.map(h => h.id);
    state.history = [];
    saveLocalHistory();
    renderSummaryCards();
    renderHistoryList();

    if (state.currentUser) {
      for (const id of idsToDelete) {
        try {
          await deleteDoc(doc(db, 'users', state.currentUser.uid, 'history', id));
        } catch (e) {}
      }
    }

    showToast('सभी रिकॉर्ड्स सफलतापूर्वक साफ कर दिए गए', 'success');
  }
}

// ==========================================
// 8. SUMMARY & TOTALS CALCULATION
// ==========================================
function renderSummaryCards() {
  const container = document.getElementById('summaryCardsContainer');
  if (!container) return;

  const todayIso = getTodayISODate();
  const currentMonthKey = todayIso.substring(0, 7); // "YYYY-MM"

  // Filter history for today
  const todayHistory = state.history.filter(h => h.isoDate === todayIso);
  
  // Calculate item-wise stats for today
  container.innerHTML = state.items.map(item => {
    const itemEntries = todayHistory.filter(h => h.itemId === item.id);
    const totalQty = itemEntries.reduce((sum, e) => sum + e.qty, 0);
    const totalAmount = itemEntries.reduce((sum, e) => sum + e.totalAmount, 0);

    return `
      <div class="summary-card ${item.colorClass || ''}">
        <div class="summary-card-head">
          <span class="summary-item-name">${item.emoji} ${item.name}</span>
          <span class="summary-count-badge">आज (Today)</span>
        </div>
        <div class="summary-big-count">${totalQty} <span style="font-size: 1rem; color: var(--text-muted);">${item.unit}</span></div>
        <div class="summary-footer">
          <span>कुल कीमत:</span>
          <span class="summary-amount">₹${totalAmount.toLocaleString('en-IN')}</span>
        </div>
      </div>
    `;
  }).join('');

  // Calculate Grand Totals (Today)
  const todayTotalQty = todayHistory.reduce((sum, e) => sum + e.qty, 0);
  const todayTotalAmount = todayHistory.reduce((sum, e) => sum + e.totalAmount, 0);

  const todayQtyEl = document.getElementById('todayTotalQty');
  const todayAmtEl = document.getElementById('todayTotalAmount');
  if (todayQtyEl) todayQtyEl.textContent = `${todayTotalQty} Items`;
  if (todayAmtEl) todayAmtEl.textContent = `₹${todayTotalAmount.toLocaleString('en-IN')}`;

  // Calculate Grand Totals (Current Month)
  const monthHistory = state.history.filter(h => (h.monthKey === currentMonthKey || (h.isoDate && h.isoDate.startsWith(currentMonthKey))));
  const monthTotalQty = monthHistory.reduce((sum, e) => sum + e.qty, 0);
  const monthTotalAmount = monthHistory.reduce((sum, e) => sum + e.totalAmount, 0);

  const monthQtyEl = document.getElementById('monthTotalQty');
  const monthAmtEl = document.getElementById('monthTotalAmount');
  if (monthQtyEl) monthQtyEl.textContent = `${monthTotalQty} Items`;
  if (monthAmtEl) monthAmtEl.textContent = `₹${monthTotalAmount.toLocaleString('en-IN')}`;
}

// ==========================================
// 9. HISTORY LIST RENDERING & FILTERS
// ==========================================
function renderHistoryList() {
  const container = document.getElementById('historyList');
  if (!container) return;

  const filterDate = state.selectedDateFilter;
  let filtered = state.history;

  if (filterDate) {
    filtered = state.history.filter(h => h.isoDate === filterDate);
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-history">
        <i data-lucide="inbox"></i>
        <span>${filterDate === getTodayISODate() ? 'आज अभी तक कोई एंट्री नहीं हुई है' : 'इस तिथि का कोई रिकॉर्ड नहीं मिला'}</span>
      </div>
    `;
    if (window.lucide) lucide.createIcons();
    return;
  }

  container.innerHTML = filtered.map(item => `
    <div class="history-item" data-id="${item.id}">
      <div class="history-item-left">
        <span class="history-item-icon">${item.itemEmoji}</span>
        <div class="history-item-details">
          <span class="history-item-title">${item.itemName}</span>
          <span class="history-item-time">
            <i data-lucide="clock" style="width: 12px; height: 12px;"></i>
            ${item.timeStr} • ${item.dateStr}
          </span>
        </div>
      </div>
      <div class="history-item-right">
        <div class="history-item-calc">
          <span class="history-item-qty">+${item.qty} ${item.unit}</span>
          <span class="history-item-price">₹${item.totalAmount.toLocaleString('en-IN')}</span>
        </div>
        <button class="delete-entry-btn" data-id="${item.id}" title="Delete Record">
          <i data-lucide="trash-2"></i>
        </button>
      </div>
    </div>
  `).join('');

  if (window.lucide) lucide.createIcons();

  // Attach delete buttons
  container.querySelectorAll('.delete-entry-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-id');
      deleteHistoryItem(id);
    });
  });
}

// ==========================================
// 10. EXPORT TO CSV
// ==========================================
function exportToCSV() {
  if (state.history.length === 0) {
    showToast('एक्सपोर्ट करने के लिए कोई डेटा नहीं है', 'error');
    return;
  }

  let csvContent = 'data:text/csv;charset=utf-8,';
  csvContent += 'Transaction ID,Date,Time,Item Name,Quantity,Unit,Rate (INR),Total Amount (INR)\n';

  state.history.forEach(row => {
    const escapedName = `"${row.itemName.replace(/"/g, '""')}"`;
    const line = [
      row.id,
      row.isoDate,
      row.timeStr,
      escapedName,
      row.qty,
      row.unit,
      row.rate,
      row.totalAmount
    ].join(',');
    csvContent += line + '\n';
  });

  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `Finance_Register_${getTodayISODate()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  showToast('📊 CSV फ़ाइल डाउनलोड हो गई है!', 'success');
}

// ==========================================
// 11. TOAST NOTIFICATION UTILITY
// ==========================================
function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<span>${message}</span>`;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 2800);
}

// ==========================================
// 12. EVENT LISTENERS SETUP
// ==========================================
function setupEventListeners() {
  // Keypad number keys (0-9)
  document.querySelectorAll('.num-key').forEach(btn => {
    btn.addEventListener('click', () => {
      const num = btn.getAttribute('data-num');
      btn.classList.add('pressed');
      setTimeout(() => btn.classList.remove('pressed'), 120);
      handleKeypadInput(num);
    });
  });

  // Clear & Backspace
  const keyClear = document.getElementById('keyClear');
  if (keyClear) {
    keyClear.addEventListener('click', () => {
      keyClear.classList.add('pressed');
      setTimeout(() => keyClear.classList.remove('pressed'), 120);
      handleKeyClear();
    });
  }

  const keyBackspace = document.getElementById('keyBackspace');
  if (keyBackspace) {
    keyBackspace.addEventListener('click', () => {
      keyBackspace.classList.add('pressed');
      setTimeout(() => keyBackspace.classList.remove('pressed'), 120);
      handleKeyBackspace();
    });
  }

  // Submit button
  const submitBtn = document.getElementById('submitEntryBtn');
  if (submitBtn) {
    submitBtn.addEventListener('click', () => {
      logTransaction();
    });
  }

  // Quick vs Multi Mode Toggle
  const quickBtn = document.getElementById('modeQuickBtn');
  const multiBtn = document.getElementById('modeMultiBtn');
  const subText = document.getElementById('screenSubText');

  if (quickBtn && multiBtn) {
    quickBtn.addEventListener('click', () => {
      state.mode = 'quick';
      quickBtn.classList.add('active');
      multiBtn.classList.remove('active');
      if (subText) subText.textContent = 'नंबर बटन दबाते ही तुरंत रिकॉर्ड में जुड़ जाएगा';
      saveSettings();
      showToast('⚡ 1-टैप Quick Add मोड सक्रिय', 'info');
    });

    multiBtn.addEventListener('click', () => {
      state.mode = 'multi';
      multiBtn.classList.add('active');
      quickBtn.classList.remove('active');
      if (subText) subText.textContent = 'मात्रा टाइप करें और नीचे हरा बटन दबाएं';
      saveSettings();
      showToast('✏️ Type & Add मोड सक्रिय', 'info');
    });
  }

  // Sound toggle
  const soundBtn = document.getElementById('soundToggleBtn');
  const soundIcon = document.getElementById('soundIcon');
  if (soundBtn) {
    soundBtn.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      saveSettings();
      if (state.soundEnabled) {
        soundIcon?.setAttribute('data-lucide', 'volume-2');
        showToast('🔊 साउंड चालू है', 'info');
      } else {
        soundIcon?.setAttribute('data-lucide', 'volume-x');
        showToast('🔇 साउंड बंद है', 'info');
      }
      if (window.lucide) lucide.createIcons();
    });
  }

  // Export CSV
  const exportBtn = document.getElementById('exportBtn');
  if (exportBtn) {
    exportBtn.addEventListener('click', exportToCSV);
  }

  // Date Filter & Today Button
  const dateFilterInput = document.getElementById('historyDateFilter');
  const todayFilterBtn = document.getElementById('todayFilterBtn');
  const clearAllBtn = document.getElementById('clearAllBtn');

  if (dateFilterInput) {
    dateFilterInput.value = state.selectedDateFilter;
    dateFilterInput.addEventListener('change', (e) => {
      state.selectedDateFilter = e.target.value;
      if (todayFilterBtn) {
        todayFilterBtn.classList.toggle('active', state.selectedDateFilter === getTodayISODate());
      }
      renderHistoryList();
    });
  }

  if (todayFilterBtn) {
    todayFilterBtn.addEventListener('click', () => {
      state.selectedDateFilter = getTodayISODate();
      if (dateFilterInput) dateFilterInput.value = state.selectedDateFilter;
      todayFilterBtn.classList.add('active');
      renderHistoryList();
    });
  }

  if (clearAllBtn) {
    clearAllBtn.addEventListener('click', clearAllHistory);
  }

  // Modal: Add Custom Item
  const addItemBtn = document.getElementById('addItemBtn');
  const itemModal = document.getElementById('itemModal');
  const closeItemModal = document.getElementById('closeItemModal');
  const cancelModalBtn = document.getElementById('cancelModalBtn');
  const itemForm = document.getElementById('itemForm');

  if (addItemBtn && itemModal) {
    addItemBtn.addEventListener('click', () => {
      itemModal.classList.add('active');
    });
  }

  const closeModal = () => {
    if (itemModal) itemModal.classList.remove('active');
  };

  if (closeItemModal) closeItemModal.addEventListener('click', closeModal);
  if (cancelModalBtn) cancelModalBtn.addEventListener('click', closeModal);

  if (itemForm) {
    itemForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('itemNameInput').value.trim();
      const emoji = document.getElementById('itemEmojiInput').value.trim() || '📦';
      const unit = document.getElementById('itemUnitInput').value.trim() || 'नग';
      const rate = parseFloat(document.getElementById('itemRateInput').value) || 0;

      if (!name) return;

      const newItem = {
        id: 'custom_' + Date.now(),
        name: name,
        emoji: emoji,
        unit: unit,
        rate: rate,
        colorClass: 'item-custom'
      };

      state.items.push(newItem);
      state.selectedItemId = newItem.id;
      saveLocalItems();

      if (state.currentUser) {
        try {
          await setDoc(doc(db, 'users', state.currentUser.uid, 'items', newItem.id), newItem);
        } catch (err) {
          console.warn('Failed to save custom item to Firestore:', err);
        }
      }

      renderItemButtons();
      renderSummaryCards();
      closeModal();
      itemForm.reset();
      showToast(`✨ नया आइटम जोड़ा गया: ${name}`, 'success');
    });
  }

  // Physical Keyboard support
  window.addEventListener('keydown', (e) => {
    if (itemModal && itemModal.classList.contains('active')) return;

    if (e.key >= '0' && e.key <= '9') {
      const btn = document.querySelector(`.num-key[data-num="${e.key}"]`);
      if (btn) {
        btn.classList.add('pressed');
        setTimeout(() => btn.classList.remove('pressed'), 120);
      }
      handleKeypadInput(e.key);
    } else if (e.key === 'Backspace') {
      handleKeyBackspace();
    } else if (e.key === 'c' || e.key === 'C' || e.key === 'Escape') {
      handleKeyClear();
    } else if (e.key === 'Enter') {
      logTransaction();
    }
  });
}

// ==========================================
// 13. BOOTSTRAP APP
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  loadSavedLocalData();
  
  if (window.lucide) {
    lucide.createIcons();
  }

  // Start Live Clock
  updateLiveClock();
  setInterval(updateLiveClock, 1000);

  // Setup UI & Listeners
  renderItemButtons();
  renderSummaryCards();
  renderHistoryList();
  setupEventListeners();
  setupAuthListeners();
  updateCountScreen();

  // Mode initial UI sync
  const subText = document.getElementById('screenSubText');
  if (state.mode === 'quick') {
    document.getElementById('modeQuickBtn')?.classList.add('active');
    document.getElementById('modeMultiBtn')?.classList.remove('active');
    if (subText) subText.textContent = 'नंबर बटन दबाते ही तुरंत रिकॉर्ड में जुड़ जाएगा';
  } else {
    document.getElementById('modeMultiBtn')?.classList.add('active');
    document.getElementById('modeQuickBtn')?.classList.remove('active');
    if (subText) subText.textContent = 'मात्रा टाइप करें और नीचे हरा बटन दबाएं';
  }
});
