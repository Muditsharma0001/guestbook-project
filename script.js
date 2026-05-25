// script.js - Firebase Firestore guestbook controller
import { db } from "./firebase-config.js";
import { 
  collection, 
  addDoc, 
  onSnapshot, 
  query, 
  orderBy, 
  serverTimestamp, 
  doc, 
  updateDoc, 
  increment, 
  arrayUnion 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// APPLICATION STATE
const state = {
  messages: [],
  limit: 50,
  search: '',
  sortBy: 'latest', // 'latest' | 'popular'
  adminSecret: localStorage.getItem('admin_secret') || '',
  likedMessages: JSON.parse(localStorage.getItem('liked_messages') || '[]'),
  isAdminAuthenticated: false
};

// SELECTORS
const dom = {
  themeToggle: document.getElementById('theme-toggle'),
  submissionForm: document.getElementById('submission-form'),
  inputName: document.getElementById('input-name'),
  inputMessage: document.getElementById('input-message'),
  messageCharCount: document.getElementById('message-char-count'),
  btnSubmitMessage: document.getElementById('btn-submit-message'),
  feedList: document.getElementById('messages-feed-list'),
  btnLoadMore: document.getElementById('btn-load-more'),
  paginationWrapper: document.getElementById('pagination-wrapper'),
  feedSearch: document.getElementById('feed-search'),
  sortLatest: document.getElementById('sort-latest'),
  sortPopular: document.getElementById('sort-popular'),
  btnExport: document.getElementById('btn-export'),
  btnAdmin: document.getElementById('btn-admin'),
  adminModal: document.getElementById('admin-modal'),
  adminModalClose: document.getElementById('admin-modal-close'),
  adminSecretInput: document.getElementById('admin-secret-input'),
  btnAdminAuth: document.getElementById('btn-admin-auth'),
  toastContainer: document.getElementById('toast-container'),
  statTotalMessages: document.getElementById('stat-total-messages'),
  statTotalLikes: document.getElementById('stat-total-likes'),
  nameValidationMsg: document.getElementById('name-validation-msg')
};

// ----------------------------------------------------
// BOOTSTRAP / INITIALIZATION
// ----------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  setupEventListeners();
  initFirestoreFeed();

  // Live timestamp refreshers
  setInterval(updateRelativeTimestamps, 30000);

  // Authenticate stored admin key
  if (state.adminSecret === 'admin123') {
    state.isAdminAuthenticated = true;
    updateAdminVisualState();
  }
});

// EVENT LISTENERS
function setupEventListeners() {
  dom.themeToggle.addEventListener('click', toggleTheme);
  dom.inputMessage.addEventListener('input', handleMessageInput);
  dom.inputName.addEventListener('input', handleNameInput);
  dom.submissionForm.addEventListener('submit', handleFormSubmit);

  // Search input with debounce
  let searchTimeout;
  dom.feedSearch.addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      state.search = e.target.value;
      renderFeed();
    }, 300);
  });

  // Filters
  dom.sortLatest.addEventListener('click', () => {
    if (state.sortBy !== 'latest') {
      state.sortBy = 'latest';
      dom.sortLatest.classList.add('active');
      dom.sortPopular.classList.remove('active');
      renderFeed();
    }
  });

  dom.sortPopular.addEventListener('click', () => {
    if (state.sortBy !== 'popular') {
      state.sortBy = 'popular';
      dom.sortPopular.classList.add('active');
      dom.sortLatest.classList.remove('active');
      renderFeed();
    }
  });

  // Admin and Utilities
  dom.btnExport.addEventListener('click', exportSignatures);
  dom.btnAdmin.addEventListener('click', () => {
    dom.adminSecretInput.value = state.adminSecret;
    dom.adminModal.classList.add('show');
  });
  dom.adminModalClose.addEventListener('click', () => dom.adminModal.classList.remove('show'));
  dom.btnAdminAuth.addEventListener('click', handleAdminAuth);
  dom.adminModal.addEventListener('click', (e) => {
    if (e.target === dom.adminModal) dom.adminModal.classList.remove('show');
  });

  // Replies submission hooks (event delegation for nested elements)
  dom.feedList.addEventListener('submit', handleNestedReplySubmit);
}

// ----------------------------------------------------
// DATABASE INTEGRATION (CLOUD FIRESTORE REAL-TIME STREAM)
// ----------------------------------------------------
function initFirestoreFeed() {
  renderSkeletonFeed();

  try {
    const messagesCol = collection(db, "messages");
    // Sort in real-time by cloud server timestamp descending
    const q = query(messagesCol, orderBy("timestamp", "desc"));

    // Set up Firebase onSnapshot listener for live, server-pushed updates
    onSnapshot(q, (snapshot) => {
      const messagesList = [];
      
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        
        // Convert Firebase server timestamp object to JavaScript Date cleanly
        let timestampDate = new Date();
        if (data.timestamp) {
          timestampDate = data.timestamp.toDate();
        } else if (data.localCreatedTime) {
          // Fallback if serverTimestamp hasn't updated yet on client side
          timestampDate = new Date(data.localCreatedTime);
        }

        messagesList.push({
          _id: docSnap.id,
          ...data,
          timestamp: timestampDate
        });
      });

      state.messages = messagesList;
      renderFeed();
      updateStatistics();
    }, (error) => {
      console.error("Firestore onSnapshot error:", error);
      showToast("Error syncing live message stream.", "error");
    });

  } catch (error) {
    console.error("Firebase connection setup failed:", error);
    showToast("Cosmic connection interrupted.", "error");
  }
}

// ----------------------------------------------------
// GUESTBOOK CLOUD CRUD OPERATIONS
// ----------------------------------------------------
async function handleFormSubmit(e) {
  e.preventDefault();

  const name = dom.inputName.value.trim();
  const message = dom.inputMessage.value.trim();

  // Validate lengths & format
  if (name.length < 2 || name.length > 50) {
    showToast("Name must be between 2 and 50 characters.", "error");
    return;
  }
  const nameRegex = /^[a-zA-Z0-9\s\-'.]+$/;
  if (!nameRegex.test(name)) {
    showToast("Name contains invalid characters.", "error");
    return;
  }
  if (message.length < 5 || message.length > 500) {
    showToast("Message must be between 5 and 500 characters.", "error");
    return;
  }

  // Strip scripts and apply basic profanity filters
  const sanitizedName = stripHtml(name);
  const sanitizedMsg = applyProfanityFilter(stripHtml(message));

  // Rate Limiting check (max 5 submissions per hour per user in browser)
  if (isRateLimited()) {
    showToast("Rate limit exceeded! Max 5 submissions per hour.", "error");
    return;
  }

  dom.btnSubmitMessage.disabled = true;
  dom.btnSubmitMessage.innerHTML = '<span>Casting Spark...</span> <i class="fa-solid fa-spinner fa-spin"></i>';

  try {
    const messagesCol = collection(db, "messages");
    
    // Perform Firestore addDoc insertion
    await addDoc(messagesCol, {
      name: sanitizedName,
      message: sanitizedMsg,
      timestamp: serverTimestamp(), // Firebase server-controlled timestamp
      localCreatedTime: new Date().toISOString(), // Fallback for immediate render
      likes: 0,
      replies: [],
      isDeleted: false
    });

    showToast("Spark cast to the cloud!", "success");
    dom.submissionForm.reset();
    dom.messageCharCount.textContent = '0 / 500';
    recordSubmissionTime();
  } catch (error) {
    console.error("Firestore submit failed:", error);
    showToast("Database write error.", "error");
  } finally {
    dom.btnSubmitMessage.disabled = false;
    dom.btnSubmitMessage.innerHTML = '<span>Cast Message</span> <i class="fa-solid fa-paper-plane"></i>';
  }
}

// Liking message action
window.likeMessage = async function(id, btnElement) {
  if (state.likedMessages.includes(id)) {
    showToast("You have already liked this spark!", "info");
    return;
  }

  try {
    const messageDocRef = doc(db, "messages", id);
    // Perform atomic Firestore increment
    await updateDoc(messageDocRef, {
      likes: increment(1)
    });

    state.likedMessages.push(id);
    localStorage.setItem('liked_messages', JSON.stringify(state.likedMessages));
    
    btnElement.classList.add('liked');
    showToast("Heart casted!", "success");
  } catch (error) {
    console.error("Firestore like failed:", error);
    showToast("Like action failed.", "error");
  }
};

// Nested Replies action (event handler)
async function handleNestedReplySubmit(e) {
  e.preventDefault();
  const form = e.target;
  if (!form.classList.contains('reply-form')) return;

  const msgId = form.getAttribute('data-id');
  const nameInput = form.querySelector('.reply-name');
  const messageInput = form.querySelector('.reply-message');
  
  const name = nameInput.value.trim();
  const message = messageInput.value.trim();

  if (name.length < 2 || name.length > 50 || message.length < 5 || message.length > 500) {
    showToast("Invalid lengths in reply input.", "error");
    return;
  }

  const sanitizedName = stripHtml(name);
  const sanitizedMsg = applyProfanityFilter(stripHtml(message));

  const submitBtn = form.querySelector('button');
  submitBtn.disabled = true;
  submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';

  try {
    const messageDocRef = doc(db, "messages", msgId);
    
    const newReply = {
      name: sanitizedName,
      message: sanitizedMsg,
      timestamp: new Date().toISOString()
    };

    // Perform Firestore arrayUnion update to push nested objects
    await updateDoc(messageDocRef, {
      replies: arrayUnion(newReply)
    });

    showToast("Reply published!", "success");
    form.reset();
    form.parentNode.style.display = 'none'; // hide drawer
  } catch (error) {
    console.error("Firestore reply failed:", error);
    showToast("Failed to post reply.", "error");
  } finally {
    submitBtn.disabled = false;
    submitBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i>';
  }
}

// Soft deletion action
window.deleteMessage = async function(id) {
  if (!confirm("Soft-delete this message?")) return;

  try {
    const messageDocRef = doc(db, "messages", id);
    
    // Perform soft delete by setting flag
    await updateDoc(messageDocRef, {
      isDeleted: true
    });

    showToast("Message deleted.", "success");
  } catch (error) {
    console.error("Firestore delete failed:", error);
    showToast("Delete action failed.", "error");
  }
};

// ----------------------------------------------------
// UI LAYOUT RENDERING & SEARCH
// ----------------------------------------------------
function renderFeed() {
  let activeMessages = state.messages.filter(m => !m.isDeleted);

  // Apply real-time search filtering
  if (state.search) {
    const q = state.search.toLowerCase();
    activeMessages = activeMessages.filter(
      m => m.name.toLowerCase().includes(q) || m.message.toLowerCase().includes(q)
    );
  }

  // Sorting
  if (state.sortBy === 'popular') {
    activeMessages.sort((a, b) => b.likes - a.likes);
  } else {
    activeMessages.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }

  dom.feedList.innerHTML = '';
  
  if (activeMessages.length === 0) {
    renderEmptyState(state.search ? "No sparks match your keywords." : "The cosmos is quiet. Be the first to launch a spark!");
    dom.paginationWrapper.style.display = 'none';
    return;
  }

  // Draw list of cards
  activeMessages.slice(0, state.limit).forEach((msg, idx) => {
    const isLiked = state.likedMessages.includes(msg._id);
    const card = document.createElement('article');
    card.className = 'glass-card message-card';
    card.style.animationDelay = `${idx * 0.05}s`;

    const avatarUrl = `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(msg.name)}&backgroundType=gradientLinear&bold=true`;

    let repliesHtml = '';
    if (msg.replies && msg.replies.length > 0) {
      repliesHtml = `
        <div class="replies-section">
          ${msg.replies.map(reply => `
            <div class="reply-card">
              <div class="reply-header">
                <span class="reply-author">${escapeHtml(reply.name)}</span>
                <span class="reply-time" data-time="${reply.timestamp}">${formatRelativeTime(reply.timestamp)}</span>
              </div>
              <div class="reply-text">${escapeHtml(reply.message)}</div>
            </div>
          `).join('')}
        </div>
      `;
    }

    card.innerHTML = `
      <div class="message-header">
        <div class="user-info">
          <div class="user-avatar">
            <img src="${avatarUrl}" alt="${escapeHtml(msg.name)}">
          </div>
          <div class="user-meta">
            <span class="user-name">${escapeHtml(msg.name)}</span>
            <span class="message-time" data-time="${msg.timestamp}">
              <i class="fa-regular fa-clock"></i> <span>${formatRelativeTime(msg.timestamp)}</span>
            </span>
          </div>
        </div>
        
        <div class="card-actions">
          <button class="btn-action btn-like ${isLiked ? 'liked' : ''}" onclick="likeMessage('${msg._id}', this)">
            <i class="fa-solid fa-heart"></i>
            <span class="like-count">${msg.likes}</span>
          </button>
          <button class="btn-action btn-reply" onclick="toggleReplyDrawer('${msg._id}')">
            <i class="fa-solid fa-reply"></i>
            <span>Reply</span>
          </button>
          ${state.isAdminAuthenticated ? `
            <button class="btn-action btn-delete" onclick="deleteMessage('${msg._id}')">
              <i class="fa-regular fa-trash-can"></i>
            </button>
          ` : ''}
        </div>
      </div>

      <div class="message-content">${escapeHtml(msg.message)}</div>
      
      ${repliesHtml}

      <!-- Nested Form -->
      <div class="reply-form-container" id="reply-form-${msg._id}" style="display: none;">
        <form class="reply-form" data-id="${msg._id}">
          <div class="reply-input-fields">
            <input type="text" class="reply-field reply-name" placeholder="Your Name" required>
            <input type="text" class="reply-field reply-message" placeholder="Add nested comments..." required>
          </div>
          <button type="submit" class="btn-reply-submit">
            <i class="fa-solid fa-paper-plane"></i>
          </button>
        </form>
      </div>
    `;
    
    dom.feedList.appendChild(card);
  });

  // Load more pagination indicator
  if (activeMessages.length > state.limit) {
    dom.paginationWrapper.style.display = 'flex';
  } else {
    dom.paginationWrapper.style.display = 'none';
  }
}

window.toggleReplyDrawer = function(id) {
  const drawer = document.getElementById(`reply-form-${id}`);
  if (drawer.style.display === 'none') {
    drawer.style.display = 'block';
    drawer.querySelector('.reply-name').focus();
  } else {
    drawer.style.display = 'none';
  }
};

function renderSkeletonFeed() {
  dom.feedList.innerHTML = '';
  for (let i = 0; i < 3; i++) {
    const card = document.createElement('div');
    card.className = 'skeleton-card';
    dom.feedList.appendChild(card);
  }
}

function renderEmptyState(message) {
  dom.feedList.innerHTML = `
    <div class="empty-state">
      <div class="empty-icon"><i class="fa-regular fa-star"></i></div>
      <h3 style="font-weight: 700;">No Spark Signatures</h3>
      <p style="font-size: 0.9rem;">${message}</p>
    </div>
  `;
}

// ----------------------------------------------------
// THEME / TOAST / VALIDATIONS
// ----------------------------------------------------
function initTheme() {
  const current = localStorage.getItem('theme') || 'dark';
  document.documentElement.setAttribute('data-theme', current);
  updateThemeIcon(current);
}

function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);
  updateThemeIcon(next);
  showToast(`Realm switched to ${next} theme.`, "info");
}

function updateThemeIcon(theme) {
  dom.themeToggle.innerHTML = theme === 'dark' ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  let icon = 'fa-circle-check';
  if (type === 'error') icon = 'fa-circle-xmark';
  if (type === 'info') icon = 'fa-circle-info';
  
  toast.innerHTML = `<i class="fa-solid ${icon}"></i><span>${message}</span>`;
  dom.toastContainer.appendChild(toast);
  
  setTimeout(() => toast.classList.add('show'), 30);
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 400);
  }, 4000);
}

function handleMessageInput() {
  const length = dom.inputMessage.value.length;
  dom.messageCharCount.textContent = `${length} / 500`;
  
  if (length >= 450) dom.messageCharCount.className = 'char-counter danger';
  else if (length >= 400) dom.messageCharCount.className = 'char-counter warning';
  else dom.messageCharCount.className = 'char-counter';
}

function handleNameInput() {
  const name = dom.inputName.value.trim();
  const nameRegex = /^[a-zA-Z0-9\s\-'.]+$/;
  
  if (name.length > 0 && !nameRegex.test(name)) {
    dom.nameValidationMsg.textContent = 'Invalid characters';
    dom.inputName.style.borderColor = 'var(--error)';
  } else {
    dom.nameValidationMsg.textContent = '';
    dom.inputName.style.borderColor = '';
  }
}

// ----------------------------------------------------
// SECURITY & SPAM PROTECTION (BROWSER-SIDE RATE LIMITER)
// ----------------------------------------------------
function isRateLimited() {
  const timestamps = JSON.parse(localStorage.getItem('submission_timestamps') || '[]');
  const now = Date.now();
  const oneHour = 60 * 60 * 1000;
  
  // Filter out entries older than 1 hour
  const validTimestamps = timestamps.filter(t => now - t < oneHour);
  return validTimestamps.length >= 5;
}

function recordSubmissionTime() {
  const timestamps = JSON.parse(localStorage.getItem('submission_timestamps') || '[]');
  timestamps.push(Date.now());
  localStorage.setItem('submission_timestamps', JSON.stringify(timestamps));
}

function applyProfanityFilter(msg) {
  const words = ['fuck', 'shit', 'asshole', 'bitch', 'crap', 'dick', 'bastard'];
  let clean = msg;
  words.forEach(w => {
    const regex = new RegExp(`\\b${w}\\b`, 'gi');
    clean = clean.replace(regex, '***');
  });
  return clean;
}

// ----------------------------------------------------
// UTILITIES
// ----------------------------------------------------
function stripHtml(unsafe) {
  if (typeof unsafe !== 'string') return '';
  return unsafe.replace(/<\/?[^>]+(>|$)/g, "").trim();
}

function escapeHtml(unsafe) {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatRelativeTime(dateInput) {
  const date = new Date(dateInput);
  const now = new Date();
  const diffMs = now - date;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec} seconds ago`;
  if (diffMin < 60) return `${diffMin} minute${diffMin > 1 ? 's' : ''} ago`;
  if (diffHr < 24) return `${diffHr} hour${diffHr > 1 ? 's' : ''} ago`;
  if (diffDay === 1) return 'yesterday';
  if (diffDay < 7) return `${diffDay} days ago`;
  
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function updateRelativeTimestamps() {
  document.querySelectorAll('[data-time]').forEach(el => {
    const timeStr = el.getAttribute('data-time');
    const formatted = formatRelativeTime(timeStr);
    const span = el.querySelector('span') || el;
    span.textContent = formatted;
  });
}

function updateStatistics() {
  const active = state.messages.filter(m => !m.isDeleted);
  dom.statTotalMessages.textContent = active.length;
  
  const totalLikes = active.reduce((acc, curr) => acc + (curr.likes || 0), 0);
  dom.statTotalLikes.textContent = totalLikes;
}

// ----------------------------------------------------
// ADMINISTRATIVE PORTAL
// ----------------------------------------------------
function handleAdminAuth() {
  const key = dom.adminSecretInput.value.trim();
  if (key === 'admin123') {
    state.adminSecret = key;
    state.isAdminAuthenticated = true;
    localStorage.setItem('admin_secret', key);
    updateAdminVisualState();
    dom.adminModal.classList.remove('show');
    showToast("Moderator authorization unlocked!", "success");
    renderFeed();
  } else {
    showToast("Invalid admin key credentials.", "error");
  }
}

function updateAdminVisualState() {
  dom.btnAdmin.style.borderColor = 'var(--success)';
  dom.btnAdmin.style.color = 'var(--success)';
  dom.btnAdmin.setAttribute('title', 'Admin Mode Active');
}

// EXPORT ALL
function exportSignatures() {
  if (state.messages.length === 0) {
    showToast("No signatures available to export.", "info");
    return;
  }
  const cleanData = state.messages.map(m => ({
    name: m.name,
    message: m.message,
    likes: m.likes,
    timestamp: m.timestamp,
    replies: m.replies || []
  }));

  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(cleanData, null, 2));
  const link = document.createElement('a');
  link.setAttribute("href", dataStr);
  link.setAttribute("download", `celestial-signatures-${new Date().toISOString().slice(0, 10)}.json`);
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast("Signatures database exported!", "success");
}
