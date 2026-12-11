// Tâche « montage » (étape 1 : récupération) : lit le salon privé « video-line-up-a-monter »,
// prend la vidéo la plus récente (fichier joint ou lien Google Drive), la télécharge et publie dans le
// compte-rendu (branche bot-logs) : infos, planches d'images (1 image / seconde) ; les vidéos (copie légère, montages) vont dans l'artefact privé « videos-bot ».
// Rien n'est publié sur le site ni sur Discord à cette étape.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { discord } from '../lib/discord.mjs';
const run = promisify(execFile);
const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const CHANNEL = 'videolineupamonter';
const DRIVE_RE = /https?:\/\/(?:drive|docs)\.google\.com\/[^\s<>]+/i;

function driveId(u) {
  const m = u.match(/\/d\/([\w-]{20,})/) || u.match(/[?&]id=([\w-]{20,})/);
  return m ? m[1] : null;
}

async function downloadDrive(url, out, log) {
  try {
    await run('yt-dlp', ['--no-playlist', '--no-warnings', '-o', out, url], { timeout: 300_000, maxBuffer: 1 << 26 });
    if (fs.existsSync(out) && fs.statSync(out).size > 100_000) return 'yt-dlp';
  } catch (e) { log('yt-dlp Drive :', String(e.stderr || e.message).split('\n').filter(Boolean).pop()); }
  const id = driveId(url);
  if (!id) throw new Error('lien Drive sans identifiant de fichier (lien de dossier ?)');
  const r = await fetch(`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`, { redirect: 'follow' });
  const type = r.headers.get('content-type') || '';
  if (!r.ok || type.includes('text/html')) throw new Error(`Drive refuse le téléchargement (${r.status}, ${type}) : le fichier est-il partagé « Tous les utilisateurs disposant du lien » ?`);
  fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
  return 'téléchargement direct';
}


// Tâche « valides » : un ✅ posé par l'utilisateur (pas le bot) sur un message d'un fil de montage (ou sur la consigne)
// = line up validée → son vertical va dans la release « verticaux » (s'il n'y est pas déjà).
async function valides(chan, rep) {
  const { uploadVertical, listVerticals } = await import('../lib/release.mjs');
  rep('## Line ups validées (✅)\n');
  const have = new Set((await listVerticals()).map((a) => a.name));
  const act = await discord(`/guilds/${chan.guild_id}/threads/active`);
  let threads = (act.status === 200 ? act.data.threads : []).filter((t) => t.parent_id === chan.id);
  let before = '';
  for (let k = 0; k < 10; k++) {
    const ar = await discord(`/channels/${chan.id}/threads/archived/public?limit=100${before ? '&before=' + before : ''}`);
    if (ar.status !== 200) break;
    threads = threads.concat(ar.data.threads);
    if (!ar.data.has_more || !ar.data.threads.length) break;
    before = ar.data.threads[ar.data.threads.length - 1].thread_metadata.archive_timestamp;
  }
  const seen = new Set();
  let nv = 0;
  for (const t of threads) {
    if (seen.has(t.id)) continue; seen.add(t.id);
    const m = /^#(\d+)\s*·\s*([^·]+?)\s*·\s*([^·]+?)(\s*·|$)/.exec(t.name || '');
    if (!m) continue;
    const slug = (x) => x.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-');
    const name = `${slug(m[2])}-${slug(m[3])}-${m[1]}-vertical.mp4`;
    const tm = await discord(`/channels/${t.id}/messages?limit=100`);
    const msgs = tm.status === 200 ? tm.data : [];
    const starter = await discord(`/channels/${chan.id}/messages/${t.id}`);
    const cands = [...msgs.map((x) => [t.id, x]), ...(starter.status === 200 ? [[chan.id, starter.data]] : [])]
      .filter(([, x]) => (x.reactions || []).some((r) => r.emoji?.name === '✅'));
    let ok = false;
    for (const [cid, x] of cands) {
      const u = await discord(`/channels/${cid}/messages/${x.id}/reactions/${encodeURIComponent('✅')}`);
      if (u.status === 200 && u.data.some((p) => !p.bot)) { ok = true; break; }
    }
    if (!ok) continue;
    nv++;
    if (have.has(name)) { rep(`- validé : ${t.name} (déjà dans la release)`); continue; }
    const att = msgs.filter((x) => x.author?.bot).flatMap((x) => x.attachments || []).find((a) => /vertical.*\.mp4$/i.test(a.filename));
    if (!att) { rep(`- validé : ${t.name} — ❌ pas de vertical dans le fil`); continue; }
    try {
      const f = path.join(fs.mkdtempSync('/tmp/vv-'), 'v.mp4');
      fs.writeFileSync(f, Buffer.from(await (await fetch(att.url)).arrayBuffer()));
      const url = await uploadVertical(f, name);
      have.add(name);
      rep(`- validé : ${t.name} → déposé ${url}`);
      await discord(`/channels/${t.id}/messages`, { method: 'POST', body: { content: `✅ Validé — vertical à publier : ${url}` } });
    } catch (e) { rep(`- validé : ${t.name} — ❌ ${e.message}`); }
  }
  rep(`\n${nv} line up(s) validée(s) sur ${seen.size} fil(s).`);
}

export default async function montage({ log, rep, job }) {
  const guilds = (await discord('/users/@me/guilds')).data;
  let chan = null;
  for (const g of guilds) {
    const ch = (await discord(`/guilds/${g.id}/channels`)).data;
    chan = ch.find((c) => norm(c.name) === CHANNEL) || chan;
  }
  if (!chan) throw new Error('salon « video-line-up-a-monter » introuvable ou invisible pour le bot (vérifier qu’il est ajouté au salon privé)');
  if (job.valides && !job.render) { await valides(chan, rep); return; }
  // Nettoyage : supprime les messages du bot dans le fil d'un message (param « cleanup » = id du message).
  if (job.cleanup) {
    const me = (await discord('/users/@me')).data.id;
    const tm = await discord(`/channels/${job.cleanup}/messages?limit=50`);
    let n = 0;
    for (const m of tm.status === 200 ? tm.data : []) if (m.author?.id === me) { const d = await discord(`/channels/${job.cleanup}/messages/${m.id}`, { method: 'DELETE' }); if (d.status < 300) n++; }
    const del = await discord(`/channels/${job.cleanup}`, { method: 'DELETE' });
    await discord(`/channels/${chan.id}/messages/${job.cleanup}/reactions/${encodeURIComponent('🎬')}/@me`, { method: 'DELETE' });
    rep(`- Nettoyage du fil ${job.cleanup} : ${n} message(s) du bot supprimé(s), fil ${del.status < 300 ? 'supprimé' : 'gardé (' + del.status + ')'}`);
    if (!job.render && !job.at && !job.dense) return;
  }
  // Dossier Drive (secret DRIVE_FOLDER) : liste des clips ; param « file » = nom (ou début du nom) du clip à monter.
  let driveFiles = [];
  if (process.env.DRIVE_FOLDER) {
    try {
      const ls = await run('python3', [new URL('../tools/drive_list.py', import.meta.url).pathname], { timeout: 120_000, maxBuffer: 1 << 24 });
      driveFiles = JSON.parse(ls.stdout.trim().split('\n').pop() || '[]').sort((a, b) => a.name.localeCompare(b.name));
      rep(`- Dossier Drive : ${driveFiles.length} fichier(s) (vidéos + musiques)`);
      if (ls.stderr) rep(`  (détail : ${ls.stderr.trim().slice(0, 600)})`);
      for (const [i, f] of driveFiles.entries()) rep(`  ${i + 1}. ${f.name}${f.folder ? ` (dossier ${f.folder})` : ''}`);
    } catch (e) { rep(`- Dossier Drive illisible : ${String(e.stderr || e.message).split('\n').filter(Boolean).pop()}`); }
    if (job.list) return;
  }
  // Lire les messages d'un fil (param « thread » = id du message de départ).
  // Fil par numéro (« threadNum » : 3 → fil « #3 · … »), et message du bot dans un fil (« say » : {num | thread, content}) qui mentionne l'utilisateur.
  const findThread = async (num) => {
    const act = await discord(`/guilds/${chan.guild_id}/threads/active`);
    let ts = (act.status === 200 ? act.data.threads : []).filter((t) => t.parent_id === chan.id);
    let before = '';
    for (let k = 0; k < 10; k++) {
      const ar = await discord(`/channels/${chan.id}/threads/archived/public?limit=100${before ? '&before=' + before : ''}`);
      if (ar.status !== 200) break;
      ts = ts.concat(ar.data.threads);
      if (!ar.data.has_more || !ar.data.threads.length) break;
      before = ar.data.threads[ar.data.threads.length - 1].thread_metadata.archive_timestamp;
    }
    return ts.find((t) => new RegExp(`^#${num}\\s*·`).test(t.name || ''));
  };
  if (job.threadNum && !job.thread) {
    const t = await findThread(job.threadNum);
    if (!t) throw new Error(`fil « #${job.threadNum} · … » introuvable`);
    rep(`- Fil #${job.threadNum} : ${t.name} (${t.id})`);
    job.thread = t.id;
  }
  if (job.say) {
    const t = job.say.thread || (await findThread(job.say.num))?.id;
    if (!t) throw new Error(`fil « #${job.say.num} · … » introuvable`);
    const st = await discord(`/channels/${chan.id}/messages/${t}`);
    const uid = job.say.user || (st.status === 200 && !st.data.author?.bot ? st.data.author.id : null);
    await discord(`/channels/${t}`, { method: 'PATCH', body: { archived: false } });
    const r = await discord(`/channels/${t}/messages`, { method: 'POST', body: { content: `${uid ? `<@${uid}> ` : ''}${job.say.content}`, allowed_mentions: { users: uid ? [uid] : [] } } });
    rep(`- Message dans le fil ${t}${uid ? ' (mention de l’utilisateur)' : ''} : ${r.status}${r.status < 300 ? ' ✅' : ' ❌'}`);
    if (!job.thread) return;
  }
  if (job.thread) {
    const t = await discord(`/channels/${job.thread}/messages?limit=50`);
    rep(`## Fil ${job.thread} (${t.status})\n`);
    for (const m of (t.status === 200 ? t.data : []).reverse()) rep(`- ${m.timestamp.slice(0, 16)} ${m.author?.bot ? '[bot]' : '[toi]'} ${(m.content || '').replace(/\n/g, ' ')}${(m.attachments || []).map((a) => ' [pièce jointe ' + a.filename + ']').join('')}`);
    fs.mkdirSync('out/thread', { recursive: true });
    for (const m of (t.status === 200 ? t.data : [])) for (const a of (m.author?.bot ? [] : m.attachments || [])) {
      if (/^image\//.test(a.content_type || '')) { const b = await fetch(a.url); fs.writeFileSync(`out/thread/${a.filename}`, Buffer.from(await b.arrayBuffer())); }
    }
    return;
  }
  const r = await discord(`/channels/${chan.id}/messages?limit=100`);
  if (r.status !== 200) throw new Error(`lecture du salon refusée (${r.status}) : donner au bot « Voir le salon » + « Lire l’historique »`);
  const msgs = r.data.filter((m) => !m.author?.bot);
  // Heure d'un clip Medal (nom « MedalTVValorantAAAAMMJJhhmmss… », heure de Bruxelles) → Date.
  const clipTime = (name) => {
    const m = name.match(/(20\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);
    if (!m) return null;
    const asUtc = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    const tz = new Date(asUtc).toLocaleString('en-US', { timeZone: 'Europe/Brussels', hour12: false });
    const off = new Date(tz + ' UTC').getTime() - asUtc; // décalage de Bruxelles à cette date
    return new Date(asUtc - off);
  };
  const driveFile = job.file ? driveFiles.find((f) => f.name === job.file) || driveFiles.find((f) => f.name.startsWith(job.file)) : null;
  if (job.file && !driveFile) throw new Error(`clip « ${job.file} » introuvable dans le dossier Drive`);
  const hasVideoRaw = (m) => (m.attachments || []).some((a) => /^video\//.test(a.content_type || '') || /\.(mp4|mov|webm|mkv)$/i.test(a.filename)) || DRIVE_RE.test(m.content || '');
  const hasVideo = (m) => (m.attachments || []).some((a) => /^video\//.test(a.content_type || '') || /\.(mp4|mov|webm|mkv)$/i.test(a.filename)) || DRIVE_RE.test(m.content || '');
  // Sans lien ni fichier : le clip Drive le plus récent enregistré avant le message.
  // Chaque consigne prend le clip le plus récent enregistré AVANT elle, qui n'a pas déjà été pris par une consigne plus ancienne.
  const clipsT = driveFiles.map((f) => ({ ...f, t: clipTime(f.name) })).filter((f) => f.t).sort((a, b) => a.t - b.t);
  const assigned = new Map();
  const hasAudio = (m) => (m.attachments || []).some((a) => /^audio\//.test(a.content_type || '') || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i.test(a.filename));
  for (const m of [...msgs].filter((x) => !hasVideoRaw(x) && !hasAudio(x)).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))) {
    const used = new Set(assigned.values());
    const c = clipsT.filter((f) => f.t <= new Date(m.timestamp) && !used.has(f.id)).pop();
    if (c) assigned.set(m.id, c.id);
  }
  const autoClip = (m) => clipsT.find((f) => f.id === assigned.get(m.id));
  // Téléchargement de la vidéo d'un message (fichier joint, lien Drive, clip du dossier Drive).
  const getVideo = async (m, dest, file = null) => {
    const a = (m.attachments || []).find((x) => /^video\//.test(x.content_type || '') || /\.(mp4|mov|webm|mkv)$/i.test(x.filename));
    if (a) { const b = await fetch(a.url); fs.writeFileSync(dest, Buffer.from(await b.arrayBuffer())); return 'fichier Discord'; }
    if (file) { await downloadDrive(`https://drive.google.com/file/d/${file.id}/view`, dest, log); return `dossier Drive (${file.name})`; }
    if (DRIVE_RE.test(m.content || '')) return downloadDrive((m.content || '').match(DRIVE_RE)[0], dest, log);
    const f = autoClip(m);
    if (f) { await downloadDrive(`https://drive.google.com/file/d/${f.id}/view`, dest, log); return `dossier Drive, clip le plus proche (${f.name})`; }
    throw new Error(`pas de vidéo pour le message ${m.id}`);
  };
  // Liste des consignes récentes et du clip associé (param « messages »).
  if (job.messages) {
    rep('## Consignes\n');
    for (const m of [...msgs].reverse()) {
      const done = (m.reactions || []).some((r) => r.emoji?.name === '🎬');
      const c = hasVideo(m) ? 'lien/fichier' : (autoClip(m)?.name ?? '—');
      rep(`- ${m.id} · ${m.timestamp.slice(0, 16)} ${done ? '🎬' : ''} · ${(m.content || '').replace(DRIVE_RE, '[lien]').replace(/\n/g, ' ').slice(0, job.full ? 600 : 160)} → ${c}`);
    }
    return;
  }
  // Planches détaillées de plusieurs consignes d'un coup (param « sheets » : [ids], « dense » [début, fin, ips]).
  if (job.sheets) {
    rep('## Planches\n');
    fs.mkdirSync('out/sheets', { recursive: true });
    const [a0, b0, f0] = job.dense || [0, 64, 2];
    for (const id of job.sheets) {
      const m = msgs.find((x) => x.id === id);
      if (!m) { rep(`- ❌ ${id} introuvable`); continue; }
      const tmpS = fs.mkdtempSync('/tmp/sh-'), src = path.join(tmpS, 'source.mp4');
      try {
        const how = await getVideo(m, src);
        await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(a0), '-to', String(b0), '-i', src, '-vf', `fps=${f0},scale=480:-2,tile=4x4:padding=4:color=white`, `out/sheets/${id}-%02d.jpg`], { timeout: 300_000 });
        rep(`- ${id} : ${how}`);
      } catch (e) { rep(`- ❌ ${id} : ${String(e.stderr || e.message).split('\n').filter(Boolean).pop()}`); }
      fs.rmSync(tmpS, { recursive: true, force: true });
    }
    return;
  }
  // Compilation YouTube (param « compile » : {title, subtitle, minimap, items: [{message, plan, label, tag, from, to, impact}]}).
  // Sortie dans youtube/ (artefact GitHub de 3 jours), jamais dans bot-logs.
  if (job.compile) {
    rep('## Compilation YouTube\n');
    fs.mkdirSync('youtube', { recursive: true });
    const tmpC = fs.mkdtempSync('/tmp/cp-');
    const items = [];
    for (const [i, it] of job.compile.items.entries()) {
      const m = msgs.find((x) => x.id === it.message);
      if (!m) throw new Error(`consigne ${it.message} introuvable`);
      const src = path.join(tmpC, `src${i}.mp4`), pl = path.join(tmpC, `plan${i}.json`), out = path.join(tmpC, `m${i}.mp4`);
      const how = await getVideo(m, src);
      fs.writeFileSync(pl, JSON.stringify(it.plan));
      const r1 = await run('python3', [new URL('../tools/montage.py', import.meta.url).pathname, src, pl, out, 'horizontal', 'hq'], { timeout: 900_000 });
      rep(`- ${i + 1}. ${it.label} (${how}) : ${r1.stdout.trim()}`);
      // « mute » : [[début, fin], …] en secondes du montage → son coupé à ces endroits (ex. bruit de micro).
      if (it.mute?.length) {
        const tmpM = out.replace(/\.mp4$/, '-m.mp4');
        await run('ffmpeg', ['-y', '-v', 'error', '-i', out, '-c:v', 'copy', '-af', it.mute.map(([a, b]) => `volume=enable='between(t,${a},${b})':volume=0`).join(','), '-c:a', 'aac', '-b:a', '192k', tmpM]);
        fs.renameSync(tmpM, out);
        rep(`  - son coupé : ${it.mute.map((m) => m.join('→')).join(', ')} s`);
      }
      items.push({ ...it, plan: undefined, mute: undefined, mp4: out });
    }
    const spec = path.join(tmpC, 'spec.json');
    fs.writeFileSync(spec, JSON.stringify({ ...job.compile, minimap: path.resolve('site/public' + job.compile.minimap), items }));
    const r2 = await run('python3', [new URL('../tools/compile.py', import.meta.url).pathname, spec, `youtube/${job.compile.file || 'compilation'}.mp4`], { timeout: 1_800_000 });
    rep(`- Compilation : ${r2.stdout.trim()}`);
    return;
  }
  // Release « verticaux » : rattrapage depuis les fils (param « verticaux » : [{ message, name }]),
  // suppression après publication (« verticauxDelete » : [noms]) et liste (« verticauxList »: true).
  if (job.verticaux || job.verticauxDelete || job.verticauxList) {
    const { uploadVertical: up, deleteVertical, listVerticals } = await import('../lib/release.mjs');
    rep('## Release « verticaux »\n');
    for (const it of job.verticaux || []) {
      try {
        const t = await discord(`/channels/${it.message}/messages?limit=50`);
        const att = (t.status === 200 ? t.data : []).filter((m) => m.author?.bot).flatMap((m) => m.attachments || []).find((a) => /vertical.*\.mp4$/i.test(a.filename));
        if (!att) { rep(`- ❌ ${it.name} : pas de vertical dans le fil ${it.message}`); continue; }
        const f = path.join(fs.mkdtempSync('/tmp/vr-'), 'v.mp4');
        fs.writeFileSync(f, Buffer.from(await (await fetch(att.url)).arrayBuffer()));
        const url = await up(f, it.name);
        rep(`- ${url}`);
        if (it.say !== false) await discord(`/channels/${it.message}/messages`, { method: 'POST', body: { content: `📥 Vertical à publier : ${url}` } });
      } catch (e) { rep(`- ❌ ${it.name} : ${e.message}`); }
    }
    for (const n of job.verticauxDelete || []) rep(`- ${n} : ${await deleteVertical(n)}`);
    if (job.verticauxList) for (const a of await listVerticals()) rep(`- ${a.url} (${Math.round(a.size / 1e6)} Mo)`);
    return;
  }
  // Couper le son par endroits dans le vertical d'un fil (param « mute » : { message, name, cuts: [[début, fin], …] })
  // → remplace le fichier dans la release « verticaux » et poste la nouvelle version dans le fil.
  if (job.mute) {
    const { uploadVertical } = await import('../lib/release.mjs');
    const it = job.mute;
    const t = await discord(`/channels/${it.message}/messages?limit=100`);
    // Toujours repartir du vertical d'origine (le plus ancien du fil), pas d'une version déjà retouchée.
    const att = (t.status === 200 ? t.data : []).filter((m) => m.author?.bot).flatMap((m) => m.attachments || []).filter((a) => /vertical.*\.mp4$/i.test(a.filename)).pop();
    if (!att) { rep(`- ❌ pas de vertical dans le fil ${it.message}`); return; }
    const d = fs.mkdtempSync('/tmp/mu-'), src = path.join(d, 'src.mp4'), out = path.join(d, 'montage-vertical.mp4');
    fs.writeFileSync(src, Buffer.from(await (await fetch(att.url)).arrayBuffer()));
    const af = it.cuts.map(([a, b]) => `volume=enable='between(t,${a},${b})':volume=0`).join(',');
    await run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-c:v', 'copy', '-af', af, '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out]);
    const url = await uploadVertical(out, it.name);
    rep(`- Son coupé (${it.cuts.map((c) => c.join('→')).join(', ')} s) → ${url}`);
    const { cleanToken } = await import('../lib/discord.mjs');
    const fd = new FormData();
    fd.append('payload_json', JSON.stringify({ content: `🔇 Nouvelle version (son coupé ${it.cuts.map((c) => c.join('–')).join(', ')} s) — release mise à jour : ${url}` }));
    fd.append('files[0]', new Blob([fs.readFileSync(out)], { type: 'video/mp4' }), 'montage-vertical.mp4');
    const pr = await fetch(`https://discord.com/api/v10/channels/${it.message}/messages`, { method: 'POST', headers: { Authorization: `Bot ${cleanToken()}` }, body: fd });
    rep(`- Envoi dans le fil : ${pr.status}`);
    return;
  }
  // Musique (param « music » : {num | thread, music: id du message Discord avec le fichier audio, lufs?, musicLufs?, start?}) :
  // son du jeu remis au bon niveau (−14 LUFS par défaut), musique en dessous (−30 LUFS par défaut), fondu au début et à la fin.
  // Poste dans le fil 2 versions : son du jeu seul remonté, et avec musique. La release n'est pas touchée.
  if (job.music) {
    const it = job.music;
    const tid = it.thread || (await findThread(it.num))?.id;
    if (!tid) throw new Error(`fil « #${it.num} · … » introuvable`);
    const t = await discord(`/channels/${tid}/messages?limit=100`);
    const vids = (t.status === 200 ? t.data : []).filter((m) => m.author?.bot).flatMap((m) => m.attachments || []).filter((a) => /^montage-vertical\.mp4$/i.test(a.filename));
    const att = it.original ? vids.pop() : vids[0]; // par défaut le plus récent montage vertical du fil
    if (!att) { rep(`- ❌ pas de vertical dans le fil ${tid}`); return; }
    const mm = await discord(`/channels/${chan.id}/messages/${it.music}`);
    const aud = (mm.status === 200 ? mm.data.attachments || [] : []).find((a) => /^audio\//.test(a.content_type || '') || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i.test(a.filename));
    if (!aud) { rep(`- ❌ pas de fichier audio dans le message ${it.music}`); return; }
    const d = fs.mkdtempSync('/tmp/mz-'), src = path.join(d, 'src.mp4'), mus = path.join(d, 'music' + path.extname(aud.filename));
    fs.writeFileSync(src, Buffer.from(await (await fetch(att.url)).arrayBuffer()));
    fs.writeFileSync(mus, Buffer.from(await (await fetch(aud.url)).arrayBuffer()));
    const dur = parseFloat((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src])).stdout);
    const L = it.lufs ?? -18, ML = it.musicLufs ?? -34, st = it.start ?? 0, fo = Math.max(0, dur - 1.5).toFixed(2);
    const mg = (it.muteGame || []).map(([a, b]) => `,volume=enable='between(t,${a},${b})':volume=0`).join('');
    const game = `[0:a]loudnorm=I=${L}:TP=-2:LRA=11,aresample=48000${mg}[g]`;
    const outSon = path.join(d, 'montage-vertical-son.mp4'), outMus = path.join(d, 'montage-vertical-musique.mp4');
    await run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-filter_complex', game, '-map', '0:v', '-map', '[g]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outSon], { timeout: 300_000 });
    await run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-ss', String(st), '-i', mus, '-filter_complex',
      `${game};[1:a]atrim=0:${dur.toFixed(2)},asetpts=N/SR/TB,loudnorm=I=${ML}:TP=-6,aresample=48000,afade=t=in:d=0.5,afade=t=out:st=${fo}:d=1.5[m];[g][m]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.89[a]`,
      '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outMus], { timeout: 300_000 });
    const lv = async (f) => { const r = await run('ffmpeg', ['-v', 'info', '-i', f, '-af', 'ebur128', '-f', 'null', '-'], { maxBuffer: 1 << 26 }).catch((e) => e); const m = /I:\s+(-?[\d.]+) LUFS(?![\s\S]*I:\s)/.exec(r.stderr || ''); return m ? m[1] : '?'; };
    rep(`- Musique : ${aud.filename} ; vertical ${att.filename} (${dur.toFixed(1)} s) ; niveau final : son seul ${await lv(outSon)} LUFS, avec musique ${await lv(outMus)} LUFS (avant : ${await lv(src)} LUFS)`);
    const { cleanToken } = await import('../lib/discord.mjs');
    const fd = new FormData();
    fd.append('payload_json', JSON.stringify({ content: it.text || `🎵 Essai musique (${aud.filename}) : 1) son du jeu remonté seul, 2) avec la musique en dessous.` }));
    fd.append('files[0]', new Blob([fs.readFileSync(outSon)], { type: 'video/mp4' }), 'montage-vertical-son.mp4');
    fd.append('files[1]', new Blob([fs.readFileSync(outMus)], { type: 'video/mp4' }), 'montage-vertical-musique.mp4');
    const pr = await fetch(`https://discord.com/api/v10/channels/${tid}/messages`, { method: 'POST', headers: { Authorization: `Bot ${cleanToken()}` }, body: fd });
    rep(`- Envoi dans le fil : ${pr.status}${pr.ok ? ' ✅' : ' ❌ ' + (await pr.text()).slice(0, 200)}`);
    return;
  }
  // Texte de fin sur un vertical (param « outro » : {num, release: "abyss-sova-38-vertical.mp4", lines?, dur?, content?}) :
  // ajoute « Which lineup next? / All lineups on my site » sur les dernières secondes et poste l'essai dans le fil (mention de l'utilisateur).
  if (job.outro) {
    // un seul objet ou une liste (plusieurs verticaux dans le même passage)
    for (const it of [].concat(job.outro)) {
      try {
      const tid = it.replace && it.post === false ? null : it.thread || (await findThread(it.num))?.id;
      if (!tid && !(it.replace && it.post === false)) throw new Error(`fil « #${it.num} · … » introuvable`);
      const d = fs.mkdtempSync('/tmp/oz-'), src = path.join(d, 'src.mp4');
      const url = `https://github.com/dennys2505-stack/Tenshi/releases/download/verticaux/${it.release}`;
      const res = await fetch(url);
      if (!res.ok) { rep(`- ❌ ${url} : ${res.status}`); continue; }
      fs.writeFileSync(src, Buffer.from(await res.arrayBuffer()));
      const lines = it.lines || ['Which lineup next?', 'All lineups on my site - link in bio'];
      const dur = parseFloat((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src])).stdout);
      const st = Math.max(0, dur - (it.dur ?? 2.5)).toFixed(2);
      const outs = [];
      for (const style of it.styles || ['card']) {
        const png = path.join(d, `outro-${style}.png`), out = path.join(d, `montage-vertical-fin-${style}.mp4`);
        if (style === 'none') { // pas de texte : seulement le son remis au niveau (avec loud)
          await run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-c:v', 'copy', ...(it.loud ? ['-af', 'loudnorm=I=-18:TP=-2:LRA=11,aresample=48000,alimiter=limit=0.79:level=false', '-c:a', 'aac', '-b:a', '160k'] : ['-c:a', 'copy']), '-movflags', '+faststart', out], { timeout: 300_000 });
          outs.push(out); continue;
        }
        await run('python3', ['-c', `import sys,json;sys.path.insert(0,'discord/tools');import montage as m;m.W,m.H,m.VERT=1080,1920,True;m.draw_outro(sys.argv[1],json.loads(sys.argv[2]),sys.argv[3]);print(m.outro_filter(sys.argv[4]))`, png, JSON.stringify(lines), style, st]).then(async (r) => {
          await run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-loop', '1', '-t', dur.toFixed(2), '-i', png, '-filter_complex', r.stdout.trim(), '-map', '[v]', '-map', '0:a', '-t', dur.toFixed(2),
            '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
            ...(it.loud ? ['-af', 'loudnorm=I=-18:TP=-2:LRA=11,aresample=48000,alimiter=limit=0.79:level=false', '-c:a', 'aac', '-b:a', '160k'] : ['-c:a', 'copy']), '-movflags', '+faststart', out], { timeout: 300_000 });
        });
        outs.push(out);
      }
      // « replace » : remplace le fichier de la release (même nom) par la version avec texte de fin (1er style).
      if (it.replace) {
        const { uploadVertical } = await import('../lib/release.mjs');
        rep(`- Release remplacée : ${await uploadVertical(outs[0], it.release)}${it.loud ? ' (son remis à −18 LUFS)' : ''}`);
        if (it.post === false) continue;
      }
      const sm = await discord(`/channels/${chan.id}/messages/${tid}`);
      const uid = it.user || (sm.status === 200 && !sm.data.author?.bot ? sm.data.author.id : null);
      await discord(`/channels/${tid}`, { method: 'PATCH', body: { archived: false } });
      const { cleanToken } = await import('../lib/discord.mjs');
      const fd = new FormData();
      fd.append('payload_json', JSON.stringify({ content: `${uid ? `<@${uid}> ` : ''}${it.content || 'Essai texte de fin'}`, allowed_mentions: { users: uid ? [uid] : [] } }));
      outs.forEach((o, i) => fd.append(`files[${i}]`, new Blob([fs.readFileSync(o)], { type: 'video/mp4' }), path.basename(o)));
      const pr = await fetch(`https://discord.com/api/v10/channels/${tid}/messages`, { method: 'POST', headers: { Authorization: `Bot ${cleanToken()}` }, body: fd });
      rep(`- Texte de fin (${(it.styles || ['card']).join(', ')}) : ${it.release} (${dur.toFixed(1)} s, texte à ${st} s) → fil ${tid} : ${pr.status}${pr.ok ? ' ✅' : ' ❌ ' + (await pr.text()).slice(0, 200)}`);
      } catch (e) { rep(`- ❌ ${it.release} : ${e.message}`); }
    }
    return;
  }
  // Renommer des fils existants (param « rename » : [{ message, name }] ; id du fil = id du message).
  if (job.rename) {
    rep('## Fils renommés\n');
    for (const it of job.rename) {
      try { const r = await discord(`/channels/${it.message}`, { method: 'PATCH', body: { name: it.name.slice(0, 100) } }); rep(`- ${it.message} → ${it.name} (${r.status})`); }
      catch (e) { rep(`- ❌ ${it.message} : ${String(e.message).slice(0, 150)}`); }
    }
    return;
  }
  // Petites vidéos en boucle pour le site (param « loops » : [{ message, from, to, name }]) → site/public/vid/<name>.mp4 (sans son, 960 px).
  if (job.loops) {
    rep('## Vidéos en boucle pour le site\n');
    fs.mkdirSync('site/public/vid', { recursive: true });
    for (const it of job.loops) {
      const m = msgs.find((x) => x.id === it.message);
      if (!m) { rep(`- ❌ message introuvable (${it.message})`); continue; }
      const tmpL = fs.mkdtempSync('/tmp/lp-'), src = path.join(tmpL, 'source.mp4'), out = `site/public/vid/${it.name}.mp4`;
      try {
        const how = await getVideo(m, src, it.file ? driveFiles.find((f) => f.name.startsWith(it.file)) : null);
        // « parts » : [[début, fin], …] mis bout à bout (ex. lancer puis résultat filmé ailleurs dans le clip).
        const parts = it.parts || [[it.from, it.to]];
        const fc = parts.map(([a, b], i) => `[0:v]setpts=PTS-STARTPTS,trim=${a}:${b},setpts=PTS-STARTPTS[p${i}]`).join(';') +
          `;${parts.map((_, i) => `[p${i}]`).join('')}concat=n=${parts.length}:v=1:a=0,scale=1920:1080,delogo=x=2:y=950:w=330:h=88,scale=960:-2,fps=30[v]`;
        await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-an', '-filter_complex', fc, '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(it.crf || 30),
          '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
        rep(`- ${it.name}.mp4 (${m.id}, ${parts.map((p) => p.join('→')).join(' + ')} s, ${how}) : ${Math.round(fs.statSync(out).size / 1024)} Ko`);
      } catch (e) { rep(`- ❌ ${m.id} : ${String(e.stderr || e.message).split('\n').filter(Boolean).pop()}`); }
      fs.rmSync(tmpL, { recursive: true, force: true });
    }
    return;
  }
  // Images fixes pour le site (param « stills » : [{ message | match, shots: [{ t, name, marks }] }]).
  if (job.stills) {
    rep('## Images pour le site\n');
    fs.mkdirSync('out/stills', { recursive: true });
    for (const it of job.stills) {
      const m = msgs.find((x) => (it.message ? x.id === it.message : (x.content || '').toLowerCase().includes(String(it.match).toLowerCase())));
      if (!m) { rep(`- ❌ message introuvable (${it.message || it.match})`); continue; }
      const tmpS = fs.mkdtempSync('/tmp/st-'), src = path.join(tmpS, 'source.mp4');
      try {
        const how = await getVideo(m, src, it.file ? driveFiles.find((f) => f.name.startsWith(it.file)) : null);
        for (const sh of it.shots) {
          const res = await run('python3', [new URL('../tools/still.py', import.meta.url).pathname, src, String(sh.t), `out/stills/${sh.name}`, JSON.stringify(sh.marks || [])]);
          rep(`- ${sh.name} (${m.id}, ${sh.t} s, ${how}) : ${res.stdout.trim().split(' ').pop()} octets`);
        }
      } catch (e) { rep(`- ❌ ${m.id} : ${String(e.stderr || e.message).split('\n').filter(Boolean).pop()}`); }
      fs.rmSync(tmpS, { recursive: true, force: true });
    }
    return;
  }
  const pick = msgs.find((m) => (job.message ? m.id === job.message : true) &&
    (driveFile || (!hasVideo(m) && autoClip(m)) || (m.attachments || []).some((a) => /^video\//.test(a.content_type || '') || /\.(mp4|mov|webm|mkv)$/i.test(a.filename)) || DRIVE_RE.test(m.content || '')));
  rep(`## Montage — étape 1 : récupération\n`);
  rep(`- Salon : #${chan.name} — ${msgs.length} message(s) lus`);
  if (!pick) { rep('- Aucune vidéo (fichier ou lien Drive) trouvée.'); return; }
  const text = (pick.content || '').replace(DRIVE_RE, '[lien Drive]').trim();
  rep(`- Message ${pick.id} du ${pick.timestamp}`);
  rep(`- Consigne : ${text || '(aucune)'}`);

  const tmp = fs.mkdtempSync('/tmp/mt-'), v = path.join(tmp, 'source.mp4');
  const att = (pick.attachments || []).find((a) => /^video\//.test(a.content_type || '') || /\.(mp4|mov|webm|mkv)$/i.test(a.filename));
  let how;
  if (att) { const b = await fetch(att.url); fs.writeFileSync(v, Buffer.from(await b.arrayBuffer())); how = 'fichier Discord'; }
  else if (!driveFile && !DRIVE_RE.test(pick.content || '') && autoClip(pick)) { const f = autoClip(pick); how = `dossier Drive, clip le plus proche (${f.name})`; await downloadDrive(`https://drive.google.com/file/d/${f.id}/view`, v, log); }
  else if (driveFile) { how = `dossier Drive (${driveFile.name})`; await downloadDrive(`https://drive.google.com/file/d/${driveFile.id}/view`, v, log); }
  else how = await downloadDrive((pick.content || '').match(DRIVE_RE)[0], v, log);
  const mb = (fs.statSync(v).size / 1e6).toFixed(1);
  const info = JSON.parse((await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate:format=duration', '-of', 'json', v])).stdout);
  const st = info.streams[0], dur = parseFloat(info.format.duration);
  rep(`- Téléchargé via ${how} : ${mb} Mo, ${st.width}×${st.height}, ${st.r_frame_rate} ips, ${dur.toFixed(1)} s`);

  fs.mkdirSync('out/montage', { recursive: true });
  // Planches : 1 image par seconde, 4×4 = 16 s par planche, dans l'ordre (gauche→droite, haut→bas).
  await run('ffmpeg', ['-y', '-v', 'error', '-i', v, '-vf', 'fps=1,scale=480:-2,tile=4x4:padding=4:color=white', 'out/montage/planche-%02d.jpg'], { timeout: 300_000 });
  // Copie légère pour revoir la vidéo.
  await run('ffmpeg', ['-y', '-v', 'error', '-i', v, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-c:a', 'aac', '-b:a', '96k', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', 'out/montage/apercu.mp4'], { timeout: 300_000 });
  // Images pleine définition demandées (param « at » : secondes).
  for (const t of job.at || []) {
    await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(t), '-i', v, '-frames:v', '1', '-q:v', '2', `out/montage/image-${String(t).replace('.', '_')}s.jpg`]);
  }
  // Planche détaillée (param « dense » : [début, fin, images/s]).
  if (job.dense) {
    const [a, b, f] = job.dense;
    await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(a), '-to', String(b), '-i', v, '-vf', `fps=${f},scale=480:-2,tile=4x4:padding=4:color=white`, 'out/montage/detail-%02d.jpg'], { timeout: 300_000 });
  }
  // Étape 2 : montage selon le plan (param « render »), puis envoi dans un fil sous la vidéo (param « post »).
  if (job.render) {
    // Segments avec « file » (nom d'un clip du dossier Drive) : la partie vient de cet autre clip (montage multi-clips).
    const extra = new Map();
    for (const seg of job.render.segments || []) {
      if (!seg.file) continue;
      if (!extra.has(seg.file)) {
        const f = driveFiles.find((x) => x.name === seg.file) || driveFiles.find((x) => x.name.startsWith(seg.file));
        if (!f) throw new Error(`clip « ${seg.file} » introuvable dans le dossier Drive`);
        const dest = path.join(tmp, `extra${extra.size}.mp4`);
        await downloadDrive(`https://drive.google.com/file/d/${f.id}/view`, dest, log);
        rep(`- Clip en plus : ${f.name}`);
        extra.set(seg.file, dest);
      }
      seg.src = extra.get(seg.file);
    }
    const plan = path.join(tmp, 'plan.json');
    fs.writeFileSync(plan, JSON.stringify(job.render));
    const files = [];
    for (const fmt of job.formats || ['horizontal']) {
      const outFile = `out/montage/montage-${fmt}.mp4`;
      const res = await run('python3', [new URL('../tools/montage.py', import.meta.url).pathname, v, plan, outFile, fmt], { timeout: 900_000 });
      rep(`- Montage ${fmt} : ${res.stdout.trim()} → ${outFile}`);
      files.push(outFile);
    }
    if (job.post) {
      const th = await discord(`/channels/${chan.id}/messages/${pick.id}/threads`, { method: 'POST', body: { name: (job.num ? `#${job.num} · ` : '') + `${job.render.title} · ${job.render.subtitle || ''}`.slice(0, 90), auto_archive_duration: 10080 } });
      const threadId = th.status < 300 ? th.data.id : pick.id; // fil déjà créé → id du fil = id du message
      const { cleanToken } = await import('../lib/discord.mjs');
      for (const [i, f] of files.entries()) {
        const fd = new FormData();
        fd.append('payload_json', JSON.stringify({ content: i === 0 ? (job.postText || 'Montage test : dis-moi ce qu’il faut corriger 🙂') : '' }));
        fd.append('files[0]', new Blob([fs.readFileSync(f)], { type: 'video/mp4' }), path.basename(f));
        const pr = await fetch(`https://discord.com/api/v10/channels/${threadId}/messages`, { method: 'POST', headers: { Authorization: `Bot ${cleanToken()}` }, body: fd });
        rep(`- Envoi ${path.basename(f)} dans le fil : ${pr.status}${pr.ok ? ' ✅' : ' ❌ ' + (await pr.text()).slice(0, 200)}`);
      }
      await discord(`/channels/${chan.id}/messages/${pick.id}/reactions/${encodeURIComponent('🎬')}/@me`, { method: 'PUT' });
    }
  }
  const sheets = fs.readdirSync('out/montage').filter((f) => f.startsWith('planche')).length;
  rep(`- ${sheets} planche(s) d'images (1 image/s) dans bot-logs (montage/) ; apercu.mp4 et montages mp4 en artefact privé « videos-bot » (3 jours)`);
  fs.rmSync(tmp, { recursive: true, force: true });
  if (job.render) { try { await valides(chan, rep); } catch (e) { rep(`- ❌ valides : ${e.message}`); } }
}
