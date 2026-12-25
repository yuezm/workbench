import assert from 'node:assert/strict'
import test from 'node:test'
import { markdownToHtml, renderInline, renderReport } from './report-html.mjs'

test('渲染报告核心块并保留可播放视频与相对资源', () => {
  const md = [
    '# Workbench · /verify 报告',
    '',
    '> **✅ 已验范围通过 · 48/48**  ',
    '> 产品缺陷 0  ',
    '>',
    '> `20261219-010502` · commit `c66dd777`',
    '',
    '| 功能域 | 结果 | 证据 |',
    '| --- | --- | --- |',
    '| 认证 | ✅ 14/14 | 截图 15 · 录屏 3 |',
    '',
    '- **用户路径**：`/login → 登录`，见 [ARIA](./a.aria.txt) 与 ![截图](./a.png)。',
    '',
    '<video controls preload="metadata" width="720" poster="./a.png">',
    '  <source src="./videos/auth.webm" type="video/webm">',
    '  当前预览器不支持内嵌视频，请<a href="./videos/auth.webm">打开录屏</a>。',
    '</video>',
    '',
    '<details>',
    '<summary><b>auth-01</b> · ✅ 通过 · HTTP 200</summary>',
    '',
    '- **预期 / 实际**：`&` 与 **粗体**。',
    '- **耗时**：12 ms。',
    '',
    '![auth-01 截图](./auth-01.png)',
    '',
    '[ARIA 快照](./auth-01.aria.txt)',
    '',
    '</details>',
  ].join('\n')
  const html = renderReport(md)
  assert.match(html, /<h1>Workbench · \/verify 报告<\/h1>/)
  assert.match(html, /<blockquote><p><strong>✅ 已验范围通过 · 48\/48<\/strong><br>\n产品缺陷 0<\/p><p><code>20261219-010502<\/code> · commit <code>c66dd777<\/code><\/p><\/blockquote>/)
  assert.match(html, /<th>功能域<\/th><th>结果<\/th><th>证据<\/th>/)
  assert.match(html, /<td>截图 15 · 录屏 3<\/td>/)
  assert.match(html, /<a href="\.\/a\.aria\.txt">ARIA<\/a>/)
  assert.match(html, /<img src="\.\/auth-01\.png" alt="auth-01 截图" loading="lazy">/)
  assert.match(html, /<video controls preload="metadata" width="720" poster="\.\/a\.png">\n  <source src="\.\/videos\/auth\.webm" type="video\/webm">/)
  assert.match(html, /当前预览器不支持内嵌视频，请<a href="\.\/videos\/auth\.webm">打开录屏<\/a>。/)
  assert.match(html, /<details>\n<summary><b>auth-01<\/b> · ✅ 通过 · HTTP 200<\/summary>/)
  assert.match(html, /<code>&amp;<\/code> 与 <strong>粗体<\/strong>/)
  assert.match(html, /<\/details>/)
  assert.match(html, /<style>/)
})

test('普通文本中的标签被转义，行内代码不被强调语法改写', () => {
  assert.equal(renderInline('`<tag>` 与 <b>x</b>，`a*b*c`'), '<code>&lt;tag&gt;</code> 与 &lt;b&gt;x&lt;/b&gt;，<code>a*b*c</code>')
  assert.equal(markdownToHtml('```js\nconst x = "<ok>"\n```'), '<pre><code class="language-js">const x = "&lt;ok&gt;"</code></pre>')
  assert.equal(markdownToHtml('1. **缺陷一**：说明\n   - 子项不丢'), '<ol><li><strong>缺陷一</strong>：说明</li></ol>\n<ul><li>子项不丢</li></ul>')
})
