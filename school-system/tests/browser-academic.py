"""Real form-based sign-in against isolated local demo emulators."""
import functools
import http.server
import io
import os
import re
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from openpyxl import load_workbook

assert os.environ.get('FIRESTORE_EMULATOR_HOST') and os.environ.get('PORTAL_PARITY') == '1'
path = Path(os.environ['PORTAL_BROWSER_DIR'])
assert 'demo-school-services' in (path / 'js/firebase-config.js').read_text()


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', 8123), functools.partial(Handler, directory=str(path)))
threading.Thread(target=server.serve_forever, daemon=True).start()
url = 'http://127.0.0.1:8123/'


def pct(what, n):
    expect(page.locator(what)).to_contain_text(re.compile('(?<!\\d)' + str(n) + '(?:\\.0+)?\\s*[%٪]'), use_inner_text=True, timeout=9500)


def screen(name):
    page.screenshot(path=str(path.parent / ('qa-' + name + '.png')))


def download(selector):
    with page.expect_download() as event:
        page.locator(selector).click()
    ws = load_workbook(io.BytesIO(event.value.path().read_bytes()), read_only=True).active
    assert ws.max_row >= 2 and any(('alice' in str(x) for x in ws.values))
    return next((x for x in ws.values if 'alice' in x))


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('PORTAL_CHROME'), args=['--no-sandbox'])
    for user, role, w, dest in [('teacher', 'teacher', 820, 'teacher-dashboard'), ('admin', 'admin', 1366, 'admin'), ('alice', 'student', 390, 'student-dashboard'), ('parent', 'parent', 375, 'parent-dashboard')]:
        page = browser.new_page(viewport={'width': w, 'height': 910}, reduced_motion='reduce')
        page.set_default_timeout(13500)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda e: errors.append(e.text[:240]) if e.type == 'error' else None)
        try:
            page.goto(url + 'login.html?role=' + role)
            page.locator('[data-role-tab=' + role + ']').click()
            page.locator('#email').fill(user + '@example.test')
            page.locator('#password').fill('demo-local-123')
            page.locator('#loginBtn').click()
            page.wait_for_url('**/' + dest + '.html*')
            print('PASS login', role, flush=True)
            if role == 'teacher':
                expect(page.locator('#performance')).to_contain_text('alice')
                for n, g, m in [(1, 4, 5), (2, 5, 10)]:
                    page.locator('#number').fill(str(n))
                    page.locator('#number').blur()
                    page.locator('#max').fill(str(m))
                    page.locator('#entry input').fill(str(g))
                    page.locator('#commit').click()
                    expect(page.locator('#performance tbody td').nth(2)).to_have_text(str(n))
                pct('#performance td:nth-child(4)', 60)
                pct('#performance td:nth-child(5)', 50)
                pct('#performance td:nth-child(6)', 0)
                pct('#performance td:nth-child(7)', 50)
                screen(role)
                download('#teacherExcel')
                page.locator('#createWork [name=title]').fill('تجربة علمية')
                page.locator('#createWork [name=date]').fill('2028-09-05')
                page.locator('#createWork button').click()
                expect(page.locator('#classWorkspace')).to_contain_text('تجربة علمية')
            if role == 'admin':
                pct('#overallGradesAvg', 60)
                pct('#overallAttendanceRate', 50)
                screen(role)
                page.goto(url + 'academics.html')
                for kind in ['grades', 'attendance', 'students', 'teachers']:
                    f = page.locator('#reportFilters')
                    f.locator('[name=kind]').select_option(kind)
                    f.locator('button').click()
                    expect(page.locator('#reportContents tbody')).to_contain_text('alice' if kind != 'teachers' else 'معلّم الاختبار')
                    if kind == 'attendance':
                        expect(page.locator('#reportContents thead')).to_contain_text('بعذر %')
                        assert download('#exportReport')[-3:] == (50, 0, 50)
                    if kind == 'grades':
                        expect(page.locator('#reportContents thead')).to_contain_text('النسبة %')
                        assert download('#exportReport')[-3:] == (9, 15, 60)
                        page.evaluate("()=>{window.print=()=>{window.printed=document.querySelector('.ac-print').textContent}}")
                        page.locator('#printReport').click()
                        assert 'alice' in page.evaluate('window.printed')
                print('PASS XLSX, report filters and print content', flush=True)
                page.goto(url + 'students.html')
                expect(page.locator('#studentsTable')).to_contain_text('alice')
                for field, val in [('studentName', 'طالب تجريبي'), ('studentId', '9900003'), ('studentClass', '8'), ('studentSection', 'أ')]:
                    page.locator('#' + field).fill(val)
                page.locator('#addStudentBtn').click()
                row = page.locator('#studentsTable tr').filter(has_text='9900003')
                row.locator('.edit-btn').click()
                page.locator('#studentName').fill('طالب معدل')
                page.locator('#addStudentBtn').click()
                expect(row).to_contain_text('طالب معدل')
                row.locator('.delete-btn').click()
                page.locator('[data-action=confirm]').click()
                expect(row).to_have_count(0)
                print('PASS synthetic student add, edit, delete', flush=True)
                page.goto(url + 'notifications.html')
                audience = page.locator('#audience')
                parent = page.locator('#parentsChecklistContainer input[type="checkbox"]')
                expect(parent).to_have_count(1)
                audience.select_option('parent')
                parent.check()
                expect(page.locator('#targetCount')).to_have_text('1')
                audience.select_option('all_parents')
                expect(page.locator('#targetCount')).to_have_text('1')
                print('PASS one notification preview per parent for two children', flush=True)
            if role == 'student':
                pct('#gradesAverage', 60)
                pct('#attendanceRateStat', 50)
                expect(page.locator('#familyStudy')).to_contain_text('تجربة علمية')
                pct('#studentExcusedRate', 50)
                pct('#absenceRateStat', 0)
                expect(page.locator('#attendanceSection')).not_to_contain_text('2028-09-03')
                totals = page.evaluate("async ()=>{const {processGradesForReportCard:card}=await import('/js/report-card.js');\n    const a={assessmentId:'a', studentId:'s',grade:4,maxGrade:5};\n    return card([a,{...a},{score:5,maxScore:10},{grade:'',maxGrade:10},{grade:true,maxGrade:20}]);}")
                assert [totals[k] for k in ['validScoredCount', 'totalObtained', 'totalMax', 'overallPercentage']] == [2, 9, 15, 60]
                page.locator('#studentPrintReportCardBtn').click()
                pct('#rcPreviewViewport', 60)
                screen(role)
                page.evaluate("document.body.classList.add('printing-report-card')")
                import fitz
                pdf = fitz.open(stream=page.pdf(format='A4', print_background=True), filetype='pdf')
                actual = ' '.join((p.get_text() for p in pdf))
                assert 'alice' in actual and '60' in actual and ('65%' not in actual), actual[:360]
                print('PASS report card PDF', pdf.page_count, 'page(s)', flush=True)
                page.goto(url + 'assistant.html')
                expect(page.locator('#send')).to_be_enabled()
                page.evaluate("()=>{for(const d of document.querySelectorAll('details'))d.open=true}")
                page.locator('#yearId').fill('2028 / 2029')
                page.locator('#start').fill('2028-09-01')
                page.locator('#end').fill('2028-09-03')
                for q, n in [('ما متوسط درجاتي؟', 60), ('كم نسبة حضوري؟', 50)]:
                    page.locator('#question').fill(q)
                    page.locator('#send').click()
                    expect(page.locator('#send')).to_be_enabled()
                    if n == 50:
                        pct('#messages article:last-of-type table td:nth-child(6)', 0)
                        pct('#messages article:last-of-type table td:nth-child(7)', 50)
                        pct('#messages article:last-of-type table td:nth-child(8)', 50)
                    else:
                        pct('#messages article:last-of-type', 60)
            if role == 'parent':
                expect(page.locator('#selectedChildTitle')).to_contain_text('alice')
                pct('#quickChildAvgGrade', 60)
                pct('#quickChildAttendanceRate', 50)
                pct('#parentExcusedRate', 50)
                pct('#parentAbsence', 0)
                expect(page.locator('#familyStudy')).to_contain_text('مختبر العلوم')
                screen(role)
                teacher = browser.new_page(viewport={'width': 360, 'height': 760})
                teacher.on('pageerror', lambda e: errors.append(str(e)))
                teacher.goto(url + 'login.html?role=teacher')
                teacher.locator('#email').fill('teacher@example.test')
                teacher.locator('#password').fill('demo-local-123')
                teacher.locator('#loginBtn').click()
                teacher.locator('#kind').select_option('attendance')
                teacher.locator('#date').fill('2028-09-04')
                teacher.locator('#date').blur()
                teacher.locator('#entry select').select_option('غائب')
                teacher.locator('#commit').click()
                expect(teacher.locator('#academicStatus')).to_contain_text('تم حفظ')
                expect(page.locator('#notificationsContainer')).to_contain_text('2028-09-04', timeout=13000)
                teacher.locator('#note [name=message]').fill('يرجى الاطلاع على الواجب')
                teacher.locator('#note button').click()
                expect(page.locator('#notificationsContainer')).to_contain_text('يرجى الاطلاع على الواجب')
                teacher.locator('#displayMode').click()
                expect(teacher.locator('html')).to_have_attribute('data-theme', 'dark')
                teacher.once('dialog', lambda d: d.accept())
                teacher.locator('#switchLocale').click()
                expect(teacher.locator('html')).to_have_attribute('dir', 'ltr')
                expect(teacher.locator('#classWorkspace')).to_contain_text('Student performance')
                assert teacher.locator('#classWorkspace').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
                teacher.screenshot(path=str(path.parent / 'qa-english.png'))
                teacher.close()
                page.locator('#openFullChildProfileBtn').click()
                pct('#attendancePercentage', 33.3)
                pct('#profileUnexcused', 33.3)
                pct('#profileExcused', 33.3)
                print('PASS live attendance alert and teacher note, 360px dark + English', flush=True)
            assert not errors, errors
            print('PASS parity', role, '60% and 50%, console clean', flush=True)
        except Exception:
            screen('failed')
            print(page.url, errors, page.locator('body').inner_text()[:640], flush=True)
            raise
        finally:
            page.close()
    browser.close()
server.shutdown()
