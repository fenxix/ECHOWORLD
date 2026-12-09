import numpy as np, time, sys
from load_simp import load_simp
from rigdefs import *
from skin import smooth_weights, prune4
import heatweights as hw
d=np.load('mesh_clean.npz'); P0=d['P']
P,F,UV,orig=load_simp('simp_18k.bin',P0)
XC=-0.02
SIGMA=float(sys.argv[1]) if len(sys.argv)>1 else 1.0
t=time.time()
Wh=hw.heat_weights(P,F,bones_ext(),h=0.0075,merge=SKIN,verbose=False)
print('heat',round(time.time()-t,1),'s')
np.save('W_heat.npy',Wh)
# ---- anatomical masks (multiplicative) ----
x,y,z=P[:,0]-XC,P[:,1],P[:,2]
M=np.ones_like(Wh)
ix={n:i for i,n in enumerate(SKIN)}
def lim(names,m):
    for n in names: M[:,ix[n]]*=m
for s,sg in (('L',1),('R',-1)):
    side=(sg*x)         # >0 on this limb's side
    legs=[f'UpperLeg_{s}',f'LowerLeg_{s}',f'Foot_{s}',f'Toe_{s}']
    arms=[f'Shoulder_{s}',f'UpperArm_{s}',f'LowerArm_{s}',f'Hand_{s}']
    lim(legs,np.clip((0.335-y)/0.03,0,1))             # legs fade out above the hip line
    lim(legs,np.clip((side+0.05)/0.05,0,1))            # and never cross to the other side
    lim([f'UpperLeg_{s}'],np.clip((side-0.0)/0.04,0,1))
    lim(arms,np.clip((side-0.045)/0.05,0,1))           # arms only outside the torso column
    lim([f'Hand_{s}',f'LowerArm_{s}'],np.clip((y-0.20)/0.03,0,1))
    lim(arms,np.clip((0.58-y)/0.04,0,1))               # nothing from the arms on the head/neck
    lim([f'CloakSide_{s}',f'CloakSide2_{s}'],np.clip((side-0.02)/0.05,0,1))   # side flaps live on their own side
lim(['Head'],np.clip((y-0.50)/0.05,0,1))
lim(['Neck'],np.clip((y-0.44)/0.05,0,1)*np.clip((0.66-y)/0.05,0,1))
lim(['Hips'],np.clip((0.43-y)/0.06,0,1))
lim(['Spine'],np.clip((0.52-y)/0.06,0,1)*np.clip((y-0.22)/0.05,0,1))
# radius envelopes around the true bone segments
from heatweights import seg_closest
ENV={'Shoulder':0.075,'UpperArm':0.075,'LowerArm':0.07,'Hand':0.075,'UpperLeg':0.10,'LowerLeg':0.11,'Foot':0.11,'Toe':0.09}
for k,(nm,a,b) in enumerate(bones()):
    base=nm.split('_')[0]
    if base in ENV:
        dist,_=seg_closest(P,np.array(a),np.array(b))
        M[:,k]*=np.clip((ENV[base]-dist)/0.025,0,1)
# left hand grips the belt in the source model (surface is fused to the hip): keep the fist rigid with hip/thigh
M[:,ix['Hand_L']]*=0.0
M[:,ix['LowerArm_L']]*=np.clip((y-0.335)/0.045,0,1)
Wm=Wh*M
bad=Wm.sum(1)<1e-4
Wm[bad]=Wh[bad]
Wm/=Wm.sum(1,keepdims=True)
import scipy.sparse as sp
from scipy.sparse.linalg import splu
def diffuse(W,F,P,sigma):
    n=len(P); e=np.concatenate([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]]); e=np.unique(np.sort(e,axis=1),axis=0)
    l=np.linalg.norm(P[e[:,0]]-P[e[:,1]],axis=1); w=1.0/np.maximum(l,2e-3)**2
    A=sp.coo_matrix((w,(e[:,0],e[:,1])),shape=(n,n)); A=A+A.T
    Lp=sp.diags(np.asarray(A.sum(1)).ravel())-A
    # normalise rows so sigma is in length units (mean edge length^2 absorbs the 1/l^2 scaling)
    t=0.5*sigma*sigma
    lu=splu((sp.identity(n)+t*Lp*(np.median(l)**2)*0+t*Lp).tocsc())
    return lu.solve(W)
Ws=diffuse(Wm,F,P,SIGMA)
# re-apply masks after smoothing so smoothing cannot leak across them, then normalise
Ws=Ws*np.where(M<0.02,0,1)
bad=Ws.sum(1)<1e-4; Ws[bad]=Wm[bad]
Ws/=Ws.sum(1,keepdims=True)
JI,JW=prune4(Ws,0.03)
np.savez('weights_v2.npz',JI=JI,JW=JW,Wfull=Ws)
print('done; mean influences',(JW>0).sum(1).mean())
