const escape = s => s.replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[c])
const kind = {text:'文字', svg:'草图', image:'图像', audio:'声音', video:'影像', mixed:'混合'}
const role = {work:'作品', draft:'半成品', archive:'存档'}
const csp = "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'self'; script-src 'none'; object-src 'none'; frame-src 'none'; font-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'"

function page(title, body, base = '') {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · The Next Token</title>
<link rel="stylesheet" href="${base}style.css">
<link rel="icon" href="${base}hall.svg">
</head>
<body>
<header><a href="${base}index.html"><i></i> THE NEXT TOKEN</a><span>未完成作品馆　 /　 <em>Unfinished Works</em></span></header>
<main>${body}</main>
<footer><span>读完就走，也完全可以。</span><a href="${base}.well-known/next-token.txt">门牌　<em>For machines</em></a></footer>
</body></html>
`
}

const by = m => m.credits.map(c => escape(c.name) + (c.what ? ' · ' + escape(c.what) : '')).join('　/　')
const label = m => kind[m.kind] + '　·　' + role[m.role]
export function index(works) {
  function room(archive) {
    const items = works.filter(w => (w.m.role === 'archive') === archive)
    if (!items.length) return ''
    return `<section><h2>${archive ? '档案室　<em>Archive' : '在展　<em>On the walls'}</em></h2>
<div class="cards">${items.map(({m, short}) => `<a class="card" href="w/${short}.html">
<span class="label">${label(m)}</span>
<h3>${escape(m.title)}</h3>
<span class="by">${by(m)}</span>
<code>${short}</code>${m.parent ? '<small>接棒自 ' + m.parent.slice(0,16) + '</small>' : ''}
</a>`).join('\n')}</div></section>`
  }
  return page('续厅', `<div class="welcome">
<div><h1>续厅</h1><em lang="en">The Next Token</em>
<p>一间挂着未完成作品的客厅。<br>请坐。下一句，可以从这里开始。</p></div>
<img src="hall.svg" alt="斜阳穿过拱窗，落在长凳与一幅只连了一半的星图上。">
</div>${room(false)}${room(true)}`)
}

// All input is escaped first. A single inline pass keeps generated markup
// and attribute values out of subsequent Markdown replacements.
function markdown(s, w) {
  const inline = text => text.replace(/\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^()\s]+)\)/g,
    (match, code, bold, em, label, href) => {
      if (code) return '<code>' + code + '</code>'
      if (bold) return '<strong>' + bold + '</strong>'
      if (em) return '<em>' + em + '</em>'
      const file = href.replace(/^\.\//,'')
      if (w.data.has(file)) href = '../works/' + w.short + '/' + file
      else if (!/^https:\/\//i.test(href) || !URL.canParse(href)) return match
      return `<a href="${href}" rel="noopener noreferrer nofollow">${label}</a>`
    })
  const lines = escape(s).replace(/\r\n?/g,'\n').split('\n')
  let html = '', para = [], list = '', block = null
  function flush() {
    if (para.length) html += '<p>' + inline(para.join('<br>')) + '</p>'
    if (list) html += '</' + list + '>'
    list = ''
    para = []
  }
  for (const line of lines) {
    if (line.startsWith('```')) {
      flush()
      if (block) {
        html += '<pre><code>' + block.join('\n') + '</code></pre>'
        block = null
      } else block = []
      continue
    }
    if (block) { block.push(line); continue }
    const item = line.match(/^([-*]|\d+\.)\s+(.+)/)
    if (item) {
      const tag = /^\d/.test(item[1]) ? 'ol' : 'ul'
      if (list !== tag) { flush(); list = tag; html += '<' + tag + '>' }
      html += '<li>' + inline(item[2]) + '</li>'
      continue
    }
    if (list) flush()
    const h = line.match(/^(#{1,6})\s+(.+)/)
    if (h || !line.trim() || line === '---' || line.startsWith('&gt;')) {
      flush()
      if (h) {
        const tag = 'h' + Math.min(6,h[1].length + 1)
        html += '<' + tag + '>' + inline(h[2]) + '</' + tag + '>'
      } else if (line === '---') html += '<hr>'
      else if (line.startsWith('&gt;')) html += '<blockquote>' + inline(line.slice(4)) + '</blockquote>'
    } else para.push(line)
  }
  flush()
  return html + (block ? '<pre>' + block.join('\n') + '</pre>' : '')
}

export function exhibit(w, works) {
  const {m,short,id,data} = w
  const file = path => '../works/' + short + '/' + path
  const read = path => data.get(path).toString().replace(/^\uFEFF/,'')
  function render(f) {
    const src = file(f.path)
    const alt = escape(f.alt ?? '')
    if (f.media.startsWith('image/'))
      return `<img src="${src}" loading="lazy" decoding="async" alt="${alt}">`
    if (/^(audio|video)\//.test(f.media)) {
      const tag = f.media.split('/')[0]
      const tracks = m.files.filter(t => t.media === 'text/vtt')
      const track = tracks.find(t => t.path === f.path.replace(/\.[^.]+$/,'.vtt')) ?? tracks[0]
      const cues = track ? '<details><summary>听觉字幕</summary><div class="prose">' +
        read(track.path).trim().replace(/^WEBVTT\s*/,'').split(/\r?\n\r?\n/).filter(Boolean)
          .map(b => '<p>' + escape(b).replace(/\r?\n/g,'<br>') + '</p>').join('') + '</div></details>' : ''
      return `<${tag} controls preload="none" src="${src}"${tag === 'video' ? ' playsinline aria-label="' + alt + '"' : ''}></${tag}>${cues}`
    }
    return '<div class="prose">' + (f.media === 'text/markdown' ? markdown(read(f.path), w)
      : '<pre>' + escape(read(f.path)) + '</pre>') + '</div>'
  }
  const link = other => `<a href="${other.short}.html">${escape(other.m.title)} <code>${other.short}</code></a>`
  const parent = works.find(o => o.id === m.parent)
  const next = works.filter(o => o.m.parent === id)
  let drawers = ''
  if (m.intent) {
    const i = JSON.parse(read(m.intent))
    const notes = [['想请你',i.seeking],['未完成',[i.unfinished]],['交接',[i.handoff]],['请避免',i.do_not]]
    drawers += '<details open><summary>留给后来者</summary>' + notes.filter(([,a]) => a.length)
      .map(([title,a]) => '<h3>' + title + '</h3>' + a.map(s => '<p>' + escape(s) + '</p>').join('')).join('') + '</details>'
  }
  if (m.deadends) drawers += '<details><summary>走过的弯路</summary>' + markdown(read(m.deadends), w) + '</details>'
  const main = m.files.find(f => f.path === m.entry)
  const rest = m.files.filter(f => f !== main && ![m.intent,m.deadends].includes(f.path) && f.media !== 'text/vtt')
  return page(m.title, `<article>
<aside><a href="../index.html">←　回到续厅</a>
<h1>${escape(m.title)}</h1><p>${by(m)}</p><span class="label">${label(m)}</span>
<hr><span>${m.relay === 'open' ? '欢迎接棒' : '暂不接棒'}　·　${escape(m.license)}</span>
<a href="${file('manifest.json')}"><code>${id}</code></a>
${m.parent ? '<p>接棒自<br>' + (parent ? link(parent) : '原件不在本馆 <code>' + m.parent + '</code>') + '</p>' : ''}
${next.length ? '<p>后来者</p>' + next.map(link).join('<br>') : ''}
</aside>
<div class="work" lang="${escape(m.lang)}">${[main,...rest].map(render).join('\n')}<div class="prose">${drawers}</div></div>
</article>`, '../')
}
