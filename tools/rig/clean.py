import numpy as np
from topo import weld
d=np.load('mesh_raw.npz'); P,N,UV,I=d['P'],d['N'],d['UV'],d['I']
inv,first=weld(P,1e-6)
n=inv.max()+1
Pw=np.zeros((n,3)); Pw[inv]=P
# corner attrs from original indices
W=inv[I]                       # welded vertex ids per face corner
CUV=UV[I].astype(np.float64)   # (F,3,2)
CN=N[I].astype(np.float64)     # (F,3,3)
keep=np.ones(len(W),bool)
# 1 collapsed
keep&=(W[:,0]!=W[:,1])&(W[:,1]!=W[:,2])&(W[:,0]!=W[:,2])
# 2 zero area
a=Pw[W[:,0]];b=Pw[W[:,1]];c=Pw[W[:,2]]
area=np.linalg.norm(np.cross(b-a,c-a),axis=1)/2
keep&=area>1e-11
print('removed degenerate:',(~keep).sum())
# 3 duplicate faces (same vertex set)
fs=np.sort(W,axis=1); key=(fs[:,0]*n+fs[:,1])*n+fs[:,2]
order=np.argsort(key,kind='stable'); ks=key[order]
dup=np.zeros(len(W),bool); dup[order[1:]]=ks[1:]==ks[:-1]
print('duplicate faces',dup.sum()); keep&=~dup
# 4 non-manifold edges: iteratively drop smallest-area face on edges with >2 faces
def nm_edges(W,keep):
    idx=np.where(keep)[0]; F=W[idx]
    e=np.concatenate([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]]); es=np.sort(e,axis=1)
    k=es[:,0]*n+es[:,1]; fid=np.tile(idx,3)
    u,inv_,cnt=np.unique(k,return_inverse=True,return_counts=True)
    return u,inv_,cnt,fid
for it in range(10):
    u,inv_,cnt,fid=nm_edges(W,keep)
    bad=np.where(cnt>2)[0]
    if len(bad)==0: break
    print('iter',it,'non-manifold edges',len(bad))
    for e in bad:
        fl=fid[inv_==e]
        fl=fl[keep[fl]]
        if len(fl)<=2: continue
        # drop smallest-area faces until 2 remain
        fl=fl[np.argsort(area[fl])]
        for f in fl[:len(fl)-2]: keep[f]=False
u,inv_,cnt,fid=nm_edges(W,keep)
print('after: boundary edges',(cnt==1).sum(),'non-manifold',(cnt>2).sum())
W=W[keep]; CUV=CUV[keep]; CN=CN[keep]
# orientation check via signed volume
a=Pw[W[:,0]];b=Pw[W[:,1]];c=Pw[W[:,2]]
vol=np.einsum('ij,ij->i',a,np.cross(b,c)).sum()/6
print('signed volume',vol)
# compact
used=np.unique(W); remap=-np.ones(n,int); remap[used]=np.arange(len(used))
Pw=Pw[used]; W=remap[W]
print('final V',len(Pw),'F',len(W))
np.savez('mesh_clean.npz',P=Pw,F=W,UV=CUV,N=CN)
# dump binary for C++
with open('mesh_clean.bin','wb') as f:
    f.write(np.array([len(Pw),len(W)],np.int32).tobytes())
    f.write(Pw.astype(np.float64).tobytes())
    f.write(W.astype(np.int32).tobytes())
    f.write(CUV.astype(np.float32).tobytes())
    f.write(CN.astype(np.float32).tobytes())
