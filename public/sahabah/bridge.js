(function () {
  'use strict';

  let memCache = { sahabah: null, tabiin: null };

  function normalizeSection(section) {
    return section === 'tabiin' ? 'tabiin' : 'sahabah';
  }

  function safeGet(key) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const val = window.localStorage.getItem(key);
        if (val) return JSON.parse(val);
      }
    } catch (e) {}
    return null;
  }

  function safeSet(key, val) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, JSON.stringify(val));
      }
    } catch (e) {}
  }

  function showInlineToast(message) {
    try {
      const el = document.createElement('div');
      el.className = 'toast';
      el.textContent = message;
      document.body.appendChild(el);
      requestAnimationFrame(function () {
        el.classList.add('show');
      });
      setTimeout(function () {
        el.classList.remove('show');
        setTimeout(function () {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 300);
      }, 2800);
    } catch (e) {}
  }

  window.api = {
    loadData: async function (section) {
      const sec = normalizeSection(section);
      if (memCache[sec] && Array.isArray(memCache[sec].groups) && memCache[sec].groups.length > 0) {
        return memCache[sec];
      }
      // Always prefer authoritative SQLite DB over local/static caches so vault switches & restores sync cleanly
      try {
        const apiRes = await fetch('/api/sahabah/data?section=' + encodeURIComponent(sec), { cache: 'no-store' });
        if (apiRes.ok) {
          const apiData = await apiRes.json();
          if (apiData && Array.isArray(apiData.groups)) {
            memCache[sec] = apiData;
            safeSet('aljami_sahabah_' + sec, apiData);
            return apiData;
          }
        }
      } catch (e) {}
      const cached = safeGet('aljami_sahabah_' + sec);
      if (cached && Array.isArray(cached.groups) && cached.groups.length > 0) {
        memCache[sec] = cached;
        return cached;
      }
      try {
        const res = await fetch(sec + '_data.json');
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.groups) && data.groups.length > 0) {
            memCache[sec] = data;
            safeSet('aljami_sahabah_' + sec, data);
            return data;
          }
        }
      } catch (e) {}
      return { groups: [], stats: {} };
    },

    saveData: async function (section, data) {
      const sec = normalizeSection(section);
      memCache[sec] = data;
      safeSet('aljami_sahabah_' + sec, data);
      try {
        const res = await fetch('/api/sahabah/data?section=' + encodeURIComponent(sec), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (!res || !res.ok) {
          return { success: false, offline: true };
        }
        return { success: true };
      } catch (e) {
        return { success: false, offline: true };
      }
    },

    confirm: async function (message, detail) {
      return window.confirm(message + (detail ? '\n\n' + detail : ''));
    },

    openDataFolder: async function () {
      showInlineToast('مجلد الحفظ: %USERPROFILE%\\Desktop\\AlJami_Vault\\Sahabah');
      return true;
    },

    getDataPath: async function (section) {
      return '%USERPROFILE%\\Desktop\\AlJami_Vault\\Sahabah\\' + normalizeSection(section) + '_data.json';
    },

    exportGroup: async function (group) {
      const blob = new Blob([JSON.stringify(group, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = (group.name || 'group') + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      return true;
    },

    importGroup: async function () {
      return new Promise(function (resolve) {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = '.json';
        inp.onchange = async function (e) {
          const file = e.target.files && e.target.files[0];
          if (!file) return resolve(null);
          try {
            resolve(JSON.parse(await file.text()));
          } catch (err) {
            resolve(null);
          }
        };
        inp.click();
      });
    },

    exportAllData: async function (section, data) {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = normalizeSection(section) + '_data.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      return true;
    },

    importAllData: async function () {
      return new Promise(function (resolve) {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = '.json';
        inp.onchange = async function (e) {
          const file = e.target.files && e.target.files[0];
          if (!file) return resolve(null);
          try {
            resolve(JSON.parse(await file.text()));
          } catch (err) {
            resolve(null);
          }
        };
        inp.click();
      });
    }
  };
})();
