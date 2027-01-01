"""Voix off avec le timbre de l'utilisateur (OpenVoice V2, licence MIT, usage commercial autorisé).

Une voix anglaise « native » (MeloTTS) lit chaque phrase, puis OpenVoice lui donne le timbre de la voix
de référence de l'utilisateur (enregistrement posté dans le salon Discord « voix »).
Job : {"name": "summit-phoenix-59", "lines": ["...", "..."], "speed": 1.0,
       "accents": ["EN-US", "EN-BR"], "ref": "<id du message Discord>" (sinon : dernier audio du salon « voix »)}
Sortie : out/voix/<name>/<accent>/NN.wav (+ ref.txt). La voix de référence n'est jamais enregistrée dans le dépôt.
"""
import json, os, sys, subprocess as sp, requests, torch

JOB = json.load(open(sys.argv[1]))
TOKEN = os.environ['DISCORD_TOKEN']
H = {'Authorization': f'Bot {TOKEN}', 'User-Agent': 'TenshiBot (voix, 1.0)'}
API = 'https://discord.com/api/v10'
OUT = os.path.join('out', 'voix', JOB.get('name', 'test'))
os.makedirs(OUT, exist_ok=True)
rep = open('out/report.md', 'a')


def log(s):
    print(s); rep.write(s + '\n'); rep.flush()


def find_ref():
    for g in requests.get(f'{API}/users/@me/guilds', headers=H).json():
        for c in requests.get(f'{API}/guilds/{g["id"]}/channels', headers=H).json():
            if c.get('type') == 0 and c['name'].lower() in ('voix', 'voix-off', 'voice'):
                msgs = requests.get(f'{API}/channels/{c["id"]}/messages?limit=50', headers=H).json()
                for m in msgs:
                    if JOB.get('ref') and m['id'] != str(JOB['ref']):
                        continue
                    for a in m.get('attachments', []):
                        if (a.get('content_type') or '').startswith(('audio', 'video')) or a['filename'].lower().endswith(('.m4a', '.mp3', '.wav', '.ogg', '.mp4', '.webm')):
                            return a['url'], a['filename'], m['id']
    return None


log(f"## Voix OpenVoice — {JOB.get('name')}\n")
ref = find_ref()
if not ref:
    log('❌ Aucun enregistrement trouvé dans le salon Discord « voix ».'); sys.exit(0)
url, fname, mid = ref
log(f'Voix de référence : {fname} (message {mid})')
raw = os.path.join('/tmp', 'ref_raw' + os.path.splitext(fname)[1])
open(raw, 'wb').write(requests.get(url).content)
sp.run(['ffmpeg', '-v', 'error', '-y', '-i', raw, '-ac', '1', '-ar', '22050', '/tmp/ref.wav'], check=True)

from openvoice.api import ToneColorConverter
from melo.api import TTS

dev = 'cpu'
ck = 'checkpoints_v2'
conv = ToneColorConverter(f'{ck}/converter/config.json', device=dev)
conv.load_ckpt(f'{ck}/converter/checkpoint.pth')
# Empreinte de la voix : on coupe nous-mêmes la référence en morceaux de ~6 s (sans VAD ni whisper)
seg_dir = '/tmp/refseg'; os.makedirs(seg_dir, exist_ok=True)
sp.run(['ffmpeg', '-v', 'error', '-y', '-i', '/tmp/ref.wav', '-af', 'silenceremove=stop_periods=-1:stop_duration=0.4:stop_threshold=-40dB',
        '-f', 'segment', '-segment_time', '6', os.path.join(seg_dir, 's%03d.wav')], check=True)
segs = sorted(os.path.join(seg_dir, f) for f in os.listdir(seg_dir))
segs = [f for f in segs if os.path.getsize(f) > 22050 * 2 * 2]  # au moins ~2 s
log(f'Morceaux de voix pour l\'empreinte : {len(segs)}')
target_se = conv.extract_se(segs)
tts = TTS(language='EN', device=dev)
ids = tts.hps.data.spk2id
want = [a.upper() for a in JOB.get('accents', ['EN-US', 'EN-BR'])]
for key, sid in ids.items():
    k = key.upper().replace('_', '-')
    if k not in want:
        continue
    src_se = torch.load(f'{ck}/base_speakers/ses/{key.lower().replace("_", "-")}.pth', map_location=dev)
    d = os.path.join(OUT, k); os.makedirs(d, exist_ok=True)
    for i, line in enumerate(JOB['lines'], 1):
        tmp = '/tmp/base.wav'
        tts.tts_to_file(line, sid, tmp, speed=JOB.get('speed', 1.0))
        conv.convert(audio_src_path=tmp, src_se=src_se, tgt_se=target_se, output_path=os.path.join(d, f'{i:02d}.wav'), message='@MyShell')
    log(f'✅ {k} : {len(JOB["lines"])} phrases')
open(os.path.join(OUT, 'ref.txt'), 'w').write(f'{fname} (message {mid})\n')
