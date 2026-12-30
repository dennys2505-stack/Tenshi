# Simulation simplifiée : Haven A, 5 attaquants (Long x3, Short x2) contre 2 défenseurs. 2D, exécution propre supposée.
import numpy as np, itertools, json
from PIL import Image
im=np.array(Image.open('site/public/img/minimaps/haven.png').convert('RGB')).astype(int);H,W=im.shape[:2]
r=im[...,0];walk=(r>85)&(r<200)
walk[int(.078*H):int(.138*H),int(.320*W):int(.338*W)]=True            # balcon de Heaven : on voit le site
yy,xx=np.mgrid[0:H,0:W]
# grande caisse du site : bloque la vue
bx=np.array([(.373,.112),(.389,.107),(.405,.175),(.389,.18)])*[W,H]
ins=np.ones((H,W),bool)
for i in range(4):
    a,b=bx[i],bx[(i+1)%4]; ins&=((b[0]-a[0])*(yy-a[1])-(b[1]-a[1])*(xx-a[0]))>=0
walk&=~ins
M=.0075*W # px par mètre
DT=.1;T=np.arange(0,20,DT)
P=lambda p:np.array([p[0]*W,p[1]*H])
POSTS={'Heaven':(.312,.105),'Fond de Heaven':(.24,.14),'Sous Heaven':(.3,.19),'A Link':(.3,.3),'Coin fond du site':(.345,.075),'Derrière la caisse':(.362,.145),'Côté Short':(.455,.165),'Bas du site':(.385,.235),'Sortie de Long':(.445,.06)}
PN=list(POSTS);PP=np.array([P(POSTS[n]) for n in PN])
POIDS=np.array([.22,.06,.14,.06,.14,.12,.1,.08,.08])
def los(a,b):
    n=int(np.abs(a-b).max())+2;xs=np.linspace(a[0],b[0],n).astype(int);ys=np.linspace(a[1],b[1],n).astype(int)
    bad=~walk[ys,xs];run=0
    for k in bad:
        run=run+1 if k else 0
        if run>1:return False
    return True
def coupe(a,b,c,R):
    d=b-a;t=np.clip(((c-a)@d)/max(d@d,1e-9),0,1);return np.hypot(*(a+t*d-c))<R
def traj(pts,t0,v):
    pts=[P(p) for p in pts];s=[0]
    for a,b in zip(pts,pts[1:]):s.append(s[-1]+np.hypot(*(b-a))/M)
    d=np.clip(np.interp(T,[0,t0,t0+1e3],[0,0,1e3*v]),0,s[-1]) if not callable(v) else np.clip(np.array([v(t) for t in T]),0,s[-1])
    return np.stack([np.interp(d,s,[p[i] for p in pts]) for i in(0,1)],1)
AG=['Waylay','Fade','Brimstone','Phoenix','Chamber']
def scen(smk=('Heaven','CT'),short=0.,haunt=True,prowl=True,sat=True,first='Waylay',flash=.5,go=3.5,cible=(.36,.08),way='fond',ordre=None,adv=None,arme=True,dflash=None):
    WP={'fond':[(.42,.06),(.375,.06)],'droite':[(.45,.13),(.43,.17)]}[way]
    S={'Heaven':(.313,.095),'CT':(.297,.24),'Box':(.36,.15),'Fond':(.345,.075),'Short/box':(.44,.165)}
    S.update({'aLong':(.50,.10),'aShort':(.475,.285)});sm=[P(S[x]) for x in smk]+([P(S[adv])] if adv else [])
    L=[(.572,.17),(.555,.10),(.5,.1),(.455,.095)]
    ent={'Waylay':L+WP+[(.352,.1),(.34,.15)],'Fade':L+[(.43,.1),(.41,.1),(.355,.1),(.35,.16)],'Brimstone':L+[(.44,.11),(.42,.1)]}
    delai={'Waylay':0,'Fade':.8,'Brimstone':1.6}
    if first=='Fade':delai={'Fade':0,'Waylay':.8,'Brimstone':1.6}
    if ordre:delai=ordre
    tr={}
    for a in('Fade','Brimstone'):tr[a]=traj(ent[a],go-1.2+delai[a],5.4)
    d0=go-1.2+delai['Waylay'] # Waylay court puis dash (2 x 9 m en 0,9 s) à la sortie de Long
    def vw(t):
        x=max(0,t-d0)*5.4; lim=15.2
        if x<lim:return x
        td=d0+lim/5.4;return lim+min(18,(t-td)*20)
    tr['Waylay']=traj(ent['Waylay'],0,vw); dash=(T>d0+15.2/5.4)&(T<d0+15.2/5.4+.9)
    # Short part de façon à sortir « short » secondes après la sortie de Long
    sortie=go-1.2+min(delai.values())+15.2/5.4
    C={'Phoenix':[(.478,.34),(.478,.27),(.475,.2),(.45,.2),(.40,.2),(.33,.2)],'Chamber':[(.478,.34),(.478,.27),(.475,.2),(.455,.2),(.42,.215),(.395,.225)]}
    dist=(.14*H)/M
    for i,a in enumerate(('Phoenix','Chamber')):tr[a]=traj(C[a],sortie+short-dist/5.4+.8*i,5.4)
    A=np.stack([tr[a] for a in AG]) # 5,T,2
    V=np.zeros((len(PN),5,len(T)),bool)
    for d in range(len(PN)):
        for a in range(5):
            last=None
            for t in range(len(T)):
                q=A[a,t]
                if last is not None and np.abs(q-last[0]).max()<.5:V[d,a,t]=last[1];continue
                ok=los(PP[d],q) and (np.hypot(*(PP[d]-q))<2.5*M or not any(coupe(PP[d],q,c,4.15*M*.97) for c in sm));last=(q,ok);V[d,a,t]=ok
    # Haunt : œil au-dessus du site ; marque ceux qui sont dans la zone ouverte
    oeil=P((.4,.15));rev=np.array([haunt and np.hypot(*(p-oeil))<22*M and (n not in('A Link','Fond de Heaven')) and not any(coupe(oeil,p,c,4.15*M*.97) for c in sm) for n,p in zip(PN,PP)])
    # Prowler lancé à la sortie de Long, 2,5 s à ~10 m/s ; atteint un poste marqué à portée, ou sur son chemin
    ts=sortie-.6 if not (ordre and 'prowl' in ordre) else sortie+ordre['prowl'];pr=np.full(len(PN),np.inf)
    if prowl:
        for i,p in enumerate(PP):
            q=P((.49,.1));dm=np.hypot(*(p-q))/M
            if dm<25 and (rev[i] or PN[i] in('Sortie de Long',)):pr[i]=ts+dm/10
    sa=np.full(len(PN),np.inf)
    if sat:
        for i,p in enumerate(PP):
            if np.hypot(*(p-P(cible)))/M<6:sa[i]=sortie-.2
    fl=P((.455,.19));tf=sortie+short-.3 if dflash is None else sortie+dflash
    fv=np.array([los(p,fl) and not any(coupe(p,fl,c,4.15*M) for c in sm) for p in PP])
    occ=(T>=ts-.3)&(T<ts+2.5+.5)&(arme and prowl)
    return dict(occ=occ,V=V,rev=rev,pr=pr,sa=sa,fv=fv,tf=tf,flash=flash,dash=dash,A=A,sortie=sortie)
def run(sc,N=6000,lam=.9,tenue=1.25,react=.25,seed=1):
    g=np.random.default_rng(seed);w=POIDS/POIDS.sum()
    a=g.choice(len(PN),N,p=w);b=g.choice(len(PN),N,p=w)
    while (k:=a==b).any():b[k]=g.choice(len(PN),k.sum(),p=w)
    D=np.stack([a,b],1);va=np.ones((N,5),bool);vd=np.ones((N,2),bool);vu=np.zeros((N,2,5));hp=g.random((N,2))<.8;hf=g.random(N)<sc['flash']
    prem=np.full(N,-1);tue=np.zeros(len(PN));mort_t=[]
    for t,tt in enumerate(T):
        v=sc['V'][D][:,:,:,t]&va[:,None,:]&vd[:,:,None]
        vu=np.where(v,vu+DT,0)
        ap=(tt>=sc['pr'][D])&(tt<sc['pr'][D]+2.75)&hp;hi=(tt>=sc['sa'][D])&(tt<sc['sa'][D]+3)
        af=sc['fv'][D]&(tt>=sc['tf'])&(tt<sc['tf']+1.4)&hf[:,None]
        nb=np.maximum(v.sum(2),1);na=np.maximum(v.sum(1),1)
        rd=lam*tenue*np.where(ap,.15,1)*np.where(hi,.5,1)*np.where(af,.05,1)
        kd=v*(vu>react)*rd[:,:,None]/nb[:,:,None]            # défenseur → attaquant
        if sc['dash'][t]:kd[:,:,0]*=.4
        ka=v*(vu>react)*(lam/tenue)*np.where(sc['rev'][D],1.25,1)[:,:,None]/na[:,None,:]
        if sc['dash'][t]:ka[:,:,0]=0
        if sc['occ'][t]:ka[:,:,1]=0
        ma=(g.random((N,5))<1-np.exp(-kd.sum(1)*DT))&va; md=(g.random((N,2))<1-np.exp(-ka.sum(2)*DT))&vd
        n=ma.any(1)&(prem<0);prem[n]=ma[n].argmax(1)
        for i in np.where(ma.any(1))[0]:
            q=kd[i].sum(1); 
            if q.sum()>0:np.add.at(tue,D[i],q/q.sum()*ma[i].sum())
        va&=~ma;vd&=~md
    hors=np.array([n in('Heaven','Fond de Heaven','A Link') for n in PN]);win=(~(vd&~hors[D])).all(1)&(va.sum(1)>=2)
    return dict(pris=win.mean()*100,perdus=5-va.sum(1).mean(),premier={x:round(float((prem==i).mean()*100)) for i,x in enumerate(AG)},tueurs={PN[i]:round(100*x/tue.sum()) for i,x in sorted(enumerate(tue),key=lambda z:-z[1])[:5]})
SETS=[dict(),dict(lam=.6),dict(lam=1.4),dict(tenue=1.6),dict(tenue=1.0),dict(react=.4)]
def cmp(nom,**k):
    sc=scen(**k);R=[run(sc,seed=3,**s) for s in SETS];b=R[0]
    print(f"{nom:34s} pris {b['pris']:.0f} % ({min(x['pris'] for x in R):.0f}-{max(x['pris'] for x in R):.0f})  perdus {b['perdus']:.2f} ({min(x['perdus'] for x in R):.2f}-{max(x['perdus'] for x in R):.2f})  1er mort {b['premier']}  dangers {b['tueurs']}")
    return [x['perdus'] for x in R]
if __name__=='__main__':
    OO=lambda f,b,p=-.6:{'Waylay':0,'Fade':f,'Brimstone':b,'prowl':p}
    base=dict(smk=('Heaven','CT'))
    for adv in (None,'aLong','aShort'):
        print('\n#### smoke des défenseurs :',adv)
        for n,k in {
         'ancien plan : Fade 2e, Short +3':dict(ordre=OO(.8,1.6),short=3),
         'Brim 2e, Fade 3e, Short +3':dict(ordre=OO(2.2,.6),short=3),
         'Brim 2e, Short +1.5':dict(ordre=OO(2.2,.6),short=1.5),
         'Brim 2e, Short ensemble':dict(ordre=OO(2.2,.6),short=0,dflash=-.3),
         'Brim 2e collé (0,3 s), ensemble':dict(ordre=OO(2.2,.3),short=0,dflash=-.3),
         'Fade 2e, ensemble':dict(ordre=OO(.8,1.6),short=0,dflash=-.3),
         'Brim 2e, Prowler + tôt (-2), ens.':dict(ordre=OO(1.6,.6,-2),short=0,dflash=-.3),
         'Brim 2e, Prowler -2, Short +3':dict(ordre=OO(1.6,.6,-2),short=3),
         'flash sur le dash, Short sort +1.5':dict(ordre=OO(1.6,.6,-2),short=1.5,dflash=-.3),
        }.items():
            cmp(n,adv=adv,**{'flash':.9,**base,**k})
    print('\n#### et si Phoenix ne flash pas')
    cmp('Brim 2e, Prowler -2, ensemble',ordre=OO(1.6,.6,-2),short=0,dflash=-.3,flash=0,**base);cmp('Brim 2e, Prowler -2, Short +3',ordre=OO(1.6,.6,-2),short=3,flash=0,**base)
