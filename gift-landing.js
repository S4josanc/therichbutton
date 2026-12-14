(() => {
  const form = document.getElementById('landing-preview');
  const input = document.getElementById('preview-name');
  const sample = document.getElementById('gift-sample');
  const title = sample.querySelector('.card-name');
  const note = sample.querySelector('.sample-letter p');
  const sender = sample.querySelector('.sample-letter small');
  const openLabel = sample.querySelector('.open-copy');
  const closeLabel = sample.querySelector('.close-copy');
  const next = document.getElementById('write-gift');
  const summary = sample.querySelector('summary');
  const example = {title: title.textContent, note: note.textContent, open: openLabel.textContent, close: closeLabel.textContent};
  let previewName = '';

  input.addEventListener('input', () => {
    input.setCustomValidity('');
    if (previewName && input.value.trim() !== previewName) {
      next.hidden = true;
      sample.open = false;
      sample.removeAttribute('data-personalized');
      summary.removeAttribute('aria-label');
      title.textContent = example.title;
      note.textContent = example.note;
      openLabel.textContent = example.open;
      closeLabel.textContent = example.close;
      sender.hidden = false;
      previewName = '';
    }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) {
      input.setCustomValidity('Add their first name to preview the envelope.');
      input.reportValidity();
      return;
    }
    previewName = name;
    title.textContent = 'For ' + name;
    note.textContent = 'Money can’t buy happiness. So I bought you this instead.';
    sender.hidden = true;
    openLabel.textContent = 'Open your preview';
    closeLabel.textContent = 'Close your preview';
    sample.setAttribute('data-personalized', '');
    sample.open = true;
    next.hidden = false;
    summary.setAttribute('aria-label', 'Gift preview for ' + name + '. Open or close your envelope.');
    summary.focus();
    sample.dispatchEvent(new Event('gift:preview'));
  });

  next.addEventListener('click', event => {
    if (!previewName || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    try {
      sessionStorage.setItem('rich-gift-preview-handoff',
        JSON.stringify({name: previewName, to: next.href, at: Date.now()}));
    } catch { /* Continue to the editor if storage is disabled. */ }
  });
  form.hidden = false;
  document.getElementById('editor-fallback').hidden = true;
})();
