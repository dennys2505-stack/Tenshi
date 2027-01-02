"""Nettoie un enregistrement de voix (DeepFilterNet, libre et gratuit) posté dans le salon Discord « voix ».
Job : {"ref": "<id du message>"} (sinon le dernier audio du salon). Sortie : out/voix-propre/<nom>.wav"""
import json, os, sys, subprocess as sp, requests
JOB = json.loads(open(sys.argv[1]).read().strip() or '{}') if len(sys.argv) > 1 else {}
H = {'Authorization': f"Bot {os.environ['DISCORD_TOKEN']}", 'User-Agent': 'TenshiBot (voix, 1.0)'}
API = 'https://discord.com/api/v10'
os.makedirs('out/voix-propre', exist_ok=True)
rep = open('out/report.md', 'a')
def log(s): print(s); rep.write(s + '\n'); rep.flush()
found, chans = [], []
for g in requests.get(f'{API}/users/@me/guilds', headers=H).json():
    for c in requests.get(f'{API}/guilds/{g["id"]}/channels', headers=H).json():
        if c.get('type') == 0 and c['name'].lower() in ('voix', 'voix-off', 'voice'):
            chans.append(c)
            for m in requests.get(f'{API}/channels/{c["id"]}/messages?limit=50', headers=H).json():
                if JOB.get('ref') and m['id'] != str(JOB['ref']): continue
                for a in m.get('attachments', []):
                    if a['filename'].lower().endswith(('.m4a', '.mp3', '.wav', '.ogg', '.mp4', '.webm')):
                        found.append((m['id'], a))
log('## Nettoyage de voix (DeepFilterNet)\n')
if not found: log('❌ Aucun enregistrement dans le salon « voix ».'); sys.exit(0)
todo = found if JOB.get('all') else found[:1]
for mid, a in todo:
    base = f"{os.path.splitext(a['filename'])[0]}-{mid}"
    raw = f'/tmp/{base}{os.path.splitext(a["filename"])[1]}'
    open(raw, 'wb').write(requests.get(a['url']).content)
    sp.run(['ffmpeg', '-v', 'error', '-y', '-i', raw, '-ac', '1', '-ar', '48000', f'/tmp/{base}.wav'], check=True)
    sp.run(['deepFilter', f'/tmp/{base}.wav', '-o', '/tmp/df', '--atten-lim', str(JOB.get('atten', 18))], check=True)
    outs = [f for f in os.listdir('/tmp/df') if f.startswith(base)]
    sp.run(['cp', os.path.join('/tmp/df', outs[0]), f'out/voix-propre/{base}.wav'], check=True)
    # Renvoyé dans le salon PRIVÉ « voix » (jamais dans le dépôt GitHub, qui est public)
    cid = next(c for c in chans if c['name'].lower() in ('voix', 'voix-off', 'voice'))['id']
    sp.run(['ffmpeg', '-v', 'error', '-y', '-i', f'out/voix-propre/{base}.wav', '-b:a', '192k', f'out/voix-propre/{base}-propre.mp3'], check=True)
    with open(f'out/voix-propre/{base}-propre.mp3', 'rb') as fh:
        r = requests.post(f'{API}/channels/{cid}/messages', headers=H, data={'content': f"🎙️ Version nettoyée de {a['filename']}", 'message_reference': None},
                          files={'files[0]': (f'{base}-propre.mp3', fh, 'audio/mpeg')})
    log(f"✅ {a['filename']} (message {mid}) nettoyé et reposté dans « voix » (HTTP {r.status_code})")
