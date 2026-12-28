const notesFile = 'tryon-comparison.json';
const inputFile = 'clo-input.json';
const receiptFile = 'clo-receipt.json';

export function garmentFile(item, name) {
  const [scope, spu] = item.id.split(':');
  return '/files/' + scope + '/' + encodeURIComponent(spu) + '/' + encodeURIComponent(name);
}

export async function readConstruction(item) {
  const files = [notesFile, inputFile, receiptFile];
  const invalid = [];
  const [notes, input, receipt] = await Promise.all(files.map(async (name) => {
    if (!item.disk.files?.includes(name)) return null;
    try {
      const response = await fetch(garmentFile(item, name), { cache: 'no-store' });
      if (!response.ok) throw new Error('记录读取失败');
      const data = await response.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('记录格式无效');
      return data;
    } catch {
      invalid.push(name);
      return null;
    }
  }));

  const plan = input?.build?.plan;
  const nativeSeams = receipt?.receipts?.seams;
  const sewing = nativeSeams?.ok && Number.isInteger(nativeSeams.result?.count)
    ? nativeSeams.result.count + ' 组 · CLO3D 读回'
    : '';
  const groups = sewing && Array.isArray(nativeSeams.result.groups) ? nativeSeams.result.groups : [];
  const sewnPieces = groups.flatMap((group) => {
    if (!Array.isArray(group?.patterns) || !group.patterns.length) return [];
    return [(group.name ? group.name + ' · ' : '') + group.patterns.join(' ↔ ')];
  });
  const placements = Array.isArray(plan?.pieces) ? plan.pieces.flatMap((piece) => {
    const target = piece?.arrangement || input?.placements?.[piece?.name];
    if (!piece?.name || !target) return [];
    const offset = Number.isFinite(piece.offset_mm) ? ' · 偏移 ' + piece.offset_mm + ' mm' : '';
    const position = Number.isFinite(piece.x_percent) ? ' · 横向 ' + piece.x_percent + '%' : '';
    return [piece.name + ' → ' + target + position + offset];
  }) : [];
  return { notes, sewing, sewnPieces, placements, input, receipt, invalid };
}

export function renderConstruction(container, item, data) {
  const note = (key) => typeof data.notes?.[key] === 'string' ? data.notes[key].trim() : '';
  const list = document.createElement('dl');
  function row(label, value) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    list.append(dt, dd);
  }
  if (note('pattern_source')) row('纸样来源', note('pattern_source'));
  row('缝合', [note('sewing'), data.sewing].filter(Boolean).join(' · ') || '未记录');
  row('初始放置', note('placement') || (data.placements.length ? '见构建计划' : '未记录'));
  if (note('simulation')) row('试穿条件', note('simulation'));
  container.replaceChildren(list);
  for (const [label, entries] of [
    ['CLO3D 读回的缝合组', data.sewnPieces],
    ['构建计划中的裁片放置', data.placements],
  ]) {
    if (!entries.length) continue;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = label;
    const pieces = document.createElement('ul');
    for (const entry of entries) {
      const li = document.createElement('li');
      li.textContent = entry;
      pieces.append(li);
    }
    details.append(summary, pieces);
    container.append(details);
  }
  const links = document.createElement('div');
  links.className = 'compare-links';
  for (const [record, filename, label] of [
    [data.input, inputFile, '构建计划'],
    [data.receipt, receiptFile, 'CLO3D 回执'],
    [data.notes, notesFile, '版本记录'],
  ]) {
    if (!record) continue;
    const link = document.createElement('a');
    link.href = garmentFile(item, filename);
    link.download = filename;
    link.textContent = label;
    links.append(link);
  }
  if (links.childElementCount) container.append(links);
  if (data.invalid.length) {
    const warning = document.createElement('p');
    warning.textContent = '无法读取 ' + data.invalid.join('、') + '。';
    container.append(warning);
  }
}
