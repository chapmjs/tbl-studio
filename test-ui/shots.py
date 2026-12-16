import sys, asyncio
from playwright.async_api import async_playwright
shots = [
  ('student-trat', 'a@byui.edu', 'trat', '#/a/a1', 1200),
  ('student-trat-all', 'a@byui.edu', 'trat', '#/a/a1', 1200),
  ('student-irat', 'd@byui.edu', 'irat', '#/a/a1', 900),
  ('student-ae', 'a@byui.edu', 'trat', '#/a/a2', 900),
  ('instr-assess', 'prof@byui.edu', 'trat', '#/i/a1', 1100),
  ('instr-roster', 'prof@byui.edu', 'trat', '#/c/c1', 900),
  ('projector', 'prof@byui.edu', 'trat', '#/project/a1', 800),
  ('student-mobile', 'a@byui.edu', 'trat', '#/a/a1', 0),
]
async def main():
  async with async_playwright() as p:
    b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
    for name, em, st, path, h in shots:
      mobile = name.endswith('mobile')
      pg = await b.new_page(viewport={'width': 390 if mobile else 1280, 'height': 844 if mobile else h})
      errs = []
      pg.on('pageerror', lambda e: errs.append(str(e)))
      pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
      await pg.goto('http://localhost:5199/')
      await pg.evaluate(f"localStorage.setItem('mockEmail','{em}'); localStorage.setItem('mockStatus','{st}')")
      await pg.goto('http://localhost:5199/' + path); await pg.reload(); await pg.wait_for_timeout(900)
      if name == 'student-trat': await pg.click('.qdot >> text=2'); await pg.wait_for_timeout(300)
      if name == 'student-trat-all': await pg.click('text=Show all'); await pg.wait_for_timeout(300)
      if name == 'instr-roster': await pg.click('text=Roster & teams'); await pg.wait_for_timeout(400)
      if name == 'instr-assess': await pg.click('.grid-tbl tbody tr >> nth=0'); await pg.wait_for_timeout(300)
      await pg.screenshot(path=f'/tmp/{name}.png', full_page=(h==0 or name in ('instr-assess','student-trat-all')))
      print(name, 'errors:', errs[:3])
    await b.close()
asyncio.run(main())
