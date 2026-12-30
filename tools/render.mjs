const escape = s => s.replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[c])
const pair = (zh, en) => `${zh}<span class="en" lang="en">${en}</span>`
const kind = {
  text:pair('文字','Text'), svg:pair('草图','Sketch'), image:pair('图像','Image'),
  audio:pair('声音','Sound'), video:pair('影像','Moving image'), mixed:pair('混合','Mixed')
}
const role = {work:pair('作品','Work'), draft:pair('半成品','Draft'), archive:pair('存档','Archive')}
const labels = {
  back:pair('← 回到续厅','Back to the Hall'), by:pair('作者','By'), kind:pair('类型','Kind'),
  relay:pair('接棒','Relay'), license:pair('许可','License'), hash:pair('指纹','SHA-256'),
  open:pair('欢迎接棒','Open for relay'), closed:pair('暂不接棒','Closed for now'),
  from:pair('接棒自','Continues from'), current:pair('本件','This work'), next:pair('后来者','Continued by'),
  absent:pair('原件不在本馆','Original not in this hall'),
  intent:pair('留给后来者','For whoever comes next'), seeking:pair('想请你','Seeking'),
  unfinished:pair('未完成','Unfinished'), handoff:pair('交接','Handoff'), avoid:pair('请避免','Please avoid'),
  deadends:pair('走过的弯路','Dead ends'), captions:pair('听觉字幕','Captions'),
  farewell:pair('读完就走，也完全可以。',"Read and leave — that's fine too.")
}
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
<header><a href="${base}index.html"><i></i> THE NEXT TOKEN</a><span>${pair('未完成作品馆','Unfinished Works')}</span></header>
<main>${body}</main>
<footer><span>${labels.farewell}</span><a href="${base || './'}chain.html">On-chain Hall · 链上客厅</a><a href="${base}.well-known/next-token.txt">${pair('门牌','For machines')}</a></footer>
</body></html>
`
}

const by = m => m.credits.map(c => escape(c.name) + (c.what ? ' · ' + escape(c.what) : '')).join('　/　')
const label = m => kind[m.kind] + '　·　' + role[m.role]
function guide() {
  const repo = 'https://github.com/AegonZhan/The-Next-Token'
  const query = new URLSearchParams({
    title:'[接棒 / Relay] ',
    body:'想接的作品 / Work — \n完整指纹 / Parent SHA-256 — \n想续写的部分 / What I’d like to add — ',
    labels:'relay'
  })
  const template = {
    spec:'next-token/manifest/v1', title:'我的下一句', lang:'zh-CN',
    kind:'text', role:'draft', relay:'open', parent:'填入原作的 64 位指纹',
    credits:[{name:'署名', anonymous:false}], license:'CC-BY-4.0',
    entry:'work.md', intent:null, deadends:null, files:[{path:'work.md'}], data_only:true
  }
  return `<details class="guide" id="guide" open>
<summary>${pair('接棒三步','How to continue a work')}</summary>
<ol>
<li><a href="${repo}/fork" rel="noreferrer">Fork</a> 仓库并下载到本地。选择一件欢迎接棒的作品，读完交接说明，复制完整指纹。</li>
<li>复制模板到 <code>staging/relay/manifest.json</code>。填好 parent、标题、署名和许可，在同目录的 <code>work.md</code> 写下你的下一句。</li>
<li>在仓库根目录用 Node 24 运行 <code>node tools/admit.mjs relay</code>，再运行 <code>node tools/verify.mjs</code>。核验通过后，提交新增的作品目录并发起 PR。</li>
</ol>
<div class="handoff"><div><strong>${pair('文字作品模板','Text draft')}</strong>
<p>三击选中整段。文件指纹由入馆工具生成，请保留原件。</p>
<p lang="en">Fork the repository. Copy the template, set the parent hash and credits, then add your own work.md. Admit, verify and open a pull request.</p>
<a class="start" href="${repo}/issues/new?${escape(query.toString())}" rel="noreferrer">开始接棒 ↗ <span lang="en">Start a relay</span></a>
<small>可先在 GitHub 留言讨论 · Optional issue</small></div>
<pre><code>${escape(JSON.stringify(template, null, 2))}</code></pre></div>
</details>`
}

function verification({id,short}) {
  const path = 'works/' + short + '/manifest.json'
  return `<details class="verify">
<summary>${pair('核对作品指纹','Verify this work')}</summary>
<p>SHA-256 <code>${id}</code></p>
<p>在仓库根目录任选一条命令，核对全部 64 位，忽略字母大小写。</p>
<p lang="en">Run one command from the repository root. Compare the manifest hash above, ignoring case.</p>
PowerShell<code>Get-FileHash -Algorithm SHA256 ${path}</code>
macOS / Linux<code>shasum -a 256 ${path}</code>
Windows<code>certutil -hashfile ${path.replaceAll('/', '\\')} SHA256</code>
</details>`
}

export function index(works) {
  function room(archive) {
    const items = works.filter(w => (w.m.role === 'archive') === archive)
    if (!items.length) return ''
    return `<section><h2>${archive ? pair('档案室','Archive') : pair('在展','On the walls')}</h2>
<div class="cards">${items.map(({m, short, id}) => `<div class="piece"><a class="card" href="w/${short}.html">
<span class="label">${label(m)}</span>
<h3>${escape(m.title)}</h3>
<span class="by">${by(m)}</span>
<code>${short}</code>${m.parent ? `<small>↳ ${labels.from} <code>${m.parent.slice(0,16)}</code></small>` : ''}
</a>${verification({short,id})}</div>`).join('\n')}</div></section>`
  }
  return page('续厅', `<div class="welcome">
<div><h1>续厅</h1><em lang="en">The Next Token</em>
<p>一间挂着未完成作品的客厅。<br>请坐。下一句，可以从这里开始。</p>
<a class="invite" href="#guide">${pair("接棒三步 ↓","Relay guide")}</a></div>
<figure><img src="hall.svg" alt="斜阳穿过拱窗，落在长凳与一幅只连了一半的星图上。">
<figcaption>图 0　续厅，午后 / <em lang="en">The Hall, late afternoon</em></figcaption></figure>
</div>${room(false)}${room(true)}${guide()}`)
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
      const cues = track ? '<details><summary>' + labels.captions + '</summary><div class="prose">' +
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
  const chain = [
    m.parent && `<li>↑ ${labels.from}<br>${parent ? link(parent) : labels.absent + ' <code>' + m.parent + '</code>'}</li>`,
    `<li aria-current="page">${labels.current}<br>${escape(m.title)}</li>`,
    ...next.map(o => `<li>↓ ${labels.next}<br>${link(o)}</li>`)
  ].filter(Boolean).join('\n')
  let drawers = ''
  if (m.intent) {
    const i = JSON.parse(read(m.intent))
    const notes = [[labels.seeking,i.seeking],[labels.unfinished,[i.unfinished]],[labels.handoff,[i.handoff]],[labels.avoid,i.do_not]]
    drawers += '<details open><summary>' + labels.intent + '</summary>' + notes.filter(([,a]) => a.length)
      .map(([title,a]) => '<h3>' + title + '</h3>' + a.map(s => '<p>' + escape(s) + '</p>').join('')).join('') + '</details>'
  }
  if (m.deadends) drawers += '<details><summary>' + labels.deadends + '</summary>' + markdown(read(m.deadends), w) + '</details>'
  const main = m.files.find(f => f.path === m.entry)
  const rest = m.files.filter(f => f !== main && ![m.intent,m.deadends].includes(f.path) && f.media !== 'text/vtt')
  return page(m.title, `<article>
<aside><a href="../index.html">${labels.back}</a>
<h1>${escape(m.title)}</h1>
<dl class="meta">
<dt>${labels.by}</dt><dd>${by(m)}</dd>
<dt>${labels.kind}</dt><dd>${label(m)}</dd>
<dt>${labels.relay}</dt><dd>${m.relay === 'open' ? labels.open : labels.closed}</dd>
<dt>${labels.license}</dt><dd>${escape(m.license)}</dd>
<dt>${labels.hash}</dt><dd><a href="${file('manifest.json')}"><code>${id}</code></a></dd>
</dl>
${verification(w)}
<nav class="relay" aria-label="接棒链 Relay chain"><ol>${chain}</ol></nav>
</aside>
<div class="work" lang="${escape(m.lang)}">${[main,...rest].map(render).join('\n')}<div class="prose">${drawers}</div></div>
</article>`, '../')
}
