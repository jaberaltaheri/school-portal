import {
  signInWithRoleCheck,
  requestPhoneLoginOtp,
  verifyPhoneLoginOtp,
  requestPasswordReset,
  translateAuthError,
} from "./auth.js";
import { COUNTRY_CALLING_CODES, normalizePhoneE164, detectIdentityInputType } from "./utils.js";

/**
 * تهيئة نموذج تسجيل الدخول الموحد (يدعم الدخول بالبريد الإلكتروني وكلمة المرور أو برقم الهاتف ورمز التحقق OTP)
 * مع دعم كامل لبوابات المدير والمعلم والطالب وولي الأمر وأرقام الهواتف في اليمن (+967) والدول الأخرى بتنسيق E.164
 */
export function initLoginPage(forcedRole = null) {
  const params = new URLSearchParams(window.location.search);
  const hashRole = window.location.hash ? window.location.hash.replace("#", "").trim() : "";
  let storedRole = "";
  try {
    storedRole = sessionStorage.getItem("selectedLoginRole") || "";
  } catch {
    // تجاهل
  }

  const selectedRole = forcedRole || params.get("role") || hashRole || storedRole || "admin";

  const roleNameEl = document.getElementById("roleName");
  const identifierInput =
    document.getElementById("identifierInput") || document.getElementById("email");
  const countryCodeSelect = document.getElementById("countryCodeSelect");
  const countryCodeWrap = document.getElementById("countryCodeWrap");
  const e164PreviewEl = document.getElementById("e164Preview");
  const passwordGroup = document.getElementById("passwordGroup");
  const passwordInput = document.getElementById("password");
  const otpSection = document.getElementById("otpSection");
  const otpInput = document.getElementById("otpCodeInput");
  const verifyOtpBtn = document.getElementById("verifyOtpBtn");
  const resendOtpBtn = document.getElementById("resendOtpBtn");
  const changePhoneBtn = document.getElementById("changePhoneBtn");
  const otpTimerText = document.getElementById("otpTimerText");

  const authMethodTabs = document.querySelectorAll("[data-auth-method]");
  const loginForm = document.getElementById("loginForm");
  const loginBtn = document.getElementById("loginBtn");
  const backBtn = document.getElementById("backBtn");
  const resetPasswordBtn = document.getElementById("resetPasswordBtn");
  const togglePassBtn = document.getElementById("togglePassBtn");
  const messageBox = document.getElementById("message");
  const roleSwitchTabs = document.querySelectorAll("[data-role-tab]");

  const roleMeta = {
    teacher: { title: "تسجيل دخول المعلم", subtitle: "حصصك وشعبك ودرجات طلابك" },
    admin: {
      title: "تسجيل دخول مدير النظام",
      subtitle: "الدخول إلى لوحة الإدارة المدرسية الشاملة بالبريد أو الهاتف الموثق",
    },
    student: {
      title: "تسجيل دخول الطالب",
      subtitle: "الدخول لمتابعة الدرجات والحضور والإشعارات بالبريد أو الهاتف الموثق",
    },
    parent: {
      title: "تسجيل دخول ولي الأمر",
      subtitle: "الدخول لمتابعة الأداء الأكاديمي والحضور للأبناء بالبريد أو الهاتف الموثق",
    },
  };

  let activeRole = roleMeta[selectedRole] ? selectedRole : forcedRole || "admin";
  let activeAuthMethod = "auto"; // "auto" | "email" | "phone"
  let currentMode = "email"; // "email" | "phone"
  let otpStepActive = false;
  let pendingPhoneE164 = "";
  let cooldownInterval = null;

  // تعبئة قائمة مفاتيح الدول مع جعل اليمن (+967) الخيار الافتراضي الأول
  if (countryCodeSelect && countryCodeSelect.options.length === 0) {
    COUNTRY_CALLING_CODES.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.code;
      opt.textContent = c.name;
      countryCodeSelect.appendChild(opt);
    });
    countryCodeSelect.value = "+967";
  }

  function updateRoleUI(role) {
    activeRole = role;
    try {
      sessionStorage.setItem("selectedLoginRole", role);
    } catch {
      // تجاهل
    }
    if (roleNameEl && roleMeta[role]) {
      roleNameEl.textContent = roleMeta[role].title;
    }
    const subtitleEl = document.getElementById("roleSubtitle");
    if (subtitleEl && roleMeta[role]) {
      subtitleEl.textContent = roleMeta[role].subtitle;
    }
    roleSwitchTabs.forEach((tab) => {
      tab.classList.toggle("active", tab.dataset.roleTab === role);
    });
  }

  updateRoleUI(activeRole);

  roleSwitchTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const r = tab.dataset.roleTab;
      if (roleMeta[r]) {
        updateRoleUI(r);
        hideMessage();
      }
    });
  });

  function showMessage(text, type = "error") {
    if (!messageBox) return;
    messageBox.textContent = text;
    messageBox.className = `alert show ${type}`;
    messageBox.style.display = "block";
  }

  function hideMessage() {
    if (!messageBox) return;
    messageBox.style.display = "none";
    messageBox.textContent = "";
  }

  function updateIdentifierModeUI() {
    if (!identifierInput) return;
    const rawVal = identifierInput.value.trim();

    if (activeAuthMethod === "phone") {
      currentMode = "phone";
    } else if (activeAuthMethod === "email") {
      currentMode = "email";
    } else {
      const detected = detectIdentityInputType(rawVal);
      currentMode = detected === "phone" ? "phone" : "email";
    }

    const identifierLabel = document.getElementById("identifierLabel");
    if (identifierLabel) {
      if (activeAuthMethod === "phone") {
        identifierLabel.innerHTML = `رقم الهاتف المحمول <span class="required">*</span>`;
      } else if (activeAuthMethod === "email") {
        identifierLabel.innerHTML = `البريد الإلكتروني <span class="required">*</span>`;
      } else {
        identifierLabel.innerHTML = `البريد الإلكتروني أو رقم الهاتف <span class="required">*</span>`;
      }
    }

    if (countryCodeWrap) {
      countryCodeWrap.style.display = currentMode === "phone" ? "block" : "none";
    }

    if (passwordGroup && !otpStepActive) {
      passwordGroup.style.display = currentMode === "email" ? "block" : "none";
    }

    if (loginBtn && !otpStepActive) {
      loginBtn.textContent =
        currentMode === "phone" ? "إرسال رمز التحقق عبر واتساب (OTP)" : "تسجيل الدخول";
    }

    if (e164PreviewEl) {
      if (currentMode === "phone" && rawVal) {
        const dial = countryCodeSelect ? countryCodeSelect.value : "+967";
        const norm = normalizePhoneE164(rawVal, dial);
        if (norm.valid) {
          e164PreviewEl.style.display = "block";
          e164PreviewEl.style.color = "var(--status-success)";
          e164PreviewEl.innerHTML = `الرقم الموحد المعتمد (E.164): <strong dir="ltr">${norm.e164}</strong>`;
        } else {
          e164PreviewEl.style.display = "block";
          e164PreviewEl.style.color = "var(--status-error)";
          e164PreviewEl.textContent = norm.error;
        }
      } else {
        e164PreviewEl.style.display = "none";
      }
    }
  }

  authMethodTabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      activeAuthMethod = btn.dataset.authMethod || "auto";
      authMethodTabs.forEach((b) => b.classList.toggle("active", b === btn));
      resetOtpStep();
      hideMessage();
      if (identifierInput) {
        if (activeAuthMethod === "phone") {
          identifierInput.placeholder = "777123456";
          identifierInput.setAttribute("dir", "ltr");
        } else if (activeAuthMethod === "email") {
          identifierInput.placeholder = "example@gmail.com";
          identifierInput.setAttribute("dir", "ltr");
        } else {
          identifierInput.placeholder = "example@gmail.com أو 777123456";
          identifierInput.setAttribute("dir", "ltr");
        }
      }
      updateIdentifierModeUI();
    });
  });

  identifierInput?.addEventListener("input", () => {
    if (otpStepActive) return;
    updateIdentifierModeUI();
  });

  countryCodeSelect?.addEventListener("change", () => {
    updateIdentifierModeUI();
  });

  function startCooldownTimer(seconds = 60) {
    clearInterval(cooldownInterval);
    let remaining = seconds;
    if (resendOtpBtn) resendOtpBtn.disabled = true;

    const tick = () => {
      if (otpTimerText) {
        otpTimerText.textContent =
          remaining > 0
            ? `يمكنك طلب إعادة إرسال الرمز بعد ${remaining} ثانية`
            : "يمكنك الآن طلب إعادة إرسال رمز التحقق.";
      }
      if (remaining <= 0) {
        clearInterval(cooldownInterval);
        if (resendOtpBtn) resendOtpBtn.disabled = false;
      }
      remaining--;
    };
    tick();
    cooldownInterval = setInterval(tick, 1000);
  }

  function resetOtpStep() {
    otpStepActive = false;
    pendingPhoneE164 = "";
    clearInterval(cooldownInterval);
    if (otpSection) otpSection.style.display = "none";
    if (identifierInput) identifierInput.readOnly = false;
    if (countryCodeSelect) countryCodeSelect.disabled = false;
    if (loginBtn) {
      loginBtn.style.display = "inline-flex";
      loginBtn.disabled = false;
    }
    if (otpInput) otpInput.value = "";
    updateIdentifierModeUI();
  }

  changePhoneBtn?.addEventListener("click", () => {
    resetOtpStep();
    hideMessage();
    identifierInput?.focus();
  });

  resendOtpBtn?.addEventListener("click", async () => {
    hideMessage();
    const rawVal = identifierInput ? identifierInput.value.trim() : "";
    const dial = countryCodeSelect ? countryCodeSelect.value : "+967";
    resendOtpBtn.disabled = true;
    try {
      const res = await requestPhoneLoginOtp(rawVal, dial);
      pendingPhoneE164 = res.e164;
      showMessage(`تمت إعادة إرسال رمز التحقق (OTP) إلى الرقم ${res.e164}.`, "success");
      startCooldownTimer(res.cooldownSeconds || 60);
    } catch (err) {
      showMessage(translateAuthError(err), "error");
      resendOtpBtn.disabled = false;
    }
  });

  verifyOtpBtn?.addEventListener("click", async () => {
    hideMessage();
    const code = otpInput ? otpInput.value.trim() : "";
    if (!code) {
      showMessage("يرجى إدخال رمز التحقق المكون من 6 أرقام.", "error");
      otpInput?.focus();
      return;
    }

    verifyOtpBtn.disabled = true;
    verifyOtpBtn.textContent = "⏳ جارٍ التحقق من الرمز...";

    try {
      const { targetUrl } = await verifyPhoneLoginOtp(code, activeRole, pendingPhoneE164);
      showMessage("تم التحقق من رقم الهاتف وتسجيل الدخول بنجاح. جارٍ التوجيه...", "success");
      setTimeout(() => {
        window.location.href = targetUrl;
      }, 350);
    } catch (err) {
      console.error("Verify OTP Error:", err);
      showMessage(translateAuthError(err), "error");
      verifyOtpBtn.disabled = false;
      verifyOtpBtn.textContent = "تأكيد الرمز وتسجيل الدخول";
    }
  });

  if (togglePassBtn && passwordInput) {
    togglePassBtn.addEventListener("click", () => {
      const isPass = passwordInput.type === "password";
      passwordInput.type = isPass ? "text" : "password";
      togglePassBtn.textContent = isPass ? "إخفاء" : "إظهار";
      togglePassBtn.setAttribute("aria-label", isPass ? "إخفاء كلمة المرور" : "إظهار كلمة المرور");
    });
  }

  if (backBtn) {
    backBtn.addEventListener("click", () => {
      window.location.href = "index.html";
    });
  }

  async function handleLogin(e) {
    if (e) e.preventDefault();
    hideMessage();

    if (otpStepActive) {
      verifyOtpBtn?.click();
      return;
    }

    const rawIdentifier = identifierInput ? identifierInput.value.trim() : "";
    if (!rawIdentifier) {
      showMessage("يرجى إدخال البريد الإلكتروني أو رقم الهاتف.", "error");
      identifierInput?.focus();
      return;
    }

    updateIdentifierModeUI();

    if (currentMode === "phone") {
      const dial = countryCodeSelect ? countryCodeSelect.value : "+967";
      const norm = normalizePhoneE164(rawIdentifier, dial);
      if (!norm.valid) {
        showMessage(norm.error, "error");
        identifierInput?.focus();
        return;
      }

      if (loginBtn) {
        loginBtn.disabled = true;
        loginBtn.textContent = "⏳ جارٍ إرسال رمز التحقق...";
      }

      try {
        const res = await requestPhoneLoginOtp(rawIdentifier, dial);
        pendingPhoneE164 = res.e164;
        otpStepActive = true;
        if (identifierInput) identifierInput.readOnly = true;
        if (countryCodeSelect) countryCodeSelect.disabled = true;
        if (passwordGroup) passwordGroup.style.display = "none";
        if (loginBtn) loginBtn.style.display = "none";
        if (otpSection) otpSection.style.display = "block";
        showMessage(`تم إرسال رمز التحقق المكون من 6 أرقام إلى ${res.e164}.`, "success");
        startCooldownTimer(res.cooldownSeconds || 60);
        otpInput?.focus();
      } catch (err) {
        console.error("Phone Auth Request Error:", err);
        showMessage(translateAuthError(err), "error");
        if (loginBtn) {
          loginBtn.disabled = false;
          loginBtn.textContent = "إرسال رمز التحقق عبر واتساب (OTP)";
        }
      }
      return;
    }

    // تسجيل الدخول بالبريد الإلكتروني وكلمة المرور
    const password = passwordInput ? passwordInput.value : "";
    if (!rawIdentifier.includes("@")) {
      showMessage("يرجى إدخال بريد إلكتروني صحيح أو اختيار تبويب الدخول برقم الهاتف.", "error");
      return;
    }
    if (!password) {
      showMessage("يرجى إدخال كلمة المرور.", "error");
      passwordInput?.focus();
      return;
    }

    if (loginBtn) {
      loginBtn.disabled = true;
      loginBtn.textContent = "جارٍ التحقق وتسجيل الدخول...";
    }

    try {
      const { targetUrl } = await signInWithRoleCheck(rawIdentifier, password, activeRole);
      showMessage("تم تسجيل الدخول بنجاح. جارٍ التوجيه...", "success");
      setTimeout(() => {
        window.location.href = targetUrl;
      }, 350);
    } catch (error) {
      console.error("Login Error:", error);
      showMessage(translateAuthError(error), "error");
      if (loginBtn) {
        loginBtn.disabled = false;
        loginBtn.textContent = "تسجيل الدخول";
      }
    }
  }

  if (loginForm) {
    loginForm.addEventListener("submit", handleLogin);
  } else if (loginBtn) {
    loginBtn.addEventListener("click", handleLogin);
  }

  if (resetPasswordBtn) {
    resetPasswordBtn.addEventListener("click", async () => {
      const rawIdentifier = identifierInput ? identifierInput.value.trim() : "";
      if (!rawIdentifier || !rawIdentifier.includes("@")) {
        showMessage(
          "أدخل بريدك الإلكتروني في حقل الهوية أعلاه أولاً، ثم اضغط على استعادة كلمة المرور.",
          "warning",
        );
        if (identifierInput) identifierInput.focus();
        return;
      }
      resetPasswordBtn.disabled = true;
      try {
        await requestPasswordReset(rawIdentifier);
        showMessage("تم إرسال رابط استعادة كلمة المرور إلى بريدك الإلكتروني بنجاح.", "success");
      } catch (error) {
        showMessage(translateAuthError(error), "error");
      } finally {
        resetPasswordBtn.disabled = false;
      }
    });
  }

  updateIdentifierModeUI();
}
