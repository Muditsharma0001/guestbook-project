// firebase-config.js
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

/**
 * PRODUCTION FIREBASE CONFIGURATION
 * ----------------------------------------------------
 * Connects directly to Cloud Firestore NoSQL Database.
 */
const firebaseConfig = {
  apiKey: "AIzaSyD2-UNZHGJqbzJYZHeT1IuYzhbnc_-5yYw",
  authDomain: "guestbook-f8967.firebaseapp.com",
  projectId: "guestbook-f8967",
  storageBucket: "guestbook-f8967.firebasestorage.app",
  messagingSenderId: "893816409539",
  appId: "1:893816409539:web:2875f71579b49a8ca70176"
};

// Direct initialization with no fallback logic
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

console.log("⚡ Firebase connected and initialized successfully!");
console.log("📂 Target Firestore Project ID:", firebaseConfig.projectId);

export { db };
