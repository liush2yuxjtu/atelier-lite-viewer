"use strict";

const roles = { designer: '设计师', patternmaker: '打版师' };
const statusLabels = {
  design_pending: '待确认外观', pattern_pending: '待接收验版包', pattern_review: '打版师审版中',
  returned: '待回复外观取舍', response_saved: '待提交复版', approved: '双方已确认',
};
const actionLabels = {
  submit: '接入验版包', confirm_design: '确认外观', receive: '接收验版包',
  return: '退回外观取舍', respond: '回复外观取舍', approve: '完成验版',
};
const measures = {
  length: '衣长', bust: '胸围', waist: '腰围', shoulder: '肩宽', sleeve: '袖长',
};
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[ch]);
const route = new URL(location.href);
const style = route.pathname.split('/')[2];
const role = route.searchParams.get('role') === 'designer' ? 'designer' : 'patternmaker';
const api = style ? `/api/review/${encodeURIComponent(style)}` : '/api/review';
const main = document.getElementById('review-main');
let payload;
let picked = route.searchParams.get('rev');

function reviewUrl(styleId, selectedRole, number) {
  const params = new URLSearchParams({ role: selectedRole });
  if (number != null) params.set('rev', number);
  return `/review/${encodeURIComponent(styleId)}?${params}`;
}

function assetUrl(version, key) {
  return `${api}/versions/${version.number}/assets/${encodeURIComponent(key)}`;
}

function figure(version, key, prefix = '', isEvidence = false) {
  const asset = version.assets[key];
  const caption = escapeHtml(prefix + asset.label);
  return `<figure class="review-figure ${isEvidence ? 'evidence-image' : ''}">
    <button class="image-zoom" type="button" data-image="${assetUrl(version, key)}" data-caption="${caption}" aria-label="查看${caption}">
      <img src="${assetUrl(version, key)}" alt="${caption}" loading="lazy">
    </button>
    <figcaption>${caption}</figcaption>
  </figure>`;
}

function choices(version, key, legend, options, chosen) {
  return `<fieldset class="choice-group">
    <legend>${escapeHtml(legend)}</legend>
    <div class="review-pictures">
    ${options.map((id) => {
      const label = escapeHtml(version.assets[id].label);
      return `<label class="review-choice"><img src="${assetUrl(version, id)}" alt="">
        <span class="choice-label"><input type="radio" name="${key}" value="${id}" form="design-form" required
          ${id === chosen ? 'checked' : ''}> ${label}</span>
      </label>`;
    }).join('')}
    </div>
  </fieldset>`;
}

function priorChoice(version, parent, priorId, options) {
  const sha256 = parent?.assets[priorId]?.sha256;
  return options.find((id) => version.assets[id].sha256 === sha256);
}

function designPanel(version, parent, editing) {
  const design = version.design;
  if (editing) {
    const last = parent?.design;
    return `<section class="review-panel">
      ${choices(version, 'main', '选一张主参考图', version.references, priorChoice(version, parent, last?.main, version.references))}
      ${Object.entries(version.details).map(([group, detail]) =>
        choices(version, `detail-${group}`, detail.label, detail.options, priorChoice(version, parent, last?.details[group], detail.options))
      ).join('')}
      <label class="review-field">必须保留的外观
        <textarea name="note" form="design-form" rows="2" maxlength="500">${escapeHtml(last?.note)}</textarea>
      </label>
      <details>
        <summary>成衣约数 · 可留空</summary>
        <div class="estimate-grid">
          ${Object.entries(measures).map(([key, label]) => `<label class="review-field">${label} (cm)
            <input name="estimate-${key}" form="design-form" type="number" min="0.01" max="1000" step="any"
              value="${escapeHtml(last?.estimates_cm[key])}"></label>`).join('')}
        </div>
      </details>
    </section>`;
  }
  if (!design) return `<section class="review-panel"><h2>参考图</h2>
    <div class="review-pictures">${version.references.map((key) => figure(version, key)).join('')}</div>
  </section>`;
  const images = [figure(version, design.main, '主参考 · ')];
  images.push(...version.references.filter((key) => key !== design.main).map((key) => figure(version, key)));
  images.push(...Object.entries(design.details).map(([group, key]) => figure(version, key, `${version.details[group].label} · `)));
  return `<section class="review-panel">
    <h2>已确认的外观要求</h2>
    <div class="review-pictures">${images.join('')}</div>
    ${design.note ? `<p class="review-note">${escapeHtml(design.note)}</p>` : ''}
    ${role === 'patternmaker' ? `<details><summary>成衣约数 · 低置信度</summary>
      <p class="review-muted">${Object.entries(measures).map(([key, label]) =>
        `${label} ${design.estimates_cm[key] == null ? '待确认' : `${design.estimates_cm[key]} cm`}`).join(' · ')}</p>
    </details>` : ''}
  </section>`;
}

function appearancePanel(version, parent) {
  const comparison = parent ? `<section class="review-panel">
    <h2>复版前后</h2>
    <div class="review-pictures pair">
      ${figure(parent, parent.appearance[0], `V${parent.number} · `)}
      ${figure(version, version.appearance[0], `V${version.number} · `)}
    </div>
  </section>` : '';
  return `${comparison}<section class="review-panel">
    <h2>V${version.number} 样衣图</h2>
    <div class="review-pictures">${version.appearance.map((key) => figure(version, key)).join('')}</div>
  </section>`;
}

function fileLink(version, key, label) {
  return `<a href="${assetUrl(version, key)}" download="${escapeHtml(version.assets[key].name)}">${escapeHtml(label)}</a>`;
}

function evidencePanel(version, parent) {
  const same = parent && version.dxf && parent.dxf
    && version.assets[version.project].sha256 === parent.assets[parent.project].sha256
    && version.assets[version.dxf].sha256 === parent.assets[parent.dxf].sha256;
  const key = encodeURIComponent(`${style}-v${version.number}`);
  const files = [version.project, version.dxf].filter(Boolean);
  return `<section class="review-panel">
    <h2>V${version.number} 工程与验版证据</h2>
    <p class="review-note review-muted">${escapeHtml(version.source)}</p>
    ${version.craft ? `<p class="review-note">${escapeHtml(version.craft)}</p>` : ''}
    ${same ? '<p class="review-callout">本次沿用前版工程和纸样。</p>' : ''}
    ${version.dxf ? '' : '<p class="review-callout">待补 DXF 纸样。</p>'}
    <a class="review-button" href="/garment/${key}?scope=review">打开 CLO3D Lite Viewer</a>
    <ul class="review-filelist">
      ${files.map((id) => `<li>${fileLink(version, id, version.assets[id].label)}
        <small class="review-muted">${escapeHtml(version.assets[id].name)}</small></li>`).join('')}
      ${version.evidence.map((id) => `<li>${version.assets[id].image
        ? figure(version, id, '', true) : fileLink(version, id, version.assets[id].label)}</li>`).join('')}
    </ul>
  </section>`;
}

function form(action, label, fields = '', primary = true) {
  const test = payload.receipt.mode === 'test';
  return `<form class="review-form" data-action="${action}" ${action === 'confirm_design' ? 'id="design-form"' : ''}>
    ${fields}
    ${test ? '' : `<label class="review-field">操作者姓名<input name="actor" autocomplete="name" maxlength="60" required></label>
      <label class="review-check"><input type="checkbox" name="confirmed" required> 由我本人记录此决定</label>`}
    <button class="review-button ${primary ? 'primary' : ''}" type="submit">${label}</button>
  </form>`;
}

function textField(name, label, multiline = false) {
  return `<label class="review-field">${label}${multiline
    ? `<textarea name="${name}" maxlength="500" rows="2" required></textarea>`
    : `<input name="${name}" maxlength="100" required>`}</label>`;
}

function packageForm(version) {
  if (!payload.packages.length) {
    return '<p class="review-muted">等待接入本款的验版包。接入后请刷新本页。</p>';
  }
  const options = payload.packages.map((pack) =>
    `<option value="${escapeHtml(pack.id)}">${escapeHtml(pack.label)} · ${escapeHtml(pack.id)}</option>`).join('');
  return form('submit', version ? '提交复版' : '接入首版',
    `<label class="review-field">验版包<select name="package" required>${options}</select></label>`
    + (version ? textField('note', '复版说明', true) : ''));
}

function reviewActions(version, canEdit) {
  if (!payload.writable) return '<p class="review-callout">请用建立本款记录时的签认模式打开协作台。</p>';
  if (!canEdit) return '<p class="review-muted">正在查看历史版次。</p>';
  if (!version) return role === 'patternmaker' ? packageForm(null) : '<p>等待打版师接入首版。</p>';
  switch (`${role}:${version.status}`) {
    case 'designer:design_pending':
      return form('confirm_design', version.parent ? '确认复版外观' : '确认外观要求');
    case 'patternmaker:pattern_pending':
      return form('receive', '接收验版包');
    case 'patternmaker:pattern_review': {
      const options = Object.entries(version.assets).filter(([, item]) => item.detail).map(([id, item]) =>
        `<option value="${id}">${escapeHtml(item.label)}</option>`).join('');
      const fields = textField('region', '影响外观的部位') + textField('note', '退回原因', true)
        + `<label class="review-field">选择本版的局部图<select name="image">
            <option value="">请选图或上传局部图</option>${options}</select></label>
          <label class="review-field">上传局部图<input name="file" type="file" accept="image/jpeg,image/png,image/webp"></label>`;
      return (version.dxf ? form('approve', '完成验版', textField('note', '验版意见', true)) : '')
        + `<details ${version.dxf ? '' : 'open'}><summary>退回外观取舍</summary>${form('return', '附图退回', fields, false)}</details>`;
    }
    case 'designer:returned':
      return form('respond', '回复打版师', `<label class="review-field">外观取舍<select name="decision">
        <option value="keep">保留原外观</option><option value="change">同意调整</option>
        </select></label>${textField('note', '外观回复', true)}`);
    case 'patternmaker:response_saved':
      return packageForm(version);
    default:
      return `<p>${statusLabels[version.status]}。</p>`;
  }
}

function handoffPanel(version, events) {
  const returned = events.find((event) => event.action === 'return');
  if (!returned) return '';
  const response = events.find((event) => event.action === 'respond');
  return `<section class="review-panel">
    <h2>退回 · ${escapeHtml(returned.region)}</h2>
    <p class="review-note">${escapeHtml(returned.note)}</p>
    <div class="return-picture">${figure(version, returned.image, '', true)}</div>
    ${response ? `<h3>设计师回复 · ${response.decision === 'change' ? '同意调整' : '保留原外观'}</h3>
      <p class="review-note">${escapeHtml(response.note)}</p>` : ''}
  </section>`;
}

function eventPanel(events) {
  return `<section class="review-panel">
    <h2>版次回执</h2>
    <ol class="review-events">${events.map((event) => `<li>
      <strong>${actionLabels[event.action]}</strong>
      <p class="review-muted">${roles[event.role]} · ${escapeHtml(event.actor)} ·
        <time datetime="${escapeHtml(event.at)}">${new Date(event.at).toLocaleString('zh-CN', { hour12: false })}</time></p>
      ${event.note && ['submit', 'approve'].includes(event.action) ? `<p class="review-note">${escapeHtml(event.note)}</p>` : ''}
    </li>`).join('')}</ol>
  </section>`;
}

function render() {
  const { receipt, writable } = payload;
  const latest = receipt.versions.at(-1);
  const version = picked == null ? latest : receipt.versions.find((item) => String(item.number) === picked);
  if (picked != null && !version) {
    main.innerHTML = `<h1>找不到该版次</h1><p><a href="${reviewUrl(style, role)}">打开最新版</a></p>`;
    return;
  }
  const parent = version?.parent ? receipt.versions[version.parent - 1] : null;
  const events = receipt.events.filter((event) => event.revision === version?.number);
  const canEdit = version === latest;
  const editing = role === 'designer' && writable && canEdit && version?.status === 'design_pending';
  document.getElementById('role-nav').innerHTML = Object.entries(roles).map(([key, name]) =>
    `<a href="${escapeHtml(reviewUrl(style, key, version?.number))}" ${key === role ? 'aria-current="page"' : ''}>${name}</a>`).join('');
  document.title = `${style}${version ? ` / V${version.number}` : ''} · 审版协作台`;
  main.innerHTML = `<div class="review-statusline">
    <span id="revision-id" class="review-id">${escapeHtml(style)}${version ? ` / V${version.number}` : ''}</span>
    ${version ? `<span class="review-state" data-status="${version.status}">${statusLabels[version.status]}</span>` : ''}
    <span id="receipt-mode" class="review-mode">${receipt.mode === 'test' ? '测试角色回执' : '本人登记 · 身份待核验'}</span>
  </div>
  <h1>${escapeHtml(version?.label || '待接入首版')}</h1>
  <nav class="review-versions" aria-label="版次">
    ${receipt.versions.map((item) => `<a href="${escapeHtml(reviewUrl(style, role, item.number))}"
      ${item === version ? 'aria-current="page"' : ''}>V${item.number}${item === latest ? ' · 当前版' : ''}</a>`).join('')}
    ${version ? '<button class="review-button receipt-download" type="button" id="receipt-download">下载版次回执</button>' : ''}
  </nav>
  <p id="review-feedback" class="review-feedback" role="alert"></p>
  <div class="review-layout">
    <div class="review-content">
      ${version ? handoffPanel(version, events) + designPanel(version, parent, editing)
        + appearancePanel(version, parent) + (role === 'patternmaker' ? evidencePanel(version, parent) : '') : ''}
    </div>
    <aside class="review-sidebar">
      <section class="review-panel">
        <h2>${roles[role]}操作</h2>
        ${reviewActions(version, canEdit)}
      </section>
      ${events.length ? eventPanel(events) : ''}
    </aside>
  </div>`;
}

async function request(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '无法读取审版记录。');
  return data;
}

function encodedImage(file) {
  if (file.size > 8 * 1024 * 1024) throw new Error('请选择 8 MB 内的局部图。');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('无法读取局部图。'));
    reader.readAsDataURL(file);
  });
}

main.addEventListener('submit', async (event) => {
  const formEl = event.target;
  if (!formEl.matches('[data-action]')) return;
  event.preventDefault();
  const feedback = document.getElementById('review-feedback');
  feedback.textContent = '';
  const { serial, versions } = payload.receipt;
  const version = versions.at(-1);
  const fields = new FormData(formEl);
  const data = {
    action: formEl.dataset.action, role, serial, revision: version?.number ?? null,
    actor: fields.get('actor'), confirmed: fields.has('confirmed'), note: fields.get('note') || '',
  };
  const button = formEl.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    if (data.action === 'confirm_design') {
      data.main = fields.get('main');
      data.details = Object.fromEntries(Object.keys(version.details).map((key) => [key, fields.get(`detail-${key}`)]));
      data.estimates = Object.fromEntries(Object.keys(measures).map((key) => {
        const value = fields.get(`estimate-${key}`);
        return [key, value ? Number(value) : null];
      }));
    } else if (data.action === 'return') {
      const file = fields.get('file');
      data.region = fields.get('region');
      if (file?.size) data.attachment = await encodedImage(file);
      else data.image = fields.get('image');
    } else if (data.action === 'respond') {
      data.decision = fields.get('decision');
    } else if (data.action === 'submit') {
      data.package = fields.get('package');
    }
    payload = await request(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    picked = String(payload.receipt.versions.at(-1).number);
    history.replaceState(null, '', reviewUrl(style, role, picked));
    render();
  } catch (error) {
    feedback.textContent = error.message;
    feedback.scrollIntoView({ block: 'nearest' });
  } finally {
    button.disabled = false;
  }
});

const dialog = document.getElementById('review-image');
document.getElementById('image-close').addEventListener('click', () => dialog.close());
main.addEventListener('click', (event) => {
  const image = event.target.closest('[data-image]');
  if (image) {
    document.getElementById('image-title').textContent = image.dataset.caption;
    const full = document.getElementById('image-full');
    full.src = image.dataset.image;
    full.alt = image.dataset.caption;
    dialog.showModal();
  }
  if (event.target.id === 'receipt-download') {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(payload.receipt, null, 2)], { type: 'application/json' }));
    link.download = `${style}-review-receipt.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
});

request(api).then((data) => {
  if (style) {
    payload = data;
    render();
    return;
  }
  main.innerHTML = `<h1>审版协作台</h1>
    ${data.styles.length ? `<ul class="case-list">${data.styles.map((id) => `<li class="review-panel">
      <strong>${escapeHtml(id)}</strong><div class="case-roles">${Object.entries(roles).map(([key, name]) =>
        `<a class="review-button" href="${escapeHtml(reviewUrl(id, key))}">${name}</a>`).join('')}</div>
      </li>`).join('')}</ul>` : '<p>等待接入款式验版包。</p>'}`;
}).catch((error) => {
  main.innerHTML = `<p class="review-feedback" role="alert">${escapeHtml(error.message)}</p>`;
});
