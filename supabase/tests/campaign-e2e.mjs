// Full-page DOM integration, with no browser or network access.
// Install linkedom@0.18.12 in your test environment, then run:
// node --test supabase/tests/campaign-e2e.mjs
// CAMPAIGN_TEST_DOM_MODULE may alternatively point to the pinned worker.js ESM bundle.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import test from 'node:test';

const { parseHTML } = await import(process.env.CAMPAIGN_TEST_DOM_MODULE || 'linkedom/worker');
const siteRoot = new URL('../../', import.meta.url);
const origin = 'https://therichbutton.com';
const mockStripe = 'https://checkout.stripe.com/c/pay/mock-only';
const recoveryToken = '10000000-0000-4000-8000-000000000001';
const ad = 'vault-v1-los-angeles';
const tags = 'utm_source=meta&utm_medium=paid_social&utm_campaign=christmas_2026&utm_content=' + ad + '&utm_term=los-angeles';
const defaultDedication = 'Money can’t buy happiness. So I bought you this instead.';
const settle = () => new Promise(resolve => setImmediate(resolve));

function render(url, { failedCheckout = false, offerActive = false, staleGiftQuote = false, storageBlocked = false, recovery = recoveryToken, draft = null } = {}) {
  const location = new URL(url, origin);
  assert.equal(location.origin, origin);
  const name = location.pathname.slice(1) || 'index.html';
  assert.ok(['index.html', 'gift.html', 'rich-gift.html', 'open-gift.html'].includes(name));
  const { document, window: dom } = parseHTML(fs.readFileSync(new URL(name, siteRoot), 'utf8'));
  const events = [], checkouts = [], redirects = [], focused = [], scrolled = [];
  location.assign = location.replace = target => { redirects.push(target); };
  // Supply the browser properties required by the real purchase and gift handlers.
  for (const element of document.querySelectorAll('*')) {
    element.focus = () => { focused.push(element); };
    element.scrollIntoView = options => { scrolled.push({element, options}); };
    // Linkedom calls target listeners in registration order, ignoring capture.
    // Browsers run capture listeners first, including the standalone test-mode
    // guard and the compact preview's replacement for the legacy click handler.
    const add = element.addEventListener.bind(element);
    const remove = element.removeEventListener.bind(element);
    const clicks = [];
    element.addEventListener = (type, listener, options) => {
      if (type !== 'click') return add(type, listener, options);
      for (const entry of clicks) remove(type, entry.listener, entry.options);
      clicks.push({listener, options, capture: options === true || options?.capture === true});
      clicks.sort((a,b) => Number(b.capture) - Number(a.capture));
      for (const entry of clicks) add(type, entry.listener, entry.options);
    };
    if (element.tagName === 'BUTTON') {
      const click = element.click.bind(element);
      element.click = () => { if (!element.disabled) click(); };
    }
  }
  for (const input of document.querySelectorAll('input')) input.checked = input.hasAttribute('checked');
  for (const select of document.querySelectorAll('select')) {
    Object.defineProperty(select, 'value', { writable: true, value: select.querySelector('option[selected], option')?.value });
  }
  const dialog = document.getElementById('giftRecoveryDialog');
  if (dialog) {
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new dom.Event('close')); };
  }
  const session = new Map(draft ? [['rich-gift-draft', JSON.stringify(draft)]] : []);
  const context = vm.createContext({
    document, location, URL, URLSearchParams, CustomEvent: dom.CustomEvent, Event: dom.Event,
    AbortSignal, crypto: webcrypto, navigator: { userAgent: 'offline-test' }, matchMedia: () => ({ matches: true }),
    sessionStorage: { setItem(k,v) { if (storageBlocked) throw Error("Storage unavailable"); session.set(k,v); }, getItem(k) { return session.get(k) ?? null; } },
    innerHeight: 1000, addEventListener() {}, setTimeout() {}, clearTimeout() {},
    fetch: async (input, options = {}) => {
      const endpoint = new URL(input).pathname.split('/').pop();
      if (endpoint === 'rich-edition-checkout') {
        if (options.method === 'POST') {
          checkouts.push({endpoint, payload:JSON.parse(options.body)});
          return Response.json({checkout_url:mockStripe});
        }
        return Response.json({active:offerActive, starts_at:'2026-11-26T23:00:00Z', ends_at:'2026-11-27T23:00:00Z',
          server_time:offerActive ? '2026-11-27T10:00:00Z' : '2026-11-24T10:00:00Z',
          prices:offerActive ? {'rich-gift':2450,gold:24950,platinum:99950,diamond:499950} : {'rich-gift':4900,gold:49900,platinum:199900,diamond:999900}
        });
      }
      if (endpoint === 'rich-analytics') {
        events.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      }
      if (['rich-gift-checkout','rich-gift-test-checkout'].includes(endpoint)) {
        checkouts.push({ endpoint, payload: JSON.parse(options.body) });
        if (staleGiftQuote) { offerActive = false; return Response.json({code:'price_changed'}, {status:409}); }
        return failedCheckout ? Response.json({ error: 'Fixture failure' }, { status: 503 }) : Response.json({
          checkout_url: mockStripe,
          ...(JSON.parse(options.body).prepare_recovery ? {recovery_token: recovery} : {})
        });
      }
      if (endpoint === 'rich-gift-redeem') return Response.json({ verified: true, paid: true, tier: 'rich-gift', name: 'Fixture recipient' });
      return Response.json({ error: 'Unavailable in this fixture' }, { status: 503 });
    }
  });
  context.window = context;
  // Ignore decorative homepage scripts. On other pages execute every local script.
  // Run deferred scripts after inline scripts, as a browser does.
  const scripts = [...document.querySelectorAll('script')].filter(script => name !== 'index.html' ||
    ['campaign.js','shop-offer.js'].includes(script.getAttribute('src')?.split('?')[0]) || script.textContent.includes('/rich-analytics'));
  scripts.sort((a,b) => Number(a.hasAttribute('defer')) - Number(b.hasAttribute('defer')));
  for (const script of scripts) {
    const src = script.getAttribute('src');
    let source = script.textContent;
    if (src) {
      const asset = new URL(src, location);
      assert.equal(asset.origin, origin);
      assert.ok(['/campaign.js','/shop-offer.js','/gift-ad-measure.js','/gift-purchase.js'].includes(asset.pathname));
      source = fs.readFileSync(new URL(asset.pathname.slice(1), siteRoot), 'utf8');
    }
    vm.runInContext(source, context, { filename: src || name });
  }
  function link(selector) {
    const anchor = document.querySelector(selector);
    assert.ok(anchor, 'Missing link: ' + selector);
    return new URL(anchor.getAttribute('href'), location).href;
  }
  async function submit() {
    const recipient = document.querySelector('#name');
    recipient.value = 'Fixture recipient';
    recipient.dispatchEvent(new dom.Event('input', {bubbles:true}));
    if (document.body.classList.contains('gift-purchase-flow')) document.querySelector('#preview').click();
    document.querySelector('#buyRichGift').click();
    await settle();
  }
  return { document, events, checkouts, redirects, link, submit, focused, scrolled };
}

test('tagged home → gift explainer → checkout, without leaking the full URL or a personal value', async () => {
  const home = render('/?' + tags + '&fbclid=mock-click&email=mock-personal-value');
  assert.deepEqual(home.events, [{ event: 'page_view', page: 'home', campaign_ad: ad }]);
  for (const a of home.document.querySelectorAll('a[href*="buy.stripe.com"], a[href*="admin.html"], a[href*="vault.html"]')) {
    assert.equal(new URL(a.href, origin).searchParams.has('trb_ad'), false);
  }
  const explainerUrl = home.link('.gift-feature__link');
  assert.equal(explainerUrl, origin + '/rich-gift.html?trb_ad=' + ad);
  const explainer = render(explainerUrl);
  assert.deepEqual(explainer.events, [{event:'page_view',page:'rich-gift',campaign_ad:ad}]);
  const giftUrl = explainer.link('a.button[href*="gift.html?tier="]');
  assert.equal(giftUrl, origin + '/gift.html?tier=rich-gift&trb_ad=' + ad);
  const gift = render(giftUrl);
  await gift.submit();
  assert.deepEqual(gift.checkouts, [{ endpoint: 'rich-gift-checkout', payload: {
    recipient: 'Fixture recipient', sender: '', message: defaultDedication, expected_amount_cents:4900, campaign_ad: ad, wall_opt_in: false, wall_alias: null
  } }]);
  assert.deepEqual(gift.redirects, [mockStripe]);
  assert.deepEqual(gift.events, [
    {event:'page_view',page:'gift',campaign_ad:ad},
    {event:'gift_personalize_start',page:'gift',campaign_ad:ad},
    {event:'gift_checkout_click',page:'gift',campaign_ad:ad}
  ]);
});

test('an ordinary visit and its checkout have no ad association', async () => {
  const home = render('/');
  assert.deepEqual(home.events, [{ event: 'page_view', page: 'home' }]);
  const url = home.link('.hero__gift-cta');
  assert.equal(url, origin + '/gift.html?tier=rich-gift');
  const gift = render(url);
  await gift.submit();
  assert.equal(gift.checkouts.length, 1);
  assert.equal(Object.hasOwn(gift.checkouts[0].payload, 'campaign_ad'), false);
  assert.deepEqual(gift.redirects, [mockStripe]);
});

test('a buyer can save the private confirmation link before paying at either price', async () => {
  for (const offerActive of [false, true]) {
    const page = render('/gift.html?tier=rich-gift&' + tags, {offerActive});
    await settle();
    page.document.getElementById('prepareRecovery').checked = true;
    await page.submit();
    const dialog = page.document.getElementById('giftRecoveryDialog');
    assert.equal(dialog.open, true);
    assert.deepEqual(page.redirects, []);
    assert.equal(page.checkouts[0].payload.prepare_recovery, true);
    assert.equal(page.checkouts[0].payload.expected_amount_cents, offerActive ? 2450 : 4900);
    await page.document.getElementById('beforeGiftCopy').onclick();
    assert.equal(page.document.getElementById('beforeGiftNote').textContent,
      'Copy and save this private link: ' + origin + '/gift.html?order=' + recoveryToken);
    assert.equal(JSON.stringify(page.events).includes(recoveryToken), false);
    await page.document.getElementById('continueGiftCheckout').onclick();
    assert.deepEqual(page.redirects, [mockStripe]);
    assert.equal(page.checkouts.length, 1);
  }
});

test('missing or malformed recovery does not redirect automatically or offer an unsafe link', async () => {
  for (const recovery of [null, 'https://example.invalid/']) {
    const page = render('/gift.html?tier=rich-gift', {recovery});
    page.document.getElementById('prepareRecovery').checked = true;
    await page.submit();
    assert.deepEqual(page.redirects, []);
    assert.equal(page.document.getElementById('beforeGiftCopy').hidden, true);
    assert.equal(page.document.getElementById('beforeGiftDownload').hidden, true);
    assert.match(page.document.getElementById('beforeGiftNote').textContent, /unavailable/);
    page.document.getElementById('cancelGiftCheckout').onclick();
    assert.equal(page.document.getElementById('buyRichGift').disabled, false);
    assert.equal(page.document.getElementById('giftRecoveryDialog').open, false);
    assert.deepEqual(page.redirects, []);
  }
});

test('private and ambiguous landing URLs leave events and purchase links untagged', () => {
  for (const suffix of ['&gift_token=mock-private', '&utm_term=london', '&order=mock-private', '#gift=mock-private']) {
    const home = render('/?' + tags + suffix);
    assert.equal(new URL(home.link('.hero__gift-cta')).searchParams.has('trb_ad'), false);
    assert.deepEqual(home.events, [{ event: 'page_view', page: 'home' }]);
  }
});

test('a verified private gift still reports its existing open and reveal without campaign fields', async () => {
  const token = '00000000-0000-4000-8000-000000000001';
  const gift = render('/open-gift.html?gift_token=' + token + '&' + tags);
  await settle();
  gift.document.querySelector('#envelope').click();
  assert.deepEqual(gift.events, [
    { event: 'page_view', page: 'open-gift' },
    { event: 'gift_open', page: 'open-gift', kind: 'paid', id: token },
    { event: 'gift_reveal', page: 'open-gift', kind: 'paid', id: token }
  ]);
  assert.deepEqual(gift.checkouts, []);
});

test('a failed checkout after cancellation remains retryable without a purchase event', async () => {
  const gift = render('/gift.html?tier=rich-gift&checkout=cancelled&trb_ad=' + ad, { failedCheckout: true });
  assert.match(gift.document.querySelector('#checkoutNote').textContent, /closed/i);
  await gift.submit();
  assert.equal(gift.checkouts[0].payload.campaign_ad, ad);
  assert.match(gift.document.querySelector('#checkoutNote').textContent, /could not confirm/i);
  assert.equal(gift.document.querySelector('#buyRichGift').disabled, false);
  assert.deepEqual(gift.redirects, []);
  assert.deepEqual(gift.events, ['gift_personalize_start','gift_checkout_click'].map(event => ({event,page:'gift',campaign_ad:ad})));
});

test('the direct gift CTA keeps the tag but an incomplete form never starts checkout', async () => {
  const home = render('/?' + tags);
  const gift = render(home.link('.hero__gift-cta'));
  gift.document.querySelector('#buyRichGift').click();
  await settle();
  assert.deepEqual(gift.checkouts, []);
  assert.match(gift.document.querySelector('#checkoutNote').textContent, /enter the recipient/i);
  await gift.submit();
  assert.equal(gift.checkouts[0].payload.campaign_ad, ad);
});

test('Black Friday displays verified prices on the three purchase pages and sends the quoted Gift amount', async () => {
  const home = render('/', {offerActive:true});
  const overview = render('/rich-gift.html', {offerActive:true});
  const gift = render('/gift.html?tier=rich-gift', {offerActive:true});
  await settle();
  for (const page of [home,overview,gift]) assert.equal(page.document.querySelector('[data-bf-banner]').hidden,false);
  assert.equal(overview.document.querySelector('.price ins').textContent, '€24.50');
  assert.deepEqual([...home.document.querySelectorAll('.tier__price ins')].map(x=>x.textContent), ['€249.50','€999.50','€4,999.50']);
  assert.match(gift.document.querySelector('#buyRichGift').textContent,/€24.50/);
  await gift.submit();
  assert.equal(gift.checkouts[0].payload.expected_amount_cents,2450);
});

test('a stale Black Friday Gift price restores the current quote and retains the dedication', async () => {
  const gift = render('/gift.html?tier=rich-gift', {offerActive:true,staleGiftQuote:true});
  await settle();
  gift.document.querySelector('#message').value='You asked for nothing.';
  await gift.submit();
  assert.deepEqual(gift.redirects,[]);
  assert.match(gift.document.querySelector('#checkoutNote').textContent,/price has changed/i);
  assert.match(gift.document.querySelector('#buyRichGift').textContent,/€49/);
  assert.equal(gift.document.querySelector('#message').value,'You asked for nothing.');
});

test('the promotional edition CTA uses the selected product and an idempotency key while the regular URL remains available outside the offer', async () => {
  const gift = render('/gift.html?tier=platinum', {offerActive:true});
  await settle();
  const tier = gift.document.getElementById('tier');
  tier.value = 'diamond';
  tier.dispatchEvent(new gift.document.defaultView.Event('change'));
  assert.match(gift.document.getElementById('editionPurchaseLink').textContent, /4,999\.50/);
  assert.equal(gift.link('#editionPurchaseLink'),origin + '/gift.html?tier=diamond#editionCheckoutBox');
  gift.document.getElementById('editionPurchaseLink').click();
  await settle();
  assert.equal(gift.checkouts[0].endpoint,'rich-edition-checkout');
  assert.equal(gift.checkouts[0].payload.edition,'diamond');
  assert.match(gift.checkouts[0].payload.request_id,/^[0-9a-f-]{36}$/);
  assert.deepEqual(gift.redirects,[mockStripe]);
  const regular = render('/gift.html?tier=gold');
  await settle();
  assert.equal(regular.link('#editionPurchaseLink'),'https://buy.stripe.com/9B67sMabl99RcJV4IR9AA0n');
  assert.equal(regular.document.querySelector('[data-bf-banner]').hidden,true);
});

test('direct creative links retain only the approved ad across landing and purchase', async () => {
  for (const code of ['envelope-v2-london', 'button-v2-london']) {
    const utm = new URLSearchParams({utm_source:'meta', utm_medium:'paid_social', utm_campaign:'christmas_2026', utm_content:code, utm_term:'london', fbclid:'private-click-id'});
    const offer = render('/rich-gift.html?' + utm);
    assert.deepEqual(offer.events, [{event:'page_view',page:'rich-gift',campaign_ad:code}]);
    const url = offer.link('a.button[href*="gift.html?tier="]');
    assert.equal(url, origin + '/gift.html?tier=rich-gift&trb_ad=' + code);
    for (const entry of [url, '/gift.html?tier=rich-gift&' + utm]) {
      const gift = render(entry, {storageBlocked:true});
      const name = gift.document.getElementById('name');
      for (const value of ['E','Example recipient']) {
        name.value = value;
        name.dispatchEvent(new gift.document.defaultView.Event('input'));
      }
      await gift.submit();
      assert.deepEqual(gift.events, ['page_view','gift_personalize_start','gift_checkout_click']
        .map(event => ({event,page:'gift',campaign_ad:code})));
      assert.equal(gift.checkouts[0].payload.campaign_ad,code);
      assert.deepEqual(gift.redirects,[mockStripe]);
    }
  }
});

test('private order, referral, edition and test entry pages do not enter the paid gift funnel', () => {
  for (const extra of ['order=mock-private','stripe_test=1','referral=mock-private','tier=gold','tier=diamond','gift_token=token','#gift=sample']) {
    const page = render('/gift.html?' + tags + '&' + extra);
    assert.deepEqual(page.events,[]);
  }
});

test('multiple attempts at an incomplete or failed purchase count as one click per loaded form', async () => {
  const page = render('/gift.html?tier=rich-gift&trb_ad=' + ad, {failedCheckout:true});
  const button = page.document.getElementById('buyRichGift');
  button.click(); button.click();
  await page.submit(); await page.submit();
  assert.deepEqual(page.events.map(x=>x.event), ['page_view','gift_personalize_start','gift_checkout_click']);
  assert.equal(page.checkouts.length,2);
});

test('organic Gift navigation, cancellation and repeated checkout use one editorial label', async () => {
  const utm = 'utm_source=pinterest&utm_medium=organic_social&utm_campaign=christmas_2026&utm_content=day-01';
  const id = 'pinterest_christmas_2026_day-01';
  const article = render('/rich-gift.html?' + utm);
  assert.deepEqual(article.events.filter(e => e.organic_post_id), [
    {event:'organic_landing',page:'rich-gift',organic_post_id:id}]);
  const formUrl = article.link('.button');
  assert.equal(new URL(formUrl).searchParams.get('trb_post'), id);
  for (const url of [formUrl,formUrl + '&checkout=cancelled']) {
    const gift = render(url, {failedCheckout:true});
    await gift.submit();
    await gift.submit();
    assert.equal(gift.checkouts.length, 2);
    assert.ok(gift.checkouts.every(c => c.payload.organic_post_id === id && !c.payload.campaign_ad));
    assert.deepEqual(gift.events.filter(e => e.organic_post_id), [
      {event:'organic_checkout_click',page:'gift',organic_post_id:id}]);
    const generic = gift.events.filter(e => !e.organic_post_id);
    const expected = ['gift_personalize_start','gift_checkout_click'].map(event => ({event,page:'gift'}));
    if (url === formUrl) expected.unshift({event:'page_view',page:'gift'});
    assert.deepEqual(generic, expected);
  }
  const overview = render('/rich-gift.html?trb_post=' + id);
  assert.deepEqual(overview.events, [{event:'page_view',page:'rich-gift'}]);
  const edition = render('/gift.html?tier=gold&trb_post=' + id);
  assert.deepEqual(edition.events, []);
});

test('ordinary edition Payment Links and Black Friday checkout keep the originating post', async () => {
  const id = 'facebook_black_friday_2026_black-friday';
  const home = render('/?utm_source=facebook&utm_medium=organic_social&utm_campaign=black_friday_2026&utm_content=black-friday');
  await settle();
  for (const edition of ['gold','platinum','diamond']) {
    const link = new URL(home.link('[data-edition-pay="' + edition + '"]'));
    assert.equal(link.origin, 'https://buy.stripe.com');
    assert.equal(link.searchParams.toString(), 'client_reference_id=trb_org_' + id);
  }
  const gift = render('/gift.html?tier=gold&trb_post=' + id, {offerActive:true});
  await settle();
  const select = gift.document.getElementById('tier');
  select.value = 'diamond';
  select.dispatchEvent(new gift.document.defaultView.Event('change'));
  const url = new URL(gift.link('#editionPurchaseLink'));
  assert.equal(url.searchParams.get('trb_post'), id);
  assert.equal(url.hash, '#editionCheckoutBox');
  gift.document.getElementById('editionPurchaseLink').click();
  await settle();
  assert.equal(gift.checkouts[0].endpoint, 'rich-edition-checkout');
  assert.equal(gift.checkouts[0].payload.organic_post_id, id);
  assert.equal(gift.checkouts[0].payload.edition, 'diamond');
  assert.deepEqual(gift.events.filter(e => e.organic_post_id), [
    {event:'organic_checkout_click',page:'gift',organic_post_id:id}]);
  assert.deepEqual(gift.redirects, [mockStripe]);
});

test('one preview click opens the gift and its original checkout preserves price, attribution and double-click protection', async () => {
  for (const offerActive of [false, true]) {
    const {document, checkouts, redirects, events} = render('/gift.html?tier=rich-gift&' + tags, {offerActive});
    await settle();
    const get = id => document.getElementById(id);
    const expectedPrice = offerActive ? '€24.50' : '€49';
    assert.equal(document.body.classList.contains('gift-purchase-flow'), true);
    assert.equal(document.body.classList.contains('gift-preview-ready'), false);
    assert.equal(get('envelope').disabled, true);
    assert.equal(document.querySelectorAll('#buyRichGift').length, 1);
    assert.equal(get('richGiftCheckoutBox').parentNode, document.querySelector('.stage'));
    assert.equal(get('giftRecoveryDialog').closest('details'), null);
    for (const [id, value] of [['name','Alex'],['sender','Sam'],['message','A personal dedication']]) {
      get(id).value = value;
      get(id).dispatchEvent(new document.defaultView.Event('input'));
    }
    get('preview').click();
    assert.equal(document.body.classList.contains('gift-preview-ready'), true);
    assert.equal(get('envelope').classList.contains('open'), true);
    assert.equal(get('giftFullText').hidden, false);
    assert.equal(get('giftFullName').textContent, 'Alex');
    assert.equal(get('giftFullMessage').textContent, 'A personal dedication');
    assert.equal(get('giftFullSender').textContent, 'A GIFT FROM Sam');
    assert.equal(get('previewGiftPrice').textContent, expectedPrice);
    assert.equal(get('selectedGiftPrice').textContent, expectedPrice);
    assert.ok(get('buyRichGift').textContent.includes(expectedPrice));
    assert.equal(checkouts.length, 0);
    assert.deepEqual(redirects, []);
    get('buyRichGift').click();
    get('buyRichGift').click();
    await settle();
    assert.equal(checkouts.length, 1);
    assert.deepEqual(checkouts[0].payload, {
      sender:'Sam', recipient:'Alex', message:'A personal dedication',
      expected_amount_cents:offerActive ? 2450 : 4900, campaign_ad:ad, wall_opt_in:false, wall_alias:null,
    });
    assert.deepEqual(redirects, [mockStripe]);
    assert.deepEqual(events, ['page_view','gift_personalize_start','gift_checkout_click']
      .map(event => ({event, page:'gift', campaign_ad:ad})));
  }
});

test('an empty recipient cannot open the compact preview or start checkout', async () => {
  const {document, checkouts, redirects, focused} = render('/gift.html?tier=rich-gift');
  const get = id => document.getElementById(id);
  get('name').value = '   ';
  get('preview').click();
  assert.equal(document.body.classList.contains('gift-preview-ready'), false);
  assert.equal(get('envelope').classList.contains('open'), false);
  assert.equal(get('giftRecipientError').hidden, false);
  assert.equal(get('name').getAttribute('aria-invalid'), 'true');
  assert.equal(focused.at(-1), get('name'));
  get('buyRichGift').click();
  await settle();
  assert.deepEqual(checkouts, []);
  assert.deepEqual(redirects, []);
  get('name').value = 'Alex';
  get('name').dispatchEvent(new document.defaultView.Event('input'));
  assert.equal(get('giftRecipientError').hidden, true);
  assert.equal(get('name').hasAttribute('aria-invalid'), false);
  get('preview').click();
  assert.equal(document.body.classList.contains('gift-preview-ready'), true);
});

test('editing an opened preview keeps the displayed gift and checkout draft in sync', async () => {
  const {document, checkouts, focused, scrolled} = render('/gift.html?tier=rich-gift');
  const get = id => document.getElementById(id);
  get('name').value = 'Before';
  get('preview').click();
  get('editPreviewMessage').click();
  assert.equal(focused.at(-1), get('message'));
  assert.equal(scrolled.at(-1).element, get('message'));
  for (const [id, value] of [['name','After'],['sender','A friend'],['message','The revised dedication']]) {
    get(id).value = value;
    get(id).dispatchEvent(new document.defaultView.Event('input'));
  }
  assert.equal(get('outName').textContent, 'After');
  assert.equal(get('giftFullName').textContent, 'After');
  assert.equal(get('outMessage').textContent, 'The revised dedication');
  assert.equal(get('giftFullMessage').textContent, 'The revised dedication');
  assert.equal(get('giftFullSender').textContent, 'A GIFT FROM A friend');
  get('buyRichGift').click();
  await settle();
  assert.equal(checkouts.length, 1);
  assert.equal(checkouts[0].payload.recipient, 'After');
  assert.equal(checkouts[0].payload.sender, 'A friend');
  assert.equal(checkouts[0].payload.message, 'The revised dedication');
});

test('the suggested dedication is saved exactly as previewed, including after clearing it before payment', async () => {
  for (const clearAfterPreview of [false, true]) {
    const {document, checkouts, redirects} = render('/gift.html?tier=rich-gift');
    const get = id => document.getElementById(id);
    get('name').value = 'Alex';
    get('message').value = '   ';
    const originalBuyButton = get('buyRichGift');
    get('preview').click();
    assert.equal(get('message').value, defaultDedication);
    assert.equal(get('outMessage').textContent, defaultDedication);
    assert.equal(get('giftFullMessage').textContent, defaultDedication);
    assert.deepEqual(checkouts, []);
    assert.deepEqual(redirects, []);
    if (clearAfterPreview) {
      get('message').value = '';
      get('message').dispatchEvent(new document.defaultView.Event('input', {bubbles:true}));
      assert.equal(get('giftFullMessage').textContent, defaultDedication);
      assert.deepEqual(checkouts, []);
    }
    assert.equal(get('buyRichGift'), originalBuyButton);
    assert.equal(document.querySelectorAll('#buyRichGift').length, 1);
    originalBuyButton.click();
    originalBuyButton.click();
    await settle();
    assert.equal(checkouts.length, 1);
    assert.equal(checkouts[0].endpoint, 'rich-gift-checkout');
    assert.equal(checkouts[0].payload.message, defaultDedication);
    assert.equal(checkouts[0].payload.message, get('message').value);
    assert.equal(checkouts[0].payload.message, get('giftFullMessage').textContent);
    assert.deepEqual(redirects, [mockStripe]);
  }
});

test('a missing optional wall alias opens its collapsed options and does not create a checkout', async () => {
  const {document, checkouts, focused} = render('/gift.html?tier=rich-gift');
  const get = id => document.getElementById(id);
  get('name').value = 'Alex';
  get('preview').click();
  const options = get('giftPurchaseOptions');
  assert.equal(options.hasAttribute('open'), false);
  assert.equal(get('wallOptIn').checked, false);
  assert.equal(get('prepareRecovery').checked, false);
  get('wallOptIn').checked = true;
  get('wallOptIn').dispatchEvent(new document.defaultView.Event('change'));
  options.open = false;
  get('buyRichGift').click();
  await settle();
  assert.equal(options.open, true);
  assert.equal(get('wallAliasWrap').hidden, false);
  assert.equal(focused.at(-1), get('wallAlias'));
  assert.deepEqual(checkouts, []);
  get('wallAlias').value = '  A quiet millionaire  ';
  get('buyRichGift').click();
  await settle();
  assert.equal(checkouts.length, 1);
  assert.equal(checkouts[0].payload.wall_opt_in, true);
  assert.equal(checkouts[0].payload.wall_alias, 'A quiet millionaire');
});

test('cancelled checkout restores the compact preview without another payment attempt', async () => {
  const draft = {recipient:'Alex', sender:'Sam', dedication:'Saved before leaving'};
  const {document, checkouts, redirects, events} = render('/gift.html?tier=rich-gift&checkout=cancelled&trb_ad=' + ad, {draft});
  const get = id => document.getElementById(id);
  assert.equal(document.body.classList.contains('gift-preview-ready'), true);
  assert.equal(get('envelope').classList.contains('open'), true);
  assert.equal(get('giftFullName').textContent, draft.recipient);
  assert.equal(get('giftFullMessage').textContent, draft.dedication);
  assert.equal(get('giftFullSender').textContent, 'A GIFT FROM ' + draft.sender);
  assert.match(get('checkoutNote').textContent, /checkout was closed/i);
  assert.deepEqual(checkouts, []);
  assert.deepEqual(redirects, []);
  assert.deepEqual(events, []);
  get('buyRichGift').click();
  await settle();
  assert.equal(checkouts.length, 1);
  assert.equal(checkouts[0].payload.campaign_ad, ad);
  assert.equal(checkouts[0].payload.message, draft.dedication);
});

test('the compact buyer flow stays off editions, receiver links and payment returns', () => {
  for (const suffix of ['?tier=gold', '?tier=platinum', '?tier=diamond', '?e=r&n=Alex',
    '?gift=sample', '#gift=sample', '?gift_token=fixture', '?complimentary=fixture',
    '?order=fixture', '?test_order=fixture', '?session_id=cs_live_fixture']) {
    const { document, checkouts } = render('/gift.html' + suffix);
    assert.equal(document.body.classList.contains('gift-purchase-flow'), false, suffix);
    assert.equal(document.getElementById('richGiftCheckoutBox').parentNode, document.querySelector('.form'), suffix);
    document.getElementById('envelope').click();
    assert.equal(document.getElementById('previewPurchaseActions').hidden, true, suffix);
    assert.equal(checkouts.length, 0, suffix);
  }
});

test('the compact Stripe test route can only call the simulated test checkout', async () => {
  const {document, checkouts, redirects, events} = render('/gift.html?tier=rich-gift&stripe_test=1');
  const get = id => document.getElementById(id);
  get('name').value = 'Sandbox recipient';
  get('message').value = 'No real payment';
  get('preview').click();
  assert.equal(document.body.classList.contains('gift-preview-ready'), true);
  assert.match(get('buyRichGift').textContent, /TEST CHECKOUT/);
  get('buyRichGift').click();
  await settle();
  assert.deepEqual(checkouts, [{endpoint:'rich-gift-test-checkout', payload:{recipient:'Sandbox recipient',sender:'',message:'No real payment'}}]);
  assert.deepEqual(redirects, [mockStripe]);
  assert.deepEqual(events, []);
});
