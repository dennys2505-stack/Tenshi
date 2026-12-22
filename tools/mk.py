import subprocess as sp, numpy as np, librosa, sys, json, os
U='/mnt/user-data/uploads/'
MUS={'berry':(U+'0cd02aa3-berrydeep-technolology-electro-643393.mp3',0),
     '331':(U+'90cc9265-331music-epic-sport-electro-600445.mp3',5),
     'sky':(U+'110654f3-skybound.mp3',12.852),'after':(U+'58a675df-afterglow-engine.mp3',25.658)}
HOOK={'sky':14,'after':30}
def run(c): return sp.run(c,capture_output=True,text=True)
def lufs(args):
    o=run(['ffmpeg','-nostats']+args+['-af','ebur128','-f','null','-']).stderr
    i=o.rfind('Integrated loudness'); return float(o[i:].split('I:')[1].split('LUFS')[0])
def dur(f): return float(run(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',f]).stdout)
def cuts(f):
    raw=sp.run(['ffmpeg','-v','error','-i',f,'-vf','scale=32:56','-f','rawvideo','-pix_fmt','gray','-'],capture_output=True).stdout
    a=np.frombuffer(raw,np.uint8).reshape(-1,56*32).astype(float); d=np.abs(np.diff(a,axis=0)).mean(1)
    return [(i+1)/30 for i in np.where(d>20)[0]]
def timer_start(f):
    # timer ring region in the lower panel
    raw=sp.run(['ffmpeg','-v','error','-i',f,'-vf','crop=240:240:420:1260,scale=60:60','-f','rawvideo','-pix_fmt','gray','-'],capture_output=True).stdout
    a=np.frombuffer(raw,np.uint8).reshape(-1,3600).astype(float)
    hi=(a>220).sum(1)  # bright pixels of the ring
    idx=np.where(hi>=100)[0]
    return None if len(idx)==0 else idx[0]/30
def throw_time(f,t0):
    sp.run(['ffmpeg','-v','error','-y','-i',f,'-ac','1','-ar','22050','g.wav'])
    y,sr=librosa.load('g.wav',sr=None); o=librosa.onset.onset_strength(y=y,sr=sr,hop_length=256); t=librosa.times_like(o,sr=sr,hop_length=256)
    m=(t>t0-0.1)&(t<t0+0.7); return float(t[m][np.argmax(o[m])])
def mix(src,out,key,pp,throw=None):
    D=dur(src); G=lufs(['-i',src]); mp,pos=MUS[key]
    if not pp:
        M=lufs(['-ss',str(pos),'-t',str(D),'-i',mp]); gain=G-6-M
        fc=f"[1:a]atrim={pos}:{pos+D},asetpts=PTS-STARTPTS,volume={gain:.1f}dB,afade=t=in:d=0.05,afade=t=out:st={D-1}:d=1[m]"
    else:
        # v2 (22 dec): continuous energetic music, 3 s pre-drop tension, drop on the throw (2 inputs, no reuse of one input)
        M=lufs(['-ss',str(pos),'-t','10','-i',mp]); gain=G-6-M; A=throw-3.0
        if A<0.5: return None
        fc=(f"[1:a]atrim={HOOK[key]}:{HOOK[key]+A+0.15},asetpts=PTS-STARTPTS,afade=t=in:d=0.05[e];"
            f"[2:a]atrim={pos-3.0}:{pos+(D-throw)+0.3},asetpts=PTS-STARTPTS[p];"
            f"[e][p]acrossfade=d=0.15:c1=tri:c2=tri,volume={gain:.1f}dB,afade=t=out:st={D-1}:d=1[m]")
    r=run(['ffmpeg','-v','error','-y','-i',src,'-i',mp,'-i',mp,'-filter_complex',fc+";[0:a][m]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[a]",
         '-map','0:v','-map','[a]','-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart',out])
    if r.returncode: print(r.stderr); return None
    return key
if __name__=='__main__':
    name,pp,pref=sys.argv[1],sys.argv[2]=='1',sys.argv[3]
    src=f'{name}.mp4'
    url=f'https://github.com/dennys2505-stack/Tenshi/releases/download/verticaux/{name}-vertical.mp4'
    sp.run(['curl','-sL','-o',src,url])
    out=f'/home/claude/batch/out/{name}-vertical-music.mp4'; info={'name':name}
    if pp:
        t0=timer_start(src)
        if t0 is None: pp=False; info['note']='no timer -> simple'
        else:
            th=throw_time(src,t0); info.update(timer=round(t0,2),throw=round(th,2))
            k=mix(src,out,pref,True,th) or mix(src,out,'after' if pref=='sky' else 'sky',True,th)
            info['music']=k
    if not pp: info['music']=mix(src,out,pref,False)
    os.remove(src); print(json.dumps(info))
