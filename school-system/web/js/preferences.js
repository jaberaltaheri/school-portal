(() => {
  "use strict";
  const html = document.documentElement;
  const read = (key, otherwise) => {
    try {
      return localStorage.getItem("portal." + key) || otherwise;
    } catch {
      return otherwise;
    }
  };
  const store = (key, value) => {
    try {
      localStorage.setItem("portal." + key, value);
    } catch {}
  };
  let lang = read("lang", "ar") === "en" ? "en" : "ar";
  html.dataset.theme = read("theme", "light") === "dark" ? "dark" : "light";
  html.lang = lang;
  html.dir = lang === "ar" ? "rtl" : "ltr";
  const words = new Map(
    `نظام إدارة شؤون الطلاب المدرسي|School management system
البوابة الإلكترونية الموحدة للإدارة والطلاب وأولياء الأمور|Staff, student and family access
قيّم الموقع أو أرسل ملاحظة|Rate this site or send feedback
منصة رقمية متكاملة لإدارة شؤون الطلاب والمتابعة الأكاديمية|School services and academic progress
إدارة سجلات الطلاب وأولياء الأمور، ورصد الحضور والدرجات، وإرسال الإشعارات، واستعراض التقارير وسجل التدقيق.|Manage students, families, attendance, grades, notices and audit reports.
الاطلاع على البيانات المدرسية والصف والشعبة، ومتابعة الدرجات بحسب المادة والفصل، ومراجعة سجل الحضور والإشعارات.|See your classes, grades by term and subject, attendance and notices.
متابعة الأبناء المرتبطين بالحساب، والتنقل بين ملفاتهم الأكاديمية، والاطلاع على كشوف الدرجات والانضباط والتنبيهات.|Switch between children to check their report cards, attendance and alerts.
تابع حصصك وسجّل الحضور والدرجات وأرسل الواجبات والملاحظات إلى الأسرة.|View your timetable, enter marks and attendance, and share homework and notes.
الدخول إلى لوحة الإدارة ←|Open administration →
الدخول إلى حساب الطالب ←|Student sign-in →
الدخول لمتابعة الأبناء ←|Parent sign-in →
دخول المعلم ←|Teacher sign-in →
خدمات النظام ومميزاته الأساسية|School services
بيئة تعليمية متكاملة مصممة لضمان دقة البيانات وسهولة الوصول وفق الصلاحيات المعتمدة|Accurate records and role-based access to school information.
إدارة شاملة لملفات الطلاب|Student records
رصد دقيق للحضور والغياب|Attendance tracking
الدرجات والتقارير الفصلية|Marks and term reports
التواصل الأسري والإشعارات|Family communication and notifications
نظام إدارة شؤون الطلاب|Student management
نظام إدارة المدرسة|School management
تسجيل الدخول|Sign in
تسجيل دخول مدير النظام|Administrator sign-in
تسجيل دخول الطالب|Student sign-in
تسجيل دخول ولي الأمر|Parent sign-in
تسجيل دخول المعلم|Teacher sign-in
حصصك وشعبك ودرجات طلابك|Your classes, groups and marks
الدخول إلى لوحة الإدارة المدرسية الشاملة بالبريد أو الهاتف الموثق|Open the school dashboard using your email or verified phone.
الدخول لمتابعة الدرجات والحضور والإشعارات بالبريد أو الهاتف الموثق|Use your email or verified phone to view grades, attendance and notices.
الدخول لمتابعة الأداء الأكاديمي والحضور للأبناء بالبريد أو الهاتف الموثق|Sign in with email or verified phone to view your children's progress.
الإدارة|Admin
الطالب|Student
المعلم|Teacher
ولي الأمر|Parent
ولي أمر|Parent
بوابة الطالب|Student portal
بوابة المعلم|Teacher portal
بوابة ولي الأمر|Parent portal
الإدارة المدرسية|School administration
تلقائي (بريد/هاتف)|Email / phone
البريد الإلكتروني|Email
رقم الهاتف (OTP)|Phone code
رقم الهاتف|Phone number
مفتاح الدولة|Country code
البريد الإلكتروني أو رقم الهاتف|Email or phone
كلمة المرور|Password
أدخل كلمة المرور|Enter your password
إظهار|Show
إخفاء|Hide
نسيت كلمة المرور؟|Forgot password?
تأكيد الرمز وتسجيل الدخول|Verify code and sign in
إعادة إرسال الرمز|Resend code
تغيير الرقم / الطريقة|Change sign-in method
← العودة إلى الصفحة الرئيسية|Back to home →
تصميم وتنفيذ|Design and development
تسجيل الخروج|Sign out
لوحة الإدارة المدرسية|School dashboard
الإدارة الأكاديمية|Academic administration
مساعد المدرسة|School assistant
المعلمون والسنوات والتقارير|Teachers, years and reports
إدارة طلبات الخدمات|Service requests
لوحة الإحصائيات والتحكم|Dashboard
إدارة الطلاب|Manage students
إدارة أولياء الأمور|Manage parents
إدارة الحضور والغياب|Attendance
إدارة الدرجات والمواد|Marks and subjects
إدارة الإشعارات وواتساب|Notifications and WhatsApp
النظام والرقابة|System oversight
تقييمات وملاحظات الموقع|Site feedback
الصفحة العامة للموقع|Public home page
مدير النظام|Administrator
لوحة تحكم المدير|Administrator dashboard
طباعة التقرير|Print report
نظرة عامة والتقارير|Overview and reports
الفصول والشعب والمواد|Classes, sections and subjects
إدارة الحسابات والأدوار|Accounts and roles
ملاحظات وتقييمات الموقع|Feedback and ratings
سجل العمليات الإدارية|Admin log
إعدادات النظام وكشف الدرجات|Settings and report cards
المتابعة الأكاديمية|Academic progress
ملخص المدرسة|School overview
تحديث|Refresh
إجمالي الطلاب|Total students
أولياء الأمور|Parents
الصفوف في الدليل والتقارير|Classes in catalog and reports
سجلات الدرجات|Grade records
المتوسط العام:|Overall average
سجلات الحضور|Attendance records
نسبة الحضور:|Attendance rate
الإشعارات المرسلة|Notifications sent
الوصول السريع للعمليات|Quick actions
الحضور والغياب|Attendance
مركز الإشعارات وواتساب|Notifications and WhatsApp
الصف الدراسي|Class
الشعب المسجلة|Registered sections
طلاب لهم سجلات|Students with records
متوسط الدرجات|Average mark
نسبة الحضور والانضباط|Attendance rate
الإجراء|Action
المعلمون|Teachers
الطلاب|Students
شعب نشطة في التكليف والرصد|Active sections
طلبات جديدة|New requests
الغياب بعذر|Excused absence
دون عذر / بعذر|Unexcused / excused
عذر غياب|Absence excuse
استئذان خروج|Early dismissal
عذر تأخر|Late arrival excuse
موعد لقاء|Book a meeting
شهادة أو وثيقة|Request a document
تواصل مع الإدارة|Contact administration
تصحيح بيانات|Correct a record
الغياب دون عذر|Unexcused absence
أحدث العمليات|Recent activity
الحضور الشهري|Monthly attendance
الأداء الشهري حسب تاريخ الرصد|Monthly performance by entry date
حساب طالب|Student account
جدولي والواجبات|Schedule and assignments
مركز خدمات الطلاب وأولياء الأمور|Student and family services
البيانات الشخصية والملخص|Profile and overview
درجاتي والتقييمات|My marks
سجل الحضور والغياب|Attendance record
الإشعارات والتنبيهات|Notifications and alerts
إعدادات الحساب والهاتف|Account and phone
🖨️ طباعة كشف الدرجات|Print report card
البيانات الشخصية والمدرسية|Student details
اسم الطالب الكامل|Full name
الرقم المدرسي|Student number
الشعبة|Section
درجاتي بحسب المادة والفصل الدراسي|My marks by subject and term
جميع الفصول الدراسية|All terms
الفصل الدراسي الأول|First term
الفصل الدراسي الثاني|Second term
الفصل الدراسي الثالث|Third term
جميع المواد الدراسية|All subjects
📄 كشف الدرجات الرسمي|Official report card
عدد الاختبارات والتقييمات|Tests and assessments
المعدل الموزون|Weighted average
المادة الدراسية|Subject
نوع الاختبار / التقييم|Assessment type
الفصل الدراسي|Term
الدرجة|Score
من|Out of
النسبة المئوية|Percentage
التقدير|Grade
سجل الحضور والغياب والتأخر|Attendance and lateness
ملخص المواظبة اليومية وسجل الأيام التفصيلي|Daily attendance summary and details
أيام الحضور|Days present
أيام الغياب|Days absent
مرات التأخر|Late arrivals
غياب بعذر (مبرر)|Excused absences
متابعة الأبناء الأكاديمية|Children’s progress
أبنائي المرتبطون بالحساب|Linked children
ملخص الأداء والدرجات|Performance and marks
إعدادات الحساب وكلمة المرور|Account and password
أبنائي المسجلون في المدرسة|My children
ملخص الأداء الأكاديمي والحضور|Attendance and performance
فتح الملف التفصيلي الكامل ←|Open full profile →
عدد التقييمات المرصودة|Assessments recorded
نسبة المواظبة والحضور|Attendance rate
الغياب والتأخر|Absences and lateness
أحدث الدرجات المرصودة للابن|Recent marks
المادة|Subject
التقييم|Assessment
النسبة|Percentage
أحدث سجلات الحضور والانضباط|Recent attendance
التاريخ|Date
الحالة|Status
ملاحظات|Notes
الإشعارات والتعاميم المدرسية|School notices
تغيير كلمة المرور|Change password
كلمة المرور الحالية|Current password
كلمة المرور الجديدة|New password
حفظ كلمة المرور الجديدة|Save password
تحديث الطلبات|Refresh requests
إغلاق|Close
شؤون الطلاب • التدريس|Student affairs · Teaching
لوحة المعلم|Teacher dashboard
تكليف التدريس|Teaching assignment
أداء الطلاب|Student performance
رصد الشعبة|Class register
سجل العمليات|Activity log
الوقت|Time
الوصف|Description
التقييمات|Assessments
الحضور|Attendance
نوع السجل|Register
نوع التقييم|Assessment type
رقم التقييم|Assessment number
الدرجة العظمى|Maximum score
سبب التصحيح عند التعديل|Reason for correction
حفظ الرصد|Save entries
إضافة نشاط دراسي|New activity
النوع|Type
العنوان|Title
التفاصيل|Details
اليوم|Day
إضافة|Add
جدول الحصص الأسبوعي|Weekly timetable
الحصة|Lesson
الواجبات والاختبارات|Homework and tests
ملاحظة لولي الأمر|Parent note
الرسالة|Message
إرسال الملاحظة|Send note
إدارة المدرسة|School administration
لوحة المدير|Admin dashboard
السنوات والفصول|Academic years and terms
العام الدراسي|Academic year
العام الدراسي:|Academic year
البداية|Start
النهاية|End
الفصول مفصولة بفاصلة|Terms separated by commas
تواريخ الإجازات YYYY-MM-DD|Holidays YYYY-MM-DD
المعلمون والتكليفات|Teachers and assignments
اسم المعلم|Teacher name
إنشاء حساب معلم|Create teacher account
إنهاء التكليف|Revoke assignment
نوع التقرير|Report type
التقارير|Reports
الأداء الأكاديمي|Academic performance
الاسم|Name
الرقم|Number
الصف|Class
الدرجات|Grades
الدرجة النهائية|Final mark
حاضر|Present
غائب|Absent
غائب دون عذر|Unexcused absence
غياب دون عذر|Unexcused absences
حضور في الموعد|On time
غائب بعذر|Excused absence
متأخر|Late
مبرر|Excused
لم يُرصد|Not recorded
اختبار قصير|Quiz
اختبار شهري|Monthly test
اختبار نصفي|Midterm
اختبار نهائي|Final exam
اختبار|Exam
واجب|Homework
نشاط|Activity
حصة أسبوعية|Weekly lesson
عذر الغياب|Absence excuse
عذر التأخر|Late arrival excuse
استئذان الخروج|Early dismissal
حجز موعد لقاء|Book a meeting
طلب شهادة أو وثيقة|Request a document
التواصل مع الإدارة|Contact administration
طلب تصحيح البيانات|Correct a record
تقديم طلب|New request
طلباتي|My requests
سجل الطلبات|Request log
بحث|Search
الخدمة|Service
الكل|All
الأحدث|Newest
الأقدم|Oldest
الترتيب|Sort by
تاريخ التقديم|Submitted
مسح الفلاتر|Clear filters
عرض الطلاب|Show students
حفظ|Save
إلغاء|Cancel
تعديل|Edit
حذف|Delete
تحديث السجل|Refresh register
تحميل المزيد|Load more
PDF / طباعة|Print / PDF
إرسال|Send
العودة|Back`
      .split("\n")
      .map((s) => s.split("|")),
  );
  function translate(node) {
    if (
      node.nodeType !== 3 ||
      !node.parentElement ||
      node.parentElement.closest(
        "script,style,textarea,code,pre,[contenteditable],.portal-options,td:not(:has(button)),.rc-sheet,.ai-message,[data-no-i18n]",
      )
    )
      return;
    const orig = node.data.trim(),
      key = orig.replace(/\s+/g, " ");
    if (!words.has(key)) return;
    const item = node.parentElement;
    if (item.tagName === "OPTION" && !item.hasAttribute("value")) item.value = item.textContent;
    node.data = node.data.replace(orig, words.get(key));
  }
  function scan(el) {
    if (el.nodeType === 3) return translate(el);
    if (el.nodeType !== 1) return;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) translate(w.currentNode);
    for (const input of [el, ...el.querySelectorAll("[aria-label],[placeholder]")]) {
      for (const k of ["aria-label", "placeholder"]) {
        const label = input.getAttribute(k);
        if (words.has(label)) input.setAttribute(k, words.get(label));
      }
    }
  }
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll(".role-card[role=button]").forEach((c) =>
      c.addEventListener("keydown", (e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          c.click();
        }
      }),
    );
    const options = document.createElement("div");
    options.className = "portal-options";
    options.innerHTML =
      '<button id="switchLocale" type="button" lang="' +
      (lang === "ar" ? "en" : "ar") +
      '">' +
      (lang === "ar" ? "EN" : "العربية") +
      '</button><button id="displayMode" type="button"></button>';
    const toolbar = document.querySelector(".school-shell>.ac-head, .topbar,.public-topbar");
    (toolbar || document.body).append(options);
    let dirty = false;
    document.addEventListener("input", () => (dirty = true));
    options.firstChild.onclick = () => {
      if (
        dirty &&
        !confirm(
          lang === "ar"
            ? "سيُعاد تحميل الصفحة. هل حفظت تغييراتك؟"
            : "Reload page? Save your changes first.",
        )
      )
        return;
      store("lang", lang === "ar" ? "en" : "ar");
      location.reload();
    };
    const mode = options.lastChild;
    function paint() {
      const dark = html.dataset.theme === "dark";
      mode.textContent = dark ? "☀" : "☾";
      mode.title = lang === "ar" ? "الوضع الليلي" : "Dark mode";
      mode.setAttribute("aria-label", mode.title);
      mode.setAttribute("aria-pressed", String(dark));
    }
    mode.onclick = () => {
      html.dataset.theme = html.dataset.theme === "dark" ? "light" : "dark";
      store("theme", html.dataset.theme);
      paint();
    };
    paint();
    if (lang !== "en") return;
    scan(document.body);
    new MutationObserver((changes) => {
      for (const c of changes) {
        if (c.type === "characterData") translate(c.target);
        else c.addedNodes.forEach(scan);
      }
    }).observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
})();
