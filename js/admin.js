// Job Builder (admin.html). Moved out of the page so the Content-Security-Policy can block inline scripts.
  (function () {
    var jobs = [];
    var editingId = null;
    var $ = function (id) { return document.getElementById(id); };
    function slug(s) { return String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function today() { var d = new Date(); return d.toISOString().slice(0, 10); }
    function daysAgo(iso){ var d=new Date(iso); return Math.floor((Date.now()-d.getTime())/86400000); }
    function postedLabel(iso){ if(!iso)return''; var n=daysAgo(iso); if(n<=0)return'Today'; if(n===1)return'1 day ago'; if(n<30)return n+' days ago'; if(n<60)return'1 month ago'; return Math.floor(n/30)+' months ago'; }

    $('f-posted').value = today();

    // Load current jobs from jobs.json
    fetch('jobs.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (data) { jobs = Array.isArray(data) ? data : []; renderAll(); })
      .catch(function () { renderAll(); /* start empty if it can't load (e.g. opened as a local file) */ });

    function readForm() {
      var title = $('f-title').value.trim();
      if (!title) { alert('Please enter a job title.'); return null; }
      var skills = $('f-skills').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      return {
        id: editingId || slug(title),
        title: title,
        type: $('f-type').value,
        mode: $('f-mode').value,
        location: $('f-location').value.trim(),
        level: $('f-level').value.trim(),
        visa: $('f-visa').value.trim(),
        interview: $('f-interview').value.trim(),
        posted: $('f-posted').value || today(),
        summary: $('f-summary').value.trim(),
        description: $('f-description').value.trim(),
        skills: skills
      };
    }

    function clearForm() {
      editingId = null;
      ['f-title', 'f-level', 'f-visa', 'f-interview', 'f-summary', 'f-description', 'f-skills'].forEach(function (id) { $(id).value = ''; });
      $('f-location').value = 'Ashburn, VA'; $('f-type').value = 'Full-time'; $('f-mode').value = 'Hybrid'; $('f-posted').value = today();
      $('form-title').textContent = 'Add a job'; $('save-btn').textContent = 'Add job';
      previewFromForm();
    }

    function saveJob() {
      var job = readForm(); if (!job) return;
      var idx = jobs.findIndex(function (j) { return j.id === job.id; });
      if (idx >= 0) jobs[idx] = job; else jobs.push(job);
      flash('flash'); clearForm(); renderAll();
    }

    function editJob(id) {
      var j = jobs.filter(function (x) { return x.id === id; })[0]; if (!j) return;
      editingId = j.id;
      $('f-title').value = j.title || ''; $('f-type').value = j.type || 'Full-time'; $('f-mode').value = j.mode || 'Hybrid';
      $('f-location').value = j.location || ''; $('f-level').value = j.level || ''; $('f-visa').value = j.visa || '';
      $('f-interview').value = j.interview || ''; $('f-posted').value = j.posted || today();
      $('f-summary').value = j.summary || ''; $('f-description').value = j.description || ''; $('f-skills').value = (j.skills || []).join(', ');
      $('form-title').textContent = 'Edit job'; $('save-btn').textContent = 'Update job';
      previewFromForm();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function deleteJob(id) {
      if (!confirm('Remove this job from the list?')) return;
      jobs = jobs.filter(function (j) { return j.id !== id; });
      renderAll();
    }

    function cardHTML(j) {
      var top = (j.skills || []).slice(0, 6).map(function (s) { return '<span>' + esc(s) + '</span>'; }).join('');
      var extra = (j.skills || []).length > 6 ? '<span class="more">+' + ((j.skills.length) - 6) + ' more</span>' : '';
      return '<article class="job"><div class="job-head"><h3>' + esc(j.title || 'Untitled') + '</h3><span class="job-type">' + esc(j.type) + '</span></div>'
        + '<div class="job-meta"><span>' + esc(j.location) + '</span><span>' + esc(j.mode) + '</span>' + (j.level ? '<span>' + esc(j.level) + '</span>' : '') + '<span>' + postedLabel(j.posted) + '</span></div>'
        + '<p>' + esc(j.summary) + '</p><div class="job-tags">' + top + extra + '</div></article>';
    }

    function previewFromForm() {
      var t = $('f-title').value.trim();
      if (!t) { $('preview').innerHTML = '<p style="color:var(--muted)">Fill the form to preview the card…</p>'; return; }
      $('preview').innerHTML = cardHTML(readFormSafe());
    }
    function readFormSafe() {
      return { title: $('f-title').value, type: $('f-type').value, mode: $('f-mode').value, location: $('f-location').value, level: $('f-level').value, posted: $('f-posted').value || today(), summary: $('f-summary').value, skills: $('f-skills').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean) };
    }

    function renderList() {
      $('job-count').textContent = jobs.length;
      if (!jobs.length) { $('joblist').innerHTML = '<p style="color:var(--muted)">No jobs yet — add one on the left.</p>'; return; }
      $('joblist').innerHTML = jobs.map(function (j) {
        return '<div class="joblist-item"><div><strong>' + esc(j.title) + '</strong><div class="meta">' + esc(j.type) + ' · ' + esc(j.mode) + ' · ' + esc(j.location) + '</div></div>'
          + '<div class="joblist-actions"><button class="btn btn--dark btn--sm" data-edit="' + esc(j.id) + '">Edit</button><button class="btn btn--danger btn--sm" data-del="' + esc(j.id) + '">Delete</button></div></div>';
      }).join('');
      $('joblist').querySelectorAll('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { editJob(b.getAttribute('data-edit')); }); });
      $('joblist').querySelectorAll('[data-del]').forEach(function (b) { b.addEventListener('click', function () { deleteJob(b.getAttribute('data-del')); }); });
    }

    function renderAll() { renderList(); $('output').value = JSON.stringify(jobs, null, 2); previewFromForm(); }

    function flash(id) { var f = $(id); f.style.display = 'inline'; setTimeout(function () { f.style.display = 'none'; }, 1600); }

    $('save-btn').addEventListener('click', saveJob);
    $('clear-btn').addEventListener('click', clearForm);
    $('copy-btn').addEventListener('click', function () { navigator.clipboard.writeText($('output').value).then(function () { flash('flash2'); }); });
    $('download-btn').addEventListener('click', function () {
      var blob = new Blob([$('output').value], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'jobs.json'; a.click();
    });
    ['f-title', 'f-type', 'f-mode', 'f-location', 'f-level', 'f-summary', 'f-skills', 'f-posted'].forEach(function (id) {
      $(id).addEventListener('input', previewFromForm);
    });

    function parseJob() {
      var t = $('f-paste').value.replace(/\r/g, '');
      if (!t.trim()) { alert('Paste a job posting first.'); return; }
      var strip = function (s) { return String(s || '').replace(/[\u{1F000}-\u{1FAFF}☀-➿⬀-⯿←-⇿️]/gu, ' ').replace(/\s+/g, ' ').trim(); };
      var field = function (label) {
        var re = new RegExp(label + '\\s*[:\\-]\\s*(.+?)(?=[\\u{1F000}-\\u{1FAFF}\\u2600-\\u27BF\\u2B00-\\u2BFF\\u2190-\\u21FF]|\\n|$)', 'iu');
        var m = t.match(re); return m ? m[1].trim() : '';
      };
      var titleM = t.match(/hiring\s*[-–—:]\s*([^\n]+)/i);
      var title = strip(titleM ? titleM[1] : (t.split('\n').map(function (l) { return l.trim(); }).filter(Boolean)[0] || '')).replace(/\|.*$/, '').trim();
      var locRaw = field('location'); var loc = /\[/.test(locRaw) ? '' : strip(locRaw);
      var intRaw = field('interview\\s+mode'); var interview = /\[/.test(intRaw) ? '' : strip(intRaw);
      var vparts = [];
      if (/\bw2\b/i.test(t)) vparts.push('W2 only');
      if (/h-?1-?b/i.test(t)) vparts.push('H-1B transfer OK');
      if (/no sponsorship/i.test(t)) vparts.push('No sponsorship');
      if (/will sponsor|sponsorship (available|provided)/i.test(t)) vparts.push('Sponsorship available');
      var mode = /remote/i.test(t) ? 'Remote' : (/hybrid/i.test(t) ? 'Hybrid' : (/on-?site|onsite/i.test(t) ? 'On-site' : 'Hybrid'));
      var type = /\bw2\b|contract|long[\s-]?term|c2c/i.test(t) ? 'Contract' : (/intern/i.test(t) ? 'Internship' : 'Full-time');
      var ym = t.match(/(\d+)\+?\s*years/i); var years = ym ? parseInt(ym[1], 10) : 0;
      var level = /senior|lead|principal|manager|architect|director/i.test(title) ? 'Senior' : (years >= 8 ? 'Senior' : (years >= 3 ? 'Mid–Senior' : 'Entry–Mid'));
      var lines = t.split('\n'); var sec = { pre: [], overview: [], resp: [], required: [], preferred: [] }; var cur = 'pre';
      lines.forEach(function (ln) {
        var s = ln.toLowerCase();
        if (ln.length < 60 && /role overview|summary|about the role|job description/.test(s)) { cur = 'overview'; return; }
        if (ln.length < 60 && /responsibilit|what you.ll do/.test(s)) { cur = 'resp'; return; }
        if (ln.length < 60 && /required skills|requirements|must have|qualification/.test(s)) { cur = 'required'; return; }
        if (ln.length < 40 && /preferred|nice to have|bonus/.test(s)) { cur = 'preferred'; return; }
        sec[cur].push(ln);
      });
      var bullets = function (arr) { return arr.map(function (l) { return strip(l).replace(/^[•*◦\-\s]+/, '').trim(); }).filter(function (x) { return x.length > 1; }); };
      var overview = bullets(sec.overview).join(' ');
      var summary = ((overview.match(/^.*?[.!?](\s|$)/) || [overview])[0] || overview).slice(0, 170).trim();
      var descParts = [];
      if (overview) descParts.push(overview);
      var resp = bullets(sec.resp); if (resp.length) descParts.push('Key Responsibilities:\n' + resp.map(function (r) { return '• ' + r; }).join('\n'));
      var pref = bullets(sec.preferred); if (pref.length) descParts.push('Preferred:\n' + pref.map(function (r) { return '• ' + r; }).join('\n'));
      var description = descParts.join('\n\n');
      var DICT = ['WMS', 'OMS', 'TMS', 'Blue Yonder', 'Manhattan', 'EDI', 'AS2', 'SFTP', 'API', 'Middleware', 'Automation', 'SIT', 'UAT', 'Supply Chain', 'Logistics', 'Warehouse', 'Project Management', 'PMP', 'Prince2', 'Change Management', 'Agile', 'Scrum', 'Java', 'Spring Boot', 'Python', 'Django', 'Flask', 'SQL', 'NoSQL', 'AWS', 'Azure', 'GCP', 'Spark', 'Hadoop', 'Airflow', 'Snowflake', 'Kafka', 'dbt', 'ETL', 'React', 'Angular', 'Node.js', 'JavaScript', 'TypeScript', 'Docker', 'Kubernetes', 'Terraform', 'CI/CD', 'Jenkins', 'Selenium', 'Cypress', 'Power BI', 'Tableau', 'Machine Learning', 'Data Engineering', 'DevOps', 'Salesforce', 'SAP', 'Oracle', '.NET', 'C#', 'Integration'];
      var skills = [];
      DICT.forEach(function (k) { var re = new RegExp('(^|[^a-z0-9+#.])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9+#]|$)', 'i'); if (re.test(t) && skills.indexOf(k) < 0) skills.push(k); });
      skills = skills.slice(0, 12);
      $('f-title').value = title; $('f-type').value = type; $('f-mode').value = mode;
      if (loc) $('f-location').value = loc;
      $('f-level').value = level; $('f-visa').value = vparts.join(' · '); $('f-interview').value = interview;
      $('f-summary').value = summary; $('f-description').value = description; $('f-skills').value = skills.join(', ');
      editingId = null;
      $('form-title').textContent = 'Review & post'; $('save-btn').textContent = 'Post job';
      previewFromForm(); flash('flash');
      $('f-title').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    $('parse-btn').addEventListener('click', parseJob);

    previewFromForm();
  })();
