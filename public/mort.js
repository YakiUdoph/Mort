// Motion, dragging, and plus and minus. Every step works without this file.
{
  const $ = (s, r = document) => r.querySelector(s);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  /* Welcome: drag between the two gyms */
  const stage = $('#stage');
  if (stage) {
    const range = $('#seam');
    let x = 50, sweep = 0, drag = false;
    const setX = (v) => {
      x = Math.max(4, Math.min(96, v));
      stage.style.setProperty('--x', `${x}%`);
      range.value = Math.round(x);
    };
    const at = (e) => {
      const r = stage.getBoundingClientRect();
      return ((e.clientX - r.left) / r.width) * 100;
    };
    stage.classList.add('live');
    stage.addEventListener('pointerdown', (e) => {
      if (e.button || e.target.closest('.pane')) return;
      drag = true;
      cancelAnimationFrame(sweep);
      stage.classList.add('drag');
      stage.setPointerCapture(e.pointerId);
      if (e.pointerType === 'mouse') setX(at(e));
    });
    stage.addEventListener('pointermove', (e) => {
      if (drag) return setX(at(e));
      if (e.pointerType !== 'mouse' || calm.matches) return;
      const r = stage.getBoundingClientRect();
      stage.style.setProperty('--px', `${((e.clientX - r.left) / r.width - 0.5) * -18}px`);
      stage.style.setProperty('--py', `${((e.clientY - r.top) / r.height - 0.5) * -10}px`);
    });
    for (const t of ['pointerup', 'pointercancel']) {
      stage.addEventListener(t, () => {
        drag = false;
        stage.classList.remove('drag');
      });
    }
    range.addEventListener('input', () => {
      cancelAnimationFrame(sweep);
      setX(+range.value);
    });
    // Anything reached with the keyboard must be visible, so the line goes back to the middle.
    stage.addEventListener('focusin', (e) => {
      if (drag || !e.target.matches('.pane *')) return;
      cancelAnimationFrame(sweep);
      setX(50);
    });
    // The example's links work on their own. Here they change the step in place, so the plates can move.
    stage.addEventListener('click', (e) => {
      const link = e.target.closest('a[data-step]');
      if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      stage.dataset.step = link.dataset.step;
      $(`.s${link.dataset.step} a`, stage)?.focus({ preventScroll: true });
    });
    // One slow pass that shows the line can move.
    if (!calm.matches && stage.dataset.step === '0' && !location.hash) {
      const from = 84;
      let start = 0;
      setX(from);
      const tick = (t) => {
        start ||= t;
        const k = Math.min(1, (t - start) / 1900);
        setX(from + (50 - from) * (1 - (1 - k) ** 4));
        if (k < 1) sweep = requestAnimationFrame(tick);
      };
      sweep = requestAnimationFrame(tick);
    }
  }

  /* Plus and minus. An empty weight stays empty until one of them is pressed. */
  const weight = $('.step input[name=weight]');
  if (weight) {
    for (const b of document.querySelectorAll('button[data-step]')) {
      b.hidden = false;
      b.addEventListener('click', () => {
        const by = $('[name=unit][value=lb]').checked ? 2.5 : 1;
        const now = parseFloat(weight.value.replace(',', '.')) || 0;
        weight.value = String(Math.round(Math.max(0, Math.min(2000, now + by * b.dataset.step)) * 100) / 100);
      });
    }
  }

  /* While Hevy answers */
  const dock = $('#dock');
  const say = dock && [$('b', dock), $('p', dock)];
  const before = say?.map((e) => e.textContent);
  document.addEventListener('submit', (e) => {
    const text = e.target.dataset.busy?.split('|');
    if (text && dock?.contains(e.target)) {
      dock.classList.add('busy');
      say.forEach((el, i) => { el.textContent = text[i]; });
    } else e.submitter?.classList.add('wait');
  });
  // Links wait as well. One that stays on this page only has to close the menu.
  const menu = $('#menu');
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[href]');
    if (!link || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || link.origin !== location.origin) return;
    if (link.hash && link.pathname + link.search === location.pathname + location.search) menu.open = false;
    else link.classList.add('wait');
  });
  addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    menu.open = false;
    for (const b of document.querySelectorAll('.wait')) b.classList.remove('wait');
    dock?.classList.remove('busy');
    say?.forEach((el, i) => { el.textContent = before[i]; });
  });

  /* The details after a save stay folded on a phone, so the exercises come first */
  const fold = $('.fold');
  if (fold && innerWidth > 860) fold.open = true;

  /* Bring what matters into view */
  const behavior = calm.matches ? 'auto' : 'smooth';
  const row = $('.rows .now');
  if (row && !$('.memo.alert')) {
    const r = row.getBoundingClientRect();
    if (r.bottom > innerHeight - (dock?.offsetHeight ?? 0) - 24) row.scrollIntoView({ block: 'center', behavior });
  }
  const chips = $('.pickrow'), chip = $('.chip[aria-pressed=true]');
  const center = (c) => { chips.scrollLeft = c.offsetLeft - (chips.clientWidth - c.offsetWidth) / 2; };
  if (chips && chip) center(chip);
  chips?.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) center(e.target); });
}
