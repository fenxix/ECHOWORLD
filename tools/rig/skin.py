import numpy as np
from rigdefs import SKIN, J
import scipy.sparse as sp
IDX={n:i for i,n in enumerate(SKIN)}
PAR=[IDX[J[n]['parent']] if J[n]['parent'] is not None else -1 for n in SKIN]
REST=np.array([J[n]['pos'] for n in SKIN])
LOCAL_T=np.array([REST[i]-(REST[PAR[i]] if PAR[i]>=0 else 0) for i in range(len(SKIN))])
def quat_axis(axis,ang):
    axis=np.asarray(axis,float); axis/=np.linalg.norm(axis); s=np.sin(ang/2)
    return np.array([axis[0]*s,axis[1]*s,axis[2]*s,np.cos(ang/2)])     # x y z w
def qmul(a,b):
    x1,y1,z1,w1=a; x2,y2,z2,w2=b
    return np.array([w1*x2+x1*w2+y1*z2-z1*y2, w1*y2-x1*z2+y1*w2+z1*x2, w1*z2+x1*y2-y1*x2+z1*w2, w1*w2-x1*x2-y1*y2-z1*z2])
def qmat(q):
    x,y,z,w=q
    return np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])
def euler_q(rx=0,ry=0,rz=0):   # applied order: Z then Y then X (q = qx*qy*qz) -> degrees
    r=np.radians
    return qmul(qmul(quat_axis((1,0,0),r(rx)),quat_axis((0,1,0),r(ry))),quat_axis((0,0,1),r(rz)))
def world_mats(rots,trans=None,hips_offset=(0,0,0),scales=None):
    """rots: dict name->quat (default identity). returns (n,4,4) world matrices"""
    n=len(SKIN); Wm=np.zeros((n,4,4))
    for i in range(n):
        q=rots.get(SKIN[i],np.array([0,0,0,1.]))
        L=np.eye(4); L[:3,:3]=qmat(q)
        t=LOCAL_T[i].copy()
        if trans and SKIN[i] in trans: t=t+np.asarray(trans[SKIN[i]])
        L[:3,3]=t
        if scales and SKIN[i] in scales: L[:3,:3]=L[:3,:3]@np.diag(scales[SKIN[i]])
        Wm[i]=L if PAR[i]<0 else Wm[PAR[i]]@L
    return Wm
INVBIND=np.array([np.linalg.inv(m) for m in world_mats({})])
def skin_points(P,JI,JW,wm):
    M=wm@INVBIND           # (n,4,4)
    Ph=np.concatenate([P,np.ones((len(P),1))],1)
    out=np.zeros_like(P)
    for k in range(JI.shape[1]):
        Mk=M[JI[:,k]]                          # (V,4,4)
        out+=JW[:,k:k+1]*np.einsum('vij,vj->vi',Mk,Ph)[:,:3]
    return out
def smooth_weights(W,F,iters=2,lam=0.5):
    n=len(W)
    e=np.concatenate([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]])
    A=sp.coo_matrix((np.ones(len(e)),(e[:,0],e[:,1])),shape=(n,n)); A=((A+A.T)>0).astype(float).tocsr()
    deg=np.asarray(A.sum(1)).ravel()
    D=sp.diags(1/deg)@A
    for _ in range(iters): W=(1-lam)*W+lam*(D@W)
    return W
def prune4(W,minw=0.01):
    idx=np.argsort(-W,axis=1)[:,:4]
    w=np.take_along_axis(W,idx,1)
    w=np.where(w<minw,0,w); w/=w.sum(1,keepdims=True)
    return idx.astype(np.int64),w
