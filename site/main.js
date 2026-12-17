{
  const Q = 'What is new in version 2.1.0?';
  const A = [
    'Version 2.1.0 adds **Splash** as the tenth provider. Splash is a local inference engine for Apple silicon Macs, M3 or later.',
    'Splash replies stream with their reasoning, and they can use web search, MCP tools, the thinking effort, images, and PDFs. It is local, so the cost of each reply shows Free.',
  ];
  const $ = (id) => document.getElementById(id);
  const feed = $('feed'),
    txt = $('txt'),
    comp = $('comp'),
    hello = $('hello');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Reduced motion: no timers, so the final state paints at once, with no steps between
  const wait = (ms) => (still ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));
  const md = (s) => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  let run = 0;
  const lift = () => {
    const r = comp.parentNode.getBoundingClientRect();
    return (r.height - comp.offsetHeight) / 2 - 18;
  };
  const centre = () => {
    comp.style.transition = 'none';
    comp.style.transform = `translateY(${-lift()}px)`;
    void comp.offsetWidth;
    comp.style.transition = '';
  };

  async function play() {
    const me = ++run;
    feed.innerHTML = '';
    hello.style.opacity = 1;
    comp.style.transform = '';
    txt.className = 'txt ph';
    txt.textContent = 'What would you like to know?';
    centre();
    await wait(900);
    if (me !== run) return;
    txt.className = 'txt';
    txt.innerHTML = '<span id="typed"></span><span class="caret"></span>';
    for (let i = 1; i <= Q.length; i++) {
      if (me !== run) return;
      $('typed').textContent = Q.slice(0, i);
      await wait(42);
    }
    await wait(450);
    if (me !== run) return;
    txt.className = 'txt ph';
    txt.textContent = 'What would you like to know?';
    hello.style.opacity = 0;
    comp.style.transform = '';
    feed.innerHTML = `<div class="q">${Q}</div><div class="work"><span id="w1">Thinking…</span></div><div class="ans" id="ans"></div>`;
    await wait(1300);
    if (me !== run) return;
    $('w1').textContent = 'Searching “Local LLM UI 2.1.0”';
    await wait(1200);
    if (me !== run) return;
    $('w1').innerHTML = '<b>Thought 2 s</b> · 1 search · 3 sources';
    const ans = $('ans');
    for (const para of A) {
      const p = document.createElement('p');
      ans.appendChild(p);
      const words = para.split(' ');
      for (let i = 1; i <= words.length; i++) {
        if (me !== run) return;
        p.innerHTML = md(words.slice(0, i).join(' '));
        await wait(55);
      }
    }
    ans.insertAdjacentHTML('afterend', '<div class="use">2.4K in · 186 out · 3.1 s</div>');
  }

  centre();
  addEventListener('resize', () => {
    if (hello.style.opacity !== '0') centre();
  });
  $('replay').addEventListener('click', play);
  const io = new IntersectionObserver(
    (es) => {
      if (es[0].isIntersecting) {
        io.disconnect();
        play();
      }
    },
    { threshold: 0.35 }
  );
  io.observe(document.querySelector('.win'));

  for (const b of document.querySelectorAll('.copy')) {
    let reset;
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(b.previousElementSibling.textContent);
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Select and copy';
      }
      // A second click starts the time again, so an old timer does not reset the new label
      clearTimeout(reset);
      reset = setTimeout(() => (b.textContent = 'Copy'), 1600);
    });
  }
}
