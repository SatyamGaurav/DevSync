import asyncio
import os

from playwright.async_api import async_playwright


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        try:
            page = await browser.new_page()
            await page.goto(os.environ.get('ROTSAC_TEST_FRONTEND', 'http://localhost:5173'))
            for language, source, expected in [
                ('python', 'import sys; print(repr(sys.stdin.read()))', repr('10 20\n\nlast')),
                ('javascript', 'console.log(await input(), await input(), await input(), await input())', '10 20  last null'),
            ]:
                result = await page.evaluate("""async ([language, code]) => {
                    const {runInBrowser} = await import('/src/runner/browserRunner.js');
                    return new Promise(resolve => {
                        let output = [];
                        const stop = runInBrowser({language, code, stdin: '10 20\\n\\nlast'}, event => {
                            if (event.kind === 'stdout') output.push(event.text);
                            if (event.kind === 'done' || event.kind === 'error') {
                                stop();
                                resolve({event, output});
                            }
                        });
                    });
                }""", [language, source])
                assert result['event']['kind'] == 'done', result
                assert result['output'] == [expected], result
                print(f'PASS {language} multiline input and EOF')
        finally:
            await browser.close()


if __name__ == '__main__':
    asyncio.run(main())
