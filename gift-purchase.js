// Keep one real checkout button and its existing payment/attribution handlers.
// This file only changes the public Rich Gift buyer's presentation.
(() => {
  const params = new URLSearchParams(location.search);
  const privateKeys = ['order', 'test_order', 'session_id', 'gift_token', 'complimentary', 'gift', 'e'];
  const tier = document.getElementById('tier');
  if (!tier || privateKeys.some(key => params.has(key)) || location.hash.startsWith('#gift=')) return;
  // An edition-specific link keeps its established buying and preview journey.
  if (tier.value !== 'rich-gift') return;

  const body = document.body;
  const stage = document.querySelector('.stage');
  const recipient = document.getElementById('name');
  const sender = document.getElementById('sender');
  const message = document.getElementById('message');
  // Consume the name once, only on the exact public editor URL the buyer chose.
  try {
    const key = 'rich-gift-preview-handoff';
    const raw = sessionStorage.getItem(key);
    if (raw) {
      sessionStorage.removeItem(key);
      const handoff = JSON.parse(raw);
      const age = Date.now() - handoff.at;
      if (handoff.to === location.href && age >= 0 && age < 60000 &&
          typeof handoff.name === 'string' && handoff.name.length <= recipient.maxLength &&
          handoff.name.trim() && !recipient.value && !params.has('checkout')) {
        recipient.value = handoff.name;
        recipient.dataset.fromLandingPreview = 'true';
      }
    }
  } catch { /* The editor also works when tab storage is unavailable. */ }
  const envelope = document.getElementById('envelope');
  const preview = document.getElementById('preview');
  const checkout = document.getElementById('richGiftCheckoutBox');
  const edit = document.getElementById('editPreviewMessage');
  const hint = document.getElementById('hint');

  body.classList.add('gift-purchase-flow');
  const intro = document.createElement('section');
  intro.className = 'purchase-intro';
  intro.innerHTML = '<span class="eyebrow">THE RICH GIFT</span><h1>Make it <em>theirs.</em></h1><p>Add their name and a message. See the surprise before you pay.</p>';
  document.querySelector('main').prepend(intro);

  // Put the required recipient first and keep the sender optional.
  const senderLabel = document.querySelector('label[for="sender"]');
  document.querySelector('.message-suggestions').after(senderLabel, sender);
  document.querySelector('label[for="name"]').textContent = 'TO';
  recipient.placeholder = 'Their first name';
  recipient.setAttribute('autocomplete', 'off');
  document.querySelector('label[for="message"]').textContent = 'YOUR MESSAGE';
  preview.textContent = 'Preview my gift';
  document.querySelector('.suggestions-label').textContent = 'Need a little inspiration?';
  const previewNote = document.createElement('p');
  previewNote.className = 'purchase-preview-note';
  previewNote.textContent = 'No payment yet. Your preview stays private.';
  preview.after(previewNote);

  const fieldError = document.createElement('p');
  fieldError.id = 'giftRecipientError';
  fieldError.className = 'purchase-field-error';
  fieldError.hidden = true;
  fieldError.setAttribute('role', 'alert');
  fieldError.textContent = 'Who is your gift for? Add their name first.';
  recipient.after(fieldError);
  recipient.setAttribute('aria-describedby', fieldError.id);

  const stageHeading = document.createElement('div');
  stageHeading.className = 'purchase-stage-heading';
  stageHeading.innerHTML = '<span>Your private preview</span><h2>A little something for them.</h2>';
  stage.prepend(stageHeading);
  hint.textContent = 'Add their name, then preview your gift.';
  envelope.querySelector('.letter > small:last-child').textContent = 'YOUR GIFT PREVIEW';
  envelope.disabled = true;

  // Move, do not duplicate: the original buy button still owns validation,
  // server pricing, cancellation recovery, consent and the Stripe request.
  const fullText = document.getElementById('giftFullText');
  fullText.after(checkout, edit);
  edit.textContent = 'Edit my gift';
  edit.hidden = true;
  checkout.querySelector('.gift-checkout__top span').textContent = 'YOUR PERSONALIZED DIGITAL GIFT';
  const checkoutNote = document.getElementById('checkoutNote');
  checkoutNote.setAttribute('role', 'status');
  checkoutNote.setAttribute('aria-live', 'polite');
  checkoutNote.nextElementSibling.textContent = 'After payment, open your gift or send its private link by WhatsApp or email.';
  checkout.querySelector('.gift-checkout__top').after(document.getElementById('buyRichGift'), checkoutNote);

  const defaultNote = 'Money can’t buy happiness. So I bought you this instead.';
  function useDefaultNoteIfEmpty() {
    if (message.value.trim()) return;
    message.value = defaultNote;
    message.dispatchEvent(new Event('input', {bubbles: true}));
  }
  // The visible default is also the saved dedication, including on the
  // certificate. Clearing it after preview keeps payment consistent too.
  document.getElementById('buyRichGift').addEventListener('click', useDefaultNoteIfEmpty, true);

  function syncPreview() {
    const name = recipient.value.trim();
    const from = sender.value.trim();
    // Match the recipient envelope's existing fallback when no note is added.
    const note = message.value.trim() || defaultNote;
    document.getElementById('outName').textContent = name;
    document.getElementById('outTier').textContent = 'THE RICH GIFT';
    document.getElementById('outMessage').textContent = note;
    document.getElementById('outSender').textContent = from ? 'A GIFT FROM ' + from : '';
    document.getElementById('outSender').hidden = !from;
    document.getElementById('giftFullName').textContent = name;
    document.getElementById('giftFullMessage').textContent = note;
    document.getElementById('giftFullSender').textContent = from ? 'A GIFT FROM ' + from : '';
    document.getElementById('giftFullSender').hidden = !from;
  }
  function showPreview(scroll = true) {
    if (!recipient.value.trim()) {
      fieldError.hidden = false;
      recipient.setAttribute('aria-invalid', 'true');
      recipient.focus();
      return;
    }
    fieldError.hidden = true;
    recipient.removeAttribute('aria-invalid');
    useDefaultNoteIfEmpty();
    syncPreview();
    body.classList.add('gift-preview-ready');
    envelope.disabled = false;
    envelope.click();
    edit.hidden = false;
    if (scroll) preview.dispatchEvent(new Event('gift:preview'));
    if (scroll) stage.scrollIntoView({block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
  }
  preview.addEventListener('click', event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    showPreview();
  }, true);
  for (const input of [recipient, sender, message]) {
    input.addEventListener('input', () => {
      if (input === recipient && recipient.value.trim()) {
        fieldError.hidden = true;
        recipient.removeAttribute('aria-invalid');
      }
      if (body.classList.contains('gift-preview-ready')) syncPreview();
    });
  }
  // A cancelled checkout resumes at the preview with the restored draft and
  // the existing cancellation notice. It never starts another checkout.
  if (params.get('checkout') === 'cancelled' && recipient.value.trim()) showPreview(false);
})();
