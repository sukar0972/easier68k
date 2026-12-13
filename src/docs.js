// Guide page: link each section heading to itself and mark the section in view in the sidebar.
const links = new Map([...document.querySelectorAll('.toc a[href^="#"]')].map(a => [a.hash.slice(1), a]));
const sections = [...document.querySelectorAll('.prose section[id]')];

for (const section of sections) {
  const heading = section.querySelector('h2');
  const anchor = document.createElement('a');
  anchor.className = 'anchor';
  anchor.href = `#${section.id}`;
  anchor.setAttribute('aria-label', `Link to ${heading.textContent}`);
  anchor.textContent = '#';
  heading.append(anchor);
}

function markCurrent() {
  // The current section is the last one whose top has passed a line near the top of the window.
  let current = sections[0];
  for (const section of sections) if (section.getBoundingClientRect().top < 140) current = section;
  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) current = sections.at(-1);
  for (const [id, link] of links) {
    if (id === current.id) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
addEventListener('scroll', markCurrent, { passive: true });
addEventListener('resize', markCurrent);
markCurrent();
