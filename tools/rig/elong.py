import numpy as np, sys
from stretch import *
def run_all(verbose=True):
    res={}
    for name in CLIPS:
        t,Q,H=sample_clip(name)
        worst=0;wk=None;cnt=set()
        for i in range(len(t)):
            rots={SKIN[j]:Q[i,j] for j in range(len(SKIN))}
            wm=world_mats(rots,trans={'Hips':H[i]})
            Pp=skin_points(P,JI,JW,wm)
            L=np.linalg.norm(Pp[e[:,0]]-Pp[e[:,1]],axis=1); dl=L-L0
            k=np.argmax(dl)
            if dl[k]>worst: worst=dl[k]; wk=(i,k)
            cnt.update(np.where(dl>0.012)[0].tolist())
        i,k=wk
        f=lambda v:[(SKIN[JI[v,q]],round(JW[v,q],2)) for q in range(4) if JW[v,q]>0.05]
        print(f'{name:9s} worst +{worst:.3f} ({worst*1.7*100:.1f}cm) frame {i} at {P[e[k][0]].round(3)} L0={L0[k]:.3f} | edges>2cm: {len(cnt)}')
        if verbose and worst>0.02: print('       ',f(e[k][0]),'|',f(e[k][1]))
if __name__=='__main__': run_all()
