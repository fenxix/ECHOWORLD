import numpy as np
from skin import *; from anim import *
from load_simp import load_simp
d=np.load('mesh_clean.npz'); P0=d['P']
P,F,UV,orig=load_simp('simp_18k.bin',P0)
Wd=np.load('weights_v2.npz'); JI,JW=Wd['JI'],Wd['JW']
BOOT=np.where(P[:,1]<0.05)[0]
HIPS_REST=REST[0]
def sole_min(wm):
    return skin_points(P[BOOT],JI[BOOT],JW[BOOT],wm)[:,1].min()
def to_quats(pose):
    q=np.zeros((len(SKIN),4)); q[:,3]=1
    for n,v in pose.items(): q[SKIN.index(n)]=euler_q(*v)
    return q
def sample_clip(name,JIw=None):
    fn,dur,loop,group,fps=CLIPS[name]
    nfr=int(round(dur*fps)); 
    frames=nfr+1 if loop else nfr+1
    Q=[];H=[]
    for i in range(frames):
        u=(i/nfr)
        pose,_=fn(u if loop is False else (i/nfr)%1.0 if i<nfr else 0.0) if False else fn(u if not loop else (i/nfr if i<nfr else 0.0))
        q=to_quats(pose)
        off=np.zeros(3)
        if name in ('walk','run'):
            rots={SKIN[j]:q[j] for j in range(len(SKIN))}
            wm=world_mats(rots)
            m=sole_min(wm)
            p=(i/nfr if i<nfr else 0.0)
            if name=='walk': off[1]=-m
            else: off[1]=-m+0.020*(0.5-0.5*np.cos(4*np.pi*p))
            off[0]=0.004*np.sin(2*np.pi*p)*(1 if name=='walk' else 0.7)
        Q.append(q);H.append(off)
    Q=np.array(Q);H=np.array(H)
    # quaternion continuity
    for j in range(Q.shape[1]):
        for i in range(1,len(Q)):
            if Q[i-1,j]@Q[i,j]<0: Q[i,j]=-Q[i,j]
    t=np.arange(frames)*dur/nfr
    return t,Q,H
if __name__=='__main__':
    for nm in CLIPS:
        t,Q,H=sample_clip(nm); print(nm,len(t),'frames dur',t[-1],'hips y off range',H[:,1].min().round(4),H[:,1].max().round(4))
