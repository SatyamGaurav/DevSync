import asyncio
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


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'), args=['--no-sandbox']
        )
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
        await editor.get_by_label('Standard input', exact=True).fill('10\n5\n')
        await editor.get_by_role('button', name='Submit for Review', exact=True).click()
        await expect(editor.get_by_text('Contribution submitted for owner review.')).to_be_visible()

        await owner.get_by_role('button', name='Live Collaboration').click()
        await owner.get_by_role('button', name='View workspace').first.wait_for()
        await owner.locator('.review-actions').filter(has_text='editor_123456').get_by_role('button', name='View workspace').click()
        await expect(owner.get_by_role('heading', name='editor’s workspace')).to_be_visible()
        await expect(owner.get_by_role('dialog').locator('.CodeMirror-code')).to_contain_text(MODIFIED)
        await editor.evaluate("document.querySelector('.CodeMirror').CodeMirror.setSelection({line:0,ch:1},{line:0,ch:7})")
        await expect(owner.get_by_role('dialog').locator('.remote-caret-flag')).to_be_visible()
        await expect(owner.get_by_role('dialog').locator('.remote-selection')).to_be_visible()
        await owner.get_by_role('button', name='Close collaboration').click()

        for page in (owner, peer, viewer):
            assert await page.locator('.CodeMirror').first.evaluate('(editor) => editor.CodeMirror.getValue()') == ORIGINAL
        assert await viewer.locator('.CodeMirror').first.evaluate('(editor) => editor.CodeMirror.getOption("readOnly")') == 'nocursor'

        await owner.get_by_role('button', name=re.compile(r'^Reviews')).click()
        await owner.get_by_role('button', name='main.js · pending').click()
        await owner.get_by_role('button', name='Run Both', exact=True).click()
        await expect(owner.get_by_text('Original stdout · FINISHED', exact=False)).to_be_visible()
        await expect(owner.get_by_text('Modified stdout · FINISHED', exact=False)).to_be_visible()
        dialog = owner.get_by_role('dialog')
        await expect(dialog.get_by_text('5', exact=True)).to_be_visible()
        await expect(dialog.locator('code').get_by_text('15', exact=True)).to_be_visible()
        await expect(dialog.get_by_text('Saved runs')).to_be_visible()
        await owner.get_by_role('button', name='Approve & Merge').click()
        await expect(owner.get_by_role('heading', name='Review requests')).to_be_visible()
        await peer.wait_for_function(
            '(code) => document.querySelector(".CodeMirror").CodeMirror.getValue() === code', arg=MODIFIED, timeout=10000
        )
        await editor.get_by_role('button', name='Notifications (1)').click()
        await expect(editor.get_by_text('Browser review · approved')).to_be_visible()
        await editor.get_by_role('button', name='Mark as read').click()
        await expect(editor.get_by_text('No unread notifications.')).to_be_visible()
        await browser.close()
        print('PASS owner, two contributors and mobile viewer, Save and Ctrl+S open review, approved code changes only after merge')


if __name__ == '__main__':
    asyncio.run(main())
