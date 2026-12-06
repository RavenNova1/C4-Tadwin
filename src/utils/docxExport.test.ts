import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Packer } from 'docx';
import {
  buildMasalaDocxDocument,
  buildMultipleMasailDocxDocument,
} from './docxExport';
import {
  extractChapters,
  masalaToMarkdown,
  masalaToPlainText,
  masalaToPrintableHtml,
  masalaToJson,
  allMasailToCompendiumMarkdown,
  allMasailToCompendiumPlainText,
  allMasailToCompendiumJson,
} from './exporter';
import { Masala, Folder } from '../types';

const sampleMasala: Masala = {
  id: 'm_test_1',
  title: 'تحرير مسألة الإيمان وزيادته ونقصانه',
  folderId: 'f_aqeedah',
  tags: ['العقيدة', 'الإيمان'],
  createdAt: '2026-11-15T10:00:00.000Z',
  updatedAt: '2026-11-15T10:00:00.000Z',
  isFavorite: true,
  isArchived: false,
  isDeleted: false,
  plainText: 'مبحث في زيادة الإيمان ونقصانه عند أهل السنة.',
  content: {
    type: 'doc',
    content: [
      {
        type: 'heading',
        attrs: { level: 1 },
        content: [{ type: 'text', text: 'المبحث الأول: قول السلف في الإيمان' }],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'أجمع السلف الصالح على أن الإيمان قول وعمل، يزيد بالطاعة وينقص بالمعصية' },
          { type: 'footnote', attrs: { id: 'fn_1', note: 'انظر كتاب الإيمان لأبي عبيد القاسم بن سلام (ص 45).' } },
        ],
      },
      {
        type: 'scholarlyQuote',
        attrs: { source: 'درء تعارض العقل والنقل (4/ 146)' },
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'وأما الكلام في الجسم والجوهر ونفيهما أو إثباتهما فبدعة.' }],
          },
        ],
      },
      {
        type: 'callout',
        attrs: { type: 'benefit' },
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'فائدة جليلة في ضبط ألفاظ المتقدمين.' }],
          },
        ],
      },
      {
        type: 'toggle',
        attrs: { title: 'سلسلة الإسناد والشواهد', open: true },
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'حدثنا أبو كريب محمد بن العلاء قال حدثنا وكيع.' }],
          },
        ],
      },
    ],
  },
};

const sampleFolders: Folder[] = [
  { id: 'f_aqeedah', name: 'التوحيد والعقيدة', parentId: null, order: 0, createdAt: '2026-01-01' },
];

describe('docxExport & Markdown Toggle + TOC Teleportation', () => {
  it('extractChapters counts both headings and toggle names', () => {
    const chapters = extractChapters(sampleMasala.content);
    assert.equal(chapters.length, 2);
    assert.equal(chapters[0].title, 'المبحث الأول: قول السلف في الإيمان');
    assert.equal(chapters[0].kind, 'heading');
    assert.equal(chapters[1].title, 'سلسلة الإسناد والشواهد');
    assert.equal(chapters[1].kind, 'toggle');
  });

  it('masalaToMarkdown includes toggle names in clickable TOC and renders <details> + heading anchor in body', () => {
    const md = masalaToMarkdown(sampleMasala);
    assert.ok(md.includes('[▾ [قائمة مطوية] سلسلة الإسناد والشواهد](#ch_2)'));
    assert.ok(md.includes('<a id="ch_2"></a>'));
    assert.ok(md.includes('### ▾ سلسلة الإسناد والشواهد'));
    assert.ok(md.includes('<summary><b>📂 سلسلة الإسناد والشواهد</b></summary>'));
    assert.ok(md.includes('حدثنا أبو كريب محمد بن العلاء قال حدثنا وكيع.'));
  });

  it('allMasailToCompendiumMarkdown generates multi-Masala TOC with toggle teleport links', () => {
    const md = allMasailToCompendiumMarkdown([sampleMasala], sampleFolders);
    assert.ok(md.includes('[▾ [قائمة مطوية] سلسلة الإسناد والشواهد](#m1_ch_2)'));
    assert.ok(md.includes('<a id="m1_ch_2"></a>'));
  });

  it('generates a valid non-empty .docx ZIP buffer for a single Masala with toggle TOC bookmarks and rich formatting', async () => {
    const doc = buildMasalaDocxDocument(sampleMasala, 'Amiri');
    const buffer = await Packer.toBuffer(doc);
    assert.ok(buffer.byteLength > 2500, `Expected DOCX buffer > 2500 bytes, got ${buffer.byteLength}`);
    assert.equal(buffer[0], 0x50);
    assert.equal(buffer[1], 0x4b);
  });

  it('generates a valid .docx buffer for multiple selected Masail (2 Masail compendium)', async () => {
    const secondMasala: Masala = {
      ...sampleMasala,
      id: 'm_test_2',
      title: 'المسألة الثانية: توبة ابن عقيل',
    };
    const doc = buildMultipleMasailDocxDocument([sampleMasala, secondMasala], sampleFolders, 'Amiri');
    const buffer = await Packer.toBuffer(doc);
    assert.ok(buffer.byteLength > 3000);
    assert.equal(buffer[0], 0x50);
    assert.equal(buffer[1], 0x4b);
  });

  it('normalizes cross-PC backup ZIP entry paths identically across universal and vault archives', async () => {
    const { normalizeBackupEntryPath, parseSavedDataBundleText } = await import('../../vaultStorage');

    assert.equal(normalizeBackupEntryPath('Masail/mas_1.json'), 'Masail/mas_1.json');
    assert.equal(normalizeBackupEntryPath('AlJami_Vault/Masail/mas_1.json'), 'Masail/mas_1.json');
    assert.equal(
      normalizeBackupEntryPath('my_pc_backup\\AlJami_Vault\\Folders\\folder_tree.json'),
      'Folders/folder_tree.json'
    );
    assert.equal(
      normalizeBackupEntryPath('AlJami_Vault/Sahabah/sahabah_data.json'),
      'Sahabah/sahabah_data.json'
    );
    assert.equal(
      normalizeBackupEntryPath('AlJami_Vault/Sahabah/tabiin_data.json'),
      'Sahabah/tabiin_data.json'
    );
    assert.equal(
      normalizeBackupEntryPath('BookMark/my_bookmarks.json'),
      'Bookmarks/my_bookmarks.json'
    );
    assert.equal(
      normalizeBackupEntryPath('AlJami_Vault/Attachments/img_123.png'),
      'Attachments/img_123.png'
    );
    assert.equal(normalizeBackupEntryPath('AlJami_Vault/settings.json'), 'settings.json');
    // Must skip recursive Backups/ entries
    assert.equal(normalizeBackupEntryPath('AlJami_Vault/Backups/backup_old.zip'), null);

    const sampleBundle = [
      '================================================================================',
      'FILE: settings.json',
      'TARGET_PATH: C:\\Users\\example\\Desktop\\AlJami_Vault\\settings.json',
      '================================================================================',
      JSON.stringify({ fontFamily: 'Amiri', editorMaxWidth: 960 }),
      '================================================================================',
      'FILE: Folders/folder_tree.json',
      'TARGET_PATH: C:\\Users\\example\\Desktop\\AlJami_Vault\\Folders\\folder_tree.json',
      '================================================================================',
      JSON.stringify(sampleFolders),
      '================================================================================',
      'FILE: Masail/m_test_1.json',
      'TARGET_PATH: C:\\Users\\example\\Desktop\\AlJami_Vault\\Masail\\m_test_1.json',
      '================================================================================',
      JSON.stringify(sampleMasala),
    ].join('\n');

    const parsed = parseSavedDataBundleText(sampleBundle);
    assert.ok(parsed);
    assert.equal(parsed?.masail.length, 1);
    assert.equal(parsed?.masail[0].title, sampleMasala.title);
    assert.equal(parsed?.folders.length, 1);
    assert.equal(parsed?.settings?.editorMaxWidth, 960);
  });

  it('masalaToPrintableHtml renders inline-block aligned pdf-badge for toggles, tags, and footnotes plus pdf-highlight for marks', () => {
    const html = masalaToPrintableHtml({
      ...sampleMasala,
      content: {
        type: 'doc',
        content: [
          ...(sampleMasala.content?.content || []),
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'نص مظلل مهم',
                marks: [{ type: 'highlight', attrs: { color: '#fef08a' } }],
              },
            ],
          },
        ],
      },
    });
    assert.ok(html.includes('class="footnote-ref pdf-badge"'));
    assert.ok(html.includes('class="pdf-highlight"'));
    assert.ok(html.includes('display: inline-block; line-height: 1.35; vertical-align: middle;'));
    assert.ok(html.includes('id="btn-copy-article-text"'));
    assert.ok(html.includes('id="reader-resume-pill"'));
    assert.ok(html.includes('aljami_html_reader_doc_'));
  });

  it('upgrades Markdown, Plain Text, JSON v2.0, and native Word Table + Task DOCX export', async () => {
    const richMasala: Masala = {
      ...sampleMasala,
      id: 'm_rich_table_1',
      title: 'مقارنة المذاهب في مسألة الجدول',
      content: {
        type: 'doc',
        content: [
          ...(sampleMasala.content?.content || []),
          {
            type: 'orderedList',
            content: [
              { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'القول الأول' }] }] },
              { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'القول الثاني' }] }] },
            ],
          },
          {
            type: 'taskList',
            content: [
              { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'مراجعة الإسناد' }] }] },
              { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'تخريج الشواهد' }] }] },
            ],
          },
          {
            type: 'table',
            content: [
              {
                type: 'tableRow',
                content: [
                  { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'المذهب' }] }] },
                  { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'الحكم' }] }] },
                ],
              },
              {
                type: 'tableRow',
                content: [
                  { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'الحنابلة' }] }] },
                  { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'مستحب' }] }] },
                ],
              },
            ],
          },
        ],
      },
    };

    // 1. Markdown upgrades (frontmatter + numbered lists + GFM table separator + Obsidian callout)
    const md = masalaToMarkdown(richMasala, { folderName: 'التوحيد والعقيدة' });
    assert.ok(md.startsWith('---\n'));
    assert.ok(md.includes('folder: "التوحيد والعقيدة"'));
    assert.ok(md.includes('1. القول الأول'));
    assert.ok(md.includes('2. القول الثاني'));
    assert.ok(md.includes('- [x] مراجعة الإسناد'));
    assert.ok(md.includes('| المذهب | الحكم |'));
    assert.ok(md.includes('| --- | --- |'));
    assert.ok(md.includes('| الحنابلة | مستحب |'));
    assert.ok(md.includes('> [!tip] 💡 فائدة نفيسة'));

    // 2. Plain Text upgrades (tables + ordered numbers + tasks + compendium TOC)
    const txt = masalaToPlainText(richMasala, { folderName: 'التوحيد والعقيدة' });
    assert.ok(txt.includes('1. القول الأول'));
    assert.ok(txt.includes('[☑] مراجعة الإسناد'));
    assert.ok(txt.includes('[☐] تخريج الشواهد'));
    assert.ok(txt.includes('المذهب') && txt.includes('الحنابلة') && txt.includes('مستحب'));

    const txtCompendium = allMasailToCompendiumPlainText([richMasala, sampleMasala], sampleFolders);
    assert.ok(txtCompendium.includes('فهرس المسائل المختارة:'));
    assert.ok(txtCompendium.includes('مقارنة المذاهب في مسألة الجدول'));

    // 3. JSON v2.0 upgrades (single + compendium analytics)
    const singleJson = JSON.parse(masalaToJson(richMasala, 'التوحيد والعقيدة'));
    assert.equal(singleJson.version, '2.0');
    assert.equal(singleJson.folderName, 'التوحيد والعقيدة');
    assert.ok(singleJson.stats.wordCount > 0);

    const bulkJson = JSON.parse(allMasailToCompendiumJson([richMasala], sampleFolders, {}));
    assert.equal(bulkJson.version, '2.0');
    assert.ok(bulkJson.stats.totalWords > 0);
    assert.equal(bulkJson.stats.folderBreakdown['التوحيد والعقيدة'], 1);

    // 4. Native DOCX Table + Task Strikethrough + Header/Footer generation
    const docxDoc = buildMasalaDocxDocument(richMasala, 'Amiri');
    const docxBuffer = await Packer.toBuffer(docxDoc);
    assert.ok(docxBuffer.byteLength > 3500, `Expected DOCX with table > 3500 bytes, got ${docxBuffer.byteLength}`);
    assert.equal(docxBuffer[0], 0x50);
    assert.equal(docxBuffer[1], 0x4b);
  });

  it('exports superBold mark across HTML, Markdown, and DOCX cleanly and groups consecutive blocks', async () => {
    const sbMasala: Masala = {
      ...sampleMasala,
      id: 'm_super_bold',
      title: 'تجربة العريض البارز',
      plainText: 'قول محرر بارز\nسطر ثان متصل',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'قول محرر بارز',
                marks: [{ type: 'superBold' }],
              },
            ],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'سطر ثان متصل',
                marks: [{ type: 'superBold' }],
              },
            ],
          },
        ],
      },
    };

    const html = masalaToPrintableHtml(sbMasala, 'Amiri');
    assert.equal((html.match(/data-super-bold-group="true"/g) || []).length, 1);
    assert.ok(html.includes('data-super-bold="true"'));
    assert.ok(html.includes('super-bold-mark'));
    assert.ok(html.includes('قول محرر بارز'));
    assert.ok(html.includes('سطر ثان متصل'));

    const md = masalaToMarkdown(sbMasala);
    assert.ok(md.includes('**قول محرر بارز**'));

    const doc = buildMasalaDocxDocument(sbMasala, 'Amiri');
    const buf = await Packer.toBuffer(doc);
    assert.ok(buf.byteLength > 2000);
  });
});

