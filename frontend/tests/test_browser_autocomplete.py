import asyncio
import os
from pathlib import Path
from playwright.async_api import async_playwright
BASE=Path(__file__).resolve().parents[1] / 'public'
async def main():
  async with async_playwright() as p:
    browser=await p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    page=await browser.new_page(viewport={'width':1100,'height':700})
    errs=[];page.on('pageerror',lambda e: errs.append(str(e)))
    await page.set_content('<html><head><style>.CodeMirror {height:300px;width:900px}</style></head><body><textarea id="code"></textarea></body></html>')
    await page.add_style_tag(content=(BASE/'vendor/codemirror/lib/codemirror.css').read_text())
    await page.add_style_tag(content=(BASE/'workspace.css').read_text())
    for f in ['vendor/codemirror/lib/codemirror.js','vendor/codemirror/mode/python/python.js','autocomplete.js']:
      await page.add_script_tag(content=(BASE/f).read_text())
    await page.evaluate("window.editor=CodeMirror.fromTextArea(document.getElementById('code'),{mode:'python'}); RotSacAutocomplete.attach(editor,()=> 'main.py')")
    await page.evaluate("editor.setValue(''); editor.focus(); editor.setCursor(0,0)")
    await page.keyboard.type('p')
    await page.wait_for_selector('.rotsac-completion-item',timeout=1000)
    labels=await page.locator('.rotsac-completion-item .suggestion-word').all_text_contents()
    print('SUGGESTIONS:',labels)
    assert 'print()' in labels
    idx=labels.index('print()')
    await page.locator('.rotsac-completion-item').nth(idx).click(force=True)
    print('RESULT:',await page.evaluate('editor.getValue()'))
    assert await page.evaluate('editor.getValue()') == 'print()'
    assert not errs,errs
    print('PASS — AUTOCOMPLETE BROWSER TEST')
    await browser.close()
if __name__=='__main__':asyncio.run(main())
