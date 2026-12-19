import test from 'node:test';
import assert from 'node:assert/strict';
import { hasMarkdownSyntax, markdownToHtml } from './markdownHelpers';

test('hasMarkdownSyntax distinguishes real markdown from plain Arabic prose', () => {
  assert.equal(hasMarkdownSyntax('بسم الله الرحمن الرحيم والحمد لله رب العالمين'), false);
  assert.equal(hasMarkdownSyntax('# عنوان المبحث\n**مهم**'), true);
  assert.equal(hasMarkdownSyntax('- العنصر الأول\n- العنصر الثاني'), true);
  assert.equal(hasMarkdownSyntax('[انظر هنا](https://example.com/path?a=1&b=2)'), true);
});

test('markdownToHtml converts headings, bold, code, lists, tables, and safe links without XSS', () => {
  const input = [
    '## العنوان الرئيسي',
    '',
    'نص فيه **خط عريض** و*مائل* و`كود` و[رابط](https://example.com?x=1&y=2).',
    '<script>alert(1)</script>',
    '',
    '- بند ١',
    '- بند ٢',
    '',
    '| العمود الأول | العمود الثاني |',
    '| --- | --- |',
    '| قيمة أ | قيمة ب |',
  ].join('\n');

  const html = markdownToHtml(input);
  assert.match(html, /<h2>العنوان الرئيسي<\/h2>/);
  assert.match(html, /<strong>خط عريض<\/strong>/);
  assert.match(html, /<em>مائل<\/em>/);
  assert.match(html, /<code>كود<\/code>/);
  assert.match(html, /<a href="https:\/\/example\.com\?x=1&amp;y=2"[^>]*>رابط<\/a>/);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /<ul><li><p>بند ١<\/p><\/li><li><p>بند ٢<\/p><\/li><\/ul>/);
  assert.match(html, /<table><thead><tr><th>العمود الأول<\/th><th>العمود الثاني<\/th><\/tr><\/thead>/);
});
