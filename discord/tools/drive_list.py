"""Liste les vidéos (et musiques : mp3, wav, m4a…) du dossier Google Drive partagé (variable DRIVE_FOLDER) sans les télécharger.
Sortie JSON : [{"id": ..., "name": ..., "folder": ...}] (le lien du dossier n'est jamais affiché).

gdown s'arrête à 50 fichiers par dossier : on lit d'abord la vue « embeddedfolderview » de Drive (pas de limite),
en descendant dans les sous-dossiers ; gdown ne sert plus qu'en secours."""
import json, os, re, sys, io, html, contextlib, urllib.request

EXT = ('.mp4', '.mov', '.mkv', '.webm', '.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac')
url = os.environ.get('DRIVE_FOLDER', '').strip()
if not url:
    print('[]'); sys.exit(0)


def folder_id(u):
    m = re.search(r'/folders/([\w-]+)', u) or re.search(r'[?&]id=([\w-]+)', u)
    return m.group(1) if m else u


def embedded(fid, path='', depth=0, seen=None):
    seen = seen if seen is not None else set()
    if fid in seen or depth > 4:
        return []
    seen.add(fid)
    req = urllib.request.Request(f'https://drive.google.com/embeddedfolderview?id={fid}#list', headers={'User-Agent': 'Mozilla/5.0'})
    page = urllib.request.urlopen(req, timeout=60).read().decode('utf-8', 'replace')
    out = []
    for m in re.finditer(r'<div class="flip-entry" id="entry-([\w-]+)".*?<div class="flip-entry-title">(.*?)</div>', page, re.S):
        eid, name = m.group(1), html.unescape(m.group(2)).strip()
        block = m.group(0)
        if '/drive/folders/' in block or 'folders/' + eid in block:
            out += embedded(eid, f'{path}{name}/', depth + 1, seen)
        elif name.lower().endswith(EXT):
            out.append({'id': eid, 'name': name, 'folder': path.rstrip('/')})
        else:
            OTHERS.append(f'{path}{name}')
    return out


OTHERS = []
files = []
used_gdown = False
try:
    files = embedded(folder_id(url))
except Exception as e:  # noqa: BLE001
    print(f'vue embarquée illisible : {type(e).__name__} {str(e)[:150]}', file=sys.stderr)
if not files:
    used_gdown = True
    import gdown
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        g = gdown.download_folder(url=url, skip_download=True, quiet=True, use_cookies=False, remaining_ok=True) or []
    files = [{'id': f.id, 'name': os.path.basename(f.path), 'folder': os.path.dirname(f.path)} for f in g if f.path.lower().endswith(EXT)]
    if not files:
        msg = re.sub(r'[\w-]{25,}', '<id>', buf.getvalue())[-600:]
        print(msg.replace('\n', ' | '), file=sys.stderr)
print((f'autres fichiers (ni vidéo ni musique) : {OTHERS[:20]} ; ' if OTHERS else '') + f'{len(files)} fichier(s), méthode : ' + ('vue embarquée' if not used_gdown else 'gdown (50 max)'), file=sys.stderr)
print(json.dumps(files, ensure_ascii=False))
