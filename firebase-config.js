// Firebase initialization (modular SDK via CDN)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAnalytics, isSupported } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-analytics.js";
import { getAuth, GoogleAuthProvider } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyD8NrdAamgJzq_ayGPfsQGCQb_cfcS3QDA",
  authDomain: "tuitionmanagement-aly.firebaseapp.com",
  projectId: "tuitionmanagement-aly",
  storageBucket: "tuitionmanagement-aly.firebasestorage.app",
  messagingSenderId: "137689017498",
  appId: "1:137689017498:web:7d6da1c5ef661bd5830323",
  measurementId: "G-2FJ1S0MQXF"
};

const app = initializeApp(firebaseConfig);

// Analytics only works on supported (https/localhost) origins — guard it.
isSupported().then(ok => { if (ok) getAnalytics(app); }).catch(() => {});

export const auth = getAuth(app);
export const db = getFirestore(app);
export const googleProvider = new GoogleAuthProvider();

// Emails listed here are auto-granted the admin role on first sign-in.
export const ADMIN_EMAILS = ["alyssatx619@gmail.com"];
