import functools
import http.server
import os
import threading

from playwright.sync_api import expect, sync_playwright


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', 8123), functools.partial(Handler, directory=os.environ['PORTAL_BROWSER_DIR']))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = 'http://127.0.0.1:8123/'


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('PORTAL_CHROME'), args=['--no-sandbox'])
    for role, w, h in [('alice', 390, 844), ('parent', 390, 844), ('admin', 1280, 840)]:
        page = browser.new_page(viewport={'width': w, 'height': h}, reduced_motion='reduce')
        page.set_default_timeout(16000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda msg: errors.append(msg.text + ' ' + str(msg.location.get('url', '')).split('?')[0]) if msg.type == 'error' else None)
        page.goto(url + 'fixture.html')
        page.evaluate("async role=>{const {auth}=await import('/js/firebase-config.js');const {signInWithEmailAndPassword}=await import('/sdk/firebase-auth.js');await signInWithEmailAndPassword(auth,role+'@example.test','demo-local-123');}", role)
        page.goto(url + {'alice': 'student-dashboard.html', 'parent': 'parent-dashboard.html', 'admin': 'admin.html'}[role] + '#serviceCenter')
        center = page.locator('#serviceCenter')
        center.scroll_into_view_if_needed()
        expect(center.locator('.sp-filters')).to_be_visible()
        if role != 'admin':
            assert center.locator('[data-service]').count() == 7
            center.locator('[data-service=absence]').click()
            form = center.locator('[data-create]')
            assert form.locator('select[name=child] option').count() == (2 if role == 'parent' else 1)
            form.locator('[name=date]').fill('2026-12-12')
            form.locator('[name=reason]').select_option('سبب طبي')
            form.locator('[name=detail]').fill('طلب اختبار من الواجهة')
            page.once('dialog', lambda d: d.accept())
            form.locator('button').click()
            expect(center.locator('dialog')).not_to_be_visible()
            expect(center.locator('.sp-message')).to_contain_text('تم حفظ')
        else:
            center.locator('[data-open]').filter(visible=True).first.click()
            expect(center.locator('dialog')).to_be_visible()
            form = center.locator('[data-act]')
            form.locator('select').select_option('response')
            form.locator('textarea').fill('رد اختباري')
            page.once('dialog', lambda d: d.accept())
            form.locator('button').click()
            expect(center.locator('dialog')).not_to_be_visible()
        assert center.evaluate('(el)=>el.scrollWidth <= el.clientWidth+2')
        print('BROWSER', role, w, 'OK; console:', errors, flush=True)
        assert not any(('service-view' in e or 'School service failure' in e for e in errors))
        if role == 'admin':
            page.goto(url + 'students.html')
            expect(page.locator('#studentsTable')).to_contain_text('alice')
            for name in ['attendance', 'grades']:
                page.goto(url + name + '.html')
                page.locator('#classSelect').select_option('8')
                page.locator('#sectionSelect').select_option('أ')
                if name == 'grades':
                    page.locator('#subjectSelect').select_option(index=1)
                    page.locator('#examType').select_option(index=1)
                page.locator('#loadStudentsBtn').click()
                expect(page.locator('#studentsTableBody')).to_contain_text('alice')
                if name == 'attendance':
                    picks = page.locator('.status-select')
                    assert picks.count() >= 2
                    assert all((value == '' for value in picks.evaluate_all('xs=>xs.map(s=>s.value)')))
                    page.locator('#saveAttendanceBtn').click()
                    expect(page.locator('#statusMessage')).to_contain_text('لم يُرصد أي طالب')
                    picks.first.select_option('مبرر')
                    page.locator('#saveAttendanceBtn').click()
                    expect(page.locator('#statusMessage')).to_contain_text('تم حفظ سجل حضور 1 ')
                    page.reload()
                    page.locator('#classSelect').select_option('8')
                    page.locator('#sectionSelect').select_option('أ')
                    page.locator('#loadStudentsBtn').click()
                    expect(picks.first).to_have_value('مبرر')
                    expect(picks.nth(1)).to_have_value('')
                    expect(page.locator('#presentCount')).to_have_text('0')
                    page.locator('#resetBtn').click()
                    expect(picks.first).to_have_value('مبرر')
                    expect(picks.nth(1)).to_have_value('')
                    print('PASS: partial attendance saved and reloaded without marking other students', flush=True)
                    page.locator('#editReason').fill('تجربة تعديل الحالة')
                    page.locator('#markAllPresentBtn').click()
                    page.locator('#saveAttendanceBtn').click()
                else:
                    expect(page.locator('#averageGrade')).to_have_text('—')
                    page.locator('.grade-input').first.fill('92')
                    expect(page.locator('#averageGrade')).to_have_text('92%')
                    page.locator('#saveGradesBtn').click()
                expect(page.locator('#statusMessage')).to_contain_text('تم حفظ')
                if name == 'grades':
                    page.reload()
                    page.locator('#classSelect').select_option('8')
                    page.locator('#sectionSelect').select_option('أ')
                    page.locator('#subjectSelect').select_option(index=1)
                    page.locator('#examType').select_option(index=1)
                    page.locator('#maxGradeInput').fill('150')
                    page.locator('#loadStudentsBtn').click()
                    expect(page.locator('.grade-input').first).to_have_value('92')
                    expect(page.locator('#maxGradeInput')).to_have_value('100')
                    expect(page.locator('#averageGrade')).to_have_text('92%')
                    print('PASS: reloaded assessment uses its stored maximum', flush=True)
            print('PASS: student roster, bulk attendance and grade entry via existing admin pages', flush=True)
        page.goto(url + 'assistant.html')
        expect(page.locator('#send')).to_be_enabled()
        if role == 'parent':
            page.locator('#child').select_option('alice')
        page.locator('#question').fill('كم عدد الطلاب المسجلين؟' if role == 'admin' else 'ما متوسط درجاتي؟')
        page.locator('#send').click()
        expect(page.locator('#messages article table')).to_be_visible()
        assert page.locator('.ai-shell').evaluate('(el)=>el.scrollWidth <= el.clientWidth+2')
        page.locator('#newChat').click()
        assert page.locator('#messages article').count() == 0
        if role == 'admin':
            page.locator('#question').fill('ساعدني في إعداد إعلان للمدرسة')
            page.locator('#send').click()
            draft = page.locator('.ai-compose')
            expect(draft).to_be_visible()
            draft.locator('input').fill('لقاء تجريبي')
            draft.locator('textarea').fill('ندعوكم لمراجعة البوابة.')
            draft.get_by_text('معاينة الإعلان').click()
            expect(page.locator('.ai-preview')).to_contain_text('ندعوكم لمراجعة البوابة.')
            page.get_by_text('تأكيد نشر الإعلان').click()
            expect(page.locator('.ai-preview')).to_contain_text('تم نشر الإعلان')
            page.goto(url + 'admin.html#aiInsights')
            page.locator('#aiInsights button').click()
            expect(page.locator('#aiReport article')).to_be_visible()
        print('PASS assistant chat and reset', role, w, flush=True)
        assert not errors, errors
        page.close()
    browser.close()
server.shutdown()
