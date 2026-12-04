// (i) tips: a small info icon beside something that isn't obvious, explaining what it is, what it
// does and how to use it. infoTip(text) returns the button; pointing at it or focusing it shows the
// tip after a moment (at once while another was just open), a click or tap pins it, and Escape,
// clicking elsewhere or moving away closes it. One tip shows at a time, under the icon (above it
// when there's no room), kept inside the window. A blank line in the text starts a new paragraph.
function infoTip(text, label){
  return `<button type="button" class="itip" aria-label="${escapeHtml(label || 'What is this?')}" aria-expanded="false" data-tip="${escapeHtml(text)}">${icon('info')}</button>`;
}

const ITIP = { el: null, btn: null, timer: 0, pinned: false, lastHide: 0 };
function itipPop(){
  if(ITIP.el && ITIP.el.isConnected) return ITIP.el;
  const el = document.createElement('div');
  el.id = 'itipPop'; el.setAttribute('role', 'tooltip');
  document.body.appendChild(el);
  return (ITIP.el = el);
}
function itipShow(btn){
  clearTimeout(ITIP.timer);
  if(ITIP.btn && ITIP.btn !== btn) ITIP.btn.setAttribute('aria-expanded', 'false');
  const el = itipPop(), text = btn.getAttribute('data-tip') || btn.getAttribute('data-hovertip') || '';
  el.innerHTML = text.split(/\n\s*\n/).map(p => `<p>${escapeHtml(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
  el.classList.remove('on'); el.style.display = 'block';
  // data-tipanchor (Nov 30): place it by a larger thing the icon sits in (an (i) in a menu item: beside the item, not over the menu)
  const anc = btn.getAttribute('data-tipanchor'), at = (anc && btn.closest(anc)) || btn;
  const r = at.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, pad = 8, side = btn.getAttribute('data-tipside');
  if(side === 'left' || side === 'right'){
    // beside it (Nov 27: a menu's items, so the tip doesn't cover the next one); the other side when there's no room
    let left = side === 'left' ? r.left - 10 - w : r.right + 10;
    if(left < pad || left + w > innerWidth - pad) left = side === 'left' ? r.right + 10 : r.left - 10 - w;
    el.style.left = Math.max(pad, Math.min(innerWidth - w - pad, left)) + 'px';
    el.style.top = Math.max(pad, Math.min(innerHeight - h - pad, r.top + r.height / 2 - h / 2)) + 'px';
    el.dataset.side = side;
  } else {
    const left = Math.max(pad, Math.min(innerWidth - w - pad, r.left + r.width / 2 - w / 2));
    const below = r.bottom + 8 + h <= innerHeight - pad;
    el.style.left = left + 'px';
    el.style.top = (below ? r.bottom + 8 : Math.max(pad, r.top - 8 - h)) + 'px';
    el.dataset.side = below ? 'below' : 'above';
  }
  btn.setAttribute('aria-expanded', 'true'); btn.setAttribute('aria-describedby', 'itipPop');
  ITIP.btn = btn;
  requestAnimationFrame(() => el.classList.add('on'));
}
function itipHide(){
  clearTimeout(ITIP.timer);
  if(ITIP.btn){ ITIP.btn.setAttribute('aria-expanded', 'false'); ITIP.btn.removeAttribute('aria-describedby'); }
  if(ITIP.el && ITIP.btn) ITIP.lastHide = Date.now();
  ITIP.btn = null; ITIP.pinned = false;
  if(ITIP.el){ ITIP.el.classList.remove('on'); ITIP.el.style.display = 'none'; }
}
// [data-hovertip] (Nov 23): the same tip on hover or keyboard focus for something that does its own
// thing on click (the Focus mark and pill), so a click never pins it.
const ITIP_SEL = '.itip, [data-hovertip]';
document.addEventListener('mouseover', e => {
  const b = e.target.closest && e.target.closest(ITIP_SEL);
  if(!b || b === ITIP.btn || ITIP.pinned) return;
  clearTimeout(ITIP.timer);
  // the first tip waits a moment; the next ones open straight away. A button that is its own tip
  // (data-tipdelay, Nov 25: Plan with Claude) always waits its time, so passing over it shows nothing.
  const quick = ITIP.btn || Date.now() - ITIP.lastHide < 700, own = Number(b.getAttribute('data-tipdelay')) || 0;
  ITIP.timer = setTimeout(() => itipShow(b), own || (quick ? 0 : 280));
});
document.addEventListener('mouseout', e => {
  const b = e.target.closest && e.target.closest(ITIP_SEL);
  if(!b || ITIP.pinned || (e.relatedTarget && b.contains(e.relatedTarget))) return;
  clearTimeout(ITIP.timer);
  if(ITIP.btn === b) itipHide();
});
document.addEventListener('focusin', e => { const b = e.target.closest && e.target.closest(ITIP_SEL); if(b && b.matches(':focus-visible')) itipShow(b); });
document.addEventListener('focusout', e => { const b = e.target.closest && e.target.closest(ITIP_SEL); if(b && ITIP.btn === b && !ITIP.pinned) itipHide(); });
// a click or tap pins it open (and never reaches the row or header it sits in)
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('.itip');
  if(b){
    e.preventDefault(); e.stopPropagation();
    if(ITIP.btn === b && ITIP.pinned) itipHide(); else { itipShow(b); ITIP.pinned = true; }
    return;
  }
  clearTimeout(ITIP.timer);   // a tip still waiting to show doesn't show after a click
  if(ITIP.pinned) itipHide();
  else if(ITIP.btn && ITIP.btn.hasAttribute('data-hovertip')) itipHide();   // a click on the Focus pill: its tip goes
}, true);
document.addEventListener('keydown', e => { if(e.key === 'Escape' && ITIP.btn){ e.stopPropagation(); itipHide(); } }, true); // only the tip closes
addEventListener('scroll', () => { if(ITIP.btn) itipHide(); }, true);
addEventListener('resize', () => { if(ITIP.btn) itipHide(); });
