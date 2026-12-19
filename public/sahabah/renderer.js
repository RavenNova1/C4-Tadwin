// renderer.js
// All the app's behaviour lives here: managing groups, running the quiz,
// and talking to main.js (via window.api) to load/save the JSON file.

(function () {
  'use strict';

  // ------------------------------------------------------------------
  // Small helpers
  // ------------------------------------------------------------------

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  function uid() {
    return 'g_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function normalizeArabic(str) {
    if (!str) return '';
    return str
      .toString()
      .trim()
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
      .replace(/\u0640/g, '')
      .replace(/[إأآا]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function formatTime(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const s = String(totalSec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function toast(message) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 2200);
  }

  // ------------------------------------------------------------------
  // State & Section Management
  // ------------------------------------------------------------------

  let currentSection = 'sahabah'; // 'sahabah' | 'tabiin'

  const sectionsData = {
    sahabah: { groups: [], stats: {} },
    tabiin: { groups: [], stats: {} },
  };

  // Currently active section state:
  let state = sectionsData.sahabah;

  let quiz = null;
  let editingGroupId = null;
  let studyModeIds = [];

  // ------------------------------------------------------------------
  // Parsing / serializing the "members" textarea
  // ------------------------------------------------------------------

  function parseMembersText(text) {
    const lines = text.split('\n');
    const members = [];
    const seenKeys = new Set();
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      if (line.startsWith('###')) {
        members.push({ type: 'divider', display: line.replace(/^#+/, '').trim() });
        continue;
      }

      const isFemale = line.endsWith('-');
      const cleanLine = isFemale ? line.slice(0, -1).trim() : line;
      const parts = cleanLine.split('|').map((s) => s.trim()).filter(Boolean);
      if (parts.length === 0) continue;
      
      const display = parts[0];
      const key = normalizeArabic(display);
      if (!key || seenKeys.has(key)) continue;
      
      seenKeys.add(key);
      members.push({ display, answers: parts.slice(), isFemale });
    }
    return members;
  }

  function membersToText(members) {
    return members.map((m) => {
      if (m.type === 'divider') return `### ${m.display}`;
      let line = m.answers && m.answers.length ? m.answers.join('|') : m.display;
      if (m.isFemale) line += '-';
      return line;
    }).join('\n');
  }

  // ------------------------------------------------------------------
  // Persistence
  // ------------------------------------------------------------------

  async function loadSectionData(section) {
    let groups = [];
    let stats = {};
    try {
      if (window.api && typeof window.api.loadData === 'function') {
        const data = await window.api.loadData(section);
        if (data && Array.isArray(data.groups) && data.groups.length > 0) {
          groups = data.groups;
          stats = data.stats || {};
        }
      }
    } catch (e) {}

    if ((!groups || groups.length === 0) && window.SEEDED_FALLBACK && window.SEEDED_FALLBACK[section]) {
      groups = window.SEEDED_FALLBACK[section].groups || [];
      stats = window.SEEDED_FALLBACK[section].stats || {};
    }

    sectionsData[section] = { groups, stats };
    return sectionsData[section];
  }

  async function loadState() {
    await Promise.all([
      loadSectionData('sahabah'),
      loadSectionData('tabiin'),
    ]);
    state = sectionsData[currentSection];
  }

  function persist() {
    sectionsData[currentSection] = state;
    window.api.saveData(currentSection, state);
  }

  function updateSectionUI() {
    const isTabiin = currentSection === 'tabiin';
    $('app-title').textContent = isTabiin ? 'حافظ التابعين' : 'حافظ الصحابة';
    document.title = isTabiin ? 'حافظ التابعين' : 'حافظ الصحابة';

    const emptySub = $('empty-sub-text');
    if (emptySub) {
      emptySub.textContent = isTabiin
        ? 'اضغط "مجموعة جديدة" لإضافة أول مجموعة، مثل "فقهاء المدينة السبعة" أو "أعلام التابعين".'
        : 'اضغط "مجموعة جديدة" لإضافة أول مجموعة، مثل "العشرة المبشرون بالجنة" أو "شهداء بدر".';
    }

    const quizInput = $('quiz-input');
    if (quizInput) {
      quizInput.placeholder = isTabiin ? 'اكتب اسم التابعي هنا...' : 'اكتب اسم الصحابي هنا...';
    }

    const modalHint = $('modal-members-hint');
    if (modalHint) {
      modalHint.innerHTML = isTabiin
        ? '• لإضافة إجابات بديلة استخدم الرمز | (مثال: سعيد بن المسيب|ابن المسيب)<br/>• لتمييز الإناث بدوائر وردية، أضف علامة - للسطر (مثال: حفصة بنت سيرين-)<br/>• لإضافة فاصل/قسم فرعي، ابدأ السطر بـ ### (مثال: ### فقهاء المدينة)'
        : '• لإضافة إجابات بديلة استخدم الرمز | (مثال: عمر بن الخطاب|الفاروق)<br/>• لتمييز الصحابيات بدوائر وردية، أضف علامة - للسطر (مثال: عائشة بنت أبي بكر-)<br/>• لإضافة فاصل/قسم فرعي، ابدأ السطر بـ ### (مثال: ### أبناء عقبة بن أبي معيط)';
    }

    const groupNameInput = $('input-group-name');
    if (groupNameInput) {
      groupNameInput.placeholder = isTabiin ? 'مثال: فقهاء المدينة السبعة' : 'مثال: شهداء بدر';
    }

    const membersInput = $('input-group-members');
    if (membersInput) {
      membersInput.placeholder = isTabiin
        ? 'سعيد بن المسيب\nعروة بن الزبير\n...'
        : 'عمر بن الخطاب\nأبو بكر الصديق\n...';
    }
  }

  async function switchSection(newSection) {
    if (newSection === currentSection) return;

    if (quiz && !quiz.finished) {
      const ok = await window.api.confirm(
        'مغادرة الاختبار الحالي؟',
        'سيتم إنهاء جلسة الاختبار الحالية عند الانتقال إلى القسم الآخر.'
      );
      if (!ok) return;
      endQuizSession();
    }

    currentSection = newSection;
    $('app').setAttribute('data-section', currentSection);

    document.querySelectorAll('.section-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.section === currentSection);
    });

    state = sectionsData[currentSection];
    updateSectionUI();

    renderManageView();
    renderQuizSetupChecklist();

    if ($('view-quiz-board').classList.contains('active')) {
      showView('quiz-setup');
    }
  }

  // ------------------------------------------------------------------
  // View switching
  // ------------------------------------------------------------------

  function showView(name) {
    const map = { manage: 'view-manage', 'quiz-setup': 'view-quiz-setup', 'quiz-board': 'view-quiz-board' };
    Object.values(map).forEach((id) => $(id).classList.remove('active'));
    $(map[name]).classList.add('active');

    const tabName = name === 'manage' ? 'manage' : 'quiz';
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
  }

  // ------------------------------------------------------------------
  // MANAGE VIEW
  // ------------------------------------------------------------------

  function sortGroups(groups, mode) {
    const sorted = groups.slice();
    if (mode === 'name') {
      sorted.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    } else if (mode === 'size-desc') {
      sorted.sort((a, b) => b.members.filter(m => m.type !== 'divider').length - a.members.filter(m => m.type !== 'divider').length);
    } else if (mode === 'size-asc') {
      sorted.sort((a, b) => a.members.filter(m => m.type !== 'divider').length - b.members.filter(m => m.type !== 'divider').length);
    } else {
      sorted.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }
    return sorted;
  }

  function renderManageView() {
    const grid = $('groups-grid');
    const query = normalizeArabic($('search-groups').value);
    const sortMode = $('sort-groups').value;
    const groups = sortGroups(
      state.groups.filter((g) => !query || normalizeArabic(g.name).includes(query)),
      sortMode
    );

    $('groups-empty').hidden = state.groups.length !== 0;

    if (state.groups.length === 0) {
      $('manage-stats').textContent = '';
    } else {
      const allIds = state.groups.map((g) => g.id);
      const totalUnique = buildRoster(allIds).size;
      $('manage-stats').textContent = `${state.groups.length} مجموعة • ${totalUnique} اسمًا فريدًا إجمالًا`;
    }

    grid.innerHTML = '';

    if (state.groups.length !== 0 && groups.length === 0) {
      const msg = document.createElement('p');
      msg.className = 'empty-sub';
      msg.style.gridColumn = '1 / -1';
      msg.textContent = 'لا توجد نتائج مطابقة للبحث.';
      grid.appendChild(msg);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const g of groups) {
      frag.appendChild(buildGroupCard(g));
    }
    grid.appendChild(frag);
  }

  function buildGroupCard(g) {
    const card = document.createElement('div');
    card.className = 'group-card';
    const realMembers = g.members.filter(m => m.type !== 'divider');
    const previewNames = realMembers.slice(0, 8).map((m) => m.display).join('، ');
    const preview = previewNames + (realMembers.length > 8 ? '…' : '');

    card.innerHTML = `
      <div class="group-card-header">
        <span class="group-name">${escapeHtml(g.name)}</span>
        <span class="group-count-badge">${realMembers.length} اسمًا</span>
      </div>
      <p class="group-preview">${escapeHtml(preview)}</p>
      <div class="group-card-actions">
        <button class="btn btn-ghost btn-small" data-action="edit" data-id="${g.id}" type="button">تعديل</button>
        <button class="btn btn-ghost btn-small" data-action="view" data-id="${g.id}" type="button">عرض</button>
        <button class="btn btn-ghost btn-small" data-action="export" data-id="${g.id}" type="button">تصدير</button>
        <button class="btn btn-ghost btn-small" data-action="duplicate" data-id="${g.id}" type="button">تكرار</button>
        <button class="btn btn-ghost btn-small btn-danger" data-action="delete" data-id="${g.id}" type="button">حذف</button>
      </div>
    `;
    return card;
  }

  async function deleteGroup(id) {
    const g = state.groups.find((x) => x.id === id);
    if (!g) return;
    const realCount = g.members.filter(m => m.type !== 'divider').length;
    const ok = await window.api.confirm(`حذف مجموعة "${g.name}"؟`, `سيتم حذف ${realCount} اسمًا من هذه المجموعة. لا يمكن التراجع عن هذا الإجراء.`);
    if (!ok) return;
    state.groups = state.groups.filter((x) => x.id !== id);
    if (state.stats) {
      for (const key of Object.keys(state.stats)) {
        if (key.split(',').includes(id)) delete state.stats[key];
      }
    }
    persist();
    renderManageView();
    renderQuizSetupChecklist();
    toast('تم حذف المجموعة');
  }

  function duplicateGroup(id) {
    const g = state.groups.find((x) => x.id === id);
    if (!g) return;
    let newName = `${g.name} (نسخة)`;
    let n = 2;
    while (state.groups.some((x) => normalizeArabic(x.name) === normalizeArabic(newName))) {
      newName = `${g.name} (نسخة ${n})`;
      n++;
    }
    const clone = {
      id: uid(),
      name: newName,
      members: g.members.map((m) => {
        if (m.type === 'divider') return { type: 'divider', display: m.display };
        return { display: m.display, answers: m.answers.slice(), isFemale: !!m.isFemale };
      }),
      createdAt: Date.now(),
    };
    state.groups.push(clone);
    persist();
    renderManageView();
    renderQuizSetupChecklist();
    toast('تم تكرار المجموعة');
  }

  async function exportGroup(id) {
    const g = state.groups.find((x) => x.id === id);
    if (!g) return;
    const ok = await window.api.exportGroup(g);
    if (ok) toast('تم تصدير المجموعة');
  }

  async function backupAllFlow() {
    const ok = await window.api.exportAllData(currentSection, state);
    if (ok) toast('تم إنشاء نسخة احتياطية كاملة');
  }

  async function restoreAllFlow() {
    const data = await window.api.importAllData();
    if (!data) return;
    const groups = Array.isArray(data.groups) ? data.groups : [];
    if (groups.length === 0) {
      toast('لم يتم العثور على مجموعات صالحة في هذا الملف');
      return;
    }
    const sectionLabel = currentSection === 'tabiin' ? 'التابعين' : 'الصحابة';
    const ok = await window.api.confirm(
      `استعادة نسخة احتياطية (${sectionLabel})؟`,
      `سيتم استبدال كل مجموعات ${sectionLabel} الحالية (${state.groups.length}) بـ ${groups.length} مجموعة من هذا الملف، وكذلك استبدال الإحصائيات المحفوظة. لا يمكن التراجع عن هذا.`
    );
    if (!ok) return;

    state = {
      groups: groups.map((rg) => {
        const members = (Array.isArray(rg.members) ? rg.members : [])
          .map((m) => {
            if (m && m.type === 'divider') return { type: 'divider', display: m.display };
            if (typeof m === 'string') return { display: m, answers: [m], isFemale: false };
            if (m && m.display) {
              const answers = Array.isArray(m.answers) && m.answers.length ? m.answers : [m.display];
              return { display: m.display, answers, isFemale: !!m.isFemale };
            }
            return null;
          })
          .filter(Boolean);
        return { id: rg.id || uid(), name: rg.name || 'مجموعة بلا اسم', members, createdAt: rg.createdAt || Date.now() };
      }),
      stats: data.stats && typeof data.stats === 'object' ? data.stats : {},
    };

    persist();
    renderManageView();
    renderQuizSetupChecklist();
    toast('تمت استعادة النسخة الاحتياطية بنجاح');
  }

  async function importGroupFlow() {
    const data = await window.api.importGroup();
    if (!data) return;

    const rawGroups = Array.isArray(data.groups) ? data.groups : [data];
    let importedCount = 0;

    for (const rg of rawGroups) {
      if (!rg || !rg.name || !Array.isArray(rg.members)) continue;
      const members = rg.members
        .map((m) => {
          if (m && m.type === 'divider') return { type: 'divider', display: m.display };
          if (typeof m === 'string') return { display: m, answers: [m], isFemale: false };
          if (m && m.display) {
            const answers = Array.isArray(m.answers) && m.answers.length ? m.answers : [m.display];
            return { display: m.display, answers, isFemale: !!m.isFemale };
          }
          return null;
        })
        .filter(Boolean);
      if (members.length === 0) continue;
      state.groups.push({ id: uid(), name: rg.name, members, createdAt: rg.createdAt || Date.now() });
      importedCount++;
    }

    if (importedCount > 0) {
      persist();
      renderManageView();
      renderQuizSetupChecklist();
      toast(`تم استيراد ${importedCount} مجموعة`);
    } else {
      toast('لم يتم العثور على مجموعات صالحة في هذا الملف');
    }
  }

  // ------------------------------------------------------------------
  // GROUP MODAL
  // ------------------------------------------------------------------

  function openGroupModal(groupId) {
    editingGroupId = groupId || null;
    $('modal-error').hidden = true;
    $('modal-error').textContent = '';

    if (groupId) {
      const g = state.groups.find((x) => x.id === groupId);
      $('modal-title').textContent = 'تعديل المجموعة';
      $('input-group-name').value = g.name;
      $('input-group-members').value = membersToText(g.members);
    } else {
      $('modal-title').textContent = 'مجموعة جديدة';
      $('input-group-name').value = '';
      $('input-group-members').value = '';
    }

    $('modal-overlay').hidden = false;
    $('input-group-name').focus();
  }

  function closeGroupModal() {
    $('modal-overlay').hidden = true;
    editingGroupId = null;
  }

  function showModalError(msg) {
    const el = $('modal-error');
    el.textContent = msg;
    el.hidden = false;
  }

  function findAliasCollision(members) {
    const seen = new Map();
    for (const m of members) {
      if (m.type === 'divider') continue;
      const answerList = m.answers && m.answers.length ? m.answers : [m.display];
      for (const a of answerList) {
        const ak = normalizeArabic(a);
        if (!ak) continue;
        const owner = seen.get(ak);
        if (owner && owner !== m.display) {
          return { text: a, owners: [owner, m.display] };
        }
        seen.set(ak, m.display);
      }
    }
    return null;
  }

  function saveGroupFromModal() {
    const name = $('input-group-name').value.trim();
    const membersText = $('input-group-members').value;

    if (!name) {
      showModalError('يرجى إدخال اسم المجموعة.');
      return;
    }

    const members = parseMembersText(membersText);
    const realCount = members.filter(m => m.type !== 'divider').length;
    if (realCount === 0) {
      showModalError('يرجى إدخال اسم واحد على الأقل (الفواصل وحدها لا تكفي).');
      return;
    }

    const nameKey = normalizeArabic(name);
    const dupGroup = state.groups.find((g) => normalizeArabic(g.name) === nameKey && g.id !== editingGroupId);
    if (dupGroup) {
      showModalError('توجد مجموعة أخرى بنفس الاسم بالفعل.');
      return;
    }

    if (editingGroupId) {
      const g = state.groups.find((x) => x.id === editingGroupId);
      g.name = name;
      g.members = members;
    } else {
      state.groups.push({ id: uid(), name, members, createdAt: Date.now() });
    }

    persist();
    closeGroupModal();
    renderManageView();
    renderQuizSetupChecklist();

    const collision = findAliasCollision(members);
    if (collision) {
      toast(`تنبيه: "${collision.text}" مستخدم لأكثر من شخص (${collision.owners.join(' و')}) — قد يسبب التباسًا عند الاختبار`);
    } else {
      toast('تم الحفظ');
    }
  }

  // ------------------------------------------------------------------
  // STUDY MODE
  // ------------------------------------------------------------------

  function openStudyModeForIds(ids) {
    if (!ids || ids.length === 0) return;
    studyModeIds = ids.slice();

    const content = $('study-content');
    content.innerHTML = '';

    const frag = document.createDocumentFragment();
    for (const gid of ids) {
      const group = state.groups.find((g) => g.id === gid);
      if (!group) continue;

      const block = document.createElement('div');
      block.className = 'study-group-block';
      const realCount = group.members.filter(m => m.type !== 'divider').length;

      let html = `<div class="study-group-title">${escapeHtml(group.name)} (${realCount})</div>`;
      html += `<div class="study-names">`;
      for (const m of group.members) {
        if (m.type === 'divider') {
          html += `</div><div class="quiz-group-divider" style="margin-top:10px;">${escapeHtml(m.display)}</div><div class="study-names">`;
        } else {
          html += `<span class="study-name-chip${m.isFemale ? ' female-chip' : ''}">${escapeHtml(m.display)}</span>`;
        }
      }
      html += `</div>`;
      block.innerHTML = html;
      frag.appendChild(block);
    }
    content.appendChild(frag);

    $('study-overlay').hidden = false;
  }

  function closeStudyMode() {
    $('study-overlay').hidden = true;
  }

  function copyStudyNamesToClipboard() {
    const names = [];
    for (const gid of studyModeIds) {
      const group = state.groups.find((g) => g.id === gid);
      if (!group) continue;
      names.push(`# ${group.name}`);
      group.members.forEach((m) => {
        if (m.type === 'divider') names.push(`### ${m.display}`);
        else names.push(m.display);
      });
      names.push('');
    }
    const text = names.join('\n').trim();
    if (!text) return;
    navigator.clipboard
      .writeText(text)
      .then(() => toast('تم نسخ الأسماء'))
      .catch(() => toast('تعذر نسخ الأسماء'));
  }

  // ------------------------------------------------------------------
  // QUIZ SETUP VIEW
  // ------------------------------------------------------------------

  function renderQuizSetupChecklist() {
    const list = $('quiz-group-checklist');
    const hasGroups = state.groups.length > 0;

    $('quiz-setup-empty').hidden = hasGroups;
    list.style.display = hasGroups ? '' : 'none';
    $('select-all-groups').closest('.select-all-row').style.display = hasGroups ? '' : 'none';
    $('search-quiz-groups').style.display = hasGroups ? '' : 'none';
    $('search-quiz-groups').value = '';

    list.innerHTML = '';
    $('select-all-groups').checked = false;

    if (!hasGroups) {
      $('btn-start-quiz').disabled = true;
      $('btn-study-mode').disabled = true;
      $('quiz-setup-total').textContent = '';
      $('quiz-setup-stats').textContent = '';
      return;
    }

    const frag = document.createDocumentFragment();
    for (const g of state.groups) {
      const label = document.createElement('label');
      label.dataset.name = normalizeArabic(g.name);
      const realCount = g.members.filter(m => m.type !== 'divider').length;
      label.innerHTML = `
        <span><input type="checkbox" class="quiz-group-check" value="${g.id}" /> ${escapeHtml(g.name)}</span>
        <span class="muted">${realCount} اسمًا</span>
      `;
      frag.appendChild(label);
    }
    list.appendChild(frag);

    updateQuizSetupSummary();
  }

  function filterQuizChecklist() {
    const query = normalizeArabic($('search-quiz-groups').value);
    $('quiz-group-checklist').querySelectorAll('label').forEach((label) => {
      const match = !query || (label.dataset.name || '').includes(query);
      label.style.display = match ? '' : 'none';
    });
  }

  function getSelectedGroupIds() {
    return Array.from(document.querySelectorAll('.quiz-group-check:checked')).map((cb) => cb.value);
  }

  function buildRoster(selectedGroupIds) {
    const map = new Map();
    for (const gid of selectedGroupIds) {
      const group = state.groups.find((g) => g.id === gid);
      if (!group) continue;
      for (const m of group.members) {
        if (m.type === 'divider') continue;
        
        const key = normalizeArabic(m.display);
        if (!key) continue;
        let entry = map.get(key);
        if (!entry) {
          entry = { key, display: m.display, answers: new Set(), answersLoose: new Set(), groupIds: new Set(), isFemale: !!m.isFemale };
          map.set(key, entry);
        } else if (m.isFemale) {
          entry.isFemale = true;
        }
        const answerList = m.answers && m.answers.length ? m.answers : [m.display];
        answerList.forEach((a) => {
          const ak = normalizeArabic(a);
          if (ak) {
            entry.answers.add(ak);
            entry.answersLoose.add(ak.replace(/\s+/g, ''));
          }
        });
        entry.groupIds.add(gid);
      }
    }
    return map;
  }

  function statsKeyFor(ids) {
    return ids.slice().sort().join(',');
  }

  function updateQuizSetupSummary() {
    const ids = getSelectedGroupIds();
    $('btn-start-quiz').disabled = ids.length === 0;
    $('btn-study-mode').disabled = ids.length === 0;
    if (ids.length === 0) {
      $('quiz-setup-total').textContent = '';
      $('quiz-setup-stats').textContent = '';
      return;
    }
    const roster = buildRoster(ids);
    $('quiz-setup-total').textContent = `محدد: ${ids.length} مجموعة • ${roster.size} اسمًا فريدًا`;

    const stat = state.stats && state.stats[statsKeyFor(ids)];
    if (!stat) {
      $('quiz-setup-stats').textContent = 'لم تُكمل هذا الاختيار من قبل بعد — أول مرة!';
    } else {
      const mistakesPart = typeof stat.fewestMistakes === 'number' ? ` — أقل عدد أخطاء: ${stat.fewestMistakes}` : '';
      $('quiz-setup-stats').textContent =
        `أفضل وقت لهذا الاختيار: ${formatTime(stat.bestTimeMs)}${mistakesPart} — عدد المحاولات الناجحة: ${stat.attempts}`;
    }
  }

  // ------------------------------------------------------------------
  // QUIZ BOARD
  // ------------------------------------------------------------------

  function levenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const dp = new Array(n + 1);
    for (let j = 0; j <= n; j++) dp[j] = j;
    for (let i = 1; i <= m; i++) {
      let prevDiag = dp[0];
      dp[0] = i;
      for (let j = 1; j <= n; j++) {
        const temp = dp[j];
        dp[j] = a[i - 1] === b[j - 1] ? prevDiag : 1 + Math.min(prevDiag, dp[j], dp[j - 1]);
        prevDiag = temp;
      }
    }
    return dp[n];
  }

  const GROUP_COLORS = [
    '#3d6b8c', '#8a4a6b', '#6b5a8c', '#6b5645', '#5b6b73', '#a05a8c',
    '#7a8c3f', '#4a5a2e', '#8c5a3d', '#3d7a7c', '#6b4a8c', '#8c7a3d',
  ];

  function colorForGroup(gid) {
    const idx = quiz.groupIds.indexOf(gid);
    return GROUP_COLORS[idx >= 0 ? idx % GROUP_COLORS.length : 0];
  }

  const ARABIC_LINK_PREFIXES = new Set(['عبد', 'أبو', 'أبي', 'أبا', 'أم', 'ابن', 'بن', 'ذو', 'ذات']);

  function findNearestUnfound(norm) {
    let best = null;
    let bestDist = Infinity;
    for (const entry of quiz.roster.values()) {
      if (quiz.found.has(entry.key)) continue;
      for (const ans of entry.answers) {
        if (Math.abs(ans.length - norm.length) > 6) continue;
        const d = levenshtein(norm, ans);
        if (d < bestDist) {
          bestDist = d;
          best = { entry, answerLength: ans.length };
        }
      }
    }
    if (!best) return null;
    const ratio = bestDist / Math.max(norm.length, best.answerLength, 1);
    return { entry: best.entry, distance: bestDist, ratio };
  }

  function statsKeyForQuiz() {
    return quiz.groupIds.slice().sort().join(',');
  }

  function recordCompletionStats(elapsedMs, mistakes) {
    if (!state.stats) state.stats = {};
    const key = statsKeyForQuiz();
    const prev = state.stats[key];
    const attempts = (prev ? prev.attempts : 0) + 1;
    const bestTimeMs = prev && typeof prev.bestTimeMs === 'number' ? Math.min(prev.bestTimeMs, elapsedMs) : elapsedMs;
    const fewestMistakes =
      prev && typeof prev.fewestMistakes === 'number' ? Math.min(prev.fewestMistakes, mistakes) : mistakes;
    state.stats[key] = { attempts, bestTimeMs, fewestMistakes, lastCompletedAt: Date.now() };
    persist();
  }

  function startQuiz(groupIds) {
    const roster = buildRoster(groupIds);
    quiz = {
      groupIds: groupIds.slice(),
      roster,
      found: new Set(),
      startTime: Date.now(),
      finished: false,
      gaveUp: false,
      timerInterval: null,
      pillIndex: new Map(),
      groupMeta: new Map(),
      streak: 0,
      bestStreak: 0,
      wrongCount: 0,
      lastWrongRatio: null,
      recentFinds: [],
    };

    renderQuizBoard();
    showView('quiz-board');

    $('quiz-input').disabled = false;
    $('quiz-input').value = '';
    $('quiz-form').querySelector('button[type="submit"]').disabled = false;
    $('btn-hint').disabled = false;
    $('btn-reveal').disabled = false;
    setFeedback('', '');
    updateMiniStats();
    renderRecentFinds();
    $('quiz-input').focus();

    updateTimerDisplay();
    quiz.timerInterval = setInterval(updateTimerDisplay, 1000);
  }

  function renderQuizBoard() {
    const grid = $('quiz-groups-grid');
    grid.innerHTML = '';
    grid.classList.remove('highlight-shared');
    quiz.pillIndex.clear();
    quiz.groupMeta.clear();

    const multiGroup = quiz.groupIds.length > 1;

    const legend = $('quiz-legend');
    legend.innerHTML = '';
    $('toggle-highlight-wrap').hidden = !multiGroup;
    $('toggle-highlight-shared').checked = false;

    if (multiGroup) {
      let totalShared = 0;
      const sharedPerGroup = new Map();
      for (const entry of quiz.roster.values()) {
        if (entry.groupIds.size > 1) {
          totalShared++;
          for (const gid of entry.groupIds) {
            sharedPerGroup.set(gid, (sharedPerGroup.get(gid) || 0) + 1);
          }
        }
      }
      const legendFrag = document.createDocumentFragment();
      for (const gid of quiz.groupIds) {
        const group = state.groups.find((g) => g.id === gid);
        if (!group) continue;
        const sharedHere = sharedPerGroup.get(gid) || 0;
        const chip = document.createElement('span');
        chip.className = 'legend-chip';
        chip.innerHTML = `<span class="legend-dot" style="background:${colorForGroup(gid)}"></span>${escapeHtml(group.name)}` +
          (sharedHere > 0 ? ` <span class="legend-chip-count">(${sharedHere} مشترك)</span>` : '');
        legendFrag.appendChild(chip);
      }
      if (totalShared > 0) {
        const shared = document.createElement('span');
        shared.className = 'legend-shared';
        shared.textContent = `🔗 ${totalShared} اسمًا مشتركًا بين مجموعتين أو أكثر`;
        legendFrag.appendChild(shared);
      }
      legend.appendChild(legendFrag);
    }

    const gridFrag = document.createDocumentFragment();

    for (const gid of quiz.groupIds) {
      const group = state.groups.find((g) => g.id === gid);
      if (!group) continue;

      const card = document.createElement('div');
      card.className = 'quiz-group-card';
      if (multiGroup) card.style.borderInlineStartColor = colorForGroup(gid);

      const realTotal = group.members.filter(m => m.type !== 'divider').length;

      card.innerHTML = `
        <div class="quiz-group-card-header">
          <span class="group-name">${escapeHtml(group.name)}</span>
          <span class="group-count-badge" data-count-badge>0 / ${realTotal}</span>
        </div>
        <div class="quiz-mini-track"><div class="quiz-mini-fill" data-fill></div></div>
        <div class="pills-wrap" data-pills></div>
      `;

      const pillsWrap = card.querySelector('[data-pills]');

      // نقسم المجموعة لـ "بلوكات" حسب الفواصل للتحكم في الترتيب
      const blocks = [];
      let currentBlock = { title: null, members: [] };
      blocks.push(currentBlock);

      for (const m of group.members) {
        if (m.type === 'divider') {
          currentBlock = { title: m.display, members: [] };
          blocks.push(currentBlock);
        } else {
          currentBlock.members.push(m);
        }
      }

      for (const block of blocks) {
        // ترتيب كل قسم بحيث تأتي الصحابيات (الإناث) في نهايته تلقائياً
        block.members.sort((a, b) => (a.isFemale ? 1 : 0) - (b.isFemale ? 1 : 0));

        if (block.title) {
          const div = document.createElement('div');
          div.className = 'quiz-group-divider';
          div.textContent = block.title;
          pillsWrap.appendChild(div);
        }

        for (const m of block.members) {
          const key = normalizeArabic(m.display);
          const entry = quiz.roster.get(key);
          if (!entry) continue;
          const isShared = !!(entry && entry.groupIds.size > 1);

          const wrap = document.createElement('div');
          wrap.className = 'pill-wrap';
          wrap.dataset.shared = isShared ? '1' : '0';

          if (multiGroup && isShared) {
            const dots = document.createElement('div');
            dots.className = 'pill-dots';
            const memberGroupNames = [];
            for (const memberGid of entry.groupIds) {
              const dot = document.createElement('span');
              dot.className = 'pill-dot';
              dot.style.background = colorForGroup(memberGid);
              dots.appendChild(dot);
              const g = state.groups.find((x) => x.id === memberGid);
              if (g) memberGroupNames.push(g.name);
            }
            if (entry.groupIds.size >= 3) {
              const countLabel = document.createElement('span');
              countLabel.className = 'pill-dots-count';
              countLabel.textContent = `×${entry.groupIds.size}`;
              dots.appendChild(countLabel);
            }
            dots.title = `مشترك بين: ${memberGroupNames.join('، ')}`;
            wrap.appendChild(dots);
          }

          const pill = document.createElement('span');
          pill.className = 'pill-placeholder' + (entry.isFemale ? ' female' : '');
          pill.textContent = '٭';
          pill.title = 'اضغط لتلميح عن هذا الاسم';
          pill.addEventListener('click', () => showPillHint(key));
          wrap.appendChild(pill);
          pillsWrap.appendChild(wrap);

          if (!quiz.pillIndex.has(key)) quiz.pillIndex.set(key, []);
          quiz.pillIndex.get(key).push({ el: pill, display: m.display, isFemale: entry.isFemale });
        }
      }

      quiz.groupMeta.set(gid, {
        total: realTotal,
        foundCount: 0,
        fillEl: card.querySelector('[data-fill]'),
        badgeEl: card.querySelector('[data-count-badge]'),
      });

      gridFrag.appendChild(card);
    }

    grid.appendChild(gridFrag);

    updateOverallProgress();
  }

  function renderRecentFinds() {
    const el = $('quiz-recent');
    if (!quiz.recentFinds.length) {
      el.innerHTML = '';
      return;
    }
    const label = document.createElement('span');
    label.className = 'quiz-recent-label';
    label.textContent = 'آخر الإجابات:';
    el.innerHTML = '';
    el.appendChild(label);

    for (const item of quiz.recentFinds) {
      const chip = document.createElement('span');
      chip.className = 'recent-chip';
      let dots = '';
      if (quiz.groupIds.length > 1) {
        dots = Array.from(item.groupIds).map((gid) => `<span class="recent-dot" style="background:${colorForGroup(gid)}"></span>`).join('');
      }
      chip.innerHTML = `${dots}${escapeHtml(item.display)}`;
      el.appendChild(chip);
    }
  }

  function updateMiniStats() {
    $('quiz-streak').textContent = `🔥 ${quiz.streak}`;
    $('quiz-wrong-count').textContent = `✗ ${quiz.wrongCount}`;
  }

  function setFeedback(type, text) {
    const el = $('quiz-feedback');
    el.textContent = text;
    el.className = 'quiz-feedback' + (type ? ' ' + type : '');
  }

  function shakeInput() {
    const el = $('quiz-input');
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
  }

  function revealPill(key, display, cls) {
    const list = quiz.pillIndex.get(key);
    if (!list) return;
    for (const item of list) {
      item.el.textContent = display;
      item.el.className = cls + (item.isFemale ? ' female' : '');
    }
  }

  function bumpGroupProgress(gid) {
    const meta = quiz.groupMeta.get(gid);
    if (!meta) return;
    meta.foundCount++;
    meta.badgeEl.textContent = `${meta.foundCount} / ${meta.total}`;
    meta.fillEl.style.width = `${Math.round((meta.foundCount / meta.total) * 100)}%`;
  }

  function updateOverallProgress() {
    const total = quiz.roster.size;
    const found = quiz.found.size;
    $('quiz-progress-text').textContent = `${found} / ${total}`;
    $('quiz-progress-fill').style.width = total ? `${Math.round((found / total) * 100)}%` : '0%';
  }

  function updateTimerDisplay() {
    if (!quiz) return;
    $('quiz-timer').textContent = formatTime(Date.now() - quiz.startTime);
  }

  function handleGuessSubmit(e) {
    e.preventDefault();
    if (!quiz || quiz.finished) return;

    const raw = $('quiz-input').value;
    const norm = normalizeArabic(raw);
    const normLoose = norm.replace(/\s+/g, '');
    $('quiz-input').value = '';
    $('quiz-input').focus();
    if (!norm) return;

    let matched = null;
    let matchedViaLoose = false;

    if (quiz.roster.has(norm)) {
      matched = quiz.roster.get(norm);
    }

    if (!matched) {
      for (const entry of quiz.roster.values()) {
        if (entry.answers.has(norm)) {
          matched = entry;
          break;
        }
      }
    }

    if (!matched && normLoose) {
      for (const entry of quiz.roster.values()) {
        if (entry.key.replace(/\s+/g, '') === normLoose) {
          matched = entry;
          matchedViaLoose = true;
          break;
        }
      }
    }
    if (!matched && normLoose) {
      for (const entry of quiz.roster.values()) {
        if (entry.answersLoose.has(normLoose)) {
          matched = entry;
          matchedViaLoose = true;
          break;
        }
      }
    }

    if (!matched) {
      quiz.streak = 0;
      quiz.wrongCount++;
      updateMiniStats();

      const near = findNearestUnfound(norm);
      let msg = `غير صحيح: "${raw.trim()}"`;
      if (near && near.distance > 0) {
        if (near.ratio <= 0.15) {
          msg = 'قريب جدًا 🔥 — تحقق من الإملاء وحاول مرة أخرى.';
        } else if (near.ratio <= 0.35) {
          msg = 'دافئ 🙂 — في الاتجاه الصحيح.';
          if (quiz.lastWrongRatio != null && near.ratio < quiz.lastWrongRatio - 0.03) {
            msg = 'دافئ، وأقرب من محاولتك السابقة! 🙂';
          }
        }
        quiz.lastWrongRatio = near.ratio;
      } else {
        quiz.lastWrongRatio = null;
      }
      setFeedback('wrong', msg);
      shakeInput();
      return;
    }

    if (quiz.found.has(matched.key)) {
      setFeedback('already', `تمت الإجابة عليه مسبقًا: ${matched.display}`);
      return;
    }

    quiz.found.add(matched.key);
    quiz.streak++;
    quiz.bestStreak = Math.max(quiz.bestStreak, quiz.streak);
    quiz.lastWrongRatio = null;
    updateMiniStats();

    setFeedback(
      'correct',
      matchedViaLoose
        ? `صحيح: ${matched.display} (تذكر: تُكتب بمسافة بين الكلمتين)`
        : `صحيح: ${matched.display}`
    );
    revealPill(matched.key, matched.display, 'pill-found');
    matched.groupIds.forEach((gid) => bumpGroupProgress(gid));
    updateOverallProgress();

    quiz.recentFinds.unshift({ display: matched.display, groupIds: Array.from(matched.groupIds) });
    quiz.recentFinds = quiz.recentFinds.slice(0, 6);
    renderRecentFinds();

    if (quiz.found.size === quiz.roster.size) {
      finishQuiz(false);
    }
  }

  function prefixHintText(entry) {
    const words = entry.display.split(' ').filter(Boolean);
    const hintWords = [words[0]];
    if (ARABIC_LINK_PREFIXES.has(words[0]) && words.length > 1) hintWords.push(words[1]);
    return hintWords.join(' ');
  }

  function showPillHint(key) {
    if (!quiz || quiz.finished) return;
    if (quiz.found.has(key)) return;
    const entry = quiz.roster.get(key);
    if (!entry) return;
    setFeedback('already', `تلميح لهذا الاسم: يبدأ بـ «${prefixHintText(entry)}»`);
  }

  function giveHint() {
    if (!quiz || quiz.finished) return;
    const remaining = [];
    for (const entry of quiz.roster.values()) {
      if (!quiz.found.has(entry.key)) remaining.push(entry);
    }
    if (remaining.length === 0) return;
    const pick = remaining[Math.floor(Math.random() * remaining.length)];
    const words = pick.display.split(' ').filter(Boolean);

    const hintTypes = ['prefix', 'length'];
    if (quiz.groupIds.length > 1) hintTypes.push('group');
    const type = hintTypes[Math.floor(Math.random() * hintTypes.length)];

    let text;
    if (type === 'length') {
      text = `تلميح: أحد الأسماء المتبقية يتكون من ${words.length} ${words.length === 1 ? 'كلمة' : 'كلمات'}`;
    } else if (type === 'group') {
      const gidList = Array.from(pick.groupIds);
      const gid = gidList[Math.floor(Math.random() * gidList.length)];
      const group = state.groups.find((g) => g.id === gid);
      text = group
        ? `تلميح: من ضمن أسماء مجموعة «${group.name}» هناك اسم لم تجده بعد`
        : `تلميح: أحد الأسماء المتبقية يبدأ بـ «${prefixHintText(pick)}»`;
    } else {
      text = `تلميح: أحد الأسماء المتبقية يبدأ بـ «${prefixHintText(pick)}»`;
    }
    setFeedback('already', text);
  }

  function finishQuiz(gaveUp) {
    if (!quiz || quiz.finished) return;
    quiz.finished = true;
    quiz.gaveUp = gaveUp;
    clearInterval(quiz.timerInterval);

    $('quiz-input').disabled = true;
    $('quiz-form').querySelector('button[type="submit"]').disabled = true;
    $('btn-hint').disabled = true;
    $('btn-reveal').disabled = true;

    const elapsedMs = Date.now() - quiz.startTime;
    const elapsed = formatTime(elapsedMs);

    if (gaveUp) {
      for (const [key, list] of quiz.pillIndex.entries()) {
        if (!quiz.found.has(key)) {
          for (const item of list) {
            item.el.textContent = item.display;
            item.el.className = 'pill-revealed' + (item.isFemale ? ' female' : '');
          }
        }
      }
      setFeedback(
        'already',
        `تم إظهار كل الأسماء. وجدت ${quiz.found.size} من ${quiz.roster.size} بنفسك خلال ${elapsed}. راجع اللوحة، ثم اضغط "رجوع" أو "إعادة البدء" عندما تنتهي.`
      );
      return;
    }

    recordCompletionStats(elapsedMs, quiz.wrongCount);
    $('completion-title').textContent = 'أحسنت! 🎉';
    $('completion-text').textContent =
      `أكملت ${quiz.roster.size} اسمًا في ${elapsed} — بعدد أخطاء: ${quiz.wrongCount} — أفضل سلسلة: ${quiz.bestStreak}`;
    setTimeout(() => {
      $('completion-overlay').hidden = false;
    }, 700);
  }

  function endQuizSession() {
    if (quiz && quiz.timerInterval) clearInterval(quiz.timerInterval);
    quiz = null;
  }

  // ------------------------------------------------------------------
  // Wiring everything up
  // ------------------------------------------------------------------

  function bindStaticEvents() {
    // Section switch (الصحابة / التابعين)
    document.querySelectorAll('.section-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchSection(btn.dataset.section);
      });
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        if (tab === 'manage') {
          showView('manage');
        } else if (quiz && !quiz.finished) {
          showView('quiz-board');
        } else {
          renderQuizSetupChecklist();
          showView('quiz-setup');
        }
      });
    });

    $('btn-new-group').addEventListener('click', () => openGroupModal(null));
    $('btn-import-group').addEventListener('click', importGroupFlow);
    $('btn-backup-all').addEventListener('click', backupAllFlow);
    $('btn-restore-all').addEventListener('click', restoreAllFlow);
    $('btn-open-folder').addEventListener('click', () => window.api.openDataFolder());
    $('search-groups').addEventListener('input', renderManageView);
    $('sort-groups').addEventListener('change', renderManageView);

    $('groups-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      if (action === 'edit') openGroupModal(id);
      else if (action === 'delete') deleteGroup(id);
      else if (action === 'export') exportGroup(id);
      else if (action === 'duplicate') duplicateGroup(id);
      else if (action === 'view') openStudyModeForIds([id]);
    });

    $('btn-modal-cancel').addEventListener('click', closeGroupModal);
    $('btn-modal-save').addEventListener('click', saveGroupFromModal);
    $('modal-overlay').addEventListener('click', (e) => {
      if (e.target === $('modal-overlay')) closeGroupModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('modal-overlay').hidden) closeGroupModal();
      else if (!$('study-overlay').hidden) closeStudyMode();
    });

    $('quiz-group-checklist').addEventListener('change', updateQuizSetupSummary);
    $('search-quiz-groups').addEventListener('input', filterQuizChecklist);
    $('select-all-groups').addEventListener('change', (e) => {
      document.querySelectorAll('.quiz-group-check').forEach((cb) => {
        const label = cb.closest('label');
        if (!label || label.style.display !== 'none') {
          cb.checked = e.target.checked;
        }
      });
      updateQuizSetupSummary();
    });
    $('btn-start-quiz').addEventListener('click', () => {
      const ids = getSelectedGroupIds();
      if (ids.length === 0) return;
      startQuiz(ids);
    });
    $('btn-study-mode').addEventListener('click', () => {
      const ids = getSelectedGroupIds();
      if (ids.length === 0) return;
      openStudyModeForIds(ids);
    });

    $('btn-study-close').addEventListener('click', closeStudyMode);
    $('btn-study-copy').addEventListener('click', copyStudyNamesToClipboard);
    $('btn-study-start-quiz').addEventListener('click', () => {
      const ids = studyModeIds.slice();
      closeStudyMode();
      if (ids.length) startQuiz(ids);
    });
    $('study-overlay').addEventListener('click', (e) => {
      if (e.target === $('study-overlay')) closeStudyMode();
    });

    $('quiz-form').addEventListener('submit', handleGuessSubmit);
    $('btn-hint').addEventListener('click', giveHint);
    $('toggle-highlight-shared').addEventListener('change', (e) => {
      $('quiz-groups-grid').classList.toggle('highlight-shared', e.target.checked);
    });

    $('btn-reveal').addEventListener('click', () => {
      if (!quiz || quiz.finished) return;
      finishQuiz(true);
    });

    const DENSITY_KEY = 'sahabah_quiz_compact_v1';
    const applyQuizDensity = (isCompact) => {
      const board = $('view-quiz-board');
      const btn = $('btn-toggle-density');
      if (board) board.classList.toggle('compact-mode', isCompact);
      if (btn) {
        btn.textContent = isCompact ? 'عرض عادي' : 'عرض مضغوط';
        btn.setAttribute('aria-pressed', isCompact ? 'true' : 'false');
      }
    };
    let quizCompact = true;
    try {
      const saved = window.localStorage.getItem(DENSITY_KEY);
      if (saved === '0' || saved === 'false') quizCompact = false;
    } catch (_) {}
    applyQuizDensity(quizCompact);
    if ($('btn-toggle-density')) {
      $('btn-toggle-density').addEventListener('click', () => {
        quizCompact = !quizCompact;
        applyQuizDensity(quizCompact);
        try { window.localStorage.setItem(DENSITY_KEY, quizCompact ? '1' : '0'); } catch (_) {}
      });
    }

    $('btn-restart-quiz').addEventListener('click', () => {
      if (!quiz) return;
      const ids = quiz.groupIds.slice();
      endQuizSession();
      startQuiz(ids);
    });

    $('btn-quiz-back').addEventListener('click', () => {
      endQuizSession();
      renderQuizSetupChecklist();
      showView('quiz-setup');
    });

    $('btn-completion-setup').addEventListener('click', () => {
      $('completion-overlay').hidden = true;
      endQuizSession();
      renderQuizSetupChecklist();
      showView('quiz-setup');
    });
    $('btn-completion-restart').addEventListener('click', () => {
      const ids = quiz.groupIds.slice();
      $('completion-overlay').hidden = true;
      endQuizSession();
      startQuiz(ids);
    });
  }

  // ------------------------------------------------------------------
  // Boot
  // ------------------------------------------------------------------

  async function init() {
    try { bindStaticEvents(); } catch (e) { console.error(e); }
    try { await loadState(); } catch (e) { console.error(e); }
    try { updateSectionUI(); } catch (e) { console.error(e); }
    try { renderManageView(); } catch (e) { console.error(e); }
    try { renderQuizSetupChecklist(); } catch (e) { console.error(e); }
    try { showView('manage'); } catch (e) { console.error(e); }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
