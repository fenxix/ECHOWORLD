import numpy as np
from sampler import *
e=np.concatenate([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]]); e=np.unique(np.sort(e,axis=1),axis=0)
L0=np.linalg.norm(P[e[:,0]]-P[e[:,1]],axis=1)
a=P[F[:,0]];b=P[F[:,1]];c=P[F[:,2]]; A0=np.linalg.norm(np.cross(b-a,c-a),axis=1)/2
def check(name,verbose=True):
    t,Q,H=sample_clip(name)
    worst=(0,None); wA=(0,None); rmax=[];rmin=[]
    for i in range(len(t)):
        rots={SKIN[j]:Q[i,j] for j in range(len(SKIN))}
        wm=world_mats(rots,trans={'Hips':H[i]})
        Pp=skin_points(P,JI,JW,wm)
        L=np.linalg.norm(Pp[e[:,0]]-Pp[e[:,1]],axis=1)
        m=L0>1e-4
        r=L[m]/L0[m]
        rmax.append(r.max()); rmin.append(r.min())
        if r.max()>worst[0]: worst=(r.max(),(i,e[m][np.argmax(r)]))
        a_=Pp[F[:,0]];b_=Pp[F[:,1]];c_=Pp[F[:,2]]
        A=np.linalg.norm(np.cross(b_-a_,c_-a_),axis=1)/2
        ra=A[A0>1e-7]/A0[A0>1e-7]
        if ra.max()>wA[0]: wA=(ra.max(),i)
    print(f'{name:9s} edge stretch max {max(rmax):.2f} (frame {worst[1][0]}, y={P[worst[1][1][0]][1]:.2f}) min {min(rmin):.2f} | tri area ratio max {wA[0]:.2f}')
if __name__=='__main__':
    for n in CLIPS: check(n)
