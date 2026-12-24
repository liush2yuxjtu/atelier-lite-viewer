function makePhotoGroup(title, photos, onZoom) {
  const group = document.createElement('div');
  group.className = 'reference-photos__group';
  const heading = document.createElement('h3');
  heading.textContent = title;

  const zoom = document.createElement('button');
  zoom.className = 'reference-photos__zoom';
  zoom.type = 'button';
  const image = document.createElement('img');
  image.decoding = 'async';
  zoom.append(image);
  group.append(heading, zoom);

  let selected = 0;
  const switches = document.createElement('div');
  switches.className = 'reference-photos__switches';
  switches.setAttribute('role', 'group');
  switches.setAttribute('aria-label', `${title}切换`);

  function select(index) {
    selected = index;
    const { src, thumb, label } = photos[index];
    image.src = thumb || src;
    image.alt = label;
    zoom.setAttribute('aria-label', `放大${title} ${label}`);
    Array.from(switches.children).forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === index));
    });
  }

  if (photos.length > 1) {
    photos.forEach(({ label }, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', () => select(index));
      switches.append(button);
    });
    group.append(switches);
  }
  zoom.addEventListener('click', () => onZoom(photos, selected, title));
  select(0);
  return group;
}

export function createReferencePhotos({ design, chepei, notes, onZoom }) {
  const panel = document.createElement('section');
  panel.className = 'reference-photos';
  panel.setAttribute('aria-label', '图像对照');

  const grid = document.createElement('div');
  grid.className = 'reference-photos__grid';
  if (design.length) grid.append(makePhotoGroup('设计图', design, onZoom));
  if (chepei.length) grid.append(makePhotoGroup('车胚实拍真值', chepei, onZoom));
  if (grid.childElementCount) panel.append(grid);

  if (notes.length) {
    const details = document.createElement('details');
    details.className = 'reference-photos__notes';
    details.open = true;
    const summary = document.createElement('summary');
    summary.textContent = '车胚批注';
    const list = document.createElement('ul');
    for (const note of notes) {
      const item = document.createElement('li');
      item.textContent = note;
      list.append(item);
    }
    details.append(summary, list);
    panel.append(details);
  }
  return panel;
}
