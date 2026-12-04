import asyncio
import json
from pathlib import Path
import os
import re

from playwright.async_api import async_playwright, expect

FRONTEND = 'http://127.0.0.1:5173'
ORIGINAL = 'console.log(Number(prompt()) - Number(prompt()));'
MODIFIED = 'console.log(Number(prompt()) + Number(prompt()));'


async def open_workspace(browser, account, viewport=None):
    context = await browser.new_context(viewport=viewport)
    page = await context.new_page()
    await page.goto(FRONTEND)
    await page.evaluate(
        """async (account) => {
            const firebase = await import('/src/services/firebase.js');
            await firebase.signInWithEmailAndPassword(firebase.auth, account + '@browser.test', 'test-only-password');
        }""",
        account,
    )
    await page.goto(FRONTEND + '/project.html?id=browser-test')
    await page.locator('.CodeMirror').wait_for(timeout=15000)
    return page


async def verify_signup(browser):
    page = await browser.new_page()
    await page.goto(FRONTEND)
    await page.get_by_role('button', name=re.compile(r'^Sign up')).first.click()
    dialog = page.get_by_role('dialog')
    await dialog.get_by_label('Your name').fill('Browser OTP Test')
    await dialog.get_by_label('Email address').fill('browser-otp@example.test')
    await dialog.get_by_label('Password', exact=True).fill('example-password-321')
    await dialog.get_by_label('Confirm password', exact=True).fill('example-password-321')
    async with page.expect_response(lambda response: response.url == 'http://127.0.0.1:3000/api/email-verification/send'
                                    and response.request.method == 'POST') as sent:
        await dialog.get_by_role('button', name=re.compile(r'^Direct Sign up')).click()
    assert (await sent.value).ok
    await expect(dialog.get_by_role('status')).to_contain_text('A six-digit code was sent')
    assert await page.evaluate("""async () => {
        const {apiFetch} = await import('/src/services/api.js');
        try { await apiFetch('/api/me'); return false; }
        catch (error) { return error.message.includes('Verify your email'); }
    }""")
    message = json.loads(Path(os.environ['ROTSAC_TEST_MAIL']).read_text())
    assert message['to'] == ['browser-otp@example.test']
    code = re.search(r'\b\d{6}\b', message['text']).group()
    await page.goto(FRONTEND + '/dashboard.html')
    await expect(dialog.get_by_role('heading', name='Verify your email.')).to_be_visible()
    await page.goto(FRONTEND + '/project.html?id=browser-test')
    await expect(dialog.get_by_role('heading', name='Verify your email.')).to_be_visible()
    await expect(page.locator('.CodeMirror')).to_have_count(0)
    await dialog.get_by_label('Code digit 1').fill(code)
    async with page.expect_response(lambda response: response.url == 'http://127.0.0.1:3000/api/email-verification/verify'
                                    and response.request.method == 'POST') as verified:
        await dialog.get_by_role('button', name='Verify email').click()
    assert (await verified.value).ok
    await expect(dialog).to_have_count(0)
    assert await page.evaluate("""async () => {
        const {apiFetch} = await import('/src/services/api.js');
        return Boolean((await apiFetch('/api/me')).memberId);
    }""")
    await page.close()
    returning = await browser.new_page()
    await returning.goto(FRONTEND)
    await returning.get_by_role('button', name='Log in', exact=True).first.click()
    login = returning.get_by_role('dialog')
    await login.get_by_label('Email address').fill('browser-otp@example.test')
    await login.get_by_label('Password', exact=True).fill('example-password-321')
    await expect(login.get_by_role('heading', name='Welcome back.')).to_be_visible()
    await login.locator('button[type=submit]').click()
    await expect(login).to_have_count(0)
    assert await returning.evaluate('''async () => {
        const {apiFetch} = await import('/src/services/api.js');
        return Boolean((await apiFetch('/api/me')).memberId);
    }''')
    await returning.close()
    print('PASS cross-origin signup, test OTP verification, and returning login')


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'), args=['--no-sandbox']
        )
        await verify_signup(browser)
        editor, owner, peer, viewer = await asyncio.gather(
            open_workspace(browser, 'editor'),
            open_workspace(browser, 'owner'),
            open_workspace(browser, 'peer'),
            open_workspace(browser, 'viewer', {'width': 390, 'height': 844}),
        )

        await editor.wait_for_function("document.querySelector('.CodeMirror').CodeMirror.getOption('readOnly') === false")
        await editor.evaluate('(value) => document.querySelector(".CodeMirror").CodeMirror.setValue(value)', MODIFIED)
        await editor.get_by_role('button', name='Save for Review').click()
        form = editor.get_by_role('dialog', name='Export for Review')
        await expect(form).to_be_visible()
        assert await owner.locator('.CodeMirror').evaluate('(editor) => editor.CodeMirror.getValue()') == ORIGINAL
        await form.get_by_role('button', name='Cancel').click()
        await editor.evaluate("document.querySelector('.CodeMirror').CodeMirror.focus()")
        await editor.keyboard.press('Control+s')
        await expect(form).to_be_visible()
        await editor.get_by_label('Title').fill('Use addition')
        await editor.get_by_label('Description').fill('Compare the sum with the original difference.')
        await editor.get_by_label('Standard input', exact=True).fill('10\n5\n')
        await editor.get_by_role('button', name='Submit for Review', exact=True).click()
        await expect(editor.get_by_text('Contribution submitted for owner review.')).to_be_visible()

        for follower in (owner, viewer):
            await follower.get_by_role('button', name=re.compile(r'\d+ online')).click()
            await follower.locator('.review-actions').filter(has_text='editor_123456').get_by_role('button', name='Follow cursor').click()
            await expect(follower.get_by_role('heading', name='editor’s workspace')).to_be_visible()
            await follower.wait_for_function(
                '(code) => document.querySelector("[role=dialog] .CodeMirror")?.CodeMirror.getValue() === code',
                arg=MODIFIED,
            )
            await editor.evaluate("document.querySelector('.CodeMirror').CodeMirror.setSelection({line:0,ch:1},{line:0,ch:7})")
            await expect(follower.get_by_role('dialog').locator('.remote-caret-flag')).to_be_visible()
            await expect(follower.get_by_role('dialog').locator('.remote-selection')).to_be_visible()
            await editor.get_by_role('button', name=re.compile(r'\bsecond\.js$')).click()
            await expect(follower.get_by_label('File', exact=True)).to_have_value('second')
            await editor.get_by_role('button', name=re.compile(r'\bmain\.js$')).click()
            await expect(follower.get_by_label('File', exact=True)).to_have_value('main')
            await follower.get_by_role('button', name='Stop Following').click()
            await follower.get_by_role('button', name='Close Live Collaboration').click()

        await editor.get_by_role('button', name='Reviews').click()
        await editor.locator('.modal-backdrop').click(position={'x': 2, 'y': 2})
        await expect(editor.get_by_role('dialog')).to_have_count(0)
        await editor.get_by_role('button', name='Reviews').click()
        await editor.get_by_role('button', name='Use addition · Pending Review').click()
        await expect(editor.get_by_text('Compare the sum with the original difference.')).to_be_visible()
        await expect(editor.get_by_role('button', name='Approve & Merge')).to_have_count(0)
        await editor.keyboard.press('Escape')
        await editor.locator('.modal-backdrop').click(position={'x': 4, 'y': 4})
        await expect(editor.get_by_role('dialog')).to_have_count(0)
        assert await editor.evaluate('document.body.style.overflow') != 'hidden'

        for page in (owner, peer, viewer):
            assert await page.locator('.CodeMirror').first.evaluate('(editor) => editor.CodeMirror.getValue()') == ORIGINAL
        assert await viewer.locator('.CodeMirror').first.evaluate('(editor) => editor.CodeMirror.getOption("readOnly")') == 'nocursor'

        await owner.get_by_role('button', name=re.compile(r'^Reviews')).click()
        await owner.get_by_role('button', name=re.compile(r'^Changes Requested')).click()
        await owner.get_by_role('button', name='Large diff fixture · Changes Requested').click()
        await expect(owner.get_by_text('Please add a test.')).to_be_visible()
        await expect(owner.get_by_text('Decision date')).to_be_visible()
        await expect(owner.locator('.review-diff tbody tr')).to_have_count(400)
        await owner.get_by_role('button', name='Show more lines').click()
        await expect(owner.locator('.review-diff tbody tr')).to_have_count(610)
        await owner.get_by_role('button', name='Back to reviews').click()
        await owner.get_by_role('button', name=re.compile(r'^Pending')).click()
        await owner.get_by_role('searchbox', name='Search reviews').fill('missing-review')
        await expect(owner.get_by_text('No reviews match your filters.')).to_be_visible()
        await owner.get_by_role('searchbox', name='Search reviews').fill('main.js')
        await owner.get_by_label('Sort by').select_option('oldest')
        await owner.get_by_role('button', name='Use addition · Pending Review').click()
        await expect(owner.get_by_text('Previous Code Output · FINISHED', exact=False)).to_be_visible()
        await expect(owner.get_by_text('Modified Code Output · FINISHED', exact=False)).to_be_visible()
        dialog = owner.get_by_role('dialog')
        await expect(dialog.locator('.review-output pre').get_by_text('5', exact=True)).to_be_visible()
        await expect(dialog.locator('.review-output pre').get_by_text('15', exact=True)).to_be_visible()
        screenshot_dir = os.environ.get('ROTSAC_REVIEW_SCREENSHOTS')
        for theme in ('light', 'dark'):
            colors = await dialog.evaluate('''(node, theme) => {
                document.body.classList.toggle('theme-dark', theme === 'dark');
                const palette = getComputedStyle(node);
                return [palette.backgroundColor, palette.color];
            }''', theme)
            assert colors == (['rgb(244, 247, 244)', 'rgb(32, 45, 38)'] if theme == 'light'
                              else ['rgb(24, 32, 28)', 'rgb(238, 245, 239)'])
            if screenshot_dir:
                await owner.screenshot(path=os.path.join(screenshot_dir, 'review-' + theme + '.png'))
        await owner.set_viewport_size({'width': 390, 'height': 844})
        await expect(dialog.locator('.review-diff-stacked')).to_be_visible()
        assert await dialog.locator('.review-output-grid').evaluate(
            "(node) => getComputedStyle(node).gridTemplateColumns.split(' ').length"
        ) == 1
        assert await dialog.evaluate('(node) => node.scrollWidth <= node.clientWidth')
        await owner.set_viewport_size({'width': 1280, 'height': 720})
        await owner.get_by_label('Review feedback / reason').fill('Keep this feedback')
        owner.once('dialog', lambda prompt: prompt.dismiss())
        await owner.keyboard.press('Escape')
        await expect(owner.get_by_label('Review feedback / reason')).to_have_value('Keep this feedback')
        await owner.get_by_label('Review feedback / reason').clear()
        await owner.get_by_role('button', name='Close Review contribution').click()
        await owner.get_by_role('button', name='Use addition · Pending Review').click()
        await expect(owner.get_by_text('Modified Code Output · FINISHED', exact=False)).to_be_visible()
        owner.once('dialog', lambda prompt: prompt.accept())
        await owner.get_by_role('button', name='Approve & Merge').click()
        await expect(owner.get_by_role('heading', name='Review requests')).to_be_visible()
        await peer.wait_for_function(
            '(code) => document.querySelector(".CodeMirror").CodeMirror.getValue() === code', arg=MODIFIED, timeout=10000
        )
        await owner.get_by_role('searchbox', name='Search reviews').clear()
        await owner.get_by_role('button', name=re.compile(r'^Approved')).click()
        await expect(owner.get_by_role('button', name='Use addition · Approved')).to_be_visible()
        await editor.get_by_role('button', name='Notifications (1)').click()
        await expect(editor.get_by_text('Browser review · approved')).to_be_visible()
        await editor.get_by_role('button', name='Mark as read').click()
        await expect(editor.get_by_text('No unread notifications.')).to_be_visible()
        await browser.close()
        print('PASS owner, two contributors and mobile viewer, Save and Ctrl+S open review, approved code changes only after merge')


if __name__ == '__main__':
    asyncio.run(main())
