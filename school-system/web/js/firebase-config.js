import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDs8yyX_wVPNZN1CGJ0JtSLJhoErv1QpUo",
  authDomain: "studentsystem-8ef15.firebaseapp.com",
  projectId: "studentsystem-8ef15",
  storageBucket: "studentsystem-8ef15.firebasestorage.app",
  messagingSenderId: "24998256402",
  appId: "1:24998256402:web:136708e704a638fcb45dcb",
};

const app = getApps().find((a) => a.name === "[DEFAULT]") || initializeApp(firebaseConfig);
const auth = getAuth(app);

const db = getFirestore(app); // In-memory cache on shared school devices.

/**
 * إنشاء مثيل مصادقة ثانوي معزول لإنشاء حسابات الطلاب وأولياء الأمور
 * دون التأثير على جلسة المدير الحالي أو تسجيل خروجه.
 */
function getSecondaryAuth(instanceName = "SecondaryAccountCreator") {
  const existing = getApps().find((a) => a.name === instanceName);
  const secondaryApp = existing || initializeApp(firebaseConfig, instanceName);
  return getAuth(secondaryApp);
}

export { app, auth, db, firebaseConfig, getSecondaryAuth };
