import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MARKDOWN_LINK_BUTTON_REGEX,
  buildLinkMentionAttrs,
  extractHtmlLinkMetadata,
  extractStandaloneUrl,
  isPublicPreviewUrl,
  normalizeSafeWebUrl,
  parseEmbedTarget,
  parseYouTubeTimestamp,
} from './embedHelpers';
import { masalaToMarkdown, masalaToPlainText, masalaToPrintableHtml } from './exporter';
import { hasMeaningfulToggleBody } from './toggleHelpers';

test('extractStandaloneUrl detects standalone URLs and rejects sentences or unsafe protocols', () => {
  assert.equal(
    extractStandaloneUrl('https://www.youtube.com/watch?v=Su0lctGY7UU'),
    'https://www.youtube.com/watch?v=Su0lctGY7UU'
  );
  assert.equal(
    extractStandaloneUrl('  www.shamela.ws/book/123  '),
    'https://www.shamela.ws/book/123'
  );
  assert.equal(extractStandaloneUrl('راجع هذا الرابط https://shamela.ws'), null);
  assert.equal(extractStandaloneUrl('javascript:alert(1)'), null);
  assert.equal(extractStandaloneUrl('not a url'), null);
});

test('parseYouTubeTimestamp parses numeric and h/m/s timestamps', () => {
  assert.equal(parseYouTubeTimestamp('90'), 90);
  assert.equal(parseYouTubeTimestamp('45s'), 45);
  assert.equal(parseYouTubeTimestamp('2m15s'), 135);
  assert.equal(parseYouTubeTimestamp('1h1m5s'), 3665);
  assert.equal(parseYouTubeTimestamp(null), 0);
});

test('parseEmbedTarget resolves YouTube watch, youtu.be, shorts, timestamps, and other providers', () => {
  const yt = parseEmbedTarget('https://www.youtube.com/watch?v=Su0lctGY7UU&t=1m30s');
  assert.equal(yt.provider, 'youtube');
  assert.equal(yt.kind, 'video');
  assert.equal(yt.videoId, 'Su0lctGY7UU');
  assert.equal(yt.startSeconds, 90);
  assert.equal(
    yt.embedUrl,
    'https://www.youtube-nocookie.com/embed/Su0lctGY7UU?rel=0&modestbranding=1&start=90'
  );
  assert.equal(yt.thumbnailUrl, 'https://i.ytimg.com/vi/Su0lctGY7UU/hqdefault.jpg');
  assert.equal(yt.embedActionLabelEn, 'Embed video');

  const shortYt = parseEmbedTarget('https://youtu.be/Su0lctGY7UU');
  assert.equal(shortYt.provider, 'youtube');
  assert.equal(shortYt.videoId, 'Su0lctGY7UU');

  const shorts = parseEmbedTarget('https://www.youtube.com/shorts/Su0lctGY7UU');
  assert.equal(shorts.provider, 'youtube');
  assert.equal(shorts.videoId, 'Su0lctGY7UU');

  const archive = parseEmbedTarget('https://archive.org/details/sahih-bukhari');
  assert.equal(archive.provider, 'archive');
  assert.equal(archive.embedUrl, 'https://archive.org/embed/sahih-bukhari');

  const web = parseEmbedTarget('https://shamela.ws/book/1234');
  assert.equal(web.provider, 'web');
  assert.equal(web.kind, 'web');
  assert.equal(web.hostname, 'shamela.ws');
});

test('isPublicPreviewUrl blocks localhost, private IPs, and non-http protocols', () => {
  assert.equal(isPublicPreviewUrl('https://www.youtube.com/watch?v=Su0lctGY7UU'), true);
  assert.equal(isPublicPreviewUrl('https://shamela.ws/book/1'), true);
  assert.equal(isPublicPreviewUrl('http://localhost:3000/api/health'), false);
  assert.equal(isPublicPreviewUrl('http://127.0.0.1/secret'), false);
  assert.equal(isPublicPreviewUrl('http://192.168.1.1/admin'), false);
  assert.equal(isPublicPreviewUrl('http://10.0.0.1/internal'), false);
  assert.equal(isPublicPreviewUrl('http://169.254.169.254/latest/meta-data'), false);
  assert.equal(isPublicPreviewUrl('file:///etc/passwd'), false);
});

test('extractHtmlLinkMetadata parses OpenGraph tags and relative images cleanly', () => {
  const html = `
    <html>
      <head>
        <title>Fallback Title</title>
        <meta property="og:title" content="شرح العقيدة &amp; التحقيق" />
        <meta property="og:description" content="مقال علمي موثق في أصول المسألة" />
        <meta property="og:image" content="/covers/book.jpg" />
        <meta property="og:site_name" content="المكتبة الشاملة" />
      </head>
    </html>
  `;
  const meta = extractHtmlLinkMetadata(html, 'https://shamela.ws/book/10');
  assert.equal(meta.title, 'شرح العقيدة & التحقيق');
  assert.equal(meta.description, 'مقال علمي موثق في أصول المسألة');
  assert.equal(meta.image, 'https://shamela.ws/covers/book.jpg');
  assert.equal(meta.siteName, 'المكتبة الشاملة');
});

test('embedBlock, bookmarkBlock, and linkMention serialize cleanly in exports and toggles', () => {
  const docContent = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'راجع ' },
          {
            type: 'linkMention',
            attrs: {
              url: 'https://www.youtube.com/watch?v=Su0lctGY7UU',
              title: 'محاضرة في أصول الفقه',
              provider: 'youtube',
            },
          },
        ],
      },
      {
        type: 'embedBlock',
        attrs: {
          url: 'https://www.youtube.com/watch?v=Su0lctGY7UU',
          embedUrl: 'https://www.youtube-nocookie.com/embed/Su0lctGY7UU',
          title: 'درس مرئي مضمّن',
          caption: 'المصدر: قناة الدروس العلمية',
        },
      },
      {
        type: 'bookmarkBlock',
        attrs: {
          url: 'https://shamela.ws/book/1234',
          title: 'المكتبة الشاملة — كتاب الأصول',
          description: 'طبعة محققة كاملة',
          caption: 'مرجع أساسي',
        },
      },
    ],
  };

  assert.equal(hasMeaningfulToggleBody([{ type: 'embedBlock', attrs: { url: 'https://youtu.be/abc12345678' } }]), true);
  assert.equal(hasMeaningfulToggleBody([{ type: 'bookmarkBlock', attrs: { url: 'https://shamela.ws' } }]), true);

  const mockMasala: any = {
    id: 'm_embed_test',
    title: 'مسألة التضمين',
    folderId: null,
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    content: docContent,
    plainText: '',
  };

  const md = masalaToMarkdown(mockMasala);
  assert.match(md, /\[محاضرة في أصول الفقه\]\(https:\/\/www\.youtube\.com\/watch\?v=Su0lctGY7UU\)/);
  assert.match(md, /درس مرئي مضمّن/);
  assert.match(md, /المكتبة الشاملة — كتاب الأصول/);

  const html = masalaToPrintableHtml(mockMasala);
  assert.match(html, /درس مرئي مضمّن/);
  assert.match(html, /المصدر: قناة الدروس العلمية/);
  assert.match(html, /طبعة محققة كاملة/);

  const plain = masalaToPlainText(mockMasala);
  assert.match(plain, /\[تضمين\] درس مرئي مضمّن/);
  assert.match(plain, /\[بطاقة مرجعية\] المكتبة الشاملة — كتاب الأصول/);
});

test('buildLinkMentionAttrs and MARKDOWN_LINK_BUTTON_REGEX convert inline links into compact buttons', () => {
  const custom = buildLinkMentionAttrs('https://www.ibenalnajaf.com/p/25_25.html', 'مقال ابن النجف');
  assert.ok(custom);
  assert.equal(custom.title, 'مقال ابن النجف');
  assert.equal(custom.customTitle, true);
  assert.equal(custom.provider, 'web');

  const autoShort = buildLinkMentionAttrs('www.shamela.ws/book/123', 'https://www.shamela.ws/book/123');
  assert.ok(autoShort);
  assert.equal(autoShort.url, 'https://www.shamela.ws/book/123');
  assert.equal(autoShort.customTitle, false);
  assert.ok(autoShort.title.length > 0 && !autoShort.title.startsWith('http'));

  assert.equal(normalizeSafeWebUrl('javascript:alert(1)'), null);

  const match = 'راجع [المرجع هنا](https://www.ibenalnajaf.com/p/25_25.html)'.match(
    MARKDOWN_LINK_BUTTON_REGEX
  );
  assert.ok(match);
  assert.equal(match[1], 'المرجع هنا');
  assert.equal(match[2], 'https://www.ibenalnajaf.com/p/25_25.html');
});
