{
  const $ = (id) => document.getElementById(id);
  const btns = [...document.querySelectorAll('#local button, #cloud button')];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, still ? 0 : ms));
  const lit = (ids, on) => ids.forEach((i) => $(i).classList.toggle('lit', on));
  const ALL = ['n-browser', 'n-server', 'n-db', 'n-mods', 'w1', 'br', 'out'];
  let run = 0;

  async function send(b, auto) {
    const me = ++run;
    btns.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    lit(ALL, false);
    const kind = b.dataset.k,
      cloud = kind !== 'local',
      name = b.dataset.n;
    $('status').innerHTML = `Sending a message to <b>${name}</b>…`;
    lit(['n-browser'], true);
    await wait(450);
    if (me !== run) return;
    lit(['w1', 'n-server'], true);
    await wait(450);
    if (me !== run) return;
    lit(['br'], true);
    if (cloud) lit(['out'], true);
    if (kind !== 'cloud') lit(['n-mods'], true);
    await wait(600);
    if (me !== run) return;
    lit(['n-db'], true);
    $('status').innerHTML =
      kind === 'agent'
        ? `<b>${name}</b> runs on your computer and sends the message to Kiro for you. The chat is saved on your computer.`
        : cloud
          ? `<b>${name}</b> gets the request that you send, through the local server. The reply and the chat are saved on your computer.`
          : `<b>${name}</b> answers on your computer. With web search and remote tools off, nothing leaves the boundary. The chat is saved in SQLite.`;
    if (auto) {
      await wait(2600);
      if (me !== run) return;
    }
  }
  btns.forEach((b) => b.addEventListener('click', () => send(b, false)));

  async function tour() {
    const me = run;
    await send(btns[0], true);
    if (run !== me + 1) return;
    await send(
      btns.find((b) => b.dataset.n === 'OpenRouter'),
      true
    );
  }
  if (still) send(btns[0], false);
  else {
    const io = new IntersectionObserver(
      (es) => {
        if (es[0].isIntersecting) {
          io.disconnect();
          tour();
        }
      },
      { threshold: 0.4 }
    );
    io.observe($('n-browser'));
  }

  // Questions panel
  const QS = [
    {
      tab: 'Use case',
      q: 'What would you like to use me for, so that I can fit my answers to your needs?',
      o: [
        [
          'Coding and technical work',
          'Programming, debugging, explaining technical ideas, and building tools.',
        ],
        [
          'Writing and communication',
          'Drafting, editing, summarizing, brainstorming, and making text clearer.',
        ],
        [
          'Learning and research',
          'Explaining topics, answering questions, and helping you study an idea.',
        ],
        [
          'Everyday tasks and planning',
          'Planning projects, organizing information, and solving practical problems.',
        ],
      ],
    },
    {
      tab: 'Answer style',
      q: 'How should I write my answers?',
      o: [
        ['Short and direct', 'The answer first, then only the key points.'],
        ['Detailed, with examples', 'Full explanations with code or worked examples.'],
        ['Step by step', 'Numbered steps that you can follow in order.'],
      ],
    },
  ];
  const ans = QS.map(() => ({ i: -1, other: '' }));
  let cur = 0;
  const tabs = $('tabs'),
    opts = $('opts'),
    othin = $('othin'),
    oth = $('oth');
  const label = (k) => (ans[k].i >= 0 ? QS[k].o[ans[k].i][0] : ans[k].other.trim());
  function draw(focus) {
    const q = QS[cur];
    tabs.innerHTML = QS.map(
      (x, k) =>
        `<button class="tab${label(k) ? ' done' : ''}" role="tab" type="button" aria-selected="${k === cur}" tabindex="${k === cur ? 0 : -1}" data-k="${k}"><span class="ck" aria-hidden="true">✓</span>${x.tab}</button>`
    ).join('');
    $('qq').textContent = q.q;
    opts.innerHTML = q.o
      .map(
        ([t, d], i) =>
          `<button class="opt" role="radio" type="button" aria-checked="${ans[cur].i === i}" tabindex="-1" data-i="${i}"><span class="no" aria-hidden="true">${i + 1}</span><b>${t}</b><small>${d}</small></button>`
      )
      .join('');
    const n = q.o.length + 1;
    $('othno').textContent = n;
    othin.value = ans[cur].other;
    oth.classList.toggle('on', ans[cur].i < 0 && !!ans[cur].other.trim());
    const items = [...opts.children];
    (items[Math.max(0, ans[cur].i)] || items[0]).tabIndex = 0;
    $('pos').textContent = `${cur + 1} of ${QS.length}`;
    $('back').hidden = cur === 0;
    $('next').textContent = cur === QS.length - 1 ? 'Submit' : 'Next';
    if (focus) (items[Math.max(0, ans[cur].i)] || items[0]).focus();
  }
  function pick(i) {
    ans[cur].i = i;
    ans[cur].other = '';
    draw(true);
  }
  function go(k) {
    if (k >= 0 && k < QS.length) {
      cur = k;
      draw(true);
    }
  }
  function next() {
    if (cur < QS.length - 1) return go(cur + 1);
    $('wr').innerHTML =
      'Questions · ' +
      QS.map(
        (x, k) =>
          `${x.tab}: <b>${(label(k) || 'No answer').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])}</b>`
      ).join(' · ');
    $('rtxt').textContent =
      'Thanks. I will fit my answers to that. What would you like to start with?';
    $('demo').classList.add('sent');
    $('again').focus();
  }
  opts.addEventListener('click', (e) => {
    const b = e.target.closest('.opt');
    if (b) pick(+b.dataset.i);
  });
  tabs.addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (b) go(+b.dataset.k);
  });
  othin.addEventListener('input', () => {
    ans[cur].other = othin.value;
    if (othin.value.trim()) ans[cur].i = -1;
    const f = document.activeElement;
    draw(false);
    f.focus();
  });
  $('next').addEventListener('click', next);
  $('back').addEventListener('click', () => go(cur - 1));
  $('again').addEventListener('click', () => {
    ans.forEach((a) => {
      a.i = -1;
      a.other = '';
    });
    cur = 0;
    $('demo').classList.remove('sent');
    draw(true);
  });
  document.querySelector('.qp').addEventListener('keydown', (e) => {
    const items = [...opts.children],
      inInput = e.target === othin;
    const at = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const all = [...items, othin],
        j = inInput ? items.length : at;
      const t = all[Math.min(all.length - 1, Math.max(0, j + (e.key === 'ArrowDown' ? 1 : -1)))];
      items.forEach((x) => (x.tabIndex = -1));
      if (t !== othin) t.tabIndex = 0;
      t.focus();
    } else if (!inInput && /^[1-5]$/.test(e.key)) {
      // Without this, the digit goes into Other after the focus moves there
      e.preventDefault();
      const i = +e.key - 1;
      if (i < items.length) pick(i);
      else othin.focus();
    } else if (!inInput && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      go(cur + (e.key === 'ArrowRight' ? 1 : -1));
    } else if (e.key === 'Enter' && (inInput || at >= 0)) {
      e.preventDefault();
      if (at >= 0 && ans[cur].i !== at) pick(at);
      else next();
    }
  });
  draw(false);
  let left = 9 * 60 + 44,
    ticking = false;
  const tickIo = new IntersectionObserver((es) => {
    if (!es[0].isIntersecting || ticking) return;
    ticking = true;
    setInterval(() => {
      if ($('demo').classList.contains('sent') || left <= 0) return;
      left--;
      $('clock').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      $('tm').classList.toggle('warn', left < 60);
    }, 1000);
  });
  tickIo.observe($('demo'));

  for (const b of document.querySelectorAll('.copy'))
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(b.previousElementSibling.textContent);
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Select and copy';
      }
      setTimeout(() => (b.textContent = 'Copy'), 1600);
    });
}
