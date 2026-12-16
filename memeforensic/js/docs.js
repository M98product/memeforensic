// Documentation: highlight the section in view in the table of contents.
const links = [...document.querySelectorAll('.toc a')];
const map = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]));
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((list) => {
    for (const v of list) if (v.isIntersecting) { links.forEach((a) => a.classList.remove('on')); const a = map.get(v.target.id); if (a) a.classList.add('on'); }
  }, { rootMargin: '-20% 0px -70% 0px' });
  for (const id of map.keys()) { const s = document.getElementById(id); if (s) io.observe(s); }
}
